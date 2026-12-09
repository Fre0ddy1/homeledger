package com.homeledger.android.feature.investments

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
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import com.homeledger.android.core.network.InvestmentsResponse
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.components.formatSignedMoney
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InvestmentsScreen(
    container: AppContainer,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<InvestmentsResponse?>(null) }
    var syncing by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }

    fun load() {
        scope.launch {
            runCatching { container.client.api.investments() }
                .onSuccess { data = it }
                .onFailure { notice = "加载投资持仓失败：${container.client.extractErrorMessage(it)}" }
        }
    }

    LaunchedEffect(Unit) { load() }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("投资理财", fontWeight = FontWeight.Bold) },
            navigationIcon = {
                IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, contentDescription = "返回") }
            },
            actions = {
                IconButton(
                    enabled = !syncing,
                    onClick = {
                        syncing = true
                        scope.launch {
                            runCatching { container.client.api.syncInvestments() }
                                .onSuccess { r -> notice = if (r.ok) "已完成最新净值与行情同步" else (r.error ?: "行情同步失败") }
                                .onFailure { e -> notice = "行情同步失败：${container.client.extractErrorMessage(e)}" }
                            load()
                            syncing = false
                        }
                    }
                ) { Icon(Icons.Rounded.Sync, contentDescription = "同步净值") }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (!notice.isNullOrBlank()) {
                item {
                    HomeCard {
                        Text(notice!!, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                    }
                }
            }

            item {
                val sum = data?.summary
                HomeCard(
                    title = "持仓总览",
                    trailing = { StatusPill(text = if (syncing) "同步净值中…" else "实时估值") }
                ) {
                    Text(
                        text = formatMoney(sum?.marketValueBaseCents ?: 0L),
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column {
                            Text("持仓成本", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(formatMoney(sum?.costBaseCents ?: 0L), fontWeight = FontWeight.SemiBold)
                        }
                        Column {
                            val pnl = sum?.totalPnlBaseCents ?: 0L
                            Text("累计盈亏", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                formatSignedMoney(pnl),
                                fontWeight = FontWeight.SemiBold,
                                color = if (pnl >= 0L) expenseColor() else incomeColor()
                            )
                        }
                        Column {
                            val dayPnl = sum?.effectiveDayPnlCents ?: 0L
                            Text("最新日盈亏", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                formatSignedMoney(dayPnl),
                                fontWeight = FontWeight.SemiBold,
                                color = if (dayPnl >= 0L) expenseColor() else incomeColor()
                            )
                        }
                    }
                }
            }

            val holdings = data?.holdings.orEmpty()
            if (holdings.isEmpty()) {
                item {
                    HomeCard { EmptyPlaceholder("暂无理财持仓", "支持银行理财、货币基金、公募基金与股票 ETF") }
                }
            } else {
                items(holdings, key = { it.id }) { h ->
                    HomeCard {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(h.name, fontWeight = FontWeight.SemiBold)
                                Text(
                                    "${h.code} · ${h.market} · ${h.accountName}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Column {
                                Text(formatMoney(h.marketValueCents, h.currency), fontWeight = FontWeight.Bold)
                                Text(
                                    formatSignedMoney(h.totalPnlCents, h.currency),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = if (h.totalPnlCents >= 0L) expenseColor() else incomeColor()
                                )
                            }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(48.dp)) }
        }
    }
}
