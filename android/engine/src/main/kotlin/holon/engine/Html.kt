package holon.engine

import java.net.URI

// A web page as words: its title and its readable text, with headings, list
// marks and links kept in Markdown's manner. Written by hand and deliberately
// plain — no page's markup is trusted to be well formed, and nothing here
// executes, fetches or follows anything.

object Html {
    private val DROP = Regex("(?is)<!--.*?-->|<(script|style|noscript|svg|template|iframe|nav|footer|aside)\\b[^>]*>.*?</\\1\\s*>")
    private val DROP_FULL = Regex("(?is)<!--.*?-->|<(script|style|noscript|svg|template|iframe)\\b[^>]*>.*?</\\1\\s*>")
    private val PENDING = Regex("""(?i)\baria-busy\s*=\s*["']?true\b|>\s*(?:loading|please wait)\s*(?:\.{2,}|…)\s*<|<(?:main|div)\b[^>]{0,400}\bid\s*=\s*["'](?:app|root|__next)["'][^>]{0,300}>\s*</""")
    fun pending(html: String): Boolean = html.contains("<script", ignoreCase = true) && PENDING.containsMatchIn(html)

    private val TITLE = Regex("(?is)<title\\b[^>]*>(.*?)</title\\s*>")
    private val TAG = Regex("(?s)<(/?)([a-zA-Z][a-zA-Z0-9]*)\\b([^>]*)>")
    private val HREF = Regex("(?is)\\bhref\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))")
    private val ENTITY = Regex("&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,10});")
    private val NAMED = mapOf("amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ", "mdash" to "—",
        "ndash" to "–", "hellip" to "…", "rsquo" to "’", "lsquo" to "‘", "rdquo" to "”", "ldquo" to "“", "copy" to "©", "reg" to "®",
        "trade" to "™", "middot" to "·", "bull" to "•", "laquo" to "«", "raquo" to "»", "euro" to "€", "pound" to "£", "deg" to "°",
        "times" to "×", "rarr" to "→", "larr" to "←", "shy" to "", "zwnj" to "", "thinsp" to " ", "ensp" to " ", "emsp" to " ")
    private val BLOCK = setOf("p", "div", "section", "article", "main", "header", "ul", "ol", "table", "tr", "blockquote", "pre", "hr",
        "dl", "dt", "dd", "figure", "figcaption", "details", "summary", "address", "fieldset", "form", "h1", "h2", "h3", "h4", "h5", "h6")

    fun decode(text: String): String = ENTITY.replace(text) { m ->
        val name = m.groupValues[1]
        try {
            when {
                name.startsWith("#x") || name.startsWith("#X") -> String(Character.toChars(name.substring(2).toInt(16)))
                name.startsWith("#") -> String(Character.toChars(name.substring(1).toInt()))
                else -> NAMED[name] ?: NAMED[name.lowercase()] ?: m.value
            }
        } catch (e: Exception) { m.value }
    }

    /** Tags out, entities read, runs of space made one. For a title, a link's words, a search result. */
    fun plain(fragment: String): String = decode(fragment.replace(Regex("(?s)<[^>]*>"), " ")).replace(Regex("\\s+"), " ").trim()

    fun title(html: String): String = TITLE.find(html)?.let { plain(it.groupValues[1]) } ?: ""

    fun absolute(base: String, href: String): String? = try {
        val url = URI(base).resolve(href.trim().replace(" ", "%20")).toString()
        if (url.startsWith("http://") || url.startsWith("https://")) url else null
    } catch (e: Exception) { null }

    /** The part of a page that is its subject, when the page says which part that is. */
    private fun subject(html: String): String {
        val lower = html.lowercase()
        for (tag in listOf("main", "article")) {
            val from = lower.indexOf("<$tag")
            val to = lower.lastIndexOf("</$tag")
            if (from >= 0 && to > from && to - from > 400) return html.substring(from, to)
        }
        return html.fromBody()
    }

    private fun String.fromBody(): String {
        val at = indexOf("<body", ignoreCase = true)
        return if (at >= 0) substring(at) else this
    }

    // Ignore navigation targets (including rotating query parameters)
    // when comparing page text between background reads.
    fun watchText(html: String): String = plain(subject(DROP.replace(html, " ")))

    fun readable(html: String, base: String, full: Boolean = false): String {
        val src = if (full) DROP_FULL.replace(html, " ").fromBody() else subject(DROP.replace(html, " "))
        val out = StringBuilder()
        var at = 0
        var pre = 0
        var linkAt = -1
        var linkTo: String? = null
        fun words(raw: String) {
            if (raw.isEmpty()) return
            val text = decode(raw)
            if (pre > 0) { out.append(text); return }
            val one = text.replace(Regex("\\s+"), " ")
            if (one == " " && (out.isEmpty() || out.last().isWhitespace())) return
            out.append(if (out.isEmpty() || out.last() == '\n') one.trimStart() else one)
        }
        fun line(blank: Boolean) {
            while (out.isNotEmpty() && out.last() == ' ') out.setLength(out.length - 1)
            if (out.isEmpty()) return
            if (out.last() != '\n') out.append('\n')
            if (blank && !out.endsWith("\n\n")) out.append('\n')
        }
        for (m in TAG.findAll(src)) {
            words(src.substring(at, m.range.first))
            at = m.range.last + 1
            val closing = m.groupValues[1] == "/"
            val tag = m.groupValues[2].lowercase()
            when {
                tag == "br" -> line(false)
                tag == "pre" -> { line(true); if (closing) pre = maxOf(0, pre - 1) else pre++ }
                tag == "li" -> if (!closing) { line(false); out.append("- ") }
                tag == "td" || tag == "th" -> if (closing) out.append(" | ")
                tag.length == 2 && tag[0] == 'h' && tag[1] in '1'..'6' -> { line(true); if (!closing) out.append("#".repeat(tag[1] - '0')).append(' ') }
                tag == "a" -> {
                    if (!closing) {
                        linkAt = out.length
                        linkTo = HREF.find(m.groupValues[3])?.let { h -> h.groupValues[2].ifEmpty { h.groupValues[3].ifEmpty { h.groupValues[4] } } }
                            ?.let { absolute(base, decode(it)) }
                    } else if (linkAt >= 0) {
                        val to = linkTo
                        if (to != null && linkAt <= out.length) {
                            val said = out.substring(linkAt).trim()
                            if (said.isNotEmpty() && said != to && !said.contains('\n')) {
                                out.setLength(linkAt)
                                out.append('[').append(said.replace("[", "(").replace("]", ")")).append("](").append(to).append(')')
                            }
                        }
                        linkAt = -1; linkTo = null
                    }
                }
                tag in BLOCK -> line(tag == "p" || tag == "blockquote" || tag == "table" || tag == "ul" || tag == "ol")
            }
        }
        words(src.substring(at))
        return out.toString().lines().joinToString("\n") { it.trimEnd() }.replace(Regex("\n{3,}"), "\n\n").trim()
    }
}
