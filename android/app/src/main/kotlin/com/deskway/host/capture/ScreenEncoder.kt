package com.deskway.host.capture

import android.media.MediaCodec
import android.media.MediaCodecInfo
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
    /** The screen's size in pixels, as it is now. */
    fun screenSize(): Size

    /** Shows the screen on [surface] at [size] until [detach]. */
    fun attach(surface: Surface, size: Size)
    fun detach()
}

data class Size(val width: Int, val height: Int)

/**
 * Fits [source] into a box of [boxLong] × [boxShort] pixels whichever way it is turned (0: no
 * bound), keeping its shape; sides are multiples of [align], as hardware encoders want.
 */
fun fitSize(source: Size, boxLong: Int, boxShort: Int, align: Int = 16): Size {
    val portrait = source.height > source.width
    val long = maxOf(source.width, source.height).toLong()
    val short = minOf(source.width, source.height).toLong()
    // The scale as a fraction num/den, the smallest of 1 and each bound's (exact, no rounding drift).
    var num = 1L
    var den = 1L
    for ((bound, side) in listOf(boxLong.toLong() to long, boxShort.toLong() to short)) {
        if (bound in 1 until side && bound * den < num * side) {
            num = bound
            den = side
        }
    }
    fun aligned(side: Long) = maxOf(align.toLong(), side * num / den / align * align).toInt()
    val (w, h) = aligned(long) to aligned(short)
    return if (portrait) Size(h, w) else Size(w, h)
}

/**
 * H.264 from a [ScreenSource] through MediaCodec. Key frames come only when asked for; on a
 * still screen the last frame is repeated now and then so that a request is answered.
 */
class ScreenEncoder(private val source: ScreenSource, private val sink: (AccessUnits.Frame) -> Unit) {
    /** A running codec and the thread its callbacks run on, where it is also released. */
    private class Running(val codec: MediaCodec, val thread: HandlerThread) {
        val handler = Handler(thread.looper)

        /** Set on [thread] when the codec is released: callbacks still queued do nothing. */
        var released = false
    }

    private var running: Running? = null

    /** Starts encoding; returns the encoded size. A running encoder is replaced. */
    @Synchronized
    fun start(maxWidth: Int, maxHeight: Int, fps: Int, bitrate: Int): Size {
        stop()
        val size = fitSize(source.screenSize(), maxOf(maxWidth, maxHeight), minOf(maxWidth, maxHeight))
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, size.width, size.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate.coerceAtLeast(MIN_BITRATE))
            setInteger(MediaFormat.KEY_FRAME_RATE, fps.takeIf { it > 0 } ?: DEFAULT_FPS)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, -1)
            setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, REPEAT_AFTER_US)
            setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileConstrainedBaseline)
        }
        val run = Running(MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC), HandlerThread("encoder").also { it.start() })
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
            }

            override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {}
        }, run.handler)
        try {
            run.codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            val surface = run.codec.createInputSurface()
            run.codec.start()
            source.attach(surface, size)
        } catch (e: Exception) {
            release(run)
            throw e
        }
        running = run
        return size
    }

    @Synchronized
    fun requestKeyframe() {
        running?.codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) })
    }

    @Synchronized
    fun setBitrate(bps: Int) {
        running?.codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bps.coerceAtLeast(MIN_BITRATE)) })
    }

    /** Stops encoding and releases the encoder; nothing is captured until the next [start]. */
    @Synchronized
    fun stop() {
        val run = running ?: return
        running = null
        source.detach()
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
