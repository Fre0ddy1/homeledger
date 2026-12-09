package com.homeledger.android.feature.reports

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.CashflowResponse
import com.homeledger.android.core.network.ReportCategoryDto
import com.homeledger.android.core.network.TrendPointDto
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.RoundedProgressBar
import com.homeledger.android.core.ui.components.SegmentedControl
import com.homeledger.android.core.ui.components.StatusBanner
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
    refreshTick: Int = 0,
    onBack: (() -> Unit)? = null
) {
    val scope = rememberCoroutineScope()
    val config by container.prefs.configFlow.collectAsState(initial = null)
    var basis by remember { mutableStateOf("consumption") }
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
    val gridColor = MaterialTheme.colorScheme.outline

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("统计报表", fontWeight = FontWeight.Bold) },
            navigationIcon = {
                if (onBack != null) {
                    IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, contentDescription = "返回") }
                }
            },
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
                item { StatusBanner(text = "报表加载失败：$errorMsg", isError = true) }
            }

            item {
                SegmentedControl(
                    options = listOf("consumption" to "消费口径", "cashflow" to "现金流口径"),
                    selected = basis,
                    onSelect = { basis = it }
                )
            }

            if (basis == "consumption") {
                item {
                    HomeCard(
                        title = "近 6 个月收支趋势",
                        trailing = {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                LegendDot("收入", incColor)
                                LegendDot("支出", expColor)
                            }
                        }
                    ) {
                        if (trend.isEmpty()) {
                            EmptyPlaceholder("暂无趋势数据", "记入交易后将在此展示收支柱状图")
                        } else {
                            val maxVal = trend.maxOf { maxOf(it.income, it.expense) }.coerceAtLeast(1L)
                            Canvas(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(175.dp)
                                    .padding(vertical = 8.dp)
                            ) {
                                // 水平参考虚线
                                val dash = PathEffect.dashPathEffect(floatArrayOf(10f, 10f))
                                listOf(0.25f, 0.5f, 0.75f, 1f).forEach { frac ->
                                    val y = size.height * frac
                                    drawLine(
                                        color = gridColor,
                                        start = Offset(0f, y),
                                        end = Offset(size.width, y),
                                        strokeWidth = 1.5f,
                                        pathEffect = if (frac < 1f) dash else null
                                    )
                                }

                                val slotW = size.width / trend.size
                                val barW = (slotW * 0.27f).coerceAtMost(26f)
                                trend.forEachIndexed { idx, pt ->
                                    val cx = idx * slotW + slotW / 2f
                                    val incH = ((pt.income.toFloat() / maxVal) * (size.height - 6f)).coerceAtLeast(if (pt.income > 0L) 6f else 0f)
                                    val expH = ((pt.expense.toFloat() / maxVal) * (size.height - 6f)).coerceAtLeast(if (pt.expense > 0L) 6f else 0f)
                                    if (incH > 0f) {
                                        drawRoundRect(
                                            color = incColor,
                                            topLeft = Offset(cx - barW - 3f, size.height - incH),
                                            size = Size(barW, incH),
                                            cornerRadius = CornerRadius(8f, 8f)
                                        )
                                    }
                                    if (expH > 0f) {
                                        drawRoundRect(
                                            color = expColor,
                                            topLeft = Offset(cx + 3f, size.height - expH),
                                            size = Size(barW, expH),
                                            cornerRadius = CornerRadius(8f, 8f)
                                        )
                                    }
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceAround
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
                    HomeCard(title = "本月分类构成") {
                        SegmentedControl(
                            options = listOf("expense" to "支出构成", "income" to "收入构成"),
                            selected = kind,
                            onSelect = { kind = it }
                        )
                        Spacer(Modifier.height(14.dp))
                        val totalSum = categories.sumOf { it.total }.coerceAtLeast(1L)
                        if (categories.isEmpty()) {
                            EmptyPlaceholder("本月暂无分类汇总", "记账后将自动按分类统计占比")
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                categories.forEach { cat ->
                                    val frac = (cat.total.toFloat() / totalSum).coerceIn(0f, 1f)
                                    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text("${cat.icon} ${cat.name} (${cat.effectiveCount}笔)", fontWeight = FontWeight.SemiBold)
                                            Text(
                                                "${formatMoney(cat.total)} · ${(frac * 100).toInt()}%",
                                                style = MaterialTheme.typography.bodySmall,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                        RoundedProgressBar(
                                            progress = frac,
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
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column {
                                    Text("流出", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(formatMoney(cf.effectiveOutflow), fontWeight = FontWeight.Bold, color = expColor)
                                }
                                Column {
                                    Text("流入", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(formatMoney(cf.effectiveInflow), fontWeight = FontWeight.Bold, color = incColor)
                                }
                                Column {
                                    Text("净流", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(formatMoney(cf.net), fontWeight = FontWeight.Bold)
                                }
                            }
                            HorizontalDivider(modifier = Modifier.padding(vertical = 12.dp))
                            Text("资金流出分项", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Spacer(Modifier.height(6.dp))
                            cf.outflowGroups.forEach { g ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text("${g.name} (${g.count}笔)", style = MaterialTheme.typography.bodyMedium)
                                    Text(formatMoney(g.total), color = expColor, fontWeight = FontWeight.SemiBold)
                                }
                            }
                            Spacer(Modifier.height(12.dp))
                            Text("资金流入分项", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Spacer(Modifier.height(6.dp))
                            cf.inflowGroups.forEach { g ->
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text("${g.name} (${g.count}笔)", style = MaterialTheme.typography.bodyMedium)
                                    Text(formatMoney(g.total), color = incColor, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                }
            }

            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun LegendDot(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(color))
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
