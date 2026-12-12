package com.shishir.camdroid

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.shishir.camdroid.engine.CameraEngine
import com.shishir.camdroid.engine.CameraService
import com.shishir.camdroid.ui.CamDroidTheme
import com.shishir.camdroid.ui.MainScreen
import com.shishir.camdroid.ui.SettingsScreen
import com.shishir.camdroid.util.Update
import com.shishir.camdroid.util.UpdateInfo
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("camdroid_ui", MODE_PRIVATE)
        setContent {
            var themeMode by remember { mutableStateOf(prefs.getString("theme", "system") ?: "system") }
            val state by CameraEngine.state.collectAsState()
            var screen by remember { mutableStateOf("main") }
            // AMOLED "screen off" mode: pure-black overlay + minimum brightness.
            // The camera service keeps streaming; a tap anywhere wakes the UI.
            var screenOff by remember { mutableStateOf(false) }
            val context = LocalContext.current

            var cameraGranted by remember {
                mutableStateOf(
                    ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                )
            }
            val permLauncher = rememberLauncherForActivityResult(
                ActivityResultContracts.RequestMultiplePermissions()
            ) { result ->
                cameraGranted = result[Manifest.permission.CAMERA] == true
            }

            // Update banner: persisted silent check result + dismiss state.
            var updateAvailable by remember {
                mutableStateOf(
                    prefs.getString("updateVersion", null)?.let { v ->
                        UpdateInfo(
                            v,
                            prefs.getString("updateUrl", "") ?: "",
                            prefs.getString("updateNotes", "") ?: "",
                            prefs.getLong("updateSize", 0L)
                        )
                    }
                )
            }

            // Silent update check once per day.
            LaunchedEffect(Unit) {
                val today = System.currentTimeMillis() / 86_400_000L
                if (prefs.getLong("lastUpdateCheckDay", -1L) != today) {
                    prefs.edit().putLong("lastUpdateCheckDay", today).apply()
                    val u = Update.check()
                    if (u != null) {
                        prefs.edit()
                            .putString("updateVersion", u.version)
                            .putString("updateUrl", u.url)
                            .putString("updateNotes", u.notes)
                            .putLong("updateSize", u.size)
                            .apply()
                    } else {
                        prefs.edit().remove("updateVersion").apply()
                    }
                    updateAvailable = u
                }
            }

            // Finish an APK install that waited for "install unknown apps".
            DisposableEffect(Unit) {
                val obs = LifecycleEventObserver { _, event ->
                    if (event == Lifecycle.Event.ON_RESUME) {
                        Update.resumePendingInstall(this@MainActivity)
                    }
                }
                lifecycle.addObserver(obs)
                onDispose { lifecycle.removeObserver(obs) }
            }

            // Auto-start streaming as soon as the app opens (seamless reconnect on PC side).
            LaunchedEffect(cameraGranted) {
                if (cameraGranted && !CameraEngine.isRunning()) {
                    CameraService.start(context)
                }
                // Ask once to be exempted from battery optimization. On Realme/Oppo/
                // OnePlus/vivo/Xiaomi this is required for screen-off streaming —
                // their battery policy otherwise freezes the camera when the screen locks.
                if (cameraGranted && !prefs.getBoolean("batteryAsked", false)) {
                    prefs.edit().putBoolean("batteryAsked", true).apply()
                    try {
                        val pm = context.getSystemService(android.os.PowerManager::class.java)
                        if (!pm.isIgnoringBatteryOptimizations(context.packageName)) {
                            context.startActivity(
                                android.content.Intent(
                                    android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                    android.net.Uri.parse("package:${context.packageName}")
                                )
                            )
                        }
                    } catch (_: Exception) {}
                }
            }

            // Keep-screen-on flag follows engine state.
            DisposableEffect(state.keepScreenOn) {
                if (state.keepScreenOn) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                onDispose { window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
            }

            // AMOLED screen-off mode: keep the screen technically on (so the
            // camera never gets suspended) but pure black at minimum brightness,
            // with system bars hidden. On AMOLED, black pixels are off -> looks
            // and feels like the phone is off while it keeps streaming.
            DisposableEffect(screenOff) {
                if (screenOff) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    val lp = window.attributes
                    lp.screenBrightness = 0f
                    window.attributes = lp
                    WindowCompat.setDecorFitsSystemWindows(window, false)
                    val ctrl = WindowInsetsControllerCompat(window, window.decorView)
                    ctrl.hide(WindowInsetsCompat.Type.systemBars())
                    ctrl.systemBarsBehavior =
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                } else {
                    val lp = window.attributes
                    lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                    window.attributes = lp
                    WindowCompat.setDecorFitsSystemWindows(window, true)
                    WindowInsetsControllerCompat(window, window.decorView)
                        .show(WindowInsetsCompat.Type.systemBars())
                    if (!CameraEngine.state.value.keepScreenOn) {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }
                onDispose {
                    val lp = window.attributes
                    lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                    window.attributes = lp
                }
            }

            CamDroidTheme(themeMode) {
                Box(Modifier.fillMaxSize()) {
                Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    if (!cameraGranted) {
                        PermissionGate {
                            val perms = mutableListOf(Manifest.permission.CAMERA)
                            if (Build.VERSION.SDK_INT >= 33) perms.add(Manifest.permission.POST_NOTIFICATIONS)
                            permLauncher.launch(perms.toTypedArray())
                        }
                    } else {
                        BackHandler(enabled = screen != "main") { screen = "main" }
                        AnimatedContent(
                            targetState = screen,
                            transitionSpec = {
                                (slideInHorizontally(spring()) { it / 4 } + fadeIn())
                                    .togetherWith(slideOutHorizontally(spring()) { -it / 4 } + fadeOut())
                            },
                            label = "screen"
                        ) { target ->
                            when (target) {
                                "settings" -> SettingsScreen(
                                    themeMode = themeMode,
                                    onTheme = {
                                        themeMode = it
                                        prefs.edit().putString("theme", it).apply()
                                    },
                                    onBack = { screen = "main" }
                                )
                                else -> MainScreen(
                                    onSettings = { screen = "settings" },
                                    update = updateAvailable,
                                    onDismissUpdate = {
                                        updateAvailable = null
                                        prefs.edit().remove("updateVersion").apply()
                                    },
                                    onScreenOff = { screenOff = true }
                                )
                            }
                        }
                    }
                }
                if (screenOff) {
                    BackHandler { screenOff = false }
                    var hintVisible by remember { mutableStateOf(true) }
                    LaunchedEffect(Unit) { delay(2600); hintVisible = false }
                    Box(
                        Modifier
                            .fillMaxSize()
                            .background(Color.Black)
                            .pointerInput(Unit) { detectTapGestures { screenOff = false } }
                    ) {
                        if (hintVisible) {
                            Text(
                                "Screen off · still streaming — tap to wake",
                                color = Color(0xFF2E2E2E), fontSize = 12.sp,
                                modifier = Modifier.align(Alignment.Center)
                            )
                        }
                    }
                }
                }
            }
        }
    }
}

@Composable
private fun PermissionGate(onGrant: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(
            Icons.Rounded.Videocam, null,
            modifier = Modifier.size(64.dp),
            tint = MaterialTheme.colorScheme.onSurface
        )
        Spacer(Modifier.height(20.dp))
        Text("Camera access needed", fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        Text(
            "CamDroid uses your camera to stream video to your PC. Nothing leaves your local network.",
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(28.dp))
        Button(onClick = onGrant, modifier = Modifier.fillMaxWidth()) {
            Text("Grant camera permission")
        }
    }
}