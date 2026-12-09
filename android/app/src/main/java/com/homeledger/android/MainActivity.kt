package com.homeledger.android

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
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
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.homeledger.android.core.prefs.AppConfig
import com.homeledger.android.core.ui.components.HomeCard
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
            HomeLedgerTheme(themeMode = activeConfig?.themeMode ?: com.homeledger.android.core.prefs.ThemeMode.SYSTEM) {
                if (activeConfig == null) {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator()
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

private data class BottomTab(val route: String, val label: String, val icon: ImageVector)

private val ROOT_TABS = listOf(
    BottomTab("home", "总览", Icons.Rounded.Home),
    BottomTab("transactions", "明细", Icons.Rounded.ReceiptLong),
    BottomTab("inbox", "收件箱", Icons.Rounded.NotificationsActive),
    BottomTab("reports", "报表", Icons.Rounded.BarChart),
    BottomTab("more", "更多", Icons.Rounded.Apps)
)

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

    val showBottomBar = currentRoute in ROOT_TABS.map { it.route }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        snackbarHost = { SnackbarHost(snackbarHostState) },
        floatingActionButton = {
            if (currentRoute == "home" || currentRoute == "transactions") {
                FloatingActionButton(
                    onClick = { showNewTxn = true },
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary
                ) {
                    Icon(Icons.Rounded.Add, contentDescription = "记一笔")
                }
            }
        },
        bottomBar = {
            if (showBottomBar) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    ROOT_TABS.forEach { tab ->
                        NavigationBarItem(
                            selected = currentRoute == tab.route,
                            onClick = {
                                navController.navigate(tab.route) {
                                    popUpTo("home") { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                            icon = {
                                if (tab.route == "inbox" && pendingCount > 0) {
                                    BadgedBox(badge = { Badge { Text(pendingCount.toString()) } }) {
                                        Icon(tab.icon, contentDescription = tab.label)
                                    }
                                } else {
                                    Icon(tab.icon, contentDescription = tab.label)
                                }
                            },
                            label = { Text(tab.label) }
                        )
                    }
                }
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
                    onNavigate = { route -> navController.navigate(route) { launchSingleTop = true } }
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
                    refreshTick = refreshTick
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoreHubScreen(onNavigate: (String) -> Unit) {
    val itemsList = listOf(
        Triple("accounts", "账户管理", "储蓄卡、电子钱包、信用卡与授信额度" to Icons.Rounded.AccountBalance),
        Triple("investments", "投资理财", "银行理财、货币基金、公募基金与一键同步净值" to Icons.Rounded.ShowChart),
        Triple("calendar", "账单日历", "按月日历热力网格与每日收支穿透" to Icons.Rounded.CalendarMonth),
        Triple("finance", "信贷与分期", "信用卡账单日、花呗白条与贷款计划" to Icons.Rounded.CreditCard),
        Triple("planning", "预算 · 目标 · 订阅", "月度预算进度、储蓄目标与周期订阅管理" to Icons.Rounded.Savings),
        Triple("social", "人情借贷与代付", "借入/借出往来台账与代付报销回款追踪" to Icons.Rounded.SwapHoriz),
        Triple("settings", "设置与后台保活", "账本切换、通知监听策略、国产 ROM 保活体检" to Icons.Rounded.Settings)
    )

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("全部功能", fontWeight = FontWeight.Bold) },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            itemsList.forEach { (route, title, meta) ->
                item(key = route) {
                    HomeCard(modifier = Modifier.clickable { onNavigate(route) }) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                Icon(meta.second, contentDescription = title, tint = MaterialTheme.colorScheme.primary)
                                Spacer(Modifier.width(12.dp))
                                Column {
                                    Text(title, fontWeight = FontWeight.SemiBold)
                                    Text(
                                        meta.first,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                            Icon(Icons.Rounded.ChevronRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(48.dp)) }
        }
    }
}
