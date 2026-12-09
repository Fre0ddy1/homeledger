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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.capture.RomKeepAliveHelper
import com.homeledger.android.core.db.PendingCaptureEntity
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.ui.components.EmptyPlaceholder
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
import com.homeledger.android.core.ui.components.formatMoney
import com.homeledger.android.core.ui.components.parseYuanToCents
import com.homeledger.android.core.ui.theme.WarnAmber
import com.homeledger.android.core.ui.theme.expenseColor
import com.homeledger.android.core.ui.theme.incomeColor
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptureInboxScreen(container: AppContainer) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val allCaptures by container.db.pendingCaptureDao().observeAll().collectAsState(initial = emptyList())
    var filterTab by remember { mutableStateOf("PENDING") } // PENDING / ALL
    var showSimulator by remember { mutableStateOf(false) }
    var editingItem by remember { mutableStateOf<PendingCaptureEntity?>(null) }
    var accounts by remember { mutableStateOf<List<AccountDto>>(emptyList()) }
    var feedback by remember { mutableStateOf<String?>(null) }

    val keepAlive = remember(allCaptures.size) { RomKeepAliveHelper.inspect(context) }

    LaunchedEffect(Unit) {
        accounts = runCatching { container.client.api.accounts().accounts }.getOrDefault(emptyList())
    }

    val shownList = if (filterTab == "PENDING") {
        allCaptures.filter { it.status == "PENDING" }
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
                                feedback = if (res == null) {
                                    "已被隐私过滤器拦截或识别为同通知重复"
                                } else {
                                    "解析成功：${res.merchant} ${formatMoney(res.amountCents)} → 状态 ${res.status}（${res.reason}）"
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
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                }
            }

            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    val pendingCount = allCaptures.count { it.status == "PENDING" }
                    FilterChip(
                        selected = filterTab == "PENDING",
                        onClick = { filterTab = "PENDING" },
                        label = { Text("待确认 ($pendingCount)") }
                    )
                    FilterChip(
                        selected = filterTab == "ALL",
                        onClick = { filterTab = "ALL" },
                        label = { Text("全部捕获记录 (${allCaptures.size})") }
                    )
                }
            }

            if (shownList.isEmpty()) {
                item {
                    HomeCard {
                        EmptyPlaceholder(
                            title = if (filterTab == "PENDING") "没有待确认的支付通知" else "暂无通知捕获记录",
                            subtitle = "点击右上角「模拟解析」可立即粘贴任意微信/支付宝/银行短信测试解析与去重管线。"
                        )
                    }
                }
            } else {
                items(shownList, key = { it.id }) { item ->
                    CaptureRecordCard(
                        item = item,
                        onApprove = { scope.launch { container.capturePipeline.approvePendingCapture(item.id) } },
                        onEdit = { editingItem = item },
                        onDismiss = { scope.launch { container.capturePipeline.dismissPendingCapture(item.id) } },
                        onUndo = { scope.launch { container.capturePipeline.undoAutoPostedCapture(item.id) } }
                    )
                }
            }

            item { Spacer(Modifier.height(72.dp)) }
        }
    }

    val editing = editingItem
    if (editing != null) {
        EditCaptureDialog(
            item = editing,
            accounts = accounts,
            onDismiss = { editingItem = null },
            onSaveAndApprove = { type, amountCents, merchant, accountId, note ->
                scope.launch {
                    container.capturePipeline.approveEditedCapture(
                        captureId = editing.id,
                        type = type,
                        amountCents = amountCents,
                        merchant = merchant,
                        accountId = accountId,
                        categoryId = editing.categoryId,
                        note = note
                    )
                    editingItem = null
                }
            }
        )
    }
}

@Composable
private fun CaptureRecordCard(
    item: PendingCaptureEntity,
    onApprove: () -> Unit,
    onEdit: () -> Unit,
    onDismiss: () -> Unit,
    onUndo: () -> Unit
) {
    val isIncome = item.txnType == "income" || item.txnType == "refund"
    val statusLabel = when (item.status) {
        "PENDING" -> "待确认"
        "AUTO_POSTED" -> "已自动入账"
        "APPROVED" -> "已确认入账"
        "DISMISSED" -> "已忽略"
        "MERGED_DUPLICATE" -> "跨通道合并"
        "UNDONE" -> "已撤销"
        else -> item.status
    }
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
                    containerColor = if (item.status == "PENDING") WarnAmber.copy(alpha = 0.16f) else MaterialTheme.colorScheme.surfaceVariant,
                    contentColor = if (item.status == "PENDING") WarnAmber else MaterialTheme.colorScheme.onSurfaceVariant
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
        Text(
            text = "${item.txnDate} ${item.txnTime.orEmpty()} · 账户提示：${item.accountHint} · 分类：${item.categoryName ?: "未分类"}",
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

        if (item.status == "PENDING") {
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onApprove, modifier = Modifier.weight(1f)) { Text("确认入账") }
                OutlinedButton(onClick = onEdit, modifier = Modifier.weight(1f)) { Text("编辑") }
                OutlinedButton(onClick = onDismiss) { Text("忽略") }
            }
        } else if (item.status == "AUTO_POSTED") {
            Spacer(Modifier.height(10.dp))
            OutlinedButton(onClick = onUndo) { Text("一键撤销此笔自动记账") }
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

@Composable
private fun EditCaptureDialog(
    item: PendingCaptureEntity,
    accounts: List<AccountDto>,
    onDismiss: () -> Unit,
    onSaveAndApprove: (String, Long, String, Long?, String) -> Unit
) {
    var txnType by remember { mutableStateOf(item.txnType) }
    var amountStr by remember { mutableStateOf(String.format(java.util.Locale.US, "%.2f", item.amountCents / 100.0)) }
    var merchant by remember { mutableStateOf(item.merchant) }
    var selectedAccId by remember { mutableStateOf(item.accountId ?: accounts.firstOrNull()?.id) }
    var note by remember { mutableStateOf(item.note) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("校对并入账") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("expense" to "支出", "income" to "收入", "transfer" to "转账", "refund" to "退款").forEach { (k, lbl) ->
                        FilterChip(selected = txnType == k, onClick = { txnType = k }, label = { Text(lbl) })
                    }
                }
                OutlinedTextField(value = amountStr, onValueChange = { amountStr = it }, label = { Text("金额（元）") }, singleLine = true)
                OutlinedTextField(value = merchant, onValueChange = { merchant = it }, label = { Text("商家 / 摘要") }, singleLine = true)
                if (accounts.isNotEmpty()) {
                    Text("选择账户：", style = MaterialTheme.typography.labelSmall)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        accounts.take(3).forEach { acc ->
                            FilterChip(
                                selected = selectedAccId == acc.id,
                                onClick = { selectedAccId = acc.id },
                                label = { Text(acc.name.take(8)) }
                            )
                        }
                    }
                }
                OutlinedTextField(value = note, onValueChange = { note = it }, label = { Text("备注") }, singleLine = true)
            }
        },
        confirmButton = {
            Button(onClick = {
                val cents = parseYuanToCents(amountStr).takeIf { it > 0L } ?: item.amountCents
                onSaveAndApprove(txnType, cents, merchant.ifBlank { item.merchant }, selectedAccId, note)
            }) {
                Text("确认入账")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消") }
        }
    )
}
