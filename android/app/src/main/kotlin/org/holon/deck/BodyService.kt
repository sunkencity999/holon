package org.holon.deck

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.os.*

class BodyService:Service(){
    override fun onBind(intent:Intent?)=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
        val channel="holon-body"
        if(Build.VERSION.SDK_INT>=26)(getSystemService(NOTIFICATION_SERVICE) as NotificationManager)
            .createNotificationChannel(NotificationChannel(channel,"StackChan",NotificationManager.IMPORTANCE_LOW))
        val immutable=if(Build.VERSION.SDK_INT>=23)PendingIntent.FLAG_IMMUTABLE else 0
        val open=PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java),immutable)
        val stop=PendingIntent.getService(this,1,Intent(this,BodyService::class.java).setAction("release"),immutable)
        @Suppress("DEPRECATION")
        val note=(if(Build.VERSION.SDK_INT>=26)Notification.Builder(this,channel) else Notification.Builder(this))
            .setSmallIcon(R.drawable.ic_stat).setContentTitle("Holon · StackChan")
            .setContentText("Robot connected · Open Home to manage voice").setOngoing(true)
            .setContentIntent(open).addAction(android.R.drawable.ic_media_pause,"Release",stop).build()
        if(Build.VERSION.SDK_INT>=29)startForeground(78,note,ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE) else startForeground(78,note)
        if(intent?.action=="release"){Holon.platform.stack.release();stopSelf()}
        return START_NOT_STICKY
    }
}
class BodyPermission:BroadcastReceiver(){
    override fun onReceive(context:Context,intent:Intent){
        Holon.platform.stack.permissionResult(intent)
    }
}
