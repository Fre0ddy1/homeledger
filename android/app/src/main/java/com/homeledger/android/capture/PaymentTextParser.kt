package com.homeledger.android.capture

import java.math.BigDecimal
import java.math.RoundingMode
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
    val needsAiEnrichment: Boolean = false,
    val hasExplicitFundingSource: Boolean = true,
    val isBankSource: Boolean = false
)

/**
 * 第二关：本地多渠道支付通知正则引擎。
 * 覆盖微信支付、支付宝、花呗、京东白条、云闪付及工/农/中/建/交/招/邮储/中信/光大/浦发/广发/兴业/平安/民生等银行 App 与短信。
 */
object PaymentTextParser {

    private val DATE_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd")
    private val TIME_FMT = DateTimeFormatter.ofPattern("HH:mm:ss")

    /** 真实银行机构（优先级永远高于「支付宝 / 微信支付」支付通道） */
    private val REAL_BANK_MAP = listOf(
        "掌上生活" to "招商银行信用卡",
        "招商银行" to "招商银行", "招行" to "招商银行",
        "工商银行" to "工商银行", "工行" to "工商银行",
        "建设银行" to "建设银行", "建行" to "建设银行",
        "农业银行" to "农业银行", "农行" to "农业银行",
        "中国银行" to "中国银行", "中行" to "中国银行",
        "交通银行" to "交通银行", "交行" to "交通银行",
        "邮储银行" to "邮储银行", "邮政储蓄" to "邮储银行", "邮储" to "邮储银行",
        "中信银行" to "中信银行",
        "光大银行" to "光大银行",
        "浦发银行" to "浦发银行",
        "广发银行" to "广发银行",
        "兴业银行" to "兴业银行",
        "平安银行" to "平安银行", "平安口袋" to "平安银行",
        "民生银行" to "民生银行",
        "华夏银行" to "华夏银行",
        "北京银行" to "北京银行",
        "上海银行" to "上海银行",
        "宁波银行" to "宁波银行",
        "杭州银行" to "杭州银行",
        "南京银行" to "南京银行",
        "江苏银行" to "江苏银行"
    )

    private val BANK_PREFIX_MAP = REAL_BANK_MAP + listOf(
        "花呗" to "支付宝花呗",
        "京东白条" to "京东白条", "白条" to "京东白条",
        "微信分付" to "微信分付", "分付" to "微信分付",
        "美团月付" to "美团月付", "抖音月付" to "抖音月付",
        "支付宝" to "支付宝",
        "云闪付" to "云闪付"
    )

    private val BANK_PACKAGES = setOf(
        "cmb.pb", "com.cmbchina.ccd.pluto.cmbActivity", "com.icbc",
        "com.android.bankabc", "com.chinamworld.bocmbci", "com.chinamworld.main",
        "com.bankcomm.Bankcomm", "com.yitong.mbank.psbc", "com.ecitic.bank.mobile",
        "com.cebbank.mobile.cemb", "cn.com.spdb.mobilebank.per", "com.cgbchina.xpt",
        "com.cib.cibmb", "com.pingan.paces.ccms", "cn.com.cmbc.newmbank"
    )

    private val REFUND_KEYWORDS = listOf("退款", "退回", "退货", "撤单返还")

    /** 强收入信号：如「向你付款」「给你转账」「收钱码到账」「支付宝收款」，即使含「付款/转账」也必为收入 */
    private val STRONG_INCOME_PHRASES = listOf(
        "收款", "收钱", "收钱码", "到账", "入账", "转入", "已存入",
        "向你付款", "向您付款", "给你付款", "给您付款",
        "向你支付", "向您支付", "给你支付", "给您支付",
        "向你转账", "向您转账", "给你转账", "给您转账",
        "收到转账", "收到红包", "收到一笔", "收到了", "收益到账", "发薪", "工资", "奖金", "代发", "分红"
    )

    private val TRANSFER_KEYWORDS = listOf(
        "转账", "还款", "自转", "提现", "充值", "转至本人", "信用卡还款", "还花呗", "还白条",
        "申购", "认购", "定投", "买基金", "买入基金", "基金买入", "购买基金", "购买理财", "买入理财", "银证转账"
    )
    private val INVESTMENT_KEYWORDS = listOf("基金", "理财", "申购", "认购", "定投", "赎回", "银证转账", "证券")
    private val INCOME_KEYWORDS = listOf("收入", "收到", "收益", "红包", "赎回")
    private val EXPENSE_KEYWORDS = listOf("支付", "付款", "消费", "支出", "扣款", "扣费", "转出", "代扣", "刷卡", "买单", "付给")

