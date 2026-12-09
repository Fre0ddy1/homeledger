package com.homeledger.android.core.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.CategoryDto
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import java.text.DecimalFormat
import kotlin.math.abs

private val amountFmt = DecimalFormat("#,##0.00")

fun currencySymbol(code: String): String = when (code.uppercase()) {
    "CNY", "JPY" -> "¥"
    "USD" -> "$"
    "EUR" -> "€"
    "HKD" -> "HK$"
    "GBP" -> "£"
    "SGD" -> "S$"
    else -> "$code "
}

/** 规范金额格式化：负号恒在货币符号前，如 -¥77,710.31 */
fun formatMoney(cents: Long, currency: String = "CNY"): String {
    val sym = currencySymbol(currency)
    val neg = cents < 0
    val absVal = abs(cents) / 100.0
    return (if (neg) "-" else "") + sym + amountFmt.format(absVal)
}

fun formatSignedMoney(cents: Long, currency: String = "CNY"): String {
    val sym = currencySymbol(currency)
    val sign = when {
        cents > 0 -> "+"
        cents < 0 -> "-"
        else -> ""
    }
    return sign + sym + amountFmt.format(abs(cents) / 100.0)
}

fun parseYuanToCents(raw: String): Long {
    val cleaned = raw.trim().replace(Regex("[^\\d.\\-]"), "")
    if (cleaned.isBlank() || cleaned == "-" || cleaned == ".") return 0L
    val m = Regex("^(-?)(\\d*)(?:\\.(\\d*))?$").matchEntire(cleaned) ?: return 0L
    val neg = m.groupValues[1] == "-"
    val intPart = m.groupValues[2].ifEmpty { "0" }.toLongOrNull() ?: return 0L
    val fracRaw = m.groupValues[3]
    val frac2 = (fracRaw + "00").take(2).toLongOrNull() ?: 0L
    val roundUp = if (fracRaw.length >= 3 && fracRaw[2] >= '5') 1L else 0L
    val mag = intPart * 100L + frac2 + roundUp
    return if (mag == 0L) 0L else if (neg) -mag else mag
}

@Composable
fun HomeCard(
    modifier: Modifier = Modifier,
    title: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            if (title != null) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = title,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    trailing?.invoke()
                }
                Spacer(modifier = Modifier.height(12.dp))
            }
            content()
        }
    }
}

@Composable
fun StatusPill(
    text: String,
    containerColor: Color = MaterialTheme.colorScheme.surfaceVariant,
    contentColor: Color = MaterialTheme.colorScheme.onSurfaceVariant
) {
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = containerColor
    ) {
        Text(
            text = text,
            color = contentColor,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
        )
    }
}

@Composable
fun BrandSquircle(
    label: String,
    backgroundColor: Color = MaterialTheme.colorScheme.surfaceVariant,
    contentColor: Color = MaterialTheme.colorScheme.onSurface,
    sizeDp: Int = 34
) {
    Box(
        modifier = Modifier
            .size(sizeDp.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(backgroundColor),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label.take(2),
            color = contentColor,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold
        )
    }
}

@Composable
fun EmptyPlaceholder(title: String, subtitle: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 28.dp, horizontal = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface
        )
        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = subtitle,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

