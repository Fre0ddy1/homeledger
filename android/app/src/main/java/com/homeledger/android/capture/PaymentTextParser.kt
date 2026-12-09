package com.homeledger.android.capture

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

data class ParsedPayment(
    val packageName: String,
    val sourceLabel: String,
    val txnType: String,           // expense / income / transfer / refund
    val amountCents: Long,
    val currency: String = "CNY",
    val merchant: String,
    val accountHint: String,
    val categoryHint: String? = null,
    val note: String,
    val txnDate: String,
    val txnTime: String,
    val confidence: Float,         // 0.0f .. 1.0f
    val needsAiEnrichment: Boolean = false
)

/**
 * 第二关：本地多渠道支付通知正则引擎。
 * 覆盖微信支付、支付宝、花呗、京东白条、云闪付及工/农/中/建/交/招/邮储/中信/光大/浦发/广发/兴业/平安/民生等银行 App 与短信。
 */
object PaymentTextParser {

    private val DATE_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd")
    private val TIME_FMT = DateTimeFormatter.ofPattern("HH:mm:ss")

    private val BANK_PREFIX_MAP = listOf(
        "招商银行" to "招商银行", "招行" to "招商银行", "掌上生活" to "招商银行信用卡",
        "工商银行" to "工商银行", "工行" to "工商银行",
        "建设银行" to "建设银行", "建行" to "建设银行",
        "农业银行" to "农业银行", "农行" to "农业银行",
        "中国银行" to "中国银行", "中行" to "中国银行",
        "交通银行" to "交通银行", "交行" to "交通银行",
        "邮储银行" to "邮储银行", "邮政储蓄" to "邮储银行",
        "中信银行" to "中信银行",
        "光大银行" to "光大银行",
        "浦发银行" to "浦发银行",
        "广发银行" to "广发银行",
        "兴业银行" to "兴业银行",
        "平安银行" to "平安银行", "平安口袋" to "平安银行",
        "民生银行" to "民生银行",
        "支付宝" to "支付宝", "花呗" to "支付宝花呗",
        "京东白条" to "京东白条", "白条" to "京东白条",
        "微信分付" to "微信分付", "分付" to "微信分付",
        "美团月付" to "美团月付", "抖音月付" to "抖音月付",
        "云闪付" to "云闪付"
    )

    private val REFUND_KEYWORDS = listOf("退款", "退回", "退货", "撤单返还")
    private val TRANSFER_KEYWORDS = listOf("转账", "还款", "自转", "提现", "充值", "转至本人", "信用卡还款", "还花呗", "还白条")
    private val INCOME_KEYWORDS = listOf("收款", "到账", "入账", "收入", "转入", "工资", "奖金", "代发", "收款成功", "收到")
    private val EXPENSE_KEYWORDS = listOf("支付", "付款", "消费", "支出", "扣款", "扣费", "转出", "代扣", "刷卡", "买单")

    private val CATEGORY_KEYWORDS: List<Pair<List<String>, String>> = listOf(
        listOf("麦当劳", "肯德基", "星巴克", "瑞幸", "霸王茶姬", "喜茶", "蜜雪", "美团外卖", "饿了么", "餐厅", "饭店", "拉面", "火锅", "烧烤", "食堂", "便利店", "全家", "罗森", "7-11") to "餐饮",
        listOf("滴滴", "高德打车", "出租车", "地铁", "公交", "高铁", "12306", "铁路", "加油", "中石化", "中石油", "充电桩", "停车", "ETC", "高速") to "交通",
        listOf("京东", "淘宝", "天猫", "拼多多", "山姆", "盒马", "沃尔玛", "永辉", "超市", "百货", "优衣库", "苹果", "Apple") to "购物",
        listOf("水费", "电费", "燃气", "物业", "房租", "宽带", "移动", "联通", "电信", "话费") to "居住",
        listOf("医院", "药房", "大药房", "诊所", "体检", "牙科", "医保") to "医疗健康",
        listOf("电影", "猫眼", "网易云", "QQ音乐", "腾讯视频", "爱奇艺", "B站", "Steam", "Netflix", "Spotify", "会员") to "娱乐"
    )

