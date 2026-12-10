package com.homeledger.android.capture

/**
 * 第一关：本地隐私与噪声过滤器。
 * 在手机端直接拦截验证码、登录提醒、广告促销、好友聊天与非动账通知，
 * 绝不把验证码或聊天内容发往服务端或 AI 接口。
 */
object NotificationNoiseFilter {

    /** 无条件拦截的强噪声词（验证码、安全登录、积分活动、会员权益、招聘求职、物流、行情播报、普通聊天） */
    private val BLOCK_KEYWORDS = listOf(
        // 验证码与安全
        "验证码", "校验码", "动态码", "动态密码", "短信码", "安全码", "一次性密码", "OTP",
        "登录提醒", "登录确认", "异地登录", "安全提醒", "密码已修改", "实名认证",
        // 积分、会员、营销、任务、红包活动
        "蚂蚁积分", "会员积分", "积分到期", "积分即将过期", "积分兑换", "积分清零",
        "领积分", "赚积分", "兑积分", "积分商城", "积分到账", "积分变动", "积分抵扣",
        "积分通知", "积分提醒", "积分任务", "恭喜获得", "再得", "可兑", "待使用",
        "支付宝会员", "蚂蚁森林", "蚂蚁庄园", "芭芭农场", "成长值", "淘金币", "金币", "里程", "能量",
        "消费金", "体验金", "立减金", "红包雨", "天天领", "免费领",
        "点击领取", "立即领取", "去领取", "待领取", "可领取",
        "优惠券", "代金券", "消费券", "补贴券", "满减", "福利", "抽奖", "签到",
        "兑换", "兑好礼", "权益", "勋章", "打卡", "摇一摇", "支付有礼",
        "推荐好友", "邀请好友", "活动通知", "限时特惠", "立省", "折起",
        // 招聘、岗位、薪资邀请（支付宝就业 / 企业直聘推送）
        "岗位", "职位", "招聘", "急聘", "诚聘", "热招", "在招", "校招", "社招", "兼职", "全职",
        "求职", "面试", "简历", "投递", "录用", "入职", "工作机会", "诚邀", "邀你面试", "对你感兴趣",
        "薪资", "薪水", "薪酬", "月薪", "年薪", "日薪", "时薪", "底薪", "待遇", "五险一金",
        "元/月", "元/天", "元/小时", "元/年", "日结", "周结", "月结",
        "企业邀请", "邀你投递", "招人", "找工作", "找活", "高薪", "直聘", "猎头", "HR",
        "支付宝就业", "就业服务", "猎聘", "智联", "前程无忧", "BOSS直聘",
        // 非动账金融/行情提醒
        "账单已出", "还款提醒", "即将到期", "额度提升", "提额", "最高可借", "可借额度", "借钱广告",
        "周报", "月报", "行情提醒", "净值更新", "涨跌幅", "开盘", "收盘", "收益播报",
        // 物流与社交
        "物流", "快递", "已签收", "派送中", "正在输入", "语音通话", "视频通话", "拍了拍"
    )

    /** 标题含这些词一律为非动账推送 */
    private val BLOCK_TITLE_KEYWORDS = listOf(
        "积分", "会员", "招聘", "就业", "岗位", "职位", "森林", "庄园",
        "活动", "福利", "任务", "签到", "抽奖", "生活号", "行情", "资讯"
    )

    /** 检查金融动账词之前先剔除应用/品牌名，避免「支付宝」里的「支付」二字让所有支付宝推送全量穿透 */
    private val BRAND_STRIP_WORDS = listOf(
        "支付宝会员", "支付宝就业", "支付宝", "微信支付", "微信收款助手", "支付助手", "收款助手", "蚂蚁财富"
    )

    /** 真实动账行为信号（不含裸「元」「余额」，必须有实际动账语义或明确币种标识） */
    private val FINANCE_ACTION_KEYWORDS = listOf(
        "支付", "付款", "消费", "扣款", "扣费", "支出", "转出", "收款", "收钱", "到账", "入账",
        "收入", "转入", "退款", "退回", "转账", "还款", "提现", "充值", "代扣", "刷卡", "买单",
        "申购", "认购", "买入", "赎回", "定投", "成交", "交易", "动账", "汇款", "存入", "支取",
        "分红", "发薪", "工资", "已存入", "收到转账", "收到红包", "人民币", "CNY", "RMB", "¥", "￥"
    )

