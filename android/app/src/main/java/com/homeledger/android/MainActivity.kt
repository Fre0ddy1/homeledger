package com.homeledger.android

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountBalance
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Apps
import androidx.compose.material.icons.rounded.BarChart
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.CreditCard
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Savings
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.ShowChart
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.homeledger.android.core.prefs.ThemeMode
import com.homeledger.android.core.ui.components.InsetGroupCard
import com.homeledger.android.core.ui.components.SectionHeader
import com.homeledger.android.core.ui.theme.HomeLedgerTheme
import com.homeledger.android.feature.accounts.AccountsScreen
import com.homeledger.android.feature.auth.LoginScreen
import com.homeledger.android.feature.calendar.CalendarScreen
import com.homeledger.android.feature.finance.FinanceScreen
import com.homeledger.android.feature.home.HomeScreen
import com.homeledger.android.feature.inbox.CaptureInboxScreen
import com.homeledger.android.feature.investments.InvestmentsScreen
import com.homeledger.android.feature.planning.PlanningScreen
import com.homeledger.android.feature.reports.ReportsScreen
import com.homeledger.android.feature.settings.SettingsScreen
import com.homeledger.android.feature.social.SocialScreen
import com.homeledger.android.feature.transactions.NewTransactionDialog
import com.homeledger.android.feature.transactions.TransactionsScreen
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private val requestNotifPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* ignore */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestNotifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        val container = (application as HomeLedgerApp).container
        setContent {
            val config by container.prefs.configFlow.collectAsState(initial = null)
            var manualLoggedOut by remember { mutableStateOf(false) }

            val activeConfig = config
            HomeLedgerTheme(themeMode = activeConfig?.themeMode ?: ThemeMode.SYSTEM) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    if (activeConfig == null) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator(strokeWidth = 2.5.dp)
                        }
                    } else {
                        val hasSession = !manualLoggedOut && container.prefs.getToken().isNotBlank() && activeConfig.hasServerUrl
                        if (!hasSession) {
                            LoginScreen(
                                container = container,
                                onLoggedIn = { manualLoggedOut = false }
                            )
                        } else {
                            MainAppShell(
                                container = container,
                                onLoggedOut = { manualLoggedOut = true }
                            )
                        }
                    }
                }
            }
        }
    }
}

private val DOCK_ROUTES = setOf("home", "transactions", "inbox", "more")

