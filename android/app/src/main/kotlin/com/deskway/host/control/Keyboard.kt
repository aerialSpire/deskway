package com.deskway.host.control

import android.accessibilityservice.AccessibilityService
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.annotation.RequiresApi

/**
 * Typing and keys, as far as [service] can: no app may inject keys into another. Text and the
 * keys of a keyboard reach the field being edited; the phone's own keys, volume and media keys
 * go to the system. Each call says whether something took it.
 */
class Keyboard(private val service: AccessibilityService) {
    /** The input connection of the field being edited; before Android 13 the system grants none. */
    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun connection() = service.inputMethod?.currentInputConnection

    /**
     * The field being edited as it is now: Android may answer with how it was. Asked of the window
     * in focus, since the on-screen keyboard's own window has a view it calls focused too.
     */
    internal fun focusedField(): AccessibilityNodeInfo? =
        service.windows.firstOrNull { it.isFocused }?.root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.refresh() && it.isEditable }

    /** Types [text] (any script) into the focused field. */
    fun type(text: String): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            connection()?.let {
                it.commitText(text, 1, null)
                return true
            }
        }
        val field = focusedField() ?: return false
        return field.edit(TextEdit.of(field).insert(text))
    }

    /** Presses the Android key [code] with [meta] held. */
    fun press(code: Int, meta: Int): Boolean {
        if (code == KeyEvent.KEYCODE_UNKNOWN) return false
        // The screen is lit for whatever is pressed.
        if (code == KeyEvent.KEYCODE_WAKEUP) return true
        SYSTEM_KEYS[code]?.let { return service.performGlobalAction(it) }
        val audio = service.getSystemService(AudioManager::class.java)
        VOLUME_KEYS[code]?.let { direction ->
            if (audio.isVolumeFixed) return false
            audio.adjustVolume(direction, AudioManager.FLAG_SHOW_UI)
            return true
        }
        if (code in MEDIA_KEYS) {
            stroke(code, meta).forEach(audio::dispatchMediaKeyEvent)
            return true
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            connection()?.let { connection ->
                stroke(code, meta).forEach(connection::sendKeyEvent)
                return true
            }
        }
        focusedField()?.let { return press(it, code, meta) }
        // With no field to edit, what a remote control's keys do: move the focus and press it.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && NAVIGATION_KEYS[code]?.let(service::performGlobalAction) == true
    }

    private fun stroke(code: Int, meta: Int): List<KeyEvent> {
        val now = SystemClock.uptimeMillis()
        return listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP).map { KeyEvent(now, now, it, code, 0, meta) }
    }

    /** What a key does in [field] when it is reached without an input connection (Android 11 and 12). */
    internal fun press(field: AccessibilityNodeInfo, code: Int, meta: Int): Boolean {
        val edit = TextEdit.of(field)
        if (meta and KeyEvent.META_CTRL_ON != 0) {
            return when (code) {
                KeyEvent.KEYCODE_A -> field.select(0, edit.text.length)
                KeyEvent.KEYCODE_C -> field.performAction(AccessibilityNodeInfo.ACTION_COPY)
                KeyEvent.KEYCODE_X -> field.performAction(AccessibilityNodeInfo.ACTION_CUT)
                KeyEvent.KEYCODE_V -> field.performAction(AccessibilityNodeInfo.ACTION_PASTE)
                else -> false
            }
        }
        return when (code) {
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> field.performAction(AccessibilityAction.ACTION_IME_ENTER.id)
            KeyEvent.KEYCODE_DEL -> field.edit(edit.backspace())
            KeyEvent.KEYCODE_FORWARD_DEL -> field.edit(edit.delete())
            KeyEvent.KEYCODE_DPAD_LEFT -> edit.left().let { field.select(it, it) }
            KeyEvent.KEYCODE_DPAD_RIGHT -> edit.right().let { field.select(it, it) }
            KeyEvent.KEYCODE_MOVE_HOME -> field.select(0, 0)
            KeyEvent.KEYCODE_MOVE_END -> field.select(edit.text.length, edit.text.length)
            else -> {
                val typed = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).get(code, meta)
                // Neither a key that types nothing nor an accent waiting for its letter.
                typed > 0 && field.edit(edit.insert(String(Character.toChars(typed))))
            }
        }
    }

    private fun AccessibilityNodeInfo.edit(edit: TextEdit): Boolean {
        val before = TextEdit.of(this).text
        // Backspace at the start changes nothing: there is nothing to wait for. A field may put its own form on
        // what is typed, or keep what it had.
        if (edit.text != before && !change({ TextEdit.of(this).text != before }) { replaceText(edit.text) }) return false
        select(edit.cursor, edit.cursor)
        return true
    }

    /** False when the field does not have the selection in the end: the next key would edit another place. */
    private fun AccessibilityNodeInfo.select(start: Int, end: Int): Boolean {
        val selected = { textSelectionStart == start && textSelectionEnd == end }
        // A field refuses the selection it has.
        if (selected()) return true
        val arguments = Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, start)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, end)
        }
        val ask = { performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, arguments) }
        if (!change(selected, ask) || selected()) return selected()
        // An app may lose it to what its on-screen keyboard still says of the last edit: then once more.
        // Refused now, the field has it and is yet to show it.
        ask()
        return await(selected)
    }

    /**
     * Has the field change by [act], and waits until it has [taken] the change in: the next key
     * edits what it reads, and some apps show a change only with their next frame. False when it
     * refused.
     */
    private fun AccessibilityNodeInfo.change(taken: () -> Boolean, act: () -> Boolean): Boolean {
        if (!act()) return false
        await(taken)
        return true
    }

    /** Reads the field until it is as [wanted]; whether it came to be. One answer of a busy app can take seconds. */
    private fun AccessibilityNodeInfo.await(wanted: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + FIELD_WAIT_MS
        var looks = 0
        while (looks++ < FIELD_LOOKS || SystemClock.uptimeMillis() < deadline) {
            if (!refresh()) return false
            if (wanted()) return true
            Thread.sleep(FIELD_POLL_MS)
        }
        return false
    }

    private companion object {
        /** As long, a field that refuses a letter holds up what comes after. */
        const val FIELD_WAIT_MS = 1000L
        /** At least so many looks, whatever they take. */
        const val FIELD_LOOKS = 3
        const val FIELD_POLL_MS = 10L

        /** The phone's own keys as global actions. Escape is Back, as Android has it for keyboards. */
        val SYSTEM_KEYS = mapOf(
            KeyEvent.KEYCODE_BACK to AccessibilityService.GLOBAL_ACTION_BACK,
            KeyEvent.KEYCODE_ESCAPE to AccessibilityService.GLOBAL_ACTION_BACK,
            KeyEvent.KEYCODE_HOME to AccessibilityService.GLOBAL_ACTION_HOME,
            KeyEvent.KEYCODE_APP_SWITCH to AccessibilityService.GLOBAL_ACTION_RECENTS,
            KeyEvent.KEYCODE_POWER to AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN,
            KeyEvent.KEYCODE_SLEEP to AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN,
            KeyEvent.KEYCODE_SYSRQ to AccessibilityService.GLOBAL_ACTION_TAKE_SCREENSHOT,
        )

        val VOLUME_KEYS = mapOf(
            KeyEvent.KEYCODE_VOLUME_UP to AudioManager.ADJUST_RAISE,
            KeyEvent.KEYCODE_VOLUME_DOWN to AudioManager.ADJUST_LOWER,
            KeyEvent.KEYCODE_VOLUME_MUTE to AudioManager.ADJUST_TOGGLE_MUTE,
        )

        val MEDIA_KEYS = setOf(
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE,
            KeyEvent.KEYCODE_MEDIA_STOP, KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_MEDIA_PREVIOUS,
        )

        /** Global actions of Android 13 and later. */
        val NAVIGATION_KEYS = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) emptyMap() else mapOf(
            KeyEvent.KEYCODE_DPAD_UP to AccessibilityService.GLOBAL_ACTION_DPAD_UP,
            KeyEvent.KEYCODE_DPAD_DOWN to AccessibilityService.GLOBAL_ACTION_DPAD_DOWN,
            KeyEvent.KEYCODE_DPAD_LEFT to AccessibilityService.GLOBAL_ACTION_DPAD_LEFT,
            KeyEvent.KEYCODE_DPAD_RIGHT to AccessibilityService.GLOBAL_ACTION_DPAD_RIGHT,
            KeyEvent.KEYCODE_ENTER to AccessibilityService.GLOBAL_ACTION_DPAD_CENTER,
            KeyEvent.KEYCODE_NUMPAD_ENTER to AccessibilityService.GLOBAL_ACTION_DPAD_CENTER,
        )
    }
}