    /** 明确货币金额格式（避免把「28积分」「3条消息」「15k」误放行） */
    private val EXPLICIT_MONEY_PATTERN = Regex(
        "(?:人民币|RMB|CNY|¥|￥)\\s*\\d+(?:,\\d{3})*(?:\\.\\d{1,2})?|\\d+(?:,\\d{3})*(?:\\.\\d{1,2})?\\s*万?元",
        RegexOption.IGNORE_CASE
    )

    /** 真实货币支付句式（用于保护「消费128元，获赠6积分」这类真实账单不被「积分」二字误杀） */
    private val REAL_MONETARY_PAYMENT_PATTERN = Regex(
        "(?:消费|付款|已支付|扣款|扣费|支出|收款|退款|申购|买入)[^\\n]{0,20}(?:人民币|RMB|CNY|¥|￥|\\d+(?:,\\d{3})*(?:\\.\\d{1,2})?\\s*万?元)",
        RegexOption.IGNORE_CASE
    )

    data class FilterResult(
        val allowed: Boolean,
        val reason: String
    )

    fun evaluate(packageName: String, title: String, text: String): FilterResult {
        val cleanTitle = title.trim()
        val cleanText = text.trim()
        val combined = "$cleanTitle $cleanText".trim()
        if (combined.length < 4) {
            return FilterResult(false, "内容过短")
        }
        // 1. 标题命中非动账频道（积分/会员/招聘/就业/活动等）直接拦截
        val blockedTitle = BLOCK_TITLE_KEYWORDS.firstOrNull { cleanTitle.contains(it, ignoreCase = true) }
        if (blockedTitle != null) {
            return FilterResult(false, "已本地拦截非动账通知（标题命中：$blockedTitle）")
        }
        // 2. 强拦截隐私与噪声词（验证码/积分活动/招聘薪资/营销/聊天）
        val blocked = BLOCK_KEYWORDS.firstOrNull { combined.contains(it, ignoreCase = true) }
        if (blocked != null) {
            return FilterResult(false, "已本地拦截非动账通知（命中：$blocked）")
        }
        // 3. 通用「积分」兜底：只要提到「积分」且正文里没有明确真实货币消费/收款金额，一律拦截
        if (combined.contains("积分") && !REAL_MONETARY_PAYMENT_PATTERN.containsMatchIn(combined)) {
            return FilterResult(false, "已本地拦截积分类推送")
        }
        // 4. 必须包含数字金额特征（如 12.50 / 100元 / ¥35）
        val hasNumber = Regex("\\d+(?:[.,]\\d{1,2})?").containsMatchIn(combined)
        if (!hasNumber) {
            return FilterResult(false, "未包含金额数字")
        }
        // 5. 微信通知防普通好友聊天误报：仅放行微信支付/收款/服务通知类标题或显式动账格式
        if (packageName == "com.tencent.mm") {
            val isWeChatPay = cleanTitle.contains("微信支付") ||
                cleanTitle.contains("微信收款") ||
                cleanTitle.contains("服务通知") ||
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
        // 6. 剔除应用品牌名后再检查动账信号词（防止「支付宝」里的「支付」二字造成所有推送穿透）
        var stripped = combined
        for (brand in BRAND_STRIP_WORDS) {
            stripped = stripped.replace(brand, " ")
        }
        val hasSignal = FINANCE_ACTION_KEYWORDS.any { stripped.contains(it, ignoreCase = true) }
        if (!hasSignal) {
            return FilterResult(false, "未命中金融动账关键词")
        }
        // 7. 支付宝通知额外要求明确币种金额（防止营销/服务提醒里只有裸数字而穿透）
        if (packageName == "com.eg.android.AlipayGphone" && !EXPLICIT_MONEY_PATTERN.containsMatchIn(combined)) {
            return FilterResult(false, "支付宝通知未包含明确货币金额")
        }
        return FilterResult(true, "通过初筛")
    }
}
