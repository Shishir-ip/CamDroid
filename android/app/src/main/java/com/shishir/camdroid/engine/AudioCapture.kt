package com.shishir.camdroid.engine

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import com.shishir.camdroid.util.Log
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Phone microphone -> PCM16 mono 16 kHz chunks. Mirrors the video frame
 * pattern: a reader thread publishes the latest chunk; HTTP consumers block
 * in awaitChunk() until a fresher chunk arrives (slow consumers skip ahead).
 */
class AudioCapture {

    private var record: AudioRecord? = null
    private var thread: Thread? = null
    @Volatile private var active = false

    private val lock = ReentrantLock()
    private val cond = lock.newCondition()
    private var latest: ByteArray? = null
    private var counter = 0L

    fun start(): Boolean {
        if (active) return true
        return try {
            val min = AudioRecord.getMinBufferSize(
                SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
            )
            if (min <= 0) return false
            val rec = AudioRecord(
                MediaRecorder.AudioSource.MIC, SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, min * 4
            )
            if (rec.state != AudioRecord.STATE_INITIALIZED) {
                try { rec.release() } catch (_: Exception) {}
                return false
            }
            record = rec
            active = true
            rec.startRecording()
            thread = Thread({ readLoop(rec) }, "camdroid-audio").apply {
                isDaemon = true
                start()
            }
            Log.log("audio", "capture started (${SAMPLE_RATE} Hz mono PCM16)")
            true
        } catch (e: SecurityException) {
            Log.log("audio", "microphone permission denied")
            stop()
            false
        } catch (e: Exception) {
            Log.log("audio", "start failed: ${e.message}")
            stop()
            false
        }
    }

    private fun readLoop(rec: AudioRecord) {
        val buf = ByteArray(2048)
        while (active) {
            val n = try { rec.read(buf, 0, buf.size) } catch (_: Exception) { -1 }
            if (n < 0) break
            if (n == 0) continue
            val chunk = buf.copyOf(n)
            lock.withLock {
                latest = chunk
                counter++
                cond.signalAll()
            }
        }
    }

    fun awaitChunk(lastId: Long, timeoutMs: Long): ByteArray? = lock.withLock {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (counter <= lastId) {
            if (!active) return null
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0) return null
            cond.await(remaining, TimeUnit.MILLISECONDS)
        }
        latest
    }

    fun chunkId(): Long = lock.withLock { counter }

    fun stop() {
        active = false
        try { record?.stop() } catch (_: Exception) {}
        try { record?.release() } catch (_: Exception) {}
        record = null
        try { thread?.join(300) } catch (_: Exception) {}
        thread = null
        lock.withLock {
            latest = null
            cond.signalAll()
        }
    }

    companion object {
        const val SAMPLE_RATE = 16000

        /** 44-byte WAV header with a streaming (max) data size. */
        fun wavHeader(): ByteArray {
            val dataSize = 0x7FFFFFFF
            val channels = 1
            val bits = 16
            val byteRate = SAMPLE_RATE * channels * bits / 8
            val blockAlign = channels * bits / 8
            val h = ByteArray(44)
            fun putInt(off: Int, v: Int) {
                h[off] = (v and 0xFF).toByte()
                h[off + 1] = ((v shr 8) and 0xFF).toByte()
                h[off + 2] = ((v shr 16) and 0xFF).toByte()
                h[off + 3] = ((v shr 24) and 0xFF).toByte()
            }
            fun putShort(off: Int, v: Int) {
                h[off] = (v and 0xFF).toByte()
                h[off + 1] = ((v shr 8) and 0xFF).toByte()
            }
            "RIFF".toByteArray(Charsets.US_ASCII).copyInto(h, 0)
            putInt(4, dataSize + 36)
            "WAVE".toByteArray(Charsets.US_ASCII).copyInto(h, 8)
            "fmt ".toByteArray(Charsets.US_ASCII).copyInto(h, 12)
            putInt(16, 16)
            putShort(20, 1) // PCM
            putShort(22, channels)
            putInt(24, SAMPLE_RATE)
            putInt(28, byteRate)
            putShort(32, blockAlign)
            putShort(34, bits)
            "data".toByteArray(Charsets.US_ASCII).copyInto(h, 36)
            putInt(40, dataSize)
            return h
        }
    }
}