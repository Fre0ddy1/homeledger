package com.homeledger.android

import com.homeledger.android.capture.CapturePipeline
import com.homeledger.android.core.network.AccountDto
import com.homeledger.android.core.network.AccountsResponse
import com.homeledger.android.core.network.BudgetsResponse
import com.homeledger.android.core.network.CashflowResponse
import com.homeledger.android.core.network.FinanceOverviewResponse
import com.homeledger.android.core.network.InvestmentsResponse
import com.homeledger.android.core.network.SubscriptionsResponse
import com.homeledger.android.core.network.SummaryResponse
import com.homeledger.android.core.network.TransactionsResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiModelsDeserializationTest {

    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
        isLenient = true
    }

    @Test
    fun deserializesRealOpenApiSummaryAndAccounts() {
        val summaryRaw = """
            {
              "ok": true,
              "from": "2026-12-01",
              "to": "2026-12-31",
              "basis": "consumption",
              "income": 1850000,
              "expense": 423500,
              "net": 1426500,
              "count": 28,
              "consumption": { "income": 1850000, "expense": 423500, "net": 1426500, "count": 28 },
              "cashflow": { "income": 1900000, "expense": 510000, "inflow": 1900000, "outflow": 510000, "net": 1390000, "count": 30 }
            }
        """.trimIndent()
        val s = json.decodeFromString(SummaryResponse.serializer(), summaryRaw)
        assertTrue(s.ok)
        assertEquals(423500L, s.consumption.expense)
        assertEquals(1850000L, s.consumption.income)
        assertEquals(510000L, s.cashflow.outflow)
        assertEquals(1900000L, s.cashflow.inflow)

        val accountsRaw = """
            {
              "ok": true,
              "net": 9823400,
              "assets": 10823400,
              "liabilities": 1000000,
              "currency": "CNY",
              "accounts": [
                { "id": 1, "name": "招商银行储蓄卡8812", "type": "debit", "type_label": "储蓄卡", "balance_cents": 8823400, "credit_limit": null, "is_archived": false },
                { "id": 2, "name": "支付宝花呗", "type": "credit_line", "type_label": "消费信贷", "balance_cents": -1000000, "credit_limit": 2000000, "used_cents": 1000000, "is_archived": false }
              ]
            }
        """.trimIndent()
        val a = json.decodeFromString(AccountsResponse.serializer(), accountsRaw)
        assertEquals(9823400L, a.net)
        assertEquals(10823400L, a.assets)
        assertEquals(1000000L, a.liabilities)
        assertEquals(2, a.accounts.size)
        assertEquals(null, a.accounts[0].creditLimit)
        assertTrue(a.accounts[1].isLiabilityType)
    }

    @Test
    fun deserializesTransactionsBudgetsSubscriptionsCashflowInvestments() {
        val txnRaw = """
            {
              "ok": true, "total": 1, "page": 1, "pages": 1,
              "transactions": [
                {
                  "id": 99, "type": "expense", "type_label": "支出",
                  "amount_cents": 3550, "currency": "CNY",
                  "txn_date": "2026-12-09", "txn_time": "12:05:00",
                  "merchant": "瑞幸咖啡", "category": "餐饮/咖啡", "account": "招商银行储蓄卡8812"
                }
              ]
            }
        """.trimIndent()
        val txns = json.decodeFromString(TransactionsResponse.serializer(), txnRaw)
        assertEquals(1, txns.items.size)
        assertEquals("招商银行储蓄卡8812", txns.items[0].displayAccount)
        assertEquals("餐饮/咖啡", txns.items[0].displayCategory)

        val budgetsRaw = """{ "ok": true, "budgets": [ { "id": 1, "name": "月度总预算", "amount_cents": 500000, "used": 250000, "remain": 250000, "ratio": 50.0, "alert_pct": 80 } ] }"""
        val b = json.decodeFromString(BudgetsResponse.serializer(), budgetsRaw)
        assertEquals(0.5f, b.budgets[0].progressFraction, 0.001f)

        val subsRaw = """{ "ok": true, "monthly_total": 8800, "subscriptions": [ { "id": 1, "name": "iCloud", "amount_cents": 2100, "cycle": "monthly", "next_charge_at": "2026-12-20" } ] }"""
        val subs = json.decodeFromString(SubscriptionsResponse.serializer(), subsRaw)
        assertEquals(8800L, subs.effectiveMonthlyTotal)
        assertEquals(1, subs.list.size)

        val cfRaw = """{ "ok": true, "from": "2026-12-01", "to": "2026-12-09", "income": 10000, "expense": 4000, "inflow": 10000, "outflow": 4000, "net": 6000, "outflow_groups": [ { "name": "餐饮", "total": 4000, "count": 2 } ] }"""
        val cf = json.decodeFromString(CashflowResponse.serializer(), cfRaw)
        assertEquals(4000L, cf.effectiveOutflow)
        assertEquals(10000L, cf.effectiveInflow)

        val invRaw = """{ "ok": true, "summary": { "market_value_base_cents": 500000, "cost_base_cents": 480000, "total_pnl_base_cents": 20000, "day_pnl_base_cents": 320 }, "holdings": [] }"""
        val inv = json.decodeFromString(InvestmentsResponse.serializer(), invRaw)
        assertEquals(320L, inv.summary.effectiveDayPnlCents)

        // /api/open/finance 返回的 SQLite 原始行中 is_archived 是整数 0/1，而非 JSON boolean
        val financeRaw = """
            {
              "ok": true,
              "cards": [
                { "id": 5, "name": "招行信用卡", "type": "credit", "currency": "CNY", "balance_cents": -320000, "credit_limit": 5000000, "bill_day": 5, "due_day": 23, "is_archived": 0 }
              ],
              "loans": [
                { "id": 9, "name": "房贷", "institution": "招商银行", "term_n": 360, "balance_cents": -120000000 }
              ]
            }
        """.trimIndent()
        val fin = json.decodeFromString(FinanceOverviewResponse.serializer(), financeRaw)
        assertEquals(1, fin.cards.size)
        assertEquals(false, fin.cards[0].isArchived)
        assertEquals(1, fin.loans.size)
    }

    @Test
    fun matchesAccountByHintAccurately() {
        val accounts = listOf(
            AccountDto(id = 10, name = "微信零钱", type = "virtual", transactionTypes = listOf("expense", "income", "transfer")),
            AccountDto(id = 20, name = "招行储蓄卡(8812)", type = "debit", institution = "招商银行", transactionTypes = listOf("expense", "income", "transfer")),
            AccountDto(id = 30, name = "支付宝花呗", type = "credit_line", transactionTypes = listOf("expense", "income", "refund")),
            AccountDto(id = 40, name = "代垫待收款", type = "receivable", transactionTypes = emptyList()),
            AccountDto(id = 50, name = "房贷账户", type = "loan", transactionTypes = emptyList())
        )
        assertEquals(10L, CapturePipeline.matchAccountByHint("微信零钱", accounts))
        assertEquals(20L, CapturePipeline.matchAccountByHint("招商银行(8812)", accounts))
        assertEquals(30L, CapturePipeline.matchAccountByHint("花呗", accounts))
        // 代垫待收款 / 贷款绝不允许参与普通收支/转账
        assertEquals(null, CapturePipeline.matchAccountByHint("代垫待收款", accounts, "expense"))
        assertTrue(!accounts[3].supportsTxnType("expense"))
        assertTrue(!accounts[3].supportsTxnType("transfer"))
        assertTrue(!accounts[4].supportsTxnType("expense"))
        // 消费信贷可用于支出，不可用于普通转账（需走还款入口）
        assertTrue(accounts[2].supportsTxnType("expense"))
        assertTrue(!accounts[2].supportsTxnType("transfer"))
    }
}
