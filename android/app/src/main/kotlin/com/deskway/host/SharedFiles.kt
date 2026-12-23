package com.deskway.host

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File

/**
 * Files the person picks with the system's file picker, copied into the Downloads folder of the
 * host's home, where its file tools and terminal reach them.
 * Nothing outside what the person picked is ever read.
 */
object SharedFiles {
    private fun folder(context: Context) = File(HostProgram.home(context), "Downloads")

    /** Copies each picked document in; returns how many were copied. */
    fun import(context: Context, documents: List<Uri>): Int {
        val folder = folder(context).apply { mkdirs() }
        return documents.count { uri ->
            val name = safeName(displayName(context, uri) ?: uri.lastPathSegment ?: "file")
            val target = File(folder, uniqueName(name) { File(folder, it).exists() })
            context.contentResolver.openInputStream(uri)?.use { input -> target.outputStream().use { input.copyTo(it) } } != null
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
