package com.deskway.host

import android.app.UiAutomation
import android.os.ParcelFileDescriptor
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.control.ControlService
import org.junit.rules.ExternalResource

/**
 * Turns the app's accessibility service on through the shell for a test, as the person would in
 * Settings (emulator only), waits until it is connected, and restores the setting afterwards.
 */
class AccessibilityOn : ExternalResource() {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val automation: UiAutomation = instrumentation.getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES)
    private var before = ""

    private fun shell(command: String): String =
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command)).bufferedReader().readText().trim()

    /** The connected service. */
    val service: ControlService get() = waitFor("accessibility service") { ControlService.instance.value }

    override fun before() {
        before = shell("settings get secure enabled_accessibility_services")
        shell("settings put secure enabled_accessibility_services ${instrumentation.targetContext.packageName}/${ControlService::class.java.name}")
        shell("settings put secure accessibility_enabled 1")
        service
    }

    override fun after() {
        shell(if (before.isEmpty() || before == "null") "settings delete secure enabled_accessibility_services" else "settings put secure enabled_accessibility_services $before")
    }
}

/** Polls [get] for up to ten seconds. */
fun <T> waitFor(what: String, get: () -> T?): T {
    val deadline = System.currentTimeMillis() + 10_000
    while (System.currentTimeMillis() < deadline) {
        get()?.let { return it }
        Thread.sleep(100)
    }
    throw AssertionError("no $what")
}
