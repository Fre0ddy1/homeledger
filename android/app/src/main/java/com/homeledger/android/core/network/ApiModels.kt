package com.homeledger.android.core.network

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull

/**
 * 兼容后端同时存在的 JSON Boolean（true/false）与 SQLite 原始整型（1/0），
 * 防止 /api/open/finance 等接口返回 is_archived: 0 时反序列化失败。
 */
object FlexibleBooleanSerializer : KSerializer<Boolean> {
    override val descriptor: SerialDescriptor =
        PrimitiveSerialDescriptor("FlexibleBoolean", PrimitiveKind.BOOLEAN)

    override fun serialize(encoder: Encoder, value: Boolean) {
        encoder.encodeBoolean(value)
    }

    override fun deserialize(decoder: Decoder): Boolean {
        val jsonDecoder = decoder as? JsonDecoder ?: return decoder.decodeBoolean()
        val el = jsonDecoder.decodeJsonElement() as? JsonPrimitive ?: return false
        el.booleanOrNull?.let { return it }
        el.intOrNull?.let { return it != 0 }
        return el.content.equals("true", ignoreCase = true) || el.content == "1"
    }
}

@Serializable
data class LoginRequest(
    val username: String,
    val password: String,
    @SerialName("device_name") val deviceName: String = "Android 客户端",
    @SerialName("device_info") val deviceInfo: String = ""
)

@Serializable
data class UserDto(
    val id: Long = 0,
    val username: String = "",
    @SerialName("display_name") val displayName: String = "",
    @SerialName("avatar_color") val avatarColor: String = "#0066cc",
    val theme: String = "light",
    @SerialName("is_admin") val isAdmin: Boolean = false
)

@Serializable
data class LedgerDto(
    val id: Long = 0,
    val name: String = "",
    val icon: String = "📒",
    val kind: String = "family",
    val currency: String = "CNY",
    val role: String = "owner",
    @SerialName("can_write") val canWrite: Boolean = true,
    @SerialName("can_manage") val canManage: Boolean = false
)

@Serializable
data class LoginResponse(
    val ok: Boolean = false,
    val error: String? = null,
    val token: String = "",
    @SerialName("token_scope") val tokenScope: String = "mobile",
    val user: UserDto = UserDto(),
    val ledgers: List<LedgerDto> = emptyList(),
    @SerialName("default_ledger_id") val defaultLedgerId: Long = 0
)

@Serializable
data class PingResponse(
    val ok: Boolean = false,
    val app: String = "",
    @SerialName("ledger_id") val ledgerId: Long = 0,
    val user: String = "",
    val token: String = "",
    @SerialName("token_scope") val tokenScope: String = "ledger",
    val role: String = "",
    val today: String = ""
)

@Serializable
data class LedgersResponse(
    val ok: Boolean = false,
    @SerialName("current_ledger_id") val currentLedgerId: Long = 0,
    val ledgers: List<LedgerDto> = emptyList()
)

@Serializable
data class PeriodSummaryDto(
    val income: Long = 0,
    val expense: Long = 0,
    val net: Long = 0,
    val count: Int = 0,
    val inflow: Long = 0,
    val outflow: Long = 0
)

