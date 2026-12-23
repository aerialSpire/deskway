package com.deskway.host

import org.junit.Assert.assertEquals
import org.junit.Test

class SharedFilesTest {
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
}
