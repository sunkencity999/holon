package holon.engine

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

// A small HTTP/1.1 server with WebSockets, on the loopback address only.
//
// It serves one page and its few routes to one window on the same device, so
// it is written for that: a thread for each connection, one request on each
// (the answer says "Connection: close"), bodies read whole and capped. It is
// not a web server for the world, and it never listens on anything but
// 127.0.0.1.

class Request(
    val method: String,
    val target: String,
    private val headers: Map<String, String>,
    val body: ByteArray,
) {
    val path: String = target.substringBefore('?')
    val query: Map<String, String> = target.substringAfter('?', "").split('&').filter { it.isNotEmpty() }.associate {
        val k = it.substringBefore('='); val v = it.substringAfter('=', "")
        decode(k) to decode(v)
    }

    /** A header by name, whatever its case; null when the request has none. */
    fun header(name: String): String? = headers[name.lowercase()]

    fun cookie(name: String): String? = (header("cookie") ?: "").split(';').map { it.trim() }
        .firstOrNull { it.startsWith("$name=") }?.substring(name.length + 1)

    companion object {
        private fun decode(s: String) = try { URLDecoder.decode(s, "UTF-8") } catch (e: Exception) { s }
    }
}

class Response(
    val status: Int,
    val type: String,
    val body: ByteArray,
    val headers: Map<String, String> = emptyMap(),
)

/** One open WebSocket: text in through [onText], text out through [send]. */
class WebSocket internal constructor(private val socket: Socket, private val out: OutputStream) {
    @Volatile var onText: (String) -> Unit = {}
    @Volatile var onClose: () -> Unit = {}
    @Volatile var open = true
        private set
    private var begun = false
    private val early = ArrayList<String>()

    /** False when the other side is gone. Never throws. What is sent before the handshake is done goes out right after it. */
    fun send(text: String): Boolean {
        if (!open) return false
        synchronized(early) { if (!begun) { early.add(text); return true } }
        return try { write(0x1, text.toByteArray(Charsets.UTF_8)); true } catch (e: Exception) { shut(); false }
    }

    /** The handshake has been answered: frames may follow. */
    internal fun begin() {
        synchronized(early) {
            begun = true
            for (text in early) try { write(0x1, text.toByteArray(Charsets.UTF_8)) } catch (e: Exception) { shut() }
            early.clear()
        }
    }

    fun close() {
        if (!open) return
        try { write(0x8, byteArrayOf(0x03, 0xE8.toByte())) } catch (e: Exception) { /* already gone */ }
        shut()
    }

    internal fun shut() {
        if (!open) return
        open = false
        try { socket.close() } catch (e: Exception) { /* nothing to do */ }
    }

    @Synchronized
    internal fun write(opcode: Int, payload: ByteArray) {
        val head = ByteArrayOutputStream(10)
        head.write(0x80 or opcode)
        when {
            payload.size < 126 -> head.write(payload.size)
            payload.size < 65536 -> { head.write(126); head.write(payload.size shr 8); head.write(payload.size and 0xFF) }
            else -> { head.write(127); for (shift in 56 downTo 0 step 8) head.write(((payload.size.toLong() shr shift) and 0xFF).toInt()) }
        }
        out.write(head.toByteArray()); out.write(payload); out.flush()
    }
}

interface Site {
    fun answer(req: Request): Response

    /** Called for a WebSocket request. Return null to refuse it; otherwise wire the socket's onText/onClose. */
    fun accept(req: Request, socket: WebSocket): Boolean
}

class Server(private val site: Site, wanted: Int = 0) {
    private val listener = ServerSocket()
    private val pool: ExecutorService = Executors.newCachedThreadPool { run ->
        Thread(run, "holon-net-" + COUNT.incrementAndGet()).apply { isDaemon = true }
    }
    @Volatile private var running = true
    val port: Int

