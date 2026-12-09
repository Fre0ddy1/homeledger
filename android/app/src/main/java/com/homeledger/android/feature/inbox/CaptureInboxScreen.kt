package com.homeledger.android.feature.inbox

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.homeledger.android.AppContainer
import com.homeledger.android.capture.CapturePipeline
import com.homeledger.android.capture.RomKeepAliveHelper
import com.homeledger.android.capture.SyncQueueWorker
import com.homeledger.android.core.db.PendingCaptureEntity
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.CategoryDto
import com.homeledger.android.core.ui.components.AccountSelectorField
import com.homeledger.android.core.ui.components.BrandSquircle
import com.homeledger.android.core.ui.components.CategorySelectorField
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.SegmentedControl
import com.homeledger.android.core.ui.components.StatusBanner
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.components.parseYuanToCents
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import com.homeledger.android.core.ui.theme.warnColor
import kotlinx.coroutines.launch
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptureInboxScreen(
    container: AppContainer,
    onDataMutated: () -> Unit = {}
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val allCaptures by container.db.pendingCaptureDao().observeAll().collectAsState(initial = emptyList())
    var filterTab by remember { mutableStateOf("PENDING") }
    var showSimulator by remember { mutableStateOf(false) }
    var editingItem by remember { mutableStateOf<PendingCaptureEntity?>(null) }
    var accounts by remember { mutableStateOf<List<AccountDto>>(emptyList()) }
    var categories by remember { mutableStateOf<List<CategoryDto>>(emptyList()) }
    var feedback by remember { mutableStateOf<String?>(null) }
    var feedbackIsError by remember { mutableStateOf(false) }
    var busyCaptureId by remember { mutableStateOf<Long?>(null) }
    var resumeTick by remember { mutableStateOf(0) }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) resumeTick++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val keepAlive = remember(allCaptures.size, resumeTick) { RomKeepAliveHelper.inspect(context) }

    fun loadLedgerMeta() {
        scope.launch {
            runCatching { container.client.api.accounts() }
                .onSuccess { accounts = it.accounts.filter { a -> !a.isArchived } }
                .onFailure { e ->
                    feedback = "获取账户列表失败：${container.client.extractErrorMessage(e)}"
                    feedbackIsError = true
                }
            runCatching { container.client.api.categories() }
                .onSuccess { categories = it.categories }
        }
    }

    LaunchedEffect(Unit) { loadLedgerMeta() }

    val pendingCount = allCaptures.count { it.status == "PENDING" || it.status == "QUEUED_SYNC" }
    val shownList = if (filterTab == "PENDING") {
        allCaptures.filter { it.status == "PENDING" || it.status == "QUEUED_SYNC" }
    } else {
        allCaptures
    }

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("自动记账收件箱", fontWeight = FontWeight.Bold) },
            actions = {
                TextButton(onClick = { showSimulator = !showSimulator }) {
                    Text(if (showSimulator) "收起模拟台" else "模拟解析", fontWeight = FontWeight.SemiBold)
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (!keepAlive.notificationListenerGranted) {
                item {
                    HomeCard(title = "尚未开启「通知使用权」") {
                        Text(
                            text = "开启后可在后台实时捕获微信、支付宝、云闪付及银行动账通知并自动转为记账草稿，验证码与聊天消息将在本机直接丢弃。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(Modifier.height(12.dp))
                        Button(
                            onClick = { RomKeepAliveHelper.openNotificationListenerSettings(context) },
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("前往系统设置开启通知监听", fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            if (showSimulator) {
                item {
                    NotificationSimulatorCard(
                        onTest = { pkg, title, text ->
                            scope.launch {
                                val res = container.capturePipeline.processIncoming(
                                    packageName = pkg,
                                    title = title,
                                    text = text,
                                    allowAnyPackage = true
                                )
                                feedbackIsError = res == null
                                feedback = if (res == null) {
                                    "已被隐私过滤器拦截或识别为同通知重复"
                                } else {
                                    val synced = res.remoteTxnId?.let { "（已入账 #$it）" } ?: ""
                                    "解析成功：${res.merchant} ${formatMoney(res.amountCents)} → ${res.status}$synced（${res.reason}）"
                                }
                            }
                        }
                    )
                }
            }

            if (!feedback.isNullOrBlank()) {
                item { StatusBanner(text = feedback!!, isError = feedbackIsError) }
            }

            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    SegmentedControl(
                        options = listOf("PENDING" to "待处理 ($pendingCount)", "ALL" to "全部记录 (${allCaptures.size})"),
                        selected = filterTab,
                        onSelect = { filterTab = it },
                        modifier = Modifier.weight(1f)
                    )
                    if (allCaptures.any { it.status == "QUEUED_SYNC" }) {
                        OutlinedButton(
                            shape = RoundedCornerShape(12.dp),
                            onClick = {
                                SyncQueueWorker.enqueue(context)
                                feedbackIsError = false
                                feedback = "已触发后台同步队列重试"
                            }
                        ) { Text("重试") }
                    }
                }
            }

            if (shownList.isEmpty()) {
                item {
                    HomeCard {
                        EmptyPlaceholder(
                            title = if (filterTab == "PENDING") "没有待确认的支付通知" else "暂无通知捕获记录",
                            subtitle = "点击右上角「模拟解析」可立即粘贴任意微信/支付宝/银行短信测试解析与入账。"
                        )
                    }
                }
            } else {
                items(shownList, key = { it.id }) { item ->
                    val matchedAccountName = accounts.firstOrNull { it.id == item.accountId }?.name
                    CaptureRecordCard(
                        item = item,
                        matchedAccountName = matchedAccountName,
                        busy = busyCaptureId == item.id,
                        onApprove = {
                            scope.launch {
                                busyCaptureId = item.id
                                val res = container.capturePipeline.approvePendingCapture(item.id)
                                busyCaptureId = null
                                feedback = res.message
                                feedbackIsError = !res.success && !res.queuedOffline
                                if (res.success) onDataMutated()
                                if (res.needsAccount) {
                                    if (accounts.isEmpty()) loadLedgerMeta()
                                    editingItem = item
                                }
                            }
                        },
                        onEdit = {
                            if (accounts.isEmpty()) loadLedgerMeta()
                            editingItem = item
                        },
                        onDismiss = {
                            scope.launch {
                                container.capturePipeline.dismissPendingCapture(item.id)
                                feedbackIsError = false
                                feedback = "已忽略该笔捕获记录"
                            }
                        },
                        onUndo = {
                            scope.launch {
                                busyCaptureId = item.id
                                val res = container.capturePipeline.undoAutoPostedCapture(item.id)
                                busyCaptureId = null
                                feedback = res.message
                                feedbackIsError = !res.success && !res.queuedOffline
                                if (res.success) onDataMutated()
                            }
                        }
                    )
                }
            }

            item { Spacer(Modifier.height(20.dp)) }
        }
    }

    val editing = editingItem
    if (editing != null) {
        EditCaptureSheet(
            item = editing,
            accounts = accounts,
            categories = categories,
            onRetryLoadMeta = { loadLedgerMeta() },
            onDismiss = { editingItem = null },
            onSaveAndApprove = { type, amountCents, merchant, accountId, toAccountId, categoryId, note ->
                scope.launch {
                    busyCaptureId = editing.id
                    val res = container.capturePipeline.approveEditedCapture(
                        captureId = editing.id,
                        type = type,
                        amountCents = amountCents,
                        merchant = merchant,
                        accountId = accountId,
                        toAccountId = toAccountId,
                        categoryId = categoryId,
                        note = note
                    )
                    busyCaptureId = null
                    feedback = res.message
                    feedbackIsError = !res.success && !res.queuedOffline
                    if (res.success) onDataMutated()
                    if (res.success || res.queuedOffline) {
                        editingItem = null
                    }
                }
            }
        )
    }
}

@Composable
private fun CaptureRecordCard(
    item: PendingCaptureEntity,
    matchedAccountName: String?,
    busy: Boolean,
    onApprove: () -> Unit,
    onEdit: () -> Unit,
    onDismiss: () -> Unit,
    onUndo: () -> Unit
) {
    val isIncome = item.txnType == "income" || item.txnType == "refund"
    val statusLabel = when (item.status) {
        "PENDING" -> "待确认"
        "QUEUED_SYNC" -> "待联网补传"
        "AUTO_POSTED" -> if (item.remoteTxnId != null) "已自动入账 #${item.remoteTxnId}" else "已自动入账"
        "APPROVED" -> if (item.remoteTxnId != null) "已入账 #${item.remoteTxnId}" else "已确认入账"
        "DISMISSED" -> "已忽略"
        "MERGED_DUPLICATE" -> "跨通道合并"
        "UNDONE" -> "已撤销"
        else -> item.status
    }
    val isWarn = item.status == "PENDING" || item.status == "QUEUED_SYNC"
    val warn = warnColor()

    HomeCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                BrandSquircle(label = item.accountHint.ifBlank { item.sourceLabel }, sizeDp = 40)
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(item.merchant, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(3.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        StatusPill(text = item.sourceLabel)
                        StatusPill(
                            text = statusLabel,
                            containerColor = if (isWarn) warn.copy(alpha = 0.14f) else incomeColor().copy(alpha = 0.14f),
                            contentColor = if (isWarn) warn else incomeColor()
                        )
                    }
                }
            }
            Spacer(Modifier.width(8.dp))
            Text(
                text = (if (isIncome) "+" else "-") + formatMoney(item.amountCents, item.currency),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = if (isIncome) incomeColor() else expenseColor()
            )
        }

        Spacer(Modifier.height(10.dp))
        val accSummary = matchedAccountName?.let { "入账账户：$it" } ?: "账户提示：${item.accountHint}（待指定账户）"
        Text(
            text = "${item.txnDate} ${item.txnTime.orEmpty().take(5)} · $accSummary · ${item.categoryName ?: "未分类"}",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(6.dp))
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.65f)
        ) {
            Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(item.reason, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                Text(
                    text = "${item.rawTitle} ${item.rawText}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }

        if (item.status == "PENDING" || item.status == "QUEUED_SYNC") {
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Button(
                    onClick = onApprove,
                    enabled = !busy,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.weight(1.2f)
                ) {
                    Text(if (busy) "入账中…" else "确认入账", fontWeight = FontWeight.SemiBold)
                }
                OutlinedButton(
                    onClick = onEdit,
                    enabled = !busy,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Text("编辑选账户")
                }
                OutlinedButton(
                    onClick = onDismiss,
                    enabled = !busy,
                    shape = RoundedCornerShape(12.dp)
                ) { Text("忽略") }
            }
        } else if (item.status == "AUTO_POSTED" || (item.status == "APPROVED" && item.remoteTxnId != null)) {
            Spacer(Modifier.height(12.dp))
            OutlinedButton(
                onClick = onUndo,
                enabled = !busy,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (busy) "撤销中…" else "一键撤销此笔入账")
            }
        }
    }
}