    private val CATEGORY_KEYWORDS: List<Pair<List<String>, String>> = listOf(
        listOf("麦当劳", "肯德基", "星巴克", "瑞幸", "霸王茶姬", "喜茶", "蜜雪", "美团外卖", "饿了么", "餐厅", "饭店", "拉面", "火锅", "烧烤", "食堂", "便利店", "全家", "罗森", "7-11") to "餐饮",
        listOf("滴滴", "高德打车", "出租车", "地铁", "公交", "高铁", "12306", "铁路", "加油", "中石化", "中石油", "充电桩", "停车", "ETC", "高速") to "交通",
        listOf("京东", "淘宝", "天猫", "拼多多", "山姆", "盒马", "沃尔玛", "永辉", "超市", "百货", "优衣库", "苹果", "Apple") to "购物",
        listOf("水费", "电费", "燃气", "物业", "房租", "宽带", "移动", "联通", "电信", "话费") to "居住",
        listOf("医院", "药房", "大药房", "诊所", "体检", "牙科", "医保") to "医疗健康",
        listOf("电影", "猫眼", "网易云", "QQ音乐", "腾讯视频", "爱奇艺", "B站", "Steam", "Netflix", "Spotify", "会员") to "娱乐"
    )

    /**
     * 金额数字组（核心修复）：
     * - 千分位分支必须含至少一个逗号（`+` 而非 `*`），避免 `70000` 被 `[0-9]{1,3}` 截断成 `700`；
     * - 末尾 `(?!\d)` 禁止在数字中间提前截断；
     * - 捕获组 2 可选匹配「万」（如 `7万元` = 70,000 元）。
     */
    private const val NUM_GROUP = "((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]{1,2})?)(?!\\d)\\s*(万)?"

    private val AMOUNT_PATTERNS = listOf(
        // 1. 最高优先级：明确币种前缀（人民币 / RMB / CNY / ¥ / ￥）
        Regex("(?:人民币|RMB|CNY|¥|￥)\\s*$NUM_GROUP\\s*元?", RegexOption.IGNORE_CASE),
        // 2. 次高优先级：明确「元 / 万元」后缀（防止基金代码如 000700 在无币种前缀时抢先命中动账动词）
        Regex("$NUM_GROUP\\s*元"),
        // 3. 兜底：无币种符号且无「元」字时，按动账动词紧邻数字提取
        Regex("(?:支付|付款|消费|支出|扣款|扣费|收款|收钱|到账|入账|转出|转入|退款|金额|交易|还款|提现|转账|收到|申购|认购|买入|赎回|定投|购买|成交)[^\\d¥￥]{0,12}$NUM_GROUP", RegexOption.IGNORE_CASE)
    )

    private val MERCHANT_PATTERNS = listOf(
        Regex("(?:向|给|在|于)([^，,。；;\\s(（]{2,24}?)(?:付款|支付|消费|转账|交易|买单)"),
        Regex("(?:收款方|商户|商家|对方|交易对方)[:：\\s]*([^，,。；;\\n]{2,28})"),
        Regex("【([^】]{2,20})】"),
        Regex("在\\s*([^，,。；;\\s]{2,20})\\s*(?:支出|扣款|刷卡)")
    )

    /** 兼容「尾号8812」「账户8812」「卡号*8812」「**8812」「(8812)」「（8812）」 */
    private val CARD_TAIL_PATTERN = Regex("(?:尾号|账户|卡号\\*?|\\*{2,4}|[(（])(\\d{4})(?:[)）]|\\b|[^\\d])")

    private val BRAND_NOISE_FOR_TYPE = listOf(
        "微信支付", "支付宝", "支付助手", "财付通", "云闪付", "微信收款助手", "收款助手", "快捷支付"
    )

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
        val (accountHint, explicitFunding, isBank) = detectAccountInfo(packageName, combined, sourceLabel, txnType)
        val merchant = extractMerchant(combined, sourceLabel)
        val categoryHint = if (txnType == "expense") inferCategory(merchant + " " + combined) else null

        val zdt = Instant.ofEpochMilli(timestampMs).atZone(zoneId)
        val txnDate = DATE_FMT.format(zdt)
        val txnTime = TIME_FMT.format(zdt)