@Serializable
data class AccountDto(
    val id: Long = 0,
    val name: String = "",
    val type: String = "debit",
    @SerialName("type_label") val typeLabel: String = "",
    val icon: String = "💳",
    @SerialName("logo_key") val logoKey: String? = null,
    @SerialName("logo_name") val logoName: String? = null,
    val currency: String = "CNY",
    @SerialName("balance_cents") val balanceCents: Long = 0,
    @SerialName("credit_limit") val creditLimit: Long? = null,
    @SerialName("used_cents") val usedCents: Long? = null,
    @SerialName("available_cents") val availableCents: Long? = null,
    @SerialName("billing_mode") val billingMode: String? = null,
    @SerialName("bill_day") val billDay: Int? = null,
    @SerialName("due_day") val dueDay: Int? = null,
    val institution: String? = null,
    @SerialName("include_in_net") val includeInNet: Int = 1,
    @Serializable(with = FlexibleBooleanSerializer::class)
    @SerialName("is_archived") val isArchived: Boolean = false,
    @SerialName("transaction_types") val transactionTypes: List<String> = emptyList()
) {
    val isLiabilityType: Boolean
        get() = type in setOf("credit", "credit_line", "loan", "payable")

    val isSystemDebtType: Boolean
        get() = type in setOf("loan", "receivable", "payable")

    val isCreditType: Boolean
        get() = type in setOf("credit", "credit_line")

    val isFundingType: Boolean
        get() = type in setOf("cash", "debit", "virtual", "prepaid")

    /**
     * 与后端 src/lib/account-policy.js 保持 100% 一致：
     * - receivable（代垫待收款）/ payable / loan 严禁出现在普通收支/转账选择器中；
     * - 信用卡 / 消费信贷（credit / credit_line）可用于支出/收入/退款，不能用于普通转账（走还款入口）。
     */
    fun supportsTxnType(txnType: String): Boolean {
        if (isArchived) return false
        if (isSystemDebtType) return false
        if (transactionTypes.isNotEmpty()) return txnType in transactionTypes
        if (isCreditType && txnType in setOf("transfer", "invest_buy", "invest_sell", "lend", "borrow")) return false
        return true
    }
}

/**
 * 对应 GET /api/open/summary 真实返回：
 * { ok, from, to, basis, income, expense, net, count, consumption: {...}, cashflow: {...} }
 */
@Serializable
data class SummaryResponse(
    val ok: Boolean = false,
    val from: String = "",
    val to: String = "",
    val basis: String = "consumption",
    val income: Long = 0,
    val expense: Long = 0,
    val net: Long = 0,
    val count: Int = 0,
    val consumption: PeriodSummaryDto = PeriodSummaryDto(),
    val cashflow: PeriodSummaryDto = PeriodSummaryDto()
)

@Serializable
data class CashflowGroupDto(
    val name: String = "",
    val total: Long = 0,
    val count: Int = 0,
    val color: String = "#0066cc"
)

/**
 * 对应 GET /api/open/cashflow 真实返回：
 * 顶层包含 income/expense/inflow/outflow/net 以及 outflow_groups/inflow_groups
 */
@Serializable
data class CashflowResponse(
    val ok: Boolean = false,
    val from: String = "",
    val to: String = "",
    val income: Long = 0,
    val expense: Long = 0,
    val inflow: Long = 0,
    val outflow: Long = 0,
    val net: Long = 0,
    @SerialName("outflow_groups") val outflowGroups: List<CashflowGroupDto> = emptyList(),
    @SerialName("inflow_groups") val inflowGroups: List<CashflowGroupDto> = emptyList()
) {
    val effectiveOutflow: Long get() = if (outflow != 0L) outflow else expense
    val effectiveInflow: Long get() = if (inflow != 0L) inflow else income
}

/**
 * 兼容 GET /api/open/transactions（account/to_account/category）
 * 与 GET /api/open/calendar（account_name/to_account_name/category_name）两种字段名。
 */
@Serializable
data class TransactionDto(
    val id: Long = 0,
    val type: String = "expense",
    @SerialName("type_label") val typeLabel: String = "",
    @SerialName("amount_cents") val amountCents: Long = 0,
    @SerialName("amount_base_cents") val amountBaseCents: Long = 0,
    val currency: String = "CNY",
    @SerialName("account_id") val accountId: Long? = null,
    val account: String? = null,
    @SerialName("account_name") val accountName: String? = null,
    @SerialName("to_account") val toAccount: String? = null,
    @SerialName("to_account_name") val toAccountName: String? = null,
    @SerialName("category_id") val categoryId: Long? = null,
    val category: String? = null,
    @SerialName("category_name") val categoryName: String? = null,
    @SerialName("category_icon") val categoryIcon: String? = null,
    @SerialName("txn_date") val txnDate: String = "",
    @SerialName("txn_time") val txnTime: String? = null,
    val merchant: String? = null,
    val note: String? = null,
    val status: String = "cleared",
    val source: String? = null,
    @SerialName("refunded_cents") val refundedCents: Long = 0
) {
    val displayAccount: String get() = (account ?: accountName).orEmpty().ifBlank { "默认账户" }
    val displayToAccount: String? get() = (toAccount ?: toAccountName)?.takeIf { it.isNotBlank() }
    val displayCategory: String? get() = (category ?: categoryName)?.takeIf { it.isNotBlank() }
}

