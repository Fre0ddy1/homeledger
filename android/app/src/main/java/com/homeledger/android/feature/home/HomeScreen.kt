package com.homeledger.android.feature.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountBalance
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.CreditCard
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.ShowChart
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.AccountsResponse
import com.homeledger.android.core.network.BudgetDto
import com.homeledger.android.core.network.LedgerDto
import com.homeledger.android.core.network.SummaryResponse
import com.homeledger.android.core.network.TransactionDto
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.theme.WarnAmber
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.time.YearMonth

@OptIn(ExperimentalMaterial3Api::class)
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

    val currentLedgerName = ledgers.firstOrNull { it.id == config?.currentLedgerId }?.name ?: "我的账本"
    val currency = accountsResp?.currency?.ifBlank { "CNY" } ?: "CNY"

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = {
                Column {
                    Text("家账簿", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    Text(
                        text = currentLedgerName,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            },
            actions = {
                if (pendingSyncCount > 0) {
                    StatusPill(
                        text = "待同步 $pendingSyncCount",
                        containerColor = MaterialTheme.colorScheme.primaryContainer,
                        contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                    )
                }
                IconButton(onClick = { refresh() }) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "刷新")
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (!errorMsg.isNullOrBlank()) {
                item {
                    HomeCard {
                        Text(
                            text = "数据拉取异常：$errorMsg（仍可离线记账，联网后自动补传）",
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
            }

            if (pendingCapturesCount > 0) {
                item {
                    HomeCard(
                        modifier = Modifier.clickable { onNavigate("inbox") }
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    Icons.Rounded.NotificationsActive,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary
                                )
                                Spacer(Modifier.width(10.dp))
                                Column {
                                    Text(
                                        text = "有 $pendingCapturesCount 笔支付通知待确认",
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    Text(
                                        text = "点击进入收件箱一键核对入账",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                            StatusPill(
                                text = "去处理",
                                containerColor = MaterialTheme.colorScheme.primaryContainer,
                                contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                            )
                        }
                    }
                }
            }

            // 净资产主卡片（来自 GET /api/open/accounts 顶层 net/assets/liabilities）
            item {
                HomeCard(
                    title = "净资产总览",
                    trailing = {
                        StatusPill(text = if (loading) "同步中…" else YearMonth.now().toString())
                    }
                ) {
                    Text(
                        text = formatMoney(accountsResp?.net ?: 0L, currency),
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Spacer(Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        MetricColumn("总资产", formatMoney(accountsResp?.assets ?: 0L, currency), incomeColor())
                        MetricColumn("总负债", formatMoney(accountsResp?.liabilities ?: 0L, currency), expenseColor())
                    }
                    Spacer(Modifier.height(14.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Button(onClick = onOpenNewTxn, modifier = Modifier.weight(1f)) {
                            Text("记一笔")
                        }
                        OutlinedButton(onClick = { onNavigate("inbox") }, modifier = Modifier.weight(1f)) {
                            Text("自动记账收件箱")
                        }
                    }
                }
            }

            // 双口径收支卡片（直接取 GET /api/open/summary 的 consumption 与 cashflow）
            item {
                val consumption = summary?.consumption
                val cf = summary?.cashflow
                val cfOutflow = cf?.let { if (it.outflow != 0L) it.outflow else it.expense } ?: 0L
                val cfInflow = cf?.let { if (it.inflow != 0L) it.inflow else it.income } ?: 0L
                HomeCard(title = "本月双口径收支") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        MetricColumn("消费口径 · 支出", formatMoney(consumption?.expense ?: 0L, currency), expenseColor())
                        MetricColumn("消费口径 · 收入", formatMoney(consumption?.income ?: 0L, currency), incomeColor())
                    }
                    HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        MetricColumn("现金流 · 流出", formatMoney(cfOutflow, currency), MaterialTheme.colorScheme.onSurface)
                        MetricColumn("现金流 · 流入", formatMoney(cfInflow, currency), MaterialTheme.colorScheme.onSurface)
                    }
                }
            }

            // 快捷入口宫格
            item {
                HomeCard(title = "常用模块") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        QuickModuleTile(Icons.Rounded.AccountBalance, "账户") { onNavigate("accounts") }
                        QuickModuleTile(Icons.Rounded.ShowChart, "理财") { onNavigate("investments") }
                        QuickModuleTile(Icons.Rounded.CalendarMonth, "日历") { onNavigate("calendar") }
                        QuickModuleTile(Icons.Rounded.CreditCard, "信贷") { onNavigate("finance") }
                        QuickModuleTile(Icons.Rounded.SwapHoriz, "往来") { onNavigate("social") }
                    }
                }
            }

            // 预算进度概览（ratio 为 0..100 百分比）
            if (budgets.isNotEmpty()) {
                item {
                    HomeCard(
                        title = "本月预算进度",
                        trailing = {
                            TextButton(onClick = { onNavigate("planning") }) { Text("全部") }
                        }
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            budgets.forEach { b ->
                                val barColor = when {
                                    b.ratio >= 100.0 -> expenseColor()
                                    b.ratio >= b.alertPct -> WarnAmber
                                    else -> MaterialTheme.colorScheme.primary
                                }
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween
                                    ) {
                                        Text(b.name, fontWeight = FontWeight.Medium, style = MaterialTheme.typography.bodyMedium)
                                        Text(
                                            "${formatMoney(b.used, currency)} / ${formatMoney(b.amountCents, currency)} (${b.ratio.toInt()}%)",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    LinearProgressIndicator(
                                        progress = { b.progressFraction },
                                        modifier = Modifier.fillMaxWidth().height(6.dp),
                                        color = barColor
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // 最近交易
            item {
                HomeCard(
                    title = "最近明细",
                    trailing = {
                        TextButton(onClick = { onNavigate("transactions") }) { Text("更多") }
                    }
                ) {
                    if (recentTxns.isEmpty()) {
                        Text(
                            text = "本月暂无交易记录",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            recentTxns.forEach { t ->
                                val isIncome = t.type == "income" || t.type == "refund"
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = t.merchant?.takeIf { it.isNotBlank() }
                                                ?: t.displayCategory ?: t.typeLabel.ifBlank { t.type },
                                            fontWeight = FontWeight.Medium
                                        )
                                        Text(
                                            text = "${t.txnDate} · ${t.displayAccount}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    Text(
                                        text = (if (isIncome) "+" else "-") + formatMoney(t.amountCents, t.currency),
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (isIncome) incomeColor() else expenseColor()
                                    )
                                }
                            }
                        }
                    }
                }
            }

            item { Spacer(Modifier.height(72.dp)) }
        }
    }
}

@Composable
private fun MetricColumn(label: String, value: String, valueColor: Color) {
    Column {
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(2.dp))
        Text(value, fontWeight = FontWeight.SemiBold, color = valueColor, fontSize = 15.sp)
    }
}

@Composable
private fun QuickModuleTile(icon: ImageVector, label: String, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .clickable(onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Icon(icon, contentDescription = label, tint = MaterialTheme.colorScheme.primary)
        Text(label, style = MaterialTheme.typography.labelSmall)
    }
}
