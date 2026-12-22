package org.holon.deck

import android.app.Application
import android.os.Build
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * An Android older than 7.1 does not know the authority most of the web's
 * certificates now come from. Its list of authorities was sealed before Let's
 * Encrypt had roots of its own (ISRG Root X1 and X2), and the older authority
 * that used to vouch for them has expired. Left at that, an old phone cannot
 * open a large share of https addresses: pages for `web_fetch`, and any model
 * server that sits behind such a certificate.
 *
 * So the app carries those two roots (`res/raw/isrg_roots.pem`, taken from a
 * current system's own list of authorities) and trusts them beside the
 * device's. On Android 7.0 that is said in `res/xml/network.xml`. Before 7.0
 * there is no such file to say it in, and it is done here, for every request
 * the engine makes. Nothing the device already trusts is taken away, and which
 * name a certificate must carry is checked as it always was.
 */
object OldTrust {
    fun install(app: Application) {
        if (Build.VERSION.SDK_INT >= 24) return
        try {
            val device = managerOf(null)
            val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null, null) }
            app.resources.openRawResource(R.raw.isrg_roots).use { pem ->
                for ((i, root) in CertificateFactory.getInstance("X.509").generateCertificates(pem).withIndex()) store.setCertificateEntry("isrg-$i", root)
            }
            val carried = managerOf(store)
            val both = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<X509Certificate>, type: String) = device.checkClientTrusted(chain, type)
                override fun checkServerTrusted(chain: Array<X509Certificate>, type: String) {
                    try { device.checkServerTrusted(chain, type) } catch (e: CertificateException) { carried.checkServerTrusted(chain, type) }
                }
                override fun getAcceptedIssuers(): Array<X509Certificate> = device.acceptedIssuers + carried.acceptedIssuers
            }
            val context = SSLContext.getInstance("TLS")
            context.init(null, arrayOf<TrustManager>(both), null)
            HttpsURLConnection.setDefaultSSLSocketFactory(context.socketFactory)
        } catch (e: Exception) {
            // The device's own list stands, as it would have without this.
        }
    }

    private fun managerOf(store: KeyStore?): X509TrustManager {
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        factory.init(store)
        return factory.trustManagers.first { it is X509TrustManager } as X509TrustManager
    }
}
