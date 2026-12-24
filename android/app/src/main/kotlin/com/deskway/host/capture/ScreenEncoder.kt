package com.deskway.host.capture

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecInfo.CodecProfileLevel as L
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Where the encoder's input surface gets the screen from. */
interface ScreenSource {
    /** Shows the screen on [surface] at [size] until [detach]. */
    fun attach(surface: Surface, size: Size)
    fun detach()
}

data class Size(val width: Int, val height: Int)

/** MediaCodec's AVC level constants and the `level_idc` each is. */
private val LEVEL_IDC = mapOf(
    L.AVCLevel1 to 10, L.AVCLevel1b to 9, L.AVCLevel11 to 11, L.AVCLevel12 to 12, L.AVCLevel13 to 13,
    L.AVCLevel2 to 20, L.AVCLevel21 to 21, L.AVCLevel22 to 22, L.AVCLevel3 to 30, L.AVCLevel31 to 31,
    L.AVCLevel32 to 32, L.AVCLevel4 to 40, L.AVCLevel41 to 41, L.AVCLevel42 to 42, L.AVCLevel5 to 50,
    L.AVCLevel51 to 51, L.AVCLevel52 to 52, L.AVCLevel6 to 60, L.AVCLevel61 to 61, L.AVCLevel62 to 62,
)

/**
 * The phone's H.264 encoder, the first Android lists, with the profile every browser decodes by the
 * name this encoder has for it, and the highest `level_idc` it writes that at.
 */
private class Encoder(val name: String, val profile: Int, val level: Int)

private fun encoder(): Encoder? {
    val info = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        .firstOrNull { it.isEncoder && MediaFormat.MIMETYPE_VIDEO_AVC in it.supportedTypes } ?: return null
    val listed = info.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).profileLevels
    val profile = if (listed.any { it.profile == L.AVCProfileConstrainedBaseline }) L.AVCProfileConstrainedBaseline else L.AVCProfileBaseline
    return Encoder(info.name, profile, listed.filter { it.profile == profile }.maxOfOrNull { LEVEL_IDC[it.level] ?: 0 } ?: 0)
}

/** The highest H.264 `level_idc` the phone's encoder has (0: none found). */
fun encoderLevel(): Int = encoder()?.level ?: 0

/**
 * H.264 from a [ScreenSource] through MediaCodec. Key frames come only when asked for; on a
 * still screen the last frame is repeated now and then so that a request is answered.
 * [onFailed] hears, on the codec's thread, that a running encoder failed: it gives no more frames.
 */
class ScreenEncoder(
    private val source: ScreenSource,
    private val sink: (AccessUnits.Frame) -> Unit,
    private val onFailed: (ScreenEncoder) -> Unit,
) {
    /** A running codec with its input, and the thread its callbacks run on, where it is also released. */
    private class Running(val codec: MediaCodec, val thread: HandlerThread, val size: Size) {
        val handler = Handler(thread.looper)
        var surface: Surface? = null

        /** The source is not shown on [surface]: nothing is encoded. */
        var held = true

        /** Set on [thread] when the codec is released: callbacks still queued do nothing. */
        var released = false
    }

    private var running: Running? = null

    /**
     * Makes an encoder for [size] and [level] (a `level_idc`; the host chose both, `video::size`)
     * ready, held: it encodes from [hold] `false` on. A running encoder is replaced.
     */
    @Synchronized
    fun start(size: Size, fps: Int, level: Int, bitrate: Int) {
        stop()
        val encoder = checkNotNull(encoder()) { "no H.264 encoder" }
        val codec = MediaCodec.createByCodecName(encoder.name)
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, size.width, size.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate.coerceAtLeast(MIN_BITRATE))
            setInteger(MediaFormat.KEY_FRAME_RATE, fps.takeIf { it > 0 } ?: DEFAULT_FPS)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, -1)
            setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, REPEAT_AFTER_US)
            // The encoders of Android 11 refuse a profile without a level, and one they do not list.
            setInteger(MediaFormat.KEY_PROFILE, encoder.profile)
            setInteger(MediaFormat.KEY_LEVEL, LEVEL_IDC.entries.first { it.value == level }.key)
        }
        val run = Running(codec, HandlerThread("encoder").also { it.start() }, size)
        val units = AccessUnits()
        run.codec.setCallback(object : MediaCodec.Callback() {
            override fun onInputBufferAvailable(codec: MediaCodec, index: Int) {}

            override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
                if (run.released) return
                val buffer = codec.getOutputBuffer(index)
                if (buffer != null && info.size > 0) {
                    val data = ByteArray(info.size)
                    buffer.position(info.offset)
                    buffer.get(data)
                    val config = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0
                    val key = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                    units.accept(data, config, key)?.let(sink)
                }
                codec.releaseOutputBuffer(index, false)
            }

            override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) {
                Log.w(TAG, "encoder failed", e)
                if (!run.released) onFailed(this@ScreenEncoder)
            }

            override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {}
        }, run.handler)
        try {
            run.codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            run.surface = run.codec.createInputSurface()
            run.codec.start()
            running = run
        } catch (e: Exception) {
            running = null
            release(run)
            throw e
        }
    }

    /**
     * Takes the screen away from the encoder, or shows it again, which encodes it as it is then:
     * frames skipped by the codec alone would leave a screen that went still out of date.
     */
    @Synchronized
    fun hold(on: Boolean) {
        val run = running ?: return
        val surface = run.surface ?: return
        if (run.held == on) return
        if (on) source.detach() else source.attach(surface, run.size)
        run.held = on
    }

    @Synchronized
    fun requestKeyframe() = tell(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)

    @Synchronized
    fun setBitrate(bps: Int) = tell(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bps.coerceAtLeast(MIN_BITRATE))

    private fun tell(parameter: String, value: Int) {
        try {
            running?.codec?.setParameters(Bundle().apply { putInt(parameter, value) })
        } catch (e: IllegalStateException) {
            // It failed: [onFailed] says so.
            Log.w(TAG, "encoder no longer takes $parameter", e)
        }
    }

    /** Stops encoding and releases the encoder; nothing is captured until the next [start]. */
    @Synchronized
    fun stop() {
        val run = running ?: return
        running = null
        if (!run.held) source.detach()
        release(run)
    }

    /** Releases the codec on its own thread, between callbacks, and ends that thread. */
    private fun release(run: Running) {
        val done = CountDownLatch(1)
        run.handler.post {
            run.released = true
            try {
                run.codec.stop()
            } catch (e: IllegalStateException) {
                // Not started, or already failed.
                Log.w(TAG, "encoder stop", e)
            }
            run.codec.release()
            run.surface?.release()
            done.countDown()
        }
        done.await(RELEASE_WAIT_S, TimeUnit.SECONDS)
        run.thread.quitSafely()
    }

    private companion object {
        const val TAG = "ScreenEncoder"
        const val MIN_BITRATE = 100_000
        const val DEFAULT_FPS = 30
        const val REPEAT_AFTER_US = 200_000L
        const val RELEASE_WAIT_S = 5L
    }
}
