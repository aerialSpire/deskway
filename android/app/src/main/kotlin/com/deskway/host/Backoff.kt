package com.deskway.host

/**
 * How long to wait before starting again something that ended: [firstMs], and twice as long with
 * each failure in a row, at most [mostMs]. A run longer than [healthyMs] was no failure to start.
 */
class Backoff(private val firstMs: Long, private val mostMs: Long, private val healthyMs: Long) {
    private var failures = 0

    /** The pause after a run that lasted [ranMs]. */
    fun next(ranMs: Long): Long {
        failures = if (ranMs > healthyMs) 1 else failures + 1
        return minOf(mostMs, firstMs shl minOf(failures - 1, MAX_DOUBLINGS))
    }

    private companion object {
        const val MAX_DOUBLINGS = 16
    }
}
