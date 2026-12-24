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
import kotlinx.coroutines.launch

/**
 * The screen as video while the host wants it: runs an encoder on the [screen] source in effect
 * (the projection, while allowed), and stops it, freeing the encoder, when the source goes. An
 * encoder that fails is reported and started again after a pause, for as long as it is wanted.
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
        attempt(running) { running.hold(on) }
    }

    /** Runs the encoder for what the host wants on the source in effect, or stops it. */
    @Synchronized
    private fun restart() {
        retry?.cancel()
        encoder?.stop()
        encoder = null
        val want = wanted ?: return
        val source = screen.value ?: return send(AppMessage.CaptureEnded)
        val next = ScreenEncoder(source, { send(AppMessage.Frame(it.key, it.data)) }, { failed -> scope.launch { ended(failed) } })
        encoder = next
        startedAt = SystemClock.elapsedRealtime()
        attempt(next) {
            next.start(Size(want.width, want.height), want.fps, want.level, want.bitrate)
            // Said before the first frame, which comes on the encoder's own thread.
            send(AppMessage.Capture(want.width, want.height))
            next.hold(want.behind)
        }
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
        failed.stop()
        encoder = null
        send(AppMessage.CaptureEnded)
        val pause = backoff.next(SystemClock.elapsedRealtime() - startedAt)
        retry = scope.launch {
            delay(pause)
            restart()
        }
    }

    private companion object {
        const val TAG = "LiveVideo"
        const val RETRY_MS = 500L
        const val MAX_RETRY_MS = 30_000L
        const val HEALTHY_MS = 60_000L
    }
}
