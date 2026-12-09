package com.homeledger.android.feature.calendar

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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Refresh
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.CalendarResponse
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale

private fun compactDayMoney(sign: String, cents: Long): String {
    return if (cents >= 100L) "$sign${cents / 100}"
    else String.format(Locale.US, "%s%.1f", sign, cents / 100.0)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CalendarScreen(
    container: AppContainer,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var currentMonth by remember { mutableStateOf(YearMonth.now()) }
    var selectedDate by remember { mutableStateOf(LocalDate.now().toString()) }
    var data by remember { mutableStateOf<CalendarResponse?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun load(ym: YearMonth, date: String) {
        scope.launch {
            errorMsg = null
            runCatching { container.client.api.calendar(ym.toString(), date) }
                .onSuccess { data = it }
                .onFailure { errorMsg = container.client.extractErrorMessage(it) }
        }
    }

    LaunchedEffect(currentMonth, selectedDate) { load(currentMonth, selectedDate) }

    val dayMap = data?.days.orEmpty().associateBy { it.date }
    val firstDayOfWeekOffset = currentMonth.atDay(1).dayOfWeek.value % 7 // Sun = 0
    val daysInMonth = currentMonth.lengthOfMonth()

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("账单日历", fontWeight = FontWeight.Bold) },
            navigationIcon = {
                IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, contentDescription = "返回") }
            },
            actions = {
                IconButton(onClick = { load(currentMonth, selectedDate) }) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新") }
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
                        Text("日历加载失败：$errorMsg", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            item {
                HomeCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(onClick = {
                            val next = currentMonth.minusMonths(1)
                            currentMonth = next
                            selectedDate = if (next == YearMonth.now()) LocalDate.now().toString() else next.atDay(1).toString()
                        }) { Icon(Icons.Rounded.ChevronLeft, contentDescription = "上月") }

                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(currentMonth.toString(), fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            val sum = data?.summary
                            Text(
                                text = "支 ${formatMoney(sum?.expense ?: 0L)} · 收 ${formatMoney(sum?.income ?: 0L)}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }

                        IconButton(onClick = {
                            val next = currentMonth.plusMonths(1)
                            currentMonth = next
                            selectedDate = if (next == YearMonth.now()) LocalDate.now().toString() else next.atDay(1).toString()
                        }) { Icon(Icons.Rounded.ChevronRight, contentDescription = "下月") }
                    }

                    Spacer(Modifier.height(10.dp))
                    Row(modifier = Modifier.fillMaxWidth()) {
                        listOf("日", "一", "二", "三", "四", "五", "六").forEach { w ->
                            Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
                                Text(w, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))

                    val totalCells = firstDayOfWeekOffset + daysInMonth
                    val rowsCount = (totalCells + 6) / 7
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        for (r in 0 until rowsCount) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                for (c in 0 until 7) {
                                    val dayNum = r * 7 + c - firstDayOfWeekOffset + 1
                                    if (dayNum in 1..daysInMonth) {
                                        val iso = currentMonth.atDay(dayNum).toString()
                                        val stat = dayMap[iso]
                                        val isSel = iso == selectedDate
                                        Box(
                                            modifier = Modifier
                                                .weight(1f)
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(
                                                    if (isSel) MaterialTheme.colorScheme.primaryContainer
                                                    else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = if (stat != null) 0.7f else 0.25f)
                                                )
                                                .clickable { selectedDate = iso }
                                                .padding(vertical = 6.dp),
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                                Text(
                                                    text = dayNum.toString(),
                                                    fontSize = 12.sp,
                                                    fontWeight = if (isSel) FontWeight.Bold else FontWeight.Medium
                                                )
                                                if (stat != null && stat.expense > 0L) {
                                                    Text(
                                                        text = compactDayMoney("-", stat.expense),
                                                        fontSize = 9.sp,
                                                        color = expenseColor(),
                                                        maxLines = 1
                                                    )
                                                } else if (stat != null && stat.income > 0L) {
                                                    Text(
                                                        text = compactDayMoney("+", stat.income),
                                                        fontSize = 9.sp,
                                                        color = incomeColor(),
                                                        maxLines = 1
                                                    )
                                                } else {
                                                    Text(" ", fontSize = 9.sp)
                                                }
                                            }
                                        }
                                    } else {
                                        Spacer(modifier = Modifier.weight(1f))
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item {
                Text(
                    text = "$selectedDate 当日明细",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }

            val dayRows = data?.selectedRows.orEmpty()
            if (dayRows.isEmpty()) {
                item {
                    HomeCard { EmptyPlaceholder("当日无交易记录", "点击其他日期查看对应流水") }
                }
            } else {
                items(dayRows, key = { it.id }) { t ->
                    val isIncome = t.type == "income" || t.type == "refund"
                    HomeCard {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(t.merchant?.takeIf { it.isNotBlank() } ?: t.displayCategory ?: t.typeLabel, fontWeight = FontWeight.Medium)
                                Text(
                                    "${t.txnTime.orEmpty()} · ${t.displayAccount}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            Text(
                                text = (if (isIncome) "+" else "-") + formatMoney(t.amountCents, t.currency),
                                fontWeight = FontWeight.Bold,
                                color = if (isIncome) incomeColor() else expenseColor()
                            )
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(48.dp)) }
        }
    }
}
