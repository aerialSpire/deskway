package com.deskway.host.capture

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AccessUnitsTest {
    private val sets = byteArrayOf(0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x68, 2)
    private val idr = byteArrayOf(0, 0, 0, 1, 0x65, 3)
    private val p = byteArrayOf(0, 0, 0, 1, 0x41, 4)

    @Test
    fun keyFramesCarryTheParameterSetsAndOtherFramesPassAsTheyAre() {
        val units = AccessUnits()
        assertNull(units.accept(sets, codecConfig = true, keyFrame = false))
        val key = units.accept(idr, codecConfig = false, keyFrame = true)!!
        assertEquals(true, key.key)
        assertArrayEquals(sets + idr, key.data)
        val next = units.accept(p, codecConfig = false, keyFrame = false)!!
        assertEquals(false, next.key)
        assertArrayEquals(p, next.data)
    }
}
