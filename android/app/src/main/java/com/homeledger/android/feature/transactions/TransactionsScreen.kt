package com.homeledger.android.feature.transactions

import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.CategoryDto
import com.homeledger.android.core.network.CreateTxnRequest
import com.homeledger.android.core.network.RefundRequest
import com.homeledger.android.core.network.TransactionDto
import com.homeledger.android.core.ui.components.AccountSelectorField
import com.homeledger.android.core.ui.components.CategorySelectorField
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.components.parseYuanToCents
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.launch
import retrofit2.HttpException
import java.io.IOException
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TransactionsScreen(
    container: AppContainer,
    refreshTick: Int = 0,
    onOpenNewTxn: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val config by container.prefs.configFlow.collectAsState(initial = null)
    var query by remember { mutableStateOf("") }
    var selectedType by remember { mutableStateOf("") }
    var rows by remember { mutableStateOf<List<TransactionDto>>(emptyList()) }
    var total by remember { mutableStateOf(0) }
    var loading by remember { mutableStateOf(false) }
    var selectedTxn by remember { mutableStateOf<TransactionDto?>(null) }
    var message by remember { mutableStateOf<String?>(null) }

    fun load() {
        scope.launch {
            loading = true
            try {
                val resp = container.client.api.transactions(
                    q = query.takeIf { it.isNotBlank() },
                    type = selectedType.takeIf { it.isNotBlank() },
                    page = 1,
                    pageSize = 60
                )
                rows = resp.items
                total = resp.total
            } catch (e: Exception) {
                message = "加载失败：${container.client.extractErrorMessage(e)}"
            } finally {
                loading = false
            }
        }
    }

    LaunchedEffect(selectedType, config?.currentLedgerId, refreshTick) { load() }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("交易明细 ($total)", fontWeight = FontWeight.Bold) },
            actions = {
                IconButton(onClick = { load() }) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新") }
                IconButton(onClick = onOpenNewTxn) { Icon(Icons.Rounded.Add, contentDescription = "记一笔") }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        Column(modifier = Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("搜索商家、备注或分类…") },
                trailingIcon = {
                    IconButton(onClick = { load() }) {
                        Icon(Icons.Rounded.Search, contentDescription = "搜索")
                    }
                },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf(
                    "" to "全部",
                    "expense" to "支出",
                    "income" to "收入",
                    "transfer" to "转账",
                    "refund" to "退款"
                ).forEach { (typeKey, label) ->
                    FilterChip(
                        selected = selectedType == typeKey,
                        onClick = { selectedType = typeKey },
                        label = { Text(label) }
                    )
                }
            }
            if (!message.isNullOrBlank()) {
                Text(message!!, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
            }
        }

        Spacer(Modifier.height(8.dp))
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (rows.isEmpty() && !loading) {
                item {
                    HomeCard {
                        EmptyPlaceholder("暂无匹配明细", "可尝试更换筛选条件或点击右上角新增一笔。")
                    }
                }
            } else {
                items(rows, key = { it.id }) { t ->
                    val isIncome = t.type == "income" || t.type == "refund"
                    HomeCard(modifier = Modifier.clickable { selectedTxn = t }) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = t.merchant?.takeIf { it.isNotBlank() }
                                            ?: t.displayCategory ?: t.typeLabel.ifBlank { t.type },
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    if (t.source == "android_auto") {
                                        StatusPill(text = "自动记账")
                                    }
                                    if (t.refundedCents > 0L) {
                                        StatusPill(text = "已退 ${formatMoney(t.refundedCents, t.currency)}")
                                    }
                                }
                                Spacer(Modifier.height(3.dp))
                                val accLabel = if (t.displayToAccount != null) {
                                    "${t.displayAccount} → ${t.displayToAccount}"
                                } else {
                                    t.displayAccount
                                }
                                Text(
                                    text = "${t.txnDate} ${t.txnTime.orEmpty()} · ${t.displayCategory ?: t.typeLabel} · $accLabel",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                if (!t.note.isNullOrBlank()) {
                                    Text(
                                        text = t.note,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 1
                                    )
                                }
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
            item { Spacer(Modifier.height(72.dp)) }
        }
    }

    val detail = selectedTxn
    if (detail != null) {
        var refundInput by remember(detail.id) {
            mutableStateOf(String.format(Locale.US, "%.2f", (detail.amountCents - detail.refundedCents).coerceAtLeast(0L) / 100.0))
        }
        AlertDialog(
            onDismissRequest = { selectedTxn = null },
            title = { Text(detail.merchant?.takeIf { it.isNotBlank() } ?: detail.displayCategory ?: "交易详情") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("金额：${formatMoney(detail.amountCents, detail.currency)}", fontWeight = FontWeight.Bold)
                    Text("类型：${detail.typeLabel.ifBlank { detail.type }} · 日期：${detail.txnDate} ${detail.txnTime.orEmpty()}")
                    Text("账户：${detail.displayAccount}" + (detail.displayToAccount?.let { " → $it" } ?: ""))
                    if (!detail.note.isNullOrBlank()) Text("备注：${detail.note}")
                    if (detail.type == "expense" && detail.amountCents > detail.refundedCents) {
                        HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))
                        OutlinedTextField(
                            value = refundInput,
                            onValueChange = { refundInput = it },
                            label = { Text("部分/全额退款金额（元）") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            singleLine = true
                        )
                        OutlinedButton(
                            onClick = {
                                val cents = parseYuanToCents(refundInput)
                                if (cents > 0L) {
                                    scope.launch {
                                        runCatching {
                                            container.client.api.refundTransaction(detail.id, RefundRequest(amountCents = cents, note = "安卓端退款"))
                                        }.onSuccess {
                                            message = "已发起退款 ${formatMoney(cents, detail.currency)}"
                                            selectedTxn = null
                                            load()
                                        }.onFailure { e -> message = "退款失败：${container.client.extractErrorMessage(e)}" }
                                    }
                                }
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("登记退款") }
                    }
                }
            },
            confirmButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                    onClick = {
                        scope.launch {
                            runCatching { container.client.api.deleteTransaction(detail.id) }
                                .onSuccess {
                                    message = "交易已移入回收站"
                                    selectedTxn = null
                                    load()
                                }
                                .onFailure { e -> message = "删除失败：${container.client.extractErrorMessage(e)}" }
                        }
                    }
                ) { Text("删除") }
            },
            dismissButton = {
                TextButton(onClick = { selectedTxn = null }) { Text("关闭") }
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewTransactionDialog(
    container: AppContainer,
    onDismiss: () -> Unit,
    onSaved: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    // uiType: expense / income / transfer / repay_card (repay_card 提交为 transfer 至信用卡/信贷账户)
    var uiType by remember { mutableStateOf("expense") }
    var amountStr by remember { mutableStateOf("") }
    var merchant by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var accounts by remember { mutableStateOf<List<AccountDto>>(emptyList()) }
    var categories by remember { mutableStateOf<List<CategoryDto>>(emptyList()) }
    var selectedAccountId by remember { mutableStateOf<Long?>(null) }
    var selectedToAccountId by remember { mutableStateOf<Long?>(null) }
    var selectedCategoryId by remember { mutableStateOf<Long?>(null) }
    var saving by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun loadMeta() {
        scope.launch {
            runCatching { container.client.api.accounts() }
                .onSuccess { resp ->
                    accounts = resp.accounts.filter { !it.isArchived }
                    if (selectedAccountId == null) {
                        val defaultId = container.prefs.currentConfig().defaultAccountId
                        selectedAccountId = accounts.firstOrNull { it.id == defaultId }?.id
                            ?: accounts.firstOrNull { !it.isLiabilityType }?.id
                            ?: accounts.firstOrNull()?.id
                    }
                    if (selectedToAccountId == null) {
                        selectedToAccountId = accounts.firstOrNull { it.id != selectedAccountId }?.id
                    }
                }
                .onFailure { e -> errorMsg = "账户加载失败：${container.client.extractErrorMessage(e)}" }

            runCatching { container.client.api.categories() }
                .onSuccess { categories = it.categories }
        }
    }

    LaunchedEffect(Unit) { loadMeta() }

    val isTransferLike = uiType == "transfer" || uiType == "repay_card"
    val filteredCats = categories.filter {
        (uiType == "expense" && it.kind == "expense") || (uiType == "income" && it.kind == "income")
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("快速记一笔", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)

            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf(
                    "expense" to "支出",
                    "income" to "收入",
                    "transfer" to "转账",
                    "repay_card" to "还信用卡/白条"
                ).forEach { (k, lbl) ->
                    FilterChip(
                        selected = uiType == k,
                        onClick = {
                            uiType = k
                            errorMsg = null
                            if (k == "repay_card") {
                                // 默认把转出账户切到资产账户，转入账户切到信用卡/花呗/白条
                                val asset = accounts.firstOrNull { !it.isLiabilityType }
                                val credit = accounts.firstOrNull { it.isLiabilityType }
                                if (asset != null) selectedAccountId = asset.id
                                if (credit != null) selectedToAccountId = credit.id
                            }
                        },
                        label = { Text(lbl) }
                    )
                }
            }

            OutlinedTextField(
                value = amountStr,
                onValueChange = { amountStr = it; errorMsg = null },
                label = { Text("金额（元）") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            AccountSelectorField(
                label = when (uiType) {
                    "transfer" -> "转出账户"
                    "repay_card" -> "付款账户（储蓄卡/余额）"
                    "income" -> "收款账户"
                    else -> "付款账户"
                },
                accounts = accounts,
                selectedAccountId = selectedAccountId,
                onSelect = { selectedAccountId = it.id; errorMsg = null },
                onRetryLoad = { loadMeta() }
            )

            if (isTransferLike) {
                val targetCandidates = accounts.filter { it.id != selectedAccountId }
                AccountSelectorField(
                    label = if (uiType == "repay_card") "待还账户（信用卡 / 花呗 / 白条）" else "转入账户",
                    accounts = targetCandidates,
                    selectedAccountId = selectedToAccountId,
                    onSelect = { selectedToAccountId = it.id; errorMsg = null },
                    onRetryLoad = { loadMeta() }
                )
            }

            if (!isTransferLike) {
                CategorySelectorField(
                    label = "分类",
                    categories = filteredCats,
                    selectedCategoryId = selectedCategoryId,
                    onSelect = { selectedCategoryId = it.id }
                )
            }

            OutlinedTextField(
                value = merchant,
                onValueChange = { merchant = it },
                label = { Text("商家 / 摘要") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                label = { Text("备注") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            if (!errorMsg.isNullOrBlank()) {
                Text(
                    text = errorMsg!!,
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedButton(onClick = onDismiss, modifier = Modifier.weight(1f)) {
                    Text("取消")
                }
                Button(
                    enabled = !saving,
                    modifier = Modifier.weight(1f),
                    onClick = {
                        val cents = parseYuanToCents(amountStr)
                        if (cents <= 0L) {
                            errorMsg = "请输入大于 0 的金额"
                            return@Button
                        }
                        if (selectedAccountId == null) {
                            errorMsg = "请先选择一个账户"
                            return@Button
                        }
                        if (isTransferLike && (selectedToAccountId == null || selectedToAccountId == selectedAccountId)) {
                            errorMsg = "请选择不同的转入/还款目标账户"
                            return@Button
                        }

                        saving = true
                        errorMsg = null
                        scope.launch {
                            val today = LocalDate.now().toString()
                            val nowTime = LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss"))
                            val ledgerId = container.prefs.currentConfig().currentLedgerId
                            val apiType = if (uiType == "repay_card") "transfer" else uiType
                            val req = CreateTxnRequest(
                                type = apiType,
                                amountCents = cents,
                                accountId = selectedAccountId,
                                toAccountId = if (isTransferLike) selectedToAccountId else null,
                                categoryId = if (!isTransferLike) selectedCategoryId else null,
                                txnDate = today,
                                txnTime = nowTime,
                                merchant = merchant.trim(),
                                note = note.trim().ifBlank { if (uiType == "repay_card") "信用账户还款" else "" },
                                source = "android_manual",
                                clientDedupKey = "man_${ledgerId}_${System.currentTimeMillis()}"
                            )
                            try {
                                val resp = container.client.api.createTransaction(req)
                                if (resp.ok && resp.id > 0L) {
                                    onSaved("已实时入账 ${formatMoney(cents)}（#${resp.id}）")
                                } else {
                                    errorMsg = resp.error ?: "入账失败"
                                }
                            } catch (http: HttpException) {
                                errorMsg = "服务端拒绝：${container.client.extractErrorMessage(http)}"
                            } catch (io: IOException) {
                                container.capturePipeline.enqueueManualTransaction(ledgerId, req)
                                onSaved("当前离线，已进入离线队列，联网后自动提交")
                            } catch (e: Exception) {
                                errorMsg = container.client.extractErrorMessage(e)
                            } finally {
                                saving = false
                            }
                        }
                    }
                ) {
                    Text(if (saving) "保存中…" else "保存入账")
                }
            }
        }
    }
}
