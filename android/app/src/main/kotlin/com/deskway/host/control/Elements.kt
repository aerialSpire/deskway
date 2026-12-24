package com.deskway.host.control

import android.accessibilityservice.AccessibilityService
import android.graphics.Rect
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import com.deskway.host.bridge.Failure
import com.deskway.host.bridge.UiNode
import java.util.concurrent.atomic.AtomicInteger

/** The elements of the windows on screen, and acting on one of those last read. */
class Elements(private val service: AccessibilityService) {
    /** One reading of the screen: [nodes] as the host has them, and what each is of. */
    class Tree(val number: Int, val nodes: List<UiNode>, internal val infos: List<AccessibilityNodeInfo>)

    @Volatile private var latest: Tree? = null

    /** Reads the elements, depth first; password text is left out. An earlier reading is stale from then on. */
    fun read(): Tree {
        val nodes = mutableListOf<UiNode>()
        val infos = mutableListOf<AccessibilityNodeInfo>()
        fun visit(node: AccessibilityNodeInfo, depth: Int) {
            if (nodes.size >= MAX_NODES) return
            // Android answers from a copy it keeps, which can miss a field's last edit for good.
            if (node.isEditable) node.refresh()
            infos += node
            nodes += describe(node, depth)
            for (i in 0 until node.childCount) node.getChild(i)?.let { visit(it, depth + 1) }
        }
        service.windows.mapNotNull { it.root }.forEach { visit(it, 0) }
        return Tree(numbers.incrementAndGet(), nodes, infos).also { latest = it }
    }

    private fun describe(node: AccessibilityNodeInfo, depth: Int): UiNode {
        val bounds = Rect().also(node::getBoundsInScreen)
        return UiNode(
            depth = depth,
            cls = node.className?.toString().orEmpty(),
            text = if (node.isPassword) null else node.text?.take(MAX_TEXT)?.toString(),
            description = node.contentDescription?.take(MAX_TEXT)?.toString(),
            bounds = intArrayOf(bounds.left, bounds.top, bounds.right, bounds.bottom),
            clickable = node.isClickable,
            editable = node.isEditable,
            enabled = node.isEnabled,
            focused = node.isFocused,
        )
    }

    /**
     * Does a `ui_act` action to element [index] of the reading [number]; null when done, or why
     * not. `invoke` and `toggle` click it, or the nearest element around it that takes clicks (a
     * label inside a list row); `set_value` sets the text of an editable element.
     */
    fun act(number: Int, index: Int, action: String, value: String?): Failure? {
        val tree = latest?.takeIf { it.number == number } ?: return Failure.GONE
        val node = tree.infos.getOrNull(index)?.takeIf { it.refresh() && same(tree.nodes[index], describe(it, 0)) } ?: return Failure.GONE
        val clickable = generateSequence(node) { it.parent }.firstOrNull { it.isClickable }
        val done = when (action) {
            "invoke", "toggle" -> clickable?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
            "select" -> node.performAction(AccessibilityNodeInfo.ACTION_SELECT) || clickable?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
            "focus" -> node.performAction(AccessibilityNodeInfo.ACTION_FOCUS) || node.performAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS)
            "expand" -> node.performAction(AccessibilityNodeInfo.ACTION_EXPAND)
            "collapse" -> node.performAction(AccessibilityNodeInfo.ACTION_COLLAPSE)
            "set_value" -> value != null && node.isEditable && node.replaceText(value)
            else -> false
        }
        return if (done) null else Failure.FAILED
    }

    /** A list reuses its rows: one that now says something else is another element. What a field holds may change. */
    private fun same(then: UiNode, now: UiNode) =
        then.cls == now.cls && (then.editable || (then.text == now.text && then.description == now.description))

    private companion object {
        const val MAX_NODES = 2_000

        /** What one element says at most: a document in a text field would not fit an answer. */
        const val MAX_TEXT = 10_000

        /** Readings are numbered over the app's life: the service may be turned off and on. */
        val numbers = AtomicInteger()
    }
}

/** Replaces the text of an editable element; whether it took it. */
internal fun AccessibilityNodeInfo.replaceText(text: String): Boolean = performAction(
    AccessibilityNodeInfo.ACTION_SET_TEXT,
    Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) },
)