/**
 * 对应 GET /api/open/transactions 真实返回：{ ok, total, page, pages, transactions: [...] }
 */
@Serializable
data class TransactionsResponse(
    val ok: Boolean = false,
    val total: Int = 0,
    val page: Int = 1,
    val pages: Int = 1,
    val transactions: List<TransactionDto> = emptyList(),
    val rows: List<TransactionDto> = emptyList()
) {
    val items: List<TransactionDto> get() = transactions.ifEmpty { rows }
}

@Serializable
data class CreateTxnRequest(
    val type: String = "expense",
    @SerialName("amount_cents") val amountCents: Long,
    val currency: String = "CNY",
    @SerialName("account_id") val accountId: Long? = null,
    @SerialName("to_account_id") val toAccountId: Long? = null,
    @SerialName("category_id") val categoryId: Long? = null,
    @SerialName("txn_date") val txnDate: String,
    @SerialName("txn_time") val txnTime: String? = null,
    val merchant: String = "",
    val note: String = "",
    val source: String = "android_manual",
    @SerialName("client_dedup_key") val clientDedupKey: String? = null
)

@Serializable
data class CreateTxnResponse(
    val ok: Boolean = false,
    val id: Long = 0,
    val deduplicated: Boolean = false,
    val error: String? = null,
    val transaction: TransactionDto? = null
)

@Serializable
data class RefundRequest(
    @SerialName("amount_cents") val amountCents: Long? = null,
    val note: String = ""
)

@Serializable
data class FinanceRepayRequest(
    @SerialName("target_kind") val targetKind: String = "card",
    @SerialName("target_id") val targetId: Long,
    @SerialName("account_id") val accountId: Long,
    @SerialName("amount_cents") val amountCents: Long,
    val date: String,
    val time: String? = null,
    @SerialName("operation_key") val operationKey: String
)

@Serializable
data class FinanceRepayResponse(
    val ok: Boolean = false,
    val id: Long = 0,
    val error: String? = null
)

@Serializable
data class AiBillRequest(
    val text: String,
    val confirm: Boolean = false
)

@Serializable
data class AiBillDraftDto(
    val type: String = "expense",
    @SerialName("amount_cents") val amountCents: Long = 0,
    val currency: String = "CNY",
    @SerialName("account_id") val accountId: Long? = null,
    @SerialName("account_name") val accountName: String? = null,
    @SerialName("category_id") val categoryId: Long? = null,
    @SerialName("category_name") val categoryName: String? = null,
    val merchant: String? = null,
    val note: String? = null,
    @SerialName("txn_date") val txnDate: String? = null,
    @SerialName("txn_time") val txnTime: String? = null
)

@Serializable
data class AiBillResponse(
    val ok: Boolean = false,
    val engine: String = "",
    val drafts: List<AiBillDraftDto> = emptyList(),
    val warnings: List<String> = emptyList(),
    val error: String? = null
)

/**
 * 对应 GET /api/open/accounts 真实返回：顶层包含 net/assets/liabilities/currency/accounts
 */
@Serializable
data class AccountsResponse(
    val ok: Boolean = false,
    val net: Long = 0,
    val assets: Long = 0,
    val liabilities: Long = 0,
    val currency: String = "CNY",
    val accounts: List<AccountDto> = emptyList()
)

