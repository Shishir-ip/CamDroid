package com.shishir.camdroid.engine

import androidx.camera.core.ImageProxy
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

/**
 * Decodes a QR code from the camera analyzer's Y plane (no extra camera bind).
 * Downscaled 2x for speed — the PC screen QR is large, so this is plenty.
 * Returns null when no QR is found (the common case, called ~4x/second).
 */
object QrDecode {
    private val reader = QRCodeReader()
    private val hints = mapOf(DecodeHintType.TRY_HARDER to true)

    fun decode(image: ImageProxy): String? {
        return try {
            val w = image.width
            val h = image.height
            val sw = w / 2
            val sh = h / 2
            if (sw < 40 || sh < 40) return null
            val y = image.planes[0]
            val buf = y.buffer
            val stride = y.rowStride
            val data = ByteArray(sw * sh)
            val row = ByteArray(stride)
            var pos = 0
            for (r in 0 until sh) {
                buf.position(r * 2 * stride)
                val toRead = minOf(stride, buf.remaining())
                if (toRead < w) return null
                buf.get(row, 0, toRead)
                for (c in 0 until sw) data[pos++] = row[c * 2]
            }
            val source = PlanarYUVLuminanceSource(data, sw, sh, 0, 0, sw, sh, false)
            reader.decode(BinaryBitmap(HybridBinarizer(source)), hints).text
        } catch (_: Exception) {
            null
        }
    }
}
