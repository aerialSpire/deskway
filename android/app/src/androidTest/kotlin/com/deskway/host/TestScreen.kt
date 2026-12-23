package com.deskway.host

import android.app.Presentation
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.View
import com.deskway.host.capture.ScreenSource
import com.deskway.host.capture.Size
import java.util.concurrent.CountDownLatch

/**
 * A screen this app owns, for tests: a private virtual display over the encoder's surface,
 * showing a view that changes every frame. The real source, MediaProjection, needs the
 * person's consent and is not exercised here.
 */
class TestScreen(private val context: Context) : ScreenSource {
    private val main = Handler(Looper.getMainLooper())
    private var display: VirtualDisplay? = null
    private var presentation: Presentation? = null

    override fun screenSize() = Size(720, 1280)

    override fun attach(surface: Surface, size: Size) {
        val created = context.getSystemService(DisplayManager::class.java)
            .createVirtualDisplay("deskway-test", size.width, size.height, 160, surface, 0)
        display = created
        onMain { presentation = Presentation(context, created.display).apply { setContentView(Changing(context)); show() } }
    }

    override fun detach() {
        onMain {
            presentation?.dismiss()
            presentation = null
        }
        display?.release()
        display = null
    }

    private fun onMain(block: () -> Unit) {
        val done = CountDownLatch(1)
        main.post { block(); done.countDown() }
        done.await()
    }

    private class Changing(context: Context) : View(context) {
        private var frame = 0

        override fun onDraw(canvas: Canvas) {
            frame++
            canvas.drawColor(Color.rgb(frame * 7 % 256, frame * 3 % 256, 128))
            postInvalidateOnAnimation()
        }
    }
}

/** Whether a viewer can start at [au]: SPS and PPS, then an IDR picture (Annex B). */
fun startsStream(au: ByteArray): Boolean {
    var sps = false
    var pps = false
    for (i in 0 until au.size - 3) {
        if (au[i].toInt() != 0 || au[i + 1].toInt() != 0 || au[i + 2].toInt() != 1) continue
        when (au[i + 3].toInt() and 0x1f) {
            7 -> sps = true
            8 -> pps = true
            5 -> return sps && pps
        }
    }
    return false
}
