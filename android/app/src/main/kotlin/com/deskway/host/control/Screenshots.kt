package com.deskway.host.control

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.ScreenshotResult
import android.accessibilityservice.AccessibilityService.TakeScreenshotCallback
import android.graphics.Bitmap
import android.os.Build
import android.os.SystemClock
import android.view.Display
import com.deskway.host.bridge.Failure
import java.io.ByteArrayOutputStream
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** A still of the screen, or why there is none. */
sealed interface Still {
    class Shot(val width: Int, val height: Int, val jpeg: ByteArray) : Still
    data class None(val why: Failure) : Still
}

/** Stills of the screen through [service]. */
class Screenshots(private val service: AccessibilityService) {
    /**
     * One JPEG of the screen at most [max] pixels wide. Android takes one screenshot at a time
     * and refuses the next for a while (a second on Android 11, a third of one later): this
     * waits until it may. Called from one thread.
     */
    fun take(max: Int): Still {
        val deadline = SystemClock.elapsedRealtime() + WAIT_MS
        while (true) {
            val answer = CompletableFuture<Any>()
            service.takeScreenshot(Display.DEFAULT_DISPLAY, Runnable::run, object : TakeScreenshotCallback {
                override fun onSuccess(result: ScreenshotResult) {
                    answer.complete(result)
                }

                override fun onFailure(errorCode: Int) {
                    answer.complete(errorCode)
                }
            })
            val result = answer.get(WAIT_MS, TimeUnit.MILLISECONDS)
            if (result is ScreenshotResult) return shot(result, max)
            if (result != AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT) return Still.None(why(result as Int))
            if (SystemClock.elapsedRealtime() > deadline) return Still.None(Failure.FAILED)
            Thread.sleep(AGAIN_MS)
        }
    }

    private fun why(errorCode: Int): Failure {
        val secure = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW
        return if (secure) Failure.PROTECTED else Failure.FAILED
    }

    private fun shot(result: ScreenshotResult, max: Int): Still {
        val hardware = result.hardwareBuffer.use { Bitmap.wrapHardwareBuffer(it, result.colorSpace) } ?: return Still.None(Failure.FAILED)
        val scale = minOf(1.0, max.toDouble() / hardware.width)
        val w = maxOf(1, (hardware.width * scale).toInt())
        val h = maxOf(1, (hardware.height * scale).toInt())
        val scaled = Bitmap.createScaledBitmap(hardware.copy(Bitmap.Config.ARGB_8888, false), w, h, true)
        hardware.recycle()
        val jpeg = ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it) }.toByteArray()
        scaled.recycle()
        return Still.Shot(w, h, jpeg)
    }

    private companion object {
        /** Well within what the host waits for a still. */
        const val WAIT_MS = 5_000L
        const val AGAIN_MS = 50L
        const val JPEG_QUALITY = 70
    }
}
