package com.homeledger.android

import com.homeledger.android.capture.DedupDecision
import com.homeledger.android.capture.FingerprintRecord
import com.homeledger.android.capture.MultiChannelDedupEngine
import org.junit.Assert.assertEquals
import org.junit.Test

class MultiChannelDedupEngineTest {

    @Test
    fun detectsExactSameNotificationDuplicate() {
        val now = 1_700_000_000_000L
        val raw = "微信支付 已支付35.50元"
        val hash = MultiChannelDedupEngine.sha256("com.tencent.mm|$raw")
        val existing = listOf(
            FingerprintRecord(
                amountCents = 3550L,
                direction = "expense",
                packageName = "com.tencent.mm",
                rawHash = hash,
                createdAtMs = now - 2_000L
            )
        )
        val res = MultiChannelDedupEngine.evaluate(
            recentRecords = existing,
            amountCents = 3550L,
            direction = "expense",
            packageName = "com.tencent.mm",
            rawText = raw,
            nowMs = now
        )
        assertEquals(DedupDecision.EXACT_SAME_NOTIFICATION, res.decision)
    }

    @Test
    fun detectsCrossChannelWeChatPlusCmbPlusSmsWithin60Seconds() {
        val now = 1_700_000_000_000L
        val existing = listOf(
            FingerprintRecord(
                amountCents = 3550L,
                direction = "expense",
                packageName = "com.tencent.mm",
                rawHash = "hash_wechat",
                createdAtMs = now - 5_000L
            )
        )
        val cmbApp = MultiChannelDedupEngine.evaluate(
            recentRecords = existing,
            amountCents = 3550L,
            direction = "expense",
            packageName = "cmb.pb",
            rawText = "招商银行尾号8812消费35.50元",
            nowMs = now
        )
        assertEquals(DedupDecision.CROSS_CHANNEL_DUPLICATE, cmbApp.decision)

        val sms = MultiChannelDedupEngine.evaluate(
            recentRecords = existing,
            amountCents = 3550L,
            direction = "expense",
            packageName = "com.android.mms",
            rawText = "【招商银行】消费人民币35.50元",
            nowMs = now + 15_000L
        )
        assertEquals(DedupDecision.CROSS_CHANNEL_DUPLICATE, sms.decision)
    }

    @Test
    fun treatsSameAmountAfterWindowAsNewTransaction() {
        val now = 1_700_000_000_000L
        val existing = listOf(
            FingerprintRecord(
                amountCents = 3550L,
                direction = "expense",
                packageName = "com.tencent.mm",
                rawHash = "hash_old",
                createdAtMs = now - 65_000L
            )
        )
        val res = MultiChannelDedupEngine.evaluate(
            recentRecords = existing,
            amountCents = 3550L,
            direction = "expense",
            packageName = "cmb.pb",
            rawText = "第二笔35.50元",
            nowMs = now
        )
        assertEquals(DedupDecision.NEW, res.decision)
    }
}
