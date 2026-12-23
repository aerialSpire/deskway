package com.deskway.host.control

import android.view.accessibility.AccessibilityNodeInfo

/**
 * A field's text and selection, edited the way typing would, for fields reached without an
 * input connection (Android 11 and 12): the result is set back whole.
 */
data class TextEdit(val text: String, val start: Int, val end: Int) {
    /** Where the cursor ends up. */
    val cursor: Int get() = start

    fun insert(typed: String) = TextEdit(text.substring(0, start) + typed + text.substring(end), start + typed.length, start + typed.length)

    fun backspace(): TextEdit = when {
        start != end -> TextEdit(text.substring(0, start) + text.substring(end), start, start)
        start == 0 -> this
        else -> {
            val from = text.offsetByCodePoints(start, -1)
            TextEdit(text.substring(0, from) + text.substring(start), from, from)
        }
    }

    fun delete(): TextEdit = when {
        start != end -> backspace()
        end == text.length -> this
        else -> TextEdit(text.substring(0, start) + text.substring(text.offsetByCodePoints(end, 1)), start, start)
    }

    /** Where the cursor goes one character to the left: to the near end of a selection. */
    fun left(): Int = if (start != end || start == 0) start else text.offsetByCodePoints(start, -1)

    fun right(): Int = if (start != end || end == text.length) end else text.offsetByCodePoints(end, 1)

    companion object {
        fun of(field: AccessibilityNodeInfo): TextEdit {
            val text = if (field.isShowingHintText) "" else field.text?.toString().orEmpty()
            return clamped(text, field.textSelectionStart, field.textSelectionEnd)
        }

        /** A selection the field does not report (-1) or that lies outside its text puts the cursor at the end. */
        fun clamped(text: String, start: Int, end: Int): TextEdit {
            if (start !in 0..text.length || end !in 0..text.length) return TextEdit(text, text.length, text.length)
            return TextEdit(text, minOf(start, end), maxOf(start, end))
        }
    }
}
