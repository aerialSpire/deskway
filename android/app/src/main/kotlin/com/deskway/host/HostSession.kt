package com.deskway.host

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.deskway.host.bridge.AppEntry
import com.deskway.host.bridge.AppMessage
import com.deskway.host.bridge.BridgeConnection
import com.deskway.host.bridge.Failure
import com.deskway.host.bridge.HostMessage
import com.deskway.host.bridge.TouchAction
import com.deskway.host.capture.AccessUnits
import com.deskway.host.capture.ScreenEncoder
import com.deskway.host.capture.ScreenSize
import com.deskway.host.capture.ScreenSource
import com.deskway.host.capture.Size
import com.deskway.host.control.ControlService
import com.deskway.host.control.NotificationService
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach

/**
 * Carries out on the phone what the host program asks over one bridge connection, and reports
 * the permissions in effect as they change. Input runs in order on one thread, so a `done` is
 * answered after everything sent before it; queries run on another.
 *
 * [screen] is the screen source in effect (the projection, while allowed): video runs while the
 * host wants it and a source is there, and stops, freeing the encoder, when the source goes.
 */
class HostSession(
    private val context: Context,
    private val bridge: BridgeConnection,
    private val screen: StateFlow<ScreenSource?>,
    private val onStatus: (HostMessage.Status) -> Unit,
) {
    private val input: ExecutorService = Executors.newSingleThreadExecutor()
    private val queries: ExecutorService = Executors.newSingleThreadExecutor()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var encoder: ScreenEncoder? = null
    private var wanted: HostMessage.VideoStart? = null
    private var touch: Touch? = null
    private val screenSize = ScreenSize(context)

    /** A touch in progress: its points so far and when it began. */
    private class Touch(val points: MutableList<Pair<Double, Double>>, val start: Long)

    init {
        combine(ControlService.instance, screen, NotificationService.instance, screenSize.size) { control, source, listener, size ->
            AppMessage.State(control != null, source != null, listener != null, size.width, size.height)
        }.distinctUntilChanged().onEach(::send).launchIn(scope)
        screen.onEach { source -> synchronized(this) { restartVideo(source) } }.launchIn(scope)
    }

    private fun send(message: AppMessage) {
        try {
            bridge.send(message)
        } catch (e: IOException) {
            Log.w(TAG, "bridge closed", e)
        }
    }

    fun handle(message: HostMessage) {
        when (message) {
            is HostMessage.Hello -> Unit
            is HostMessage.Status -> onStatus(message)
            is HostMessage.VideoStart -> synchronized(this) {
                wanted = message
                restartVideo(screen.value)
            }
            HostMessage.VideoStop -> synchronized(this) {
                wanted = null
                restartVideo(null)
            }
            HostMessage.Keyframe -> synchronized(this) { encoder?.requestKeyframe() }
            is HostMessage.Bitrate -> synchronized(this) {
                wanted = wanted?.copy(bitrate = message.bps)
                encoder?.setBitrate(message.bps)
            }
            is HostMessage.Snapshot -> snapshot(message)
            is HostMessage.Touch -> input.execute { touch(message) }
            is HostMessage.Scroll -> input.execute { control()?.gesture(scrollPath(message), SCROLL_MS) }
            is HostMessage.Text -> input.execute { control()?.type(message.text) }
            is HostMessage.Key -> input.execute { control()?.key(message.code, message.meta) }
            is HostMessage.Done -> input.execute { send(AppMessage.Done(message.id)) }
            is HostMessage.Tree -> queries.execute {
                send(control()?.let { AppMessage.Tree(message.id, it.tree()) } ?: AppMessage.Failed(message.id, Failure.UNAVAILABLE))
            }
            is HostMessage.Act -> input.execute {
                val control = control()
                val why = if (control == null) Failure.UNAVAILABLE else control.act(message.node, message.action, message.value)
                send(if (why == null) AppMessage.Done(message.id) else AppMessage.Failed(message.id, why))
            }
            is HostMessage.Front -> queries.execute {
                send(control()?.let { AppMessage.Front(message.id, it.front()) } ?: AppMessage.Failed(message.id, Failure.UNAVAILABLE))
            }
            is HostMessage.Clipboard -> input.execute { answer(message.id, setClipboard(message.text)) }
            is HostMessage.Apps -> queries.execute { send(AppMessage.Apps(message.id, apps())) }
            is HostMessage.Launch -> input.execute { answer(message.id, launch(message.pkg)) }
            is HostMessage.Notifications -> queries.execute {
                send(NotificationService.instance.value?.let { AppMessage.Notifications(message.id, it.list()) }
                    ?: AppMessage.Failed(message.id, Failure.UNAVAILABLE))
            }
            is HostMessage.Reply -> input.execute {
                val listener = NotificationService.instance.value
                if (listener == null) send(AppMessage.Failed(message.id, Failure.UNAVAILABLE))
                else answer(message.id, listener.reply(message.key, message.text))
            }
        }
    }

    private fun control(): ControlService? = ControlService.instance.value

    private fun answer(id: String, ok: Boolean) = send(if (ok) AppMessage.Done(id) else AppMessage.Failed(id, Failure.FAILED))

    /** Runs the encoder for what the host wants on [source], or stops it. Holds the lock. */
    private fun restartVideo(source: ScreenSource?) {
        encoder?.stop()
        encoder = null
        val want = wanted ?: return
        if (source == null) {
            send(AppMessage.CaptureEnded)
            return
        }
        val next = ScreenEncoder(source) { frame: AccessUnits.Frame -> send(AppMessage.Frame(frame.key, frame.data)) }
        try {
            val size = Size(want.width, want.height)
            next.start(size, want.fps, want.bitrate)
            encoder = next
            send(AppMessage.Capture(size.width, size.height))
        } catch (e: Exception) {
            // MediaCodec reports a codec that would not start with several exception types.
            Log.w(TAG, "encoder did not start", e)
            next.stop()
            send(AppMessage.CaptureEnded)
        }
    }

    private fun snapshot(message: HostMessage.Snapshot) {
        val control = control() ?: return send(AppMessage.Failed(message.id, Failure.UNAVAILABLE))
        control.screenshot(queries, message.max) { shot, failure ->
            send(if (shot != null) AppMessage.Snapshot(message.id, shot.width, shot.height, shot.jpeg) else AppMessage.Failed(message.id, failure ?: Failure.FAILED))
        }
    }

    /** One touch is one gesture: it is performed when it is lifted, with the time it was held. */
    private fun touch(message: HostMessage.Touch) {
        val point = message.x to message.y
        when (message.action) {
            TouchAction.DOWN -> touch = Touch(mutableListOf(point), SystemClock.uptimeMillis())
            TouchAction.MOVE -> touch?.points?.add(point)
            TouchAction.UP -> {
                val done = touch ?: return
                touch = null
                done.points += point
                control()?.gesture(done.points, SystemClock.uptimeMillis() - done.start)
            }
        }
    }

    private fun apps(): List<AppEntry> {
        val pm = context.packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return pm.queryIntentActivities(launcher, 0)
            .map { AppEntry(it.activityInfo.packageName, it.loadLabel(pm).toString()) }
            .distinctBy { it.pkg }
            .sortedBy { it.label.lowercase() }
    }

    /** Android lets any app put text on the clipboard; only reading it is kept from the background. */
    private fun setClipboard(text: String): Boolean {
        val done = CountDownLatch(1)
        Handler(Looper.getMainLooper()).post {
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Deskway", text))
            done.countDown()
        }
        return done.await(CLIPBOARD_WAIT_S, TimeUnit.SECONDS)
    }

    private fun launch(pkg: String): Boolean {
        val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: return false
        return control()?.launch(intent) ?: false
    }

    /** Stops video and everything queued. */
    fun close() {
        scope.cancel()
        screenSize.close()
        synchronized(this) {
            wanted = null
            restartVideo(null)
        }
        input.shutdownNow()
        queries.shutdownNow()
    }

    private companion object {
        const val TAG = "HostSession"
        const val SCROLL_MS = 300L
        const val CLIPBOARD_WAIT_S = 5L
    }
}

/**
 * A wheel turn as a swipe from where the pointer is: turning down moves the content up, as a
 * finger moving up does. Wheel steps are about 100 pixels; a swipe goes at most 0.4 of the screen.
 */
internal fun scrollPath(scroll: HostMessage.Scroll): List<Pair<Double, Double>> {
    fun along(delta: Double) = (delta / WHEEL_PIXELS_PER_SCREEN).coerceIn(-MAX_SWIPE, MAX_SWIPE)
    val endX = (scroll.x - along(scroll.dx)).coerceIn(0.0, 1.0)
    val endY = (scroll.y - along(scroll.dy)).coerceIn(0.0, 1.0)
    return listOf(scroll.x to scroll.y, endX to endY)
}

private const val WHEEL_PIXELS_PER_SCREEN = 1000.0
private const val MAX_SWIPE = 0.4
