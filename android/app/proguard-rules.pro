# NanoHTTPD
-keep class org.nanohttpd.** { *; }
-dontwarn org.nanohttpd.**
# CameraX
-keep class androidx.camera.** { *; }
-dontwarn androidx.camera.**
# ZXing
-keep class com.google.zxing.** { *; }
-dontwarn com.google.zxing.**
# Manifest-referenced components
-keep class com.shishir.camdroid.engine.Tile { *; }
-keep class com.shishir.camdroid.engine.PowerReceiver { *; }
-keep class com.shishir.camdroid.engine.CameraService { *; }
-keep class androidx.core.content.FileProvider { *; }