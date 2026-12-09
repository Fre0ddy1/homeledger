package com.homeledger.android.feature.transactions

import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.CategoryDto
import com.homeledger.android.core.network.CreateTxnRequest
import com.homeledger.android.core.network.FinanceRepayRequest
import com.homeledger.android.core.network.RefundRequest
import com.homeledger.android.core.network.TransactionDto
import com.homeledger.android.core.ui.components.AccountSelectorField
import com.homeledger.android.core.ui.components.BrandSquircle
import com.homeledger.android.core.ui.components.CategorySelectorField
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.InsetGroupCard
import com.homeledger.android.core.ui.components.SegmentedControl
import com.homeledger.android.core.ui.components.StatusBanner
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
    var messageIsError by remember { mutableStateOf(false) }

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
                messageIsError = true
            } finally {
                loading = false
            }
        }
    }

    LaunchedEffect(selectedType, config?.currentLedgerId, refreshTick) { load() }

    val groupedByDate = remember(rows) { rows.groupBy { it.txnDate } }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("交易明细", fontWeight = FontWeight.Bold)
                    StatusPill(text = "$total 笔")
                }
            },
            actions = {
                IconButton(onClick = { load() }) { Icon(Icons.Rounded.Refresh, contentDescription = "刷新") }
                IconButton(onClick = onOpenNewTxn) { Icon(Icons.Rounded.Add, contentDescription = "记一笔") }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        Column(
            modifier = Modifier.padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("搜索商家、备注或分类…") },
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                trailingIcon = {
                    if (query.isNotBlank()) {
                        TextButton(onClick = { load() }) { Text("搜索") }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth()
            )
            SegmentedControl(
                options = listOf(
                    "" to "全部",
                    "expense" to "支出",
                    "income" to "收入",
                    "transfer" to "转账",
                    "refund" to "退款"
                ),
                selected = selectedType,
                onSelect = { selectedType = it }
            )
            if (!message.isNullOrBlank()) {
                StatusBanner(text = message!!, isError = messageIsError)
            }
        }

        Spacer(Modifier.height(10.dp))
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (rows.isEmpty() && !loading) {
                item {
                    HomeCard {
                        EmptyPlaceholder("暂无匹配明细", "可更换筛选条件，或点击底部「＋」新增一笔交易。")
                    }
                }
            } else {
                groupedByDate.forEach { (dateStr, dayItems) ->
                    val dayExp = dayItems.filter { it.type == "expense" || it.type == "fee" }.sumOf { it.amountCents }
                    val dayInc = dayItems.filter { it.type == "income" || it.type == "refund" }.sumOf { it.amountCents }
                    item(key = "hdr_$dateStr") {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 4.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = dateStr,
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Text(
                                    text = buildString {
                                        if (dayExp > 0L) append("支 ${formatMoney(dayExp)}")
                                        if (dayExp > 0L && dayInc > 0L) append("  ·  ")
                                        if (dayInc > 0L) append("收 ${formatMoney(dayInc)}")
                                    },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }

                            InsetGroupCard {
                                dayItems.forEachIndexed { idx, t ->
                                    val isIncome = t.type == "income" || t.type == "refund"
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable { selectedTxn = t }
                                            .padding(horizontal = 16.dp, vertical = 13.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                            BrandSquircle(label = t.displayAccount, sizeDp = 38)
                                            Spacer(Modifier.width(12.dp))
                                            Column(modifier = Modifier.weight(1f)) {
                                                Row(
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    verticalAlignment = Alignment.CenterVertically
                                                ) {
                                                    Text(
                                                        text = t.merchant?.takeIf { it.isNotBlank() }
                                                            ?: t.displayCategory ?: t.typeLabel.ifBlank { t.type },
                                                        fontWeight = FontWeight.SemiBold,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                    if (t.source == "android_auto") {
                                                        StatusPill(
                                                            text = "自动",
                                                            containerColor = MaterialTheme.colorScheme.primaryContainer,
                                                            contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                                                        )
                                                    }
                                                }
                                                Spacer(Modifier.height(2.dp))
                                                val accLabel = if (t.displayToAccount != null) {
                                                    "${t.displayAccount} → ${t.displayToAccount}"
                                                } else {
                                                    t.displayAccount
                                                }
                                                Text(
                                                    text = "${t.displayCategory ?: t.typeLabel} · $accLabel" + (t.txnTime?.take(5)?.let { " · $it" } ?: ""),
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                        }
                                        Spacer(Modifier.width(10.dp))
                                        Column(horizontalAlignment = Alignment.End) {
                                            Text(
                                                text = (if (isIncome) "+" else "-") + formatMoney(t.amountCents, t.currency),
                                                style = MaterialTheme.typography.bodyLarge,
                                                fontWeight = FontWeight.Bold,
                                                color = if (isIncome) incomeColor() else MaterialTheme.colorScheme.onSurface
                                            )
                                            if (t.refundedCents > 0L) {
                                                Text(
                                                    text = "已退 ${formatMoney(t.refundedCents, t.currency)}",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = incomeColor()
                                                )
                                            }
                                        }
                                    }
                                    if (idx < dayItems.lastIndex) {
                                        HorizontalDivider(
                                            modifier = Modifier.padding(start = 66.dp),
                                            thickness = 0.6.dp,
                                            color = MaterialTheme.colorScheme.outline
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(20.dp)) }
        }
    }

    val detail = selectedTxn
    if (detail != null) {
        var refundInput by remember(detail.id) {
            mutableStateOf(String.format(Locale.US, "%.2f", (detail.amountCents - detail.refundedCents).coerceAtLeast(0L) / 100.0))
        }
        AlertDialog(
            onDismissRequest = { selectedTxn = null },
            shape = RoundedCornerShape(24.dp),
            title = { Text(detail.merchant?.takeIf { it.isNotBlank() } ?: detail.displayCategory ?: "交易详情", fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = formatMoney(detail.amountCents, detail.currency),
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.Bold
                    )
                    Text("类型：${detail.typeLabel.ifBlank { detail.type }} · ${detail.txnDate} ${detail.txnTime.orEmpty()}", style = MaterialTheme.typography.bodySmall)
                    Text("账户：${detail.displayAccount}" + (detail.displayToAccount?.let { " → $it" } ?: ""), style = MaterialTheme.typography.bodySmall)
                    if (!detail.note.isNullOrBlank()) Text("备注：${detail.note}", style = MaterialTheme.typography.bodySmall)
                    if (detail.type == "expense" && detail.amountCents > detail.refundedCents) {
                        HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))
                        OutlinedTextField(
                            value = refundInput,
                            onValueChange = { refundInput = it },
                            label = { Text("部分/全额退款金额（元）") },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp)
                        )
                        OutlinedButton(
                            shape = RoundedCornerShape(12.dp),
                            onClick = {
                                val cents = parseYuanToCents(refundInput)
                                if (cents > 0L) {
                                    scope.launch {
                                        runCatching {
                                            container.client.api.refundTransaction(detail.id, RefundRequest(amountCents = cents, note = "安卓端退款"))
                                        }.onSuccess {
                                            message = "已发起退款 ${formatMoney(cents, detail.currency)}"
                                            messageIsError = false
                                            selectedTxn = null
                                            load()
                                        }.onFailure { e ->
                                            message = "退款失败：${container.client.extractErrorMessage(e)}"
                                            messageIsError = true
                                        }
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
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                    onClick = {
                        scope.launch {
                            runCatching { container.client.api.deleteTransaction(detail.id) }
                                .onSuccess {
                                    message = "交易已移入回收站"
                                    messageIsError = false
                                    selectedTxn = null
                                    load()
                                }
                                .onFailure { e ->
                                    message = "删除失败：${container.client.extractErrorMessage(e)}"
                                    messageIsError = true
                                }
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
                    val eligible = accounts.filter { it.supportsTxnType("expense") }
                    if (selectedAccountId == null || eligible.none { it.id == selectedAccountId }) {
                        val defaultId = container.prefs.currentConfig().defaultAccountId
                        selectedAccountId = eligible.firstOrNull { it.id == defaultId }?.id
                            ?: eligible.firstOrNull { !it.isLiabilityType }?.id
                            ?: eligible.firstOrNull()?.id
                    }
                    if (selectedToAccountId == null) {
                        selectedToAccountId = eligible.firstOrNull { it.id != selectedAccountId }?.id
                    }
                }
                .onFailure { e -> errorMsg = "账户加载失败：${container.client.extractErrorMessage(e)}" }

            runCatching { container.client.api.categories() }
                .onSuccess { categories = it.categories }
        }
    }

    LaunchedEffect(Unit) { loadMeta() }

    val isTransferLike = uiType == "transfer" || uiType == "repay_card"
    // 按后端 account-policy 严格过滤每个类型允许的账户（排除代垫待收款 receivable / 贷款 / 应付等受管账户）
    val primaryAccounts = remember(accounts, uiType) {
        when (uiType) {
            "repay_card" -> accounts.filter { !it.isArchived && it.isFundingType }
            "transfer" -> accounts.filter { it.supportsTxnType("transfer") }
            else -> accounts.filter { it.supportsTxnType(uiType) }
        }
    }
    val targetAccounts = remember(accounts, uiType, selectedAccountId) {
        when (uiType) {
            "repay_card" -> accounts.filter { !it.isArchived && it.isCreditType && it.id != selectedAccountId }
            "transfer" -> accounts.filter { it.supportsTxnType("transfer") && it.id != selectedAccountId }
            else -> emptyList()
        }
    }
    LaunchedEffect(primaryAccounts, targetAccounts, uiType) {
        if (selectedAccountId == null || primaryAccounts.none { it.id == selectedAccountId }) {
            selectedAccountId = primaryAccounts.firstOrNull()?.id
        }
        if (isTransferLike && (selectedToAccountId == null || targetAccounts.none { it.id == selectedToAccountId })) {
            selectedToAccountId = targetAccounts.firstOrNull()?.id
        }
    }
    val filteredCats = categories.filter {
        (uiType == "expense" && it.kind == "expense") || (uiType == "income" && it.kind == "income")
    }
    val amountAccent = when (uiType) {
        "income" -> incomeColor()
        "expense" -> expenseColor()
        else -> MaterialTheme.colorScheme.primary
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surface,
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Text("记一笔", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)

            SegmentedControl(
                options = listOf(
                    "expense" to "支出",
                    "income" to "收入",
                    "transfer" to "转账",
                    "repay_card" to "还卡/白条"
                ),
                selected = uiType,
                onSelect = { k ->
                    uiType = k
                    errorMsg = null
                    if (k == "repay_card") {
                        val asset = accounts.firstOrNull { !it.isLiabilityType }
                        val credit = accounts.firstOrNull { it.isLiabilityType }
                        if (asset != null) selectedAccountId = asset.id
                        if (credit != null) selectedToAccountId = credit.id
                    }
                }
            )

            // 居中大字号金额输入主卡
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                color = amountAccent.copy(alpha = 0.08f)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 18.dp, vertical = 16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "¥",
                        fontSize = 26.sp,
                        fontWeight = FontWeight.Bold,
                        color = amountAccent
                    )
                    Spacer(Modifier.width(8.dp))
                    BasicTextField(
                        value = amountStr,
                        onValueChange = { amountStr = it; errorMsg = null },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        textStyle = TextStyle(
                            fontSize = 32.sp,
                            fontWeight = FontWeight.Bold,
                            color = amountAccent,
                            fontFeatureSettings = "tnum"
                        ),
                        cursorBrush = SolidColor(amountAccent),
                        decorationBox = { inner ->
                            if (amountStr.isEmpty()) {
                                Text(
                                    text = "0.00",
                                    fontSize = 32.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = amountAccent.copy(alpha = 0.35f)
                                )
                            }
                            inner()
                        },
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }

            AccountSelectorField(
                label = when (uiType) {
                    "transfer" -> "转出账户（自有资产）"
                    "repay_card" -> "付款账户（储蓄卡/余额）"
                    "income" -> "收款账户"
                    else -> "付款账户"
                },
                accounts = primaryAccounts,
                selectedAccountId = selectedAccountId,
                onSelect = { selectedAccountId = it.id; errorMsg = null },
                onRetryLoad = { loadMeta() }
            )

            if (isTransferLike) {
                AccountSelectorField(
                    label = if (uiType == "repay_card") "待还账户（信用卡 / 花呗 / 白条）" else "转入账户（自有资产）",
                    accounts = targetAccounts,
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

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedTextField(
                    value = merchant,
                    onValueChange = { merchant = it },
                    label = { Text("商家 / 摘要") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1f)
                )
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    label = { Text("备注") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1f)
                )
            }

            if (!errorMsg.isNullOrBlank()) {
                StatusBanner(text = errorMsg!!, isError = true)
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                OutlinedButton(
                    onClick = onDismiss,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1f).height(48.dp)
                ) {
                    Text("取消")
                }
                Button(
                    enabled = !saving,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1.5f).height(48.dp),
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
                            if (uiType == "repay_card") {
                                try {
                                    val resp = container.client.api.createFinanceRepayment(
                                        FinanceRepayRequest(
                                            targetKind = "card",
                                            targetId = selectedToAccountId!!,
                                            accountId = selectedAccountId!!,
                                            amountCents = cents,
                                            date = today,
                                            time = nowTime,
                                            operationKey = "and_rep_${ledgerId}_${System.currentTimeMillis()}"
                                        )
                                    )
                                    if (resp.ok) {
                                        onSaved("已登记信用还款 ${formatMoney(cents)}")
                                    } else {
                                        errorMsg = resp.error ?: "还款失败"
                                    }
                                } catch (e: Exception) {
                                    errorMsg = container.client.extractErrorMessage(e)
                                } finally {
                                    saving = false
                                }
                                return@launch
                            }

                            val req = CreateTxnRequest(
                                type = uiType,
                                amountCents = cents,
                                accountId = selectedAccountId,
                                toAccountId = if (uiType == "transfer") selectedToAccountId else null,
                                categoryId = if (!isTransferLike) selectedCategoryId else null,
                                txnDate = today,
                                txnTime = nowTime,
                                merchant = merchant.trim(),
                                note = note.trim(),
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
                    Text(if (saving) "保存中…" else "保存入账", fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
