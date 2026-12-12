package com.shishir.camdroid.engine

import android.content.Context
import android.os.Build
import com.shishir.camdroid.util.Log
import com.shishir.camdroid.util.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLDecoder

/**
 * Reverse pairing: the PC app shows a QR (camdroid://pc?ip&port&secret), the
 * phone scans it and posts its own connection details to the PC's temporary
 * pairing server. The PC then connects back automatically — no typing.
 */
object PcPair {
    data class Target(val ips: List<String>, val port: Int, val secret: String)

    fun parse(text: String): Target? {
        if (!text.startsWith("camdroid://pc")) return null
        return try {
            val q = URI(text).rawQuery ?: return null
            val params = q.split("&").associate { part ->
                val kv = part.split("=", limit = 2)
                kv[0] to (if (kv.size > 1) URLDecoder.decode(kv[1], "UTF-8") else "")
            }
            // New QRs carry every PC address (Wi-Fi + hotspot + Ethernet); try
            // them all so pairing works whichever network the phone is on.
            val ips = (params["ips"] ?: params["ip"].orEmpty())
                .split(",").map { it.trim() }.filter { it.isNotEmpty() }.distinct()
            val port = params["port"]?.toIntOrNull() ?: return null
            val secret = params["secret"].orEmpty()
            if (ips.isEmpty() || secret.isEmpty() || port !in 1..65535) null
            else Target(ips, port, secret)
        } catch (_: Exception) {
            null
        }
    }

    /** Posts this phone's ip/port/token to the PC. True when the PC accepted. */
    suspend fun connect(ctx: Context, target: Target): Boolean = withContext(Dispatchers.IO) {
        val body = JSONObject()
            .put("secret", target.secret)
            .put("ip", Net.lanIp())
            .put("port", CameraEngine.state.value.port)
            .put("token", Pairing.token(ctx))
            .put("name", Build.MODEL)
            .toString()
        for (ip in target.ips) {
            try {
                val conn = URL("http://$ip:${target.port}/camdroid-pair")
                    .openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 4000
                conn.readTimeout = 4000
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                val code = conn.responseCode
                val resp = if (code == 200) conn.inputStream.bufferedReader().use { it.readText() } else ""
                conn.disconnect()
                val ok = code == 200 && JSONObject(resp).optBoolean("ok")
                Log.log("pair", "PC pairing ${if (ok) "ok" else "failed"} ($ip:${target.port})")
                if (ok) return@withContext true
            } catch (e: Exception) {
                Log.log("pair", "PC pairing error ($ip): ${e.message}")
            }
        }
        false
    }
}
