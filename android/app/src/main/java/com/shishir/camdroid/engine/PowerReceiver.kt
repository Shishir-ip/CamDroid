package com.shishir.camdroid.engine

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.shishir.camdroid.util.Log

/**
 * USB auto-start: plugging the phone into the PC starts streaming so the
 * Windows app (adb forward) connects without touching the phone.
 */
class PowerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_POWER_CONNECTED) return
        if (CameraEngine.isRunning()) return
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA)
            != PackageManager.PERMISSION_GRANTED
        ) return
        try {
            CameraService.start(context)
            Log.log("usb", "power connected — auto-starting stream")
        } catch (e: Exception) {
            Log.log("usb", "auto-start failed: ${e.message}")
        }
    }
}