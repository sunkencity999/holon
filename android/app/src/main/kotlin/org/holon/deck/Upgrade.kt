package org.holon.deck

import android.app.Application
import android.util.Log
import holon.engine.FieldLog
import holon.engine.Recovery
import java.io.File

/** One private checkpoint before the first v1 engine opens the old data. Never exported. */
internal class Upgrade(app: Application) {
    private val root = app.filesDir
    private val saved = File(app.noBackupFilesDir,"before-v1")
    private val staging = File(app.noBackupFilesDir,"staging-v1")
    private val modelSizes = File(root,"models").listFiles()?.filter { it.name.endsWith(".gguf") }?.associateWith { it.length() }.orEmpty()
    private val files = listOf("deck","keys.json","keys.seal","models/chosen").flatMap { path ->
        File(root,path).walkTopDown().filter { it.isFile }.map { it.relativeTo(root).path }.toList()
    }
    private fun same(original: File, copy: File) = original.length() == copy.length() &&
        Recovery.digest(original.inputStream()) == Recovery.digest(copy.inputStream())

    fun before() {
        if (saved.exists()) return
        staging.deleteRecursively()
        check(staging.mkdirs())
        for (name in files) {
            val src = File(root,name)
            val copy = src.copyTo(File(staging,name))
            check(same(src,copy))
        }
        check(staging.renameTo(saved))
    }
    fun after() {
        val preserved = files.all { same(File(root,it),File(saved,it)) }
        val models = modelSizes.all { (f,size) -> f.exists() && f.length() == size }
        val counts = listOf("deck/sessions/","deck/memory/","deck/workspace/").map { part -> files.count { it.startsWith(part) } }
        val p = FieldLog.practice()
        val test = p.prior == 18 && p.verify(p.source,p.output) && !p.verify(p.output,p.output)
        Log.i("HolonUpgrade","v1 files="+files.size+" sessions/memory/workspace="+counts+
            " byteMatch="+preserved+" modelsSameSize="+models+" offlinePractice="+test)
    }
    companion object {
        fun checkpoint(app: Application): Upgrade? {
            if (File(app.noBackupFilesDir,"before-v1").exists()) return null
            return try { Upgrade(app).apply { before() } } catch (_: Exception) {
                // No schema change in v1. Never delete live data to make room for a backup.
                Log.w("HolonUpgrade","Checkpoint unavailable. Existing data remains in place.")
                null
            }
        }
    }
}
