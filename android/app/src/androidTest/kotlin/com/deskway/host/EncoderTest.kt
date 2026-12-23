package com.deskway.host

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.capture.AccessUnits
import com.deskway.host.capture.ScreenEncoder
import com.deskway.host.capture.Size
import com.deskway.host.capture.encoderLevel
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class EncoderTest {
    @Test
    fun thePhoneHasAnH264EncoderLevel() {
        assertTrue(encoderLevel() >= 31)
    }

    @Test
    fun theFirstFrameAndEveryKeyFrameAskedForStartTheStream() {
        val frames = LinkedBlockingQueue<AccessUnits.Frame>()
        val encoder = ScreenEncoder(TestScreen(InstrumentationRegistry.getInstrumentation().targetContext), frames::put)
        encoder.start(Size(720, 1280), 30, 1_000_000)
        try {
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
