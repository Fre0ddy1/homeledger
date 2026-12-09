package com.homeledger.android.feature.auth

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.homeledger.android.AppContainer
import com.homeledger.android.core.network.LoginRequest
import com.homeledger.android.core.ui.components.HomeCard
import com.homeledger.android.core.ui.components.StatusPill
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
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                StatusPill(
                    text = "家账簿 HomeLedger · 原生安卓端",
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                )
                Text(
                    text = "连接您的自托管家账簿",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "支持局域网直连与公网 HTTPS 自动切换，离线记账自动排队补传。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            HomeCard(title = "服务器地址（至少填一项）") {
                OutlinedTextField(
                    value = lanUrl,
                    onValueChange = { lanUrl = it },
                    label = { Text("内网地址（家中 Wi-Fi 优先）") },
                    placeholder = { Text("例如 http://192.168.1.10:5111") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = wanUrl,
                    onValueChange = { wanUrl = it },
                    label = { Text("公网 HTTPS 地址（外出自动切换）") },
                    placeholder = { Text("例如 https://ledger.example.com") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            HomeCard(title = "身份登录") {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    FilterChip(
                        selected = !useApiKey,
                        onClick = { useApiKey = false; errorMsg = null },
                        label = { Text("账号密码登录（推荐）") }
                    )
                    FilterChip(
                        selected = useApiKey,
                        onClick = { useApiKey = true; errorMsg = null },
                        label = { Text("API Key") }
                    )
                }
                Spacer(Modifier.height(12.dp))

                if (!useApiKey) {
                    OutlinedTextField(
                        value = username,
                        onValueChange = { username = it },
                        label = { Text("用户名") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("密码") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "登录后自动签发可吊销设备令牌（hlm_），支持自由切换所有有权限的账本。",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    OutlinedTextField(
                        value = apiKey,
                        onValueChange = { apiKey = it },
                        label = { Text("开放 API Key（hl_ 开头）") },
                        placeholder = { Text("在家账簿网页端「设置 → 开放 API」生成") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                if (!errorMsg.isNullOrBlank()) {
                    Spacer(Modifier.height(10.dp))
                    Text(
                        text = errorMsg!!,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall
                    )
                }

                Spacer(Modifier.height(16.dp))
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
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                ) {
                    if (loading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary
                        )
                    } else {
                        Text("连接并登录")
                    }
                }
            }
        }
    }
}