@Composable
private fun NotificationSimulatorCard(onTest: (String, String, String) -> Unit) {
    var samplePkg by remember { mutableStateOf("com.tencent.mm") }
    var sampleTitle by remember { mutableStateOf("微信支付") }
    var sampleText by remember { mutableStateOf("已支付人民币35.50元，收款方：瑞幸咖啡，使用微信零钱") }

    HomeCard(title = "支付通知模拟解析台") {
        SegmentedControl(
            options = listOf(
                "com.tencent.mm" to "微信支付",
                "com.eg.android.AlipayGphone" to "支付宝花呗",
                "com.android.mms" to "招行短信"
            ),
            selected = samplePkg,
            onSelect = { pkg ->
                samplePkg = pkg
                when (pkg) {
                    "com.tencent.mm" -> {
                        sampleTitle = "微信支付"
                        sampleText = "已支付人民币35.50元，收款方：瑞幸咖啡，使用微信零钱"
                    }
                    "com.eg.android.AlipayGphone" -> {
                        sampleTitle = "支付宝"
                        sampleText = "你使用花呗向麦当劳付款 42.80 元"
                    }
                    else -> {
                        sampleTitle = "95555"
                        sampleText = "【招商银行】您尾号8812的信用卡消费人民币35.50元，可用余额9964.50元"
                    }
                }
            }
        )
        Spacer(Modifier.height(10.dp))
        OutlinedTextField(
            value = sampleTitle,
            onValueChange = { sampleTitle = it },
            label = { Text("通知标题") },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = sampleText,
            onValueChange = { sampleText = it },
            label = { Text("通知正文") },
            minLines = 2,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))
        Button(
            onClick = { onTest(samplePkg, sampleTitle, sampleText) },
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().height(46.dp)
        ) {
            Text("运行四关管线（过滤→解析→去重→分流）", fontWeight = FontWeight.SemiBold)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EditCaptureSheet(
    item: PendingCaptureEntity,
    accounts: List<AccountDto>,
    categories: List<CategoryDto>,
    onRetryLoadMeta: () -> Unit,
    onDismiss: () -> Unit,
    onSaveAndApprove: (String, Long, String, Long?, Long?, Long?, String) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var txnType by remember { mutableStateOf(item.txnType) }
    var amountStr by remember { mutableStateOf(String.format(Locale.US, "%.2f", item.amountCents / 100.0)) }
    var merchant by remember { mutableStateOf(item.merchant) }
    var selectedAccId by remember(item.id) {
        val eligible = accounts.filter { it.supportsTxnType(txnType) }
        mutableStateOf(
            item.accountId?.takeIf { id -> eligible.any { it.id == id } }
                ?: CapturePipeline.matchAccountByHint(item.accountHint, accounts, txnType)
                ?: eligible.firstOrNull()?.id
        )
    }
    var selectedToAccId by remember(item.id) {
        val eligible = accounts.filter { it.supportsTxnType("transfer") }
        mutableStateOf(eligible.firstOrNull { it.id != selectedAccId }?.id)
    }
    var selectedCatId by remember(item.id) {
        mutableStateOf(
            item.categoryId
                ?: item.categoryName?.let { hint ->
                    categories.firstOrNull { it.name.contains(hint, ignoreCase = true) || it.displayName.contains(hint, ignoreCase = true) }?.id
                }
        )
    }
    val eligibleAccounts = remember(accounts, txnType) {
        accounts.filter { it.supportsTxnType(txnType) }
    }
    LaunchedEffect(eligibleAccounts, txnType) {
        if (selectedAccId == null || eligibleAccounts.none { it.id == selectedAccId }) {
            selectedAccId = CapturePipeline.matchAccountByHint(item.accountHint, accounts, txnType)
                ?: eligibleAccounts.firstOrNull()?.id
        }
        if (txnType == "transfer" && (selectedToAccId == null || eligibleAccounts.none { it.id == selectedToAccId && it.id != selectedAccId })) {
            selectedToAccId = eligibleAccounts.firstOrNull { it.id != selectedAccId }?.id
        }
    }
    LaunchedEffect(categories) {
        if (selectedCatId == null && !item.categoryName.isNullOrBlank()) {
            selectedCatId = categories.firstOrNull {
                it.name.contains(item.categoryName, ignoreCase = true) || it.displayName.contains(item.categoryName, ignoreCase = true)
            }?.id
        }
    }
    var note by remember { mutableStateOf(item.note) }
    var localErr by remember { mutableStateOf<String?>(null) }

    val filteredCats = categories.filter {
        (txnType == "expense" && it.kind == "expense") || (txnType == "income" && it.kind == "income")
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
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text("校对并实时入账", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(
                text = "通知来源：${item.sourceLabel} · 账户提示：${item.accountHint}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            SegmentedControl(
                options = listOf("expense" to "支出", "income" to "收入", "transfer" to "转账", "refund" to "退款"),
                selected = txnType,
                onSelect = { txnType = it; localErr = null }
            )

            OutlinedTextField(
                value = amountStr,
                onValueChange = { amountStr = it; localErr = null },
                label = { Text("金额（元）") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            )

            AccountSelectorField(
                label = if (txnType == "transfer") "转出账户（自有资产）" else "入账账户（必选）",
                accounts = eligibleAccounts,
                selectedAccountId = selectedAccId,
                onSelect = { selectedAccId = it.id; localErr = null },
                onRetryLoad = onRetryLoadMeta
            )

            if (txnType == "transfer") {
                AccountSelectorField(
                    label = "转入账户（自有资产）",
                    accounts = eligibleAccounts.filter { it.id != selectedAccId },
                    selectedAccountId = selectedToAccId,
                    onSelect = { selectedToAccId = it.id; localErr = null },
                    onRetryLoad = onRetryLoadMeta
                )
            }

            if (txnType == "expense" || txnType == "income") {
                CategorySelectorField(
                    label = "分类",
                    categories = filteredCats,
                    selectedCategoryId = selectedCatId,
                    onSelect = { selectedCatId = it.id }
                )
            }

            OutlinedTextField(
                value = merchant,
                onValueChange = { merchant = it },
                label = { Text("商家 / 摘要") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                label = { Text("备注") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            )

            if (!localErr.isNullOrBlank()) {
                StatusBanner(text = localErr!!, isError = true)
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = onDismiss,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1f).height(48.dp)
                ) { Text("取消") }
                Button(
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.weight(1.4f).height(48.dp),
                    onClick = {
                        val cents = parseYuanToCents(amountStr)
                        if (cents <= 0L) {
                            localErr = "请输入大于 0 的金额"
                            return@Button
                        }
                        if (selectedAccId == null) {
                            localErr = "请先指定一个账户"
                            return@Button
                        }
                        if (txnType == "transfer" && (selectedToAccId == null || selectedToAccId == selectedAccId)) {
                            localErr = "转账/还款需要选择不同的转入账户"
                            return@Button
                        }
                        onSaveAndApprove(
                            txnType,
                            cents,
                            merchant.ifBlank { item.merchant },
                            selectedAccId,
                            if (txnType == "transfer") selectedToAccId else null,
                            if (txnType == "expense" || txnType == "income") selectedCatId else null,
                            note
                        )
                    }
                ) { Text("确认并实时入账", fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
