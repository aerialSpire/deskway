package com.deskway.host.bridge

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The app's side of android/bridge-contract.json, which the host's side is tested against too. */
class CodecTest {
    private val contract = JSONObject(File(System.getProperty("bridgeContract")!!).readText())

    private fun lines(side: String): List<JSONObject> = contract.getJSONArray(side).let { a -> (0 until a.length()).map(a::getJSONObject) }

    @Test
    fun everyHostLineDecodes() {
        val decoded = lines("host").map { Codec.decode(it.toString()) }
        for (want in listOf(
            HostMessage.Status(false, inUse = true, "Cannot reach the server"),
            HostMessage.VideoStart(720, 1600, 30, 32, 2_000_000, behind = false),
            HostMessage.NetworkBehind(true),
            HostMessage.Snapshot("s1", 480, wake = true),
            HostMessage.Touch(false, listOf(Finger(0, 0.25, 0.75), Finger(256, 0.5, 0.5))),
            HostMessage.Text(true, "你好, hello"),
            HostMessage.Key(true, 31, 4096),
            HostMessage.Done(true, "d1"),
            HostMessage.Act("u1", 7, 1, "set_value", "Wi-Fi"),
            HostMessage.Clipboard("c1", "复制 copy"),
            HostMessage.Launch("l1", "com.android.settings"),
            HostMessage.Dismiss("x1", "0|com.example|1|null|10123"),
        )) assertTrue("$want in $decoded", want in decoded)
        assertEquals(23, decoded.map { it::class }.toSet().size)
    }

    @Test
    fun everyAppMessageEncodesAsItsLine() {
        val messages = listOf(
            AppMessage.Hello(VERSION, "Pixel 9", 35, Form.PHONE, 42),
            AppMessage.State(accessibility = true, projection = false, notifications = true, files = true, locked = false, width = 1080, height = 2400),
            AppMessage.Capture(720, 1600),
            AppMessage.CaptureEnded,
            AppMessage.Frame(true, byteArrayOf(0, 0, 0, 1, 0x67, 0x42, 0, 0)),
            AppMessage.Snapshot("s1", 216, 480, byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 0xe0.toByte(), 0, 0x10)),
            AppMessage.Failed("s2", Failure.PROTECTED),
            AppMessage.Failed("u2", Failure.GONE),
            AppMessage.Done("d1"),
            AppMessage.Tree("t1", 7, listOf(
                UiNode(0, "android.widget.FrameLayout", null, null, intArrayOf(0, 0, 1080, 2400), clickable = false, editable = false, enabled = true, focused = false),
                UiNode(1, "android.widget.EditText", "Search", "Search box", intArrayOf(40, 200, 1040, 320), clickable = true, editable = true, enabled = true, focused = true),
            )),
            AppMessage.Front("f1", "com.android.settings"),
            AppMessage.Apps("a1", listOf(AppEntry("com.android.settings", "Settings"))),
            AppMessage.Notifications("n1", listOf(
                NotificationEntry("0|com.example|1|null|10123", "com.example", "Ana", "Lunch?", 1766448000000, replyable = true),
                NotificationEntry("0|com.android.systemui|2|null|1000", "com.android.systemui", null, null, 1766448000001, replyable = false),
            )),
            AppMessage.Device("i1", DeviceStatus("16", 83, pluggedIn = true, storageFree = 52428800000, storageTotal = 118111600640)),
            AppMessage.Device("i2", DeviceStatus("16", null, pluggedIn = true, storageFree = 1, storageTotal = 2)),
            AppMessage.Stop,
        )
        val expected = lines("app")
        assertEquals(expected.size, messages.size)
        messages.zip(expected).forEach { (message, line) -> assertJsonEquals(line, JSONObject(Codec.encode(message))) }
    }

    @Test
    fun refusesWhatIsNotAMessage() {
        for (bad in listOf("not json", """{"t":"nope"}""", """{"t":"touch","ai":false}""", """{"t":"snapshot","id":"s"}""")) {
            assertThrows(bad, BridgeFormatException::class.java) { Codec.decode(bad) }
        }
    }

    private fun assertJsonEquals(expected: Any?, actual: Any?) {
        when (expected) {
            is JSONObject -> {
                actual as JSONObject
                val keys = expected.keys().asSequence().toSet()
                assertEquals(keys, actual.keys().asSequence().toSet())
                keys.forEach { assertJsonEquals(expected.get(it), actual.get(it)) }
            }
            is JSONArray -> {
                actual as JSONArray
                assertEquals(expected.length(), actual.length())
                (0 until expected.length()).forEach { assertJsonEquals(expected.get(it), actual.get(it)) }
            }
            is Number -> assertEquals(expected.toDouble(), (actual as Number).toDouble(), 0.0)
            else -> assertEquals(expected, actual)
        }
    }
}
