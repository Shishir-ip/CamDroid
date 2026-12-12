package com.shishir.camdroid.util

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.shishir.camdroid.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

data class UpdateInfo(val version: String, val url: String, val notes: String, val size: Long)

/** In-app download progress so the user sees the download before the installer. */
data class UpdateDownloadState(
    val active: Boolean = false,
    val percent: Int = 0,
    val failed: Boolean = false
)

object Update {

    @Volatile private var pendingInstall: File? = null

    val downloadState = kotlinx.coroutines.flow.MutableStateFlow(UpdateDownloadState())
    private val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main)

    /** Latest GitHub release if newer than the installed version, else null. */
    suspend fun check(): UpdateInfo? = withContext(Dispatchers.IO) {
        try {
            val conn = URL("https://api.github.com/repos/Shishir-ip/CamDroid/releases/latest")
                .openConnection() as HttpURLConnection
            conn.setRequestProperty("User-Agent", "CamDroid-Android/${BuildConfig.VERSION_NAME}")
            conn.connectTimeout = 8000
            conn.readTimeout = 8000
            if (conn.responseCode != 200) {
                conn.disconnect()
                return@withContext null
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            conn.disconnect()
            val json = JSONObject(body)
            val tag = json.optString("tag_name").removePrefix("v")
            if (tag.isEmpty() || !isNewer(tag, BuildConfig.VERSION_NAME)) return@withContext null
            var url: String? = null
            var size = 0L
            val assets = json.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val a = assets.getJSONObject(i)
                    if (a.optString("name") == "CamDroid.apk") {
                        url = a.optString("browser_download_url")
                        size = a.optLong("size")
                        break
                    }
                }
                if (url.isNullOrEmpty()) {
                    for (i in 0 until assets.length()) {
                        val a = assets.getJSONObject(i)
                        if (a.optString("name").endsWith(".apk")) {
                            url = a.optString("browser_download_url")
                            size = a.optLong("size")
                            break
                        }
                    }
                }
            }
            if (url.isNullOrEmpty()) null
            else UpdateInfo(tag, url, json.optString("body"), size)
        } catch (_: Exception) {
            null
        }
    }

    fun isNewer(remote: String, local: String): Boolean {
        val r = remote.split(".").map { it.toIntOrNull() ?: 0 }
        val l = local.split(".").map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(r.size, l.size)) {
            val a = r.getOrElse(i) { 0 }
            val b = l.getOrElse(i) { 0 }
            if (a != b) return a > b
        }
        return false
    }

    /** Downloads the APK via DownloadManager with in-app progress, then installs. */
    fun downloadAndInstall(context: Context, info: UpdateInfo) {
        try {
            val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return
            val file = File(dir, "CamDroid-update.apk")
            if (file.exists()) file.delete()
            val dm = context.getSystemService(DownloadManager::class.java)
            val req = DownloadManager.Request(Uri.parse(info.url))
                .setTitle("CamDroid ${info.version}")
                .setDescription("Downloading update")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(true)
                .setDestinationUri(Uri.fromFile(file))
            val id = dm.enqueue(req)
            Log.log("update", "downloading ${info.version} (id $id)")
            downloadState.value = UpdateDownloadState(active = true, percent = 0)
            // Poll progress so the UI shows a real percentage while downloading.
            scope.launch {
                while (downloadState.value.active) {
                    val q = DownloadManager.Query().setFilterById(id)
                    var done = false
                    try {
                        dm.query(q)?.use { c ->
                            if (c.moveToFirst()) {
                                val status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                                val soFar = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                                val total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                                when (status) {
                                    DownloadManager.STATUS_SUCCESSFUL -> {
                                        downloadState.value = UpdateDownloadState(active = false, percent = 100)
                                        done = true
                                    }
                                    DownloadManager.STATUS_FAILED -> {
                                        downloadState.value = UpdateDownloadState(active = false, failed = true)
                                        Log.log("update", "download failed (status $status)")
                                        done = true
                                    }
                                    else -> {
                                        val pct = if (total > 0) ((soFar * 100) / total).toInt().coerceIn(0, 99) else 0
                                        downloadState.value = UpdateDownloadState(active = true, percent = pct)
                                    }
                                }
                            }
                        }
                    } catch (_: Exception) {}
                    if (done) break
                    kotlinx.coroutines.delay(400)
                }
            }
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(c: Context, i: Intent) {
                    val doneId = i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1)
                    if (doneId != id) return
                    try { c.unregisterReceiver(this) } catch (_: Exception) {}
                    downloadState.value = UpdateDownloadState(active = false, percent = 100)
                    if (file.exists() && file.length() > 0) {
                        installApk(c, file)
                    } else {
                        downloadState.value = UpdateDownloadState(active = false, failed = true)
                        Log.log("update", "download failed or empty file")
                    }
                }
            }
            ContextCompat.registerReceiver(
                context, receiver,
                IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
                ContextCompat.RECEIVER_EXPORTED
            )
        } catch (e: Exception) {
            downloadState.value = UpdateDownloadState(active = false, failed = true)
            Log.log("update", "download failed: ${e.message}")
        }
    }

    private fun installApk(context: Context, file: File) {
        if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
            pendingInstall = file
            try {
                context.startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${context.packageName}")
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (e: Exception) {
                Log.log("update", "cannot open unknown-sources settings: ${e.message}")
            }
            return
        }
        launchInstall(context, file)
    }

    /** Called on ON_RESUME: finish an install that waited for the unknown-apps permission. */
    fun resumePendingInstall(context: Context) {
        val f = pendingInstall ?: return
        if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) return
        pendingInstall = null
        launchInstall(context, f)
    }

    private fun launchInstall(context: Context, file: File) {
        try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            Log.log("update", "install launched for ${file.name}")
        } catch (e: Exception) {
            Log.log("update", "install failed: ${e.message}")
        }
    }
}