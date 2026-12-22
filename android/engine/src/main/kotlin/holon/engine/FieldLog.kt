package holon.engine

import java.time.OffsetDateTime
import java.time.Instant

/** A deliberately narrow interchange format. Never normalise the source rows. */
object FieldLog {
    const val header = "observed_at,pack,charge_percent"
    const val limit = 524288
    data class Preview(val source: ByteArray, val output: ByteArray, val prior: Int, val row: String) {
        fun verify(before: ByteArray, after: ByteArray) = before.contentEquals(source) && after.contentEquals(output)
    }

    fun preview(source: ByteArray, timestamp: String, pack: String, charge: String): Preview {
        require(source.size <= limit) { "Choose a file under 512 KiB." }
        val original = source.toString(Charsets.UTF_8)
        require(original.toByteArray().contentEquals(source)) { "Use UTF-8." }
        val lines = original.replace("\r\n", "\n").removeSuffix("\n").split('\n')
        require(lines.first() == header && lines.size <= 10000) { "Expected $header and fewer than 10,000 rows." }
        val seen = HashSet<Pair<Instant,String>>()
        fun validate(values: List<String>) {
            require(values.size == 3 && values[1].matches(Regex("[0-9]{2}")) &&
                values[2].matches(Regex("0|[1-9][0-9]?|100"))) { "Use a two-digit pack and a whole percent from 0 to 100." }
            require(values[0].matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(Z|[+-][0-9]{2}:[0-9]{2})"))) { "Use ISO time with seconds and a zone." }
            val time = runCatching { OffsetDateTime.parse(values[0]).toInstant() }.getOrNull()
            require(time != null && seen.add(time to values[1])) { "Invalid date or repeated observation." }
        }
        lines.drop(1).forEach { validate(it.split(',')) }
        validate(listOf(timestamp,pack,charge))
        val row = "$timestamp,$pack,$charge"
        val end = if ("\r\n" in original) "\r\n" else "\n"
        val output = source + ((if (original.endsWith("\n")) "" else end) + row + end).toByteArray()
        require(output.size <= limit) { "Start a new log." }
        return Preview(source,output,lines.size-1,row)
    }

    fun practice(): Preview {
        val source = (header + "\n" + (1..18).joinToString("") {
            "2026-01-01T00:" + it.toString().padStart(2,'0') + ":00Z,01,80\n"
        }).toByteArray()
        return preview(source,"2026-01-01T00:19:00Z","07","78")
    }
}