    init {
        listener.reuseAddress = true
        val loopback = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))
        try {
            listener.bind(InetSocketAddress(loopback, wanted), 50)
        } catch (e: Exception) {
            if (wanted == 0) throw e
            listener.bind(InetSocketAddress(loopback, 0), 50)     // the wanted port is taken: any free one
        }
        port = listener.localPort
        Thread({ loop() }, "holon-net-accept").apply { isDaemon = true }.start()
    }

    fun stop() {
        running = false
        try { listener.close() } catch (e: Exception) { /* closing */ }
        pool.shutdownNow()
    }

    private fun loop() {
        while (running) {
            val socket = try { listener.accept() } catch (e: Exception) { if (running) continue else break }
            try { pool.execute { serve(socket) } } catch (e: Exception) { try { socket.close() } catch (x: Exception) { } }
        }
    }

    private fun serve(socket: Socket) {
        var upgraded = false
        try {
            socket.soTimeout = 30_000
            socket.tcpNoDelay = true
            val input = socket.getInputStream().buffered()
            val out = socket.getOutputStream()
            val req = try { read(input) } catch (e: BadRequest) { send(out, plain(e.status, e.message ?: "bad request")); return }
                ?: return
            if ((req.header("upgrade") ?: "").equals("websocket", ignoreCase = true)) {
                val key = req.header("sec-websocket-key")
                if (req.method != "GET" || key.isNullOrBlank()) { send(out, plain(400, "not a WebSocket request")); return }
                val ws = WebSocket(socket, out)
                if (!site.accept(req, ws)) { send(out, plain(403, "holon: this deck answers only to its own window.")); return }
                val accept = Base64.getEncoder().encodeToString(
                    MessageDigest.getInstance("SHA-1").digest((key.trim() + WS_GUID).toByteArray(Charsets.US_ASCII)))
                out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Accept: $accept\r\n\r\n").toByteArray(Charsets.US_ASCII))
                out.flush()
                upgraded = true
                socket.soTimeout = 0
                ws.begin()
                frames(input, ws)
                return
            }
            val res = try { site.answer(req) } catch (e: Exception) { plain(500, "holon: the deck could not answer (${e.javaClass.simpleName})") }
            send(out, res)
        } catch (e: Exception) {
            // A window that went away mid-request; nothing to tell anyone.
        } finally {
            if (!upgraded) try { socket.close() } catch (e: Exception) { }
        }
    }

    private class BadRequest(val status: Int, message: String) : Exception(message)

    private fun read(input: InputStream): Request? {
        val head = ByteArrayOutputStream()
        var matched = 0
        while (matched < 4) {
            val b = input.read()
            if (b < 0) { if (head.size() == 0) return null else throw BadRequest(400, "the request ended early") }
            head.write(b)
            matched = if (b == CRLF2[matched].code) matched + 1 else if (b == '\r'.code) 1 else 0
            if (head.size() > MAX_HEAD) throw BadRequest(431, "the request's headers are too long")
        }
        val lines = head.toString("ISO-8859-1").split("\r\n")
        val first = lines[0].split(' ')
        if (first.size != 3 || !first[2].startsWith("HTTP/1.")) throw BadRequest(400, "not an HTTP request")
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
            val at = line.indexOf(':')
            if (at > 0) headers[line.substring(0, at).trim().lowercase()] = line.substring(at + 1).trim()
        }
        var body = ByteArray(0)
        val method = first[0].uppercase()
        val stated = headers["content-length"]
        if (stated != null) {
            val length = stated.toLongOrNull() ?: throw BadRequest(400, "a Content-Length is a number")
            if (length < 0 || length > MAX_BODY) throw BadRequest(413, "that is more than this deck will take in one request")
            body = ByteArray(length.toInt())
            var got = 0
            while (got < body.size) {
                val n = input.read(body, got, body.size - got)
                if (n < 0) throw BadRequest(400, "the request ended early")
                got += n
            }
        } else if (method == "POST" || method == "PUT") {
            throw BadRequest(411, "a Content-Length is required")
        }
        return Request(method, first[1], headers, body)
    }

    private fun send(out: OutputStream, res: Response) {
        val head = StringBuilder("HTTP/1.1 ${res.status} ${REASON[res.status] ?: "OK"}\r\n")
        head.append("Content-Type: ${res.type}\r\nContent-Length: ${res.body.size}\r\nConnection: close\r\n")
        for ((k, v) in res.headers) head.append(k).append(": ").append(v.replace("\r", "").replace("\n", "")).append("\r\n")
        head.append("\r\n")
        out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
        out.write(res.body)
        out.flush()
    }

    private fun frames(input: InputStream, ws: WebSocket) {
        val message = ByteArrayOutputStream()
        var kind = 0
        try {
            while (ws.open) {
                val b0 = input.read(); val b1 = input.read()
                if (b0 < 0 || b1 < 0) break
                val fin = b0 and 0x80 != 0
                val opcode = b0 and 0x0F
                var length = (b1 and 0x7F).toLong()
                if (length == 126L) length = ((need(input) shl 8) or need(input)).toLong()
                else if (length == 127L) { length = 0; repeat(8) { length = (length shl 8) or need(input).toLong() } }
                if (b1 and 0x80 == 0 || length < 0 || length > MAX_MESSAGE) break   // a browser always masks; nothing sane is this long
                val mask = ByteArray(4) { need(input).toByte() }
                val payload = ByteArray(length.toInt())
                var got = 0
                while (got < payload.size) {
                    val n = input.read(payload, got, payload.size - got)
                    if (n < 0) throw EOFException()
                    got += n
                }
                for (i in payload.indices) payload[i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()
                when (opcode) {
                    0x8 -> { try { ws.write(0x8, payload.copyOf(minOf(payload.size, 2))) } catch (e: Exception) { }; break }
                    0x9 -> ws.write(0xA, payload)
                    0xA -> { }
                    0x0, 0x1, 0x2 -> {
                        if (opcode != 0) { kind = opcode; message.reset() }
                        if (message.size() + payload.size > MAX_MESSAGE) break
                        message.write(payload)
                        if (fin) {
                            if (kind == 0x1) {
                                val text = message.toString("UTF-8")
                                try { ws.onText(text) } catch (e: Exception) { /* one bad message does not end the link */ }
                            }
                            message.reset()
                        }
                    }
                    else -> break
                }
            }
        } catch (e: SocketException) {
        } catch (e: EOFException) {
        } catch (e: Exception) {
        } finally {
            ws.shut()
            try { ws.onClose() } catch (e: Exception) { }
        }
    }

    private fun need(input: InputStream): Int { val b = input.read(); if (b < 0) throw EOFException(); return b }

    companion object {
        private val COUNT = AtomicInteger()
        private const val CRLF2 = "\r\n\r\n"
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val MAX_HEAD = 32 * 1024
        const val MAX_BODY = 8L * 1024 * 1024
        private const val MAX_MESSAGE = 2L * 1024 * 1024
        private val REASON = mapOf(200 to "OK", 204 to "No Content", 302 to "Found", 400 to "Bad Request", 403 to "Forbidden",
            404 to "Not Found", 405 to "Method Not Allowed", 409 to "Conflict", 411 to "Length Required",
            413 to "Payload Too Large", 415 to "Unsupported Media Type", 431 to "Request Header Fields Too Large",
            500 to "Internal Server Error", 502 to "Bad Gateway", 503 to "Service Unavailable")

        fun plain(status: Int, text: String) = Response(status, "text/plain; charset=utf-8", (text + "\n").toByteArray(Charsets.UTF_8))
    }
}
