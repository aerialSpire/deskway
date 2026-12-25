package com.deskway.host

import android.content.Context
import android.content.Intent
import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.os.PowerManager
import android.view.KeyEvent
import android.view.Surface
import androidx.activity.result.contract.ActivityResultContracts
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.bridge.BridgeListener
import com.deskway.host.bridge.Finger
import com.deskway.host.bridge.HostMessage
import com.deskway.host.capture.Projection
import com.deskway.host.capture.ScreenSource
import com.deskway.host.capture.Size
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** What the host program hears when permissions and capture come and go while it uses them. */
@RunWith(AndroidJUnit4::class)
class HostSessionTest {
    @get:Rule
    val access = AccessibilityOn()
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext

    private val video = HostMessage.VideoStart(360, 640, 30, 31, 500_000, behind = false)

    /** A session with the test at the host program's end of its bridge. */
    private class Host(val session: HostSession, private val sent: LinkedBlockingQueue<JSONObject>) {
        /** The next message that [fits]; others are passed over. */
        fun next(what: String, fits: (JSONObject) -> Boolean): JSONObject {
            val passed = mutableListOf<String>()
            while (true) {
                val message = sent.poll(15, TimeUnit.SECONDS) ?: throw AssertionError("no $what after $passed")
                if (fits(message)) return message
                passed += message.toString().take(200)
            }
        }

        fun next(type: String) = next(type) { it.getString("t") == type }

        fun state(permission: String, on: Boolean) = next("state with $permission $on") { it.getString("t") == "state" && it.getBoolean(permission) == on }

        /** Whether [input] was carried out: `done`, or why not. */
        fun outcome(ai: Boolean, vararg input: HostMessage): String {
            input.forEach(session::handle)
            session.handle(HostMessage.Done(ai, "i"))
            return next("answer") { it.optString("id") == "i" }.optString("why", "done")
        }
    }

    private fun session(screen: StateFlow<ScreenSource?>, test: (Host) -> Unit) {
        BridgeListener().use { listener ->
            LocalSocket().use { host ->
                host.connect(LocalSocketAddress(listener.name))
                listener.accept().use { connection ->
                    val sent = LinkedBlockingQueue<JSONObject>()
                    thread(isDaemon = true) {
                        try {
                            host.inputStream.bufferedReader().forEachLine { sent.put(JSONObject(it)) }
                        } catch (_: IOException) {
                            // The test is over.
                        }
                    }
                    val session = HostSession(context, connection, screen) {}
                    try {
                        test(Host(session, sent))
                    } finally {
                        session.close()
                    }
                }
            }
        }
    }

    @Test
    fun accessibilityTurnedOffIsReportedAndInputIsNoLongerSaidDone() = session(MutableStateFlow(null)) { host ->
        host.state("accessibility", true)
        val home = HostMessage.Key(true, KeyEvent.KEYCODE_HOME, 0)
        fun none(ai: Boolean) = HostMessage.Key(ai, KeyEvent.KEYCODE_UNKNOWN, 0)
        assertEquals("done", host.outcome(true, home))
        assertEquals("nothing takes the key", "failed", host.outcome(true, none(ai = true), home))
        assertEquals("the person's failure is not the AI client's", "done", host.outcome(true, none(ai = false), home))
        host.session.handle(HostMessage.Touch(false, listOf(Finger(0, 0.5, 0.5))))
        assertEquals("a finger stays down", "done", host.outcome(true, home))

        access.turnOff()
        host.state("accessibility", false)
        for (input in listOf(home, HostMessage.Text(true, "x"), HostMessage.Touch(true, emptyList()), HostMessage.Scroll(true, 0.5, 0.5, 0.0, 100.0))) {
            assertEquals("$input", "unavailable", host.outcome(true, input))
        }
        host.session.handle(HostMessage.Snapshot("s1", 320, wake = true))
        assertEquals("unavailable", host.next("failed").getString("why"))

        access.turnOn()
        host.state("accessibility", true)
        assertEquals("done", host.outcome(true, home))
    }

    /** Android refuses screenshots that follow each other closely: `wait_for` takes four a second. */
    @Test
    fun stillsAskedForFasterThanAndroidTakesThemAreAllAnswered() = session(MutableStateFlow(null)) { host ->
        for (i in 1..5) host.session.handle(HostMessage.Snapshot("s$i", 320, wake = true))
        for (i in 1..5) assertEquals("s$i", host.next("snapshot").getString("id"))
    }

    /** Only allowed, not taken back: Android ends an app that loses it, and with it the test. */
    @Test
    fun theFilesAllowedInTheSettingsAreReported() = session(MutableStateFlow(null)) { host ->
        host.state("files", Permissions.reachesFiles())
        access.shell("appops set --uid ${context.packageName} MANAGE_EXTERNAL_STORAGE allow")
        host.state("files", true)
    }

