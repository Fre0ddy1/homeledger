package com.homeledger.android

import com.homeledger.android.capture.CaptureConfidenceRouter
import com.homeledger.android.capture.DedupDecision
import com.homeledger.android.capture.DedupEvaluation
import com.homeledger.android.capture.ParsedPayment
import com.homeledger.android.capture.RouteOutcome
import com.homeledger.android.core.prefs.CaptureMode
import org.junit.Assert.assertEquals
import org.junit.Test

class CaptureConfidenceRouterTest {

    private fun sampleParsed(
        txnType: String = "expense",
        confidence: Float = 0.92f
    ) = ParsedPayment(
        packageName = "com.tencent.mm",
        sourceLabel = "微信支付",
        txnType = txnType,
        amountCents = 3550L,
        merchant = "瑞幸咖啡",
        accountHint = "微信零钱",
        categoryHint = "餐饮",
        note = "微信支付 35.50",
        txnDate = "2025-08-15",
        txnTime = "12:05:00",
        confidence = confidence
    )

    @Test
    fun smartModeAutoPostsHighConfidenceNormalExpense() {
        val d = CaptureConfidenceRouter.decide(
            mode = CaptureMode.SMART,
            parsed = sampleParsed(txnType = "expense", confidence = 0.95f),
            dedup = DedupEvaluation(DedupDecision.NEW, null, "h1"),
            hasMappedAccount = true
        )
        assertEquals(RouteOutcome.AUTO_POST, d.outcome)
    }

    @Test
    fun smartModeSendsTransferRefundUnknownAccountAndCrossDupToPendingInbox() {
        val transfer = CaptureConfidenceRouter.decide(
            mode = CaptureMode.SMART,
            parsed = sampleParsed(txnType = "transfer", confidence = 0.90f),
            dedup = DedupEvaluation(DedupDecision.NEW, null, "h2"),
            hasMappedAccount = true
        )
        assertEquals(RouteOutcome.PENDING_INBOX, transfer.outcome)

        val refund = CaptureConfidenceRouter.decide(
            mode = CaptureMode.SMART,
            parsed = sampleParsed(txnType = "refund", confidence = 0.90f),
            dedup = DedupEvaluation(DedupDecision.NEW, null, "h3"),
            hasMappedAccount = true
        )
        assertEquals(RouteOutcome.PENDING_INBOX, refund.outcome)

        val noAccount = CaptureConfidenceRouter.decide(
            mode = CaptureMode.SMART,
            parsed = sampleParsed(txnType = "expense", confidence = 0.95f),
            dedup = DedupEvaluation(DedupDecision.NEW, null, "h4"),
            hasMappedAccount = false
        )
        assertEquals(RouteOutcome.PENDING_INBOX, noAccount.outcome)

        val crossDup = CaptureConfidenceRouter.decide(
            mode = CaptureMode.SMART,
            parsed = sampleParsed(txnType = "expense", confidence = 0.95f),
            dedup = DedupEvaluation(DedupDecision.CROSS_CHANNEL_DUPLICATE, null, "h5"),
            hasMappedAccount = true
        )
        assertEquals(RouteOutcome.PENDING_INBOX, crossDup.outcome)
    }

    @Test
    fun autoPostModeMergesCrossChannelDuplicates() {
        val merged = CaptureConfidenceRouter.decide(
            mode = CaptureMode.AUTO_POST,
            parsed = sampleParsed(txnType = "expense", confidence = 0.95f),
            dedup = DedupEvaluation(DedupDecision.CROSS_CHANNEL_DUPLICATE, null, "h6"),
            hasMappedAccount = true
        )
        assertEquals(RouteOutcome.MERGED_DUPLICATE, merged.outcome)
    }

    @Test
    fun alwaysConfirmModeNeverAutoPosts() {
        val pending = CaptureConfidenceRouter.decide(
            mode = CaptureMode.ALWAYS_CONFIRM,
            parsed = sampleParsed(txnType = "expense", confidence = 0.99f),
            dedup = DedupEvaluation(DedupDecision.NEW, null, "h7"),
            hasMappedAccount = true
        )
        assertEquals(RouteOutcome.PENDING_INBOX, pending.outcome)
    }
}
