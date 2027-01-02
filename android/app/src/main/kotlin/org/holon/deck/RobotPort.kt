package org.holon.deck

import android.hardware.usb.*
import holon.engine.*
import kotlinx.serialization.json.JsonObject
import java.io.*
import java.net.*
import java.nio.ByteBuffer
import java.security.SecureRandom
import javax.crypto.*
import javax.crypto.spec.*

internal abstract class RobotPort:Closeable {
    private val queue=ArrayDeque<JsonObject>()
    private val partial=ByteArrayOutputStream()
    abstract fun write(bytes:ByteArray)
    abstract fun read():ByteArray?
    fun send(event:String,vararg fields:Pair<String,Any?>) {
        val b=json("event" to event,*fields).compact().toByteArray()
        require(b.size<2048)
        write(b)
    }
    fun next():JsonObject? {
        if(queue.isEmpty()){
            val chunk=read()?:return null
            for(b in chunk){
                if(b.toInt()==10){
                    val line=partial.toString("UTF-8")
                    partial.reset()
                    if(line.startsWith("@PB "))parseJson(line.drop(4)).obj()?.let{queue.add(it)}
                }else if(partial.size()<2100)partial.write(b.toInt())
            }
        }
        return queue.removeFirstOrNull()
    }
    fun waitFor(event:String,ms:Long=4200):JsonObject {
        val end=android.os.SystemClock.elapsedRealtime()+ms
        while(android.os.SystemClock.elapsedRealtime()<end){
            val packet=next()?:continue
            if(packet["event"].str()==event)return packet
        }
        throw Refused("No response from StackChan.")
    }
    fun identify():String{
        send("pre.holon.identify")
        val data=waitFor("pre.holon.identity")
        require(data["product"].str()=="PRE Buddy" && data["board"].str()=="CoreS3" && data["protocol"].int()==2)
        if(data["occupied"].bool()==true)throw Refused("Release the other deck first. Wait 14 seconds after disconnecting.")
        return requireNotNull(data["id"].str()?.takeIf{it.matches(Regex("[a-f0-9]{12}"))})
    }
}
internal class UsbBody(manager:UsbManager,device:UsbDevice):RobotPort(){
    private val ports=(0 until device.interfaceCount).map{device.getInterface(it)}
    private val stream=ports.first{it.interfaceClass==UsbConstants.USB_CLASS_CDC_DATA}
    private val ctrl=ports.first{it.interfaceClass==UsbConstants.USB_CLASS_COMM}
    private fun endpoint(direction:Int)=(0 until stream.endpointCount).map{stream.getEndpoint(it)}.first{
        it.type==UsbConstants.USB_ENDPOINT_XFER_BULK && it.direction==direction}
    private val rx=endpoint(UsbConstants.USB_DIR_IN)
    private val tx=endpoint(UsbConstants.USB_DIR_OUT)
    private val port=manager.openDevice(device)?:throw Refused("Allow USB access")
    private val scratch=ByteArray(4096)
    init {
        try {
            require(port.claimInterface(ctrl,true)&&port.claimInterface(stream,true))
            port.controlTransfer(0x21,0x20,0,ctrl.id,byteArrayOf(0,0xc2.toByte(),1,0,0,0,8),7,600)
            port.controlTransfer(0x21,0x22,1,ctrl.id,null,0,600)
        }catch(e:Exception){port.close();throw e}
    }
    override fun read():ByteArray? {
        val n=port.bulkTransfer(rx,scratch,scratch.size,35)
        return if(n>0)scratch.copyOf(n) else null
    }
    override fun write(bytes:ByteArray){
        val b=bytes+10.toByte()
        var at=0
        while(at<b.size){
            val count=port.bulkTransfer(tx,b,at,b.size-at,1500)
            if(count<=0)throw IOException("USB unavailable")
            at+=count
        }
    }
    override fun close()=port.close()
}

/** TCP frames use the same USB-enrolled link key as PRE Buddy. */
internal class WifiBody(ip:String,secret:String):RobotPort(){
    private val socket=Socket()
    private val input:DataInputStream
    private val output:DataOutputStream
    private val key:SecretKeySpec
    private var rx=1L
    private var tx=1L
    init {
        try {
            require(Regex("[0-9.]{7,15}").matches(ip)&&secret.matches(Regex("[a-f0-9]{64}")))
            val addr=InetAddress.getByName(ip)
            require(addr is Inet4Address && (addr.isSiteLocalAddress||addr.isLinkLocalAddress))
            socket.connect(InetSocketAddress(addr,7797),4000);socket.soTimeout=4200
            socket.tcpNoDelay=true
            input=DataInputStream(BufferedInputStream(socket.getInputStream()))
            output=DataOutputStream(socket.getOutputStream())
            val server=ByteArray(16).also{input.readFully(it)}
            val client=ByteArray(16).also{SecureRandom().nextBytes(it)}
            output.write(client)
            val mac=Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(secret.chunked(2).map{it.toInt(16).toByte()}.toByteArray(),"HmacSHA256"))
            key=SecretKeySpec(mac.doFinal(server+client),"AES")
        }catch(e:Exception){socket.close();throw e}
    }
    private fun cipher(mode:Int,num:Long):Cipher{
        require(num in 1..0xffffffffL)
        val iv=ByteBuffer.allocate(12).putInt(if(mode==Cipher.DECRYPT_MODE)0x01000000 else 0).putLong(num).array()
        return Cipher.getInstance("AES/GCM/NoPadding").apply{init(mode,key,GCMParameterSpec(128,iv))}
    }
    override fun read():ByteArray? {
        if(input.available()==0){Thread.sleep(12);return null}
        val len=input.readUnsignedShort()
        require(len in 17..2048)
        val plain=cipher(Cipher.DECRYPT_MODE,rx++).doFinal(ByteArray(len).also{input.readFully(it)})
        return "@PB ".toByteArray()+plain+10.toByte()
    }
    override fun write(bytes:ByteArray){
        val frame=cipher(Cipher.ENCRYPT_MODE,tx++).doFinal(bytes)
        output.writeShort(frame.size);output.write(frame)
    }
    override fun close()=socket.close()
}
