package com.deskway.host

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.capture.AccessUnits
import com.deskway.host.capture.ScreenEncoder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class EncoderTest {
    @Test
    fun theFirstFrameAndEveryKeyFrameAskedForStartTheStream() {
        val frames = LinkedBlockingQueue<AccessUnits.Frame>()
        val encoder = ScreenEncoder(TestScreen(InstrumentationRegistry.getInstrumentation().targetContext), frames::put)
        val size = encoder.start(720, 1280, 30, 1_000_000)
        try {
            assertTrue("encoded within the bounds: $size", size.width <= 720 && size.height <= 1280)
            val first = frames.poll(10, TimeUnit.SECONDS)
            assertNotNull("a first frame", first)
            assertTrue("the first frame is a key frame with SPS and PPS", first!!.key && startsStream(first.data))
            Thread.sleep(500)
            frames.clear()
            encoder.requestKeyframe()
            val key = generateSequence { frames.poll(5, TimeUnit.SECONDS) }.take(60).firstOrNull { it.key }
            assertNotNull("a key frame after the request", key)
            assertTrue("it carries SPS and PPS", startsStream(key!!.data))
        } finally {
            encoder.stop()
        }
    }
}
