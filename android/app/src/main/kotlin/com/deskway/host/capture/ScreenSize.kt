package com.deskway.host.capture

import android.content.Context
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.os.Handler
import android.os.Looper
import android.view.Display
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The screen's size in pixels as it is turned now, followed as the display changes. */
class ScreenSize(context: Context) : AutoCloseable {
    private val displays = context.getSystemService(DisplayManager::class.java)
    private val state = MutableStateFlow(read())
    val size: StateFlow<Size> = state.asStateFlow()

    private val listener = object : DisplayManager.DisplayListener {
        override fun onDisplayChanged(displayId: Int) {
            if (displayId == Display.DEFAULT_DISPLAY) state.value = read()
        }

        override fun onDisplayAdded(displayId: Int) {}

        override fun onDisplayRemoved(displayId: Int) {}
    }

    init {
        displays.registerDisplayListener(listener, Handler(Looper.getMainLooper()))
    }

    // The real size of the built-in display without a window context, which a service has not.
    @Suppress("DEPRECATION")
    private fun read(): Size {
        val size = Point()
        displays.getDisplay(Display.DEFAULT_DISPLAY).getRealSize(size)
        return Size(size.x, size.y)
    }

    override fun close() = displays.unregisterDisplayListener(listener)
}
