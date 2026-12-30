package org.holon.deck

import android.annotation.TargetApi
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.media.ExifInterface
import android.os.Build
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/** Read the first frame, sample before allocating pixels and re-encode without source metadata. */
internal object WebImageDecoder {
    fun decode(bytes: ByteArray): ByteArray? {
        val options = BitmapFactory.Options().apply { inSampleSize = 1; inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        val w = options.outWidth
        val h = options.outHeight
        if (w !in 1..16384 || h !in 1..16384 || w.toLong()*h > 32000000) return null
        val orientation = if (Build.VERSION.SDK_INT >= 24 && options.outMimeType == "image/jpeg") orientation(bytes) else 1
        options.inJustDecodeBounds = false
        while (max(w,h) / options.inSampleSize >= 2560) options.inSampleSize *= 2
        val frame = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
        try {
            for (edge in intArrayOf(1280,896)) {
                val scale = minOf(1f, edge.toFloat()/max(frame.width,frame.height))
                val x = (frame.width * scale).roundToInt().coerceAtLeast(1)
                val y = (frame.height * scale).roundToInt().coerceAtLeast(1)
                val swap = orientation in 5..8
                val out = Bitmap.createBitmap(if (swap) y else x, if (swap) x else y, Bitmap.Config.ARGB_8888)
                try {
                    val matrix = Matrix().apply {
                        setTranslate(-frame.width/2f, -frame.height/2f)
                        postScale(if (orientation in listOf(2,4,5,7)) -scale else scale, scale)
                        postRotate(when(orientation) { 3,4 -> 180f; 5,8 -> -90f; 6,7 -> 90f; else -> 0f })
                        postTranslate(out.width/2f, out.height/2f)
                    }
                    Canvas(out).apply {
                        drawColor(Color.WHITE)
                        drawBitmap(frame, matrix, Paint(Paint.FILTER_BITMAP_FLAG))
                    }
                    val stream = ByteArrayOutputStream()
                    if (out.compress(Bitmap.CompressFormat.JPEG,85,stream) && stream.size() <= 1000000)
                        return stream.toByteArray()
                } finally { out.recycle() }
            }
        } finally { frame.recycle() }
        return null
    }

    @TargetApi(24)
    private fun orientation(bytes:ByteArray): Int = try {
        ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION,1)
    } catch (_: Exception) { 1 }
}
