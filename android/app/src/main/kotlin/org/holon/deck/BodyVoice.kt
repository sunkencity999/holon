package org.holon.deck

import android.app.Application
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import holon.engine.*
import java.io.*
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlinx.serialization.json.JsonObject
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.zip.ZipInputStream
import org.vosk.Model
import org.vosk.Recognizer

/** Decode the robot's PCM directly. No microphone fallback or cloud ASR. */
internal class BodyVoice(val app:Application){
    private val name="vosk-model-small-en-us-0.15"
    private val folder=File(app.noBackupFilesDir,name)
    val installed get()=File(folder,"am/final.mdl").isFile
    @Volatile private var model:Model?=null
    @Synchronized fun install(){
        if(installed)return
        val zip=File.createTempFile("model",".zip",app.cacheDir)
        val tmp=File(app.noBackupFilesDir,"body-voice-install")
        tmp.deleteRecursively()
        try{
            val hash=MessageDigest.getInstance("SHA-256")
            val remote=URL("https://alphacephei.com/vosk/models/$name.zip").openConnection().apply{
                connectTimeout=9000;readTimeout=16000
            }
            remote.getInputStream().use{source->zip.outputStream().use{dest->
                val buf=ByteArray(65536)
                var count=0
                while(true){
                    val n=source.read(buf)
                    if(n<0)break
                    count+=n;require(count<45000000)
                    hash.update(buf,0,n);dest.write(buf,0,n)
                }
            }}
            require(hash.digest().hex()=="30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498")
            ZipInputStream(zip.inputStream().buffered()).use{input->
                while(true){
                    val file=input.nextEntry?:break
                    if(file.isDirectory)continue
                    require(file.name.startsWith("$name/"))
                    val out=File(tmp,file.name.removePrefix("$name/"))
                    require(out.canonicalPath.startsWith(tmp.canonicalPath+"/"))
                    out.parentFile?.mkdirs()
                    out.outputStream().use{input.copyTo(it)}
                }
            }
            require(tmp.renameTo(folder))
        }finally{zip.delete();tmp.deleteRecursively()}
    }
    @Synchronized fun hear(data:ByteArray):String{
        require(data.size in 6400..192000 && installed)
        val speech=model?:Model(folder.absolutePath).also{model=it}
        val decoder=Recognizer(speech,16000f)
        return try{
            decoder.acceptWaveForm(data,data.size)
            parseJson(decoder.finalResult)["text"].str().orEmpty().trim().take(800)
        }finally{decoder.close()}
    }
    @Volatile var speaker="idle"
        private set

    private fun remote(phrase:BodySpeech.Phrase,p:JsonObject):ByteArray{
        val dir=requireNotNull(app.getExternalFilesDir(null))
        val config=File(dir,"voice.json")
        require(config.length() in 1..2048)
        val url=URL(requireNotNull(parseJson(config.readText())["url"].str()))
        require(url.protocol=="https" && url.host.isNotBlank() && url.userInfo==null && url.query==null && url.ref==null)
        val connection=url.openConnection() as HttpsURLConnection
        return try {
            connection.instanceFollowRedirects=false
            connection.connectTimeout=3000;connection.readTimeout=8000
            connection.requestMethod="POST";connection.doOutput=true
            connection.setRequestProperty("Content-Type","application/json")
            val payload=json("text" to phrase.text,"rate" to phrase.rate,"pitch" to phrase.pitch,"pause" to p["pause"])
            connection.outputStream.use { it.write(payload.compact().toByteArray()) }
            require(connection.responseCode==200)
            val audio=ByteArrayOutputStream()
            connection.inputStream.use { input->
                val buf=ByteArray(8192)
                while(true){
                    val n=input.read(buf)
                    if(n<0)break
                    require(audio.size()+n<=8000000 && !Thread.currentThread().isInterrupted)
                    audio.write(buf,0,n)
                }
            }
            BodySpeech.convert(audio.toByteArray(),p["clear"].bool()==true)
        } finally { connection.disconnect() }
    }

    fun speak(text:String,p:JsonObject,character:String?):ByteArray {
        val phrase=BodySpeech.prepare(text,p,character)
        val mode=p["engine"].str()
        if(mode=="remote"){
            try {
                val audio=remote(phrase,p)
                speaker="remote"
                return audio
            }catch(e:Exception){ if(Thread.currentThread().isInterrupted)throw e }
        }
        val ready=CountDownLatch(1)
        val file=File.createTempFile("voice",".wav",app.cacheDir)
        val engine=TextToSpeech(app){ if(it==TextToSpeech.SUCCESS)ready.countDown() }
        try{
            require(ready.await(5,TimeUnit.SECONDS))
            val chosen=localVoice(engine,mode)
            require(engine.voice?.isNetworkConnectionRequired==false)
            engine.setSpeechRate(phrase.rate/100f)
            engine.setPitch(phrase.pitch/100f)
            val done=java.util.concurrent.LinkedBlockingQueue<Boolean>()
            engine.setOnUtteranceProgressListener(object:UtteranceProgressListener(){
                override fun onStart(id:String){}
                override fun onDone(id:String){done.offer(true)}
                @Deprecated("TTS callback")
                override fun onError(id:String){done.offer(false)}
            })
            val parts=if(p["pause"].int()==120)listOf(phrase.text) else phrase.text.split(Regex("""(?<=[.!?])\s+"""),limit=5)
            val pcm=ByteArrayOutputStream()
            val deadline=android.os.SystemClock.elapsedRealtime()+17000
            for((i,line) in parts.withIndex()){
                require(engine.synthesizeToFile(line,Bundle(),file,"body-$i")==TextToSpeech.SUCCESS)
                require(done.poll(deadline-android.os.SystemClock.elapsedRealtime(),TimeUnit.MILLISECONDS)==true && file.length() in 46..8000000)
                if(i>0)pcm.write(ByteArray((p["pause"].int()?:0)*32))
                pcm.write(BodySpeech.convert(file.readBytes(),p["clear"].bool()==true))
                if(pcm.size()>=620000)break
            }
            speaker=chosen
            return pcm.toByteArray().copyOf(minOf(620000,pcm.size()))
        }finally{engine.shutdown();file.delete()}
    }
}
internal fun ByteArray.hex()=joinToString(""){"%02x".format(it)}

/** Never select a network Android voice for the body. Stay in the current language. */
internal fun localVoice(tts:TextToSpeech,mode:String?):String {
    val base=tts.voice
    val lang=base?.locale?:java.util.Locale.getDefault()
    val options=tts.voices.orEmpty().filter { !it.isNetworkConnectionRequired &&
        it.locale.language==lang.language && "notInstalled" !in it.features.orEmpty() }
    val best=options.maxWithOrNull(compareBy({it.quality},{it.locale==lang},{-it.latency}))
    val local=base?.takeUnless { it.isNetworkConnectionRequired }
    val chosen=if(mode=="natural"||mode=="premium")best?:local else local?:best
    if(chosen!=null)tts.voice=chosen
    val actual=tts.voice
    if(actual==null || actual.isNetworkConnectionRequired)return "fallback"
    return when(mode){
        "remote" -> "fallback"
        "premium" -> if(actual.quality>=android.speech.tts.Voice.QUALITY_HIGH)"premium" else "fallback"
        "natural" -> if(best!=null && actual==best)"natural" else "fallback"
        else -> "system"
    }
}
