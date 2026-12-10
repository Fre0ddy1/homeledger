package com.homeledger.android

import com.homeledger.android.capture.NotificationNoiseFilter
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationNoiseFilterTest {

    @Test
    fun blocksOtpAndSecurityNotifications() {
        val otp = NotificationNoiseFilter.evaluate(
            "com.android.mms",
            "招商银行",
            "【招商银行】您的动态验证码为 839201，用于登录确认，切勿泄露。"
        )
        assertFalse(otp.allowed)

        val login = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝安全提醒",
            "您的账户于 12:30 在新设备异地登录，金额保护已开启"
        )
        assertFalse(login.allowed)
    }

    @Test
    fun blocksMarketingAndLogistics() {
        val promo = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝",
            "限时特惠！领 50 元满减优惠券，消费立减"
        )
        assertFalse(promo.allowed)

        val express = NotificationNoiseFilter.evaluate(
            "com.android.mms",
            "顺丰速运",
            "您的快递单号 123456 已签收，支付 0 元"
        )
        assertFalse(express.allowed)
    }

    @Test
    fun blocksAlipayPointsAndJobInvitations() {
        val points1 = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝",
            "你有 28 积分待领取，快去使用吧"
        )
        assertFalse(points1.allowed)

        val points2 = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝会员",
            "你的 500 蚂蚁积分即将过期，可兑换 5 元立减红包"
        )
        assertFalse(points2.allowed)

        val points3 = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝",
            "恭喜获得 50 积分，消费 10 元再得 20 积分"
        )
        assertFalse(points3.allowed)

        val job1 = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝",
            "某某科技有限公司向你发来岗位邀请，薪资 15000-25000 元/月"
        )
        assertFalse(job1.allowed)

        val job2 = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝就业",
            "有企业对你感兴趣，诚邀面试高级工程师，月薪 20000 元"
        )
        assertFalse(job2.allowed)

        // 真实银行消费顺带赠送积分的通知仍必须放行
        val realCardWithPoints = NotificationNoiseFilter.evaluate(
            "cmb.pb",
            "招商银行",
            "您尾号8812的信用卡消费人民币128.00元，本次获赠6积分"
        )
        assertTrue(realCardWithPoints.allowed)
    }

    @Test
    fun blocksNormalWeChatFriendChatEvenWithNumbersAndYuan() {
        val chat = NotificationNoiseFilter.evaluate(
            "com.tencent.mm",
            "张三",
            "昨天那顿饭我消费了 120 元，晚上转你"
        )
        assertFalse(chat.allowed)
    }

    @Test
    fun allowsRealPaymentNotifications() {
        val wechatPay = NotificationNoiseFilter.evaluate(
            "com.tencent.mm",
            "微信支付",
            "微信支付凭证：已支付人民币35.50元，商户：瑞幸咖啡"
        )
        assertTrue(wechatPay.allowed)

        val alipay = NotificationNoiseFilter.evaluate(
            "com.eg.android.AlipayGphone",
            "支付宝",
            "你使用花呗向麦当劳付款 42.80 元"
        )
        assertTrue(alipay.allowed)

        val cmbSms = NotificationNoiseFilter.evaluate(
            "com.android.mms",
            "95555",
            "【招商银行】您尾号8812的信用卡08月15日12:05消费人民币128.00元，可用余额9872.00元。"
        )
        assertTrue(cmbSms.allowed)
    }
}
