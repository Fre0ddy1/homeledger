package com.homeledger.android.feature.settings

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.homeledger.android.AppContainer
import com.homeledger.android.capture.RomKeepAliveHelper
import com.homeledger.android.capture.SyncQueueWorker
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.LedgerDto
import com.homeledger.android.core.prefs.AppConfig
import com.homeledger.android.core.prefs.CaptureMode
import com.homeledger.android.core.prefs.ThemeMode
import com.homeledger.android.core.ui.components.AccountSelectorField
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.launch

private val WATCHABLE_APPS = listOf(
    "com.tencent.mm" to "微信 / 微信支付",
    "com.eg.android.AlipayGphone" to "支付宝 / 花呗",
    "com.unionpay" to "云闪付",
    "cmb.pb" to "招商银行",
    "com.cmbchina.ccd.pluto.cmbActivity" to "掌上生活",
    "com.icbc" to "工商银行",
    "com.chinamworld.main" to "建设银行",
    "com.android.bankabc" to "农业银行",
    "com.chinamworld.bocmbci" to "中国银行",
    "com.bankcomm.Bankcomm" to "交通银行",
    "com.pingan.paces.ccms" to "平安口袋银行",
    "com.android.mms" to "系统短信（银行动账短信）",
    "com.miui.mms" to "小米短信",
    "com.huawei.mms" to "华为短信",
    "com.coloros.mms" to "OPPO 短信",
    "com.vivo.mms" to "vivo 短信"
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    container: AppContainer,
    onBack: () -> Unit,
    onLoggedOut: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val config by container.prefs.configFlow.collectAsState(initial = AppConfig())
    val syncItems by container.db.syncQueueDao().observeAll().collectAsState(initial = emptyList())
    var ledgers by remember { mutableStateOf<List<LedgerDto>>(emptyList()) }
    var accounts by remember { mutableStateOf<List<AccountDto>>(emptyList()) }
    var keepAliveTick by remember { mutableStateOf(0) }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) keepAliveTick++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val keepAlive = remember(keepAliveTick) { RomKeepAliveHelper.inspect(context) }

    LaunchedEffect(config.currentLedgerId) {
        ledgers = runCatching { container.client.api.ledgers().ledgers }.getOrDefault(emptyList())
        accounts = runCatching { container.client.api.accounts().accounts.filter { !it.isArchived } }.getOrDefault(emptyList())
    }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("设置与后台监听保活", fontWeight = FontWeight.Bold) },
            navigationIcon = {
                IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, contentDescription = "返回") }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // 账号与账本切换
            item {
                HomeCard(title = "当前登录与账本") {
                    Text(
                        text = "${config.displayName.ifBlank { config.username }} · ${if (config.tokenScope == "mobile") "设备令牌模式（支持切换账本）" else "单账本 API Key 模式"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "当前通道：${container.client.currentActiveBaseUrl().ifBlank { config.lanBaseUrl.ifBlank { config.wanBaseUrl } }}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                    if (config.tokenScope == "mobile" && ledgers.isNotEmpty()) {
                        Spacer(Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            ledgers.forEach { l ->
                                FilterChip(
                                    selected = l.id == config.currentLedgerId,
                                    onClick = { scope.launch { container.prefs.setCurrentLedgerId(l.id) } },
                                    label = { Text("${l.icon} ${l.name}") }
                                )
                            }
                        }
                    }
                }
            }

            // 自动记账策略
            item {
                HomeCard(title = "实时通知自动记账策略") {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FilterChip(
                            selected = config.captureMode == CaptureMode.SMART,
                            onClick = { scope.launch { container.prefs.setCaptureMode(CaptureMode.SMART) } },
                            label = { Text("智能分流（推荐）") }
                        )
                        FilterChip(
                            selected = config.captureMode == CaptureMode.ALWAYS_CONFIRM,
                            onClick = { scope.launch { container.prefs.setCaptureMode(CaptureMode.ALWAYS_CONFIRM) } },
                            label = { Text("全部确认后再入账") }
                        )
                        FilterChip(
                            selected = config.captureMode == CaptureMode.AUTO_POST,
                            onClick = { scope.launch { container.prefs.setCaptureMode(CaptureMode.AUTO_POST) } },
                            label = { Text("全自动直接入账") }
                        )
                    }
                    Spacer(Modifier.height(10.dp))

                    AccountSelectorField(
                        label = "自动记账默认兜底账户（未识别具体银行卡时使用）",
                        accounts = accounts,
                        selectedAccountId = config.defaultAccountId.takeIf { it > 0L },
                        onSelect = { acc -> scope.launch { container.prefs.setDefaultAccountId(acc.id) } },
                        onRetryLoad = {
                            scope.launch {
                                accounts = runCatching { container.client.api.accounts().accounts.filter { !it.isArchived } }.getOrDefault(emptyList())
                            }
                        }
                    )
                    Spacer(Modifier.height(10.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("后端 AI 辅助分类（超时 3 秒自动降级）", fontWeight = FontWeight.Medium)
                            Text("仅把已过滤的纯动账文本发给自家服务器补全分类", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Switch(
                            checked = config.useBackendAi,
                            onCheckedChange = { scope.launch { container.prefs.setUseBackendAi(it) } }
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("可选：无障碍支付结果页增强（默认关闭）", fontWeight = FontWeight.Medium)
                            Text("仅在个别支付通道无通知栏消息时启用", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Switch(
                            checked = config.accessibilityEnhanced,
                            onCheckedChange = { enabled ->
                                scope.launch { container.prefs.setAccessibilityEnhanced(enabled) }
                                if (enabled) RomKeepAliveHelper.openAccessibilitySettings(context)
                            }
                        )
                    }
                }
            }

            // 国产 ROM 保活体检与一键设置向导
            item {
                HomeCard(
                    title = "后台常驻与保活体检",
                    trailing = {
                        OutlinedButton(onClick = { keepAliveTick++ }) { Text("重新体检") }
                    }
                ) {
                    Text(
                        text = "当前机型系统：${keepAlive.romBrandLabel}",
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.SemiBold
                    )
                    Spacer(Modifier.height(8.dp))
                    KeepAliveRow("1. 系统通知使用权（核心）", keepAlive.notificationListenerGranted) {
                        RomKeepAliveHelper.openNotificationListenerSettings(context)
                    }
                    Spacer(Modifier.height(6.dp))
                    KeepAliveRow("2. 忽略电池优化（后台不断链）", keepAlive.batteryOptimizationIgnored) {
                        RomKeepAliveHelper.openBatteryOptimizationSettings(context)
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(
                        onClick = { RomKeepAliveHelper.openRomAutoStartSettings(context) },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("打开机型自启动 / 应用权限管理页")
                    }
                    Spacer(Modifier.height(8.dp))
                    keepAlive.romTips.forEach { tip ->
                        Text(tip, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }

            // 监听应用白名单
            item {
                HomeCard(title = "监听支付应用白名单") {
                    WATCHABLE_APPS.forEach { (pkg, label) ->
                        val checked = pkg in config.watchedPackages
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(label, style = MaterialTheme.typography.bodyMedium)
                            Checkbox(
                                checked = checked,
                                onCheckedChange = { scope.launch { container.prefs.toggleWatchedPackage(pkg, it) } }
                            )
                        }
                    }
                }
            }

            // 离线队列与外观主题
            item {
                val queued = syncItems.count { it.status == "QUEUED" || it.status == "FAILED" }
                HomeCard(title = "外观主题与离线队列") {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = config.themeMode == ThemeMode.SYSTEM,
                            onClick = { scope.launch { container.prefs.setThemeMode(ThemeMode.SYSTEM) } },
                            label = { Text("跟随系统") }
                        )
                        FilterChip(
                            selected = config.themeMode == ThemeMode.LIGHT,
                            onClick = { scope.launch { container.prefs.setThemeMode(ThemeMode.LIGHT) } },
                            label = { Text("浅色") }
                        )
                        FilterChip(
                            selected = config.themeMode == ThemeMode.DARK,
                            onClick = { scope.launch { container.prefs.setThemeMode(ThemeMode.DARK) } },
                            label = { Text("深色") }
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("离线待同步队列：$queued 条（历史 ${syncItems.size} 条）", style = MaterialTheme.typography.bodySmall)
                        OutlinedButton(onClick = { SyncQueueWorker.enqueue(context) }) { Text("立即重试") }
                    }
                }
            }

            item {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                    onClick = {
                        scope.launch {
                            runCatching { container.client.api.logout() }
                            container.prefs.clearSession()
                            onLoggedOut()
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("退出登录并吊销当前设备令牌")
                }
            }

            item { Spacer(Modifier.height(48.dp)) }
        }
    }
}

@Composable
private fun KeepAliveRow(title: String, ok: Boolean, onFix: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            StatusPill(
                text = if (ok) "已就绪" else "待开启",
                containerColor = if (ok) incomeColor().copy(alpha = 0.14f) else MaterialTheme.colorScheme.error.copy(alpha = 0.14f),
                contentColor = if (ok) incomeColor() else MaterialTheme.colorScheme.error
            )
            Text(title, style = MaterialTheme.typography.bodySmall)
        }
        if (!ok) {
            OutlinedButton(onClick = onFix) { Text("去开启") }
        }
    }
}
