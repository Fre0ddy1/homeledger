package com.homeledger.android.capture

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.homeledger.android.HomeLedgerApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * 可选无障碍增强服务（默认关闭）：
 * 仅当用户在 App 设置页显式打开「无障碍支付页增强」且系统授予无障碍权限时，
 * 才在支付结果页读取关键结果文本，交由同一套噪声过滤 + 60秒去重管线处理。
 */
class OptionalPaymentAccessibilityService : AccessibilityService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var lastScanMs: Long = 0L

    private val RESULT_ANCHORS = listOf("支付成功", "付款成功", "交易成功", "扣款成功", "收款成功", "账单详情")

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        event ?: return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == applicationContext.packageName) return
        val now = System.currentTimeMillis()
        if (now - lastScanMs < 1500L) return

        val app = applicationContext as? HomeLedgerApp ?: return
        val root = rootInActiveWindow ?: return
        val collected = StringBuilder()
        collectVisibleText(root, collected, maxChars = 400)
        val snapshot = collected.toString().trim()
        if (snapshot.length < 8) return
        if (RESULT_ANCHORS.none { snapshot.contains(it) }) return

        lastScanMs = now
        scope.launch {
            runCatching {
                val cfg = app.container.prefs.currentConfig()
                if (!cfg.accessibilityEnhanced) return@launch
                app.container.capturePipeline.processIncoming(
                    packageName = pkg,
                    title = "支付结果页",
                    text = snapshot,
                    timestampMs = now
                )
            }
        }
    }

    private fun collectVisibleText(node: AccessibilityNodeInfo?, out: StringBuilder, maxChars: Int) {
        if (node == null || out.length >= maxChars) return
        val t = node.text?.toString()?.trim()
        if (!t.isNullOrBlank()) {
            if (out.isNotEmpty()) out.append(' ')
            out.append(t)
        }
        for (i in 0 until node.childCount) {
            if (out.length >= maxChars) break
            collectVisibleText(node.getChild(i), out, maxChars)
        }
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
