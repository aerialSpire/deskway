package com.deskway.host.control

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * What the person allowed in Accessibility settings: gestures, global navigation, typing into
 * the focused field, screenshots and reading the elements on screen. It acts only when the host
 * asks; it never clicks through a system consent dialog by itself.
 */
class ControlService : AccessibilityService() {
    val gestures = Gestures(this)
    val keyboard = Keyboard(this)
    val elements = Elements(this)
    val screenshots = Screenshots(this)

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

    /** Opens an app; an enabled accessibility service may start activities from the background. */
    fun launch(intent: Intent) = startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    /** The package of the app in front, if a window is active. */
    fun front(): String? = rootInActiveWindow?.packageName?.toString()

    companion object {
        private val current = MutableStateFlow<ControlService?>(null)

        /** The running service, while the person has it turned on. */
        val instance: StateFlow<ControlService?> = current.asStateFlow()
    }
}
