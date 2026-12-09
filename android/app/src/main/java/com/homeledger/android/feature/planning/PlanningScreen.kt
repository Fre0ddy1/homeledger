package com.homeledger.android.feature.planning

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.BudgetDto
import com.homeledger.android.core.network.GoalDto
import com.homeledger.android.core.network.SubscriptionDto
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.theme.WarnAmber
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlanningScreen(
    container: AppContainer,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var tab by remember { mutableStateOf("budgets") } // budgets / goals / subs
    var budgets by remember { mutableStateOf<List<BudgetDto>>(emptyList()) }
    var goals by remember { mutableStateOf<List<GoalDto>>(emptyList()) }
    var subs by remember { mutableStateOf<List<SubscriptionDto>>(emptyList()) }
    var monthlySubTotal by remember { mutableStateOf(0L) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun load() {
        scope.launch {
            errorMsg = null
            try {
                coroutineScope {
                    val bDef = async { container.client.api.budgets().budgets }
                    val gDef = async { container.client.api.goals().goals }
                    val sDef = async { container.client.api.subscriptions() }
                    budgets = bDef.await()
                    goals = gDef.await()
                    val subResp = sDef.await()
                    subs = subResp.list
                    monthlySubTotal = subResp.effectiveMonthlyTotal
                }
            } catch (e: Exception) {
                errorMsg = container.client.extractErrorMessage(e)
            }
        }
    }

    LaunchedEffect(Unit) { load() }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("预算 · 目标 · 订阅", fontWeight = FontWeight.Bold) },
            navigationIcon = {
                IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, contentDescription = "返回") }
            },
            actions = {
                IconButton(onClick = { load() }) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新") }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (!errorMsg.isNullOrBlank()) {
                item {
                    HomeCard {
                        Text("计划数据加载失败：$errorMsg", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = tab == "budgets", onClick = { tab = "budgets" }, label = { Text("预算 (${budgets.size})") })
                    FilterChip(selected = tab == "goals", onClick = { tab = "goals" }, label = { Text("储蓄目标 (${goals.size})") })
                    FilterChip(selected = tab == "subs", onClick = { tab = "subs" }, label = { Text("周期订阅 (${subs.size})") })
                }
            }

            when (tab) {
                "budgets" -> {
                    if (budgets.isEmpty()) {
                        item { HomeCard { EmptyPlaceholder("暂无预算规则", "可在家账簿中为总支出或任意分类设定月度预算") } }
                    } else {
                        items(budgets, key = { it.id }) { b ->
                            val color = when {
                                b.ratio >= 100.0 -> expenseColor()
                                b.ratio >= b.alertPct -> WarnAmber
                                else -> MaterialTheme.colorScheme.primary
                            }
                            HomeCard {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(b.name, fontWeight = FontWeight.SemiBold)
                                    StatusPill(text = "${b.ratio.toInt()}%")
                                }
                                Spacer(Modifier.height(8.dp))
                                LinearProgressIndicator(
                                    progress = { b.progressFraction },
                                    modifier = Modifier.fillMaxWidth().height(6.dp),
                                    color = color
                                )
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    "已用 ${formatMoney(b.used)} / 限额 ${formatMoney(b.amountCents)} · 剩余 ${formatMoney(b.remain)}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
                "goals" -> {
                    if (goals.isEmpty()) {
                        item { HomeCard { EmptyPlaceholder("暂无储蓄目标", "设置旅行、应急金或大件目标以跟踪攒钱进度") } }
                    } else {
                        items(goals, key = { it.id }) { g ->
                            val ratio = if (g.targetCents > 0L) (g.savedCents.toFloat() / g.targetCents).coerceIn(0f, 1f) else 0f
                            HomeCard {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("${g.icon} ${g.name}", fontWeight = FontWeight.SemiBold)
                                    Text("${(ratio * 100).toInt()}%", fontWeight = FontWeight.Bold, color = incomeColor())
                                }
                                Spacer(Modifier.height(8.dp))
                                LinearProgressIndicator(
                                    progress = { ratio },
                                    modifier = Modifier.fillMaxWidth().height(6.dp),
                                    color = incomeColor()
                                )
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    "已存 ${formatMoney(g.savedCents)} / 目标 ${formatMoney(g.targetCents)}" + (g.targetDate?.let { " · 截止 $it" } ?: ""),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
                else -> {
                    item {
                        HomeCard(title = "折合月均订阅支出") {
                            Text(formatMoney(monthlySubTotal), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                        }
                    }
                    if (subs.isEmpty()) {
                        item { HomeCard { EmptyPlaceholder("暂无周期订阅", "记录云盘、视频会员、保险等周期扣费并提醒续费") } }
                    } else {
                        items(subs, key = { it.id }) { s ->
                            HomeCard {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Column {
                                        Text("${s.icon} ${s.name}", fontWeight = FontWeight.SemiBold)
                                        Text(
                                            "周期 ${s.cycle} · 下次扣费 ${s.nextChargeAt}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    Text(formatMoney(s.amountCents, s.currency), fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(48.dp)) }
        }
    }
}