@Serializable
data class CreateAccountRequest(
    val name: String,
    val type: String = "debit",
    val icon: String = "💳",
    @SerialName("logo_key") val logoKey: String? = null,
    @SerialName("initial_balance") val initialBalance: String = "0",
    val currency: String = "CNY",
    @SerialName("credit_limit") val creditLimit: String = "0"
)

@Serializable
data class CategoryDto(
    val id: Long = 0,
    val name: String = "",
    val kind: String = "expense",
    val icon: String = "🏷️",
    val color: String = "#0066cc",
    @SerialName("parent_id") val parentId: Long? = null,
    val path: String? = null
) {
    val displayName: String get() = path?.takeIf { it.isNotBlank() } ?: name
}

@Serializable
data class CategoriesResponse(
    val ok: Boolean = false,
    val categories: List<CategoryDto> = emptyList()
)

/**
 * 注意：后端 GET /api/open/budgets 返回的 ratio 为百分比（0..100+），不是 0..1。
 */
@Serializable
data class BudgetDto(
    val id: Long = 0,
    val name: String = "",
    val scope: String = "overall",
    val period: String = "monthly",
    @SerialName("amount_cents") val amountCents: Long = 0,
    val used: Long = 0,
    val remain: Long = 0,
    val ratio: Double = 0.0,
    @SerialName("alert_pct") val alertPct: Int = 80,
    @SerialName("is_active") val isActive: Int = 1
) {
    val progressFraction: Float get() = (ratio / 100.0).toFloat().coerceIn(0f, 1f)
}

@Serializable
data class BudgetsResponse(
    val ok: Boolean = false,
    val budgets: List<BudgetDto> = emptyList()
)

@Serializable
data class GoalDto(
    val id: Long = 0,
    val name: String = "",
    val icon: String = "🎯",
    @SerialName("target_cents") val targetCents: Long = 0,
    @SerialName("saved_cents") val savedCents: Long = 0,
    val status: String = "active",
    @SerialName("target_date") val targetDate: String? = null
)

@Serializable
data class GoalsResponse(
    val ok: Boolean = false,
    val goals: List<GoalDto> = emptyList()
)

@Serializable
data class SubscriptionDto(
    val id: Long = 0,
    val name: String = "",
    val icon: String = "🧾",
    val plan: String? = null,
    @SerialName("amount_cents") val amountCents: Long = 0,
    val currency: String = "CNY",
    val cycle: String = "monthly",
    val status: String = "active",
    @SerialName("next_charge_at") val nextChargeAt: String = ""
)

/**
 * 对应 GET /api/open/subscriptions 真实返回：{ ok, monthly_total, annual_total, subscriptions: [...] }
 */
@Serializable
data class SubscriptionsResponse(
    val ok: Boolean = false,
    val subscriptions: List<SubscriptionDto> = emptyList(),
    val items: List<SubscriptionDto> = emptyList(),
    @SerialName("monthly_total") val monthlyTotal: Long = 0,
    @SerialName("monthly_total_cents") val monthlyTotalCents: Long = 0
) {
    val list: List<SubscriptionDto> get() = subscriptions.ifEmpty { items }
    val effectiveMonthlyTotal: Long get() = if (monthlyTotal != 0L) monthlyTotal else monthlyTotalCents
}

@Serializable
data class HoldingDto(
    val id: Long = 0,
    val code: String = "",
    val name: String = "",
    val market: String = "cn_fund",
    @SerialName("market_label") val marketLabel: String? = null,
    @SerialName("account_name") val accountName: String = "",
    val shares: Double = 0.0,
    @SerialName("cost_cents") val costCents: Long = 0,
    @SerialName("market_value_cents") val marketValueCents: Long = 0,
    @SerialName("total_pnl_cents") val totalPnlCents: Long = 0,
    @SerialName("last_pnl_cents") val lastPnlCents: Long = 0,
    val currency: String = "CNY"
)

