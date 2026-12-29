package holon.engine

import java.io.File
import java.util.UUID
import kotlinx.serialization.json.JsonObject

/** Only this engine instance knows these ids. The caller cannot supply a
 * restore path or contents. Do not let a stale undo overwrite a later edit. */
internal class Checkpoints(private val space:Workspace) {
    private class Entry(val session:String,val file:File,val before:String,val after:String) {
        val at=System.currentTimeMillis()
    }
    private val entries=linkedMapOf<String,Entry>()
    private fun add(e:Entry) {
        entries[UUID.randomUUID().toString()]=e
        if(entries.size>16)entries.remove(entries.keys.first())
    }

    @Synchronized fun write(session:String,file:File,text:String) {
        val before=runCatching {
            if(file.isFile && file.length()<=65536 && text.toByteArray().size<=65536 &&
                !text.contains('\u0000') && space.name(file).split('/').none { it.startsWith(".") })
                file.readBytes().decodeToString(throwOnInvalidSequence=true).takeUnless { it.contains('\u0000') } else null
        }.getOrNull()
        Files.writeText(file,text)
        if(before!=null && before!=text)add(Entry(session,file,before,text))
    }

    @Synchronized fun review(session:String,m:JsonObject):JsonObject {
        val action=m["action"].str()
        if(action=="changes")return json("changes" to entries.entries.filter { it.value.session==session }.reversed().map {
            json("id" to it.key,"name" to space.name(it.value.file),"at" to it.value.at)
        })
        val id=requireNotNull(m["id"].str())
        val e=requireNotNull(entries[id]?.takeIf { it.session==session })
        if(action=="diff")return json("before" to e.before,"after" to e.after)
        require(action=="undo")
        val file=e.file
        if(!file.isFile || file.canonicalFile!=file || space.resolve(space.name(file))!=file ||
            file.length()>65536 || !file.readBytes().contentEquals(e.after.toByteArray()))
            throw Refused("File changed. No restoration was made.")
        write(session,file,e.before)
        entries.remove(id)
        return json("restored" to true)
    }
}
