package com.homeledger.android.capture

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.homeledger.android.MainActivity
import com.homeledger.android.R
import com.homeledger.android.core.db.DedupFingerprintEntity
import com.homeledger.android.core.db.HomeLedgerDatabase
import com.homeledger.android.core.db.PendingCaptureEntity
import com.homeledger.android.core.db.SyncQueueEntity
import com.homeledger.android.core.network.AiBillRequest
import com.homeledger.android.core.network.CreateTxnRequest
import com.homeledger.android.core.network.DualUrlClient
import com.homeledger.android.core.prefs.AppPrefs
import com.homeledger.android.core.ui.components.formatMoney
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.encodeToString

/**
 * 端到端自动记账编排管线（供通知监听服务、可选无障碍服务和内置模拟测试台共同调用）。
 */
class CapturePipeline(
    private val context: Context,
    private val prefs: AppPrefs,
    private val db: HomeLedgerDatabase,
    private val client: DualUrlClient
) {
    companion object {
        const val CHANNEL_CAPTURE = "homeledger_auto_capture"
        const val ACTION_UNDO_TXN = "com.homeledger.android.ACTION_UNDO_TXN"
        const val ACTION_APPROVE_PENDING = "com.homeledger.android.ACTION_APPROVE_PENDING"
        const val ACTION_DISMISS_PENDING = "com.homeledger.android.ACTION_DISMISS_PENDING"
        const val EXTRA_CAPTURE_ID = "capture_id"
        const val EXTRA_NOTIF_ID = "notif_id"
    }

    fun ensureNotificationChannel() {
        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_CAPTURE,
            "自动记账回执与待确认提醒",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "支付通知解析完成后的自动入账回执（支持一键撤销）或待确认提醒"
        }
        mgr.createNotificationChannel(channel)
    }

    suspend fun processIncoming(
        packageName: String,
        title: String,
        text: String,
        timestampMs: Long = System.currentTimeMillis(),
        allowAnyPackage: Boolean = false
    ): PendingCaptureEntity? {
        val config = prefs.currentConfig()
        if (!allowAnyPackage && packageName !in config.watchedPackages) return null

        val parsedLocal = PaymentTextParser.parse(packageName, title, text, timestampMs) ?: return null
        val ledgerId = config.currentLedgerId
        if (ledgerId <= 0L) return null

        // 1. 60 秒跨通道滑动窗口去重检查
        val sinceMs = timestampMs - MultiChannelDedupEngine.WINDOW_MS
        val recent = db.dedupFingerprintDao().recentSince(sinceMs).map {
            FingerprintRecord(
                amountCents = it.amountCents,
                direction = it.direction,
                packageName = it.packageName,
                rawHash = it.rawHash,
                createdAtMs = it.createdAtMs,
                linkedTxnId = it.linkedTxnId,
                linkedCaptureId = it.linkedCaptureId
            )
        }
        val rawCombined = "${title.trim()} ${text.trim()}".trim()
        val dedup = MultiChannelDedupEngine.evaluate(
            recentRecords = recent,
            amountCents = parsedLocal.amountCents,
            direction = parsedLocal.txnType,
            packageName = packageName,
            rawText = rawCombined,
            nowMs = timestampMs
        )
        if (dedup.decision == DedupDecision.EXACT_SAME_NOTIFICATION) return null

        // 2. 混合解析：若开启后端 AI 且需要智能分类/账户匹配，则限时 3 秒调 /api/open/ai/bill (confirm=false)
        var resolvedAccountId: Long? = config.defaultAccountId.takeIf { it > 0L }
        var resolvedCategoryId: Long? = null
        var resolvedCategoryName: String? = parsedLocal.categoryHint
        var resolvedMerchant = parsedLocal.merchant
        var resolvedType = parsedLocal.txnType
        var confidence = parsedLocal.confidence

        if (config.useBackendAi && config.hasServerUrl && prefs.getToken().isNotBlank() && parsedLocal.needsAiEnrichment) {
            val aiResp = withTimeoutOrNull(3_000L) {
                runCatching {
                    client.api.analyzeBill(AiBillRequest(text = rawCombined, confirm = false))
                }.getOrNull()
            }
            val draft = aiResp?.drafts?.firstOrNull()
            if (draft != null && draft.amountCents > 0L) {
                if (draft.accountId != null && draft.accountId > 0L) resolvedAccountId = draft.accountId
                if (draft.categoryId != null && draft.categoryId > 0L) resolvedCategoryId = draft.categoryId
                if (!draft.categoryName.isNullOrBlank()) resolvedCategoryName = draft.categoryName
                if (!draft.merchant.isNullOrBlank()) resolvedMerchant = draft.merchant
                if (draft.type in setOf("expense", "income", "transfer", "refund")) resolvedType = draft.type
                confidence = maxOf(confidence, 0.88f)
            }
        }

        val enriched = parsedLocal.copy(
            txnType = resolvedType,
            merchant = resolvedMerchant,
            categoryHint = resolvedCategoryName,
            confidence = confidence
        )
        val decision = CaptureConfidenceRouter.decide(
            mode = config.captureMode,
            parsed = enriched,
            dedup = dedup,
            hasMappedAccount = resolvedAccountId != null && resolvedAccountId > 0L
        )
        if (decision.outcome == RouteOutcome.DROP_SILENT) return null

        val dedupKey = MultiChannelDedupEngine.buildClientDedupKey(ledgerId, enriched, dedup.rawHash)
        val initialStatus = when (decision.outcome) {
            RouteOutcome.AUTO_POST -> "AUTO_POSTED"
            RouteOutcome.MERGED_DUPLICATE -> "MERGED_DUPLICATE"
            else -> "PENDING"
        }

        val captureId = db.pendingCaptureDao().insert(
            PendingCaptureEntity(
                ledgerId = ledgerId,
                packageName = packageName,
                sourceLabel = enriched.sourceLabel,
                rawTitle = title.take(80),
                rawText = text.take(260),
                txnType = enriched.txnType,
                amountCents = enriched.amountCents,
                currency = enriched.currency,
                merchant = enriched.merchant,
                accountHint = enriched.accountHint,
                accountId = resolvedAccountId,
                categoryName = resolvedCategoryName,
                categoryId = resolvedCategoryId,
                note = enriched.note,
                txnDate = enriched.txnDate,
                txnTime = enriched.txnTime,
                confidence = enriched.confidence,
                reason = decision.reason,
                status = initialStatus,
                dedupKey = dedupKey,
                createdAtMs = timestampMs
            )
        )

        db.dedupFingerprintDao().insert(
            DedupFingerprintEntity(
                ledgerId = ledgerId,
                amountCents = enriched.amountCents,
                direction = enriched.txnType,
                packageName = packageName,
                rawHash = dedup.rawHash,
                linkedCaptureId = captureId,
                createdAtMs = timestampMs
            )
        )
        db.dedupFingerprintDao().pruneOlderThan(timestampMs - 300_000L)

        val saved = db.pendingCaptureDao().getById(captureId) ?: return null
        when (decision.outcome) {
            RouteOutcome.AUTO_POST -> {
                enqueueCreateTransaction(saved)
                postResultNotification(saved, isAutoPosted = true)
            }
            RouteOutcome.PENDING_INBOX -> {
                postResultNotification(saved, isAutoPosted = false)
            }
            else -> Unit
        }
        return saved
    }

    suspend fun approvePendingCapture(captureId: Long) {
        val item = db.pendingCaptureDao().getById(captureId) ?: return
        if (item.status != "PENDING") return
        db.pendingCaptureDao().updateStatus(captureId, "APPROVED", item.remoteTxnId)
        enqueueCreateTransaction(item.copy(status = "APPROVED"))
    }

    suspend fun approveEditedCapture(
        captureId: Long,
        type: String,
        amountCents: Long,
        merchant: String,
        accountId: Long?,
        categoryId: Long?,
        note: String
    ) {
        val item = db.pendingCaptureDao().getById(captureId) ?: return
        db.pendingCaptureDao().updateEdited(
            id = captureId,
            type = type,
            amountCents = amountCents,
            merchant = merchant,
            accountId = accountId,
            categoryId = categoryId,
            note = note,
            status = "APPROVED"
        )
        val updated = db.pendingCaptureDao().getById(captureId) ?: return
        enqueueCreateTransaction(updated)
    }

    suspend fun enqueueManualTransaction(ledgerId: Long, req: CreateTxnRequest) {
        val dedupKey = req.clientDedupKey ?: "man_${ledgerId}_${System.currentTimeMillis()}"
        val payload = req.copy(clientDedupKey = dedupKey)
        db.syncQueueDao().enqueue(
            SyncQueueEntity(
                ledgerId = ledgerId,
                clientDedupKey = dedupKey,
                actionType = "CREATE_TXN",
                payloadJson = client.json.encodeToString(payload),
                captureId = null
            )
        )
        SyncQueueWorker.enqueue(context)
    }

    suspend fun dismissPendingCapture(captureId: Long) {
        db.pendingCaptureDao().updateStatus(captureId, "DISMISSED", null)
    }

    suspend fun undoAutoPostedCapture(captureId: Long) {
        val item = db.pendingCaptureDao().getById(captureId) ?: return
        db.pendingCaptureDao().updateStatus(captureId, "UNDONE", item.remoteTxnId)
        val remoteId = item.remoteTxnId ?: return
        db.syncQueueDao().enqueue(
            SyncQueueEntity(
                ledgerId = item.ledgerId,
                clientDedupKey = "undo_${item.dedupKey}",
                actionType = "DELETE_TXN",
                payloadJson = remoteId.toString(),
                captureId = item.id
            )
        )
        SyncQueueWorker.enqueue(context)
    }

    suspend fun enqueueCreateTransaction(item: PendingCaptureEntity) {
        val req = CreateTxnRequest(
            type = item.txnType,
            amountCents = item.amountCents,
            currency = item.currency,
            accountId = item.accountId,
            categoryId = item.categoryId,
            txnDate = item.txnDate,
            txnTime = item.txnTime,
            merchant = item.merchant,
            note = item.note,
            source = "android_auto",
            clientDedupKey = item.dedupKey
        )
        db.syncQueueDao().enqueue(
            SyncQueueEntity(
                ledgerId = item.ledgerId,
                clientDedupKey = item.dedupKey,
                actionType = "CREATE_TXN",
                payloadJson = client.json.encodeToString(req),
                captureId = item.id
            )
        )
        SyncQueueWorker.enqueue(context)
    }

    private fun postResultNotification(item: PendingCaptureEntity, isAutoPosted: Boolean) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        ensureNotificationChannel()
        val notifId = (item.id % 100000L).toInt() + 2000
        val amountText = formatMoney(item.amountCents, item.currency)
        val typeText = when (item.txnType) {
            "income" -> "收入"
            "transfer" -> "转账"
            "refund" -> "退款"
            else -> "支出"
        }

        val openIntent = PendingIntent.getActivity(
            context, notifId,
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, CHANNEL_CAPTURE)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentIntent(openIntent)
            .setAutoCancel(true)

        if (isAutoPosted) {
            val undoPending = PendingIntent.getBroadcast(
                context, notifId + 1,
                Intent(context, CaptureActionReceiver::class.java).apply {
                    action = ACTION_UNDO_TXN
                    putExtra(EXTRA_CAPTURE_ID, item.id)
                    putExtra(EXTRA_NOTIF_ID, notifId)
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder
                .setContentTitle("已自动记$typeText $amountText · ${item.merchant}")
                .setContentText("${item.sourceLabel} · ${item.categoryName ?: "默认分类"}（点击查看或一键撤销）")
                .addAction(0, "一键撤销", undoPending)
        } else {
            val approvePending = PendingIntent.getBroadcast(
                context, notifId + 2,
                Intent(context, CaptureActionReceiver::class.java).apply {
                    action = ACTION_APPROVE_PENDING
                    putExtra(EXTRA_CAPTURE_ID, item.id)
                    putExtra(EXTRA_NOTIF_ID, notifId)
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val dismissPending = PendingIntent.getBroadcast(
                context, notifId + 3,
                Intent(context, CaptureActionReceiver::class.java).apply {
                    action = ACTION_DISMISS_PENDING
                    putExtra(EXTRA_CAPTURE_ID, item.id)
                    putExtra(EXTRA_NOTIF_ID, notifId)
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder
                .setContentTitle("待确认$typeText $amountText · ${item.merchant}")
                .setContentText("${item.reason}（${item.sourceLabel}）")
                .addAction(0, "确认入账", approvePending)
                .addAction(0, "忽略", dismissPending)
        }

        NotificationManagerCompat.from(context).notify(notifId, builder.build())
    }
}
