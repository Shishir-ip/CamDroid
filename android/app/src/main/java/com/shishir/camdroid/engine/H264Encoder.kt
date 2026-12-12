package com.shishir.camdroid.engine

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import com.shishir.camdroid.util.Log
import java.nio.ByteBuffer

/**
 * Low-latency H.264 encoder (MediaCodec "video/avc", async callbacks).
 * Input: tightly packed NV21 frames from the camera analyzer.
 * Output: Annex-B access units (SPS/PPS prepended to keyframes when needed).
 * Rotation is NOT applied here — the server tags each frame with the current
 * output rotation so the PC can rotate after decoding.
 */
class H264Encoder(
    width: Int,
    height: Int,
    fps: Int,
    private val bitrateScale: Float = 1f,
    private val onFrame: (ByteArray, Long) -> Unit,
    private val onError: (String) -> Unit
) {
    private val w = width - (width % 2)
    private val h = height - (height % 2)
    private val frameRate = fps.coerceIn(5, 60)

    private var codec: MediaCodec? = null
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var colorFormat = MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar
    @Volatile private var active = false
    @Volatile private var csd: ByteArray? = null
    private var scratch: ByteArray? = null
    // Async mode: input buffer indices arrive via callback, not dequeueInputBuffer.
    private val inputQueue = java.util.concurrent.ConcurrentLinkedQueue<Int>()

    fun start(): Boolean {
        if (active) return true
        if (w < 64 || h < 64) return false
        try {
            val mime = "video/avc"
            val format = MediaFormat.createVideoFormat(mime, w, h)
            val list = MediaCodecList(MediaCodecList.REGULAR_CODECS)
            val name = list.findEncoderForFormat(format) ?: return false
            colorFormat = pickColorFormat(list, name)
            format.setInteger(MediaFormat.KEY_COLOR_FORMAT, colorFormat)
            val base = 4_000_000L * w * h / (1280L * 720L)
            val bitrate = (base * bitrateScale).toLong().coerceIn(500_000L, 12_000_000L).toInt()
            format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
            format.setInteger(MediaFormat.KEY_FRAME_RATE, frameRate)
            format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            format.setInteger(
                MediaFormat.KEY_BITRATE_MODE,
                MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR
            )
            if (Build.VERSION.SDK_INT >= 30) {
                format.setInteger(MediaFormat.KEY_LATENCY, 0)
            }
            val c = MediaCodec.createByCodecName(name)
            val t = HandlerThread("camdroid-h264").apply { start() }
            val hd = Handler(t.looper)
            c.setCallback(object : MediaCodec.Callback() {
                override fun onInputBufferAvailable(mc: MediaCodec, index: Int) {
                    if (active) inputQueue.offer(index)
                }

                override fun onOutputBufferAvailable(mc: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
                    try {
                        val buf = mc.getOutputBuffer(index)
                        if (buf != null && info.size > 0) {
                            buf.position(info.offset)
                            buf.limit(info.offset + info.size)
                            val b = ByteArray(info.size)
                            buf.get(b)
                            if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                                csd = b
                            } else {
                                val out = if (info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0) prependCsd(b) else b
                                onFrame(out, info.presentationTimeUs)
                            }
                        }
                    } catch (e: Exception) {
                        fail("output: ${e.message}")
                    } finally {
                        try { mc.releaseOutputBuffer(index, false) } catch (_: Exception) {}
                    }
                }

                override fun onError(mc: MediaCodec, e: MediaCodec.CodecException) {
                    fail(e.message ?: "codec error")
                }

                override fun onOutputFormatChanged(mc: MediaCodec, format: MediaFormat) {}
            }, hd)
            c.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            c.start()
            codec = c
            thread = t
            handler = hd
            scratch = ByteArray(w * h * 3 / 2)
            active = true
            Log.log("h264", "encoder started ${w}x$h @ $frameRate fps, $bitrate bps ($name)")
            return true
        } catch (e: Exception) {
            Log.log("h264", "start failed: ${e.message}")
            cleanup()
            return false
        }
    }

    /** Feed one tightly packed NV21 frame (w*h*3/2 bytes). Drops if busy. */
    fun feed(nv21: ByteArray, ptsUs: Long) {
        if (!active) return
        val c = codec ?: return
        val ySize = w * h
        if (nv21.size != ySize + ySize / 2) return
        try {
            val idx = inputQueue.poll() ?: return
            val buf: ByteBuffer? = c.getInputBuffer(idx)
            val out = scratch
            if (buf == null || out == null || buf.capacity() < out.size) {
                c.queueInputBuffer(idx, 0, 0, ptsUs, 0)
                return
            }
            buf.clear()
            System.arraycopy(nv21, 0, out, 0, ySize)
            if (colorFormat == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar) {
                // I420: separate U then V planes.
                val q = ySize / 4
                for (i in 0 until q) {
                    out[ySize + i] = nv21[ySize + 2 * i + 1]
                    out[ySize + q + i] = nv21[ySize + 2 * i]
                }
            } else {
                // NV12 (semi-planar): swap NV21 VU pairs to UV.
                var i = 0
                while (i < ySize / 2) {
                    out[ySize + i] = nv21[ySize + i + 1]
                    out[ySize + i + 1] = nv21[ySize + i]
                    i += 2
                }
            }
            buf.put(out)
            c.queueInputBuffer(idx, 0, out.size, ptsUs, 0)
        } catch (e: Exception) {
            fail("input: ${e.message}")
        }
    }

    fun stop() {
        active = false
        cleanup()
    }

    private fun fail(msg: String) {
        if (!active) return
        active = false
        Log.log("h264", "encoder error: $msg")
        handler?.post { cleanup() }
        onError(msg)
    }

    private fun cleanup() {
        inputQueue.clear()
        try { codec?.stop() } catch (_: Exception) {}
        try { codec?.release() } catch (_: Exception) {}
        codec = null
        try { thread?.quitSafely() } catch (_: Exception) {}
        thread = null
        handler = null
        scratch = null
    }

    private fun pickColorFormat(list: MediaCodecList, name: String): Int {
        val semi = MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar
        val planar = MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar
        try {
            for (info in list.codecInfos) {
                if (info.name != name || !info.isEncoder) continue
                val formats = info.getCapabilitiesForType("video/avc").colorFormats
                if (formats.contains(semi)) return semi
                if (formats.contains(planar)) return planar
                break
            }
        } catch (_: Exception) {}
        return semi
    }

    private fun prependCsd(payload: ByteArray): ByteArray {
        val c = csd ?: return payload
        if (c.isEmpty() || hasSps(payload)) return payload
        val out = ByteArray(c.size + payload.size)
        System.arraycopy(c, 0, out, 0, c.size)
        System.arraycopy(payload, 0, out, c.size, payload.size)
        return out
    }

    /** True if an SPS NAL (type 7) appears near the start of the access unit. */
    private fun hasSps(b: ByteArray): Boolean {
        val end = minOf(b.size - 4, 64)
        for (i in 0 until end) {
            if (b[i] == 0.toByte() && b[i + 1] == 0.toByte() && b[i + 2] == 0.toByte() && b[i + 3] == 1.toByte()) {
                if (i + 4 < b.size && (b[i + 4].toInt() and 0x1F) == 7) return true
            }
        }
        return false
    }

    companion object {
        fun isSupported(): Boolean = try {
            MediaCodecList(MediaCodecList.REGULAR_CODECS)
                .findEncoderForFormat(MediaFormat.createVideoFormat("video/avc", 1280, 720)) != null
        } catch (_: Exception) {
            false
        }
    }
}