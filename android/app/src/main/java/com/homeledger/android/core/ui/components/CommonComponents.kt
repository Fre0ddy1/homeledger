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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Info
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
import androidx.compose.ui.text.style.TextOverflow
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

/**
 * 统一质感卡片容器（柔和 22dp 圆角 + 0.8dp 精致细描边）
 */
@Composable
fun HomeCard(
    modifier: Modifier = Modifier,
    title: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outline),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
    ) {
        Column(modifier = Modifier.padding(18.dp)) {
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
                Spacer(modifier = Modifier.height(14.dp))
            }
            content()
        }
    }
}

/**
 * Apple 风格分组内嵌卡片（内部列表项用细线分隔，零冗余外边距）
 */
@Composable
fun InsetGroupCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outline),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            content()
        }
    }
}

/**
 * 苹果风胶囊分段切换控件（替代原生方形 FilterChip 墙）
 */
@Composable
fun <T> SegmentedControl(
    options: List<Pair<T, String>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceVariant
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            options.forEach { (key, label) ->
                val active = key == selected
                Surface(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(11.dp))
                        .clickable { onSelect(key) },
                    shape = RoundedCornerShape(11.dp),
                    color = if (active) MaterialTheme.colorScheme.surface else Color.Transparent,
                    shadowElevation = if (active) 1.dp else 0.dp
                ) {
                    Box(
                        modifier = Modifier.padding(vertical = 8.dp, horizontal = 6.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }
    }
}

/**
 * 精致圆角胶囊进度条
 */
@Composable
fun RoundedProgressBar(
    progress: Float,
    color: Color,
    modifier: Modifier = Modifier,
    heightDp: Int = 7
) {
    val clamped = progress.coerceIn(0f, 1f)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(heightDp.dp)
            .clip(CircleShape)
            .background(color.copy(alpha = 0.14f))
    ) {
        if (clamped > 0f) {
            Box(
                modifier = Modifier
                    .fillMaxWidth(clamped)
                    .fillMaxHeight()
                    .clip(CircleShape)
                    .background(color)
            )
        }
    }
}

@Composable
fun SectionHeader(
    title: String,
    actionLabel: String? = null,
    modifier: Modifier = Modifier,
    onAction: (() -> Unit)? = null
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground
        )
        if (actionLabel != null && onAction != null) {
            Text(
                text = actionLabel,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(onClick = onAction)
                    .padding(horizontal = 6.dp, vertical = 3.dp)
            )
        }
    }
}

@Composable
fun StatusBanner(
    text: String,
    isError: Boolean = false,
    modifier: Modifier = Modifier
) {
    val accent = if (isError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = accent.copy(alpha = 0.10f),
        border = BorderStroke(0.8.dp, accent.copy(alpha = 0.25f))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(
                imageVector = if (isError) Icons.Rounded.ErrorOutline else Icons.Rounded.Info,
                contentDescription = null,
                tint = accent,
                modifier = Modifier.size(18.dp)
            )
            Text(
                text = text,
                style = MaterialTheme.typography.bodySmall,
                color = accent,
                fontWeight = FontWeight.Medium
            )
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
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp)
        )
    }
}

/**
 * 品牌感知方圆角徽章：根据常见银行/支付平台自动匹配官方主色与双字标识
 */
private data class BrandStyle(val bg: Color, val fg: Color, val monogram: String)

