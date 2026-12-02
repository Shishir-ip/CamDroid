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

/**
 * Registers _camdroid._tcp. so the Windows app discovers the phone automatically.
 *
 * Reliability: NSD registrations silently die when Wi-Fi reconnects, the IP
 * changes, or the router drops multicast state. We therefore:
 *  - re-register whenever the network changes (ConnectivityManager callback),
 *  - refresh the announcement periodically so it never goes stale,
 *  - retry failed registrations with backoff.
 */
class Discovery(private val context: Context) {

    private val nsd = context.getSystemService(NsdManager::class.java)
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var listener: NsdManager.RegistrationListener? = null
    private var registered = false
    private var port = 0
    private var retries = 0
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var active = false

    private val refreshRunnable = object : Runnable {
        override fun run() {
            if (!active) return
            // Re-announce periodically; keeps the record fresh on routers that
            // expire multicast group state or after Doze bursts.
            reregister()
            handler.postDelayed(this, REFRESH_MS)
        }
    }

    fun register(port: Int) {
        this.port = port
        active = true
        retries = 0
        doRegister()
        handler.removeCallbacks(refreshRunnable)
        handler.postDelayed(refreshRunnable, REFRESH_MS)
        watchNetwork()
    }

    private fun watchNetwork() {
        if (networkCallback != null) return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handler.postDelayed({ if (active) reregister() }, 1200)
            }

            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                // IP / transport changes arrive here; re-announce with the new address.
                handler.removeCallbacksAndMessages(null)
                handler.postDelayed({ if (active) reregister() }, 800)
                handler.postDelayed(refreshRunnable, REFRESH_MS)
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

    private fun reregister() {
        if (!active) return
        val old = listener
        listener = null
        registered = false
        if (old != null) {
            try { nsd.unregisterService(old) } catch (_: Exception) {}
        }
        // Small gap so the system releases the old record before re-adding.
        handler.postDelayed({ if (active) doRegister() }, 250)
    }

    private fun doRegister() {
        if (!active || port == 0) return
        val name = "CamDroid-${Build.MODEL}".replace(Regex("[^A-Za-z0-9-]"), "-").take(60)
        val info = NsdServiceInfo().apply {
            serviceName = name
            serviceType = "_camdroid._tcp."
            this.port = port
        }
        val l = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
                registered = true
                retries = 0
            }

            override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                registered = false
                if (active && retries < 6) {
                    retries++
                    handler.postDelayed({ if (active) doRegister() }, 1500L * retries)
                }
            }

            override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
                registered = false
            }

            override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
        }
        listener = l
        try {
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, l)
        } catch (_: Exception) {
            if (active && retries < 6) {
                retries++
                handler.postDelayed({ if (active) doRegister() }, 1500L * retries)
            }
        }
    }

    fun unregister() {
        active = false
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
    }

    companion object {
        private const val REFRESH_MS = 45_000L
    }
}