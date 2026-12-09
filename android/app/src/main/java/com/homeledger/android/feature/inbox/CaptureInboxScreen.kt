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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
import com.homeledger.android.core.ui.components.CategorySelectorField
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.components.parseYuanToCents
import com.homeledger.android.core.ui.theme.WarnAmber
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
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
    var filterTab by remember { mutableStateOf("PENDING") } // PENDING / ALL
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
                    Text(if (showSimulator) "收起模拟台" else "模拟解析")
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
                        Spacer(Modifier.height(10.dp))
                        Button(onClick = { RomKeepAliveHelper.openNotificationListenerSettings(context) }) {
                            Text("前往系统设置开启通知监听")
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
                item {
                    HomeCard {
                        Text(
                            text = feedback!!,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (feedbackIsError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }

            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val pendingCount = allCaptures.count { it.status == "PENDING" || it.status == "QUEUED_SYNC" }
                        FilterChip(
                            selected = filterTab == "PENDING",
                            onClick = { filterTab = "PENDING" },
                            label = { Text("待处理 ($pendingCount)") }
                        )
                        FilterChip(
                            selected = filterTab == "ALL",
                            onClick = { filterTab = "ALL" },
                            label = { Text("全部 (${allCaptures.size})") }
                        )
                    }
                    if (allCaptures.any { it.status == "QUEUED_SYNC" }) {
                        TextButton(onClick = {
                            SyncQueueWorker.enqueue(context)
                            feedbackIsError = false
                            feedback = "已触发后台同步队列重试"
                        }) { Text("重试同步") }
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

            item { Spacer(Modifier.height(72.dp)) }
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
    HomeCard {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                StatusPill(text = item.sourceLabel)
                StatusPill(
                    text = statusLabel,
                    containerColor = if (isWarn) WarnAmber.copy(alpha = 0.16f) else incomeColor().copy(alpha = 0.14f),
                    contentColor = if (isWarn) WarnAmber else incomeColor()
                )
            }
            Text(
                text = (if (isIncome) "+" else "-") + formatMoney(item.amountCents, item.currency),
                fontWeight = FontWeight.Bold,
                color = if (isIncome) incomeColor() else expenseColor()
            )
        }
        Spacer(Modifier.height(8.dp))
        Text(item.merchant, fontWeight = FontWeight.SemiBold)
        val accSummary = matchedAccountName?.let { "入账账户：$it" } ?: "账户提示：${item.accountHint}（未绑定账户）"
        Text(
            text = "${item.txnDate} ${item.txnTime.orEmpty()} · $accSummary · 分类：${item.categoryName ?: "未分类"}",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(4.dp))
        Text(
            text = item.reason,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.primary
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = "原文：${item.rawTitle} ${item.rawText}",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        if (item.status == "PENDING" || item.status == "QUEUED_SYNC") {
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onApprove, enabled = !busy, modifier = Modifier.weight(1f)) {
                    Text(if (busy) "入账中…" else "确认入账")
                }
                OutlinedButton(onClick = onEdit, enabled = !busy, modifier = Modifier.weight(1f)) {
                    Text("编辑选账户")
                }
                OutlinedButton(onClick = onDismiss, enabled = !busy) { Text("忽略") }
            }
        } else if (item.status == "AUTO_POSTED" || (item.status == "APPROVED" && item.remoteTxnId != null)) {
            Spacer(Modifier.height(10.dp))
            OutlinedButton(onClick = onUndo, enabled = !busy) {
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
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(
                selected = samplePkg == "com.tencent.mm",
                onClick = {
                    samplePkg = "com.tencent.mm"
                    sampleTitle = "微信支付"
                    sampleText = "已支付人民币35.50元，收款方：瑞幸咖啡，使用微信零钱"
                },
                label = { Text("微信支付") }
            )
            FilterChip(
                selected = samplePkg == "com.eg.android.AlipayGphone",
                onClick = {
                    samplePkg = "com.eg.android.AlipayGphone"
                    sampleTitle = "支付宝"
                    sampleText = "你使用花呗向麦当劳付款 42.80 元"
                },
                label = { Text("支付宝花呗") }
            )
            FilterChip(
                selected = samplePkg == "com.android.mms",
                onClick = {
                    samplePkg = "com.android.mms"
                    sampleTitle = "95555"
                    sampleText = "【招商银行】您尾号8812的信用卡消费人民币35.50元，可用余额9964.50元"
                },
                label = { Text("招行短信") }
            )
        }
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = sampleTitle,
            onValueChange = { sampleTitle = it },
            label = { Text("通知标题") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = sampleText,
            onValueChange = { sampleText = it },
            label = { Text("通知正文") },
            minLines = 2,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(10.dp))
        Button(
            onClick = { onTest(samplePkg, sampleTitle, sampleText) },
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("运行四关管线（过滤→解析→60秒去重→分流）")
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
        mutableStateOf(
            item.accountId
                ?: CapturePipeline.matchAccountByHint(item.accountHint, accounts)
                ?: accounts.firstOrNull()?.id
        )
    }
    var selectedToAccId by remember(item.id) {
        mutableStateOf(accounts.firstOrNull { it.id != selectedAccId }?.id)
    }
    var selectedCatId by remember(item.id) {
        mutableStateOf(
            item.categoryId
                ?: item.categoryName?.let { hint ->
                    categories.firstOrNull { it.name.contains(hint, ignoreCase = true) || it.displayName.contains(hint, ignoreCase = true) }?.id
                }
        )
    }
    LaunchedEffect(accounts) {
        if (selectedAccId == null && accounts.isNotEmpty()) {
            selectedAccId = CapturePipeline.matchAccountByHint(item.accountHint, accounts) ?: accounts.firstOrNull()?.id
        }
        if (selectedToAccId == null && accounts.size >= 2) {
            selectedToAccId = accounts.firstOrNull { it.id != selectedAccId }?.id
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
            Text("校对并实时入账", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(
                text = "识别提示：${item.sourceLabel} · ${item.accountHint}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("expense" to "支出", "income" to "收入", "transfer" to "转账/还款", "refund" to "退款").forEach { (k, lbl) ->
                    FilterChip(selected = txnType == k, onClick = { txnType = k; localErr = null }, label = { Text(lbl) })
                }
            }

            OutlinedTextField(
                value = amountStr,
                onValueChange = { amountStr = it; localErr = null },
                label = { Text("金额（元）") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            AccountSelectorField(
                label = if (txnType == "transfer") "转出账户" else "入账账户（必选）",
                accounts = accounts,
                selectedAccountId = selectedAccId,
                onSelect = { selectedAccId = it.id; localErr = null },
                onRetryLoad = onRetryLoadMeta
            )

            if (txnType == "transfer") {
                AccountSelectorField(
                    label = "转入账户（必选）",
                    accounts = accounts.filter { it.id != selectedAccId },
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
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                label = { Text("备注") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            if (!localErr.isNullOrBlank()) {
                Text(localErr!!, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = onDismiss, modifier = Modifier.weight(1f)) { Text("取消") }
                Button(
                    modifier = Modifier.weight(1f),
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
                ) { Text("确认并实时入账") }
            }
        }
    }
}