private fun resolveBrandStyle(name: String, logoKey: String? = null): BrandStyle {
    val probe = "${logoKey.orEmpty()} $name".lowercase()
    return when {
        probe.contains("wechat") || probe.contains("微信") || probe.contains("零钱") || probe.contains("分付") ->
            BrandStyle(Color(0xFF07C160), Color.White, "微信")
        probe.contains("huabei") || probe.contains("花呗") ->
            BrandStyle(Color(0xFF00A6E8), Color.White, "花呗")
        probe.contains("alipay") || probe.contains("支付宝") || probe.contains("余额宝") ->
            BrandStyle(Color(0xFF1677FF), Color.White, "支")
        probe.contains("baitiao") || probe.contains("白条") || probe.contains("京东") ->
            BrandStyle(Color(0xFFE1251B), Color.White, "白条")
        probe.contains("cmb") || probe.contains("招商") || probe.contains("招行") || probe.contains("掌上生活") ->
            BrandStyle(Color(0xFFC8102E), Color.White, "招行")
        probe.contains("icbc") || probe.contains("工商") || probe.contains("工行") ->
            BrandStyle(Color(0xFFC7000B), Color.White, "工行")
        probe.contains("ccb") || probe.contains("建设") || probe.contains("建行") ->
            BrandStyle(Color(0xFF0066B3), Color.White, "建行")
        probe.contains("abc") || probe.contains("农业") || probe.contains("农行") ->
            BrandStyle(Color(0xFF00997A), Color.White, "农行")
        probe.contains("boc") || probe.contains("中国银行") || probe.contains("中行") ->
            BrandStyle(Color(0xFFA71E32), Color.White, "中行")
        probe.contains("bocom") || probe.contains("交通") || probe.contains("交行") ->
            BrandStyle(Color(0xFF1D428A), Color.White, "交行")
        probe.contains("unionpay") || probe.contains("云闪付") ->
            BrandStyle(Color(0xFF007B8A), Color.White, "闪付")
        probe.contains("pingan") || probe.contains("平安") ->
            BrandStyle(Color(0xFFEA5504), Color.White, "平安")
        probe.contains("spdb") || probe.contains("浦发") ->
            BrandStyle(Color(0xFF003B8E), Color.White, "浦发")
        probe.contains("citic") || probe.contains("中信") ->
            BrandStyle(Color(0xFFD71920), Color.White, "中信")
        probe.contains("cib") || probe.contains("兴业") ->
            BrandStyle(Color(0xFF004B97), Color.White, "兴业")
        probe.contains("psbc") || probe.contains("邮储") ->
            BrandStyle(Color(0xFF007D3E), Color.White, "邮储")
        probe.contains("美团") ->
            BrandStyle(Color(0xFFFFC300), Color(0xFF1E1E1E), "美团")
        probe.contains("现金") ->
            BrandStyle(Color(0xFF16A34A), Color.White, "现金")
        else -> {
            val palette = listOf(
                Color(0xFF2563EB), Color(0xFF7C3AED), Color(0xFF0891B2),
                Color(0xFF059669), Color(0xFFD97706), Color(0xFFE11D48)
            )
            val idx = abs(name.hashCode()) % palette.size
            BrandStyle(palette[idx], Color.White, name.trim().take(2).ifBlank { "账" })
        }
    }
}

@Composable
fun BrandSquircle(
    label: String,
    logoKey: String? = null,
    backgroundColor: Color? = null,
    contentColor: Color? = null,
    sizeDp: Int = 38
) {
    val style = remember(label, logoKey) { resolveBrandStyle(label, logoKey) }
    val bg = backgroundColor ?: style.bg
    val fg = contentColor ?: style.fg
    Box(
        modifier = Modifier
            .size(sizeDp.dp)
            .clip(RoundedCornerShape((sizeDp * 0.30f).dp))
            .background(bg),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = style.monogram,
            color = fg,
            fontSize = if (style.monogram.length >= 2) (sizeDp * 0.30f).sp else (sizeDp * 0.38f).sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1
        )
    }
}

@Composable
fun EmptyPlaceholder(title: String, subtitle: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 30.dp, horizontal = 20.dp),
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
 * 用于快速记一笔、收件箱编辑校对、设置页默认兜底账户。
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

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .clickable { openSheet = true },
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f),
            border = BorderStroke(
                1.dp,
                if (selected != null) MaterialTheme.colorScheme.outline else MaterialTheme.colorScheme.primary.copy(alpha = 0.45f)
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
                        BrandSquircle(label = selected.name, logoKey = selected.logoKey, sizeDp = 34)
                        Spacer(Modifier.width(11.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(selected.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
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
            containerColor = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp)
                    .padding(bottom = 26.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(label, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    if (onRetryLoad != null) {
                        OutlinedButton(onClick = onRetryLoad, shape = RoundedCornerShape(12.dp)) { Text("刷新账户") }
                    }
                }

                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("搜索银行卡、微信、支付宝、信用卡…") },
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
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
                                    text = "资产账户 · ${assetList.size}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = incomeColor(),
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(top = 4.dp, bottom = 4.dp, start = 4.dp)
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
                                if (assetList.isNotEmpty()) HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
                                Text(
                                    text = "信用与负债账户 · ${liabilityList.size}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = expenseColor(),
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(top = 2.dp, bottom = 4.dp, start = 4.dp)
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
            .clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(14.dp),
        color = if (selected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f) else Color.Transparent
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                BrandSquircle(label = acc.name, logoKey = acc.logoKey, sizeDp = 36)
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(acc.name, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        StatusPill(text = acc.typeLabel.ifBlank { acc.type })
                    }
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = formatMoney(acc.balanceCents, acc.currency),
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Medium,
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
 * 可搜索的完整分类选择器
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

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .clickable { openSheet = true },
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = if (selected != null) "${selected.icon}  ${selected.displayName}" else placeholder,
                    fontWeight = if (selected != null) FontWeight.SemiBold else FontWeight.Normal,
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
            containerColor = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp)
                    .padding(bottom = 26.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(label, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = { Text("搜索分类名称…") },
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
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
                                .clip(RoundedCornerShape(12.dp))
                                .clickable {
                                    onSelect(cat)
                                    openSheet = false
                                },
                            shape = RoundedCornerShape(12.dp),
                            color = if (isSel) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f) else Color.Transparent
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("${cat.icon}  ${cat.displayName}", fontWeight = if (isSel) FontWeight.SemiBold else FontWeight.Normal)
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