    @Test
    fun theLockScreenIsReported() = session(MutableStateFlow(null)) { host ->
        host.state("locked", false)
        // Emulators come without a lock screen; this one is a swipe.
        access.shell("locksettings set-disabled false")
        try {
            assertEquals("done", host.outcome(true, HostMessage.Key(true, KeyEvent.KEYCODE_SLEEP, 0)))
            host.state("locked", true)
        } finally {
            access.unlock()
            access.shell("locksettings set-disabled true")
        }
        host.state("locked", false)
    }

    /** A dark screen gives no picture and takes no touch, and a phone asleep carries no session. */
    @Test
    fun thePhoneIsAwakeAndItsScreenLitForWhoeverUsesIt() = session(MutableStateFlow(TestScreen(context))) { host ->
        val power = context.getSystemService(PowerManager::class.java)
        fun darken() {
            access.shell("input keyevent KEYCODE_SLEEP")
            waitFor("dark screen") { if (power.isInteractive) null else true }
        }
        fun press(code: Int) = assertEquals("done", host.outcome(true, HostMessage.Key(true, code, 0)))
        try {
            for ((who, use) in listOf<Pair<String, () -> Unit>>(
                "a viewer" to {
                    host.session.handle(video)
                    host.next("frame")
                },
                "an AI client's still" to {
                    host.session.handle(HostMessage.Snapshot("s1", 320, wake = true))
                    host.next("snapshot")
                },
                "input" to { press(KeyEvent.KEYCODE_HOME) },
                "the power button" to { press(KeyEvent.KEYCODE_POWER) },
            )) {
                darken()
                use()
                assertTrue("lit for $who", power.isInteractive)
            }
            darken()
            host.session.handle(HostMessage.Snapshot("preview", 320, wake = false))
            host.next("preview") { it.optString("id") == "preview" }
            assertFalse("a preview leaves the screen dark", power.isInteractive)

            for (used in listOf(true, false)) {
                host.session.handle(HostMessage.Status(online = true, inUse = used, problem = null))
                // The locks held now; further down Android also lists those given back.
                val held = access.shell("dumpsys power").substringAfter("Wake Locks: size=").substringBefore("Suspend Blockers: size=")
                assertEquals("kept awake", used, "deskway:connected" in held)
            }
        } finally {
            access.unlock()
        }
    }

    @Test
    fun videoThatFailsStartsAgainWhileItIsWatched() {
        val screen = TestScreen(context)
        var refusals = 2
        val failing = object : ScreenSource by screen {
            override fun attach(surface: Surface, size: Size) {
                check(refusals-- <= 0) { "not now" }
                screen.attach(surface, size)
            }
        }
        session(MutableStateFlow(failing)) { host ->
            host.session.handle(video)
            repeat(2) { host.next("capture_ended") }
            host.next("capture")
            assertTrue(host.next("frame").getBoolean("key"))
        }
    }

    /** What a Xiaomi phone did when a second encoder followed the first at once. */
    @Test
    fun anEncoderThatGivesNoPictureIsReplacedWithoutEndingVideo() {
        val screen = TestScreen(context)
        val shown = AtomicInteger()
        val dark = object : ScreenSource by screen {
            override fun attach(surface: Surface, size: Size) {
                if (shown.incrementAndGet() > 2) screen.attach(surface, size)
            }
        }
        session(MutableStateFlow(dark)) { host ->
            host.session.handle(video)
            host.next("capture")
            val first = host.next("frame or end") { it.getString("t") in listOf("frame", "capture_ended") }
            assertTrue("$first".take(80), first.getString("t") == "frame" && first.getBoolean("key"))
            Thread.sleep(1_500)
            assertEquals("an encoder that gives pictures is left alone", 3, shown.get())
        }
    }

    /** The real screen, with the consent the shell can give for a test (emulator only). */
    @Test
    fun projectionStoppedWhileWatchedEndsVideoAndResumesWhenAllowedAgain() {
        access.shell("appops set ${context.packageName} PROJECT_MEDIA allow")
        try {
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                session(Projection.source) { host ->
                    host.session.handle(video)
                    host.next("capture_ended")
                    repeat(2) { round ->
                        allowProjection(scenario)
                        host.state("projection", true)
                        assertTrue("round $round", host.next("frame").getBoolean("key"))
                        Projection.stop()
                        // Both are reported at once, in either order.
                        var ended = false
                        var off = false
                        host.next("end of video and projection") {
                            ended = ended || it.getString("t") == "capture_ended"
                            off = off || (it.getString("t") == "state" && !it.getBoolean("projection"))
                            ended && off
                        }
                    }
                }
            }
        } finally {
            HostService.stop(context)
            access.shell("appops set ${context.packageName} PROJECT_MEDIA default")
        }
    }

    private fun allowProjection(scenario: ActivityScenario<MainActivity>) {
        val consent = LinkedBlockingQueue<Pair<Int, Intent>>()
        scenario.onActivity { activity ->
            activity.activityResultRegistry.register("test-projection", ActivityResultContracts.StartActivityForResult()) { result ->
                result.data?.let { consent.put(result.resultCode to it) }
            }.launch(Projection.consent(activity))
        }
        val (code, data) = consent.poll(15, TimeUnit.SECONDS) ?: throw AssertionError("no consent")
        HostService.allowProjection(context, code, data)
    }
}
