package com.deskway.host

import java.io.File
import java.io.IOException
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SharedFilesTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun aPickedNameBecomesOneVisibleFileName() {
        assertEquals("a_b.txt", SharedFiles.safeName("a/b.txt"))
        assertEquals("env", SharedFiles.safeName(".env"))
        assertEquals("file", SharedFiles.safeName(" .. "))
    }

    @Test
    fun aTakenNameGetsTheNextNumberBeforeItsExtension() {
        val taken = setOf("photo.jpg", "photo (2).jpg", "notes")
        assertEquals("report.pdf", SharedFiles.uniqueName("report.pdf", taken::contains))
        assertEquals("photo (3).jpg", SharedFiles.uniqueName("photo.jpg", taken::contains))
        assertEquals("notes (2)", SharedFiles.uniqueName("notes", taken::contains))
    }

    @Test
    fun aDocumentThatCannotBeReadToItsEndLeavesNothingAndHarmsNoFileOfItsName() {
        SharedFiles.copy(folder.root, "a.txt") { "first".byteInputStream() }
        val breaksOff = object : InputStream() {
            private var left = 3
            override fun read() = if (left-- > 0) 'x'.code else throw IOException("offline")
        }
        assertThrows(IOException::class.java) { SharedFiles.copy(folder.root, "a.txt") { breaksOff } }
        assertThrows(SecurityException::class.java) { SharedFiles.copy(folder.root, "a.txt") { throw SecurityException("revoked") } }
        assertThrows(IOException::class.java) { SharedFiles.copy(folder.root, "a.txt") { null } }
        assertEquals(listOf("a.txt"), folder.root.list()?.toList())
        assertEquals("first", File(folder.root, "a.txt").readText())
    }
}
