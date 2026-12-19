package holon.engine

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

// JSON, as trees. Everything the engine reads from outside itself — a file, a
// page, a model server — is read leniently: a value of the wrong kind is the
// same as no value, never an exception somewhere far from the cause.

private val PRETTY = Json { prettyPrint = true; prettyPrintIndent = " " }

/** The tree in [text], or null when it is not JSON. */
fun parseJson(text: String): JsonElement? = try { Json.parseToJsonElement(text) } catch (e: Exception) { null }

fun JsonElement?.obj(): JsonObject? = this as? JsonObject
fun JsonElement?.arr(): JsonArray? = this as? JsonArray

/** A JSON string's text; null for anything else. */
fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

/** Any scalar as text ("3", "true"); null for null, objects and lists. */
fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content

fun JsonElement?.bool(): Boolean? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
fun JsonElement?.num(): Double? = (this as? JsonPrimitive)?.takeIf { !it.isString && it !is JsonNull }?.doubleOrNull
fun JsonElement?.long(): Long? = (this as? JsonPrimitive)?.takeIf { !it.isString && it !is JsonNull }
    ?.let { it.longOrNull ?: it.doubleOrNull?.toLong() }
fun JsonElement?.int(): Int? = long()?.takeIf { it in Int.MIN_VALUE..Int.MAX_VALUE }?.toInt()

/** `tree["a"]["b"]` on something that may not be an object at any step. */
operator fun JsonElement?.get(key: String): JsonElement? = (this as? JsonObject)?.get(key)

/** A Kotlin value as a tree: strings, numbers, booleans, null, maps, lists, trees. */
fun toJson(value: Any?): JsonElement = when (value) {
    null -> JsonNull
    is JsonElement -> value
    is String -> JsonPrimitive(value)
    is Boolean -> JsonPrimitive(value)
    is Number -> JsonPrimitive(value)
    is Map<*, *> -> JsonObject(value.entries.associate { (k, v) -> k.toString() to toJson(v) })
    is Iterable<*> -> JsonArray(value.map { toJson(it) })
    is Array<*> -> JsonArray(value.map { toJson(it) })
    else -> JsonPrimitive(value.toString())
}

/** An object from pairs, in the order given. A pair whose value is [Skip] is left out. */
fun json(vararg pairs: Pair<String, Any?>): JsonObject {
    val out = LinkedHashMap<String, JsonElement>()
    for ((k, v) in pairs) if (v !== Skip) out[k] = toJson(v)
    return JsonObject(out)
}

/** `"key" to (value ?: Skip)`: say nothing instead of saying null. */
object Skip

fun JsonObject.with(vararg pairs: Pair<String, Any?>): JsonObject {
    val out = LinkedHashMap<String, JsonElement>(this)
    for ((k, v) in pairs) if (v === Skip) out.remove(k) else out[k] = toJson(v)
    return JsonObject(out)
}

fun JsonElement.compact(): String = toString()
fun JsonElement.pretty(): String = PRETTY.encodeToString(JsonElement.serializer(), this)

/** `"</"` cannot appear inside a `<script>`; nothing else in JSON can end one. */
fun JsonElement.forScript(): String = compact().replace("</", "<\\/")
