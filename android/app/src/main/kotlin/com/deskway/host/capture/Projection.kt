package com.deskway.host.capture

import android.content.Context
import android.content.Intent
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Surface
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Screen projection while the person allows it. The system asks them each time; it ends when
 * they stop it (or the system does), and is not asked for again without them.
 */
object Projection {
    private val active = MutableStateFlow<ProjectionSource?>(null)
    val source: StateFlow<ProjectionSource?> = active.asStateFlow()

    /** Asks the person: for the whole screen, since input acts on it and not on one app's part. */
    fun consent(context: Context): Intent {
        val manager = context.getSystemService(MediaProjectionManager::class.java)
        return if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) manager.createScreenCaptureIntent()
        else manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
    }

    /** Takes the person's consent; the caller already runs a mediaProjection foreground service. */
    fun grant(context: Context, resultCode: Int, data: Intent) {
        val manager = context.getSystemService(MediaProjectionManager::class.java)
        val projection = manager.getMediaProjection(resultCode, data) ?: return
        active.value?.release()
        active.value = ProjectionSource(context.applicationContext, projection) { ended -> active.compareAndSet(ended, null) }
    }

    fun stop() {
        active.value?.release()
    }
}

/**
 * The screen through one MediaProjection. Its one virtual display is kept for the projection's
 * life (a projection may make only one) and gets the encoder's surface while one runs.
 */
class ProjectionSource internal constructor(
    private val context: Context,
    private val projection: MediaProjection,
    private val onEnded: (ProjectionSource) -> Unit,
) : ScreenSource {
    private var display: VirtualDisplay? = null

    init {
        projection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                synchronized(this@ProjectionSource) {
                    display?.release()
                    display = null
                }
                onEnded(this@ProjectionSource)
            }
        }, Handler(Looper.getMainLooper()))
    }

    @Synchronized
    override fun attach(surface: Surface, size: Size) {
        val dpi = context.resources.displayMetrics.densityDpi
        val current = display
        if (current == null) {
            display = projection.createVirtualDisplay(
                "deskway", size.width, size.height, dpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, surface, null, null,
            )
        } else {
            current.resize(size.width, size.height, dpi)
            current.surface = surface
        }
    }

    @Synchronized
    override fun detach() {
        display?.surface = null
    }

    /** Ends the projection; the system's indicator goes away. */
    fun release() = projection.stop()
}