        var confidence = 0.60f
        if (sourceLabel != "银行/短信通知") confidence += 0.15f
        if (merchant.isNotBlank() && merchant != sourceLabel) confidence += 0.12f
        if (explicitFunding) confidence += 0.08f
        if (categoryHint != null) confidence += 0.05f
        // 若支付宝/微信消费通知未说明实际扣款卡（可能是通过招行/工行等银行卡支付），降权进入待确认，等待银行通知校准
        if (!explicitFunding && txnType == "expense") confidence = minOf(confidence, 0.78f)
        if (txnType == "transfer" || txnType == "refund" || INVESTMENT_KEYWORDS.any { combined.contains(it) }) {
            confidence = minOf(confidence, 0.72f)
        }
        confidence = confidence.coerceIn(0.1f, 0.99f)

        val needsAi = (txnType == "expense" && categoryHint == null) || merchant == sourceLabel || merchant.isBlank()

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
            needsAiEnrichment = needsAi,
            hasExplicitFundingSource = explicitFunding,
            isBankSource = isBank
        )
    }

    internal fun extractAmountCents(text: String): Long? {
        // 1. 剔除应用/品牌名（防止「支付宝 你有28积分」把「支付宝」的「支付」当动账动词）
        var stripped = text
        for (brand in BRAND_NOISE_FOR_TYPE) {
            stripped = stripped.replace(brand, " ")
        }
        // 2. 剔除「余额xxx元」、日期时间、卡尾号及基金/产品代码，避免误提取非金额数字
        stripped = stripped
            .replace(Regex("(?:当前|可用|活期|账户)?余额(?!宝)[^，,。；;\\s]{0,16}"), " ")
            .replace(Regex("(?:20\\d{2}[-/年])?\\d{1,2}[-/月]\\d{1,2}[日号]?(?:\\s*\\d{1,2}:\\d{2}(?::\\d{2})?)?"), " ")
            .replace(Regex("\\d{1,2}:\\d{2}(?::\\d{2})?"), " ")
            .replace(Regex("(?:尾号|账户|卡号\\*?|\\*{2,4})\\d{4}"), " ")
            .replace(Regex("[(（]\\d{4}[)）]"), " ")
            .replace(Regex("(?:代码|编号|单号)[:：\\s#]*[A-Za-z0-9]{4,20}"), " ")
            .replace(Regex("(?<![\\d.])0\\d{4,7}[A-Za-z]?(?![\\d.])"), " ")

        for (pattern in AMOUNT_PATTERNS) {
            val m = pattern.find(stripped) ?: continue
            val isWan = m.groupValues.getOrNull(2) == "万"
            val cents = decimalToCents(m.groupValues[1], isWan)
            if (cents != null && cents > 0L) return cents
        }
        return null
    }

    private fun decimalToCents(raw: String, isWan: Boolean = false): Long? {
        val cleaned = raw.replace(",", "").trim()
        if (!Regex("^\\d+(?:\\.\\d{1,4})?$").matches(cleaned)) return null
        return runCatching {
            val scale = if (isWan) BigDecimal(1_000_000L) else BigDecimal(100L)
            BigDecimal(cleaned).multiply(scale).setScale(0, RoundingMode.HALF_UP).longValueExact()
        }.getOrNull()
    }

    private fun detectType(text: String): String {
        var cleaned = text
        for (brand in BRAND_NOISE_FOR_TYPE) {
            cleaned = cleaned.replace(brand, " ")
        }
        // 剔除「收款方：xxx」标签本身，避免把支出通知中的「收款方：瑞幸咖啡」误识别为收款
        val cleanedForIncome = cleaned
            .replace(Regex("收款方[:：]?"), " ")
            .replace(Regex("收款人[:：]?"), " ")
            .replace("群收款", " ")

        if (REFUND_KEYWORDS.any { cleaned.contains(it) }) return "refund"

        // 强收入信号优先判定（解决「支付宝收款」「某某向你付款」「收到转账」「收钱码到账」被误判为支出/转账）
        val isStrongIncome = STRONG_INCOME_PHRASES.any { cleanedForIncome.contains(it) }
        val hasExplicitSelfOutflow = listOf("你已向", "你向", "向商家", "消费", "支出", "扣款", "扣费", "刷卡", "买单")
            .any { cleanedForIncome.contains(it) }
        if (isStrongIncome && !hasExplicitSelfOutflow) return "income"

        if (TRANSFER_KEYWORDS.any { cleaned.contains(it) }) return "transfer"
        // 基金/理财买入/扣款（非分红/收益/赎回）归入转账待确认，避免把大额投资误记成日常消费支出
        if ((cleaned.contains("基金") || cleaned.contains("理财")) &&
            !cleaned.contains("分红") && !cleaned.contains("收益") && !cleaned.contains("赎回")
        ) {
            return "transfer"
        }

        val hasIncome = INCOME_KEYWORDS.any { cleanedForIncome.contains(it) }
        val hasExpense = EXPENSE_KEYWORDS.any { cleanedForIncome.contains(it) }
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
        else -> REAL_BANK_MAP.firstOrNull { text.contains(it.first) }?.second
            ?: BANK_PREFIX_MAP.firstOrNull { text.contains(it.first) }?.second
            ?: "银行/短信通知"
    }

    private data class AccountInfo(
        val hint: String,
        val explicitFunding: Boolean,
        val isBankSource: Boolean
    )

    private fun detectAccountInfo(pkg: String, text: String, sourceLabel: String, txnType: String): AccountInfo {
        val tail = CARD_TAIL_PATTERN.find(text)?.groupValues?.get(1)
        val realBank = REAL_BANK_MAP.firstOrNull { text.contains(it.first) }?.second
        val isCreditCard = text.contains("信用卡") || text.contains("贷记卡") || text.contains("掌上生活")
        val isDebitCard = text.contains("储蓄卡") || text.contains("借记卡") || text.contains("一卡通")
        val isBankPkg = pkg in BANK_PACKAGES || (pkg.contains("mms") || pkg.contains("messaging")) && realBank != null

        fun formatBankHint(bankName: String): String {
            val base = when {
                isCreditCard && !bankName.contains("信用卡") -> "${bankName}信用卡"
                isDebitCard && !bankName.contains("储蓄卡") -> "${bankName}储蓄卡"
                else -> bankName
            }
            return if (tail != null) "$base($tail)" else base
        }

        // 1. 消费信贷工具（花呗/白条/分付/月付）属于明确独立账户
        when {
            text.contains("花呗") -> return AccountInfo("支付宝花呗", explicitFunding = true, isBankSource = false)
            text.contains("京东白条") || text.contains("白条") -> return AccountInfo("京东白条", explicitFunding = true, isBankSource = false)
            text.contains("分付") -> return AccountInfo("微信分付", explicitFunding = true, isBankSource = false)
            text.contains("美团月付") -> return AccountInfo("美团月付", explicitFunding = true, isBankSource = false)
            text.contains("抖音月付") -> return AccountInfo("抖音月付", explicitFunding = true, isBankSource = false)
        }

        // 2. 只要出现真实银行名（或来自银行 App），真实扣款卡永远优先于「支付宝/微信支付」通道！
        if (realBank != null) {
            return AccountInfo(formatBankHint(realBank), explicitFunding = true, isBankSource = true)
        }
        if (pkg in BANK_PACKAGES) {
            return AccountInfo(formatBankHint(sourceLabel), explicitFunding = true, isBankSource = true)
        }

        // 3. 明确指明了电子钱包自有余额/零钱/余额宝/零钱通
        when {
            text.contains("零钱通") -> return AccountInfo("微信零钱通", explicitFunding = true, isBankSource = false)
            text.contains("微信零钱") || (pkg == "com.tencent.mm" && text.contains("零钱")) ->
                return AccountInfo("微信零钱", explicitFunding = true, isBankSource = false)
            text.contains("余额宝") -> return AccountInfo("支付宝余额宝", explicitFunding = true, isBankSource = false)
            pkg == "com.eg.android.AlipayGphone" && (text.contains("账户余额") || text.contains("支付宝余额")) ->
                return AccountInfo("支付宝", explicitFunding = true, isBankSource = false)
        }

        // 4. 支付宝/微信「收款」默认入账到支付宝余额 / 微信零钱
        if (txnType == "income") {
            if (pkg == "com.eg.android.AlipayGphone") return AccountInfo("支付宝", explicitFunding = true, isBankSource = false)
            if (pkg == "com.tencent.mm") return AccountInfo("微信零钱", explicitFunding = true, isBankSource = false)
        }

        // 5. 支付宝/微信「支出」通知里既没写银行卡也没写余额/花呗/零钱 → 很可能是绑卡快捷支付，标记为未指明付款卡
        if (pkg == "com.eg.android.AlipayGphone") {
            return AccountInfo("支付宝（未指明付款卡）", explicitFunding = false, isBankSource = false)
        }
        if (pkg == "com.tencent.mm") {
            return AccountInfo("微信支付（未指明付款卡）", explicitFunding = false, isBankSource = false)
        }

        val fallback = if (tail != null) "$sourceLabel($tail)" else sourceLabel
        return AccountInfo(fallback, explicitFunding = isBankPkg || tail != null, isBankSource = isBankPkg)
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
