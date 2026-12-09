package com.homeledger.android.capture

/**
 * 第一关：本地隐私与噪声过滤器。
 * 在手机端直接拦截验证码、登录提醒、广告促销、好友聊天与非动账通知，
 * 绝不把验证码或聊天内容发往服务端或 AI 接口。
 */
object NotificationNoiseFilter {

    private val BLOCK_KEYWORDS = listOf(
        "验证码", "校验码", "动态码", "动态密码", "短信码", "安全码", "一次性密码", "OTP",
        "登录提醒", "登录确认", "异地登录", "安全提醒", "密码已修改", "实名认证",
        "优惠券", "代金券", "满减", "福利", "抽奖", "签到", "积分即将过期", "推荐好友",
        "活动通知", "限时特惠", "账单已出", "还款提醒", "即将到期", "额度提升", "借钱广告",
        "物流", "快递", "已签收", "派送中", "正在输入", "语音通话", "视频通话", "拍了拍"
    )

    private val FINANCE_SIGNAL_KEYWORDS = listOf(
        "支付", "付款", "消费", "扣款", "扣费", "支出", "转出", "收款", "到账", "入账",
        "收入", "转入", "退款", "退回", "红包", "转账", "还款", "代扣", "交易",
        "人民币", "CNY", "RMB", "元", "¥", "￥", "余额"
    )

    data class FilterResult(
        val allowed: Boolean,
        val reason: String
    )

    fun evaluate(packageName: String, title: String, text: String): FilterResult {
        val combined = "${title.trim()} ${text.trim()}".trim()
        if (combined.length < 4) {
            return FilterResult(false, "内容过短")
        }
        // 1. 强拦截隐私与噪声词（验证码/营销/聊天）
        val blocked = BLOCK_KEYWORDS.firstOrNull { combined.contains(it, ignoreCase = true) }
        if (blocked != null) {
            return FilterResult(false, "已本地拦截非动账通知（命中：$blocked）")
        }
        // 2. 必须包含数字金额特征（如 12.50 / 100元 / ¥35）
        val hasNumber = Regex("\\d+(?:[.,]\\d{1,2})?").containsMatchIn(combined)
        if (!hasNumber) {
            return FilterResult(false, "未包含金额数字")
        }
        // 3. 微信通知防普通好友聊天误报：仅放行微信支付/收款/服务通知类标题或显式动账格式
        if (packageName == "com.tencent.mm") {
            val isWeChatPay = title.contains("微信支付") ||
                title.contains("微信收款") ||
                title.contains("服务通知") ||
                combined.contains("微信支付") ||
                combined.contains("已支付") ||
                combined.contains("收款到账") ||
                combined.contains("零钱") ||
                combined.contains("亲属卡") ||
                combined.contains("分付")
            if (!isWeChatPay) {
                return FilterResult(false, "拦截微信普通聊天消息")
            }
        }
        // 4. 必须命中至少一个动账信号词
        val hasSignal = FINANCE_SIGNAL_KEYWORDS.any { combined.contains(it, ignoreCase = true) }
        if (!hasSignal) {
            return FilterResult(false, "未命中金融动账关键词")
        }
        return FilterResult(true, "通过初筛")
    }
}
