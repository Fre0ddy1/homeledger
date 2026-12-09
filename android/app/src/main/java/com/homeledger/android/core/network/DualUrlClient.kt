package com.homeledger.android.core.network

import com.homeledger.android.core.prefs.AppPrefs
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Response
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * 双地址自动切换 + Bearer/X-Ledger-Id 鉴权网络客户端：
 * - Wi-Fi 或配置了内网地址时先快速探测内网（短超时），失败自动无感切换公网 HTTPS；
 * - 完整保留反向代理子路径前缀（如 https://host/homeledger）；
 * - 缓存最近一次可用地址 60 秒，避免重复超时等待。
 */
class DualUrlClient(private val prefs: AppPrefs) {

    val json: Json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
        isLenient = true
        encodeDefaults = true
    }

    @Volatile
    private var activeBaseUrl: String = ""

    @Volatile
    private var activeCheckedAtMs: Long = 0L

    fun currentActiveBaseUrl(): String = activeBaseUrl

    fun invalidateBaseUrlCache() {
        activeCheckedAtMs = 0L
    }

    fun extractErrorMessage(t: Throwable): String {
        if (t is HttpException) {
            val raw = runCatching { t.response()?.errorBody()?.string() }.getOrNull().orEmpty()
            if (raw.isNotBlank()) {
                val parsed = runCatching { json.decodeFromString(SimpleOkResponse.serializer(), raw) }.getOrNull()
                if (!parsed?.error.isNullOrBlank()) return parsed!!.error!!
            }
            return "服务器返回 HTTP ${t.code()}"
        }
        return t.message?.takeIf { it.isNotBlank() } ?: "网络连接失败"
    }

    private val routingInterceptor = Interceptor { chain ->
        val config = runBlocking { prefs.currentConfig() }
        val token = prefs.getToken()

        val candidates = buildList {
            val now = System.currentTimeMillis()
            if (activeBaseUrl.isNotBlank() && now - activeCheckedAtMs < 60_000L) {
                add(activeBaseUrl)
            }
            if (config.lanBaseUrl.isNotBlank() && config.lanBaseUrl !in this) add(config.lanBaseUrl)
            if (config.wanBaseUrl.isNotBlank() && config.wanBaseUrl !in this) add(config.wanBaseUrl)
        }
        if (candidates.isEmpty()) {
            throw IOException("尚未配置家账簿服务器地址")
        }

        val orig = chain.request()
        var lastError: IOException? = null

        for ((index, base) in candidates.withIndex()) {
            val parsedBase = base.toHttpUrlOrNull() ?: continue
            val basePrefix = parsedBase.encodedPath.trimEnd('/')
            val relPath = orig.url.encodedPath.trimStart('/')
            val mergedPath = if (basePrefix.isEmpty()) "/$relPath" else "$basePrefix/$relPath"

            val newUrl = orig.url.newBuilder()
                .scheme(parsedBase.scheme)
                .host(parsedBase.host)
                .port(parsedBase.port)
                .encodedPath(mergedPath)
                .build()

            val reqBuilder = orig.newBuilder().url(newUrl)
            if (token.isNotBlank() && !orig.url.encodedPath.endsWith("/auth/login")) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            if (config.tokenScope == "mobile" && config.currentLedgerId > 0L && orig.header("X-Ledger-Id").isNullOrBlank()) {
                reqBuilder.header("X-Ledger-Id", config.currentLedgerId.toString())
            }

            val isFirstOfMultiple = index == 0 && candidates.size > 1
            val callChain = if (isFirstOfMultiple) {
                chain.withConnectTimeout(2000, TimeUnit.MILLISECONDS)
                    .withReadTimeout(4000, TimeUnit.MILLISECONDS)
            } else {
                chain
            }

            try {
                val resp: Response = callChain.proceed(reqBuilder.build())
                activeBaseUrl = base
                activeCheckedAtMs = System.currentTimeMillis()
                return@Interceptor resp
            } catch (io: IOException) {
                lastError = io
            }
        }
        throw lastError ?: IOException("无法连接到家账簿服务器，请检查网络与地址配置")
    }

    val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .addInterceptor(routingInterceptor)
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    val api: HomeLedgerApi = Retrofit.Builder()
        .baseUrl("http://localhost/")
        .client(okHttpClient)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build()
        .create(HomeLedgerApi::class.java)
}
