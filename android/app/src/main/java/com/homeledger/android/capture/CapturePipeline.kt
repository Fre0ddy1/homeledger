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
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.AiBillRequest
import com.homeledger.android.core.network.CreateTxnRequest
import com.homeledger.android.core.network.DualUrlClient
import com.homeledger.android.core.prefs.AppPrefs
import com.homeledger.android.core.ui.components.formatMoney
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.encodeToString
import retrofit2.HttpException
import java.io.IOException

data class ApproveResult(
    val success: Boolean,
    val remoteTxnId: Long? = null,
    val queuedOffline: Boolean = false,
    val needsAccount: Boolean = false,
    val message: String
)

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

        /**
         * 根据通知提取的账户提示（如「招商银行储蓄卡(8812)」「支付宝花呗」「微信零钱」）匹配用户真实账户。
         * - 若提示为「未指明付款卡」，返回 null（等待银行通知校准或人工指定，绝不误挂到支付宝/微信余额）；
         * - 同银行同时存在储蓄卡和信用卡时，按提示中的「信用卡/储蓄卡」精准区分。
         */
        fun matchAccountByHint(hint: String, accounts: List<AccountDto>, txnType: String = "expense"): Long? {
            if (hint.isBlank() || hint.contains("未指明") || accounts.isEmpty()) return null
            val active = accounts.filter { it.supportsTxnType(txnType) }
            if (active.isEmpty()) return null
            val normalized = hint.trim().lowercase()
            val wantCredit = normalized.contains("信用卡") || normalized.contains("贷记卡") || normalized.contains("掌上生活")
            val wantDebit = normalized.contains("储蓄卡") || normalized.contains("借记卡") || normalized.contains("一卡通")

            fun preferCardKind(candidates: List<AccountDto>): AccountDto? {
                if (candidates.isEmpty()) return null
                if (wantCredit) candidates.firstOrNull { it.isCreditType }?.let { return it }
                if (wantDebit) candidates.firstOrNull { !it.isLiabilityType }?.let { return it }
                return candidates.first()
            }

            // 1. 尾号 4 位数字优先匹配（如 8812）
            val tail = Regex("(\\d{4})").find(normalized)?.groupValues?.get(1)
            if (tail != null) {
                preferCardKind(active.filter { it.name.contains(tail) })?.let { return it.id }
            }

            // 2. 精准名称包含匹配
            val nameHits = active.filter {
                val n = it.name.trim().lowercase()
                n == normalized || n.contains(normalized) || normalized.contains(n)
            }
            preferCardKind(nameHits)?.let { return it.id }

            // 3. 机构关键词匹配（真实银行优先于通道）
            val bankAliases = listOf(
                listOf("花呗") to listOf("花呗"),
                listOf("白条") to listOf("白条"),
                listOf("分付") to listOf("分付"),
                listOf("零钱通") to listOf("零钱通"),
                listOf("余额宝") to listOf("余额宝"),
                listOf("招商", "招行") to listOf("招商", "招行"),
                listOf("工商", "工行") to listOf("工商", "工行"),
                listOf("建设", "建行") to listOf("建设", "建行"),
                listOf("农业", "农行") to listOf("农业", "农行"),
                listOf("中国银行", "中行") to listOf("中国银行", "中行"),
                listOf("交通", "交行") to listOf("交通", "交行"),
                listOf("邮储", "邮政") to listOf("邮储", "邮政"),
                listOf("中信") to listOf("中信"),
                listOf("光大") to listOf("光大"),
                listOf("浦发") to listOf("浦发"),
                listOf("广发") to listOf("广发"),
                listOf("兴业") to listOf("兴业"),
                listOf("平安") to listOf("平安"),
                listOf("民生") to listOf("民生"),
                listOf("云闪付") to listOf("云闪付"),
                listOf("零钱", "微信") to listOf("微信", "零钱"),
                listOf("支付宝") to listOf("支付宝")
            )
            for ((hintKeys, accKeys) in bankAliases) {
                if (hintKeys.any { normalized.contains(it) }) {
                    val matched = active.filter { acc ->
                        accKeys.any { k ->
                            acc.name.contains(k, ignoreCase = true) ||
                                (acc.logoName ?: "").contains(k, ignoreCase = true) ||
                                (acc.institution ?: "").contains(k, ignoreCase = true)
                        }
                    }
                    preferCardKind(matched)?.let { return it.id }
                }
            }
            return null
        }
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

        // 2. 尝试匹配真实账户（先按通知账户提示智能匹配，若未指明付款卡则不盲目回落到默认兜底账户）
        var resolvedAccountId: Long? = null
        var remoteAccounts: List<AccountDto> = emptyList()
        if (config.hasServerUrl && prefs.getToken().isNotBlank()) {
            remoteAccounts = withTimeoutOrNull(2_000L) {
                runCatching { client.api.accounts().accounts }.getOrNull()
            }.orEmpty()
            resolvedAccountId = matchAccountByHint(parsedLocal.accountHint, remoteAccounts, parsedLocal.txnType)
            if (resolvedAccountId == null && parsedLocal.hasExplicitFundingSource && config.defaultAccountId > 0L) {
                val allowed = remoteAccounts.none { it.id == config.defaultAccountId && !it.supportsTxnType(parsedLocal.txnType) }
                if (allowed) resolvedAccountId = config.defaultAccountId
            }
        } else if (parsedLocal.hasExplicitFundingSource && config.defaultAccountId > 0L) {
            resolvedAccountId = config.defaultAccountId
        }

        // 2.5 通道升级：若 60 秒前先来了支付宝/微信通道待确认通知，现在真实银行卡（如招行）通知到达，自动升级其真实扣款卡！
        if (dedup.decision == DedupDecision.CROSS_CHANNEL_DUPLICATE && parsedLocal.isBankSource) {
            val prevCaptureId = dedup.matched?.linkedCaptureId
            if (prevCaptureId != null) {
                val prev = db.pendingCaptureDao().getById(prevCaptureId)
                if (prev != null && prev.status == "PENDING" && prev.packageName in setOf("com.eg.android.AlipayGphone", "com.tencent.mm")) {
                    db.pendingCaptureDao().upgradeFundingAccount(
                        id = prev.id,
                        accountId = resolvedAccountId ?: prev.accountId,
                        accountHint = parsedLocal.accountHint,
                        reason = "已由${parsedLocal.sourceLabel}通知自动校准真实扣款卡：${parsedLocal.accountHint}"
                    )
                    return db.pendingCaptureDao().getById(prev.id)
                }
            }
        }

        // 3. 混合解析：若开启后端 AI 且需要智能分类/商家补全，限时 3 秒调 /api/open/ai/bill (confirm=false)
        //    保护原则：绝不用 AI 的猜测覆盖本地已精准匹配的银行卡，也绝不把本地已识别的收入/退款翻成支出！
        var resolvedCategoryId: Long? = null
        var resolvedCategoryName: String? = parsedLocal.categoryHint
        var resolvedMerchant = parsedLocal.merchant
        val resolvedType = parsedLocal.txnType
        var confidence = parsedLocal.confidence

        if (config.useBackendAi && config.hasServerUrl && prefs.getToken().isNotBlank() && parsedLocal.needsAiEnrichment) {
            val aiResp = withTimeoutOrNull(3_000L) {
                runCatching {
                    client.api.analyzeBill(AiBillRequest(text = rawCombined, confirm = false))
                }.getOrNull()
            }
            val draft = aiResp?.drafts?.firstOrNull()
            if (draft != null && draft.amountCents > 0L) {
                if (resolvedAccountId == null && parsedLocal.hasExplicitFundingSource && draft.accountId != null && draft.accountId > 0L) {
                    val okAcc = remoteAccounts.none { it.id == draft.accountId && !it.supportsTxnType(resolvedType) }
                    if (okAcc) resolvedAccountId = draft.accountId
                }
                if (draft.categoryId != null && draft.categoryId > 0L) resolvedCategoryId = draft.categoryId
                if (!draft.categoryName.isNullOrBlank()) resolvedCategoryName = draft.categoryName
                if (!draft.merchant.isNullOrBlank()) resolvedMerchant = draft.merchant
                if (parsedLocal.hasExplicitFundingSource) {
                    confidence = maxOf(confidence, 0.88f)
                }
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
            RouteOutcome.AUTO_POST -> "QUEUED_SYNC"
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

        var saved = db.pendingCaptureDao().getById(captureId) ?: return null
        when (decision.outcome) {
            RouteOutcome.AUTO_POST -> {
                val res = submitCaptureNowOrQueue(saved, targetStatusOnSuccess = "AUTO_POSTED")
                saved = db.pendingCaptureDao().getById(captureId) ?: saved
                postResultNotification(saved, isAutoPosted = res.success || res.queuedOffline)
            }
            RouteOutcome.PENDING_INBOX -> {
                postResultNotification(saved, isAutoPosted = false)
            }
            else -> Unit
        }
        return saved
    }

    /**
     * 一键确认入账：
     * 1. 若缺少账户，先尝试自动匹配账户或兜底默认账户；仍无账户则提示用户点「编辑」指定账户，绝不静默丢单；
     * 2. 立即直连服务端 POST /api/open/transactions；
     * 3. 服务端返回 4xx 校验错误时保留 PENDING 状态并把真实错误展示给用户；
     * 4. 仅在真正断网时写入离线队列并标记 QUEUED_SYNC（待联网补传）。
     */
    suspend fun approvePendingCapture(captureId: Long): ApproveResult {
        val item = db.pendingCaptureDao().getById(captureId)
            ?: return ApproveResult(false, message = "记录不存在")
        if (item.status == "APPROVED" && item.remoteTxnId != null) {
            return ApproveResult(true, remoteTxnId = item.remoteTxnId, message = "该笔交易已入账（#${item.remoteTxnId}）")
        }
        if (item.txnType == "transfer") {
            return ApproveResult(
                success = false,
                needsAccount = true,
                message = "转账/基金理财申购需要指定转入账户或确认类型，请点击「编辑」后入账"
            )
        }

        var accountId = item.accountId
        if (accountId == null || accountId <= 0L) {
            val cfg = prefs.currentConfig()
            val remoteAccounts = runCatching { client.api.accounts().accounts }.getOrDefault(emptyList())
            accountId = matchAccountByHint(item.accountHint, remoteAccounts, item.txnType)
                ?: cfg.defaultAccountId.takeIf { id -> id > 0L && remoteAccounts.none { it.id == id && !it.supportsTxnType(item.txnType) } }
                ?: remoteAccounts.firstOrNull { it.supportsTxnType(item.txnType) }?.id
            if (accountId != null && accountId > 0L) {
                db.pendingCaptureDao().updateEdited(
                    id = item.id,
                    type = item.txnType,
                    amountCents = item.amountCents,
                    merchant = item.merchant,
                    accountId = accountId,
                    categoryId = item.categoryId,
                    note = item.note,
                    status = item.status
                )
            }
        }

        if (accountId == null || accountId <= 0L) {
            return ApproveResult(
                success = false,
                needsAccount = true,
                message = "该笔通知尚未指定账户，请点击「编辑」选择入账账户后再确认"
            )
        }

        val ready = db.pendingCaptureDao().getById(captureId) ?: item.copy(accountId = accountId)
        return submitCaptureNowOrQueue(ready, targetStatusOnSuccess = "APPROVED")
    }

    suspend fun approveEditedCapture(
        captureId: Long,
        type: String,
        amountCents: Long,
        merchant: String,
        accountId: Long?,
        toAccountId: Long? = null,
        categoryId: Long?,
        note: String
    ): ApproveResult {
        if (accountId == null || accountId <= 0L) {
            return ApproveResult(false, needsAccount = true, message = "请先选择入账账户")
        }
        if (type == "transfer" && (toAccountId == null || toAccountId <= 0L || toAccountId == accountId)) {
            return ApproveResult(false, message = "转账/还款需要选择不同的转入账户")
        }
        db.pendingCaptureDao().updateEdited(
            id = captureId,
            type = type,
            amountCents = amountCents,
            merchant = merchant,
            accountId = accountId,
            categoryId = categoryId,
            note = note,
            status = "PENDING"
        )
        val updated = db.pendingCaptureDao().getById(captureId)
            ?: return ApproveResult(false, message = "记录不存在")
        return submitCaptureNowOrQueue(updated, targetStatusOnSuccess = "APPROVED", toAccountId = toAccountId)
    }

    private suspend fun submitCaptureNowOrQueue(
        item: PendingCaptureEntity,
        targetStatusOnSuccess: String,
        toAccountId: Long? = null
    ): ApproveResult {
        val req = CreateTxnRequest(
            type = item.txnType,
            amountCents = item.amountCents,
            currency = item.currency,
            accountId = item.accountId,
            toAccountId = if (item.txnType == "transfer") toAccountId else null,
            categoryId = if (item.txnType == "expense" || item.txnType == "income") item.categoryId else null,
            txnDate = item.txnDate,
            txnTime = item.txnTime,
            merchant = item.merchant,
            note = item.note,
            source = "android_auto",
            clientDedupKey = item.dedupKey
        )

        return try {
            val resp = client.api.createTransaction(req)
            if (resp.ok && resp.id > 0L) {
                db.pendingCaptureDao().updateStatus(item.id, targetStatusOnSuccess, resp.id)
                val suffix = if (resp.deduplicated) "（幂等复用 #${resp.id}）" else "（#${resp.id}）"
                ApproveResult(
                    success = true,
                    remoteTxnId = resp.id,
                    message = "已实时入账到家账簿$suffix"
                )
            } else {
                val err = resp.error ?: "服务端未返回有效交易编号"
                db.pendingCaptureDao().updateStatusAndReason(item.id, "PENDING", "入账被拒绝：$err")
                ApproveResult(success = false, message = "入账失败：$err")
            }
        } catch (http: HttpException) {
            val err = client.extractErrorMessage(http)
            db.pendingCaptureDao().updateStatusAndReason(item.id, "PENDING", "入账失败：$err")
            ApproveResult(success = false, message = "服务端拒绝入账：$err")
        } catch (io: IOException) {
            // 仅在真正断网/超时时进入离线队列并如实标为 QUEUED_SYNC
            db.pendingCaptureDao().updateStatusAndReason(item.id, "QUEUED_SYNC", "离线待同步：${io.message ?: "网络不可达"}")
            enqueueCreateTransactionRequest(item.ledgerId, item.id, req)
            ApproveResult(
                success = false,
                queuedOffline = true,
                message = "当前网络不可达，已加入离线队列，联网后将自动补传"
            )
        } catch (e: Exception) {
            val err = client.extractErrorMessage(e)
            db.pendingCaptureDao().updateStatusAndReason(item.id, "PENDING", "入账异常：$err")
            ApproveResult(success = false, message = "入账异常：$err")
        }
    }

    suspend fun dismissPendingCapture(captureId: Long) {
        db.pendingCaptureDao().updateStatus(captureId, "DISMISSED", null)
    }

    suspend fun undoAutoPostedCapture(captureId: Long): ApproveResult {
        val item = db.pendingCaptureDao().getById(captureId)
            ?: return ApproveResult(false, message = "记录不存在")
        val remoteId = item.remoteTxnId
        if (remoteId == null || remoteId <= 0L) {
            db.pendingCaptureDao().updateStatus(captureId, "UNDONE", null)
            return ApproveResult(true, message = "已撤销本地待同步记录")
        }
        return try {
            client.api.deleteTransaction(remoteId)
            db.pendingCaptureDao().updateStatus(captureId, "UNDONE", remoteId)
            ApproveResult(true, remoteTxnId = remoteId, message = "已从服务器撤销交易 #$remoteId")
        } catch (io: IOException) {
            db.pendingCaptureDao().updateStatus(captureId, "UNDONE", remoteId)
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
            ApproveResult(false, queuedOffline = true, message = "网络断开，撤销请求已排队等待补传")
        } catch (e: Exception) {
            ApproveResult(false, message = "撤销失败：${client.extractErrorMessage(e)}")
        }
    }

    private suspend fun enqueueCreateTransactionRequest(ledgerId: Long, captureId: Long?, req: CreateTxnRequest) {
        val key = req.clientDedupKey ?: "and_${ledgerId}_${System.currentTimeMillis()}"
        db.syncQueueDao().enqueue(
            SyncQueueEntity(
                ledgerId = ledgerId,
                clientDedupKey = key,
                actionType = "CREATE_TXN",
                payloadJson = client.json.encodeToString(req.copy(clientDedupKey = key)),
                captureId = captureId
            )
        )
        SyncQueueWorker.enqueue(context)
    }

    suspend fun enqueueManualTransaction(ledgerId: Long, req: CreateTxnRequest) {
        val dedupKey = req.clientDedupKey ?: "man_${ledgerId}_${System.currentTimeMillis()}"
        enqueueCreateTransactionRequest(ledgerId, null, req.copy(clientDedupKey = dedupKey))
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
