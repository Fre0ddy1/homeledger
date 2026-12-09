package com.homeledger.android.capture

import java.security.MessageDigest

data class FingerprintRecord(
    val amountCents: Long,
    val direction: String,
    val packageName: String,
    val rawHash: String,
    val createdAtMs: Long,
    val linkedTxnId: Long? = null,
    val linkedCaptureId: Long? = null
)

enum class DedupDecision {
    NEW,                      // 全新动账
    EXACT_SAME_NOTIFICATION,  // 同包名同原文重复回调（静默丢弃）
    CROSS_CHANNEL_DUPLICATE   // 60 秒内不同通道同金额同方向（如微信+招行App+短信）
}

data class DedupEvaluation(
    val decision: DedupDecision,
    val matched: FingerprintRecord? = null,
    val rawHash: String
)

/**
 * 第三关：60 秒跨通道滑动窗口去重引擎。
 * 典型场景：微信用招商银行信用卡付款 35.50 元，5 秒内手机依次收到
 * 「微信支付」「招商银行 App」「招行短信」3 条通知——引擎精准识别为同一笔消费。
 */
object MultiChannelDedupEngine {

    const val WINDOW_MS: Long = 60_000L

    fun sha256(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(24)
    }

    fun evaluate(
        recentRecords: List<FingerprintRecord>,
        amountCents: Long,
        direction: String,
        packageName: String,
        rawText: String,
        nowMs: Long
    ): DedupEvaluation {
        val rawHash = sha256("$packageName|${rawText.trim()}")
        val active = recentRecords.filter { nowMs - it.createdAtMs in 0..WINDOW_MS }

        // 1. 同包名同原文（通知栏进度更新 / 系统重投）→ 严格丢弃
        val exact = active.firstOrNull { it.packageName == packageName && it.rawHash == rawHash }
        if (exact != null) {
            return DedupEvaluation(DedupDecision.EXACT_SAME_NOTIFICATION, exact, rawHash)
        }

        // 2. 同包名 + 同金额 + 同方向在 10 秒内 → 同一支付两次通知刷新
        val rapidSamePkg = active.firstOrNull {
            it.packageName == packageName &&
                it.amountCents == amountCents &&
                it.direction == direction &&
                (nowMs - it.createdAtMs) <= 10_000L
        }
        if (rapidSamePkg != null) {
            return DedupEvaluation(DedupDecision.EXACT_SAME_NOTIFICATION, rapidSamePkg, rawHash)
        }

        // 3. 跨通道（微信 / 支付宝 / 银行 App / 短信）在 60 秒内同金额同方向 → 疑似同一笔付款多通道提醒
        val cross = active.firstOrNull {
            it.packageName != packageName &&
                it.amountCents == amountCents &&
                it.direction == direction
        }
        if (cross != null) {
            return DedupEvaluation(DedupDecision.CROSS_CHANNEL_DUPLICATE, cross, rawHash)
        }

        return DedupEvaluation(DedupDecision.NEW, null, rawHash)
    }

    fun buildClientDedupKey(ledgerId: Long, parsed: ParsedPayment, rawHash: String): String {
        val minuteBucket = "${parsed.txnDate}_${parsed.txnTime.take(5)}"
        return "and_${ledgerId}_${parsed.txnType}_${parsed.amountCents}_${minuteBucket}_${rawHash.take(8)}"
    }
}
