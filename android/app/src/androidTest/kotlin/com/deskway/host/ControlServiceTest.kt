package com.deskway.host

import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.deskway.host.bridge.Failure
import com.deskway.host.bridge.Finger
import com.deskway.host.bridge.UiNode
import com.deskway.host.control.ControlService
import java.util.Collections
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The accessibility service on the app's own screens: gestures, typing, keys and elements. */
@RunWith(AndroidJUnit4::class)
class ControlServiceTest {
    @get:Rule
    val accessibility = AccessibilityOn()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun ControlService.field(): UiNode? = elements.read().nodes.firstOrNull { it.editable }

    @Test
    fun aTapFocusesAFieldAndTypingAndKeysEditIt() {
        HostProgram.forget(context)
        val control = accessibility.service
        val screen = context.getSystemService(android.view.WindowManager::class.java).maximumWindowMetrics.bounds
        // After keys, as this test presses them, a window opens with its first field in focus.
        InstrumentationRegistry.getInstrumentation().setInTouchMode(true)
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            // The field can appear in the accessibility tree before the window accepts input.
            waitFor("sign-in window focus") {
                var focused = false
                scenario.onActivity { focused = it.hasWindowFocus() }
                focused.takeIf { it }
            }
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            val target = waitFor("text field") { control.field() }
            assertTrue("no field takes a letter yet", !control.keyboard.press(KeyEvent.KEYCODE_A, 0))
            val finger = Finger(0, (target.bounds[0] + target.bounds[2]) / 2.0 / screen.width(), (target.bounds[1] + target.bounds[3]) / 2.0 / screen.height())
            assertTrue("the tap is performed", control.gestures.play(listOf(0L to listOf(finger), 0L to emptyList())))
            waitFor("focus on the field") { control.field()?.takeIf { it.focused } }
            fun holds(text: String) = try {
                waitFor("$text in the field") { control.field()?.takeIf { it.text == text } }
            } catch (e: AssertionError) {
                val field = control.keyboard.focusedField()
                throw AssertionError("${e.message}: it holds ${field?.text}, ${field?.textSelectionStart} to ${field?.textSelectionEnd} selected", e)
            }
            assertTrue("typed", waitFor("a field that takes text") { control.keyboard.type("你好 hi").takeIf { it } })
            holds("你好 hi")
            for ((code, meta, text) in listOf(
                Triple(KeyEvent.KEYCODE_1, KeyEvent.META_SHIFT_ON, "你好 hi!"),
                Triple(KeyEvent.KEYCODE_DEL, 0, "你好 hi"),
            )) {
                assertTrue("$text by key", control.keyboard.press(code, meta))
                holds(text)
            }
            // The way without an input connection, which Android 11 and 12 have only.
            fun press(code: Int, meta: Int = 0) = control.keyboard.press(waitFor("the field in focus") { control.keyboard.focusedField() }, code, meta)
            assertTrue("a character", press(KeyEvent.KEYCODE_SLASH, KeyEvent.META_SHIFT_ON))
            holds("你好 hi?")
            assertTrue("to the start", press(KeyEvent.KEYCODE_MOVE_HOME))
            assertTrue("delete", press(KeyEvent.KEYCODE_FORWARD_DEL))
            holds("好 hi?")
            assertTrue("select all", press(KeyEvent.KEYCODE_A, KeyEvent.META_CTRL_ON))
            assertTrue("replace it", press(KeyEvent.KEYCODE_B))
            holds("b")
            assertTrue("no field takes F5", !press(KeyEvent.KEYCODE_F5))
        }
    }

    @Test
    fun anElementOfAnEarlierTreeIsRefused() {
        HostProgram.forget(context)
        val control = accessibility.service
        val elements = control.elements
        ActivityScenario.launch(MainActivity::class.java).use {
            waitFor("text field") { control.field() }
            val first = elements.read()
            val field = first.nodes.indexOfFirst { it.editable }
            assertNull(elements.act(first.number, field, "set_value", "first"))
            assertNull("a field stays the same one when its text changes", elements.act(first.number, field, "set_value", "second"))
            // The page may still be filling: the field is not always the same one of the tree.
            waitFor("the second text") { control.field()?.takeIf { it.text == "second" } }
            assertEquals(Failure.GONE, elements.act(first.number, field, "set_value", "third"))
            assertEquals("second", waitFor("the field") { control.field() }.text)
        }
    }

    /** Two fingers spread in several gestures, each going on where the last one stopped. */
    @Test
    fun fingersHeldAcrossGesturesReachTheAppAsOneTouch() {
        val control = accessibility.service
        val seen = Collections.synchronizedList(mutableListOf<Triple<Int, Int, Float>>())
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { it.setContentView(Touched(it, seen)) }
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            fun at(vararg fingers: Pair<Int, Double>) = control.gestures.play(listOf(0L to fingers.map { (id, x) -> Finger(id, x, 0.5) }))
            assertTrue("a finger goes down", at(1 to 0.45))
            assertTrue("it stays where it is", at(1 to 0.45))
            assertTrue("another joins", at(1 to 0.45, 7 to 0.55))
            for (i in 1..6) assertTrue("step $i", at(1 to 0.45 - i * 0.05, 7 to 0.55 + i * 0.05))
            assertTrue("another finger goes on alone", at(7 to 0.6))
            // Above where the keyboard of an earlier test may still be closing: it would take the finger.
            assertTrue("a swipe beside it", control.gestures.swipe(0.5 to 0.3, 0.5 to 0.4, 100))
            assertTrue("the last lifts", at())
            waitFor("the last finger to lift") { seen.lastOrNull()?.takeIf { it.first == MotionEvent.ACTION_UP } }
        }
        val actions = seen.map { it.first }.filter { it != MotionEvent.ACTION_MOVE }
        assertEquals(listOf(
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_POINTER_UP,
            MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP,
        ), actions)
        val apart = seen.filter { it.second == 2 }.maxOf { it.third }
        assertTrue("they spread over most of the screen: $apart", apart > 0.6f)
    }

    /** Records each touch event: its action, how many fingers, and how far apart the first two are across the view. */
    private class Touched(context: android.content.Context, private val seen: MutableList<Triple<Int, Int, Float>>) : View(context) {
        override fun onTouchEvent(event: MotionEvent): Boolean {
            fun saw(x: (Int) -> Float) {
                val apart = if (event.pointerCount > 1) kotlin.math.abs(x(1) - x(0)) / width else 0f
                seen += Triple(event.actionMasked, event.pointerCount, apart)
            }
            // A slow frame brings several moves in one event.
            for (move in 0 until event.historySize) saw { event.getHistoricalX(it, move) }
            saw(event::getX)
            return true
        }
    }
}
