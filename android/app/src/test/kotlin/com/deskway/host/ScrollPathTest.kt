package com.deskway.host

import com.deskway.host.bridge.HostMessage
import org.junit.Assert.assertEquals
import org.junit.Test

class ScrollPathTest {
    @Test
    fun turningTheWheelDownSwipesUpFromThePointerWithinTheScreen() {
        assertEquals(listOf(0.5 to 0.5, 0.5 to 0.4), scrollPath(HostMessage.Scroll(0.5, 0.5, 0.0, 100.0)))
        assertEquals(listOf(0.5 to 0.5, 0.5 to 0.9), scrollPath(HostMessage.Scroll(0.5, 0.5, 0.0, -5000.0)))
        assertEquals(listOf(0.9 to 0.2, 1.0 to 0.2), scrollPath(HostMessage.Scroll(0.9, 0.2, -300.0, 0.0)))
    }
}
