package com.shishir.camdroid.engine

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.RggbChannelVector
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Size
import android.view.OrientationEventListener
import androidx.camera.camera2.interop.Camera2CameraControl
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.CaptureRequestOptions
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.MeteringPoint
import androidx.camera.core.Preview
import androidx.camera.core.SurfaceOrientedMeteringPointFactory
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.lifecycle.LifecycleOwner
import com.shishir.camdroid.util.Log
import com.shishir.camdroid.util.Net
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

data class LensInfo(val id: String, val label: String, val facing: Int, val physicalId: String?) {
    fun key(): String = id + (physicalId?.let { "#$it" } ?: "")
}

data class EngineState(
    val running: Boolean = false,
    val error: String? = null,
    val width: Int = 1280,          // streamed output width (after orientation)
    val height: Int = 720,          // streamed output height (after orientation)
    val captureWidth: Int = 1280,   // sensor capture width (resolution setting)
    val captureHeight: Int = 720,
    val preset: String = "fhd",     // sd | hd | fhd | qhd | uhd
    val aspect: String = "16:9",    // 16:9 | 4:3
    val quality: Int = 70,
    val targetFps: Int = 30,
    val fps: Int = 0,
    val kbps: Int = 0,
    val clients: Int = 0,
    val lensId: String = "",
    val lensLabel: String = "",
    val lenses: List<LensInfo> = emptyList(),
    val resolutions: List<Size> = emptyList(),
    val torchAvailable: Boolean = false,
    val torchOn: Boolean = false,
    val zoom: Float = 1f,
    val minZoom: Float = 1f,
    val maxZoom: Float = 1f,
    val exposure: Int = 0,
    val minExposure: Int = 0,
    val maxExposure: Int = 0,
    val battery: Int = -1,
    val charging: Boolean = false,
    val thermal: Int = 0,
    val orientation: String = "auto",   // auto | portrait | landscape
    val latencyMode: String = "normal", // normal | minimal | auto
    val focusMode: String = "auto",     // auto | manual
    val focusDistance: Float = 0f,      // 0..1 (0 = infinity, 1 = closest)
    val focusSupported: Boolean = false,
    val focusDiopters: Float = 0f,      // max focus distance of the lens (diopters)
    val lockState: String = "idle",     // idle | locking | locked | failed
    val lockSupported: Boolean = false,
    val ip: String = "",
    val port: Int = 8765,
    val startedAt: Long = 0L,
    val keepScreenOn: Boolean = false,
    val wbMode: String = "auto",        // auto | manual
    val wbTemp: Int = 5500,             // Kelvin, 2500..10000
    val wbSupported: Boolean = false,
    val antibanding: String = "auto",   // auto | 50 | 60 | off
    val netSlow: Boolean = false,
    val codec: String = "mjpeg",        // mjpeg | h264
    val h264Available: Boolean = false
)

/**
 * Singleton camera + streaming engine. Lives in the foreground service so the
 * stream survives screen-off, app swipe-away and activity recreation.
 *
 * Orientation is computed from the physical device sensor (works with the
 * screen off) and applied to the NV21 buffer before JPEG encoding:
 *   auto      -> upright relative to how the phone is held (upright = vertical)
 *   portrait  -> always vertical output
 *   landscape -> always horizontal output
 *
 * Latency modes:
 *   normal  -> user-chosen resolution / quality / fps
 *   minimal -> 640x480, quality 55, 24 fps (lowest latency + least heat)
 *   auto    -> normal, stepping down to minimal when the device gets hot or
 *              the battery is low, and recovering when it cools / charges.
 */
@androidx.annotation.OptIn(androidx.camera.camera2.interop.ExperimentalCamera2Interop::class)
object CameraEngine {

    val state = MutableStateFlow(EngineState())

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val analysisExecutor = Executors.newSingleThreadExecutor()

    private var appContext: Context? = null
    private var owner: LifecycleOwner? = null
    private var provider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private var analysis: ImageAnalysis? = null
    private var preview: Preview? = null
    private var surfaceProvider: Preview.SurfaceProvider? = null
    private var server: StreamServer? = null
    private var discovery: Discovery? = null

    @Volatile private var running = false
    private var currentLens: LensInfo? = null

    // User ("normal" mode) settings vs effective settings.
    private var userPreset = "fhd"
    private var userAspect = "16:9"
    private var userResW = 1280
    private var userResH = 720
    private var userQuality = 70
    private var userFps = 30
    private var resW = 1280
    private var resH = 720
    private var quality = 70
    private var targetFps = 30
    private var deviceSizes: List<Size> = emptyList()

    private var orientationMode = "auto"
    private var latencyMode = "normal"
    private var autoDown = false
    private var thermalStatus = 0
    private var deviceOrientation = 0
    private var sensorOrientation = 90
    private var currentFacing = CameraCharacteristics.LENS_FACING_BACK
    private var orientationListener: OrientationEventListener? = null
    private var thermalListener: PowerManager.OnThermalStatusChangedListener? = null

    private var torchOn = false
    private var zoomVal = 1f
    private var exposureVal = 0
    private var focusMode = "auto"
    private var focusDistance = 0f
    private var focusMaxDiopters = 0f
    private var lastEncode = 0L
    private var bindRetries = 0

    // White balance / anti-flicker (PC-controlled, persisted).
    private var wbMode = "auto"
    private var wbTemp = 5500
    private var wbSupported = false
    private var antibanding = "auto"

    // Smooth zoom ramp.
    private var zoomCurrent = 1f
    private var zoomAnimFrom = 1f
    private var zoomAnimStart = 0L
    private val zoomRunnable = object : Runnable {
        override fun run() {
            val cam = camera ?: return
            val t = ((SystemClock.elapsedRealtime() - zoomAnimStart) / 250f).coerceIn(0f, 1f)
            val eased = 1f - (1f - t) * (1f - t) // ease-out quad
            val v = zoomAnimFrom + (zoomVal - zoomAnimFrom) * eased
            zoomCurrent = v
            try { cam.cameraControl.setZoomRatio(v) } catch (_: Exception) {}
            state.update { it.copy(zoom = v) }
            if (t < 1f) mainHandler.postDelayed(this, 16)
        }
    }

    // Network-adaptive auto mode: send lag reported by MJPEG consumers.
    @Volatile var lastFramePublishTs = 0L
    private val lagWindow = ArrayDeque<Long>()
    private var fastStreak = 0
    private var netSlow = false

    // QR scanning (phone scans the PC app's pairing QR). Runs on the same
    // analyzer frames — no second camera bind, works while streaming.
    val qrScanning = MutableStateFlow(false)
    val qrResult = MutableStateFlow<String?>(null)
    private var lastQrDecode = 0L

