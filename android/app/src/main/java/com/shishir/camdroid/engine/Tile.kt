package com.shishir.camdroid.engine

import android.Manifest
import android.content.pm.PackageManager
import android.service.quicksettings.TileService
import androidx.core.content.ContextCompat
import com.shishir.camdroid.util.Log

/** Quick Settings toggle for streaming. */
class Tile : TileService() {

    override fun onClick() {
        if (CameraEngine.isRunning()) {
            CameraService.stop(this)
        } else if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED
        ) {
            try {
                CameraService.start(this)
            } catch (e: Exception) {
                Log.log("tile", "start failed: ${e.message}")
            }
        }
        updateTile()
    }

    override fun onStartListening() {
        updateTile()
    }

    private fun updateTile() {
        val t = qsTile ?: return
        val running = CameraEngine.isRunning()
        t.state = if (running) android.service.quicksettings.Tile.STATE_ACTIVE
        else android.service.quicksettings.Tile.STATE_INACTIVE
        t.label = "CamDroid"
        t.contentDescription = if (running) "CamDroid streaming" else "CamDroid stopped"
        t.updateTile()
    }
}