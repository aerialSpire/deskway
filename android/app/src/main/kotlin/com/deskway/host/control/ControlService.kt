package com.deskway.host.control

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.Display
import android.view.KeyEvent
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import com.deskway.host.bridge.Failure
import com.deskway.host.bridge.UiNode
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * What the person allowed in Accessibility settings: gestures, global navigation, typing into
 * the focused field, screenshots and reading the elements on screen. It acts only when the host
 * asks; it never clicks through a system consent dialog by itself.
 */
class ControlService : AccessibilityService() {
    override fun onServiceConnected() {
        current.value = this
    }

    override fun onUnbind(intent: Intent?): Boolean {
        current.value = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        current.compareAndSet(this, null)
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}

    override fun onInterrupt() {}

    /** The screen's size in pixels. */
    private fun screen(): Rect = getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds

    /** Performs one stroke through [points] (0..1 each way) over [durationMs]; returns when it ended. */
    fun gesture(points: List<Pair<Double, Double>>, durationMs: Long): Boolean {
        val size = screen()
        val path = Path()
        points.forEachIndexed { i, (x, y) ->
            val px = (x * (size.width() - 1)).toFloat()
            val py = (y * (size.height() - 1)).toFloat()
            if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs.coerceIn(1, GestureDescription.getMaxGestureDuration()))
        val done = CountDownLatch(1)
        var completed = false
        val dispatched = dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) {
                completed = true
                done.countDown()
            }

