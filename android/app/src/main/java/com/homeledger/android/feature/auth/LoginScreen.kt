package com.homeledger.android.feature.auth

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.LoginRequest
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.SegmentedControl
import com.homeledger.android.core.ui.components.StatusBanner
import com.homeledger.android.core.ui.theme.HeroEndLight
import com.homeledger.android.core.ui.theme.HeroStartLight
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(
    container: AppContainer,
    onLoggedIn: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var lanUrl by remember { mutableStateOf("") }
    var wanUrl by remember { mutableStateOf("") }
    var useApiKey by remember { mutableStateOf(false) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var apiKey by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        val cfg = container.prefs.currentConfig()
        lanUrl = cfg.lanBaseUrl
        wanUrl = cfg.wanBaseUrl
        username = cfg.username
    }

    Scaffold(containerColor = MaterialTheme.colorScheme.background) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .statusBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            // 品牌头部标识
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(54.dp)
                        .clip(RoundedCornerShape(17.dp))
                        .background(Brush.linearGradient(listOf(HeroStartLight, HeroEndLight))),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AccountBalanceWallet,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(28.dp)
                    )
                }
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        text = "家账簿 HomeLedger",
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = "自托管家庭财务 · 实时通知自动记账",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            HomeCard(title = "服务器地址（至少填一项）") {
                OutlinedTextField(
                    value = lanUrl,
                    onValueChange = { lanUrl = it },
                    label = { Text("内网地址（家中 Wi-Fi 优先）") },
                    placeholder = { Text("http://192.168.1.10:5111") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = wanUrl,
                    onValueChange = { wanUrl = it },
                    label = { Text("公网 HTTPS 地址（外出自动切换）") },
                    placeholder = { Text("https://ledger.example.com") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                )
            }

            HomeCard(title = "身份认证") {
                SegmentedControl(
                    options = listOf(false to "账号密码登录", true to "开放 API Key"),
                    selected = useApiKey,
                    onSelect = { useApiKey = it; errorMsg = null }
                )
                Spacer(Modifier.height(14.dp))

                if (!useApiKey) {
                    OutlinedTextField(
                        value = username,
                        onValueChange = { username = it },
                        label = { Text("用户名") },
                        singleLine = true,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("密码") },
                        singleLine = true,
                        shape = RoundedCornerShape(14.dp),
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "登录后签发独立设备令牌（hlm_），支持自由切换账本并可随时在网页端吊销。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    OutlinedTextField(
                        value = apiKey,
                        onValueChange = { apiKey = it },
                        label = { Text("开放 API Key（hl_ 开头）") },
                        placeholder = { Text("网页端「设置 → 开放 API」生成") },
                        singleLine = true,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                if (!errorMsg.isNullOrBlank()) {
                    Spacer(Modifier.height(12.dp))
                    StatusBanner(text = errorMsg!!, isError = true)
                }

                Spacer(Modifier.height(18.dp))
                Button(
                    onClick = {
                        if (lanUrl.isBlank() && wanUrl.isBlank()) {
                            errorMsg = "请至少填写内网地址或公网地址"
                            return@Button
                        }
                        loading = true
                        errorMsg = null
                        scope.launch {
                            try {
                                container.prefs.saveServerUrls(lanUrl, wanUrl)
                                container.client.invalidateBaseUrlCache()
                                if (!useApiKey) {
                                    if (username.isBlank() || password.isBlank()) {
                                        errorMsg = "请输入用户名和密码"
                                        loading = false
                                        return@launch
                                    }
                                    val device = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                                    val resp = container.client.api.login(
                                        LoginRequest(
                                            username = username.trim(),
                                            password = password,
                                            deviceName = "Android · $device",
                                            deviceInfo = "Android ${Build.VERSION.RELEASE} / $device"
                                        )
                                    )
                                    if (!resp.ok || resp.token.isBlank()) {
                                        errorMsg = resp.error ?: "登录失败，请检查账号密码"
                                    } else {
                                        val ledgerId = resp.defaultLedgerId.takeIf { it > 0L }
                                            ?: resp.ledgers.firstOrNull()?.id ?: 0L
                                        container.prefs.saveSession(
                                            token = resp.token,
                                            tokenScope = resp.tokenScope,
                                            username = resp.user.username,
                                            displayName = resp.user.displayName.ifBlank { resp.user.username },
                                            ledgerId = ledgerId
                                        )
                                        onLoggedIn()
                                    }
                                } else {
                                    val trimmedKey = apiKey.trim()
                                    if (trimmedKey.isBlank()) {
                                        errorMsg = "请粘贴 API Key"
                                        loading = false
                                        return@launch
                                    }
                                    container.prefs.saveToken(trimmedKey)
                                    val ping = container.client.api.ping()
                                    if (!ping.ok) {
                                        container.prefs.clearToken()
                                        errorMsg = "API Key 校验失败"
                                    } else {
                                        container.prefs.saveSession(
                                            token = trimmedKey,
                                            tokenScope = ping.tokenScope.ifBlank { "ledger" },
                                            username = ping.user,
                                            displayName = ping.user,
                                            ledgerId = ping.ledgerId
                                        )
                                        onLoggedIn()
                                    }
                                }
                            } catch (e: Exception) {
                                errorMsg = container.client.extractErrorMessage(e)
                            } finally {
                                loading = false
                            }
                        }
                    },
                    enabled = !loading,
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp)
                ) {
                    if (loading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary
                        )
                    } else {
                        Text("连接并登录", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}
