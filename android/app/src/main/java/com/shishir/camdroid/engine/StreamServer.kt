package com.shishir.camdroid.engine

import android.os.SystemClock
import com.shishir.camdroid.util.Log
import fi.iki.elonen.NanoHTTPD
import org.json.JSONObject
import java.io.InputStream

/**
 * Tiny HTTP server: MJPEG / H.264 streams + JSON control API.
 *  GET  /          -> browser test page (open)
 *  GET  /info      -> device + camera capabilities JSON (open)
 *  POST /pair      -> exchange 6-digit code for the token (open, rate-limited)
 *  GET  /stream    -> multipart MJPEG (auth)
 *  GET  /h264      -> framed Annex-B H.264 (auth, only while codec=h264)
 *  GET  /snapshot  -> latest JPEG frame (auth)
 *  POST /set       -> apply camera settings JSON (auth)
 *  POST /lock      -> lock the screen (auth)
 *  GET  /log       -> debug log dump (auth)
 *
 * Auth (protocol v2): loopback (USB adb forward) is always trusted; otherwise
 * the token must be presented via ?token= or the X-CamDroid-Token header.
 */
class StreamServer(private val engine: CameraEngine, port: Int) : NanoHTTPD(port) {

    init {
        // TCP_NODELAY on every accepted socket. Without it, Nagle + delayed-ACK
        // interaction stalls each small MJPEG/H.264 write by up to 200 ms —
        // barely visible on fast Wi-Fi, but it collapses a hotspot link to
        // 2-3 fps. This is the single biggest streaming-latency fix.
        setServerSocketFactory { NoDelayServerSocket() }
    }

    private class NoDelayServerSocket : java.net.ServerSocket() {
        override fun accept(): java.net.Socket {
            val s = super.accept()
            try { s.tcpNoDelay = true } catch (_: Exception) {}
            return s
        }
    }

    // /pair brute-force protection: 5 failures within 60s -> 60s block.
    private var failCount = 0
    private var windowStart = 0L
    private var blockedUntil = 0L

    // Live stream bodies. Closed explicitly on stop() so a session from the
    // previous run can never linger (and decrement the viewer counter) after
    // the engine has already reset for the next run.
    private val activeStreams = java.util.concurrent.CopyOnWriteArraySet<InputStream>()

    override fun stop() {
        for (s in activeStreams) { try { s.close() } catch (_: Exception) {} }
        activeStreams.clear()
        super.stop()
    }

