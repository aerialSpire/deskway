package com.deskway.host.bridge

import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/**
 * The bridge between this app and the Deskway host program it runs: one JSON object per line
 * over a local socket, its type in "t". The host's side is host/src/platform/android/bridge.rs;
 * both sides change together and [VERSION] says which they speak.
 */
const val VERSION = 2

/** What the host program asks of the app. */
sealed interface HostMessage {
    data class Hello(val version: Int) : HostMessage
    /** Whether the host reaches its server, and why not when it does not. */
    data class Status(val online: Boolean, val problem: String?) : HostMessage
    /** Start encoding the screen at exactly this size (the host chose it for the viewer). */
    data class VideoStart(val width: Int, val height: Int, val fps: Int, val bitrate: Int) : HostMessage
    data object VideoStop : HostMessage
    data object Keyframe : HostMessage
    data class Bitrate(val bps: Int) : HostMessage
    data class Snapshot(val id: String, val max: Int) : HostMessage
    /** One step of a touch at a position on the screen, 0..1 each way. */
    data class Touch(val action: TouchAction, val x: Double, val y: Double) : HostMessage
    data class Scroll(val x: Double, val y: Double, val dx: Double, val dy: Double) : HostMessage
    data class Text(val text: String) : HostMessage
    /** One key press: an Android keycode with Android meta state (modifiers held). */
    data class Key(val code: Int, val meta: Int) : HostMessage
    /** Answer [AppMessage.Done] once everything sent before has been carried out. */
    data class Done(val id: String) : HostMessage
    data class Tree(val id: String) : HostMessage
    /** Does [action] (`invoke`, `set_value` …) to element [node] of the latest tree answered. */
    data class Act(val id: String, val node: Int, val action: String, val value: String?) : HostMessage
    /** The app in front. */
    data class Front(val id: String) : HostMessage
    data class Clipboard(val id: String, val text: String) : HostMessage
    data class Apps(val id: String) : HostMessage
    data class Launch(val id: String, val pkg: String) : HostMessage
    data class Notifications(val id: String) : HostMessage
    data class Reply(val id: String, val key: String, val text: String) : HostMessage
}

enum class TouchAction(val wire: String) { DOWN("down"), MOVE("move"), UP("up") }

/** Why a request under an id could not be answered. */
enum class Failure(val wire: String) {
    /** The permission it needs is not granted. */
    UNAVAILABLE("unavailable"),
    /** The screen shows protected content (FLAG_SECURE) or the lock screen. */
    PROTECTED("protected"),
    /** The element asked for is no longer on screen. */
    GONE("gone"),
    /** It was tried and did not work. */
    FAILED("failed"),
}

data class UiNode(
    val depth: Int,
    val cls: String,
    val text: String?,
    val description: String?,
    val bounds: IntArray,
    val clickable: Boolean,
    val editable: Boolean,
    val enabled: Boolean,
    val focused: Boolean,
)

data class AppEntry(val pkg: String, val label: String)

data class NotificationEntry(
    val key: String,
    val pkg: String,
    val title: String?,
    val text: String?,
    val time: Long,
    val replyable: Boolean,
)

/** What the app tells the host program. */
sealed interface AppMessage {
    /** [level]: the highest H.264 level_idc the phone's encoder has. */
    data class Hello(val version: Int, val model: String, val sdk: Int, val level: Int) : AppMessage
    /** The permissions in effect now, and the screen's size in pixels as it is turned now. */
    data class State(val accessibility: Boolean, val projection: Boolean, val notifications: Boolean, val width: Int, val height: Int) : AppMessage
    /** The encoder runs at this size. */
    data class Capture(val width: Int, val height: Int) : AppMessage
    /** Screen projection ended (the person stopped it, or it was revoked): no more frames. */
    data object CaptureEnded : AppMessage
    /** One H.264 access unit, Annex B; a key frame carries SPS and PPS first. */
    class Frame(val key: Boolean, val data: ByteArray) : AppMessage
    class Snapshot(val id: String, val width: Int, val height: Int, val jpeg: ByteArray) : AppMessage
    data class Failed(val id: String, val why: Failure) : AppMessage
    data class Done(val id: String) : AppMessage
    data class Tree(val id: String, val nodes: List<UiNode>) : AppMessage
    data class Front(val id: String, val pkg: String?) : AppMessage
    data class Apps(val id: String, val apps: List<AppEntry>) : AppMessage
    data class Notifications(val id: String, val list: List<NotificationEntry>) : AppMessage
    /** The person stopped the host. */
    data object Stop : AppMessage
}

class BridgeFormatException(message: String) : Exception(message)

