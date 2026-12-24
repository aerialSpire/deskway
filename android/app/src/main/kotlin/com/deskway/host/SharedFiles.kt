package com.deskway.host

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import java.io.File
import java.io.IOException
import java.io.InputStream

/**
 * Files the person picks with the system's file picker, copied into the Downloads folder of the
 * host's home, where its file tools and terminal reach them.
 * Nothing outside what the person picked is ever read.
 */
object SharedFiles {
    private const val TAG = "SharedFiles"

    /** How many files were copied, and the names of those that could not be. */
    class Imported(val added: Int, val failed: List<String>)

    private fun folder(context: Context) = File(HostProgram.home(context), "Downloads")

    /** Copies each picked document in. */
    fun import(context: Context, documents: List<Uri>): Imported {
        val folder = folder(context).apply { mkdirs() }
        val failed = mutableListOf<String>()
        for (uri in documents) {
            var name = safeName(uri.lastPathSegment.orEmpty())
            try {
                displayName(context, uri)?.let { name = safeName(it) }
                copy(folder, name) { context.contentResolver.openInputStream(uri) }
            } catch (e: Exception) {
                // The app that keeps the document answers with whatever exception it likes.
                Log.w(TAG, "copy a picked file", e)
                failed += name
            }
        }
        return Imported(documents.size - failed.size, failed)
    }

    /** Copies what [open] gives into [folder] under [name] or the next free one; a copy that fails leaves nothing. */
    internal fun copy(folder: File, name: String, open: () -> InputStream?) {
        val target = File(folder, uniqueName(name) { File(folder, it).exists() })
        try {
            val document = open() ?: throw IOException("the document has no content")
            document.use { input -> target.outputStream().use { input.copyTo(it) } }
        } catch (e: Exception) {
            target.delete()
            throw e
        }
    }

    private fun displayName(context: Context, uri: Uri): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }

    /** A provider's name as one file name: no folders, not hidden, not empty. */
    internal fun safeName(name: String): String =
        name.replace('/', '_').replace('\u0000', '_').trim().trimStart('.').trim().ifEmpty { "file" }

    /** [name], or "name (2).ext", "name (3).ext" … whichever is not [taken]. */
    internal fun uniqueName(name: String, taken: (String) -> Boolean): String {
        if (!taken(name)) return name
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        val (stem, ext) = name.substring(0, dot) to name.substring(dot)
        return generateSequence(2) { it + 1 }.map { "$stem ($it)$ext" }.first { !taken(it) }
    }
}
