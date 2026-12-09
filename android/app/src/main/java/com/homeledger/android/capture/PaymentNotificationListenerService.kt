package com.homeledger.android.capture

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.homeledger.android.HomeLedgerApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * 主力支付通知监听服务（NotificationListenerService）：
 * - 无需无障碍权限，低功耗常驻后台；
 * - 实时读取微信、支付宝、云闪付及主流银行 App / 短信的动账通知；
 * - 忽略本应用自身通知，避免自循环。
 */
class PaymentNotificationListenerService : NotificationListenerService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        sbn ?: return
        val pkg = sbn.packageName ?: return
        if (pkg == applicationContext.packageName) return
        val notification = sbn.notification ?: return
        val extras = notification.extras ?: return

        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val text = bigText ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        if (title.isBlank() && text.isBlank()) return

        val app = applicationContext as? HomeLedgerApp ?: return
        val postTime = if (sbn.postTime > 0L) sbn.postTime else System.currentTimeMillis()
        scope.launch {
            runCatching {
                app.container.capturePipeline.processIncoming(
                    packageName = pkg,
                    title = title,
                    text = text,
                    timestampMs = postTime
                )
            }
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
