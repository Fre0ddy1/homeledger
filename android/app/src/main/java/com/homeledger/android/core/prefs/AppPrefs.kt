package com.homeledger.android.core.prefs

import android.content.Context
import android.content.SharedPreferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.dataStore by preferencesDataStore(name = "homeledger_prefs")

enum class CaptureMode { SMART, ALWAYS_CONFIRM, AUTO_POST }
enum class ThemeMode { SYSTEM, LIGHT, DARK }

data class AppConfig(
    val lanBaseUrl: String = "",
    val wanBaseUrl: String = "",
    val currentLedgerId: Long = 0L,
    val tokenScope: String = "mobile",
    val username: String = "",
    val displayName: String = "",
    val captureMode: CaptureMode = CaptureMode.SMART,
    val useBackendAi: Boolean = true,
    val accessibilityEnhanced: Boolean = false,
    val themeMode: ThemeMode = ThemeMode.SYSTEM,
    val watchedPackages: Set<String> = DEFAULT_WATCHED_PACKAGES,
    val defaultAccountId: Long = 0L
) {
    val hasServerUrl: Boolean get() = lanBaseUrl.isNotBlank() || wanBaseUrl.isNotBlank()
}

val DEFAULT_WATCHED_PACKAGES: Set<String> = setOf(
    "com.tencent.mm",                    // 微信
    "com.eg.android.AlipayGphone",       // 支付宝
    "com.unionpay",                      // 云闪付
    "cmb.pb",                            // 招商银行
    "com.cmbchina.ccd.pluto.cmbActivity",// 掌上生活
    "com.icbc",                          // 工商银行
    "com.android.bankabc",               // 农业银行
    "com.chinamworld.bocmbci",           // 中国银行
    "com.chinamworld.main",              // 建设银行
    "com.bankcomm.Bankcomm",             // 交通银行
    "com.yitong.mbank.psbc",             // 邮储银行
    "com.ecitic.bank.mobile",            // 中信银行
    "com.cebbank.mobile.cemb",           // 光大银行
    "cn.com.spdb.mobilebank.per",        // 浦发银行
    "com.cgbchina.xpt",                  // 广发银行
    "com.cib.cibmb",                     // 兴业银行
    "com.pingan.paces.ccms",             // 平安口袋银行
    "cn.com.cmbc.newmbank",              // 民生银行
    "com.android.mms",                   // 系统短信
    "com.google.android.apps.messaging", // Google 短信
    "com.miui.mms",                      // 小米短信
    "com.huawei.mms",                    // 华为短信
    "com.coloros.mms",                   // OPPO 短信
    "com.vivo.mms"                       // vivo 短信
)

class AppPrefs(private val context: Context) {

    private object Keys {
        val LAN_URL = stringPreferencesKey("lan_base_url")
        val WAN_URL = stringPreferencesKey("wan_base_url")
        val LEDGER_ID = longPreferencesKey("current_ledger_id")
        val TOKEN_SCOPE = stringPreferencesKey("token_scope")
        val USERNAME = stringPreferencesKey("username")
        val DISPLAY_NAME = stringPreferencesKey("display_name")
        val CAPTURE_MODE = stringPreferencesKey("capture_mode")
        val USE_AI = booleanPreferencesKey("use_backend_ai")
        val A11Y_ENHANCED = booleanPreferencesKey("accessibility_enhanced")
        val THEME_MODE = stringPreferencesKey("theme_mode")
        val WATCHED_PKGS = stringSetPreferencesKey("watched_packages")
        val DEFAULT_ACC_ID = longPreferencesKey("default_account_id")
    }

    private val securePrefs: SharedPreferences by lazy {
        runCatching {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                context,
                "homeledger_secure_auth",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        }.getOrElse {
            context.getSharedPreferences("homeledger_auth_fallback", Context.MODE_PRIVATE)
        }
    }