    private val AMOUNT_PATTERNS = listOf(
        // 明确货币前缀/后缀：人民币35.50元、¥35.50、CNY 35.50、35.50元
        Regex("(?:人民币|RMB|CNY|¥|￥)\\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)\\s*元?"),
        Regex("(?:支付|付款|消费|支出|扣款|扣费|收款|到账|入账|转出|转入|退款|金额|交易|还款|提现)[^\\d¥￥]{0,10}(?:人民币|RMB|CNY|¥|￥)?\\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)\\s*元?"),
        Regex("([0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+(?:\\.[0-9]{1,2})?)\\s*元")
    )

    private val MERCHANT_PATTERNS = listOf(
        Regex("(?:向|给|在|于)([^，,。；;\\s(（]{2,24}?)(?:付款|支付|消费|转账|交易|买单)"),
        Regex("(?:收款方|商户|商家|对方|交易对方)[:：\\s]*([^，,。；;\\n]{2,28})"),
        Regex("【([^】]{2,20})】"),
        Regex("在\\s*([^，,。；;\\s]{2,20})\\s*(?:支出|扣款|刷卡)")
    )

    private val CARD_TAIL_PATTERN = Regex("(?:尾号|卡号\\*|\\*{2,4})(\\d{4})")

    fun parse(
        packageName: String,
        title: String,
        text: String,
        timestampMs: Long = System.currentTimeMillis(),
        zoneId: ZoneId = ZoneId.systemDefault()
    ): ParsedPayment? {
        val filter = NotificationNoiseFilter.evaluate(packageName, title, text)
        if (!filter.allowed) return null

        val combined = "${title.trim()} ${text.trim()}".trim()
        val amountCents = extractAmountCents(combined) ?: return null
        if (amountCents <= 0L) return null

        val txnType = detectType(combined)
        val sourceLabel = detectSourceLabel(packageName, combined)
        val accountHint = detectAccountHint(packageName, combined, sourceLabel)
        val merchant = extractMerchant(combined, sourceLabel)
        val categoryHint = if (txnType == "expense") inferCategory(merchant + " " + combined) else null

        val zdt = Instant.ofEpochMilli(timestampMs).atZone(zoneId)
        val txnDate = DATE_FMT.format(zdt)
        val txnTime = TIME_FMT.format(zdt)

        var confidence = 0.60f
        if (sourceLabel != "银行/短信通知") confidence += 0.15f
        if (merchant.isNotBlank() && merchant != sourceLabel) confidence += 0.12f
        if (accountHint.isNotBlank()) confidence += 0.08f
        if (categoryHint != null) confidence += 0.05f
        if (txnType == "transfer" || txnType == "refund") confidence = minOf(confidence, 0.72f)
        confidence = confidence.coerceIn(0.1f, 0.99f)

        val needsAi = categoryHint == null || merchant == sourceLabel || merchant.isBlank()

        return ParsedPayment(
            packageName = packageName,
            sourceLabel = sourceLabel,
            txnType = txnType,
            amountCents = amountCents,
            currency = "CNY",
            merchant = merchant.ifBlank { sourceLabel },
            accountHint = accountHint,
            categoryHint = categoryHint,
            note = combined.take(180),
            txnDate = txnDate,
            txnTime = txnTime,
            confidence = confidence,
            needsAiEnrichment = needsAi
        )
    }

    internal fun extractAmountCents(text: String): Long? {
        // 先剔除“余额xxx元”片段避免误提取账户余额为消费金额
        val stripped = text.replace(Regex("(?:当前|可用)?余额[^，,。；;\\s]{0,16}"), " ")
        for (pattern in AMOUNT_PATTERNS) {
            val m = pattern.find(stripped) ?: continue
            val cents = decimalToCents(m.groupValues[1])
            if (cents != null && cents > 0L) return cents
        }
        return null
    }

