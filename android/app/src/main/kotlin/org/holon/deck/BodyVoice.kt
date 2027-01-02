package org.holon.deck

import android.app.Application
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import holon.engine.*
import java.io.*
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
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
    fun speak(text:String):ByteArray {
        val ready=CountDownLatch(1)
        val done=CountDownLatch(1)
        val file=File.createTempFile("voice",".wav",app.cacheDir)
        var success=false
        val engine=TextToSpeech(app){ if(it==TextToSpeech.SUCCESS)ready.countDown() }
        try{
            require(ready.await(5,TimeUnit.SECONDS))
            require(!engine.voice.isNetworkConnectionRequired)
            engine.setOnUtteranceProgressListener(object:UtteranceProgressListener(){
                override fun onStart(id:String){}
                override fun onDone(id:String){success=true;done.countDown()}
                @Deprecated("TTS callback")
                override fun onError(id:String){done.countDown()}
            })
            require(engine.synthesizeToFile(text.take(250),Bundle(),file,"body")==TextToSpeech.SUCCESS)
            require(done.await(17,TimeUnit.SECONDS)&&success&&file.length() in 46..8000000)
            val bytes=ByteBuffer.wrap(file.readBytes()).order(ByteOrder.LITTLE_ENDIAN)
            require(bytes.getInt(0)==0x46464952 && bytes.getShort(20).toInt()==1 && bytes.getShort(34).toInt()==16)
            val rate=bytes.getInt(24)
            val channels=bytes.getShort(22).toInt()
            require(rate in 8000..96000&&channels in 1..2)
            var pos=12
            while(bytes.getInt(pos)!=0x61746164)pos+=8+bytes.getInt(pos+4).also{require(it in 0..8000000)}
            pos+=8
            val count=minOf(310000,((bytes.limit()-pos)/(channels*2)*16000L/rate).toInt())
            return ByteBuffer.allocate(count*2).order(ByteOrder.LITTLE_ENDIAN).apply{
                repeat(count){putShort(bytes.getShort(pos+(it.toLong()*rate/16000).toInt()*channels*2))}
            }.array()
        }finally{engine.shutdown();file.delete()}
    }
}
internal fun ByteArray.hex()=joinToString(""){"%02x".format(it)}
