package com.deskway.host

import android.view.WindowManager
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.bridge.UiNode
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The accessibility service on the app's own sign-in screen: a gesture taps a field, typing
 * fills it, and the element tree shows both.
 */
@RunWith(AndroidJUnit4::class)
class ControlServiceTest {
    @get:Rule
    val accessibility = AccessibilityOn()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun aGestureFocusesAFieldTypingFillsItAndTheTreeShowsBoth() {
        HostProgram.forget(context)
        val control = accessibility.service
        ActivityScenario.launch(MainActivity::class.java).use {
            val field: (List<UiNode>) -> UiNode? = { nodes -> nodes.firstOrNull { it.editable } }
            val target = waitFor("text field") { field(control.tree()) }
            val screen = context.getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds
            val center = (target.bounds[0] + target.bounds[2]) / 2.0 / screen.width() to (target.bounds[1] + target.bounds[3]) / 2.0 / screen.height()
            assertTrue("the tap is performed", control.gesture(listOf(center, center), 50))
            waitFor("focus on the field") { field(control.tree())?.takeIf { it.focused } }
            assertTrue("typed", control.type("你好 hi"))
            waitFor("the typed text") { field(control.tree())?.takeIf { it.text?.contains("你好 hi") == true } }
        }
    }
}
