package com.deskway.host.control

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.Display
import android.view.KeyEvent
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import com.deskway.host.bridge.Failure
import com.deskway.host.bridge.NavAction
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

    fun navigate(action: NavAction): Boolean = performGlobalAction(
        when (action) {
            NavAction.BACK -> GLOBAL_ACTION_BACK
            NavAction.HOME -> GLOBAL_ACTION_HOME
            NavAction.RECENTS -> GLOBAL_ACTION_RECENTS
            NavAction.NOTIFICATIONS -> GLOBAL_ACTION_NOTIFICATIONS
        },
    )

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

    /** Presses an editing key by its `KeyboardEvent.code`. */
    fun key(code: String): Boolean {
        val keyCode = KEY_CODES[code] ?: return false
        connection()?.let {
            it.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
            it.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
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

    /** One JPEG of the screen at most [max] pixels on its longer side, or why there is none. */
    fun screenshot(executor: Executor, max: Int, answer: (Shot?, Failure?) -> Unit) {
        takeScreenshot(Display.DEFAULT_DISPLAY, executor, object : TakeScreenshotCallback {
            override fun onSuccess(result: ScreenshotResult) {
                val buffer = result.hardwareBuffer
                val hardware = Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)
                buffer.close()
                if (hardware == null) return answer(null, Failure.FAILED)
                val scale = minOf(1.0, max.toDouble() / maxOf(hardware.width, hardware.height))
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

    /** The elements of the windows on screen, depth first; password text is left out. */
    fun tree(): List<UiNode> {
        val nodes = mutableListOf<UiNode>()
        fun visit(node: AccessibilityNodeInfo, depth: Int) {
            if (nodes.size >= MAX_NODES) return
            val bounds = Rect().also(node::getBoundsInScreen)
            nodes += UiNode(
                depth = depth,
                cls = node.className?.toString().orEmpty(),
                text = if (node.isPassword) null else node.text?.toString(),
                description = node.contentDescription?.toString(),
                bounds = intArrayOf(bounds.left, bounds.top, bounds.right, bounds.bottom),
                clickable = node.isClickable,
                editable = node.isEditable,
                focused = node.isFocused,
            )
            for (i in 0 until node.childCount) node.getChild(i)?.let { visit(it, depth + 1) }
        }
        windows.mapNotNull { it.root }.forEach { visit(it, 0) }
        return nodes
    }

    companion object {
        private val current = MutableStateFlow<ControlService?>(null)

        /** The running service, while the person has it turned on. */
        val instance: StateFlow<ControlService?> = current.asStateFlow()

        private const val GESTURE_GRACE_MS = 2_000L
        private const val JPEG_QUALITY = 70
        private const val MAX_NODES = 2_000

        private val KEY_CODES = mapOf(
            "Enter" to KeyEvent.KEYCODE_ENTER,
            "NumpadEnter" to KeyEvent.KEYCODE_ENTER,
            "Backspace" to KeyEvent.KEYCODE_DEL,
            "Delete" to KeyEvent.KEYCODE_FORWARD_DEL,
            "Tab" to KeyEvent.KEYCODE_TAB,
            "Escape" to KeyEvent.KEYCODE_ESCAPE,
            "ArrowLeft" to KeyEvent.KEYCODE_DPAD_LEFT,
            "ArrowRight" to KeyEvent.KEYCODE_DPAD_RIGHT,
            "ArrowUp" to KeyEvent.KEYCODE_DPAD_UP,
            "ArrowDown" to KeyEvent.KEYCODE_DPAD_DOWN,
            "Home" to KeyEvent.KEYCODE_MOVE_HOME,
            "End" to KeyEvent.KEYCODE_MOVE_END,
            "PageUp" to KeyEvent.KEYCODE_PAGE_UP,
            "PageDown" to KeyEvent.KEYCODE_PAGE_DOWN,
        )
    }
}
