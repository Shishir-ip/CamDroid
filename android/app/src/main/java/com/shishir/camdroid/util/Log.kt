package com.shishir.camdroid.util

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Small in-memory ring buffer of key events, exportable from Settings. */
object Log {
    private const val MAX = 500
    private val lines = ArrayDeque<String>()
    private val fmt = SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US)

    @Synchronized
    fun log(tag: String, msg: String) {
        lines.addLast("${fmt.format(Date())} $tag: $msg")
        while (lines.size > MAX) lines.removeFirst()
    }

    @Synchronized
    fun dump(): String = lines.joinToString("\n")

    fun deviceInfo(): String = buildString {
        appendLine("Model: ${android.os.Build.MODEL}")
        appendLine("Device: ${android.os.Build.DEVICE}")
        appendLine("Android: ${android.os.Build.VERSION.RELEASE} (SDK ${android.os.Build.VERSION.SDK_INT})")
        appendLine("App: ${com.shishir.camdroid.BuildConfig.VERSION_NAME} (${com.shishir.camdroid.BuildConfig.VERSION_CODE})")
    }

    /** Writes the dump to external files and shares it via FileProvider. */
    fun exportAndShare(context: android.content.Context) {
        try {
            val dir = context.getExternalFilesDir(null) ?: return
            val file = java.io.File(dir, "camdroid-log.txt")
            file.writeText(deviceInfo() + "\n" + dump() + "\n")
            val uri = androidx.core.content.FileProvider.getUriForFile(
                context, "${context.packageName}.fileprovider", file
            )
            val send = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(android.content.Intent.EXTRA_STREAM, uri)
                putExtra(android.content.Intent.EXTRA_SUBJECT, "CamDroid log")
                addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(
                android.content.Intent.createChooser(send, "Share CamDroid log")
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (e: Exception) {
            log("log", "export failed: ${e.message}")
        }
    }
}