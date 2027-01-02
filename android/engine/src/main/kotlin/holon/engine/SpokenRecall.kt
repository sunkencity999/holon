package holon.engine

/** Bounded dialogue retrieval. No action frames, images or writes. */
internal object SpokenRecall {
    private val filler="what when who which where why how this that the and are was our have from about talked discuss discussed conversation chat memory remember tell you could please yesterday today did last".split(" ").toSet()
    private val personal=Regex("""(?i)\b(my|our|we|remember|discussed|memory|conversation|chat|earlier|yesterday|previous)\b""")
    private class Matches(private val terms:List<String>,private val limit:Int) {
        private data class Entry(val score:Int,val at:Long,val source:String,val text:String)
        private val rows=mutableListOf<Entry>()
        fun add(text:String,source:String,at:Long){
            val lower=text.lowercase()
            val hits=terms.filter{it in lower}
            if(hits.isEmpty()&&terms.isNotEmpty())return
            val start=maxOf(0,(hits.firstOrNull()?.let{lower.indexOf(it)}?:0)-130)
            rows.add(Entry(hits.size,at,source,text.drop(start).take(520)))
            rows.sortWith(compareByDescending<Entry>{it.score}.thenByDescending{it.at})
            if(rows.size>limit)rows.removeAt(limit)
        }
        fun items()=rows.map{json("source" to it.source,"text" to it.text)}
    }
    fun read(engine:Engine,question:String,abort:Abort):String{
        val session=engine.settings.load()["session"].str()?:Sessions.FIRST
        val terms=Regex("""[\p{L}\p{N}]{3,}""").findAll(question.lowercase()).map{it.value}
            .distinct().filter{it !in filler}.take(12).toList()
        val include=terms.isNotEmpty()||personal.containsMatchIn(question)
        val chats=Matches(terms,4)
        val memory=Matches(terms,3)
        val active=mutableListOf<String>()
        val until=System.nanoTime()+2_500_000_000L
        fun expired()=abort.on||System.nanoTime()>=until
        if(include)for(m in engine.memory.all()){
            if(expired())break
            memory.add(listOf(m.name,m.description,m.body).joinToString(" "),"memory",m.file.lastModified())
        }
        for((id,_) in engine.sessions.recent().sortedByDescending{it.first==session}){
            if(expired())break
            val current=id==session
            if(!current&&!include)continue
            var reply=""
            engine.sessions.newestFirst(id){m->
                if(m.role in listOf("user","assistant")&&m.calls.isEmpty()&&m.content.isNotBlank()){
                    val line=m.role+": "+m.content.trim()
                    if(current&&active.size<6)active.add(line.take(520))
                    val pair=if(m.role=="user"&&reply.isNotBlank())line.take(160)+" "+reply else line
                    if(include)chats.add(pair,if(current)"active chat" else "chat",m.ts)
                    reply=if(m.role=="assistant")line.take(520) else ""
                }
                !expired()&&(include||active.size<6)
            }
        }
        return json("active" to active.reversed(),"matches" to chats.items(),"memory" to memory.items(),"partial" to expired()).compact()
    }
}
