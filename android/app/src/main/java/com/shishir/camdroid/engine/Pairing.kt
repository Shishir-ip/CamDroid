package com.shishir.camdroid.engine

import android.content.Context
import java.security.SecureRandom

/**
 * Protocol v2 pairing. A long random token (QR / PC clients) plus a short
 * 6-digit code (manual entry). USB (loopback via adb forward) is always trusted.
 */
object Pairing {
    private val random = SecureRandom()

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("camdroid", Context.MODE_PRIVATE)

    /** Ensures a token + code exist (generated once, persisted). */
    fun get(ctx: Context) {
        val p = prefs(ctx)
        if (p.getString("token", null).isNullOrEmpty() || p.getString("code", null).isNullOrEmpty()) {
            regenerate(ctx)
        }
    }

    fun regenerate(ctx: Context) {
        val hex = "0123456789abcdef"
        val token = StringBuilder(24)
        repeat(24) { token.append(hex[random.nextInt(16)]) }
        val code = StringBuilder(6)
        repeat(6) { code.append(random.nextInt(10)) }
        prefs(ctx).edit()
            .putString("token", token.toString())
            .putString("code", code.toString())
            .apply()
    }

    fun token(ctx: Context): String {
        get(ctx)
        return prefs(ctx).getString("token", "") ?: ""
    }

    /**
     * Stable identity of this phone (persisted UUID). Lets the PC remember the
     * phone — its pairing token and color/profile settings — even when the
     * Wi-Fi IP or port changes between sessions.
     */
    fun deviceId(ctx: Context): String {
        val p = prefs(ctx)
        var id = p.getString("deviceId", null)
        if (id.isNullOrEmpty()) {
            id = java.util.UUID.randomUUID().toString()
            p.edit().putString("deviceId", id).apply()
        }
        return id
    }

    fun code(ctx: Context): String {
        get(ctx)
        return prefs(ctx).getString("code", "") ?: ""
    }

    fun requirePairing(ctx: Context): Boolean = prefs(ctx).getBoolean("requirePairing", true)

    fun setRequirePairing(ctx: Context, on: Boolean) {
        prefs(ctx).edit().putBoolean("requirePairing", on).apply()
    }

    fun check(ctx: Context, presented: String?): Boolean {
        if (!requirePairing(ctx)) return true
        if (presented.isNullOrEmpty()) return false
        get(ctx)
        return presented == token(ctx) || presented == code(ctx)
    }
}