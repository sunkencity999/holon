package org.holon.deck

import android.content.Context
import android.graphics.*
import android.view.MotionEvent
import android.view.View
import kotlin.math.*

/** Optical reader for axis-aligned seven-segment displays. No camera or model service. */
class DigitCrop(context: Context, private val photo: Bitmap, private val result: (Int?) -> Unit) : View(context) {
    private val image = RectF()
    private val frame = RectF()
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply { color=Color.CYAN; style=Paint.Style.STROKE; strokeWidth=4f }
    private var x0=0f
    private var y0=0f
    init { contentDescription="Select a single seven-segment digit. You can also enter a reading manually." }
    override fun onDraw(canvas: Canvas) {
        val scale=min(width.toFloat()/photo.width,height.toFloat()/photo.height)
        val dx=(width-photo.width*scale)/2
        val dy=(height-photo.height*scale)/2
        image.set(dx,dy,width-dx,height-dy)
        canvas.drawBitmap(photo,null,image,null)
        canvas.drawRect(frame,pen)
    }
    override fun onTouchEvent(e: MotionEvent): Boolean {
        when(e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if(!image.contains(e.x,e.y)) return false
                parent.requestDisallowInterceptTouchEvent(true)
                x0=e.x; y0=e.y
            }
            MotionEvent.ACTION_CANCEL -> { frame.setEmpty(); invalidate(); return true }
        }
        frame.set(x0,y0,e.x.coerceIn(image.left,image.right),e.y.coerceIn(image.top,image.bottom))
        frame.sort()
        invalidate()
        if(e.actionMasked==MotionEvent.ACTION_UP) { performClick(); result(read()) }
        return true
    }
    override fun performClick(): Boolean { super.performClick(); return true }
    private fun read(): Int? {
        if (frame.width()<10 || frame.height()<18) return null
        fun light(x: Double,y: Double): Int {
            val px=((frame.left-image.left+x*frame.width())*photo.width/image.width()).toInt()
            val py=((frame.top-image.top+y*frame.height())*photo.height/image.height()).toInt()
            val c=photo.getPixel(px.coerceIn(0,photo.width-1),py.coerceIn(0,photo.height-1))
            return (Color.red(c)+Color.green(c)*2+Color.blue(c))/4
        }
        val bg=(light(.5,.25)+light(.5,.75))/2
        val segments=listOf(.5 to .06,.91 to .25,.91 to .75,.5 to .94,.09 to .75,.09 to .25,.5 to .5)
        var mask=0
        for ((i,p) in segments.withIndex()) {
            val contrast=(-1..1).map { dx -> (-1..1).map { dy -> abs(light(p.first+dx*.04,p.second+dy*.025)-bg) }.average() }.average()
            if(contrast in 25.0..54.0) return null
            if(contrast>54) mask = mask or (1 shl i)
        }
        return listOf(63,6,91,79,102,109,125,7,127,111).indexOf(mask).takeIf { it>=0 }
    }
}
