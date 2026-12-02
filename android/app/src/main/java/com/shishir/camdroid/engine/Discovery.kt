package com.shishir.camdroid.engine

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.shishir.camdroid.util.Net

/**
 * Registers _camdroid._tcp. so the Windows app discovers the phone automatically.
 *
 * Reliability model (v1.3.1):
 *  - Register ONCE and keep the registration alive. Periodic unregister/register
 *    churn made the record disappear on Android 10 (frequent capability changes).
 *  - A health check re-registers only when the registration is actually missing.
 *  - Re-register only when the Wi-Fi IP really changes or the network returns.
 */
class Discovery(private val context: Context) {

    private val nsd = context.getSystemService(NsdManager::class.java)
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var listener: NsdManager.RegistrationListener? = null
    @Volatile private var registered = false
    @Volatile private var registering = false
    private var port = 0
    private var retries = 0
    private var lastIp: String? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var active = false

    private val healthRunnable = object : Runnable {
        override fun run() {
            if (!active) return
            if (!registered && !registering) doRegister()
            handler.postDelayed(this, HEALTH_MS)
        }
    }

    fun register(port: Int) {
        this.port = port
        active = true
        retries = 0
        lastIp = Net.lanIp()
        doRegister()
        handler.removeCallbacks(healthRunnable)
        handler.postDelayed(healthRunnable, HEALTH_MS)
        watchNetwork()
    }

    private fun watchNetwork() {
        if (networkCallback != null) return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handler.postDelayed({ if (active) maybeReregister() }, 1200)
            }

            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                // Fires very often on Android 10 (signal strength, validation…).
                // Only act when the actual IP changed — never cancel pending work.
                handler.postDelayed({ if (active) maybeReregister() }, 800)
            }

            override fun onLost(network: Network) {
                registered = false
            }
        }
        try {
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            cm.registerNetworkCallback(req, cb)
            networkCallback = cb
        } catch (_: Exception) {}
    }

    /** Re-register only if the IP changed or the registration is gone. */
    private fun maybeReregister() {
        if (!active) return
        val ip = Net.lanIp()
        if (ip != lastIp) {
            lastIp = ip
            reregister()
        } else if (!registered && !registering) {
            doRegister()
        }
    }

    private var reregisterPending = false
    private val reregisterFallback = Runnable {
        if (reregisterPending) {
            reregisterPending = false
            if (active) doRegister()
        }
    }

    private fun reregister() {
        if (!active) return
        val old = listener
        listener = null
        registered = false
        registering = false
        if (old != null) {
            // Wait for the system to release the old record before re-adding.
            reregisterPending = true
            handler.removeCallbacks(reregisterFallback)
            handler.postDelayed(reregisterFallback, 2000)
            try { nsd.unregisterService(old) } catch (_: Exception) {
                reregisterPending = false
                handler.removeCallbacks(reregisterFallback)
                doRegister()
            }
        } else {
            doRegister()
        }
    }

    private fun doRegister() {
        if (!active || port == 0 || registering) return
        registering = true
        val name = "CamDroid-${Build.MODEL}".replace(Regex("[^A-Za-z0-9-]"), "-").take(60)
        val info = NsdServiceInfo().apply {
            serviceName = name
            serviceType = "_camdroid._tcp."
            this.port = port
        }
        val l = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
                registered = true
                registering = false
                retries = 0
                lastIp = Net.lanIp()
            }

            override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                registered = false
                registering = false
                if (active && retries < 5) {
                    retries++
                    handler.postDelayed({ if (active && !registered) doRegister() }, 1500L * retries)
                }
                // Beyond the backoff budget the health check keeps retrying.
            }

            override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
                registered = false
                registering = false
                if (reregisterPending) {
                    reregisterPending = false
                    handler.removeCallbacks(reregisterFallback)
                    if (active) handler.post { doRegister() }
                }
            }

            override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                if (reregisterPending) {
                    reregisterPending = false
                    handler.removeCallbacks(reregisterFallback)
                    if (active) handler.post { doRegister() }
                }
            }
        }
        listener = l
        try {
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, l)
        } catch (_: Exception) {
            registering = false
            if (active && retries < 5) {
                retries++
                handler.postDelayed({ if (active && !registered) doRegister() }, 1500L * retries)
            }
        }
    }

    fun unregister() {
        active = false
        reregisterPending = false
        handler.removeCallbacksAndMessages(null)
        try {
            networkCallback?.let { cm.unregisterNetworkCallback(it) }
        } catch (_: Exception) {}
        networkCallback = null
        try {
            listener?.let { nsd.unregisterService(it) }
        } catch (_: Exception) {}
        listener = null
        registered = false
        registering = false
    }

    companion object {
        private const val HEALTH_MS = 10_000L
    }
}