    // H.264 codec path.
    private var codec = "mjpeg"
    private var h264: H264Encoder? = null
    @Volatile var h264Rotation = 0
    private val h264Lock = ReentrantLock()
    private val h264Cond = h264Lock.newCondition()
    private var latestH264: ByteArray? = null
    private var latestH264Rot = 0
    private var h264Counter = 0L
    private var lastSnapshotJpeg = 0L
    // Rotation is tagged per encoded frame via its presentation timestamp so
    // a device rotation mid-stream can never be applied to the wrong frame.
    private val h264Pts = AtomicLong(0)
    private val rotationByPts = java.util.Collections.synchronizedMap(
        object : LinkedHashMap<Long, Int>() {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Long, Int>?): Boolean = size > 120
        }
    )
    private val h264Window = AtomicLong(0)

    /** Set by CameraService so /lock and the PC use the reliable lock path. */
    var lockHandler: (() -> Unit)? = null

    fun context(): Context? = appContext

    fun setLockState(s: String) {
        Log.log("lock", s)
        state.update { it.copy(lockState = s) }
    }

    private val frameLock = ReentrantLock()
    private val frameCond = frameLock.newCondition()
    private var latestJpeg: ByteArray? = null
    private var frameCounter = 0L
    private val framesWindow = AtomicLong(0)
    private val bytesWindow = AtomicLong(0)
    private val clients = AtomicInteger(0)

    fun isRunning() = running

    // ---------------------------------------------------------------- lifecycle

    fun start(context: Context, lifecycleOwner: LifecycleOwner) {
        if (running) return
        val ctx = context.applicationContext
        appContext = ctx
        owner = lifecycleOwner
        loadPrefs(ctx)
        applyEffective(false)
        running = true
        clients.set(0)
        state.update {
            it.copy(
                running = true, error = null, startedAt = System.currentTimeMillis(),
                ip = Net.lanIp(), quality = quality, targetFps = targetFps,
                orientation = orientationMode, latencyMode = latencyMode,
                wbMode = wbMode, wbTemp = wbTemp, antibanding = antibanding,
                codec = codec, h264Available = H264Encoder.isSupported()
            )
        }
        startOrientationListener(ctx)
        startThermalListener(ctx)
        scope.launch {
            try {
                val p = withContext(Dispatchers.IO) { ProcessCameraProvider.getInstance(ctx).get() }
                provider = p
                enumerateLenses(ctx, p)
                startServer()
                bind()
                startStats()
                discovery = Discovery(ctx).also { it.register(state.value.port) }
                Log.log("engine", "started ${resW}x$resH q$quality @ $targetFps fps, codec=$codec")
            } catch (e: Exception) {
                Log.log("engine", "init failed: ${e.message}")
                state.update { it.copy(error = e.message ?: "Camera init failed") }
            }
        }
    }

    fun stop() {
        if (!running) return
        running = false
        mainHandler.removeCallbacks(zoomRunnable)
        stopEncoder()
        qrScanning.value = false
        try { provider?.unbindAll() } catch (_: Exception) {}
        analysis?.clearAnalyzer()
        try { server?.stop() } catch (_: Exception) {}
        discovery?.unregister()
        server = null
        discovery = null
        camera = null
        orientationListener?.disable()
        orientationListener = null
        thermalListener?.let { l ->
            try {
                appContext?.getSystemService(PowerManager::class.java)?.removeThermalStatusListener(l)
            } catch (_: Exception) {}
        }
        thermalListener = null
        frameLock.withLock {
            latestJpeg = null
            frameCond.signalAll()
        }
        h264Lock.withLock {
            latestH264 = null
            h264Cond.signalAll()
        }
        rotationByPts.clear()
        clients.set(0)
        synchronized(lagWindow) {
            lagWindow.clear()
            fastStreak = 0
            netSlow = false
        }
        val keep = state.value.keepScreenOn
        state.value = EngineState(
            captureWidth = resW, captureHeight = resH, quality = quality, targetFps = targetFps,
            orientation = orientationMode, latencyMode = latencyMode, keepScreenOn = keep,
            wbMode = wbMode, wbTemp = wbTemp, antibanding = antibanding, codec = codec
        )
        Log.log("engine", "stopped")
    }

    // Identity-aware preview attach/detach. When the layout switches (rotation,
    // settings navigation) the OLD PreviewView is released after the NEW one is
    // already attached — a blind detach would null the new surface and leave the
    // phone preview black forever while the stream keeps working. Only the view
    // that is actually attached may detach itself.
    private var previewOwner: Any? = null

    fun attachPreview(view: Any, sp: Preview.SurfaceProvider) {
        previewOwner = view
        surfaceProvider = sp
        bindRetries = 0
        if (running) mainHandler.post { bind() }
    }

    fun detachPreview(view: Any) {
        if (previewOwner !== view) return // stale release from an old view — ignore
        previewOwner = null
        surfaceProvider = null
        if (running) mainHandler.post { bind() }
    }

    fun setKeepScreenOn(on: Boolean) {
        state.update { it.copy(keepScreenOn = on) }
        appContext?.let { prefs(it).edit().putBoolean("keepScreenOn", on).apply() }
    }

    // ---------------------------------------------------------------- orientation & thermal

    private fun startOrientationListener(ctx: Context) {
        val listener = object : OrientationEventListener(ctx) {
            override fun onOrientationChanged(orientation: Int) {
                if (orientation == ORIENTATION_UNKNOWN) return
                val quantized = ((orientation + 45) / 90) % 4 * 90
                deviceOrientation = quantized
            }
        }
        if (listener.canDetectOrientation()) {
            listener.enable()
            orientationListener = listener
        }
    }

    private fun startThermalListener(ctx: Context) {
        if (Build.VERSION.SDK_INT < 29) return
        try {
            val pm = ctx.getSystemService(PowerManager::class.java)
            val listener = PowerManager.OnThermalStatusChangedListener { status ->
                thermalStatus = status
                state.update { it.copy(thermal = status) }
                if (latencyMode == "auto") mainHandler.post { evaluateAuto(); applyEffective() }
            }
            pm.addThermalStatusListener(ctx.mainExecutor, listener)
            thermalListener = listener
            thermalStatus = pm.currentThermalStatus
        } catch (_: Exception) {}
    }

    /** Clockwise rotation to apply so the output matches the orientation mode. */
    private fun outputRotation(): Int {
        val base = if (currentFacing == CameraCharacteristics.LENS_FACING_FRONT)
            (sensorOrientation + deviceOrientation) % 360
        else
            (sensorOrientation - deviceOrientation + 360) % 360
        // Camera sensors are landscape: base % 180 == 0 keeps landscape dims.
        val landscapeOut = base % 180 == 0
        return when (orientationMode) {
            "portrait" -> if (landscapeOut) (base + 90) % 360 else base
            "landscape" -> if (!landscapeOut) (base + 90) % 360 else base
            else -> base
        }
    }

    // ---------------------------------------------------------------- latency modes

    private fun evaluateAuto() {
        val s = state.value
        val hot = thermalStatus >= 2 // THERMAL_STATUS_MODERATE or worse
        val lowBattery = s.battery in 0..19 && !s.charging
        val batteryRecovered = s.battery >= 25 || s.charging || s.battery < 0
        if (hot || lowBattery || netSlow) autoDown = true
        else if (thermalStatus <= 1 && batteryRecovered && !netSlow) autoDown = false
    }

    /** Applies the effective resolution/quality/fps for the current mode. */
    private fun applyEffective(rebind: Boolean = true) {
        val minimal = latencyMode == "minimal" || (latencyMode == "auto" && autoDown)
        val target = if (minimal) Size(640, 480) else pickCaptureSize(userPreset, userAspect)
        var w = target.width
        var h = target.height
        var q = if (minimal) 55 else userQuality
        var f = if (minimal) 24 else userFps
        // Slow link (e.g. a laptop hotspot): cap the bitrate-heavy settings in
        // ANY mode so the stream stays fluid, and recover when the link is fast
        // again. Without this, FHD MJPEG (~11 Mbit/s) collapses to 2-3 fps on a
        // congested hotspot link.
        if (netSlow && !minimal) {
            val long = maxOf(w, h)
            if (long > 1280) {
                val k = 1280f / long
                w = (w * k).toInt()
                h = (h * k).toInt()
            }
            q = minOf(q, 55)
            f = minOf(f, 30)
        }
        val resChanged = w != resW || h != resH
        val fpsChanged = f != targetFps
        resW = w; resH = h; quality = q; targetFps = f
        state.update {
            it.copy(
                quality = q, targetFps = f, captureWidth = w, captureHeight = h,
                preset = userPreset, aspect = userAspect, latencyMode = latencyMode
            )
        }
        // fps changes need a rebind too: the AE target-fps range is applied at
        // bind time (that is what actually makes 60 fps happen).
        if (rebind && running && (resChanged || fpsChanged)) mainHandler.post { bind() }
    }

    // Friendly resolution presets map to a target long-edge pixel count.
    private fun presetLongEdge(p: String): Int = when (p) {
        "sd" -> 640
        "hd" -> 1280
        "fhd" -> 1920
        "qhd" -> 2560
        "uhd" -> 3840
        else -> 1920
    }

    private fun aspectRatio(a: String): Double = if (a == "4:3") 4.0 / 3.0 else 16.0 / 9.0

    /** Picks the device-supported capture size closest to the preset + aspect. */
    private fun pickCaptureSize(preset: String, aspect: String): Size {
        val long = presetLongEdge(preset)
        val ratio = aspectRatio(aspect)
        val targetW = long
        val targetH = Math.round(long / ratio).toInt()
        val targetArea = targetW.toLong() * targetH
        val sizes = deviceSizes
        if (sizes.isEmpty()) return Size(targetW, targetH)
        val matching = sizes.filter { Math.abs(it.width.toDouble() / it.height - ratio) < 0.035 }
        val pool = if (matching.isNotEmpty()) matching else sizes
        return pool.minByOrNull { Math.abs(it.width.toLong() * it.height - targetArea) }
            ?: Size(targetW, targetH)
    }

    fun setPreset(preset: String) {
        if (preset !in listOf("sd", "hd", "fhd", "qhd", "uhd")) return
        userPreset = preset
        latencyMode = "normal"
        appContext?.let { prefs(it).edit().putString("preset", preset).putString("mode", "normal").apply() }
        mainHandler.post { applyEffective() }
    }

    fun setAspect(aspect: String) {
        if (aspect !in listOf("16:9", "4:3")) return
        userAspect = aspect
        latencyMode = "normal"
        appContext?.let { prefs(it).edit().putString("aspect", aspect).putString("mode", "normal").apply() }
        mainHandler.post { applyEffective() }
    }

    fun setLatencyMode(mode: String) {
        if (mode !in listOf("normal", "minimal", "auto")) return
        latencyMode = mode
        autoDown = false
        appContext?.let { prefs(it).edit().putString("mode", mode).apply() }
        state.update { it.copy(latencyMode = mode) }
        mainHandler.post { evaluateAuto(); applyEffective() }
    }

    fun setOrientation(mode: String) {
        if (mode !in listOf("auto", "portrait", "landscape")) return
        orientationMode = mode
        appContext?.let { prefs(it).edit().putString("orientation", mode).apply() }
        state.update { it.copy(orientation = mode) }
    }

    // ---------------------------------------------------------------- camera binding

    private fun enumerateLenses(ctx: Context, p: ProcessCameraProvider) {
        val list = mutableListOf<LensInfo>()
        try {
            val cm = ctx.getSystemService(CameraManager::class.java)
            for (info in p.availableCameraInfos) {
                val c2 = Camera2CameraInfo.from(info)
                val id = c2.cameraId
                val facing = c2.getCameraCharacteristic(CameraCharacteristics.LENS_FACING)
                    ?: CameraCharacteristics.LENS_FACING_BACK
                val focal = c2.getCameraCharacteristic(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
                    ?.firstOrNull() ?: 0f
                val faceLabel = if (facing == CameraCharacteristics.LENS_FACING_FRONT) "Front" else "Back"
                list.add(LensInfo(id, "$faceLabel · ${lensTag(focal)}", facing, null))
                try {
                    val chars = cm.getCameraCharacteristics(id)
                    val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES)
                    if (caps != null && caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA)) {
                        for (pid in chars.physicalCameraIds) {
                            val pf = cm.getCameraCharacteristics(pid)
                                .get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: 0f
                            list.add(LensInfo(id, "$faceLabel · ${lensTag(pf)} ($pid)", facing, pid))
                        }
                    }
                } catch (_: Exception) {}
            }
        } catch (_: Exception) {}
        if (list.isEmpty()) {
            list.add(LensInfo("0", "Back · wide", CameraCharacteristics.LENS_FACING_BACK, null))
            list.add(LensInfo("1", "Front · wide", CameraCharacteristics.LENS_FACING_FRONT, null))
        }
        currentLens = list.firstOrNull { it.facing == CameraCharacteristics.LENS_FACING_BACK && it.physicalId == null }
            ?: list.first()
        state.update { it.copy(lenses = list) }
    }

    private fun lensTag(focalMm: Float): String = when {
        focalMm <= 0f -> "wide"
        focalMm < 2.2f -> "ultra-wide"
        focalMm < 3.8f -> "wide"
        focalMm < 6.5f -> "main"
        else -> "tele"
    }

    private fun resolutionSelector(): ResolutionSelector {
        val strategy = ResolutionStrategy(
            Size(resW, resH), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER
        )
        val ratio = if (resW * 3 == resH * 4) AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
        else AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY
        return ResolutionSelector.Builder()
            .setResolutionStrategy(strategy)
            .setAspectRatioStrategy(ratio)
            .build()
    }

    /**
     * Best AE target-fps range for the requested rate. Without an explicit
     * range the camera runs at its default (usually 30, and it drops further
     * in low light) — this is what actually makes 60 fps happen on devices
     * that support it. Falls back to the widest / fastest available range.
     */
    private fun pickFpsRange(target: Int): android.util.Range<Int>? {
        val ctx = appContext ?: return null
        val id = currentLens?.physicalId ?: currentLens?.id ?: return null
        return try {
            val cm = ctx.getSystemService(CameraManager::class.java)
            val ranges = cm.getCameraCharacteristics(id)
                .get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
                ?: return null
            ranges.firstOrNull { it.lower == target && it.upper == target }
                ?: ranges.filter { it.upper >= target && it.lower <= target }.maxByOrNull { it.upper }
                ?: ranges.maxByOrNull { it.upper }
        } catch (_: Exception) { null }
    }

    private fun bind() {
        val p = provider ?: return
        val o = owner ?: return
        try {
            stopEncoder()
            p.unbindAll()
            analysis?.clearAnalyzer()
            val lens = currentLens
            val selector = if (lens?.facing == CameraCharacteristics.LENS_FACING_FRONT)
                CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA

            val usePhysical = lens?.physicalId != null
            val fpsRange = pickFpsRange(targetFps)
            // Rotation is applied manually from the physical device sensor so the
            // output orientation is correct even with the screen off.
            val ab = ImageAnalysis.Builder()
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .setOutputImageRotationEnabled(false)
                .setResolutionSelector(resolutionSelector())
            val pb = Preview.Builder().setResolutionSelector(resolutionSelector())
            if (usePhysical) {
                Camera2Interop.Extender(ab).setPhysicalCameraId(lens!!.physicalId!!)
                Camera2Interop.Extender(pb).setPhysicalCameraId(lens.physicalId!!)
            }
            if (fpsRange != null) {
                Camera2Interop.Extender(ab).setCaptureRequestOption(
                    CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange
                )
                Camera2Interop.Extender(pb).setCaptureRequestOption(
                    CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange
                )
            }
            val ia = ab.build()
            ia.setAnalyzer(analysisExecutor, analyzer)
            analysis = ia
            val pv = pb.build()
            surfaceProvider?.let { pv.setSurfaceProvider(it) }
            preview = pv

            camera = try {
                if (surfaceProvider != null) p.bindToLifecycle(o, selector, pv, ia)
                else p.bindToLifecycle(o, selector, ia)
            } catch (e: Exception) {
                if (!usePhysical) throw e
                // Physical lens binding failed -> fall back to the logical camera.
                val ab2 = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .setOutputImageRotationEnabled(false)
                    .setResolutionSelector(resolutionSelector())
                val pb2 = Preview.Builder().setResolutionSelector(resolutionSelector())
                if (fpsRange != null) {
                    Camera2Interop.Extender(ab2).setCaptureRequestOption(
                        CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange
                    )
                    Camera2Interop.Extender(pb2).setCaptureRequestOption(
                        CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange
                    )
                }
                val ia2 = ab2.build()
                ia2.setAnalyzer(analysisExecutor, analyzer)
                analysis = ia2
                val pv2 = pb2.build()
                surfaceProvider?.let { pv2.setSurfaceProvider(it) }
                preview = pv2
                if (surfaceProvider != null) p.bindToLifecycle(o, selector, pv2, ia2)
                else p.bindToLifecycle(o, selector, ia2)
            }
            afterBind()
        } catch (e: Exception) {
            Log.log("engine", "bind failed: ${e.message}")
            state.update { it.copy(error = "Bind failed: ${e.message}") }
            // Recover from transient camera failures (camera briefly busy, etc.).
            if (running && bindRetries < 5) {
                bindRetries++
                mainHandler.postDelayed({ if (running) bind() }, 800L * bindRetries)
            }
        }
    }

    private fun afterBind() {
        val cam = camera ?: return
        bindRetries = 0
        val info = cam.cameraInfo
        val c2 = Camera2CameraInfo.from(info)
        sensorOrientation = c2.getCameraCharacteristic(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
        currentFacing = c2.getCameraCharacteristic(CameraCharacteristics.LENS_FACING)
            ?: CameraCharacteristics.LENS_FACING_BACK
        val zs = info.zoomState.value
        val minZ = zs?.minZoomRatio ?: 1f
        val maxZ = zs?.maxZoomRatio ?: 1f
        val curZ = zs?.zoomRatio ?: 1f
        val es = info.exposureState
        // One device-specific resolution list, never above 4K.
        val allSizes = try {
            c2.getCameraCharacteristic(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                ?.getOutputSizes(ImageFormat.YUV_420_888)
                ?.filter {
                    it.width >= 640 && it.height >= 480 &&
                        it.width <= 3840 && it.height <= 2160 &&
                        it.width.toLong() * it.height <= 3840L * 2160L
                }
                ?.distinct()
                ?: defaultResolutions()
        } catch (_: Exception) { defaultResolutions() }
        deviceSizes = allSizes
        val resolutions = allSizes.sortedByDescending { it.width * it.height }.take(8)

        analysis?.resolutionInfo?.resolution?.let {
            resW = it.width; resH = it.height
        }
        state.update {
            it.copy(
                lensId = currentLens?.key() ?: "", lensLabel = currentLens?.label ?: "",
                torchAvailable = info.hasFlashUnit(),
                minZoom = minZ, maxZoom = maxZ,
                zoom = curZ.coerceAtLeast(minZ),
                minExposure = es.exposureCompensationRange.lower,
                maxExposure = es.exposureCompensationRange.upper,
                resolutions = resolutions,
                captureWidth = resW, captureHeight = resH, error = null
            )
        }
        zoomVal = curZ
        zoomCurrent = curZ
        mainHandler.removeCallbacks(zoomRunnable)
        try { cam.cameraControl.enableTorch(torchOn && info.hasFlashUnit()) } catch (_: Exception) {}
        try { cam.cameraControl.setZoomRatio(zoomVal.coerceIn(minZ, maxZ)) } catch (_: Exception) {}
        if (es.isExposureCompensationSupported) {
            try {
                cam.cameraControl.setExposureCompensationIndex(
                    exposureVal.coerceIn(es.exposureCompensationRange.lower, es.exposureCompensationRange.upper)
                )
            } catch (_: Exception) {}
        }
        // Manual focus capability of this lens (diopter range). Fixed-focus
        // lenses (many front cameras) report 0 and only support auto.
        val maxDiopters = try {
            c2.getCameraCharacteristic(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE) ?: 0f
        } catch (_: Exception) { 0f }
        focusMaxDiopters = maxDiopters
        if (maxDiopters <= 0f) focusMode = "auto"
        val lockOk = try {
            val ctx = appContext
            val dpm = ctx?.getSystemService(android.app.admin.DevicePolicyManager::class.java)
            dpm?.isAdminActive(android.content.ComponentName(ctx!!, com.shishir.camdroid.admin.LockAdmin::class.java)) ?: false
        } catch (_: Exception) { false }
        state.update {
            it.copy(
                focusSupported = maxDiopters > 0f, focusDiopters = maxDiopters,
                focusMode = focusMode, focusDistance = focusDistance, lockSupported = lockOk
            )
        }
        // Manual white balance needs AWB OFF + color-correction transform support.
        val awbModes = try {
            c2.getCameraCharacteristic(CameraCharacteristics.CONTROL_AWB_AVAILABLE_MODES)
        } catch (_: Exception) { null }
        wbSupported = awbModes != null && awbModes.contains(CameraCharacteristics.CONTROL_AWB_MODE_OFF)
        if (!wbSupported && wbMode == "manual") wbMode = "auto"
        state.update {
            it.copy(
                wbSupported = wbSupported, wbMode = wbMode, wbTemp = wbTemp,
                antibanding = antibanding
            )
        }
        applyCamera2Options()
        if (codec == "h264") startEncoder()
        Log.log("engine", "bound lens=${currentLens?.label} ${resW}x$resH wb=$wbSupported")
    }

    /**
     * Applies focus + white balance + anti-flicker through one Camera2 request
     * options set (setCaptureRequestOptions replaces the previous set, so all
     * manual controls must be combined here).
     */
    private fun applyCamera2Options() {
        val cam = camera ?: return
        try {
            val c2c = Camera2CameraControl.from(cam.cameraControl)
            val b = CaptureRequestOptions.Builder()
            // Focus
            if (focusMode == "manual" && focusMaxDiopters > 0f) {
                b.setCaptureRequestOption(
                    CaptureRequest.CONTROL_AF_MODE, CameraCharacteristics.CONTROL_AF_MODE_OFF
                )
                b.setCaptureRequestOption(
                    CaptureRequest.LENS_FOCUS_DISTANCE,
                    (focusDistance * focusMaxDiopters).coerceIn(0f, focusMaxDiopters)
                )
            } else {
                b.setCaptureRequestOption(
                    CaptureRequest.CONTROL_AF_MODE, CameraCharacteristics.CONTROL_AF_MODE_CONTINUOUS_PICTURE
                )
            }
            // White balance. AWB OFF requires TRANSFORM_MATRIX color correction
            // with a valid (identity) transform on many HALs (e.g. MediaTek);
            // omitting the transform stalls the capture pipeline.
            if (wbMode == "manual" && wbSupported) {
                val x = (wbTemp.coerceIn(2500, 10000) - 5500) / 4500f
                val gainR = (1f - 0.6f * x).coerceIn(0.5f, 3f)
                val gainB = (1f + 0.6f * x).coerceIn(0.5f, 3f)
                val one = android.util.Rational(1, 1)
                val zero = android.util.Rational(0, 1)
                val identity = android.hardware.camera2.params.ColorSpaceTransform(
                    arrayOf(one, zero, zero, zero, one, zero, zero, zero, one)
                )
                b.setCaptureRequestOption(
                    CaptureRequest.CONTROL_AWB_MODE, CameraCharacteristics.CONTROL_AWB_MODE_OFF
                )
                b.setCaptureRequestOption(
                    CaptureRequest.COLOR_CORRECTION_MODE,
                    CameraCharacteristics.COLOR_CORRECTION_MODE_TRANSFORM_MATRIX
                )
                b.setCaptureRequestOption(CaptureRequest.COLOR_CORRECTION_TRANSFORM, identity)
                b.setCaptureRequestOption(
                    CaptureRequest.COLOR_CORRECTION_GAINS, RggbChannelVector(gainR, 1f, 1f, gainB)
                )
            } else {
                b.setCaptureRequestOption(
                    CaptureRequest.CONTROL_AWB_MODE, CameraCharacteristics.CONTROL_AWB_MODE_AUTO
                )
            }
            // Anti-flicker
            val ab = when (antibanding) {
                "50" -> CameraCharacteristics.CONTROL_AE_ANTIBANDING_MODE_50HZ
                "60" -> CameraCharacteristics.CONTROL_AE_ANTIBANDING_MODE_60HZ
                "off" -> CameraCharacteristics.CONTROL_AE_ANTIBANDING_MODE_OFF
                else -> CameraCharacteristics.CONTROL_AE_ANTIBANDING_MODE_AUTO
            }
            b.setCaptureRequestOption(CaptureRequest.CONTROL_AE_ANTIBANDING_MODE, ab)
            c2c.setCaptureRequestOptions(b.build())
        } catch (_: Exception) {}
    }

    fun setWbMode(mode: String) {
        if (mode !in listOf("auto", "manual")) return
        if (mode == "manual" && !wbSupported) return
        wbMode = mode
        appContext?.let { prefs(it).edit().putString("wbMode", mode).apply() }
        state.update { it.copy(wbMode = mode) }
        mainHandler.post { applyCamera2Options() }
    }

    fun setWbTemp(k: Int) {
        wbTemp = k.coerceIn(2500, 10000)
        appContext?.let { prefs(it).edit().putInt("wbTemp", wbTemp).apply() }
        state.update { it.copy(wbTemp = wbTemp) }
        mainHandler.post { if (wbMode == "manual") applyCamera2Options() }
    }

    fun setAntibanding(mode: String) {
        if (mode !in listOf("auto", "50", "60", "off")) return
        antibanding = mode
        appContext?.let { prefs(it).edit().putString("antibanding", mode).apply() }
        state.update { it.copy(antibanding = mode) }
        mainHandler.post { applyCamera2Options() }
    }

    fun setFocusMode(mode: String) {
        if (mode !in listOf("auto", "manual")) return
        if (mode == "manual" && focusMaxDiopters <= 0f) return
        focusMode = mode
        appContext?.let { prefs(it).edit().putString("focusMode", mode).apply() }
        state.update { it.copy(focusMode = mode) }
        mainHandler.post { applyCamera2Options() }
    }

    fun setFocusDistance(v: Float) {
        focusDistance = v.coerceIn(0f, 1f)
        appContext?.let { prefs(it).edit().putFloat("focusDistance", focusDistance).apply() }
        state.update { it.copy(focusDistance = focusDistance) }
        mainHandler.post { if (focusMode == "manual") applyCamera2Options() }
    }

    private fun defaultResolutions(): List<Size> = listOf(
        Size(1920, 1080), Size(1280, 720), Size(640, 480)
    )

    // ---------------------------------------------------------------- encoding

    private val analyzer = ImageAnalysis.Analyzer { image: ImageProxy ->
        try {
            if (!running) return@Analyzer
            val now = SystemClock.elapsedRealtime()
            // QR scan mode: decode the PC's pairing QR from the same frames.
            if (qrScanning.value && now - lastQrDecode >= 250) {
                lastQrDecode = now
                val text = QrDecode.decode(image)
                if (text != null) {
                    qrScanning.value = false
                    qrResult.value = text
                }
            }
            // No viewers: skip encoding entirely (camera + preview stay live).
            // This keeps the phone cool while idle; the first viewer gets video
            // within one frame interval of connecting.
            if (clients.get() == 0) return@Analyzer
            val minInterval = 1000L / targetFps.coerceAtLeast(1)
            if (now - lastEncode < minInterval) return@Analyzer
            lastEncode = now
            val rot = outputRotation()
            h264Rotation = (rot / 90) % 4
            val enc = h264
            if (codec == "h264" && enc != null) {
                val pts = h264Pts.incrementAndGet() * 1000L
                rotationByPts[pts] = h264Rotation
                enc.feed(Yuv.toNv21(image), pts)
                // Low-rate JPEG keeps /snapshot and the MJPEG fallback alive.
                if (now - lastSnapshotJpeg >= 500) {
                    lastSnapshotJpeg = now
                    publishFrame(Yuv.toJpegRotated(image, quality, rot))
                }
            } else {
                publishFrame(Yuv.toJpegRotated(image, quality, rot))
            }
            val outW = if (rot % 180 == 0) image.width else image.height
            val outH = if (rot % 180 == 0) image.height else image.width
            val s = state.value
            if (outW != s.width || outH != s.height) {
                state.update { it.copy(width = outW, height = outH) }
            }
        } catch (e: Exception) {
            Log.log("analyzer", "error: ${e.javaClass.simpleName}: ${e.message}")
        } finally {
            image.close()
        }
    }

    private fun publishFrame(jpeg: ByteArray) {
        frameLock.withLock {
            latestJpeg = jpeg
            frameCounter++
            lastFramePublishTs = SystemClock.elapsedRealtime()
            frameCond.signalAll()
        }
        framesWindow.incrementAndGet()
        bytesWindow.addAndGet(jpeg.size.toLong())
    }

    fun awaitFrame(lastId: Long, timeoutMs: Long): ByteArray? {
        frameLock.withLock {
            val deadline = System.currentTimeMillis() + timeoutMs
            while (frameCounter <= lastId) {
                if (!running) return null
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 0) return null
                frameCond.await(remaining, TimeUnit.MILLISECONDS)
            }
            return latestJpeg
        }
    }

    fun latestFrame(): ByteArray? = frameLock.withLock { latestJpeg }
    fun frameId(): Long = frameLock.withLock { frameCounter }
    fun clientConnected() { clients.incrementAndGet(); state.update { it.copy(clients = clients.get()) } }
    fun clientDisconnected() {
        // Clamp at zero: a stream from the PREVIOUS session can close after stop()
        // already reset the counter. Without the clamp the count goes negative and
        // the next session's first viewer lands on 0 -> the analyzer skips encoding
        // entirely (dead/laggy stream until the app process is restarted).
        clients.updateAndGet { if (it > 0) it - 1 else 0 }
        state.update { it.copy(clients = clients.get()) }
    }

    /**
     * Called by MJPEG consumers after each frame: how long the frame waited
     * between being published and being picked up for sending. A slow socket
     * makes reads lag, which grows this number.
     */
    fun reportSendLag(lagMs: Long) {
        var changed = false
        synchronized(lagWindow) {
            lagWindow.addLast(lagMs)
            while (lagWindow.size > 10) lagWindow.removeFirst()
            if (!netSlow && lagWindow.size >= 10 && lagWindow.average() > 250) {
                netSlow = true
                changed = true
                Log.log("net", "send lag high — auto mode stepping down")
            }
            if (lagMs < 120) {
                fastStreak++
                if (netSlow && fastStreak >= 20) {
                    netSlow = false
                    changed = true
                    Log.log("net", "send lag recovered")
                }
            } else {
                fastStreak = 0
            }
        }
        if (changed) {
            state.update { it.copy(netSlow = netSlow) }
            mainHandler.post {
                if (latencyMode == "auto") evaluateAuto()
                // Adapt in every mode: cap resolution/quality/fps on a slow link
                // and restore them when it recovers.
                applyEffective()
                if (codec == "h264") startEncoder() // re-apply the bitrate cap
            }
        }
    }

    // ---------------------------------------------------------------- QR scan

    fun startQrScan() {
        qrResult.value = null
        qrScanning.value = true
    }

    fun stopQrScan() {
        qrScanning.value = false
    }

    fun consumeQrResult(): String? {
        val t = qrResult.value
        qrResult.value = null
        return t
    }

    // ---------------------------------------------------------------- h264

    private fun startEncoder() {
        stopEncoder()
        if (codec != "h264" || !running) return
        val enc = H264Encoder(
            resW, resH, targetFps,
            bitrateScale = if (netSlow) 0.5f else 1f,
            onFrame = { data, pts -> publishH264(data, pts) },
            onError = { msg -> mainHandler.post { fallbackToMjpeg(msg) } }
        )
        if (enc.start()) {
            h264 = enc
        } else {
            fallbackToMjpeg("encoder unavailable")
        }
    }

    private fun stopEncoder() {
        h264?.stop()
        h264 = null
    }

    private fun fallbackToMjpeg(msg: String) {
        if (codec != "h264") return
        codec = "mjpeg"
        stopEncoder()
        appContext?.let { prefs(it).edit().putString("codec", "mjpeg").apply() }
        state.update { it.copy(codec = "mjpeg", error = "H.264 failed ($msg) — switched to MJPEG") }
        Log.log("h264", "fallback to mjpeg: $msg")
    }

    fun setCodec(c: String) {
        if (c !in listOf("mjpeg", "h264")) return
        if (c == codec) return
        codec = c
        appContext?.let { prefs(it).edit().putString("codec", c).apply() }
        state.update { it.copy(codec = c) }
        mainHandler.post {
            if (c == "h264") startEncoder() else stopEncoder()
        }
    }

    private fun publishH264(data: ByteArray, pts: Long) {
        val rot = rotationByPts.remove(pts) ?: h264Rotation
        h264Lock.withLock {
            latestH264 = data
            latestH264Rot = rot
            h264Counter++
            h264Cond.signalAll()
        }
        h264Window.incrementAndGet()
        framesWindow.incrementAndGet()
        bytesWindow.addAndGet(data.size.toLong())
    }

    /** Returns the next framed H.264 access unit with its per-frame rotation. */
    fun awaitH264Frame(lastId: Long, timeoutMs: Long): Pair<ByteArray, Int>? {
        h264Lock.withLock {
            val deadline = System.currentTimeMillis() + timeoutMs
            while (h264Counter <= lastId) {
                if (!running) return null
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 0) return null
                h264Cond.await(remaining, TimeUnit.MILLISECONDS)
            }
            val data = latestH264 ?: return null
            return data to latestH264Rot
        }
    }

    fun h264FrameId(): Long = h264Lock.withLock { h264Counter }

    // ---------------------------------------------------------------- stats

    private fun startStats() {
        scope.launch {
            var lastFrames = 0L
            var lastBytes = 0L
            var lastH264 = 0L
            var stallSecs = 0
            var h264StallSecs = 0
            while (running) {
                delay(1000)
                val f = framesWindow.get()
                val b = bytesWindow.get()
                val h = h264Window.get()
                val fps = (f - lastFrames).toInt()
                val h264Fps = (h - lastH264).toInt()
                val kbps = ((b - lastBytes) * 8 / 1000).toInt()
                lastFrames = f
                lastBytes = b
                lastH264 = h
                // Watchdog: viewers connected but no frames means the OS or OEM
                // silently disconnected the camera (e.g. screen off on some
                // Android 10 devices). Re-bind quickly at first, then keep a
                // slow retry alive so streaming self-heals when the screen
                // turns back on or the OEM releases the camera.
                if (clients.get() > 0 && fps == 0) {
                    stallSecs++
                    if (stallSecs == 4 || stallSecs == 8 || stallSecs == 12 || stallSecs % 15 == 0) {
                        mainHandler.post { if (running) bind() }
                    }
                } else {
                    stallSecs = 0
                }
                // H.264 watchdog: the 2 fps snapshot JPEGs would mask a dead
                // encoder, so watch the encoded-frame counter separately.
                if (codec == "h264" && clients.get() > 0 && h264Fps == 0) {
                    h264StallSecs++
                    if (h264StallSecs == 4) {
                        mainHandler.post { if (running && codec == "h264") startEncoder() }
                    } else if (h264StallSecs >= 8 && h264StallSecs % 4 == 0) {
                        mainHandler.post { if (running) bind() }
                    }
                } else {
                    h264StallSecs = 0
                }
                val batt = batteryInfo()
                state.update {
                    it.copy(
                        fps = fps, kbps = kbps, clients = clients.get(),
                        battery = batt.first, charging = batt.second, ip = Net.lanIp()
                    )
                }
                if (latencyMode == "auto") {
                    val before = autoDown
                    evaluateAuto()
                    if (before != autoDown) applyEffective()
                }
            }
        }
    }

    private fun batteryInfo(): Pair<Int, Boolean> {
        return try {
            val ctx = appContext ?: return -1 to false
            val intent = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
            val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val pct = if (level >= 0) level * 100 / scale else -1
            pct to (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL)
        } catch (_: Exception) { -1 to false }
    }

    // ---------------------------------------------------------------- server

    private fun startServer() {
        // Sticky port: reuse the last successful port first so the PC's saved
        // address keeps working across stop/start cycles.
        val preferred = appContext?.let { prefs(it).getInt("port", 8765) } ?: 8765
        val ports = (listOf(preferred) + (8765..8775).toList()).distinct()
        for (port in ports) {
            try {
                val s = StreamServer(this, port)
                s.start()
                server = s
                state.update { it.copy(port = port) }
                appContext?.let { prefs(it).edit().putInt("port", port).apply() }
                return
            } catch (_: Exception) {}
        }
        state.update { it.copy(error = "No free port (8765-8775)") }
    }

    fun infoJson(): JSONObject {
        val s = state.value
        val lenses = JSONArray()
        for (l in s.lenses) {
            lenses.put(JSONObject().put("key", l.key()).put("id", l.id).put("label", l.label)
                .put("facing", if (l.facing == CameraCharacteristics.LENS_FACING_FRONT) "front" else "back")
                .put("physical", l.physicalId ?: JSONObject.NULL))
        }
        val resolutions = JSONArray()
        for (r in s.resolutions) resolutions.put(JSONObject().put("w", r.width).put("h", r.height))
        return JSONObject()
            .put("app", "CamDroid")
            .put("version", com.shishir.camdroid.BuildConfig.VERSION_NAME)
            .put("deviceId", appContext?.let { Pairing.deviceId(it) } ?: "")
            .put("model", Build.MODEL)
            .put("device", Build.DEVICE)
            .put("android", Build.VERSION.RELEASE)
            .put("streaming", s.running)
            .put("ip", s.ip)
            .put("port", s.port)
            .put("width", s.width)
            .put("height", s.height)
            .put("captureWidth", s.captureWidth)
            .put("captureHeight", s.captureHeight)
            .put("preset", s.preset)
            .put("aspect", s.aspect)
            .put("quality", s.quality)
            .put("fpsTarget", s.targetFps)
            .put("fps", s.fps)
            .put("kbps", s.kbps)
            .put("clients", s.clients)
            .put("orientation", s.orientation)
            .put("latencyMode", s.latencyMode)
            .put("thermal", s.thermal)
            .put("lens", s.lensId)
            .put("lensLabel", s.lensLabel)
            .put("lenses", lenses)
            .put("resolutions", resolutions)
            .put("torchAvailable", s.torchAvailable)
            .put("torchOn", s.torchOn)
            .put("zoom", s.zoom).put("zoomMin", s.minZoom).put("zoomMax", s.maxZoom)
            .put("exposure", s.exposure).put("exposureMin", s.minExposure).put("exposureMax", s.maxExposure)
            .put("focusMode", s.focusMode)
            .put("focusDistance", s.focusDistance.toDouble())
            .put("focusSupported", s.focusSupported)
            .put("focusDiopters", s.focusDiopters.toDouble())
            .put("lockState", s.lockState)
            .put("lockSupported", s.lockSupported)
            .put("battery", s.battery)
            .put("charging", s.charging)
            .put("uptimeMs", if (s.startedAt > 0) System.currentTimeMillis() - s.startedAt else 0)
            .put("protocol", 2)
            .put("pairingRequired", appContext?.let { Pairing.requirePairing(it) } ?: true)
            .put("h264Available", s.h264Available)
            .put("wbSupported", s.wbSupported)
            .put("wbMode", s.wbMode)
            .put("wbTemp", s.wbTemp)
            .put("antibanding", s.antibanding)
            .put("codec", s.codec)
            .put("netSlow", s.netSlow)
    }

    fun handleSet(json: JSONObject): Boolean {
        mainHandler.post {
            try {
                if (json.has("lens")) setLens(json.getString("lens"))
                if (json.has("torch")) setTorch(json.getBoolean("torch"))
                if (json.has("zoom")) setZoom(json.getDouble("zoom").toFloat())
                if (json.has("exposure")) setExposure(json.getInt("exposure"))
                if (json.has("orientation")) setOrientation(json.getString("orientation"))
                if (json.has("mode")) setLatencyMode(json.getString("mode"))
                if (json.has("preset")) setPreset(json.getString("preset"))
                if (json.has("aspect")) setAspect(json.getString("aspect"))
                if (json.has("width") && json.has("height")) setResolution(json.getInt("width"), json.getInt("height"))
                if (json.has("quality")) setQuality(json.getInt("quality"))
                if (json.has("fps")) setTargetFps(json.getInt("fps"))
                if (json.has("focus")) {
                    val f = json.getJSONObject("focus")
                    focusStreamNormalized(f.getDouble("x").toFloat(), f.getDouble("y").toFloat())
                }
                if (json.has("focusMode")) setFocusMode(json.getString("focusMode"))
                if (json.has("focusDistance")) setFocusDistance(json.getDouble("focusDistance").toFloat())
                if (json.has("wbMode")) setWbMode(json.getString("wbMode"))
                if (json.has("wbTemp")) setWbTemp(json.getInt("wbTemp"))
                if (json.has("antibanding")) setAntibanding(json.getString("antibanding"))
                if (json.has("codec")) setCodec(json.getString("codec"))
            } catch (_: Exception) {}
        }
        return true
    }

    // ---------------------------------------------------------------- controls

    fun setLens(key: String) {
        val lens = state.value.lenses.find { it.key() == key } ?: return
        currentLens = lens
        mainHandler.post { if (running) bind() }
    }

    fun setTorch(on: Boolean) {
        torchOn = on
        mainHandler.post {
            try { camera?.cameraControl?.enableTorch(on) } catch (_: Exception) {}
            state.update { it.copy(torchOn = on) }
        }
    }

    fun setZoom(v: Float) {
        val s = state.value
        val target = v.coerceIn(s.minZoom, s.maxZoom)
        mainHandler.post {
            // Retarget smoothly: ramp from the current actual zoom over ~250ms.
            zoomAnimFrom = zoomCurrent
            zoomVal = target
            zoomAnimStart = SystemClock.elapsedRealtime()
            mainHandler.removeCallbacks(zoomRunnable)
            mainHandler.post(zoomRunnable)
        }
    }

    fun setExposure(v: Int) {
        exposureVal = v
        mainHandler.post {
            try { camera?.cameraControl?.setExposureCompensationIndex(v) } catch (_: Exception) {}
            state.update { it.copy(exposure = v) }
        }
    }

    // Manual changes take over from Minimal/Auto (switch back to Normal).
    fun setResolution(w: Int, h: Int) {
        if (w > 3840 || h > 2160 || w.toLong() * h > 3840L * 2160L) return
        userResW = w; userResH = h
        latencyMode = "normal"
        appContext?.let { prefs(it).edit().putInt("resW", w).putInt("resH", h).putString("mode", "normal").apply() }
        mainHandler.post { applyEffective() }
    }

    fun setQuality(q: Int) {
        userQuality = q.coerceIn(10, 95)
        latencyMode = "normal"
        appContext?.let { prefs(it).edit().putInt("quality", userQuality).putString("mode", "normal").apply() }
        mainHandler.post { applyEffective() }
    }

    fun setTargetFps(f: Int) {
        userFps = f.coerceIn(5, 60)
        latencyMode = "normal"
        appContext?.let { prefs(it).edit().putInt("fps", userFps).putString("mode", "normal").apply() }
        mainHandler.post { applyEffective() }
    }

    fun focus(point: MeteringPoint) {
        mainHandler.post {
            try {
                val action = FocusMeteringAction.Builder(
                    point,
                    FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE or FocusMeteringAction.FLAG_AWB
                ).setAutoCancelDuration(3, TimeUnit.SECONDS).build()
                camera?.cameraControl?.startFocusAndMetering(action)
            } catch (_: Exception) {}
        }
    }

    fun focusNormalized(x: Float, y: Float) {
        val factory = SurfaceOrientedMeteringPointFactory(resW.toFloat(), resH.toFloat())
        focus(factory.createPoint(x * resW, y * resH))
    }

    /**
     * Focus from a point in the *streamed output* image (normalized, top-down).
     * The PC preview may be rotated/cropped, so undo the output rotation to get
     * back to sensor space before metering. Tapping also returns to autofocus.
     */
    fun focusStreamNormalized(x: Float, y: Float) {
        val rot = outputRotation()
        val sx: Float
        val sy: Float
        when (rot) {
            90 -> { sx = y; sy = 1f - x }
            180 -> { sx = 1f - x; sy = 1f - y }
            270 -> { sx = 1f - y; sy = x }
            else -> { sx = x; sy = y }
        }
        if (focusMode == "manual") setFocusMode("auto")
        focusNormalized(sx.coerceIn(0f, 1f), sy.coerceIn(0f, 1f))
    }

    // ---------------------------------------------------------------- prefs

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("camdroid", Context.MODE_PRIVATE)

    private fun loadPrefs(ctx: Context) {
        val p = prefs(ctx)
        userPreset = p.getString("preset", "fhd") ?: "fhd"
        userAspect = p.getString("aspect", "16:9") ?: "16:9"
        userResW = p.getInt("resW", 1280)
        userResH = p.getInt("resH", 720)
        userQuality = p.getInt("quality", 70)
        userFps = p.getInt("fps", 30)
        orientationMode = p.getString("orientation", "auto") ?: "auto"
        latencyMode = p.getString("mode", "normal") ?: "normal"
        focusMode = p.getString("focusMode", "auto") ?: "auto"
        focusDistance = p.getFloat("focusDistance", 0f)
        wbMode = p.getString("wbMode", "auto") ?: "auto"
        wbTemp = p.getInt("wbTemp", 5500).coerceIn(2500, 10000)
        antibanding = p.getString("antibanding", "auto") ?: "auto"
        codec = p.getString("codec", "mjpeg") ?: "mjpeg"
        state.update { it.copy(keepScreenOn = p.getBoolean("keepScreenOn", false)) }
    }
}