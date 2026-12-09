package com.homeledger.android.core.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.homeledger.android.core.prefs.ThemeMode

val BrandBlue = Color(0xFF0A66FF)
val BrandBlueDark = Color(0xFF4C9AFF)
val IncomeGreen = Color(0xFF15803D)
val IncomeGreenDark = Color(0xFF34D399)
val ExpenseRed = Color(0xFFDC2626)
val ExpenseRedDark = Color(0xFFF87171)
val WarnAmber = Color(0xFFD97706)
val WarnAmberDark = Color(0xFFFBBF24)

// Hero 金融主卡片深邃午夜蓝渐变色
val HeroStartLight = Color(0xFF0F172A)
val HeroMidLight = Color(0xFF172554)
val HeroEndLight = Color(0xFF1E3A8A)
val HeroStartDark = Color(0xFF162033)
val HeroMidDark = Color(0xFF1C2B4A)
val HeroEndDark = Color(0xFF172554)

private val LightColors = lightColorScheme(
    primary = BrandBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE8F1FF),
    onPrimaryContainer = Color(0xFF003B99),
    secondary = Color(0xFF475569),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFEDF2F7),
    onSecondaryContainer = Color(0xFF1E293B),
    background = Color(0xFFF3F5F8),
    onBackground = Color(0xFF0F172A),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF0F172A),
    surfaceVariant = Color(0xFFEDF0F5),
    onSurfaceVariant = Color(0xFF64748B),
    outline = Color(0xFFE6EAF0),
    outlineVariant = Color(0xFFD5DCE6),
    error = ExpenseRed,
    onError = Color.White
)

private val DarkColors = darkColorScheme(
    primary = BrandBlueDark,
    onPrimary = Color(0xFF071326),
    primaryContainer = Color(0xFF172B4D),
    onPrimaryContainer = Color(0xFFD4E6FF),
    secondary = Color(0xFF94A3B8),
    onSecondary = Color(0xFF0F172A),
    secondaryContainer = Color(0xFF1E2430),
    onSecondaryContainer = Color(0xFFE2E8F0),
    background = Color(0xFF0D1015),
    onBackground = Color(0xFFF1F5F9),
    surface = Color(0xFF161A22),
    onSurface = Color(0xFFF1F5F9),
    surfaceVariant = Color(0xFF202632),
    onSurfaceVariant = Color(0xFF94A3B8),
    outline = Color(0xFF262D3B),
    outlineVariant = Color(0xFF333D4F),
    error = ExpenseRedDark,
    onError = Color(0xFF2B0B0E)
)

private val HomeTypography = Typography(
    headlineLarge = TextStyle(
        fontSize = 32.sp,
        lineHeight = 38.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.8).sp,
        fontFeatureSettings = "tnum"
    ),
    headlineMedium = TextStyle(
        fontSize = 26.sp,
        lineHeight = 32.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.5).sp,
        fontFeatureSettings = "tnum"
    ),
    headlineSmall = TextStyle(
        fontSize = 21.sp,
        lineHeight = 27.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.3).sp
    ),
    titleLarge = TextStyle(
        fontSize = 19.sp,
        lineHeight = 25.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.2).sp
    ),
    titleMedium = TextStyle(
        fontSize = 16.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.SemiBold
    ),
    titleSmall = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold
    ),
    bodyLarge = TextStyle(
        fontSize = 15.sp,
        lineHeight = 22.sp,
        fontFeatureSettings = "tnum"
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontFeatureSettings = "tnum"
    ),
    bodySmall = TextStyle(
        fontSize = 12.sp,
        lineHeight = 17.sp,
        fontFeatureSettings = "tnum"
    ),
    labelMedium = TextStyle(
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.Medium
    ),
    labelSmall = TextStyle(
        fontSize = 11.sp,
        lineHeight = 15.sp,
        fontWeight = FontWeight.Medium
    )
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
        typography = HomeTypography,
        content = content
    )
}

@Composable
fun isDarkSurface(): Boolean = MaterialTheme.colorScheme.background.red < 0.2f

@Composable
fun incomeColor(): Color = if (isDarkSurface()) IncomeGreenDark else IncomeGreen

@Composable
fun expenseColor(): Color = if (isDarkSurface()) ExpenseRedDark else ExpenseRed

@Composable
fun warnColor(): Color = if (isDarkSurface()) WarnAmberDark else WarnAmber
