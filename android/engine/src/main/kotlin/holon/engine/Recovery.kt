package holon.engine

import java.io.*
import java.security.MessageDigest
import java.util.zip.*

/** Local portable data only. No connection settings, sealed keys, jobs, downloads or grants. */
object Recovery {
    const val limit = 16 * 1024 * 1024
    private const val manifest = "holon-v1.sha256"
    fun digest(input: InputStream): String = input.use {
        val sha = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(65536)
        while (true) {
            val n = it.read(buf)
            if (n < 0) break
            sha.update(buf,0,n)
        }
        sha.digest().joinToString("") { b -> (b.toInt() and 255).toString(16).padStart(2,'0') }
    }
    private fun safe(path: String) = path.length <= 256 &&
        path.split('/').all { it !in listOf("",".","..") && it.none { c -> c < ' ' || c == '\\' } } &&
        (path in setOf("deck-settings.json", "studio-v1.json") || path.matches(Regex("sessions/[^/]+\\.jsonl|memory/[^/]+\\.md|workspace/.+")))

    fun read(input: InputStream, max: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            require(out.size()+n <= max) { "File too large." }
            out.write(buf,0,n)
        }
        return out.toByteArray()
    }

    fun collect(root: File): Map<String,ByteArray> {
        val data = sortedMapOf<String,ByteArray>()
        var left = limit
        for (file in root.walkTopDown().filter { it.isFile }) {
            val path = file.relativeTo(root).invariantSeparatorsPath
            if (!safe(path)) continue
            require(file.canonicalFile == File(root.canonicalFile,path) && data.size < 1000)
            data[path] = file.inputStream().use { read(it,left) }
            left -= data.getValue(path).size
        }
        return data
    }
    private fun index(data: Map<String,ByteArray>) = data.toSortedMap().map { (k,v) ->
        digest(v.inputStream()) + "  " + k + "\n"
    }.joinToString("").toByteArray()

    fun write(data: Map<String,ByteArray>, out: OutputStream) {
        ZipOutputStream(out).use { zip ->
            (data + (manifest to index(data))).forEach { (name, bytes) ->
                zip.putNextEntry(ZipEntry(name))
                zip.write(bytes)
                zip.closeEntry()
            }
        }
    }
    fun unpack(input: InputStream): Map<String,ByteArray> {
        val data = sortedMapOf<String,ByteArray>()
        var left = limit
        ZipInputStream(input).use { zip ->
            while (true) {
                val name = zip.nextEntry?.name ?: break
                require((safe(name) || name == manifest) && name !in data && data.size <= 1000)
                val bytes = read(zip,if (name == manifest) 1048576 else left)
                if (name != manifest) left -= bytes.size
                data[name] = bytes
            }
        }
        val original = requireNotNull(data.remove(manifest))
        require(index(data).contentEquals(original))
        return data
    }
    fun restore(root: File, data: Map<String,ByteArray>): Int {
        var added = 0
        for ((name,bytes) in data) {
            val file = File(root,name)
            require(safe(name) && file.canonicalFile == File(root.canonicalFile,name))
            file.parentFile!!.mkdirs()
            if (!file.createNewFile()) continue
            try {
                file.writeBytes(bytes)
                check(file.readBytes().contentEquals(bytes))
                added++
            } catch (e: Exception) { file.delete(); throw e }
        }
        return added
    }
}