@Composable
private fun MainAppShell(
    container: AppContainer,
    onLoggedOut: () -> Unit
) {
    val navController = rememberNavController()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route ?: "home"
    val pendingCount by container.db.pendingCaptureDao().observePendingCount().collectAsState(initial = 0)

    var showNewTxn by remember { mutableStateOf(false) }
    var refreshTick by remember { mutableStateOf(0) }
    val snackbarHostState = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    val showBottomBar = currentRoute in DOCK_ROUTES

    fun navigateRoot(route: String) {
        navController.navigate(route) {
            popUpTo("home") { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        snackbarHost = { SnackbarHost(snackbarHostState) },
        bottomBar = {
            if (showBottomBar) {
                BespokeBottomDock(
                    currentRoute = currentRoute,
                    pendingCount = pendingCount,
                    onSelectTab = { navigateRoot(it) },
                    onQuickAdd = { showNewTxn = true }
                )
            }
        }
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = "home",
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            composable("home") {
                HomeScreen(
                    container = container,
                    refreshTick = refreshTick,
                    onOpenNewTxn = { showNewTxn = true },
                    onNavigate = { route ->
                        if (route in DOCK_ROUTES) navigateRoot(route)
                        else navController.navigate(route) { launchSingleTop = true }
                    }
                )
            }
            composable("transactions") {
                TransactionsScreen(
                    container = container,
                    refreshTick = refreshTick,
                    onOpenNewTxn = { showNewTxn = true }
                )
            }
            composable("inbox") {
                CaptureInboxScreen(
                    container = container,
                    onDataMutated = { refreshTick++ }
                )
            }
            composable("reports") {
                ReportsScreen(
                    container = container,
                    refreshTick = refreshTick,
                    onBack = { navController.popBackStack() }
                )
            }
            composable("more") {
                MoreHubScreen(
                    onNavigate = { route -> navController.navigate(route) { launchSingleTop = true } }
                )
            }
            composable("calendar") {
                CalendarScreen(container = container, onBack = { navController.popBackStack() })
            }
            composable("accounts") {
                AccountsScreen(container = container, onBack = { navController.popBackStack() })
            }
            composable("investments") {
                InvestmentsScreen(container = container, onBack = { navController.popBackStack() })
            }
            composable("finance") {
                FinanceScreen(container = container, onBack = { navController.popBackStack() })
            }
            composable("planning") {
                PlanningScreen(container = container, onBack = { navController.popBackStack() })
            }
            composable("social") {
                SocialScreen(container = container, onBack = { navController.popBackStack() })
            }
            composable("settings") {
                SettingsScreen(
                    container = container,
                    onBack = { navController.popBackStack() },
                    onLoggedOut = onLoggedOut
                )
            }
        }
    }

    if (showNewTxn) {
        NewTransactionDialog(
            container = container,
            onDismiss = { showNewTxn = false },
            onSaved = { msg ->
                showNewTxn = false
                refreshTick++
                scope.launch { snackbarHostState.showSnackbar(msg) }
            }
        )
    }
}

/**
 * 精致底部导航栏：居中集成高亮「＋」快捷记账按钮，去除遮挡页面的悬浮 FAB
 */
@Composable
private fun BespokeBottomDock(
    currentRoute: String,
    pendingCount: Int,
    onSelectTab: (String) -> Unit,
    onQuickAdd: () -> Unit
) {
    Surface(
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        shadowElevation = 6.dp
    ) {
        Column(modifier = Modifier.fillMaxWidth().navigationBarsPadding()) {
            HorizontalDivider(thickness = 0.6.dp, color = MaterialTheme.colorScheme.outline)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(64.dp)
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceAround
            ) {
                DockTabItem(
                    label = "总览",
                    icon = Icons.Rounded.Home,
                    selected = currentRoute == "home",
                    onClick = { onSelectTab("home") },
                    modifier = Modifier.weight(1f)
                )
                DockTabItem(
                    label = "明细",
                    icon = Icons.Rounded.ReceiptLong,
                    selected = currentRoute == "transactions",
                    onClick = { onSelectTab("transactions") },
                    modifier = Modifier.weight(1f)
                )
                // 居中突出「记一笔」按钮
                Box(
                    modifier = Modifier.weight(1f),
                    contentAlignment = Alignment.Center
                ) {
                    Box(
                        modifier = Modifier
                            .size(46.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(
                                Brush.linearGradient(
                                    listOf(
                                        MaterialTheme.colorScheme.primary,
                                        MaterialTheme.colorScheme.primary.copy(alpha = 0.84f)
                                    )
                                )
                            )
                            .clickable(onClick = onQuickAdd),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Add,
                            contentDescription = "记一笔",
                            tint = Color.White,
                            modifier = Modifier.size(26.dp)
                        )
                    }
                }
                DockTabItem(
                    label = "收件箱",
                    icon = Icons.Rounded.NotificationsActive,
                    selected = currentRoute == "inbox",
                    badgeCount = pendingCount,
                    onClick = { onSelectTab("inbox") },
                    modifier = Modifier.weight(1f)
                )
                DockTabItem(
                    label = "更多",
                    icon = Icons.Rounded.Apps,
                    selected = currentRoute == "more",
                    onClick = { onSelectTab("more") },
                    modifier = Modifier.weight(1f)
                )
            }
        }
    }
}

