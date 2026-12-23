package com.deskway.host

import org.junit.Assert.assertEquals
import org.junit.Test

class BackoffTest {
    @Test
    fun thePauseDoublesWithEachFailureInARowAndStartsShortAfterAHealthyRun() {
        val backoff = Backoff(firstMs = 500, mostMs = 3_000, healthyMs = 60_000)
        assertEquals(listOf(500L, 1_000L, 2_000L, 3_000L, 3_000L), List(5) { backoff.next(10) })
        assertEquals(500L, backoff.next(60_001))
        assertEquals(1_000L, backoff.next(10))
    }
}
