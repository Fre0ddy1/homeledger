package com.homeledger.android

import com.homeledger.android.capture.PaymentTextParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class PaymentTextParserTest {

    private val shanghai = ZoneId.of("Asia/Shanghai")
    private val fixedTs = 1755230700000L // 2025-08-15 12:05:00 CST

    @Test
    fun parsesWeChatPayCoffeeExpense() {
        val p = PaymentTextParser.parse(
            packageName = "com.tencent.mm",
            title = "微信支付",
            text = "已支付人民币35.50元，收款方：瑞幸咖啡，使用微信零钱",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(p)
        assertEquals("expense", p!!.txnType)
        assertEquals(3550L, p.amountCents)
        assertEquals("微信支付", p.sourceLabel)
        assertEquals("微信零钱", p.accountHint)
        assertEquals("瑞幸咖啡", p.merchant)
        assertEquals("餐饮", p.categoryHint)
        assertTrue(p.confidence >= 0.85f)
    }

    @Test
    fun parsesAlipayHuabeiAndJdBaitiao() {
        val huabei = PaymentTextParser.parse(
            packageName = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "你使用花呗向麦当劳付款42.80元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(huabei)
        assertEquals("expense", huabei!!.txnType)
        assertEquals(4280L, huabei.amountCents)
        assertEquals("支付宝花呗", huabei.accountHint)
        assertEquals("餐饮", huabei.categoryHint)

        val baitiao = PaymentTextParser.parse(
            packageName = "com.android.mms",
            title = "京东金融",
            text = "【京东白条】您刚刚在京东超市消费 199.90 元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(baitiao)
        assertEquals("expense", baitiao!!.txnType)
        assertEquals(19990L, baitiao.amountCents)
        assertEquals("京东白条", baitiao.accountHint)
        assertEquals("购物", baitiao.categoryHint)
    }

    @Test
    fun parsesBankSmsAndIgnoresAccountBalance() {
        val sms = PaymentTextParser.parse(
            packageName = "com.android.mms",
            title = "95555",
            text = "【招商银行】您尾号8812的储蓄卡可用余额8,888.88元，刚刚消费人民币128.50元，商户：滴滴出行",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(sms)
        assertEquals(12850L, sms!!.amountCents)
        assertEquals("招商银行储蓄卡(8812)", sms.accountHint)
        assertEquals("滴滴出行", sms.merchant)
        assertEquals("交通", sms.categoryHint)
    }

    @Test
    fun parsesIncomeRefundAndTransferCorrectly() {
        val income = PaymentTextParser.parse(
            packageName = "cmb.pb",
            title = "招商银行动账通知",
            text = "您尾号6618的储蓄卡入账工资人民币18,500.00元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(income)
        assertEquals("income", income!!.txnType)
        assertEquals(1850000L, income.amountCents)

        val refund = PaymentTextParser.parse(
            packageName = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "商家淘宝已向你退款 68.00 元，退回至余额宝",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(refund)
        assertEquals("refund", refund!!.txnType)
        assertEquals(6800L, refund.amountCents)
        assertEquals("支付宝余额宝", refund.accountHint)
        assertTrue(refund.confidence <= 0.75f)

        val transfer = PaymentTextParser.parse(
            packageName = "com.icbc",
            title = "工商银行",
            text = "您尾号1024的账户向招商银行信用卡还款人民币3,200.00元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(transfer)
        assertEquals("transfer", transfer!!.txnType)
        assertEquals(320000L, transfer.amountCents)
        assertTrue(transfer.confidence <= 0.75f)
    }

    @Test
    fun parsesWeChatPayAndAlipayIncomeWithoutBrandMisclassification() {
        val wxIncome = PaymentTextParser.parse(
            packageName = "com.tencent.mm",
            title = "微信支付",
            text = "微信支付收款到账 88.50 元，已存入零钱",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(wxIncome)
        assertEquals("income", wxIncome!!.txnType)
        assertEquals(8850L, wxIncome.amountCents)

        val aliIncome = PaymentTextParser.parse(
            packageName = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "支付宝收款 200.00 元已到账余额宝",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(aliIncome)
        assertEquals("income", aliIncome!!.txnType)
        assertEquals(20000L, aliIncome.amountCents)

        // 真实支付宝收款变体：「某某向你付款」「向你转账」「收钱码到账」
        val aliPaidToYou = PaymentTextParser.parse(
            packageName = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "张三向你付款 66.00 元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(aliPaidToYou)
        assertEquals("income", aliPaidToYou!!.txnType)
        assertEquals(6600L, aliPaidToYou.amountCents)

        val aliTransferToYou = PaymentTextParser.parse(
            packageName = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "李四向你转账 150.00 元，已存入余额",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(aliTransferToYou)
        assertEquals("income", aliTransferToYou!!.txnType)
        assertEquals(15000L, aliTransferToYou.amountCents)
    }

    @Test
    fun prioritizesBankCardOverAlipayGateway() {
        val cmbViaAlipay = PaymentTextParser.parse(
            packageName = "cmb.pb",
            title = "招商银行动账通知",
            text = "您账户8812的储蓄卡在支付宝-瑞幸咖啡快捷支付支出人民币35.50元，余额1200.00元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(cmbViaAlipay)
        assertEquals("expense", cmbViaAlipay!!.txnType)
        assertEquals(3550L, cmbViaAlipay.amountCents)
        assertEquals("招商银行储蓄卡(8812)", cmbViaAlipay.accountHint)
        assertTrue(cmbViaAlipay.isBankSource)
        assertTrue(cmbViaAlipay.hasExplicitFundingSource)

        // 支付宝自身通知若提到了招行卡，也优先识别为招行卡而非支付宝
        val alipayMentioningCmb = PaymentTextParser.parse(
            packageName = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "你使用招商银行信用卡(6699)向麦当劳付款 42.00 元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(alipayMentioningCmb)
        assertEquals("招商银行信用卡(6699)", alipayMentioningCmb!!.accountHint)
        assertTrue(alipayMentioningCmb.isBankSource)

        // 支付宝通用消费通知未写明付款工具时，标记未指明付款卡（不盲目扣到支付宝余额）
        val alipayGeneric = PaymentTextParser.parse(
            packageName = "com.eg.android.AlipayGphone",
            title = "支付宝",
            text = "你有一笔支出 35.50 元，点击查看详情",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(alipayGeneric)
        assertTrue(!alipayGeneric!!.hasExplicitFundingSource)
        assertTrue(alipayGeneric.confidence < 0.85f)
    }

    @Test
    fun parsesLargeUnformattedAmountsAndCmbFundPurchaseAccurately() {
        // 核心回归：无千分位逗号的大额数字 70000 不能被截断为 700
        val fund1 = PaymentTextParser.parse(
            packageName = "cmb.pb",
            title = "招商银行动账通知",
            text = "您尾号8812的储蓄卡买入基金人民币70000.00元，余额12000.00元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(fund1)
        assertEquals(7_000_000L, fund1!!.amountCents)
        assertEquals("招商银行储蓄卡(8812)", fund1.accountHint)
        assertEquals("transfer", fund1.txnType)
        assertTrue(fund1.confidence <= 0.75f)

        // 无「元」后缀且无逗号：基金扣款人民币70000
        val fund2 = PaymentTextParser.parse(
            packageName = "cmb.pb",
            title = "招商银行",
            text = "您账户8812于12月10日基金扣款人民币70000，可用余额5000.00",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(fund2)
        assertEquals(7_000_000L, fund2!!.amountCents)
        assertEquals("transfer", fund2.txnType)

        // 含 6 位基金代码时，绝不能把基金代码 000700 误提取为金额 700
        val fundWithCode = PaymentTextParser.parse(
            packageName = "cmb.pb",
            title = "招商银行",
            text = "您尾号8812的储蓄卡买入基金000700，扣款70000.00元",
            timestampMs = fixedTs,
            zoneId = shanghai
        )
        assertNotNull(fundWithCode)
        assertEquals(7_000_000L, fundWithCode!!.amountCents)
        assertEquals("transfer", fundWithCode.txnType)

        // 支持「万元」单位与千分位逗号
        assertEquals(7_000_000L, PaymentTextParser.extractAmountCents("申购基金7万元"))
        assertEquals(7_000_000L, PaymentTextParser.extractAmountCents("扣款人民币70,000.00元"))
        assertEquals(100_000L, PaymentTextParser.extractAmountCents("支出人民币1000元"))
        assertEquals(1_234_567L, PaymentTextParser.extractAmountCents("消费¥12345.67"))
    }

    @Test
    fun rejectsAlipayPointsAndJobNotificationsEndToEnd() {
        assertNull(
            PaymentTextParser.parse(
                packageName = "com.eg.android.AlipayGphone",
                title = "支付宝",
                text = "你有 28 积分待领取，可兑 5 元红包"
            )
        )
        assertNull(
            PaymentTextParser.parse(
                packageName = "com.eg.android.AlipayGphone",
                title = "支付宝",
                text = "某某企业向你发来岗位邀请，薪资 18000 元/月"
            )
        )
    }

    @Test
    fun rejectsOtpEvenIfContainsDigits() {
        val p = PaymentTextParser.parse(
            packageName = "com.android.mms",
            title = "招商银行",
            text = "验证码 123456，请勿泄露，本次登录涉及 0 元"
        )
        assertNull(p)
    }
}