    val configFlow: Flow<AppConfig> = context.dataStore.data.map { p ->
        AppConfig(
            lanBaseUrl = p[Keys.LAN_URL] ?: "",
            wanBaseUrl = p[Keys.WAN_URL] ?: "",
            currentLedgerId = p[Keys.LEDGER_ID] ?: 0L,
            tokenScope = p[Keys.TOKEN_SCOPE] ?: "mobile",
            username = p[Keys.USERNAME] ?: "",
            displayName = p[Keys.DISPLAY_NAME] ?: "",
            captureMode = runCatching { CaptureMode.valueOf(p[Keys.CAPTURE_MODE] ?: "SMART") }
                .getOrDefault(CaptureMode.SMART),
            useBackendAi = p[Keys.USE_AI] ?: true,
            accessibilityEnhanced = p[Keys.A11Y_ENHANCED] ?: false,
            themeMode = runCatching { ThemeMode.valueOf(p[Keys.THEME_MODE] ?: "SYSTEM") }
                .getOrDefault(ThemeMode.SYSTEM),
            watchedPackages = p[Keys.WATCHED_PKGS] ?: DEFAULT_WATCHED_PACKAGES,
            defaultAccountId = p[Keys.DEFAULT_ACC_ID] ?: 0L
        )
    }

    suspend fun currentConfig(): AppConfig = configFlow.first()

    fun getToken(): String = securePrefs.getString("auth_token", "") ?: ""

    fun saveToken(token: String) {
        securePrefs.edit().putString("auth_token", token.trim()).apply()
    }

    fun clearToken() {
        securePrefs.edit().remove("auth_token").apply()
    }

    suspend fun saveServerUrls(lanUrl: String, wanUrl: String) {
        context.dataStore.edit { p ->
            p[Keys.LAN_URL] = normalizeBaseUrl(lanUrl)
            p[Keys.WAN_URL] = normalizeBaseUrl(wanUrl)
        }
    }

    suspend fun saveSession(
        token: String,
        tokenScope: String,
        username: String,
        displayName: String,
        ledgerId: Long
    ) {
        saveToken(token)
        context.dataStore.edit { p ->
            p[Keys.TOKEN_SCOPE] = tokenScope
            p[Keys.USERNAME] = username
            p[Keys.DISPLAY_NAME] = displayName
            p[Keys.LEDGER_ID] = ledgerId
        }
    }

    suspend fun clearSession() {
        clearToken()
        context.dataStore.edit { p ->
            p.remove(Keys.USERNAME)
            p.remove(Keys.DISPLAY_NAME)
            p.remove(Keys.LEDGER_ID)
        }
    }

    suspend fun setCurrentLedgerId(ledgerId: Long) {
        context.dataStore.edit { p ->
            if (p[Keys.LEDGER_ID] != ledgerId) {
                // 切换账本时清空旧账本的默认兜底账户，防止自动记账串账本导致 400
                p[Keys.DEFAULT_ACC_ID] = 0L
            }
            p[Keys.LEDGER_ID] = ledgerId
        }
    }

    suspend fun setCaptureMode(mode: CaptureMode) {
        context.dataStore.edit { it[Keys.CAPTURE_MODE] = mode.name }
    }

    suspend fun setUseBackendAi(enabled: Boolean) {
        context.dataStore.edit { it[Keys.USE_AI] = enabled }
    }

    suspend fun setAccessibilityEnhanced(enabled: Boolean) {
        context.dataStore.edit { it[Keys.A11Y_ENHANCED] = enabled }
    }

    suspend fun setThemeMode(mode: ThemeMode) {
        context.dataStore.edit { it[Keys.THEME_MODE] = mode.name }
    }

    suspend fun setDefaultAccountId(accountId: Long) {
        context.dataStore.edit { it[Keys.DEFAULT_ACC_ID] = accountId }
    }

    suspend fun toggleWatchedPackage(pkg: String, enabled: Boolean) {
        context.dataStore.edit { p ->
            val current = (p[Keys.WATCHED_PKGS] ?: DEFAULT_WATCHED_PACKAGES).toMutableSet()
            if (enabled) current.add(pkg) else current.remove(pkg)
            p[Keys.WATCHED_PKGS] = current
        }
    }

    companion object {
        fun normalizeBaseUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isBlank()) return ""
            return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                trimmed
            } else {
                "http://$trimmed"
            }
        }
    }
}