    override fun serve(session: IHTTPSession): Response {
        val uri = session.uri.trimEnd('/')
        if (session.method == Method.OPTIONS) {
            return cors(newFixedLengthResponse(Response.Status.OK, MIME_PLAINTEXT, ""))
        }
        return try {
            when {
                uri == "/info" -> cors(jsonResponse(engine.infoJson()))
                uri == "/pair" && session.method == Method.POST -> handlePair(session)
                uri == "" || uri == "/" -> cors(
                    newFixedLengthResponse(
                        Response.Status.OK, "text/html",
                        "<html><body style='background:#000;margin:0;display:flex;align-items:center;justify-content:center;height:100vh'>" +
                        "<img src='/stream' style='max-width:100%;max-height:100%'/></body></html>"
                    )
                )
                !authorized(session) -> {
                    Log.log("pair", "unauthorized ${session.method} $uri from ${session.remoteIpAddress}")
                    unauthorized()
                }
                uri == "/stream" -> {
                    engine.clientConnected()
                    val body = MjpegStream(engine)
                    activeStreams.add(body)
                    val resp = newChunkedResponse(
                        Response.Status.OK,
                        "multipart/x-mixed-replace; boundary=$BOUNDARY",
                        body
                    )
                    resp.addHeader("Cache-Control", "no-store, no-cache, must-revalidate")
                    resp.addHeader("Pragma", "no-cache")
                    cors(resp)
                }
                uri == "/h264" -> {
                    if (engine.state.value.codec != "h264") {
                        // Fail fast so the PC falls back to MJPEG immediately
                        // instead of hanging on a stream that never produces frames.
                        cors(newFixedLengthResponse(Response.Status.SERVICE_UNAVAILABLE, MIME_PLAINTEXT, "codec is not h264"))
                    } else {
                        engine.clientConnected()
                        val body = H264Stream(engine)
                        activeStreams.add(body)
                        val resp = newChunkedResponse(
                            Response.Status.OK, "application/octet-stream", body
                        )
                        resp.addHeader("Cache-Control", "no-store, no-cache, must-revalidate")
                        cors(resp)
                    }
                }
                uri == "/snapshot" -> {
                    val jpeg = engine.latestFrame()
                    if (jpeg == null) cors(newFixedLengthResponse(Response.Status.SERVICE_UNAVAILABLE, MIME_PLAINTEXT, "no frame yet"))
                    else cors(newFixedLengthResponse(Response.Status.OK, "image/jpeg", jpeg.inputStream(), jpeg.size.toLong()))
                }
                uri == "/lock" && session.method == Method.POST -> {
                    val handler = engine.lockHandler
                    if (handler != null) {
                        handler.invoke()
                        cors(jsonResponse(JSONObject().put("ok", true)))
                    } else {
                        cors(jsonResponse(JSONObject().put("ok", false).put("error", "service not running")))
                    }
                }
                uri == "/set" && session.method == Method.POST -> {
                    val files = HashMap<String, String>()
                    session.parseBody(files)
                    val body = files["postData"] ?: "{}"
                    val ok = engine.handleSet(JSONObject(body))
                    cors(jsonResponse(JSONObject().put("ok", ok)))
                }
                uri == "/log" -> cors(
                    newFixedLengthResponse(Response.Status.OK, MIME_PLAINTEXT, Log.dump())
                )
                else -> cors(newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "not found"))
            }
        } catch (e: Exception) {
            cors(newFixedLengthResponse(Response.Status.INTERNAL_ERROR, MIME_PLAINTEXT, e.message ?: "error"))
        }
    }

    // ---------------------------------------------------------------- auth

    private fun authorized(session: IHTTPSession): Boolean {
        val ip = session.remoteIpAddress
        // USB adb forward appears as loopback — keep USB seamless.
        if (ip == "127.0.0.1" || ip == "::1" || ip == "0:0:0:0:0:0:0:1") return true
        val ctx = engine.context() ?: return false
        val presented = session.parameters["token"]?.firstOrNull()
            ?: session.headers["x-camdroid-token"]
        return Pairing.check(ctx, presented)
    }

    private fun unauthorized(): Response = cors(
        newFixedLengthResponse(
            Response.Status.UNAUTHORIZED, "application/json",
            "{\"ok\":false,\"error\":\"pairing required\"}"
        )
    )

    private fun handlePair(session: IHTTPSession): Response {
        val ctx = engine.context()
            ?: return cors(jsonResponse(JSONObject().put("ok", false).put("error", "not running")))
        val now = System.currentTimeMillis()
        synchronized(this) {
            if (now < blockedUntil) {
                return cors(jsonResponse(JSONObject().put("ok", false).put("error", "too many attempts")))
            }
        }
        val files = HashMap<String, String>()
        session.parseBody(files)
        val presented = try {
            JSONObject(files["postData"] ?: "{}").optString("code")
        } catch (_: Exception) { "" }
        synchronized(this) {
            if (presented.isNotEmpty() && presented == Pairing.code(ctx)) {
                failCount = 0
                windowStart = 0
                Log.log("pair", "paired from ${session.remoteIpAddress}")
                return cors(jsonResponse(JSONObject().put("ok", true).put("token", Pairing.token(ctx))))
            }
            if (windowStart == 0L || now - windowStart > 60_000) {
                windowStart = now
                failCount = 0
            }
            failCount++
            Log.log("pair", "bad code from ${session.remoteIpAddress} (attempt $failCount)")
            if (failCount >= 5) {
                blockedUntil = now + 60_000
                failCount = 0
                windowStart = 0
            }
        }
        return cors(jsonResponse(JSONObject().put("ok", false)))
    }

    private fun jsonResponse(obj: JSONObject): Response =
        newFixedLengthResponse(Response.Status.OK, "application/json", obj.toString())

    private fun cors(resp: Response): Response {
        resp.addHeader("Access-Control-Allow-Origin", "*")
        resp.addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        resp.addHeader("Access-Control-Allow-Headers", "Content-Type, X-CamDroid-Token")
        return resp
    }

    /** Blocking InputStream that emits one MJPEG part per fresh frame. */
    private inner class MjpegStream(private val engine: CameraEngine) : InputStream() {
        private var buf: ByteArray = EMPTY
        private var pos = 0
        private var lastId = -1L
        private var closed = false

        override fun read(): Int {
            val b = ByteArray(1)
            val n = read(b, 0, 1)
            return if (n <= 0) -1 else b[0].toInt() and 0xFF
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (closed) return -1
            if (pos >= buf.size) {
                if (!fill()) return -1
            }
            val n = minOf(len, buf.size - pos)
            System.arraycopy(buf, pos, b, off, n)
            pos += n
            return n
        }

        private fun fill(): Boolean {
            while (!closed) {
                if (!engine.isRunning()) return false
                val frame = engine.awaitFrame(lastId, 1000) ?: continue
                // How long the frame waited for this (possibly slow) consumer.
                engine.reportSendLag(SystemClock.elapsedRealtime() - engine.lastFramePublishTs)
                lastId = engine.frameId()
                val header = "--$BOUNDARY\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.size}\r\n\r\n"
                    .toByteArray(Charsets.US_ASCII)
                buf = ByteArray(header.size + frame.size + 2)
                System.arraycopy(header, 0, buf, 0, header.size)
                System.arraycopy(frame, 0, buf, header.size, frame.size)
                buf[buf.size - 2] = '\r'.code.toByte()
                buf[buf.size - 1] = '\n'.code.toByte()
                pos = 0
                return true
            }
            return false
        }

        override fun close() {
            closed = true
            activeStreams.remove(this)
            engine.clientDisconnected()
        }
    }

    /**
     * Framed H.264: [0xCD][rotation 0..3][payload length, 4 bytes LE][Annex-B].
     * The encoder cannot rotate, so each frame carries the current rotation.
     */
    private inner class H264Stream(private val engine: CameraEngine) : InputStream() {
        private var buf: ByteArray = EMPTY
        private var pos = 0
        private var lastId = -1L
        private var closed = false

        override fun read(): Int {
            val b = ByteArray(1)
            val n = read(b, 0, 1)
            return if (n <= 0) -1 else b[0].toInt() and 0xFF
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (closed) return -1
            if (pos >= buf.size) {
                if (!fill()) return -1
            }
            val n = minOf(len, buf.size - pos)
            System.arraycopy(buf, pos, b, off, n)
            pos += n
            return n
        }

        private fun fill(): Boolean {
            while (!closed) {
                if (!engine.isRunning()) return false
                // Codec switched away from H.264: end this stream instead of
                // holding a phantom viewer forever.
                if (engine.state.value.codec != "h264") return false
                val frame = engine.awaitH264Frame(lastId, 1000) ?: continue
                lastId = engine.h264FrameId()
                val rot = frame.second
                val size = frame.first.size
                buf = ByteArray(6 + size)
                buf[0] = 0xCD.toByte()
                buf[1] = rot.toByte()
                buf[2] = (size and 0xFF).toByte()
                buf[3] = ((size shr 8) and 0xFF).toByte()
                buf[4] = ((size shr 16) and 0xFF).toByte()
                buf[5] = ((size shr 24) and 0xFF).toByte()
                System.arraycopy(frame.first, 0, buf, 6, size)
                pos = 0
                return true
            }
            return false
        }

        override fun close() {
            closed = true
            activeStreams.remove(this)
            engine.clientDisconnected()
        }
    }

    companion object {
        const val BOUNDARY = "camdroidframe"
        val EMPTY = ByteArray(0)
    }
}