@Serializable
data class InvestmentSummaryDto(
    @SerialName("market_value_base_cents") val marketValueBaseCents: Long = 0,
    @SerialName("cost_base_cents") val costBaseCents: Long = 0,
    @SerialName("total_pnl_base_cents") val totalPnlBaseCents: Long = 0,
    @SerialName("day_pnl_base_cents") val dayPnlBaseCents: Long = 0,
    @SerialName("last_pnl_base_cents") val lastPnlBaseCents: Long = 0
) {
    val effectiveDayPnlCents: Long get() = if (dayPnlBaseCents != 0L) dayPnlBaseCents else lastPnlBaseCents
}

@Serializable
data class InvestmentsResponse(
    val ok: Boolean = false,
    val summary: InvestmentSummaryDto = InvestmentSummaryDto(),
    val holdings: List<HoldingDto> = emptyList()
)

@Serializable
data class DebtDto(
    val id: Long = 0,
    val counterparty: String = "",
    val direction: String = "receivable",
    @SerialName("principal_cents") val principalCents: Long = 0,
    @SerialName("balance_cents") val balanceCents: Long = 0,
    val status: String = "open"
)

@Serializable
data class DebtsResponse(
    val ok: Boolean = false,
    val debts: List<DebtDto> = emptyList()
)

@Serializable
data class AdvanceDto(
    val id: Long = 0,
    val person: String = "",
    @SerialName("amount_cents") val amountCents: Long = 0,
    @SerialName("personal_cents") val personalCents: Long = 0,
    @SerialName("advance_cents") val advanceCents: Long = 0,
    @SerialName("received_cents") val receivedCents: Long = 0,
    @SerialName("remaining_cents") val remainingCents: Long = 0,
    @SerialName("txn_date") val txnDate: String = "",
    val note: String? = null
)

@Serializable
data class AdvancesResponse(
    val ok: Boolean = false,
    val advances: List<AdvanceDto> = emptyList()
)

@Serializable
data class LoanDto(
    val id: Long = 0,
    val name: String = "",
    val institution: String? = null,
    @SerialName("term_n") val termN: Int = 0,
    @SerialName("remaining_principal_cents") val remainingPrincipalCents: Long = 0,
    @SerialName("balance_cents") val balanceCents: Long = 0
)

@Serializable
data class FinanceOverviewResponse(
    val ok: Boolean = false,
    val cards: List<AccountDto> = emptyList(),
    val loans: List<LoanDto> = emptyList()
)

@Serializable
data class CalendarDayDto(
    val date: String = "",
    val expense: Long = 0,
    val income: Long = 0,
    val count: Int = 0
)

@Serializable
data class CalendarResponse(
    val ok: Boolean = false,
    val month: String = "",
    val selected: String = "",
    val summary: PeriodSummaryDto = PeriodSummaryDto(),
    val days: List<CalendarDayDto> = emptyList(),
    @SerialName("selected_rows") val selectedRows: List<TransactionDto> = emptyList()
)

@Serializable
data class ReportCategoryDto(
    val name: String = "",
    val icon: String = "🏷️",
    val color: String = "#0066cc",
    val total: Long = 0,
    val cnt: Int = 0,
    val count: Int = 0
) {
    val effectiveCount: Int get() = if (cnt > 0) cnt else count
}

@Serializable
data class ReportCategoriesResponse(
    val ok: Boolean = false,
    val categories: List<ReportCategoryDto> = emptyList()
)

@Serializable
data class TrendPointDto(
    val month: String = "",
    val income: Long = 0,
    val expense: Long = 0
)

@Serializable
data class ReportTrendResponse(
    val ok: Boolean = false,
    val trend: List<TrendPointDto> = emptyList()
)

@Serializable
data class BankLogoMetaDto(
    val key: String = "",
    val name: String = "",
    val short: String = "",
    val bg: String = "#FFFFFF",
    val fg: String = "#111113",
    val mode: String = "color",
    val url: String? = null
)

@Serializable
data class IconsMetaResponse(
    val ok: Boolean = false,
    @SerialName("bank_logos") val bankLogos: List<BankLogoMetaDto> = emptyList()
)

@Serializable
data class SimpleOkResponse(
    val ok: Boolean = false,
    val error: String? = null
)
