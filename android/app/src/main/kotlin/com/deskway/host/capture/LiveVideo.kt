package com.deskway.host.capture

import android.os.SystemClock
import android.util.Log
import com.deskway.host.Backoff
import com.deskway.host.bridge.AppMessage
import com.deskway.host.bridge.HostMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * The screen as video while the host wants it: runs an encoder on the [screen] source in effect
 * (the projection, while allowed), and stops it, freeing the encoder, when the source goes. An
 * encoder that fails is reported and started again after a pause, for as long as it is wanted.
 *
 * An encoder that follows another closely sometimes gives nothing, however often it is shown the
 * screen (seen on Android 13 from Xiaomi). One that gives no picture is replaced until one does.
 */
class LiveVideo(
    private val screen: StateFlow<ScreenSource?>,
    private val scope: CoroutineScope,
    private val send: (AppMessage) -> Unit,
) {
    private var wanted: HostMessage.VideoStart? = null
    private var encoder: ScreenEncoder? = null
    private var startedAt = 0L
    private var retry: Job? = null

    /** Watches for the first frame since the screen was last shown to the encoder. */
    private var watch: Job? = null

    @Volatile
    private var pictured = false

    /** How many encoders in a row gave no picture. */
    @Volatile
    private var blank = 0
    private val backoff = Backoff(RETRY_MS, MAX_RETRY_MS, HEALTHY_MS)

    init {
        screen.onEach { restart() }.launchIn(scope)
    }

    @Synchronized
    fun start(want: HostMessage.VideoStart) {
        wanted = want
        restart()
    }

    @Synchronized
    fun stop() {
        wanted = null
        restart()
    }

    @Synchronized
    fun keyframe() {
        encoder?.requestKeyframe()
    }

    @Synchronized
    fun bitrate(bps: Int) {
        wanted = wanted?.copy(bitrate = bps)
        encoder?.setBitrate(bps)
    }

    /** While the network is behind nothing is encoded; then the screen is, as it is by then. */
    @Synchronized
    fun behind(on: Boolean) {
        wanted = wanted?.copy(behind = on)
        val running = encoder ?: return
        attempt(running) { hold(running, on) }
    }

    /** Takes the screen from [running], or shows it and sees that a picture comes of it. */
    private fun hold(running: ScreenEncoder, on: Boolean) {
        watch?.cancel()
        pictured = false
        running.hold(on)
        if (on) return
        watch = scope.launch {
            delay(FIRST_FRAME_MS shl minOf(blank, MAX_DOUBLINGS))
            replace(running)
        }
    }

    /** Another encoder in place of [running], unless a picture came of it. */
    @Synchronized
    private fun CoroutineScope.replace(running: ScreenEncoder) {
        if (!isActive || encoder !== running || pictured) return
        blank++
        Log.w(TAG, "no picture came: starting another encoder")
        startAfter(running, REPLACE_MS)
    }

    /** Runs the encoder for what the host wants on the source in effect, or stops it. */
    @Synchronized
    private fun restart() {
        retry?.cancel()
        watch?.cancel()
        encoder?.stop()
        encoder = null
        val want = wanted ?: return
        val source = screen.value ?: return send(AppMessage.CaptureEnded)
        val next = ScreenEncoder(source, ::frame, { failed -> scope.launch { ended(failed) } })
        encoder = next
        startedAt = SystemClock.elapsedRealtime()
        attempt(next) {
            next.start(Size(want.width, want.height), want.fps, want.level, want.bitrate)
            // Said before the first frame, which comes on the encoder's own thread.
            send(AppMessage.Capture(want.width, want.height))
            hold(next, want.behind)
        }
    }

    private fun frame(frame: AccessUnits.Frame) {
        pictured = true
        blank = 0
        send(AppMessage.Frame(frame.key, frame.data))
    }

    private fun attempt(running: ScreenEncoder, act: () -> Unit) = try {
        act()
    } catch (e: Exception) {
        // MediaCodec and the projection report what will not run with several exception types.
        Log.w(TAG, "encoder did not run", e)
        ended(running)
    }

    /** [failed] will give no more frames: unless it was replaced meanwhile, another starts later. */
    @Synchronized
    private fun ended(failed: ScreenEncoder) {
        if (encoder !== failed) return
        startAfter(failed, backoff.next(SystemClock.elapsedRealtime() - startedAt))
        send(AppMessage.CaptureEnded)
    }

    /** Stops [old] and starts another after [pause]. */
    private fun startAfter(old: ScreenEncoder, pause: Long) {
        watch?.cancel()
        old.stop()
        encoder = null
        retry = scope.launch {
            delay(pause)
            restart()
        }
    }

    private companion object {
        const val TAG = "LiveVideo"

        /** A screen that is shown gives a picture at once, changing or not. */
        const val FIRST_FRAME_MS = 1_000L

        const val MAX_DOUBLINGS = 4

        /** Long enough for the phone to be done with the encoder before. */
        const val REPLACE_MS = 200L
        const val RETRY_MS = 500L
        const val MAX_RETRY_MS = 30_000L
        const val HEALTHY_MS = 60_000L
    }
}
