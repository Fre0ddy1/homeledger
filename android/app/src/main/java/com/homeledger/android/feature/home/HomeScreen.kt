package com.homeledger.android.feature.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountBalance
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.BarChart
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.CreditCard
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Savings
import androidx.compose.material.icons.rounded.ShowChart
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.AccountsResponse
import com.homeledger.android.core.network.BudgetDto
import com.homeledger.android.core.network.LedgerDto
import com.homeledger.android.core.network.SummaryResponse
import com.homeledger.android.core.network.TransactionDto
import com.homeledger.android.core.ui.components.BrandSquircle
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.InsetGroupCard
import com.homeledger.android.core.ui.components.RoundedProgressBar
import com.homeledger.android.core.ui.components.SectionHeader
import com.homeledger.android.core.ui.components.SegmentedControl
import com.homeledger.android.core.ui.components.StatusBanner
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.components.formatSignedMoney
import com.homeledger.android.core.ui.theme.HeroEndDark
import com.homeledger.android.core.ui.theme.HeroEndLight
import com.homeledger.android.core.ui.theme.HeroMidDark
import com.homeledger.android.core.ui.theme.HeroMidLight
import com.homeledger.android.core.ui.theme.HeroStartDark
import com.homeledger.android.core.ui.theme.HeroStartLight
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import com.homeledger.android.core.ui.theme.isDarkSurface
import com.homeledger.android.core.ui.theme.warnColor
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.time.YearMonth

