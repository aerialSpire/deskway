package com.deskway.host

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.display.DisplayManager
import android.os.PowerManager
import android.os.SystemClock
import android.view.Display

/**
 * Keeps the phone awake for whoever uses it from afar, as the host does on a computer. It does not
 * sleep while anyone is connected. Its screen, which gives no picture and takes no touch while it is
 * dark, is lit while it is watched and for a while after each use; then the phone's own settings
 * turn it off again. A lock screen that asks for a secret stays: only the person gets past it.
 */
class Awake(context: Context) : AutoCloseable {
    private val power = context.getSystemService(PowerManager::class.java)
    private val display = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
    private val connected = lock("connected", PowerManager.PARTIAL_WAKE_LOCK)
    private val watched = lock("watched", LIT)
    private val used = lock("used", LIT)

    private fun lock(why: String, kind: Int) = power.newWakeLock(kind, "deskway:$why").apply { setReferenceCounted(false) }

    /** Held for as long as it is wanted, however long that is. */
    @SuppressLint("WakelockTimeout")
    private fun PowerManager.WakeLock.hold(on: Boolean) = if (on) acquire() else release()

    fun connected(on: Boolean) = connected.hold(on)

    fun watched(on: Boolean) = watched.hold(on)

    /** Lights the screen for one use of it and waits until it shows a picture; whether it was dark. */
    fun use(): Boolean {
        val dark = !power.isInteractive
        used.acquire(USED_MS)
        val deadline = SystemClock.elapsedRealtime() + LIGHT_WAIT_MS
        while (dark && !(power.isInteractive && display.state == Display.STATE_ON) && SystemClock.elapsedRealtime() < deadline) Thread.sleep(LIGHT_POLL_MS)
        if (dark) Thread.sleep(DRAW_MS)
        return dark
    }

    override fun close() = listOf(connected, watched, used).forEach { it.release() }

    private companion object {
        // What Android names instead belongs to an app's own page; the host works with none open.
        @Suppress("DEPRECATION")
        const val LIT = PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP

        /** As long as an AI client may think between two steps. */
        const val USED_MS = 60_000L
        const val LIGHT_WAIT_MS = 2_000L
        const val LIGHT_POLL_MS = 20L

        /** Until the first picture after the display says it is on: 200 to 300 ms on a Xiaomi phone, black before. */
        const val DRAW_MS = 500L
    }
}