    private fun decimalToCents(raw: String): Long? {
        val cleaned = raw.replace(",", "").trim()
        val m = Regex("^(\\d+)(?:\\.(\\d{1,2}))?$").matchEntire(cleaned) ?: return null
        val intPart = m.groupValues[1].toLongOrNull() ?: return null
        val fracPart = (m.groupValues[2] + "00").take(2).toLongOrNull() ?: 0L
        return intPart * 100L + fracPart
    }

    private val BRAND_NOISE_FOR_TYPE = listOf("微信支付", "支付宝", "支付助手", "财付通", "云闪付", "微信收款助手", "收款助手")

    private fun detectType(text: String): String {
        // 先剔除「微信支付」「支付宝」等应用/品牌名，避免名称中的「支付」二字把收款误判为支出
        var cleaned = text
        for (brand in BRAND_NOISE_FOR_TYPE) {
            cleaned = cleaned.replace(brand, " ")
        }
        if (REFUND_KEYWORDS.any { cleaned.contains(it) }) return "refund"
        if (TRANSFER_KEYWORDS.any { cleaned.contains(it) }) return "transfer"
        val hasIncome = INCOME_KEYWORDS.any { cleaned.contains(it) }
        val hasExpense = EXPENSE_KEYWORDS.any { cleaned.contains(it) }
        return when {
            hasIncome && !hasExpense -> "income"
            hasExpense -> "expense"
            hasIncome -> "income"
            else -> "expense"
        }
    }

    private fun detectSourceLabel(pkg: String, text: String): String = when (pkg) {
        "com.tencent.mm" -> "微信支付"
        "com.eg.android.AlipayGphone" -> "支付宝"
        "com.unionpay" -> "云闪付"
        "cmb.pb", "com.cmbchina.ccd.pluto.cmbActivity" -> "招商银行"
        "com.icbc" -> "工商银行"
        "com.android.bankabc" -> "农业银行"
        "com.chinamworld.bocmbci" -> "中国银行"
        "com.chinamworld.main" -> "建设银行"
        "com.bankcomm.Bankcomm" -> "交通银行"
        else -> BANK_PREFIX_MAP.firstOrNull { text.contains(it.first) }?.second ?: "银行/短信通知"
    }

    private fun detectAccountHint(pkg: String, text: String, sourceLabel: String): String {
        val tail = CARD_TAIL_PATTERN.find(text)?.groupValues?.get(1)
        val matchedBank = BANK_PREFIX_MAP.firstOrNull { text.contains(it.first) }?.second
        return when {
            text.contains("花呗") -> "支付宝花呗"
            text.contains("京东白条") || text.contains("白条") -> "京东白条"
            text.contains("分付") -> "微信分付"
            text.contains("美团月付") -> "美团月付"
            text.contains("抖音月付") -> "抖音月付"
            text.contains("零钱通") -> "微信零钱通"
            text.contains("微信零钱") || (pkg == "com.tencent.mm" && text.contains("零钱")) -> "微信零钱"
            text.contains("余额宝") -> "支付宝余额宝"
            matchedBank != null && tail != null -> "$matchedBank($tail)"
            matchedBank != null -> matchedBank
            tail != null -> "$sourceLabel($tail)"
            else -> sourceLabel
        }
    }

    private fun extractMerchant(text: String, fallback: String): String {
        for (p in MERCHANT_PATTERNS) {
            val m = p.find(text) ?: continue
            val cand = m.groupValues[1].trim()
                .removePrefix("商户").removePrefix("商家").trim()
            if (cand.length in 2..28 && !BANK_PREFIX_MAP.any { it.first == cand }) {
                return cand
            }
        }
        return fallback
    }

    private fun inferCategory(text: String): String? {
        for ((words, cat) in CATEGORY_KEYWORDS) {
            if (words.any { text.contains(it, ignoreCase = true) }) return cat
        }
        return null
    }
}
