package holon.engine

import kotlinx.serialization.json.JsonObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.*

/**
 * The serial bridge can accept a write faster than StackChan drains its
 * 8192-byte RX buffer. Four encoded frames leave room for a status poll.
 * Its matching reply permits the next batch, including the final stop.
 */
class UsbSpeechUpload(val pcm:ByteArray) {
    private var offset=0
    private var pending:Int?=null
    private var deadline=0L
    fun receipt(seq:Int?){ if(seq==pending)pending=null }
    fun expired(now:Long)=pending!=null && now>=deadline
    fun advance(now:Long,frame:(Int,Int)->Unit,poll:()->Int):Boolean{
        if(pending!=null)return false
        if(offset==pcm.size)return true
        val end=minOf(offset+4096,pcm.size)
        while(offset<end){
            val size=minOf(1024,end-offset)
            frame(offset,size)
            offset+=size
        }
        pending=poll()
        deadline=now+2000L
        return false
    }
}

/** Per-body preferences, independent of the wake model and its consent. */
object BodySpeech {
    val defaults=json("engine" to "system","profile" to "neutral","voice" to "default",
        "rate" to 100,"pitch" to 100,"pause" to 120,"words" to "","clear" to false,"sync" to false)

    fun checked(p:JsonObject):JsonObject {
        require(p.keys==defaults.keys)
        require(p["engine"].str() in listOf("system","natural","premium","remote"))
        require(p["profile"].str() in listOf("neutral","character","sage","sprout","sentinel"))
        require(p["voice"].str()=="default" && p["clear"].bool()!=null && p["sync"].bool()!=null)
        require((p["words"].str()?.length?:401)<=400)
        for((key,range) in mapOf("rate" to 80..120,"pitch" to 90..110,"pause" to 0..500)){
            val n=requireNotNull(p[key].int())
            require(n in range && n.toDouble()==p[key].num())
        }
        return p
    }
    data class Phrase(val text:String,val rate:Int,val pitch:Int)
    fun prepare(text:String,p:JsonObject,character:String?,limit:Int=280):Phrase {
        val name=if(p["profile"].str()=="character") character else p["profile"].str()
        val (rate,pitch)=when(name){
            "sage" -> 93 to 98
            "sprout" -> 105 to 105
            "sentinel" -> 90 to 94
            else -> 100 to 100
        }
        var said=text.take(limit*2).replace(Regex("""https?://\S+"""),"a link")
        for(line in p["words"].str().orEmpty().lines().take(12)){
            val key=line.substringBefore('=').trim()
            val word=line.substringAfter('=',"").trim()
            if(key.length in 1..32 && word.length in 1..48){
                said=Regex("""(?<!\w)"""+Regex.escape(key)+"""(?!\w)""",RegexOption.IGNORE_CASE).replace(said){word}.take(limit*2)
            }
        }
        return Phrase(said.replace(Regex("""[\[\]\x60#*_<>]"""),"").trim().take(limit),
            (rate*(p["rate"].int()?:100)/100.0).roundToInt(),(pitch*(p["pitch"].int()?:100)/100.0).roundToInt())
    }

    /** Convert local and enrolled WAV responses to the robot's mono PCM16.
     * Bound memory even if the speaker endpoint sends malformed metadata. */
    fun convert(wav:ByteArray,clear:Boolean):ByteArray {
        require(wav.size in 46..8000000)
        val b=ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        require(b.getInt(0)==0x46464952 && b.getInt(8)==0x45564157)
        var rate=0; var channels=0; var pos=12; var size=0
        while(pos<=wav.size-8){
            val tag=b.getInt(pos)
            val n=b.getInt(pos+4)
            pos+=8
            require(n in 0..wav.size-pos)
            if(tag==0x20746d66){
                require(n>=16 && b.getShort(pos).toInt()==1 && b.getShort(pos+14).toInt()==16)
                rate=b.getInt(pos+4);channels=b.getShort(pos+2).toInt()
            } else if(tag==0x61746164){size=n;break}
            pos+=n+n%2
        }
        require(rate in 8000..96000 && channels in 1..2 && size>=2*channels)
        val frames=size/(2*channels)
        val count=min(310000,(frames*16000L/rate).toInt())
        require(count>0)
        val step=rate/16000.0
        val coeff=1-exp(-2*PI*6500/rate)
        var a=0.0;var low=0.0;var x=0.0;var y=0.0;var index=-1
        var prev=0.0;var high=0.0;var sum=0.0
        val samples=DoubleArray(count)
        for(i in samples.indices){
            val at=i*step
            val base=at.toInt()
            while(index<base+1){
                index++
                val off=pos+min(index,frames-1)*channels*2
                val source=if(channels==1)b.getShort(off).toDouble() else (b.getShort(off)+b.getShort(off+2))/2.0
                a+=(source-a)*coeff
                low+=(a-low)*coeff
                x=y;y=if(rate>16000)low else source
            }
            val v=x+(y-x)*(at-base)
            high=0.954*(high+v-prev);prev=v
            samples[i]=if(clear)high else v
            sum+=samples[i]*samples[i]
        }
        val gain=min(2.5,4650/max(1.0,sqrt(sum/count)))
        val out=ByteBuffer.allocate(2*count).order(ByteOrder.LITTLE_ENDIAN)
        for(i in samples.indices){
            val v=if(clear)29500*tanh(samples[i]*gain/29500) else samples[i]
            out.putShort((v*minOf(1.0,i/64.0,(count-1-i)/144.0)).roundToInt().coerceIn(-32767,32767).toShort())
        }
        return out.array()
    }
}
