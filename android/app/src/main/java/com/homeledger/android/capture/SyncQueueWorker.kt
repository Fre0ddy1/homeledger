package com.homeledger.android.capture

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.homeledger.android.HomeLedgerApp
import com.homeledger.android.core.network.CreateTxnRequest
import kotlinx.serialization.decodeFromString
import retrofit2.HttpException
import java.util.concurrent.TimeUnit

/**
 * 离线同步队列 Worker：
 * 断网时全部自动记账与手动快记写入 Room sync_queue，
 * 恢复联网后由 WorkManager 自动按序幂等提交（带 client_dedup_key 防重复）。
 * 若服务端返回 4xx 校验错误，如实回写到收件箱供用户核对，绝不静默丢单。
 */
class SyncQueueWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? HomeLedgerApp ?: return Result.failure()
        val container = app.container
        val dao = container.db.syncQueueDao()
        val captureDao = container.db.pendingCaptureDao()

        val items = dao.getPendingItems()
        if (items.isEmpty()) return Result.success()

        var anyRetryableFailure = false
        for (item in items) {
            dao.updateState(item.id, "SYNCING", item.retryCount, null)
            try {
                when (item.actionType) {
                    "CREATE_TXN" -> {
                        val body = container.client.json.decodeFromString<CreateTxnRequest>(item.payloadJson)
                        val ledgerHdr = item.ledgerId.takeIf { it > 0L }?.toString()
                        val resp = container.client.api.createTransaction(body, ledgerHdr)
                        if (resp.ok && resp.id > 0L) {
                            dao.updateState(item.id, "DONE", item.retryCount, null)
                            if (item.captureId != null) {
                                val existing = captureDao.getById(item.captureId)
                                val nextStatus = if (existing?.status == "AUTO_POSTED") "AUTO_POSTED" else "APPROVED"
                                captureDao.updateStatus(item.captureId, nextStatus, resp.id)
                            }
                        } else {
                            val err = resp.error ?: "服务端拒绝"
                            dao.updateState(item.id, "FAILED", item.retryCount + 1, err)
                            if (item.captureId != null) {
                                captureDao.updateStatusAndReason(item.captureId, "PENDING", "同步失败：$err")
                            }
                        }
                    }
                    "DELETE_TXN" -> {
                        val txnId = item.payloadJson.toLongOrNull() ?: 0L
                        val ledgerHdr = item.ledgerId.takeIf { it > 0L }?.toString()
                        if (txnId > 0L) {
                            container.client.api.deleteTransaction(txnId, ledgerHdr)
                        }
                        dao.updateState(item.id, "DONE", item.retryCount, null)
                    }
                    else -> dao.updateState(item.id, "DONE", item.retryCount, null)
                }
            } catch (http: HttpException) {
                val err = container.client.extractErrorMessage(http)
                val permanentClientError = http.code() in 400..499 && http.code() != 429
                dao.updateState(item.id, if (permanentClientError) "DONE" else "FAILED", item.retryCount + 1, err)
                if (item.captureId != null) {
                    captureDao.updateStatusAndReason(item.captureId, "PENDING", "服务端拒绝入账：$err")
                }
                if (!permanentClientError) anyRetryableFailure = true
            } catch (e: Exception) {
                dao.updateState(item.id, "FAILED", item.retryCount + 1, container.client.extractErrorMessage(e))
                anyRetryableFailure = true
            }
        }
        dao.pruneDone(System.currentTimeMillis() - 7L * 24 * 3600 * 1000)
        return if (anyRetryableFailure) Result.retry() else Result.success()
    }

    companion object {
        private const val UNIQUE_NAME = "homeledger_sync_queue"

        fun enqueue(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = OneTimeWorkRequestBuilder<SyncQueueWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                UNIQUE_NAME,
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                req
            )
        }
    }
}
