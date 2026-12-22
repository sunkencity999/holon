package holon.engine

import java.io.File
import kotlinx.serialization.json.JsonObject

/** No tool arguments, screen contents, prompts, credentials or replayable approvals. */
class Receipts(dir: File) {
    private val file = File(dir, "receipts.json")
    private val rows = LinkedHashMap<String,JsonObject>()
    init {
        for ((key, value) in Files.readJson(file)) {
            val record = value.obj() ?: continue
            rows[key] = if (record["state"].str() in listOf("dispatching","running"))
                record.with("state" to "unknown") else record
        }
    }
    @Synchronized fun get(id: String) = rows[id]
    @Synchronized fun recent() = rows.values.toList().takeLast(12).reversed()
    @Synchronized fun record(id: String, state: String, effect: String? = null, outcome: String? = null): JsonObject {
        val row = (rows[id] ?: json("id" to id)).with("type" to "holon_receipt", "state" to state,
            "at" to System.currentTimeMillis()).let {
            if (effect == null) it else it.with("effect" to effect, "outcome" to (outcome ?: "unknown"))
        }
        rows.remove(id)
        rows[id] = row
        if (rows.size > 256) rows.remove(rows.keys.first())
        Files.writeText(file,JsonObject(rows).compact())
        return row
    }
}