object Codec {
    fun decode(line: String): HostMessage {
        val o = try {
            JSONObject(line)
        } catch (e: org.json.JSONException) {
            throw BridgeFormatException("not a JSON object")
        }
        return try {
            when (val t = o.getString("t")) {
                "hello" -> HostMessage.Hello(o.getInt("v"))
                "status" -> HostMessage.Status(o.getBoolean("online"), o.optStringOrNull("problem"))
                "video_start" -> HostMessage.VideoStart(o.getInt("w"), o.getInt("h"), o.getInt("fps"), o.getInt("bitrate"))
                "video_stop" -> HostMessage.VideoStop
                "keyframe" -> HostMessage.Keyframe
                "bitrate" -> HostMessage.Bitrate(o.getInt("bps"))
                "snapshot" -> HostMessage.Snapshot(o.getString("id"), o.getInt("max"))
                "touch" -> HostMessage.Touch(o.enumOf("action", TouchAction.entries) { it.wire }, o.getDouble("x"), o.getDouble("y"))
                "scroll" -> HostMessage.Scroll(o.getDouble("x"), o.getDouble("y"), o.getDouble("dx"), o.getDouble("dy"))
                "text" -> HostMessage.Text(o.getString("text"))
                "key" -> HostMessage.Key(o.getInt("code"), o.getInt("meta"))
                "done" -> HostMessage.Done(o.getString("id"))
                "tree" -> HostMessage.Tree(o.getString("id"))
                "act" -> HostMessage.Act(o.getString("id"), o.getInt("node"), o.getString("action"), o.optStringOrNull("value"))
                "front" -> HostMessage.Front(o.getString("id"))
                "clipboard" -> HostMessage.Clipboard(o.getString("id"), o.getString("text"))
                "apps" -> HostMessage.Apps(o.getString("id"))
                "launch" -> HostMessage.Launch(o.getString("id"), o.getString("package"))
                "notifications" -> HostMessage.Notifications(o.getString("id"))
                "reply" -> HostMessage.Reply(o.getString("id"), o.getString("key"), o.getString("text"))
                else -> throw BridgeFormatException("unknown message $t")
            }
        } catch (e: org.json.JSONException) {
            throw BridgeFormatException(e.message ?: "bad message")
        }
    }

    fun encode(message: AppMessage): String {
        val o = when (message) {
            is AppMessage.Hello -> typed("hello").put("v", message.version).put("model", message.model).put("sdk", message.sdk)
                .put("level", message.level)
            is AppMessage.State -> typed("state").put("accessibility", message.accessibility)
                .put("projection", message.projection).put("notifications", message.notifications)
                .put("w", message.width).put("h", message.height)
            is AppMessage.Capture -> typed("capture").put("w", message.width).put("h", message.height)
            AppMessage.CaptureEnded -> typed("capture_ended")
            is AppMessage.Frame -> typed("frame").put("key", message.key).put("data", base64(message.data))
            is AppMessage.Snapshot -> typed("snapshot").put("id", message.id).put("w", message.width)
                .put("h", message.height).put("jpeg", base64(message.jpeg))
            is AppMessage.Failed -> typed("failed").put("id", message.id).put("why", message.why.wire)
            is AppMessage.Done -> typed("done").put("id", message.id)
            is AppMessage.Tree -> typed("tree").put("id", message.id).put("nodes", JSONArray(message.nodes.map { n ->
                JSONObject().put("depth", n.depth).put("class", n.cls).putOpt("text", n.text)
                    .putOpt("desc", n.description).put("bounds", JSONArray(n.bounds.toList()))
                    .put("clickable", n.clickable).put("editable", n.editable).put("enabled", n.enabled)
                    .put("focused", n.focused)
            }))
            is AppMessage.Front -> typed("front").put("id", message.id).putOpt("package", message.pkg)
            is AppMessage.Apps -> typed("apps").put("id", message.id).put("apps", JSONArray(message.apps.map {
                JSONObject().put("package", it.pkg).put("label", it.label)
            }))
            is AppMessage.Notifications -> typed("notifications").put("id", message.id).put("list", JSONArray(message.list.map {
                JSONObject().put("key", it.key).put("package", it.pkg).putOpt("title", it.title).putOpt("text", it.text)
                    .put("time", it.time).put("replyable", it.replyable)
            }))
            AppMessage.Stop -> typed("stop")
        }
        return o.toString()
    }

    private fun typed(t: String) = JSONObject().put("t", t)

    private fun base64(data: ByteArray) = Base64.getEncoder().encodeToString(data)

    private fun JSONObject.optStringOrNull(name: String): String? = if (isNull(name)) null else getString(name)

    private fun <E> JSONObject.enumOf(name: String, entries: List<E>, wire: (E) -> String): E {
        val value = getString(name)
        return entries.firstOrNull { wire(it) == value } ?: throw BridgeFormatException("unknown $name $value")
    }
}
