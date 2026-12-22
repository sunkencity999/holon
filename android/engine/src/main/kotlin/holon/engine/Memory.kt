package holon.engine

import java.io.File

// What the deck remembers between conversations: one Markdown file per fact,
// with a few lines of front matter — the form PRE keeps its memory in, so a
// folder of these can be carried from one to the other.
//
// Found by words, not by meaning: there is no embedding model on a phone by
// default, and a search that pretends otherwise would be worse than this one.

class Memo(val name: String, val description: String, val type: String, val body: String, val created: String, val file: File)

class Memory(dir: File) {
    private val dir = File(dir, "memory")

    init { this.dir.mkdirs() }

    @Synchronized
    fun all(): List<Memo> = (dir.listFiles() ?: emptyArray()).filter { it.isFile && it.name.endsWith(".md") }
        .mapNotNull(::read).sortedBy { it.name }

    private fun read(file: File): Memo? {
        val text = Files.readText(file) ?: return null
        val slug = file.name.removeSuffix(".md")
        if (!text.startsWith("---")) return Memo(slug, "", "note", text.trim(), "", file)
        val end = text.indexOf("\n---", 3)
        if (end < 0) return Memo(slug, "", "note", text.trim(), "", file)
        val head = HashMap<String, String>()
        for (line in text.substring(3, end).lines()) {
            val at = line.indexOf(':')
            if (at > 0) head[line.substring(0, at).trim()] = line.substring(at + 1).trim().trim('"')
        }
        val body = text.substring(end + 4).trim()
        return Memo(head["name"] ?: slug, head["description"] ?: "", head["type"] ?: "note", body, head["created"] ?: "", file)
    }

    /** Keep a fact under [name]; a fact already kept under it is replaced. Returns the name it was kept under. */
    @Synchronized
    fun save(name: String, description: String, body: String, type: String = "note"): String {
        val slug = slug(name)
        if (slug.isEmpty()) throw Refused("a memory needs a name made of letters or digits")
        val oneLine = { s: String -> s.replace(Regex("[\\r\\n]+"), " ").trim() }
        val text = "---\nname: $slug\ndescription: ${oneLine(description)}\ntype: ${slug(type).ifEmpty { "note" }}\n" +
            "created: ${Clock.stamp(System.currentTimeMillis())}\n---\n\n${body.trim()}\n"
        Files.writeText(File(dir, "$slug.md"), text)
        return slug
    }

    @Synchronized
    fun delete(name: String): Boolean {
        val slug = slug(name)
        return slug.isNotEmpty() && File(dir, "$slug.md").let { it.isFile && it.delete() }
    }

    fun get(name: String): Memo? = slug(name).takeIf { it.isNotEmpty() }?.let { File(dir, "$it.md") }?.takeIf { it.isFile }?.let(::read)

    /** The memories that hold the most of the query's words, best first. */
    fun search(query: String, limit: Int = 6): List<Memo> {
        val words = WORD.findAll(query.lowercase()).map { it.value }.filter { it.length > 2 && it !in STOP }.toSet()
        if (words.isEmpty()) return emptyList()
        return all().map { memo ->
            val head = (memo.name.replace('-', ' ') + " " + memo.description).lowercase()
            val body = memo.body.lowercase()
            val score = words.sumOf { w -> (if (head.contains(w)) 3 else 0) + (if (body.contains(w)) 1 else 0) }
            memo to score
        }.filter { it.second > 0 }.sortedByDescending { it.second }.take(limit).map { it.first }
    }

    /** The list a mind is shown at the start of a turn: names and what each is about. */
    fun index(limit: Int = 40): String {
        val memos = all()
        if (memos.isEmpty()) return ""
        val lines = memos.take(limit).map { "- ${it.name}: ${it.description.ifBlank { it.body.lineSequence().firstOrNull().orEmpty() }.take(140)}" }
        return lines.joinToString("\n") + (if (memos.size > limit) "\n- (and ${memos.size - limit} more: use memory_search)" else "")
    }

    companion object {
        private val WORD = Regex("[\\p{L}\\p{N}]+")
        private val STOP = setOf("the", "and", "for", "with", "that", "this", "what", "who", "how", "are", "was", "about", "from", "you", "your")
        fun slug(name: String): String = name.lowercase().replace(Regex("[^\\p{L}\\p{N}]+"), "-").trim('-').take(60)
    }
}
