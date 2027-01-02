package org.holon.deck

import android.Manifest
import android.annotation.SuppressLint
import android.app.Application
import android.app.PendingIntent
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import holon.engine.*
import kotlinx.serialization.json.JsonObject
import java.io.ByteArrayOutputStream
import java.security.SecureRandom
import java.util.Calendar
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** Single I/O owner. The page never receives network keys, raw I/O, PCM or controller addresses. */
class StackChan(private val app:Application,private val platform:AndroidPlatform):BodyLink {
    private val prefs=app.getSharedPreferences("embodiment-v2",Context.MODE_PRIVATE)
    private val manager get()=app.getSystemService(Context.USB_SERVICE) as? UsbManager
    private val speech=BodyVoice(app)
    private val running=AtomicBoolean()
    private val installing=AtomicBoolean()
    private val queue=ArrayBlockingQueue<FutureTask<JsonObject>>(8)
    private val workers=Executors.newFixedThreadPool(2)
    @Volatile private var note=""
    @Volatile private var waiting:Int?=null
    @Volatile private var alive=false
    @Volatile private var last=json("connected" to false)
    @Volatile private var current:RobotPort?=null
    private var selected:String
        get()=prefs.getString("active","").orEmpty()
        set(value){ prefs.edit().putString("active",value).apply() }
    private val known get()=prefs.getStringSet("known",emptySet()).orEmpty()
    private fun flag(k:String,default:Boolean=false)=prefs.getBoolean("$selected.$k",default)
    private fun pref(k:String,d:String="")=prefs.getString("$selected.$k",d).orEmpty()
    private fun set(k:String,v:String){prefs.edit().putString("$selected.$k",v).apply()}
    private fun toggle(k:String,v:Boolean){prefs.edit().putBoolean("$selected.$k",v).apply()}
    private val wifi get()=flag("wifi")
    private fun devices()=manager?.deviceList?.values.orEmpty().filter {it.vendorId==0x303a && it.productId==0x1001}
    private fun sid(d:UsbDevice)=runCatching{if(manager?.hasPermission(d)==true)d.serialNumber?.replace(":","")?.lowercase() else null}.getOrNull()
    private fun serial(d:UsbDevice)=sid(d)?:"usb-"+d.deviceId
    private fun service()=Intent(app,BodyService::class.java)
    private fun clock()=SystemClock.elapsedRealtime()
    fun visible(){
        Holon.main.post {
            if(!Holon.visible||running.get()||prefs.getBoolean("paused",false))return@post
            if(selected in known && (wifi||devices().any{sid(it)==selected}))connect(selected)
        }
    }
    fun permissionResult(intent:Intent){
        val id=waiting?:return
        if(intent.action!="org.holon.deck.USB$id")return
        waiting=null
        val d=devices().firstOrNull{it.deviceId==id&&manager?.hasPermission(it)==true}
        if(d!=null)connect(serial(d),id) else note="USB permission denied"
    }
    private fun select(id:String){
        if(id in known && id==selected && wifi){connect(id);return}
        val d=devices().singleOrNull{serial(it)==id}?:throw Refused("Attach the selected robot")
        if(manager?.hasPermission(d)!=true){
            waiting=d.deviceId
            val i=Intent(app,BodyPermission::class.java).setAction("org.holon.deck.USB"+d.deviceId)
            val flags=PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_UPDATE_CURRENT or
                (if(Build.VERSION.SDK_INT>=23) PendingIntent.FLAG_IMMUTABLE else 0)
            manager?.requestPermission(d,PendingIntent.getBroadcast(app,d.deviceId,i,flags))
            note="Allow USB access in Android"
        }else connect(id,d.deviceId)
    }
    fun release(){
        prefs.edit().putBoolean("paused",true).apply()
        alive=false;waiting=null;chat?.abort?.fire()
        note="Released"
    }
    @Volatile private var chat:VoiceConversation?=null
    private fun connect(id:String,usbId:Int?=null){
        if(installing.get()||!running.compareAndSet(false,true)){note="Wait for setup or release the current body first";return}
        alive=true;note="Checking PRE Buddy"
        thread(name="holon-body"){
            try{
                val wireless=usbId==null && id==selected && wifi
                val port=if(wireless)WifiBody(pref("host"),requireNotNull(platform.secrets.get("body.$id")))
                    else UsbBody(requireNotNull(manager),devices().single{if(usbId!=null)it.deviceId==usbId else sid(it)==id})
                port.use {
                    val actual=it.identify()
                    require((id==actual||id=="usb-$usbId") && alive)
                    selected=actual
                    prefs.edit().putStringSet("known",known+actual).putBoolean("paused",false).apply()
                    if(!wireless)toggle("wifi",false)
                    if(Build.VERSION.SDK_INT>=26)app.startForegroundService(service()) else app.startService(service())
                    current=it;note=""
                    try { loop(it) } finally { runCatching{it.send("pre.holon.release")} }
                }
            }catch(e:Exception){
                if(alive)note=(e as? Refused)?.message?:"Disconnected · check the cable or pairing"
            }finally{
                current=null;last=json("connected" to false);alive=false
                chat?.abort?.fire();chat=null;phase="ready";work?.cancel(true);work=null;upload=null
                recording=null;queue.forEach{it.cancel(false)};queue.clear()
                app.stopService(service());running.set(false)
            }
        }
    }
    private val sounds get()=flag("voice") && speech.installed
    private fun quiet()=flag("night") && Calendar.getInstance().get(Calendar.HOUR_OF_DAY) !in 7..21
    private fun profile()=runCatching { BodySpeech.checked(requireNotNull(parseJson(pref("speech")).obj())) }.getOrDefault(BodySpeech.defaults)
    private fun render(text:String)=speech.speak(text,profile(),last["settings"]["character"].str())
    private fun options()=json("speech" to profile(),"speaker" to speech.speaker,"voiceWeb" to pref("voiceWeb","auto"),"voiceContext" to flag("voiceContext"),"night" to flag("night"),"sensors" to flag("sensors"),"announce" to flag("announce"),"tint" to pref("tint").toIntOrNull())
    override fun connected()=alive && last["connected"].bool()==true
    override fun status():JsonObject=last.with("inventory" to json(
        "selected" to selected,"attached" to devices().map{serial(it)},"known" to known,
        "transport" to if(wifi)"wifi" else "usb","wireless" to flag("enrolled"),
        "message" to note,"paused" to prefs.getBoolean("paused",false),"busy" to installing.get(),
        "voiceModel" to speech.installed,"package" to packaged))
    private val packaged by lazy { runCatching{app.assets.open("body.bin").close()}.isSuccess }
    private var seq=0
    private fun poll(p:RobotPort,unmute:Boolean=false){
        p.send("pre.holon.poll","seq" to ++seq,"voice" to sounds,"unmute" to unmute,"quiet" to quiet(),
            "sensors" to (flag("sensors")&&!quiet()),"tint" to (pref("tint").toIntOrNull()?:0),
            "peer" to pref("peer"),"channel" to if(flag("remote"))pref("channel","1").toInt() else 0,
            "id" to pref("id","1").toInt())
    }
    private fun applyStatus(pkt:JsonObject){
        require(pkt["protocol"].int()==2&&pkt["idString"].str()==selected)
        val ch=pkt["channel"].int()?:0
        val options=pkt["settings"].obj()!!.with("voice" to pkt["voice"],"ambient" to flag("ambient",true),
            "remote" to (ch>0),"channel" to if(ch==0)pref("channel","1").toInt() else ch,"id" to pkt["id"])
        validateBodySettings(options)
        options["character"].str()?.let{if(pref("character")!=it)set("character",it)}
        val ip=pkt["ip"].str().orEmpty()
        if(ip.isNotEmpty() && flag("enrolled")&&pref("host")!=ip)set("host",ip)
        if(phase=="speaking"&&(pkt["plays"].int()?:0)!=plays){phase="ready";upload=null}
        upload?.receipt(pkt["seq"].int())
        plays=pkt["plays"].int()?:0
        // Only the protocol fields used by the panel may reach Chat.
        val readings=if(flag("sensors")&&!quiet())setOf("light","proximity","moved") else emptySet()
        val allowed=readings+setOf("protocol","firmware","quiet","ip","wifiChannel","ota","battery",
            "radio","count","age","yaw","pitch","button","plays")
        last=JsonObject(pkt.filterKeys{it in allowed}).with("connected" to true,
            "settings" to options,"options" to options(),"phase" to phase,"turns" to turns)
    }
    private var phase="ready"
    private var plays=0
    private var turns=0
    private var work:Future<ByteArray>?=null
    private var upload:UsbSpeechUpload?=null
    private var recording:ByteArrayOutputStream?=null
    private var recordingId=""
    private var frame=0
    private var began=0L
    private fun stopVoice(p:RobotPort){
        work?.cancel(true);work=null;chat?.abort?.fire();chat=null
        recording=null;upload=null;phase="ready";p.send("pre.holon.rest")
    }
    private fun packet(p:RobotPort,m:JsonObject){
        val data=m["data"]
        when(m["event"].str()){
            "pre.holon.status" -> applyStatus(m)
            "pre.holon.mute" -> {toggle("voice",false);stopVoice(p)}
            "pre.holon.wake" -> if(sounds&&work==null&&!quiet()&&phase in listOf("ready","error")){phase="listening";began=clock()}
            "pre.audio.input_start" -> if(phase=="listening"&&data["codec"].str()=="pcm16"&&data["sample_rate_hz"].int()==16000){
                recordingId=data["session_id"].str().orEmpty();recording=ByteArrayOutputStream();frame=0
            }
            "pre.audio.input_frame" -> recording?.let{buf->
                val bytes=Base64.decode(data["data"].str().orEmpty(),Base64.DEFAULT)
                if(bytes.size%2!=0||buf.size()+bytes.size>192000||frame++!=data["seq"].int()||recordingId!=data["session_id"].str())recording=null
                else buf.write(bytes)
            }
            "pre.audio.input_stop" -> {
                val pcm=recording?.toByteArray();recording=null
                if(pcm!=null && recordingId==data["session_id"].str()&&sounds&&phase=="listening"&&!quiet()){
                    val turn=chat?:VoiceConversation(Holon.engine,this).also{chat=it}
                    phase="thinking";turns++;began=clock()
                    work=workers.submit<ByteArray>{
                        val words=runCatching{speech.hear(pcm)}.getOrNull()
                        require(!turn.abort.on && sounds && !quiet())
                        val reply=if(words.isNullOrBlank()) "I didn’t catch that. Please try again after the listening cue."
                            else try{turn.answer(words)}catch(_:Exception){"I couldn’t get an answer. Check Mind in Holon."}
                        require(!turn.abort.on && sounds && !quiet())
                        render(reply)
                    }
                }else stopVoice(p)
            }
        }
    }
    private fun sendFrame(p:RobotPort,pcm:ByteArray,i:Int,n:Int){
        p.send("pre.audio.output_frame","data" to json("data" to Base64.encodeToString(pcm,i,n,Base64.NO_WRAP)))
    }
    private fun loop(p:RobotPort){
        var at=0L;var heard=clock();var grace=0L
        turns=0;seq=0
        while(alive){
            if(clock()>=grace){
                val queued=queue.poll();queued?.run()
                if(update===p){installing.set(true);try{upgrade(p)}finally{installing.set(false);update=null};return}
                if(queued!=null)heard=clock()
                if(upload==null&&clock()>=at){poll(p);at=clock()+1400}
            }
            p.next()?.let{packet(p,it);heard=clock()}
            if(clock()-heard>9500 && clock()>grace+4000)throw Refused("Body link expired")
            if(phase=="thinking" && chat!=null && work!=null && clock()-began>75000 && sounds && !quiet()){
                chat?.abort?.fire()
                chat=null
                work?.cancel(true)
                work=workers.submit<ByteArray>{render("That took too long. Please try again.")}
            }
            if(work?.isDone==true){
                val pcm=runCatching{work!!.get()}.getOrNull();work=null
                if(pcm==null||pcm.isEmpty()||quiet()){stopVoice(p);phase="error";continue}
                phase="speaking";began=clock()
                p.send("pre.audio.output_start","data" to json("sample_rate_hz" to 16000))
                if(p is UsbBody)upload=UsbSpeechUpload(pcm)
                else{
                    for(i in pcm.indices step 1024){
                        if(!alive)break
                        sendFrame(p,pcm,i,minOf(1024,pcm.size-i))
                    }
                    if(!alive)break
                    poll(p);p.send("pre.audio.output_stop","data" to json())
                    grace=clock()+pcm.size/32
                }
            }
            val tx=upload
            if(tx!=null&&alive){
                if(tx.expired(clock())||quiet()){
                    stopVoice(p);phase="error";at=0;continue
                }
                if(tx.advance(clock(),{i,n->sendFrame(p,tx.pcm,i,n)},{poll(p);seq})&&alive){
                    upload=null
                    p.send("pre.audio.output_stop","data" to json())
                    grace=clock()+tx.pcm.size/32
                    at=0
                }
            }
            if(phase in listOf("thinking","listening","speaking") && clock()-began>if(phase=="listening")12000 else 92000)stopVoice(p)
        }
    }
    override fun cue(state:String){
        if(current==null||!flag("ambient",true)||quiet()||state !in listOf("ready","thinking","acting","asking","done","revoked","error"))return
        queue.offer(FutureTask<JsonObject>{if(phase=="ready")current?.send("pre.holon.cue","state" to state);json()})
    }
    override fun request(op:String,args:JsonObject):JsonObject{
        if(op=="status")return status()
        if(op=="manage"){
            require(Holon.visible&&platform.unlocked())
            if(installing.get()&&args["action"].str()!="release")throw Refused("Wait for setup to finish")
            when(args["action"].str()){
                "select" -> select(args["serial"].str().orEmpty())
                "release" -> release()
                "scan" -> scan()
                "voiceModel" -> if(installing.compareAndSet(false,true))workers.execute{
                    note="Downloading English voice model"
                    note=try{speech.install();"Voice model installed"}catch(e:Exception){"Download failed. Retry when online."}
                    installing.set(false)
                }
                "transport" -> {
                    require(!running.get() && selected in known)
                    if(args["transport"].str()=="wifi"){
                        require(flag("enrolled"))
                        set("host",args["host"].str().orEmpty());toggle("wifi",true)
                    }else toggle("wifi",false)
                    select(selected)
                }
                "wifi","ota" -> return submit(op,args)
                else -> throw Refused("Provision factory hardware over desktop USB first")
            }
            return status()
        }
        return submit(op,args)
    }
    private fun submit(op:String,args:JsonObject):JsonObject{
        val link=current?:throw Refused("No body connected")
        val task=FutureTask<JsonObject>{
            require(link===current && alive)
            execute(link,op,args)
        }
        require(queue.offer(task))
        return try{task.get(if(op=="camera")22L else 8L,TimeUnit.SECONDS)}
        catch(e:Exception){task.cancel(false);throw (e.cause as? Refused)?:Refused("Check the robot and refresh before retrying.")}
    }
    private fun execute(p:RobotPort,op:String,a:JsonObject):JsonObject{
        if(op !in listOf("save","options","rest"))require(phase in listOf("ready","error")&&!quiet())
        when(op){
            "manage" -> if(a["action"].str()=="wifi"){
                require(!wifi)
                val key=ByteArray(32).also{SecureRandom().nextBytes(it)}.hex()
                val ssid=requireNotNull(a["ssid"].str())
                val password=requireNotNull(a["password"].str())
                require((ssid.isEmpty() && password.isEmpty()) ||
                    (ssid.toByteArray().size in 1..32 && password.toByteArray().size in 8..63))
                p.send("pre.holon.wifi","ssid" to ssid,"password" to a["password"].str(),"key" to key)
                p.waitFor("pre.holon.enrolled")
                platform.secrets.set("body.$selected",if(ssid.isEmpty())null else key)
                toggle("enrolled",ssid.isNotEmpty());note="Reconnect USB after restart";alive=false;return status()
            }else{
                require(packaged&&last["ota"].bool()==true&&a["confirm"].str()==selected&&a["serial"].str()==selected)
                update=p
                return status().with("message" to "Updating the inactive slot")
            }
            "options" -> {
                for((key,v) in a)when(key){
                    "speech" -> {
                        require(phase in listOf("ready","error"))
                        set(key,BodySpeech.checked(requireNotNull(v.obj())).compact())
                    }
                    "voiceContext" -> {
                        require(phase in listOf("ready","error"))
                        chat?.abort?.fire()
                        chat=null
                        toggle(key,requireNotNull(v.bool()))
                    }
                    "voiceWeb" -> {
                        require(phase in listOf("ready","error"))
                        val mode=requireNotNull(v.str())
                        require(mode in listOf("off","ask","auto"))
                        set(key,mode)
                    }
                    "sensors","night","announce" -> toggle(key,requireNotNull(v.bool()))
                    "tint" -> set(key,(v.int()?:0).coerceIn(0,65535).toString())
                    "peer" -> {val mac=v.str().orEmpty();require(mac.matches(Regex("[0-9a-f]{12}")));set(key,mac)}
                    else -> throw Refused("Unknown option")
                }
            }
            "save" -> {
                validateBodySettings(a)
                if(a["voice"].bool()==true&&!speech.installed)throw Refused("Install offline voice first")
                if(listOf("remote","channel","id").any{it in a} && pref("peer").isEmpty())throw Refused("Pair a controller first")
                if(a["voice"].bool()==false)stopVoice(p)
                for(key in listOf("voice","ambient","remote"))a[key].bool()?.let{toggle(key,it)}
                for(key in listOf("id","channel"))a[key].int()?.let{set(key,it.toString())}
                a["character"].str()?.let{p.send("pre.character.set","data" to json("character" to it))}
                val config=JsonObject(a.filterKeys{it !in listOf("voice","ambient","remote","channel","id","character")})
                if(config.isNotEmpty())p.send("pre.buddy.config","data" to config)
            }
            "look","motion" -> {
                val gesture=if(op=="look")"look" else a["gesture"].str()
                val yaw=a["yaw"].int()?:0;val pitch=a["pitch"].int()?:56
                require(gesture in listOf("look","wave","shake","nod") && yaw in -55..55 && pitch in 20..70)
                p.send("pre.holon.motion","gesture" to gesture,"yaw" to yaw,"pitch" to pitch)
                require(p.waitFor("pre.holon.motion")["ok"].bool()==true)
            }
            "speak","say" -> {
                val text=if(op=="speak")"Hello. Holon is here." else a["text"].str()?.takeIf{it.length in 1..240&&flag("announce")}
                    ?:throw Refused("Enable announcements in Home → StackChan")
                phase="thinking";began=clock();work=workers.submit<ByteArray>{render(text)}
            }
            "rest" -> stopVoice(p)
            "camera" -> {
                p.send("pre.holon.camera")
                val out=StringBuilder();var index=0;val until=clock()+19000;var refresh=clock()+2100
                while(clock()<until&&alive){
                    if(index==0&&clock()>=refresh){poll(p);refresh=clock()+2100}
                    val part=p.next()?:continue
                    when(part["event"].str()){
                        "pre.holon.frame" -> {require(part["index"].int()==index++&&index<126);out.append(part["data"].str())}
                        "pre.holon.image" -> {
                            require(out.isNotEmpty()&&Base64.decode(out.toString(),Base64.NO_WRAP).size==part["bytes"].int())
                            return json("image" to out.toString())
                        }
                    }
                }
                throw Refused("No photo confirmed")
            }
            else -> throw Refused("Unsupported action")
        }
        poll(p,a["voice"].bool()==true)
        val end=clock()+3300
        while(clock()<end){
            val result=p.next()?:continue
            packet(p,result)
            if(result["event"].str()=="pre.holon.status"&&result["seq"].int()==seq){
                if(op=="save"&&!a.all{(k,v)->last["settings"][k]==v})throw Refused("No matching readback")
                return status()
            }
        }
        throw Refused("Robot did not confirm")
    }
    @Volatile private var update:RobotPort?=null
    private fun upgrade(p:RobotPort){
        val image=app.assets.open("body.bin").use{it.readBytes()}
        val hash=java.security.MessageDigest.getInstance("SHA-256").apply{update(image,0,image.size-32)}.digest()
        require(hash.contentEquals(image.copyOfRange(image.size-32,image.size)))
        p.send("pre.holon.update","sha256" to hash.hex(),"size" to image.size)
        require(p.waitFor("pre.holon.ota",14000)["offset"].int()==0)
        var renew=clock()+4000
        for(i in image.indices step 1024){
            if(clock()>=renew){
                p.send("pre.holon.poll","seq" to ++seq,"voice" to false)
                p.waitFor("pre.holon.status")
                renew=clock()+4000
            }
            require(alive)
            val n=minOf(1024,image.size-i)
            p.send("pre.holon.update","offset" to i,"data" to Base64.encodeToString(image,i,n,Base64.NO_WRAP))
            require(p.waitFor("pre.holon.ota")["offset"].int()==i+n)
            note="Updating "+(i*100/image.size)+"%"
        }
        p.send("pre.holon.update","commit" to true)
        p.waitFor("pre.holon.updated",12000)
        note="Update verified · reconnect after restart";alive=false
    }
    @SuppressLint("MissingPermission")
    private fun scan(){
        val activity=Holon.activity?:return
        if(Build.VERSION.SDK_INT>=23){
            val needed=if(Build.VERSION.SDK_INT>=31)arrayOf(Manifest.permission.BLUETOOTH_SCAN,Manifest.permission.BLUETOOTH_CONNECT) else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
            if(needed.any{app.checkSelfPermission(it)!=PackageManager.PERMISSION_GRANTED}){
                Holon.main.post{activity.requestPermissions(needed,962)}
                note="Allow nearby devices and scan again";return
            }
        }
        val scan=(app.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter?.bluetoothLeScanner?:throw Refused("Turn on Bluetooth")
        val cb=object:ScanCallback(){
            override fun onScanResult(callbackType:Int,result:ScanResult){
                result.scanRecord?.deviceName?.takeIf{it.matches(Regex("Holon-[a-f0-9]{6}"))}?.let{note="Nearby · $it"}
            }
        }
        note="Scanning nearby";scan.startScan(cb)
        Holon.main.postDelayed({runCatching{scan.stopScan(cb)};if(note=="Scanning nearby")note="No nearby Holon beacon"},5000)
    }
}
