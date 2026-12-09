package com.homeledger.android.feature.finance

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
import com.homeledger.android.core.network.FinanceOverviewResponse
import com.homeledger.android.core.ui.components.BrandSquircle
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.RoundedProgressBar
import com.homeledger.android.core.ui.components.StatusBanner
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.theme.expenseColor
import kotlinx.coroutines.launch
import kotlin.math.abs

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FinanceScreen(
    container: AppContainer,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<FinanceOverviewResponse?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun load() {
        scope.launch {
            errorMsg = null
            runCatching { container.client.api.finance() }
                .onSuccess { data = it }
                .onFailure { errorMsg = container.client.extractErrorMessage(it) }
        }
    }

    LaunchedEffect(Unit) { load() }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("信贷与分期", fontWeight = FontWeight.Bold) },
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
                item { StatusBanner(text = "信贷数据加载失败：$errorMsg", isError = true) }
            }
            val cards = data?.cards.orEmpty()
            val loans = data?.loans.orEmpty()

            item { Text("信用卡与消费信贷 (${cards.size})", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold) }
            if (cards.isEmpty()) {
                item { HomeCard { EmptyPlaceholder("暂无信用卡或花呗/白条账户", "在账户管理中添加信用卡或消费信贷账户后将自动展示") } }
            } else {
                items(cards, key = { it.id }) { card ->
                    val debt = if (card.balanceCents < 0L) abs(card.balanceCents) else 0L
                    HomeCard {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Column {
                                Text(card.name, fontWeight = FontWeight.SemiBold)
                                Text(
                                    text = "账单日 ${card.billDay ?: "-"}日 · 还款日 ${card.dueDay ?: "-"}日",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Text(formatMoney(debt, card.currency), fontWeight = FontWeight.Bold, color = expenseColor())
                        }
                        val limit = card.creditLimit ?: 0L
                        if (limit > 0L) {
                            Spacer(Modifier.height(8.dp))
                            RoundedProgressBar(
                                progress = (debt.toFloat() / limit).coerceIn(0f, 1f),
                                color = expenseColor(),
                                heightDp = 6
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = "总额度 ${formatMoney(limit, card.currency)}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }

            item { Text("贷款计划 (${loans.size})", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold) }
            if (loans.isEmpty()) {
                item { HomeCard { EmptyPlaceholder("暂无贷款计划", "房贷、车贷或消费贷均可在家账簿中按期跟踪") } }
            } else {
                items(loans, key = { it.id }) { loan ->
                    HomeCard {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Column {
                                Text(loan.name, fontWeight = FontWeight.SemiBold)
                                Text(
                                    "${loan.institution ?: "金融机构"} · 共 ${loan.termN} 期",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Text(
                                formatMoney(loan.remainingPrincipalCents.takeIf { it > 0L } ?: abs(loan.balanceCents)),
                                fontWeight = FontWeight.Bold,
                                color = expenseColor()
                            )
                        }
                    }
                }
            }

            item { Spacer(Modifier.height(48.dp)) }
        }
    }
}
