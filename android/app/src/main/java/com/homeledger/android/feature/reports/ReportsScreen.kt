package com.homeledger.android.feature.reports

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.CashflowResponse
import com.homeledger.android.core.network.ReportCategoryDto
import com.homeledger.android.core.network.TrendPointDto
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.time.YearMonth

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReportsScreen(
    container: AppContainer,
    refreshTick: Int = 0
) {
    val scope = rememberCoroutineScope()
    val config by container.prefs.configFlow.collectAsState(initial = null)
    var basis by remember { mutableStateOf("consumption") } // consumption / cashflow
    var kind by remember { mutableStateOf("expense") }
    var trend by remember { mutableStateOf<List<TrendPointDto>>(emptyList()) }
    var categories by remember { mutableStateOf<List<ReportCategoryDto>>(emptyList()) }
    var cashflow by remember { mutableStateOf<CashflowResponse?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun load() {
        scope.launch {
            errorMsg = null
            try {
                val ym = YearMonth.now()
                val fromDate = ym.atDay(1).toString()
                val toDate = ym.atEndOfMonth().toString()
                coroutineScope {
                    val tDef = async { container.client.api.reportTrend(6).trend }
                    val cDef = async { container.client.api.reportCategories(kind, fromDate, toDate).categories }
                    val cfDef = async { container.client.api.cashflow(fromDate, toDate) }
                    trend = tDef.await()
                    categories = cDef.await()
                    cashflow = cfDef.await()
                }
            } catch (e: Exception) {
                errorMsg = container.client.extractErrorMessage(e)
            }
        }
    }

    LaunchedEffect(kind, config?.currentLedgerId, refreshTick) { load() }

    val expColor = expenseColor()
    val incColor = incomeColor()

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("统计报表", fontWeight = FontWeight.Bold) },
            actions = {
                IconButton(onClick = { load() }) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新") }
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
                        Text("报表加载失败：$errorMsg", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = basis == "consumption",
                        onClick = { basis = "consumption" },
                        label = { Text("消费口径") }
                    )
                    FilterChip(
                        selected = basis == "cashflow",
                        onClick = { basis = "cashflow" },
                        label = { Text("现金流口径") }
                    )
                }
            }

            if (basis == "consumption") {
                item {
                    HomeCard(title = "近 6 个月收支趋势") {
                        if (trend.isEmpty()) {
                            EmptyPlaceholder("暂无趋势数据", "记入交易后将在此展示收支柱状图")
                        } else {
                            val maxVal = trend.maxOf { maxOf(it.income, it.expense) }.coerceAtLeast(1L)
                            Canvas(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(160.dp)
                                    .padding(vertical = 8.dp)
                            ) {
                                val slotW = size.width / trend.size
                                val barW = (slotW * 0.28f).coerceAtMost(28f)
                                trend.forEachIndexed { idx, pt ->
                                    val cx = idx * slotW + slotW / 2f
                                    val incH = (pt.income.toFloat() / maxVal) * size.height
                                    val expH = (pt.expense.toFloat() / maxVal) * size.height
                                    drawRoundRect(
                                        color = incColor,
                                        topLeft = Offset(cx - barW - 3f, size.height - incH),
                                        size = Size(barW, incH),
                                        cornerRadius = CornerRadius(6f, 6f)
                                    )
                                    drawRoundRect(
                                        color = expColor,
                                        topLeft = Offset(cx + 3f, size.height - expH),
                                        size = Size(barW, expH),
                                        cornerRadius = CornerRadius(6f, 6f)
                                    )
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                trend.forEach {
                                    Text(
                                        it.month.takeLast(2) + "月",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }
                }

                item {
                    HomeCard(
                        title = "本月分类构成",
                        trailing = {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                FilterChip(selected = kind == "expense", onClick = { kind = "expense" }, label = { Text("支出") })
                                FilterChip(selected = kind == "income", onClick = { kind = "income" }, label = { Text("收入") })
                            }
                        }
                    ) {
                        val totalSum = categories.sumOf { it.total }.coerceAtLeast(1L)
                        if (categories.isEmpty()) {
                            EmptyPlaceholder("本月暂无分类汇总", "记账后将自动按分类统计占比")
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                categories.forEach { cat ->
                                    val frac = (cat.total.toFloat() / totalSum).coerceIn(0f, 1f)
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween
                                        ) {
                                            Text("${cat.icon} ${cat.name} (${cat.effectiveCount}笔)", fontWeight = FontWeight.Medium)
                                            Text(
                                                "${formatMoney(cat.total)} · ${(frac * 100).toInt()}%",
                                                style = MaterialTheme.typography.bodySmall,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                        LinearProgressIndicator(
                                            progress = { frac },
                                            modifier = Modifier.fillMaxWidth().height(6.dp),
                                            color = if (kind == "income") incColor else expColor
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            } else {
                item {
                    val cf = cashflow
                    HomeCard(title = "现金流分组明细") {
                        if (cf == null) {
                            EmptyPlaceholder("暂无现金流数据", "请检查网络连接后重试")
                        } else {
                            Text(
                                text = "流出 ${formatMoney(cf.effectiveOutflow)} · 流入 ${formatMoney(cf.effectiveInflow)} · 净流 ${formatMoney(cf.net)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Spacer(Modifier.height(12.dp))
                            Text("资金流出分项", fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(6.dp))
                            cf.outflowGroups.forEach { g ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text("${g.name} (${g.count}笔)")
                                    Text(formatMoney(g.total), color = expColor, fontWeight = FontWeight.SemiBold)
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Text("资金流入分项", fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(6.dp))
                            cf.inflowGroups.forEach { g ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text("${g.name} (${g.count}笔)")
                                    Text(formatMoney(g.total), color = incColor, fontWeight = FontWeight.SemiBold)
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