@Composable
fun HomeScreen(
    container: AppContainer,
    refreshTick: Int = 0,
    onOpenNewTxn: () -> Unit,
    onNavigate: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    val config by container.prefs.configFlow.collectAsState(initial = null)
    val pendingCapturesCount by container.db.pendingCaptureDao().observePendingCount().collectAsState(initial = 0)
    val pendingSyncCount by container.db.syncQueueDao().observePendingCount().collectAsState(initial = 0)

    var accountsResp by remember { mutableStateOf<AccountsResponse?>(null) }
    var summary by remember { mutableStateOf<SummaryResponse?>(null) }
    var budgets by remember { mutableStateOf<List<BudgetDto>>(emptyList()) }
    var recentTxns by remember { mutableStateOf<List<TransactionDto>>(emptyList()) }
    var ledgers by remember { mutableStateOf<List<LedgerDto>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var hideAmounts by remember { mutableStateOf(false) }
    var basisTab by remember { mutableStateOf("consumption") }

    fun refresh() {
        scope.launch {
            loading = true
            errorMsg = null
            try {
                val ym = YearMonth.now()
                val fromDate = ym.atDay(1).toString()
                val toDate = ym.atEndOfMonth().toString()
                val monthStr = ym.toString()

                coroutineScope {
                    val accDeferred = async { container.client.api.accounts() }
                    val sumDeferred = async { container.client.api.summary(from = fromDate, to = toDate) }
                    val txnDeferred = async { runCatching { container.client.api.transactions(month = monthStr, pageSize = 6) }.getOrNull() }
                    val bDeferred = async { runCatching { container.client.api.budgets() }.getOrNull() }
                    val lDeferred = async { runCatching { container.client.api.ledgers() }.getOrNull() }

                    accountsResp = accDeferred.await()
                    summary = sumDeferred.await()
                    recentTxns = txnDeferred.await()?.items.orEmpty()
                    budgets = bDeferred.await()?.budgets.orEmpty().take(3)
                    ledgers = lDeferred.await()?.ledgers.orEmpty()
                }
            } catch (e: Exception) {
                errorMsg = container.client.extractErrorMessage(e)
            } finally {
                loading = false
            }
        }
    }

    LaunchedEffect(config?.currentLedgerId, refreshTick) {
        if (config != null) refresh()
    }

    val currentLedger = ledgers.firstOrNull { it.id == config?.currentLedgerId }
    val currentLedgerName = currentLedger?.name ?: "我的账本"
    val currency = accountsResp?.currency?.ifBlank { "CNY" } ?: "CNY"
    val dark = isDarkSurface()

    fun maskable(cents: Long): String = if (hideAmounts) "••••••" else formatMoney(cents, currency)

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // 精致顶部栏：账本切换胶囊 + 隐私小眼睛 + 刷新
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    modifier = Modifier
                        .clip(CircleShape)
                        .clickable { onNavigate("settings") },
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outline)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(currentLedger?.icon ?: "📒", fontSize = 15.sp)
                        Text(
                            text = currentLedgerName,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold
                        )
                        Icon(
                            Icons.Rounded.ChevronRight,
                            contentDescription = "切换账本",
                            modifier = Modifier.size(16.dp),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (pendingSyncCount > 0) {
                        StatusPill(
                            text = "待同步 $pendingSyncCount",
                            containerColor = MaterialTheme.colorScheme.primaryContainer,
                            contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                        )
                    }
                    IconButton(onClick = { hideAmounts = !hideAmounts }) {
                        Icon(
                            imageVector = if (hideAmounts) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                            contentDescription = "隐藏金额",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    IconButton(onClick = { refresh() }) {
                        Icon(
                            Icons.Rounded.Refresh,
                            contentDescription = "刷新",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }

        if (!errorMsg.isNullOrBlank()) {
            item {
                StatusBanner(
                    text = "同步提示：$errorMsg（仍可离线记账，联网自动补传）",
                    isError = true
                )
            }
        }

        // 标志性深邃午夜蓝「净资产 Hero 主卡」
        item {
            val heroBrush = Brush.linearGradient(
                colors = if (dark) listOf(HeroStartDark, HeroMidDark, HeroEndDark)
                else listOf(HeroStartLight, HeroMidLight, HeroEndLight)
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(26.dp))
                    .background(heroBrush)
                    .padding(20.dp)
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "净资产（$currency）",
                            style = MaterialTheme.typography.labelMedium,
                            color = Color.White.copy(alpha = 0.72f)
                        )
                        Surface(
                            shape = CircleShape,
                            color = Color.White.copy(alpha = 0.14f)
                        ) {
                            Text(
                                text = if (loading) "同步中…" else YearMonth.now().toString(),
                                color = Color.White.copy(alpha = 0.92f),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                        }
                    }

                    Text(
                        text = maskable(accountsResp?.net ?: 0L),
                        style = MaterialTheme.typography.headlineLarge,
                        color = Color.White,
                        maxLines = 1
                    )

                    // 资产 / 负债玻璃质感子卡
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        HeroMiniTile(
                            label = "总资产",
                            value = maskable(accountsResp?.assets ?: 0L),
                            accent = Color(0xFF4ADE80),
                            modifier = Modifier.weight(1f)
                        )
                        HeroMiniTile(
                            label = "总负债",
                            value = maskable(accountsResp?.liabilities ?: 0L),
                            accent = Color(0xFFFCA5A5),
                            modifier = Modifier.weight(1f)
                        )
                    }

                    // 快捷行动双胶囊按钮
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Surface(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(14.dp))
                                .clickable(onClick = onOpenNewTxn),
                            shape = RoundedCornerShape(14.dp),
                            color = Color.White
                        ) {
                            Row(
                                modifier = Modifier.padding(vertical = 11.dp),
                                horizontalArrangement = Arrangement.Center,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(Icons.Rounded.Add, contentDescription = null, tint = HeroStartLight, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("快速记一笔", color = HeroStartLight, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            }
                        }
                        Surface(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(14.dp))
                                .clickable { onNavigate("inbox") },
                            shape = RoundedCornerShape(14.dp),
                            color = Color.White.copy(alpha = 0.16f)
                        ) {
                            Row(
                                modifier = Modifier.padding(vertical = 11.dp),
                                horizontalArrangement = Arrangement.Center,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(Icons.Rounded.NotificationsActive, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(5.dp))
                                Text(
                                    text = if (pendingCapturesCount > 0) "待确认 $pendingCapturesCount" else "自动记账",
                                    color = Color.White,
                                    fontWeight = FontWeight.SemiBold,
                                    fontSize = 13.sp
                                )
                            }
                        }
                    }
                }
            }
        }

        // 待确认支付通知高亮提示条
        if (pendingCapturesCount > 0) {
            item {
                val warn = warnColor()
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .clickable { onNavigate("inbox") },
                    shape = RoundedCornerShape(18.dp),
                    color = warn.copy(alpha = 0.12f),
                    border = BorderStroke(0.8.dp, warn.copy(alpha = 0.30f))
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                            Box(
                                modifier = Modifier
                                    .size(34.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(warn.copy(alpha = 0.18f)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Rounded.NotificationsActive, contentDescription = null, tint = warn, modifier = Modifier.size(18.dp))
                            }
                            Spacer(Modifier.width(10.dp))
                            Column {
                                Text("有 $pendingCapturesCount 笔支付通知待处理", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                                Text("点击立即核对账户并实时入账", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        Icon(Icons.Rounded.ChevronRight, contentDescription = null, tint = warn)
                    }
                }
            }
        }

        // 本月双口径收支卡片（胶囊分段切换）
        item {
            val cons = summary?.consumption
            val cf = summary?.cashflow
            val cfOut = cf?.let { if (it.outflow != 0L) it.outflow else it.expense } ?: 0L
            val cfIn = cf?.let { if (it.inflow != 0L) it.inflow else it.income } ?: 0L

            val showOut = if (basisTab == "consumption") (cons?.expense ?: 0L) else cfOut
            val showIn = if (basisTab == "consumption") (cons?.income ?: 0L) else cfIn
            val showNet = showIn - showOut

            HomeCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("本月收支", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    StatusPill(
                        text = "净结余 ${if (hideAmounts) "••••" else formatSignedMoney(showNet, currency)}",
                        containerColor = (if (showNet >= 0L) incomeColor() else expenseColor()).copy(alpha = 0.12f),
                        contentColor = if (showNet >= 0L) incomeColor() else expenseColor()
                    )
                }
                Spacer(Modifier.height(12.dp))
                SegmentedControl(
                    options = listOf("consumption" to "消费口径", "cashflow" to "现金流口径"),
                    selected = basisTab,
                    onSelect = { basisTab = it }
                )
                Spacer(Modifier.height(14.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    FlowStatBox(
                        label = if (basisTab == "consumption") "本月支出" else "资金流出",
                        value = maskable(showOut),
                        tint = expenseColor(),
                        icon = Icons.Rounded.ArrowUpward,
                        modifier = Modifier.weight(1f)
                    )
                    FlowStatBox(
                        label = if (basisTab == "consumption") "本月收入" else "资金流入",
                        value = maskable(showIn),
                        tint = incomeColor(),
                        icon = Icons.Rounded.ArrowDownward,
                        modifier = Modifier.weight(1f)
                    )
                }
            }
        }

        // 彩色方圆角快捷模块
        item {
            HomeCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    QuickTile(Icons.Rounded.AccountBalance, "账户", Color(0xFF0A66FF)) { onNavigate("accounts") }
                    QuickTile(Icons.Rounded.ShowChart, "理财", Color(0xFF6366F1)) { onNavigate("investments") }
                    QuickTile(Icons.Rounded.BarChart, "报表", Color(0xFF0D9488)) { onNavigate("reports") }
                    QuickTile(Icons.Rounded.CalendarMonth, "日历", Color(0xFF0284C7)) { onNavigate("calendar") }
                    QuickTile(Icons.Rounded.CreditCard, "信贷", Color(0xFFD97706)) { onNavigate("finance") }
                    QuickTile(Icons.Rounded.Savings, "预算", Color(0xFF15803D)) { onNavigate("planning") }
                }
            }
        }

        // 本月预算进度
        if (budgets.isNotEmpty()) {
            item { SectionHeader("本月预算", "全部 ›") { onNavigate("planning") } }
            item {
                HomeCard {
                    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        budgets.forEach { b ->
                            val barColor = when {
                                b.ratio >= 100.0 -> expenseColor()
                                b.ratio >= b.alertPct -> warnColor()
                                else -> MaterialTheme.colorScheme.primary
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(b.name, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                    Text(
                                        text = "${maskable(b.used)} / ${maskable(b.amountCents)}  ·  ${b.ratio.toInt()}%",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                RoundedProgressBar(progress = b.progressFraction, color = barColor)
                            }
                        }
                    }
                }
            }
        }

        // 最近明细（Apple 风格单卡片内嵌列表）
        item { SectionHeader("最近明细", "查看全部 ›") { onNavigate("transactions") } }
        item {
            if (recentTxns.isEmpty()) {
                HomeCard {
                    Text(
                        text = "本月暂无交易记录，点击底部「＋」马上记一笔",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            } else {
                InsetGroupCard {
                    recentTxns.forEachIndexed { idx, t ->
                        val isIncome = t.type == "income" || t.type == "refund"
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onNavigate("transactions") }
                                .padding(horizontal = 16.dp, vertical = 13.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                BrandSquircle(label = t.displayAccount, sizeDp = 38)
                                Spacer(Modifier.width(12.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = t.merchant?.takeIf { it.isNotBlank() }
                                            ?: t.displayCategory ?: t.typeLabel.ifBlank { t.type },
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Spacer(Modifier.height(2.dp))
                                    Text(
                                        text = "${t.txnDate.takeLast(5)} · ${t.displayAccount}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            Spacer(Modifier.width(10.dp))
                            Text(
                                text = if (hideAmounts) "••••" else (if (isIncome) "+" else "-") + formatMoney(t.amountCents, t.currency),
                                style = MaterialTheme.typography.bodyLarge,
                                fontWeight = FontWeight.Bold,
                                color = if (isIncome) incomeColor() else MaterialTheme.colorScheme.onSurface
                            )
                        }
                        if (idx < recentTxns.lastIndex) {
                            HorizontalDivider(
                                modifier = Modifier.padding(start = 66.dp),
                                thickness = 0.6.dp,
                                color = MaterialTheme.colorScheme.outline
                            )
                        }
                    }
                }
            }
        }

        item { Spacer(Modifier.height(16.dp)) }
    }
}

@Composable
private fun HeroMiniTile(label: String, value: String, accent: Color, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(15.dp),
        color = Color.White.copy(alpha = 0.10f)
    ) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(accent))
                Text(label, fontSize = 11.sp, color = Color.White.copy(alpha = 0.72f))
            }
            Spacer(Modifier.height(4.dp))
            Text(value, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1)
        }
    }
}

@Composable
private fun FlowStatBox(
    label: String,
    value: String,
    tint: Color,
    icon: ImageVector,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(16.dp),
        color = tint.copy(alpha = 0.08f)
    ) {
        Column(modifier = Modifier.padding(horizontal = 13.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(
                    modifier = Modifier.size(20.dp).clip(CircleShape).background(tint.copy(alpha = 0.16f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(12.dp))
                }
                Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.height(6.dp))
            Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = tint, maxLines = 1)
        }
    }
}

@Composable
private fun QuickTile(icon: ImageVector, label: String, tint: Color, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(
            modifier = Modifier
                .size(42.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(tint.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center
        ) {
            Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(20.dp))
        }
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurface)
    }
}