/**
 * 统一的可搜索、按资产/负债清晰分组的原生账户选择器：
 * 用于快速记一笔、收件箱编辑校对、设置页默认兜底账户，彻底替代拥挤截断的小标签。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountSelectorField(
    label: String,
    accounts: List<AccountDto>,
    selectedAccountId: Long?,
    onSelect: (AccountDto) -> Unit,
    placeholder: String = "点击选择账户",
    onRetryLoad: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    var openSheet by remember { mutableStateOf(false) }
    val selected = accounts.firstOrNull { it.id == selectedAccountId }

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { openSheet = true },
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
            border = BorderStroke(
                1.dp,
                if (selected != null) MaterialTheme.colorScheme.outline else MaterialTheme.colorScheme.primary.copy(alpha = 0.5f)
            )
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                if (selected != null) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f)
                    ) {
                        BrandSquircle(label = selected.name, sizeDp = 30)
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(selected.name, fontWeight = FontWeight.SemiBold, maxLines = 1)
                            Text(
                                text = "${selected.typeLabel.ifBlank { selected.type }} · 余额 ${formatMoney(selected.balanceCents, selected.currency)}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1
                            )
                        }
                    }
                } else {
                    Text(
                        text = if (accounts.isEmpty()) "暂未加载到账户（点此重试/查看）" else placeholder,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f)
                    )
                }
                Icon(
                    Icons.Rounded.KeyboardArrowDown,
                    contentDescription = "展开账户列表",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }

    if (openSheet) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        var search by remember { mutableStateOf("") }
        val filtered = accounts.filter {
            search.isBlank() ||
                it.name.contains(search, ignoreCase = true) ||
                it.typeLabel.contains(search, ignoreCase = true) ||
                (it.institution ?: "").contains(search, ignoreCase = true)
        }
        val assetList = filtered.filter { !it.isLiabilityType }
        val liabilityList = filtered.filter { it.isLiabilityType }

        ModalBottomSheet(
            onDismissRequest = { openSheet = false },
            sheetState = sheetState,
            containerColor = MaterialTheme.colorScheme.surface
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(label, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    if (onRetryLoad != null) {
                        OutlinedButton(onClick = onRetryLoad) { Text("刷新账户") }
                    }
                }

                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("搜索银行卡、微信、支付宝、信用卡…") },
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )

                if (filtered.isEmpty()) {
                    EmptyPlaceholder(
                        title = if (accounts.isEmpty()) "未获取到账户列表" else "没有匹配的账户",
                        subtitle = if (accounts.isEmpty()) "请检查网络连接并点击右上角「刷新账户」" else "请尝试其他关键词"
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 420.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        if (assetList.isNotEmpty()) {
                            item {
                                Text(
                                    text = "资产账户（储蓄卡 / 电子钱包 / 现金 / 理财 · ${assetList.size}）",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = incomeColor(),
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(top = 6.dp, bottom = 4.dp)
                                )
                            }
                            items(assetList, key = { it.id }) { acc ->
                                AccountPickerRow(
                                    acc = acc,
                                    selected = acc.id == selectedAccountId,
                                    onClick = {
                                        onSelect(acc)
                                        openSheet = false
                                    }
                                )
                            }
                        }

                        if (liabilityList.isNotEmpty()) {
                            item {
                                if (assetList.isNotEmpty()) HorizontalDivider(modifier = Modifier.padding(vertical = 6.dp))
                                Text(
                                    text = "信用与负债账户（信用卡 / 花呗 / 白条 / 贷款 · ${liabilityList.size}）",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = expenseColor(),
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(top = 4.dp, bottom = 4.dp)
                                )
                            }
                            items(liabilityList, key = { it.id }) { acc ->
                                AccountPickerRow(
                                    acc = acc,
                                    selected = acc.id == selectedAccountId,
                                    onClick = {
                                        onSelect(acc)
                                        openSheet = false
                                    }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AccountPickerRow(
    acc: AccountDto,
    selected: Boolean,
    onClick: () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        color = if (selected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.55f) else Color.Transparent
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                BrandSquircle(label = acc.name, sizeDp = 34)
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(acc.name, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        StatusPill(text = acc.typeLabel.ifBlank { acc.type })
                    }
                    Text(
                        text = formatMoney(acc.balanceCents, acc.currency),
                        style = MaterialTheme.typography.bodySmall,
                        color = if (acc.balanceCents < 0L) expenseColor() else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            if (selected) {
                Icon(
                    Icons.Rounded.Check,
                    contentDescription = "已选",
                    tint = MaterialTheme.colorScheme.primary
                )
            }
        }
    }
}

/**
 * 可搜索的完整分类选择器：展示全部一/二级分类路径。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CategorySelectorField(
    label: String,
    categories: List<CategoryDto>,
    selectedCategoryId: Long?,
    onSelect: (CategoryDto) -> Unit,
    placeholder: String = "点击选择分类（可选）",
    modifier: Modifier = Modifier
) {
    var openSheet by remember { mutableStateOf(false) }
    val selected = categories.firstOrNull { it.id == selectedCategoryId }

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { openSheet = true },
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = if (selected != null) "${selected.icon} ${selected.displayName}" else placeholder,
                    fontWeight = if (selected != null) FontWeight.Medium else FontWeight.Normal,
                    color = if (selected != null) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f)
                )
                Icon(
                    Icons.Rounded.KeyboardArrowDown,
                    contentDescription = "展开分类",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }

    if (openSheet) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        var search by remember { mutableStateOf("") }
        val filtered = categories.filter {
            search.isBlank() || it.displayName.contains(search, ignoreCase = true) || it.name.contains(search, ignoreCase = true)
        }

        ModalBottomSheet(
            onDismissRequest = { openSheet = false },
            sheetState = sheetState,
            containerColor = MaterialTheme.colorScheme.surface
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(label, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("搜索分类名称…") },
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 380.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    items(filtered, key = { it.id }) { cat ->
                        val isSel = cat.id == selectedCategoryId
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    onSelect(cat)
                                    openSheet = false
                                },
                            shape = RoundedCornerShape(10.dp),
                            color = if (isSel) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.55f) else Color.Transparent
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("${cat.icon} ${cat.displayName}", fontWeight = if (isSel) FontWeight.SemiBold else FontWeight.Normal)
                                if (isSel) {
                                    Icon(Icons.Rounded.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
