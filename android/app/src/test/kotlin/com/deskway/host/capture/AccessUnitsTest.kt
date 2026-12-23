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

class FitSizeTest {
    @Test
    fun fitsTheBoxWhicheverWayTheScreenIsTurnedAndAligns() {
        assertEquals("unbounded", Size(1072, 2400), fitSize(Size(1080, 2400), 0, 0))
        assertEquals("a landscape box holds a portrait screen turned", Size(864, 1920), fitSize(Size(1080, 2400), 1920, 1080))
        assertEquals(Size(528, 1200), fitSize(Size(1080, 2400), 1200, 1200))
        assertEquals("exact scale, no drift below the bound", Size(1280, 576), fitSize(Size(2400, 1080), 1280, 720))
        assertEquals("never upscaled", Size(720, 1280), fitSize(Size(720, 1280), 3840, 2160))
        assertEquals("never below one block", Size(16, 16), fitSize(Size(1080, 2400), 20, 10))
    }
}
