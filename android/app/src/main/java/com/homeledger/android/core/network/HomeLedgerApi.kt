package com.homeledger.android.core.network

import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface HomeLedgerApi {
    @POST("api/open/auth/login")
    suspend fun login(@Body body: LoginRequest): LoginResponse

    @POST("api/open/auth/logout")
    suspend fun logout(): SimpleOkResponse

    @GET("api/open/ping")
    suspend fun ping(): PingResponse

    @GET("api/open/ledgers")
    suspend fun ledgers(): LedgersResponse

    @GET("api/open/summary")
    suspend fun summary(
        @Query("from") from: String? = null,
        @Query("to") to: String? = null
    ): SummaryResponse

    @GET("api/open/cashflow")
    suspend fun cashflow(
        @Query("from") from: String? = null,
        @Query("to") to: String? = null
    ): CashflowResponse

    @GET("api/open/transactions")
    suspend fun transactions(
        @Query("q") q: String? = null,
        @Query("kind") kind: String? = null,
        @Query("type") type: String? = null,
        @Query("month") month: String? = null,
        @Query("account_id") accountId: Long? = null,
        @Query("page") page: Int = 1,
        @Query("page_size") pageSize: Int = 40
    ): TransactionsResponse

    @POST("api/open/transactions")
    suspend fun createTransaction(
        @Body body: CreateTxnRequest,
        @Header("X-Ledger-Id") ledgerIdHeader: String? = null
    ): CreateTxnResponse

    @DELETE("api/open/transactions/{id}")
    suspend fun deleteTransaction(
        @Path("id") id: Long,
        @Header("X-Ledger-Id") ledgerIdHeader: String? = null
    ): SimpleOkResponse

    @POST("api/open/transactions/{id}/refund")
    suspend fun refundTransaction(@Path("id") id: Long, @Body body: RefundRequest): SimpleOkResponse

    @POST("api/open/ai/bill")
    suspend fun analyzeBill(@Body body: AiBillRequest): AiBillResponse

    @GET("api/open/accounts")
    suspend fun accounts(): AccountsResponse

    @POST("api/open/accounts")
    suspend fun createAccount(@Body body: CreateAccountRequest): SimpleOkResponse

    @GET("api/open/categories")
    suspend fun categories(): CategoriesResponse

    @GET("api/open/budgets")
    suspend fun budgets(): BudgetsResponse

    @GET("api/open/goals")
    suspend fun goals(): GoalsResponse

    @GET("api/open/subscriptions")
    suspend fun subscriptions(): SubscriptionsResponse

    @GET("api/open/investments")
    suspend fun investments(): InvestmentsResponse

    @POST("api/open/investments/sync")
    suspend fun syncInvestments(): SimpleOkResponse

    @GET("api/open/debts")
    suspend fun debts(): DebtsResponse

    @GET("api/open/advances")
    suspend fun advances(): AdvancesResponse

    @GET("api/open/finance")
    suspend fun finance(): FinanceOverviewResponse

    @POST("api/open/finance/repayments")
    suspend fun createFinanceRepayment(@Body body: FinanceRepayRequest): FinanceRepayResponse

    @GET("api/open/calendar")
    suspend fun calendar(
        @Query("month") month: String? = null,
        @Query("date") date: String? = null
    ): CalendarResponse

    @GET("api/open/reports/categories")
    suspend fun reportCategories(
        @Query("kind") kind: String = "expense",
        @Query("from") from: String? = null,
        @Query("to") to: String? = null
    ): ReportCategoriesResponse

    @GET("api/open/reports/trend")
    suspend fun reportTrend(@Query("months") months: Int = 6): ReportTrendResponse

    @GET("api/open/meta/icons")
    suspend fun iconsMeta(): IconsMetaResponse
}
