package com.homeledger.android.capture

import com.homeledger.android.core.prefs.CaptureMode

enum class RouteOutcome {
    DROP_SILENT,       // 同通道完全重复，直接忽略
    AUTO_POST,         // 高置信度常规收支，直接入队同步 + 发可撤销通知
    PENDING_INBOX,     // 转账/还款/退款/低置信度/未知账户/跨通道疑似重复 → 进待确认收件箱
    MERGED_DUPLICATE   // AUTO_POST 模式下跨通道重复直接归并日志不重复记账
}

data class RoutingDecision(
    val outcome: RouteOutcome,
    val reason: String
)

/**
 * 第四关：智能置信度分流器。
 * 默认 SMART 模式：高把握常规收支自动入账（附带一键撤销通知），
 * 疑似多通道重复、转账/还款/退款、未知账户或低置信度则进「待确认收件箱」。
 */
object CaptureConfidenceRouter {

    const val AUTO_POST_CONFIDENCE_THRESHOLD = 0.85f

    fun decide(
        mode: CaptureMode,
        parsed: ParsedPayment,
        dedup: DedupEvaluation,
        hasMappedAccount: Boolean
    ): RoutingDecision {
        if (dedup.decision == DedupDecision.EXACT_SAME_NOTIFICATION) {
            return RoutingDecision(RouteOutcome.DROP_SILENT, "同通知重复回调已忽略")
        }

        if (dedup.decision == DedupDecision.CROSS_CHANNEL_DUPLICATE) {
            return when (mode) {
                CaptureMode.AUTO_POST -> RoutingDecision(
                    RouteOutcome.MERGED_DUPLICATE,
                    "60秒内跨通道同金额重复通知，已自动合并归档"
                )
                CaptureMode.SMART, CaptureMode.ALWAYS_CONFIRM -> RoutingDecision(
                    RouteOutcome.PENDING_INBOX,
                    "疑似与60秒内其他通道同金额支付重复，请确认是否合并"
                )
            }
        }

        if (mode == CaptureMode.ALWAYS_CONFIRM) {
            return RoutingDecision(RouteOutcome.PENDING_INBOX, "当前设为「全部确认后再入账」")
        }

        if (mode == CaptureMode.AUTO_POST) {
            if (parsed.txnType == "transfer") {
                return RoutingDecision(RouteOutcome.PENDING_INBOX, "转账/理财申购需指定目标账户，请在收件箱核对")
            }
            return if (hasMappedAccount) {
                RoutingDecision(RouteOutcome.AUTO_POST, "全自动模式直接入账")
            } else {
                RoutingDecision(RouteOutcome.PENDING_INBOX, "未匹配到默认账户，请补充后入账")
            }
        }

        // SMART 智能分流模式
        if (parsed.txnType == "transfer" || parsed.txnType == "refund") {
            return RoutingDecision(RouteOutcome.PENDING_INBOX, "转账/还款/退款需人工核对账户与关联关系")
        }
        if (!hasMappedAccount) {
            return RoutingDecision(RouteOutcome.PENDING_INBOX, "未匹配到对应账户，请在收件箱指定账户")
        }
        if (parsed.confidence < AUTO_POST_CONFIDENCE_THRESHOLD) {
            return RoutingDecision(
                RouteOutcome.PENDING_INBOX,
                "置信度 ${(parsed.confidence * 100).toInt()}% 偏低，建议核对分类与商家"
            )
        }
        return RoutingDecision(RouteOutcome.AUTO_POST, "高置信度常规动账，已自动入账（可一键撤销）")
    }
}
