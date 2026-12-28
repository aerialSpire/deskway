package com.deskway.host

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.bridge.AppMessage
import com.deskway.host.bridge.BridgeListener
import com.deskway.host.bridge.HostMessage
import com.deskway.host.capture.ScreenSource
import com.deskway.host.control.NotificationService
import java.io.File
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The host program as the app runs it, with no server: `bridge-selftest` goes through a desk
 * session (video, key frame, input with one and two fingers) and AI tools through the host's
 * gate (screenshot, apps, windows, element tree, click, type, clipboard, notifications) against
 * [HostSession], with the accessibility service and notification access on.
 */
@RunWith(AndroidJUnit4::class)
class HostProgramTest {
    @get:Rule
    val access = AccessibilityOn(notifications = true)
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun theProgramRunsFromTheNativeLibraryFolderAndCompletesASessionOverTheBridge() {
        assertTrue(File(context.applicationInfo.nativeLibraryDir, "libdeskway_host.so").canExecute())
        // The self-test opens Settings: from its start, whatever an earlier run left open.
        access.shell("am force-stop com.android.settings")
        access.shell("am force-stop com.google.android.settings.intelligence")
        access.shell("input keyevent KEYCODE_HOME")
        val output = StringBuilder()
        BridgeListener().use { listener ->
            val process = HostProgram.start(context, listOf("bridge-selftest"), listener.name)
            val readers = listOf(process.inputStream, process.errorStream).map { stream ->
                Thread { stream.bufferedReader().forEachLine { synchronized(output) { output.appendLine(it) } } }.apply { start() }
            }
            Thread { process.waitFor(); listener.unblock() }.apply { isDaemon = true; start() }
            listener.accept().use { connection ->
                connection.handshake()
                val session = HostSession(context, connection, MutableStateFlow<ScreenSource?>(TestScreen(context))) {}
                try {
                    while (true) session.handle(connection.receive() ?: break)
                } finally {
                    session.close()
                }
            }
            assertTrue("the program ends", process.waitFor(30, TimeUnit.SECONDS))
            readers.forEach { it.join() }
            Log.i("selftest", output.toString())
            assertEquals(output.toString(), 0, process.exitValue())
        }
        val lines = output.lines()
        assertTrue("a screenshot in\n$output", lines.any { Regex("""tool screenshot: \d+x\d+, \d+ bytes""").matches(it) })
        assertTrue("notifications listed in\n$output", lines.any { Regex("""tool notifications: \d+ shown""").matches(it) })
        assertTrue("the element tree in\n$output", lines.any { Regex("""tool ui_tree: [1-9]\d* named elements""").matches(it) })
        val steps = listOf(
            "bridge:", "screen:", "video: ", "video: key frame", "input: done", "tool device_info: Android ", "tool windows: com.android.settings",
            "tool key: nothing takes F5", "tool click, type: done", "tool app_list:", "tool clipboard_set: done",
            "tool ui_act: done", "tool notifications: ", "tool clipboard_get: not offered", "ok",
        )
        for (step in steps) {
            assertTrue("$step in\n$output", lines.any { it.startsWith(step) })
        }
    }

    @Test
    fun aNotificationIsClearedOnce() {
        access.shell("cmd notification post -t Deskway deskway-test cleared-by-the-test")
        val listener = NotificationService.instance.value!!
        val key = waitFor("the notification") { listener.list().firstOrNull { it.text == "cleared-by-the-test" }?.key }
        assertTrue(listener.dismiss(key))
        waitFor("the notification to go") { if (listener.list().none { it.key == key }) true else null }
        assertFalse("one that is gone", listener.dismiss(key))
    }

    /**
     * The program as the service runs it, signed in to a server that is not there (a closed port
     * on the phone itself): it reports that it is offline, and the app's Stop ends it.
     */
    @Test
    fun theHostReportsItsStatusAndStopsWhenTheAppSaysSo() {
        HostProgram.forget(context)
        HostProgram.dataDir(context).mkdirs()
        assertFalse("cannot confirm access without an enrollment", HostProgram.setRemoteAccess(context, true))
        File(HostProgram.dataDir(context), "host.json").writeText(
            """{"server":"http://127.0.0.1:9","id":"${"0".repeat(32)}","token":"test","name":"test","remote_access":false}""",
        )
        try {
            assertTrue("the retry saves access before startup", HostProgram.setRemoteAccess(context, true))
            assertEquals(true, HostProgram.remoteAccess(context))
            BridgeListener().use { listener ->
                val process = HostProgram.start(context, emptyList(), listener.name)
                HostProgram.log(process)
                Thread { process.waitFor(); listener.unblock() }.apply { isDaemon = true; start() }
                val statuses = LinkedBlockingQueue<HostMessage.Status>()
                listener.accept().use { connection ->
                    connection.handshake()
                    val session = HostSession(context, connection, MutableStateFlow<ScreenSource?>(null), statuses::put)
                    val reader = Thread {
                        try {
                            while (true) session.handle(connection.receive() ?: break)
                        } catch (_: IOException) {
                            // A program that ends with something unread resets the bridge instead of closing it.
                        }
                    }.apply { start() }
                    val status = statuses.poll(20, TimeUnit.SECONDS)
                    assertFalse("offline: $status", status!!.online)
                    connection.send(AppMessage.Stop)
                    assertTrue("the program ends", process.waitFor(10, TimeUnit.SECONDS))
                    reader.join(5_000)
                    session.close()
                }
                assertEquals(0, process.exitValue())
            }
        } finally {
            HostProgram.forget(context)
        }
    }
}
