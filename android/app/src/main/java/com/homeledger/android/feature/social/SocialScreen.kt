package com.homeledger.android.feature.social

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
import com.homeledger.android.core.network.AdvanceDto
import com.homeledger.android.core.network.DebtDto
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SocialScreen(
    container: AppContainer,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var tab by remember { mutableStateOf("debts") } // debts / advances
    var debts by remember { mutableStateOf<List<DebtDto>>(emptyList()) }
    var advances by remember { mutableStateOf<List<AdvanceDto>>(emptyList()) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun load() {
        scope.launch {
            errorMsg = null
            try {
                coroutineScope {
                    val dDef = async { container.client.api.debts().debts }
                    val aDef = async { container.client.api.advances().advances }
                    debts = dDef.await()
                    advances = aDef.await()
                }
            } catch (e: Exception) {
                errorMsg = container.client.extractErrorMessage(e)
            }
        }
    }

    LaunchedEffect(Unit) { load() }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("人情借贷与代付报销", fontWeight = FontWeight.Bold) },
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
                        Text("往来数据加载失败：$errorMsg", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = tab == "debts", onClick = { tab = "debts" }, label = { Text("借入 / 借出 (${debts.size})") })
                    FilterChip(selected = tab == "advances", onClick = { tab = "advances" }, label = { Text("代付 / 报销 (${advances.size})") })
                }
            }

            if (tab == "debts") {
                if (debts.isEmpty()) {
                    item { HomeCard { EmptyPlaceholder("暂无往来借贷记录", "借出与借入往来会清晰追踪未结余额") } }
                } else {
                    items(debts, key = { it.id }) { d ->
                        val isReceivable = d.direction == "receivable"
                        HomeCard {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Column {
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(d.counterparty, fontWeight = FontWeight.SemiBold)
                                        StatusPill(text = if (isReceivable) "应收(借出)" else "应付(借入)")
                                    }
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        "本金 ${formatMoney(d.principalCents)} · 状态 ${d.status}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                Text(
                                    formatMoney(d.balanceCents),
                                    fontWeight = FontWeight.Bold,
                                    color = if (isReceivable) incomeColor() else expenseColor()
                                )
                            }
                        }
                    }
                }
            } else {
                if (advances.isEmpty()) {
                    item { HomeCard { EmptyPlaceholder("暂无代付 / 报销单", "差旅垫付或聚餐 AA 均会实时统计已收回与待收回金额") } }
                } else {
                    items(advances, key = { it.id }) { a ->
                        val frac = if (a.advanceCents > 0L) (a.receivedCents.toFloat() / a.advanceCents).coerceIn(0f, 1f) else 1f
                        HomeCard {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Column {
                                    Text(a.person, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        "${a.txnDate} · ${a.note ?: "代付垫款"}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                Text(
                                    "待收 ${formatMoney(a.remainingCents)}",
                                    fontWeight = FontWeight.Bold,
                                    color = if (a.remainingCents > 0L) incomeColor() else MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            LinearProgressIndicator(progress = { frac }, modifier = Modifier.fillMaxWidth().height(5.dp))
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "垫付 ${formatMoney(a.advanceCents)} · 已收回 ${formatMoney(a.receivedCents)}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(48.dp)) }
        }
    }
}