            override fun onCancelled(gestureDescription: GestureDescription?) = done.countDown()
        }, null)
        return dispatched && done.await(durationMs + GESTURE_GRACE_MS, TimeUnit.MILLISECONDS) && completed
    }

    /** The input connection of the field being edited, where the system grants one (Android 13+). */
    private fun connection() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        inputMethod?.currentInputConnection
    } else {
        null
    }

    /** Types [text] (any script) into the focused field. */
    fun type(text: String): Boolean {
        connection()?.let {
            it.commitText(text, 1, null)
            return true
        }
        val field = focusedField() ?: return false
        val edit = TextEdit.of(field)
        return setText(field, edit.insert(text))
    }

    /**
     * Presses an Android key with [meta] held. The phone's own keys are the system's global
     * actions (no app may inject them); others go to the field being edited.
     */
    fun key(keyCode: Int, meta: Int): Boolean {
        GLOBAL_KEYS[keyCode]?.let { return performGlobalAction(it) }
        connection()?.let {
            val now = SystemClock.uptimeMillis()
            it.sendKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0, meta))
            it.sendKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, keyCode, 0, meta))
            return true
        }
        val field = focusedField() ?: return false
        return when (keyCode) {
            KeyEvent.KEYCODE_ENTER -> field.performAction(AccessibilityAction.ACTION_IME_ENTER.id)
            KeyEvent.KEYCODE_DEL -> setText(field, TextEdit.of(field).backspace())
            KeyEvent.KEYCODE_FORWARD_DEL -> setText(field, TextEdit.of(field).delete())
            else -> false
        }
    }

    private fun focusedField(): AccessibilityNodeInfo? =
        findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }

    private fun setText(field: AccessibilityNodeInfo, edit: TextEdit): Boolean {
        val set = field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, edit.text)
        })
        field.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, edit.cursor)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, edit.cursor)
        })
        return set
    }

    /** Opens an app; an enabled accessibility service may start activities from the background. */
    fun launch(intent: Intent): Boolean = try {
        startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: android.content.ActivityNotFoundException) {
        false
    }

    /** One JPEG of the screen at most [max] pixels wide, or why there is none. */
    fun screenshot(executor: Executor, max: Int, answer: (Shot?, Failure?) -> Unit) {
        takeScreenshot(Display.DEFAULT_DISPLAY, executor, object : TakeScreenshotCallback {
            override fun onSuccess(result: ScreenshotResult) {
                val buffer = result.hardwareBuffer
                val hardware = Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)
                buffer.close()
                if (hardware == null) return answer(null, Failure.FAILED)
                val scale = minOf(1.0, max.toDouble() / hardware.width)
                val w = maxOf(1, (hardware.width * scale).toInt())
                val h = maxOf(1, (hardware.height * scale).toInt())
                val scaled = Bitmap.createScaledBitmap(hardware.copy(Bitmap.Config.ARGB_8888, false), w, h, true)
                hardware.recycle()
                val jpeg = ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it) }.toByteArray()
                scaled.recycle()
                answer(Shot(w, h, jpeg), null)
            }

            override fun onFailure(errorCode: Int) {
                val secure = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                    errorCode == ERROR_TAKE_SCREENSHOT_SECURE_WINDOW
                answer(null, if (secure) Failure.PROTECTED else Failure.FAILED)
            }
        })
    }

    class Shot(val width: Int, val height: Int, val jpeg: ByteArray)

    /** The package of the app in front, if a window is active. */
    fun front(): String? = rootInActiveWindow?.packageName?.toString()

    /** The elements of the latest [tree], by their place in it: what [act] acts on. */
    @Volatile private var latest: List<AccessibilityNodeInfo> = emptyList()

    /**
     * Does a `ui_act` action to element [index] of the latest tree; null when done, or why not.
     * `invoke` and `toggle` click it, or the nearest element around it that takes clicks (a
     * label inside a list row); `set_value` sets the text of an editable element.
     */
    fun act(index: Int, action: String, value: String?): Failure? {
        val node = latest.getOrNull(index)?.takeIf { it.refresh() } ?: return Failure.GONE
        val clickable = generateSequence(node) { it.parent }.firstOrNull { it.isClickable }
        val done = when (action) {
            "invoke", "toggle" -> clickable?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
            "select" -> node.performAction(AccessibilityNodeInfo.ACTION_SELECT) || clickable?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
            "focus" -> node.performAction(AccessibilityNodeInfo.ACTION_FOCUS) || node.performAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS)
            "expand" -> node.performAction(AccessibilityNodeInfo.ACTION_EXPAND)
            "collapse" -> node.performAction(AccessibilityNodeInfo.ACTION_COLLAPSE)
            "set_value" -> value != null && node.isEditable && node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value)
            })
            else -> false
        }
        return if (done) null else Failure.FAILED
    }

    /** The elements of the windows on screen, depth first; password text is left out. */
    fun tree(): List<UiNode> {
        val nodes = mutableListOf<UiNode>()
        val infos = mutableListOf<AccessibilityNodeInfo>()
        fun visit(node: AccessibilityNodeInfo, depth: Int) {
            if (nodes.size >= MAX_NODES) return
            infos += node
            val bounds = Rect().also(node::getBoundsInScreen)
            nodes += UiNode(
                depth = depth,
                cls = node.className?.toString().orEmpty(),
                text = if (node.isPassword) null else node.text?.toString(),
                description = node.contentDescription?.toString(),
                bounds = intArrayOf(bounds.left, bounds.top, bounds.right, bounds.bottom),
                clickable = node.isClickable,
                editable = node.isEditable,
                enabled = node.isEnabled,
                focused = node.isFocused,
            )
            for (i in 0 until node.childCount) node.getChild(i)?.let { visit(it, depth + 1) }
        }
        windows.mapNotNull { it.root }.forEach { visit(it, 0) }
        latest = infos
        return nodes
    }

    companion object {
        private val current = MutableStateFlow<ControlService?>(null)

        /** The running service, while the person has it turned on. */
        val instance: StateFlow<ControlService?> = current.asStateFlow()

        private const val GESTURE_GRACE_MS = 2_000L
        private const val JPEG_QUALITY = 70
        private const val MAX_NODES = 2_000

        /** Android keycodes of the phone's own keys, and the global action each is. */
        private val GLOBAL_KEYS = mapOf(
            KeyEvent.KEYCODE_BACK to GLOBAL_ACTION_BACK,
            KeyEvent.KEYCODE_HOME to GLOBAL_ACTION_HOME,
            KeyEvent.KEYCODE_APP_SWITCH to GLOBAL_ACTION_RECENTS,
            KeyEvent.KEYCODE_POWER to GLOBAL_ACTION_LOCK_SCREEN,
        )
    }
}
