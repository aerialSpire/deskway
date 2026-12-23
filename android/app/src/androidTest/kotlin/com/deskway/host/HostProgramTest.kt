package com.deskway.host

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.bridge.AppMessage
import com.deskway.host.bridge.BridgeListener
import com.deskway.host.bridge.HostMessage
import com.deskway.host.capture.ScreenSource
import java.io.File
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
 * The host program as the app runs it, with no server: `bridge-selftest` goes through one
 * session (video, key frame, input, still, apps, element tree) against [HostSession], with the
 * accessibility service on.
 */
@RunWith(AndroidJUnit4::class)
class HostProgramTest {
    @get:Rule
    val accessibility = AccessibilityOn()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun theProgramRunsFromTheNativeLibraryFolderAndCompletesASessionOverTheBridge() {
        assertTrue(File(context.applicationInfo.nativeLibraryDir, "libdeskway_host.so").canExecute())
        val output = StringBuilder()
        BridgeListener().use { listener ->
            val process = HostProgram.start(context, listOf("bridge-selftest"), listener.name)
            val reader = Thread { process.inputStream.bufferedReader().forEachLine { synchronized(output) { output.appendLine(it) } } }.apply { start() }
            Thread { process.errorStream.bufferedReader().forEachLine { Log.w("selftest", it) } }.apply { start() }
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
            reader.join()
            Log.i("selftest", output.toString())
            assertEquals(output.toString(), 0, process.exitValue())
        }
        val lines = output.lines()
        assertTrue("a still of the screen in\n$output", lines.any { Regex("""still: \d+x\d+, \d+ bytes""").matches(it) })
        assertTrue("the element tree in\n$output", lines.any { Regex("""tree: [1-9]\d* elements""").matches(it) })
        for (step in listOf("bridge:", "video: first frame", "video: key frame", "input: done", "still: ", "apps: ", "tree: ", "ok")) {
            assertTrue("$step in\n$output", lines.any { it.startsWith(step) })
        }
    }

    /**
     * The program as the service runs it, signed in to a server that is not there (a closed port
     * on the phone itself): it reports that it is offline, and the app's Stop ends it.
     */
    @Test
    fun theHostReportsItsStatusAndStopsWhenTheAppSaysSo() {
        HostProgram.forget(context)
        HostProgram.dataDir(context).mkdirs()
        File(HostProgram.dataDir(context), "host.json").writeText(
            """{"server":"http://127.0.0.1:9","id":"${"0".repeat(32)}","token":"test","name":"test","remote_access":true}""",
        )
        try {
            BridgeListener().use { listener ->
                val process = HostProgram.start(context, emptyList(), listener.name)
                HostProgram.log(process)
                Thread { process.waitFor(); listener.unblock() }.apply { isDaemon = true; start() }
                val statuses = LinkedBlockingQueue<HostMessage.Status>()
                listener.accept().use { connection ->
                    connection.handshake()
                    val session = HostSession(context, connection, MutableStateFlow<ScreenSource?>(null), statuses::put)
                    val reader = Thread { while (true) session.handle(connection.receive() ?: break) }.apply { start() }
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
