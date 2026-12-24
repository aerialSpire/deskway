package com.deskway.host

import android.app.UiAutomation
import android.os.ParcelFileDescriptor
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.control.ControlService
import com.deskway.host.control.NotificationService
import org.junit.rules.ExternalResource

/**
 * Turns the app's accessibility service (and with [notifications], its notification access) on
 * through the shell for a test, as the person would in Settings (emulator only), waits until it
 * is connected, and restores the settings afterwards.
 */
class AccessibilityOn(private val notifications: Boolean = false) : ExternalResource() {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val automation: UiAutomation = instrumentation.getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES)
    private var before = ""
    private val listener = "${instrumentation.targetContext.packageName}/${NotificationService::class.java.name}"

    /** Runs a shell command as the emulator's shell user. */
    fun shell(command: String): String =
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command)).bufferedReader().readText().trim()

    /** The connected service. */
    val service: ControlService get() = waitFor("accessibility service") { ControlService.instance.value }

    override fun before() {
        unlock()
        before = shell("settings get secure enabled_accessibility_services")
        turnOn()
        if (notifications) {
            shell("cmd notification allow_listener $listener")
            waitFor("notification listener") { NotificationService.instance.value }
        }
    }

    /** Turns the screen on and swipes a lock screen without a secret away. */
    fun unlock() {
        shell("input keyevent KEYCODE_WAKEUP")
        shell("wm dismiss-keyguard")
    }

    fun turnOn() {
        // Android connects a service when the setting changes: a run that was cut off may have left it on.
        turnOff()
        shell("settings put secure enabled_accessibility_services ${instrumentation.targetContext.packageName}/${ControlService::class.java.name}")
        shell("settings put secure accessibility_enabled 1")
        service
    }

    /** As when the person turns the service off in Settings. */
    fun turnOff() {
        shell("settings delete secure enabled_accessibility_services")
        waitFor("the service to end") { if (ControlService.instance.value == null) true else null }
    }

    override fun after() {
        if (notifications) shell("cmd notification disallow_listener $listener")
        shell(if (before.isEmpty() || before == "null") "settings delete secure enabled_accessibility_services" else "settings put secure enabled_accessibility_services $before")
    }
}

/** Polls [get] for up to ten seconds. */
fun <T> waitFor(what: String, get: () -> T?): T {
    val deadline = System.currentTimeMillis() + 10_000
    var looks = 0
    // One look at a busy emulator's app can take seconds: a few at least, whatever the time.
    while (looks++ < 10 || System.currentTimeMillis() < deadline) {
        get()?.let { return it }
        Thread.sleep(100)
    }
    throw AssertionError("no $what")
}
