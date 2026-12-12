<div align="center">

# CamDroid

**Turn your Android phone into a wireless webcam for Windows — over Wi-Fi or USB.**

Use every camera on your phone (ultra-wide, main, tele, front) as a system-wide virtual camera in **Zoom, Microsoft Teams, Discord, OBS, Chrome, Edge** and any other camera app — with a full color studio, face zoom, background blur and ultra-low-latency streaming.

[![Release](https://img.shields.io/github/v/release/Shishir-ip/CamDroid?style=flat-square&color=2ea44f)](https://github.com/Shishir-ip/CamDroid/releases/latest)
[![License](https://img.shields.io/github/license/Shishir-ip/CamDroid?style=flat-square)](LICENSE)
[![Windows](https://img.shields.io/badge/Windows-10%2F11-0078D6?style=flat-square&logo=windows)](https://github.com/Shishir-ip/CamDroid/releases/latest)
[![Android](https://img.shields.io/badge/Android-9.0%2B-3DDC84?style=flat-square&logo=android)](https://github.com/Shishir-ip/CamDroid/releases/latest)
[![Stars](https://img.shields.io/github/stars/Shishir-ip/CamDroid?style=flat-square)](https://github.com/Shishir-ip/CamDroid/stargazers)
[![Website](https://img.shields.io/website?url=https%3A%2F%2Fshishir-ip.github.io%2FCamDroid%2F&style=flat-square&label=website)](https://shishir-ip.github.io/CamDroid/)

[**Website**](https://shishir-ip.github.io/CamDroid/) · [**Download**](https://github.com/Shishir-ip/CamDroid/releases/latest) · [Features](#features) · [Quick start](#quick-start) · [Screenshots](#screenshots) · [Build from source](#build-from-source) · [FAQ](#faq)

</div>

---

CamDroid is a free, open-source **phone-as-webcam** app: a minimal Android app streams your camera, and a Windows companion app receives it, lets you grade and enhance the video, and outputs it as a real virtual camera that every application can see. No accounts, no cloud, no subscriptions — your video never leaves your local network.

## Features

**Connection**
- 📶 **Wi-Fi** with automatic discovery (mDNS) — open both apps and they find each other
- 🔌 **USB** via ADB — plug in the cable and the Windows app connects automatically
- 🔳 **QR pairing** — the PC shows a QR code; scan it with the phone app and both connect automatically. Works on shared Wi-Fi **and on the laptop's hotspot** (the QR carries every PC address)
- 🔐 **Token-secured pairing** for the wireless stream — only paired PCs can view your camera
- 🔁 Auto-reconnect to your last phone whenever it appears, with connection **diagnostics** that tell you *why* a link failed (Wi-Fi off, different subnet, firewall)
- 🧠 **Remembers your phone** — pair once; stop/start the stream or change Wi-Fi and it reconnects automatically with the same quality, no re-scanning. Your color grading, effects and camera settings are saved per phone and restored on every connect

**Video & camera control (from the PC)**
- 🎥 Every phone lens: ultra-wide, main, telephoto, front
- 🖥️ Resolution presets — **SD, HD, Full HD, QHD, UHD/4K** — matched to what your phone actually supports (never above 4K)
- 📐 Output shapes **16:9, 9:16, 4:3, 3:4, 1:1, 21:9** (or Auto) — the feed is **cropped to fill, never squeezed**; or keep the full feed and fill the gaps with a **blurred background**
- 🖱️ **Scroll to zoom, drag to pan** directly on the live preview — reframe the shot with the mouse
- 🔄 Orientation: **Auto** (follows how you hold the phone), **Portrait**, **Landscape** — works with the screen off
- ⚡ Latency modes: **Normal**, **Minimal** (lowest latency & heat), **Auto** (steps down when the phone heats up or battery is low)
- 🎞️ **Hardware H.264** transport (MediaCodec → GPU WebCodecs decode) — far less bandwidth and heat than MJPEG, with automatic fallback
- 🔍 Zoom, torch, exposure compensation, tap-to-focus, **manual focus slider**, **manual white balance**, **anti-flicker (50/60 Hz)**
- ✂️ **Movable crop / reframing** — drag the crop window anywhere, resize with corner handles, scroll to zoom

**Windows studio**
- 🎨 Color suite: exposure, brightness, contrast, highlights, shadows, whites/blacks, temperature, tint, hue, saturation, vibrance, gamma, sharpness + one-click presets, **saved looks**, **undo/redo**
- 🎚️ **Pro grading**: per-channel **curves**, **LUT import (.cube)**, **skin-tone protection**, low-light enhancement, **waveform/histogram scopes**, before/after **split compare**
- 🧑 Face zoom + **auto-framing** that smoothly follows your face with a dead-zone (no jitter)
- 🌫️ Background blur **or virtual background replacement** (MediaPipe segmentation)
- 🖐️ **Gesture controls** — palm = lock screen, peace = snapshot, thumbs-up = toggle blur
- 🪞 Mirror/rotation, vignette, film grain, composition grid
- ⏺️ **Hardware-accelerated MP4 recording** and PNG snapshots
- 🖼️ **Picture-in-picture** second phone/screen
- ⌨️ **Command palette (Ctrl+K)**, hotkeys, dark/light themes, tray mode, always-on-top, launch at startup
- ⬆️ **In-app update check** with one-click download of the latest release and a live **download-progress bar** (both apps)

**Android**
- 🔒 Real screen-lock button — turn the screen off while the camera keeps streaming (foreground service + wake/Wi-Fi locks)
- 🌑 **AMOLED screen-off mode** — one tap makes the display pure black at minimum brightness (looks off, saves battery on AMOLED) while the stream keeps running; tap anywhere to wake
- 🌡️ Heat management: encoding pauses when nobody is watching; Auto mode reacts to thermal status
- 🔋 Quick Settings tile, auto-start on USB plug-in, battery-optimization exemption helper
- 📱 Simple by design: the phone shows preview, connection info and live status — everything else is controlled from the PC

**Virtual camera output**
- 🪟 **Windows 11**: native Media Foundation virtual camera named **CamDroid** — visible to modern apps (Chrome, Edge, Zoom, Teams, Discord, OBS)
- 🪟 **Windows 10 / legacy apps**: Softcam DirectShow filter fallback
- 🖥️ Output resolution follows your phone stream (and crop) automatically; keeps running when CamDroid is minimized to tray

## Quick start

1. **Install**
   - Windows: download **`CamDroid-Setup-x.y.z.exe`** from [Releases](https://github.com/Shishir-ip/CamDroid/releases/latest) and run it
   - Android: download **`CamDroid-x.y.z-release.apk`** from [Releases](https://github.com/Shishir-ip/CamDroid/releases/latest) and install it (allow install from unknown sources)
2. **Connect** — same Wi-Fi: open both apps, they auto-discover. Or plug in USB (enable USB debugging) — the Windows app connects by itself. Manual IP connect is always available.
3. **Use it** — in the Windows app, open the **Output** tab and enable the virtual camera (one-time admin approval on Windows 11). Then pick **CamDroid** as the camera in Zoom / Teams / OBS / your browser.

> **Windows 11 note:** the first enable registers the virtual-camera DLL (one-time UAC prompt). The camera appears as **CamDroid** in every app's camera list.

## Screenshots

| Windows — Color studio | Windows — Camera controls |
| --- | --- |
| ![Color studio](docs/screenshots/windows-color.png) | ![Camera controls](docs/screenshots/windows-camera.png) |

| Windows — Effects | Windows — Output & virtual camera |
| --- | --- |
| ![Effects](docs/screenshots/windows-effects.png) | ![Output](docs/screenshots/windows-output.png) |

| Windows — Connection | Android — Live stream | Android — Settings |
| --- | --- | --- |
| ![Connection](docs/screenshots/windows-link.png) | ![Android main](docs/screenshots/android-main.png) | ![Android settings](docs/screenshots/android-settings.png) |

## Build from source

**Requirements:** JDK 17+, Android SDK (API 35) · Node.js 20+ · VS 2022 C++ Build Tools + Windows 11 SDK (only to rebuild the virtual-camera DLLs)

```bash
# Android APK
cd android
./gradlew assembleRelease        # Windows: gradlew.bat

# Windows app + installer
cd windows
npm install
node build.mjs                   # renderer bundle
npm run dist                     # NSIS installer
```

Release signing is optional: create `android/keystore.properties` (see `app/build.gradle`) — without it the APK builds unsigned. Vendored binaries and their licenses are documented in [`windows/vendor/README.md`](windows/vendor/README.md).

## How it works

```
Android (CameraX → NV21 → MJPEG or H.264)  ──HTTP──▶  Windows (WebGL pipeline)  ──shared memory──▶  Virtual camera
        ▲                                                    │
        └──────────────── control API (JSON) ◀───────────────┘
```

- The phone encodes camera frames as **MJPEG** (default) or **hardware H.264** and serves them with a control API over HTTP (port 8765).
- The Windows app decodes frames (GPU WebCodecs for H.264), applies GPU color/effects processing, and pushes each processed frame straight into the virtual camera — no extra timers, minimal latency.
- Wi-Fi uses mDNS discovery; USB uses ADB TCP forwarding (not UVC). QR pairing with token authentication protects the wireless stream.

## FAQ

**Is CamDroid a DroidCam / Iriun / Camo alternative?**
Yes — CamDroid is a free, open-source alternative to DroidCam, Iriun Webcam and Camo for using an Android phone as a PC webcam. It adds a full color studio, face zoom, background blur and per-lens selection, with no paid tier.

**Which apps can use CamDroid?**
Any app that accepts a webcam: Zoom, Microsoft Teams, Discord, Skype, OBS Studio, Chrome, Edge, Firefox, Windows Camera, and more. On Windows 11 it uses the native Media Foundation virtual-camera API; on Windows 10 a DirectShow filter covers legacy apps.

**Does it work with the phone screen off / locked?**
Yes. A camera-type foreground service with wake and Wi-Fi locks keeps the camera streaming, and the lock button turns the screen off for real (not a black overlay). There is also an **AMOLED screen-off mode** (moon button on the preview): pure black at minimum brightness that looks and feels off while streaming — tap anywhere to wake. If frames stall, CamDroid re-binds the camera automatically and resumes as soon as the screen wakes. On Realme / OPPO / OnePlus / vivo / Xiaomi phones the OEM battery policy can still freeze the camera with the screen off — open **Settings → Screen-off streaming** in the phone app, allow background running, enable **Auto-launch** for CamDroid, and lock it in the recent-apps screen.

**Why does my phone get warm?**
Continuous camera + encoding is CPU-heavy. Switch the codec to **H.264** (hardware encoder — much cooler), use **Minimal** or **Auto** latency mode, lower the resolution preset, and keep the phone plugged in. Encoding automatically pauses when no viewer is connected.

**What resolution will I get?**
Presets map to the closest size your phone's camera actually supports, capped at 4K. If a phone can't do UHD, it falls back to its best available size — the status always shows the real capture resolution.

**Is my video private?**
Yes. Everything stays on your local network (or the USB cable). No accounts, no cloud, no analytics. The wireless stream uses **QR pairing with token authentication**, so only a PC you've paired can view your camera. For open networks you can still require pairing before anyone connects.

**Does it stream audio too?**
Not currently. Microphone streaming was removed in v1.4.1 because it was unreliable; CamDroid is video-only for now. Use your PC's microphone (or a dedicated mic) in Zoom / Teams / OBS.

**MJPEG or H.264 — which should I use?**
H.264 (Camera tab → Video codec) uses the phone's hardware encoder and your PC's GPU decoder, so it cuts bandwidth and heat dramatically — best on Wi-Fi. MJPEG is the simplest and most compatible. CamDroid falls back to MJPEG automatically if the H.264 link fails.

**How much latency should I expect?**
On a good 5 GHz Wi-Fi or USB connection, typically well under 150 ms end-to-end at 720p. **Minimal** mode trades resolution for the lowest possible latency.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| CamDroid not in the camera list | Enable it in the Output tab; approve the one-time UAC prompt (Windows 11); restart the target app |
| Phone not discovered / "could not reach device" | Make sure the phone's Wi-Fi is on and on the same network. v1.3.1 keeps the discovery record registered continuously (no more drop-outs) and the PC retries with the last known address. Or use USB / manual IP |
| Stopped the stream and can't restart | Fixed in v1.3.1 — the phone's stop button is now a stop/start toggle, with a Start button on the preview |
| Stream flickers / lags / stutters | Fixed in v1.4.1 (frame pacing + H.264 timestamp sync) — update **both** apps to the latest |
| Laggy stream after stop / start on the phone | Fixed in v1.4.2 (viewer-count reset + clean stream shutdown + sticky port) — the PC reconnects within ~2 s at full quality, no re-scan needed |
| Phone preview goes black after rotating / opening settings | Fixed in v1.4.2 — the preview re-binds safely; the stream itself was never affected |
| Color settings reset after reconnecting | Fixed in v1.4.2 — grading, effects and camera settings are saved per phone and restored automatically |
| Laggy stream on the laptop hotspot | Fixed in v1.4.3 (TCP no-delay sockets, hotspot-aware QR with every PC address, proxy bypass for local subnets) — update **both** apps |
| Stream looks squeezed / stretched / square | Fixed in v1.4.3 — the output is cropped to the selected shape (or blur-filled), never squeezed; pick the shape in Effects → Crop & framing |
| 60 fps option stays at 30 fps | Fixed in v1.4.3 — the camera's AE frame-rate range is now set to the selected fps (hardware permitting) |
| Stream freezes when minimized | Fixed in v1.2.0 — update both apps |
| Camera stops when phone locks | Fixed in v1.3.0 (camera foreground-service type on Android 10). On Realme/OPPO/vivo/Xiaomi also allow background running + Auto-launch (phone app → Settings → Screen-off streaming) |
| Low fps / heat | Use Minimal or Auto mode; lower resolution; exempt from battery optimization |
| SmartScreen warning on installer | The installer is unsigned — choose "More info → Run anyway" (verify the SHA-256 on the release page) |

## Roadmap

- macOS / Linux receiver
- Wi-Fi Direct for networks that block mDNS (laptop-hotspot pairing already works via QR)
- Multi-phone switching and dual-camera picture-in-picture
- Play Store listing and winget package

## License & credits

[MIT](LICENSE) © Shishir. Built with Kotlin + Jetpack Compose, CameraX, Electron, React, WebGL and MediaPipe. Virtual-camera components derive from the MIT-licensed [Microsoft Windows-Camera sample](https://github.com/microsoft/Windows-Camera) and [softcam](https://github.com/tshino/softcam); see [`windows/vendor/README.md`](windows/vendor/README.md) for all third-party licenses.

<div align="center">

**If CamDroid is useful to you, please ⭐ star the repo — it helps others find it.**

</div>