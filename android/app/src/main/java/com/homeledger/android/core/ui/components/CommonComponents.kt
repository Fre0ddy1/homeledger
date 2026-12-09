package com.homeledger.android.core.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
