package com.homeledger.android.core.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.homeledger.android.core.prefs.ThemeMode

val BrandBlue = Color(0xFF0066CC)
val BrandBlueDark = Color(0xFF4F9CFF)
val IncomeGreen = Color(0xFF248544)
val IncomeGreenDark = Color(0xFF3FD073)
val ExpenseRed = Color(0xFFD83B42)
val ExpenseRedDark = Color(0xFFFF686E)
val WarnAmber = Color(0xFFE8890C)

private val LightColors = lightColorScheme(
    primary = BrandBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE6F0FC),
    onPrimaryContainer = Color(0xFF003B78),
    background = Color(0xFFF5F5F7),
    onBackground = Color(0xFF1D1D1F),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1D1D1F),
    surfaceVariant = Color(0xFFF0F0F4),
    onSurfaceVariant = Color(0xFF6E6E73),
    outline = Color(0xFFE5E5EA),
    outlineVariant = Color(0xFFD1D1D6),
    error = ExpenseRed,
    onError = Color.White
)

private val DarkColors = darkColorScheme(
    primary = BrandBlueDark,
    onPrimary = Color(0xFF09121F),
    primaryContainer = Color(0xFF1B3354),
    onPrimaryContainer = Color(0xFFD6E6FF),
    background = Color(0xFF161618),
    onBackground = Color(0xFFF5F5F7),
    surface = Color(0xFF222225),
    onSurface = Color(0xFFF5F5F7),
    surfaceVariant = Color(0xFF2C2C2E),
    onSurfaceVariant = Color(0xFFA1A1A8),
    outline = Color(0xFF38383C),
    outlineVariant = Color(0xFF48484D),
    error = ExpenseRedDark,
    onError = Color(0xFF1F090A)
)

@Composable
fun HomeLedgerTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    content: @Composable () -> Unit
) {
    val dark = when (themeMode) {
        ThemeMode.DARK -> true
        ThemeMode.LIGHT -> false
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
    }
    MaterialTheme(
        colorScheme = if (dark) DarkColors else LightColors,
        content = content
    )
}

@Composable
fun incomeColor(): Color = if (MaterialTheme.colorScheme.background.red < 0.2f) IncomeGreenDark else IncomeGreen

@Composable
fun expenseColor(): Color = if (MaterialTheme.colorScheme.background.red < 0.2f) ExpenseRedDark else ExpenseRed