@Composable
private fun DockTabItem(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    badgeCount: Int = 0
) {
    val activeColor = MaterialTheme.colorScheme.primary
    val inactiveColor = MaterialTheme.colorScheme.onSurfaceVariant
    val tint = if (selected) activeColor else inactiveColor
    val interaction = remember { MutableInteractionSource() }

    Column(
        modifier = modifier
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        Box(
            modifier = Modifier
                .clip(CircleShape)
                .background(if (selected) activeColor.copy(alpha = 0.12f) else Color.Transparent)
                .padding(horizontal = 12.dp, vertical = 3.dp),
            contentAlignment = Alignment.Center
        ) {
            if (badgeCount > 0) {
                BadgedBox(badge = { Badge { Text(if (badgeCount > 99) "99+" else badgeCount.toString()) } }) {
                    Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(22.dp))
                }
            } else {
                Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(22.dp))
            }
        }
        Text(
            text = label,
            fontSize = 11.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            color = tint
        )
    }
}

private data class HubMenuItem(
    val route: String,
    val title: String,
    val subtitle: String,
    val icon: ImageVector,
    val tint: Color
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoreHubScreen(onNavigate: (String) -> Unit) {
    val assetGroup = listOf(
        HubMenuItem("accounts", "账户管理", "储蓄卡、电子钱包、信用卡与授信额度", Icons.Rounded.AccountBalance, Color(0xFF0A66FF)),
        HubMenuItem("investments", "投资理财", "银行理财、货币基金、公募基金与一键同步净值", Icons.Rounded.ShowChart, Color(0xFF6366F1)),
        HubMenuItem("reports", "统计报表", "消费/现金流双口径趋势图与分类占比", Icons.Rounded.BarChart, Color(0xFF0D9488)),
        HubMenuItem("calendar", "账单日历", "按月日历热力视图与每日收支穿透", Icons.Rounded.CalendarMonth, Color(0xFF0284C7))
    )
    val planGroup = listOf(
        HubMenuItem("finance", "信贷与分期", "信用卡账单日、花呗白条与贷款计划", Icons.Rounded.CreditCard, Color(0xFFD97706)),
        HubMenuItem("planning", "预算 · 目标 · 订阅", "月度预算进度、储蓄目标与周期订阅管理", Icons.Rounded.Savings, Color(0xFF15803D)),
        HubMenuItem("social", "人情借贷与代付", "借入/借出往来台账与代付报销回款追踪", Icons.Rounded.SwapHoriz, Color(0xFFE11D48))
    )
    val sysGroup = listOf(
        HubMenuItem("settings", "设置与后台保活", "账本切换、通知监听策略、国产 ROM 保活体检", Icons.Rounded.Settings, Color(0xFF475569))
    )

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("全部功能", fontWeight = FontWeight.Bold) },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            item { SectionHeader("资产与洞察") }
            item { HubGroupCard(assetGroup, onNavigate) }
            item { SectionHeader("规划与往来") }
            item { HubGroupCard(planGroup, onNavigate) }
            item { SectionHeader("系统与自动记账") }
            item { HubGroupCard(sysGroup, onNavigate) }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun HubGroupCard(items: List<HubMenuItem>, onNavigate: (String) -> Unit) {
    InsetGroupCard {
        items.forEachIndexed { idx, item ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onNavigate(item.route) }
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(item.tint.copy(alpha = 0.13f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(item.icon, contentDescription = item.title, tint = item.tint, modifier = Modifier.size(20.dp))
                    }
                    Spacer(Modifier.width(13.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(item.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = item.subtitle,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1
                        )
                    }
                }
                Icon(
                    Icons.Rounded.ChevronRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f)
                )
            }
            if (idx < items.lastIndex) {
                HorizontalDivider(
                    modifier = Modifier.padding(start = 67.dp),
                    thickness = 0.6.dp,
                    color = MaterialTheme.colorScheme.outline
                )
            }
        }
    }
}
