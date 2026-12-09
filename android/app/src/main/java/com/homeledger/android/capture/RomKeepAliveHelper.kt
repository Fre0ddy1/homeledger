package com.homeledger.android.capture

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

data class KeepAliveStatus(
    val notificationListenerGranted: Boolean,
    val batteryOptimizationIgnored: Boolean,
    val postNotificationsEnabled: Boolean,
    val romBrandLabel: String,
    val romTips: List<String>
)

/**
 * 主流国产 ROM（小米 HyperOS / 华为 HarmonyOS / OPPO ColorOS / vivo OriginOS / 三星 OneUI / 原生）
 * 后台通知监听保活体检与一键跳转引导。
 */
object RomKeepAliveHelper {

    fun inspect(context: Context): KeepAliveStatus {
        val enabledListeners = NotificationManagerCompat.getEnabledListenerPackages(context)
        val listenerGranted = context.packageName in enabledListeners
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryIgnored = pm.isIgnoringBatteryOptimizations(context.packageName)
        val postEnabled = NotificationManagerCompat.from(context).areNotificationsEnabled()

        val brand = Build.MANUFACTURER.orEmpty().lowercase()
        val (label, tips) = when {
            brand.contains("xiaomi") || brand.contains("redmi") || brand.contains("poco") -> "小米 / 红米 (HyperOS / MIUI)" to listOf(
                "1. 在「应用设置 → 权限管理 → 自启动」中打开家账簿自启动",
                "2. 在「省电策略」中设为「无限制」",
                "3. 多任务界面下拉锁定家账簿，避免一键清理回收通知监听"
            )
            brand.contains("huawei") || brand.contains("honor") -> "华为 / 荣耀 (HarmonyOS / MagicOS)" to listOf(
                "1. 在「手机管家 → 应用启动管理」关闭自动管理，手动开启自启动与后台活动",
                "2. 在「电池 → 应用耗电管理」允许后台高耗电",
                "3. 确保微信/支付宝/银行 App 的系统通知横幅已开启"
            )
            brand.contains("oppo") || brand.contains("oneplus") || brand.contains("realme") -> "OPPO / 一加 / 真我 (ColorOS)" to listOf(
                "1. 在「应用管理 → 耗电管理」允许完全后台行为与自启动",
                "2. 在多任务卡片右上角点击锁定家账簿"
            )
            brand.contains("vivo") || brand.contains("iqoo") -> "vivo / iQOO (OriginOS)" to listOf(
                "1. 在「i 管家 → 应用管理 → 权限管理」允许自启动",
                "2. 在「电池 → 后台耗电管理」设为允许后台高耗电"
            )
            brand.contains("samsung") -> "三星 (OneUI)" to listOf(
                "1. 在「电池 → 后台使用限制」将家账簿加入「从不休眠的应用」",
                "2. 在应用信息 → 电池设为「不受限制」"
            )
            else -> "通用 Android (${Build.MANUFACTURER})" to listOf(
                "1. 授予「通知使用权」以实时读取支付动账通知",
                "2. 将电池优化设为「不受限制」确保后台常驻"
            )
        }
        return KeepAliveStatus(
            notificationListenerGranted = listenerGranted,
            batteryOptimizationIgnored = batteryIgnored,
            postNotificationsEnabled = postEnabled,
            romBrandLabel = label,
            romTips = tips
        )
    }

    fun openNotificationListenerSettings(context: Context) {
        val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { context.startActivity(intent) }
    }

    fun openBatteryOptimizationSettings(context: Context) {
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:${context.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { context.startActivity(direct) }.onFailure {
            val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            runCatching { context.startActivity(fallback) }
        }
    }

    fun openAccessibilitySettings(context: Context) {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { context.startActivity(intent) }
    }

    fun openRomAutoStartSettings(context: Context) {
        val brand = Build.MANUFACTURER.orEmpty().lowercase()
        val candidates = when {
            brand.contains("xiaomi") || brand.contains("redmi") -> listOf(
                ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")
            )
            brand.contains("huawei") || brand.contains("honor") -> listOf(
                ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity")
            )
            brand.contains("oppo") || brand.contains("oneplus") -> listOf(
                ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity")
            )
            brand.contains("vivo") || brand.contains("iqoo") -> listOf(
                ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity")
            )
            else -> emptyList()
        }
        for (cn in candidates) {
            val i = Intent().setComponent(cn).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (runCatching { context.startActivity(i) }.isSuccess) return
        }
        val appDetails = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:${context.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { context.startActivity(appDetails) }
    }
}
