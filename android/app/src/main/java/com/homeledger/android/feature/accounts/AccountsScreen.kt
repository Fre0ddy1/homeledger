package com.homeledger.android.feature.accounts

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.AccountsResponse
import com.homeledger.android.core.network.CreateAccountRequest
import com.homeledger.android.core.ui.components.BrandSquircle
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.InsetGroupCard
import com.homeledger.android.core.ui.components.RoundedProgressBar
import com.homeledger.android.core.ui.components.SectionHeader
import com.homeledger.android.core.ui.components.StatusBanner
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.launch
import kotlin.math.abs

private data class AccountTemplate(
    val name: String,
    val type: String,
    val group: String, // asset / liability
    val badge: String,
    val logoKey: String
)

private val ACCOUNT_TEMPLATES = listOf(
    AccountTemplate("招商银行储蓄卡", "debit", "asset", "资产 · 储蓄卡", "cmb"),
    AccountTemplate("微信零钱", "virtual", "asset", "资产 · 电子钱包", "wechat"),
    AccountTemplate("支付宝余额", "virtual", "asset", "资产 · 电子钱包", "alipay"),
    AccountTemplate("招商银行信用卡", "credit", "liability", "负债 · 信用卡", "cmb"),
    AccountTemplate("支付宝花呗", "credit_line", "liability", "负债 · 消费信贷", "huabei"),
    AccountTemplate("京东白条", "credit_line", "liability", "负债 · 消费信贷", "jdbaitiao")
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountsScreen(
    container: AppContainer,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var accounts by remember { mutableStateOf<List<AccountDto>>(emptyList()) }
    var overview by remember { mutableStateOf<AccountsResponse?>(null) }
    var showCreate by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    var noticeIsError by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            runCatching { container.client.api.accounts() }
                .onSuccess { resp ->
                    accounts = resp.accounts.filter { !it.isArchived }
                    overview = resp
                }
                .onFailure { e ->
                    notice = "加载账户失败：${container.client.extractErrorMessage(e)}"
                    noticeIsError = true
                }
        }
    }

    LaunchedEffect(Unit) { load() }

    val liabilities = accounts.filter { it.isLiabilityType }
    val assets = accounts.filter { !it.isLiabilityType }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("账户管理", fontWeight = FontWeight.Bold) },
            navigationIcon = {
                IconButton(onClick = onBack) { Icon(Icons.Rounded.ArrowBack, contentDescription = "返回") }
            },
            actions = {
                IconButton(onClick = { load() }) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新") }
                IconButton(onClick = { showCreate = true }) { Icon(Icons.Rounded.Add, contentDescription = "新增账户") }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (!notice.isNullOrBlank()) {
                item { StatusBanner(text = notice!!, isError = noticeIsError) }
            }
            item {
                HomeCard(title = "资产与负债汇总") {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column {
                            Text("总资产", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.height(3.dp))
                            Text(formatMoney(overview?.assets ?: 0L), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = incomeColor())
                        }
                        Column {
                            Text("总负债", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.height(3.dp))
                            Text(formatMoney(overview?.liabilities ?: 0L), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = expenseColor())
                        }
                        Column {
                            Text("净资产", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.height(3.dp))
                            Text(formatMoney(overview?.net ?: 0L), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }

            if (assets.isNotEmpty()) {
                item { SectionHeader("资产账户 (${assets.size})") }
                item {
                    InsetGroupCard {
                        assets.forEachIndexed { idx, acc ->
                            AccountRowItem(acc)
                            if (idx < assets.lastIndex) {
                                HorizontalDivider(modifier = Modifier.padding(start = 66.dp), thickness = 0.6.dp, color = MaterialTheme.colorScheme.outline)
                            }
                        }
                    }
                }
            }

            if (liabilities.isNotEmpty()) {
                item { SectionHeader("信用与负债账户 (${liabilities.size})") }
                item {
                    InsetGroupCard {
                        liabilities.forEachIndexed { idx, acc ->
                            AccountRowItem(acc)
                            if (idx < liabilities.lastIndex) {
                                HorizontalDivider(modifier = Modifier.padding(start = 66.dp), thickness = 0.6.dp, color = MaterialTheme.colorScheme.outline)
                            }
                        }
                    }
                }
            }

            item { Spacer(Modifier.height(48.dp)) }
        }
    }

    if (showCreate) {
        CreateAccountDialog(
            onDismiss = { showCreate = false },
            onCreate = { req ->
                scope.launch {
                    runCatching { container.client.api.createAccount(req) }
                        .onSuccess { resp ->
                            if (resp.ok) {
                                showCreate = false
                                notice = "已创建账户「${req.name}」"
                                noticeIsError = false
                                load()
                            } else {
                                notice = resp.error ?: "创建失败"
                                noticeIsError = true
                            }
                        }
                        .onFailure { e ->
                            notice = "创建账户失败：${container.client.extractErrorMessage(e)}"
                            noticeIsError = true
                            showCreate = false
                        }
                }
            }
        )
    }
}

@Composable
private fun AccountRowItem(acc: AccountDto) {
    val isLiability = acc.isLiabilityType
    val creditLimit = acc.creditLimit ?: 0L
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 13.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                BrandSquircle(label = acc.name, logoKey = acc.logoKey, sizeDp = 38)
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(acc.name, fontWeight = FontWeight.SemiBold)
                    Text(
                        text = acc.typeLabel.ifBlank { acc.type } + (acc.billDay?.let { " · 账单日 ${it}日" } ?: ""),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            Text(
                text = formatMoney(acc.balanceCents, acc.currency),
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.Bold,
                color = if (acc.balanceCents < 0L) expenseColor() else MaterialTheme.colorScheme.onSurface
            )
        }
        if (isLiability && creditLimit > 0L) {
            val used = acc.usedCents ?: if (acc.balanceCents < 0L) abs(acc.balanceCents) else 0L
            val ratio = (used.toFloat() / creditLimit).coerceIn(0f, 1f)
            Spacer(Modifier.height(10.dp))
            RoundedProgressBar(progress = ratio, color = if (ratio >= 0.8f) expenseColor() else MaterialTheme.colorScheme.primary, heightDp = 6)
            Spacer(Modifier.height(4.dp))
            Text(
                text = "已用 ${formatMoney(used, acc.currency)} / 额度 ${formatMoney(creditLimit, acc.currency)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun CreateAccountDialog(
    onDismiss: () -> Unit,
    onCreate: (CreateAccountRequest) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("debit") }
    var logoKey by remember { mutableStateOf<String?>(null) }
    var balance by remember { mutableStateOf("0") }
    var creditLimit by remember { mutableStateOf("0") }

    val isLiability = type in setOf("credit", "credit_line", "loan")

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("新增账户", fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("资产模板（储蓄/钱包）", style = MaterialTheme.typography.labelSmall, color = incomeColor())
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    ACCOUNT_TEMPLATES.filter { it.group == "asset" }.forEach { tpl ->
                        FilterChip(
                            selected = name == tpl.name && type == tpl.type,
                            onClick = { name = tpl.name; type = tpl.type; logoKey = tpl.logoKey },
                            label = { Text("${tpl.name} · 资产") }
                        )
                    }
                }
                Text("负债模板（信用卡/花呗/白条）", style = MaterialTheme.typography.labelSmall, color = expenseColor())
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    ACCOUNT_TEMPLATES.filter { it.group == "liability" }.forEach { tpl ->
                        FilterChip(
                            selected = name == tpl.name && type == tpl.type,
                            onClick = { name = tpl.name; type = tpl.type; logoKey = tpl.logoKey },
                            label = { Text("${tpl.name} · 负债") }
                        )
                    }
                }
                StatusPill(
                    text = if (isLiability) "当前类型：负债账户（消费计入欠款）" else "当前类型：资产账户（余额计入总资产）",
                    containerColor = if (isLiability) expenseColor().copy(alpha = 0.14f) else incomeColor().copy(alpha = 0.14f),
                    contentColor = if (isLiability) expenseColor() else incomeColor()
                )
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("账户名称") }, singleLine = true)
                OutlinedTextField(
                    value = balance,
                    onValueChange = { balance = it },
                    label = { Text(if (isLiability) "当前欠款（正数将记为负余额）" else "期初余额（元）") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true
                )
                if (isLiability) {
                    OutlinedTextField(
                        value = creditLimit,
                        onValueChange = { creditLimit = it },
                        label = { Text("授信额度（元）") },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true
                    )
                }
            }
        },
        confirmButton = {
            Button(onClick = {
                if (name.isBlank()) return@Button
                val cleanBal = balance.trim().ifBlank { "0" }
                val cleanLimit = creditLimit.trim().ifBlank { "0" }
                val isZeroBal = cleanBal == "0" || cleanBal == "0.0" || cleanBal == "0.00"
                val balText = if (isLiability && !cleanBal.startsWith("-") && !isZeroBal) "-$cleanBal" else cleanBal
                onCreate(
                    CreateAccountRequest(
                        name = name.trim(),
                        type = type,
                        logoKey = logoKey,
                        initialBalance = balText,
                        creditLimit = if (isLiability) cleanLimit else "0"
                    )
                )
            }) { Text("创建") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}
