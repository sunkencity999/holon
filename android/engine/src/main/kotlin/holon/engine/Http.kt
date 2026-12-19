package holon.engine

import kotlinx.serialization.json.JsonElement
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

// Requests going out: to the mind, to the web. Plain HttpURLConnection — it is
// on every JVM and every Android — with the one thing it lacks added: a
// request in flight is dropped the moment its turn is stopped.

class Reply(val status: Int, val body: ByteArray, private val headers: Map<String, String>, val url: String) {
    fun text(): String = body.toString(Charsets.UTF_8)
    fun header(name: String): String? = headers[name.lowercase()]
    val ok: Boolean get() = status in 200..299
}

/** A server said no, or did not answer. The message is fit to show a person. */
class HttpError(message: String, val status: Int = 0) : Exception(message)

object Http {
    const val AGENT = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

    private fun open(url: String, method: String, headers: Map<String, String>, connectMs: Int, readMs: Int): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = connectMs
        conn.readTimeout = readMs
        conn.instanceFollowRedirects = false
        conn.useCaches = false
        for ((k, v) in headers) conn.setRequestProperty(k, v)
        return conn
    }

    private fun headersOf(conn: HttpURLConnection): Map<String, String> {
        val out = HashMap<String, String>()
        for ((k, v) in conn.headerFields) if (k != null && v.isNotEmpty()) out[k.lowercase()] = v.last()
        return out
    }

    /** One request, the answer read whole (capped). Throws [HttpError] only when nothing answered. */
    fun call(
        url: String, method: String = "GET", headers: Map<String, String> = emptyMap(), body: ByteArray? = null,
        timeoutMs: Int = 15_000, abort: Abort? = null, cap: Int = 6 * 1024 * 1024,
    ): Reply {
        val conn = try { open(url, method, headers, minOf(timeoutMs, 10_000), timeoutMs) } catch (e: Exception) { throw HttpError("that is not an address this deck can reach") }
        val unhook = abort?.hook { try { conn.disconnect() } catch (e: Exception) { } }
        try {
            if (body != null) {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(body.size)
                conn.outputStream.use { it.write(body) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { s ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(16384)
                while (out.size() < cap) {
                    val n = s.read(buf, 0, minOf(buf.size, cap - out.size()))
                    if (n < 0) break
                    out.write(buf, 0, n)
                }
                out.toByteArray()
            } ?: ByteArray(0)
            return Reply(status, bytes, headersOf(conn), conn.url.toString())
        } catch (e: Exception) {
            if (abort?.on == true) throw HttpError("stopped")
            throw HttpError(reason(e, url))
        } finally {
            unhook?.invoke()
            try { conn.disconnect() } catch (e: Exception) { }
        }
    }

    fun getJson(url: String, headers: Map<String, String> = emptyMap(), timeoutMs: Int = 4000): JsonElement? = try {
        call(url, "GET", headers, timeoutMs = timeoutMs).takeIf { it.ok }?.let { parseJson(it.text()) }
    } catch (e: HttpError) { null }

    /**
     * A POST whose answer arrives line by line (server-sent events, or a line of
     * JSON at a time). [onLine] gets each line; returning false ends the reading.
     * Throws [HttpError] with the server's own words when it refuses.
     */
    fun lines(
        url: String, headers: Map<String, String>, body: JsonElement, abort: Abort,
        readMs: Int = 600_000, onLine: (String) -> Boolean,
    ) {
        val bytes = body.compact().toByteArray(Charsets.UTF_8)
        val conn = try { open(url, "POST", headers + mapOf("Content-Type" to "application/json"), 15_000, readMs) }
        catch (e: Exception) { throw HttpError("that is not an address this deck can reach") }
        val unhook = abort.hook { try { conn.disconnect() } catch (e: Exception) { } }
        try {
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val status = conn.responseCode
            if (status >= 400) {
                val said = conn.errorStream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: ""
                throw HttpError(errorText(said).ifBlank { "the server answered HTTP $status" }, status)
            }
            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                while (!abort.on) {
                    val line = reader.readLine() ?: break
                    if (!onLine(line)) break
                }
            }
        } catch (e: HttpError) {
            throw e
        } catch (e: Exception) {
            if (abort.on) return
            throw HttpError(reason(e, url))
        } finally {
            unhook()
            try { conn.disconnect() } catch (e: Exception) { }
        }
    }

    /** Why a request failed, in words: which machine, and what happened. */
    private fun reason(e: Exception, url: String): String {
        val host = try { URL(url).host } catch (x: Exception) { "the server" }
        return when (e) {
            is java.net.UnknownHostException -> "no machine answers to the name $host"
            is java.net.ConnectException -> "nothing is listening at $host" + (try { ":" + URL(url).let { if (it.port > 0) it.port else it.defaultPort } } catch (x: Exception) { "" })
            is java.net.SocketTimeoutException -> "$host did not answer in time"
            is javax.net.ssl.SSLException -> "$host could not be reached securely (${e.message ?: "TLS"})"
            else -> "$host could not be reached (${e.message ?: e.javaClass.simpleName})"
        }
    }

    /**
     * What a server meant by its error: the message inside {"error": {"message": …}},
     * {"error": "…"} or {"message": …}, unwrapped again when that message is itself
     * JSON (as some engines send it). Otherwise the text, shortened.
     */
    fun errorText(said: String): String {
        var text = said.trim()
        repeat(3) {
            val tree = parseJson(text).obj() ?: return text.take(400)
            val error = tree["error"]
            val inner = error["message"].str() ?: error.str() ?: tree["message"].str() ?: tree["detail"].str()
                ?: return text.take(400)
            text = inner.trim()
        }
        return text.take(400)
    }
}
