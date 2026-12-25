package com.deskway.host.control

import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import com.deskway.host.bridge.Failure
import com.deskway.host.bridge.HostMessage
import java.util.concurrent.LinkedBlockingQueue

/**
 * Carries out input in order on one thread, through the service [control] gives while the person
 * allows it, and with it what else has to keep that order. Input that waited behind other input
 * is merged: fingers go on from where they are, and wheel turns become one swipe. [light] turns
 * on a dark screen, which takes no input, and says whether it was dark.
 *
 * [done] hears, for each `done`, whether all that hand's input since its last one was carried
 * out (null), or why some was not.
 */
class InputQueue(
    private val control: () -> ControlService?,
    private val light: () -> Boolean,
    private val done: (id: String, why: Failure?) -> Unit,
) : AutoCloseable {
    private sealed interface Work
    private class Input(val message: HostMessage.Input, val at: Long) : Work
    private class Task(val run: () -> Unit) : Work

    private val queue = LinkedBlockingQueue<Work>()

    /** Why each hand's input first failed since its last `done`; true is the AI clients' hand. */
    private val failed = mutableMapOf<Boolean, Failure>()
    private val thread = Thread(::carryOutAll, "input").apply { start() }

    fun add(message: HostMessage.Input) {
        queue.add(Input(message, SystemClock.uptimeMillis()))
    }

    /** Runs [task] once the input before it was carried out. It must not throw. */
    fun after(task: () -> Unit) {
        queue.add(Task(task))
    }

    private fun carryOutAll() {
        try {
            while (true) {
                when (val work: Work = queue.take()) {
                    is Task -> work.run()
                    is Input -> carryOut(work)
                }
            }
        } catch (_: InterruptedException) {
            // Closed: nothing stays held down.
            control()?.gestures?.lift()
        }
    }

    private fun carryOut(input: Input) {
        when (val message = input.message) {
            is HostMessage.Done -> done(message.id, failed.remove(message.ai))
            is HostMessage.Touch -> {
                val batch = mutableListOf(input.at to message)
                // Up to the end of a tap: the next one is a gesture of its own.
                while (batch.last().second.fingers.isNotEmpty()) batch += next<HostMessage.Touch>() ?: break
                attempt(batch.map { it.second.ai }) { it.gestures.play(batch.map { (at, touch) -> at to touch.fingers }) }
            }
            is HostMessage.Scroll -> {
                val turns = mutableListOf(message)
                while (true) turns += next<HostMessage.Scroll> { it.ai == message.ai }?.second ?: break
                val (from, to) = scrollPath(message.copy(dx = turns.sumOf { it.dx }, dy = turns.sumOf { it.dy }))
                attempt(listOf(message.ai)) { it.gestures.swipe(from, to, SCROLL_MS) }
            }
            is HostMessage.Text -> attempt(listOf(message.ai)) { it.keyboard.type(message.text) }
            // On a dark phone the power button turns the screen on, and that is all.
            is HostMessage.Key -> if (message.code != KeyEvent.KEYCODE_POWER || !light()) {
                attempt(listOf(message.ai)) { it.keyboard.press(message.code, message.meta) }
            }
        }
    }

    /** Takes the input waiting next if it is of this kind, with its time. */
    private inline fun <reified M : HostMessage.Input> next(fits: (M) -> Boolean = { true }): Pair<Long, M>? {
        val waiting = queue.peek() as? Input ?: return null
        val message = waiting.message as? M ?: return null
        if (!fits(message)) return null
        queue.remove()
        return waiting.at to message
    }

    private fun attempt(hands: List<Boolean>, act: (ControlService) -> Boolean) {
        val service = control()
        val why = when {
            service == null -> Failure.UNAVAILABLE
            else -> try {
                light()
                if (act(service)) null else Failure.FAILED
            } catch (e: RuntimeException) {
                // What the service or the app in front could not take (a text too large to pass, …).
                Log.w(TAG, "input", e)
                Failure.FAILED
            }
        } ?: return
        hands.forEach { failed.putIfAbsent(it, why) }
    }

    /** Ends the thread; what still waits is dropped and every finger is lifted. */
    override fun close() {
        thread.interrupt()
        thread.join(CLOSE_WAIT_MS)
    }

    private companion object {
        const val TAG = "InputQueue"
        const val SCROLL_MS = 300L
        const val CLOSE_WAIT_MS = 3_000L
    }
}

/**
 * A wheel turn as a swipe from where the pointer is: turning down moves the content up, as a
 * finger moving up does. Wheel steps are about 100 pixels; a swipe goes at most 0.4 of the screen.
 */
internal fun scrollPath(scroll: HostMessage.Scroll): Pair<Pair<Double, Double>, Pair<Double, Double>> {
    fun along(delta: Double) = (delta / WHEEL_PIXELS_PER_SCREEN).coerceIn(-MAX_SWIPE, MAX_SWIPE)
    val endX = (scroll.x - along(scroll.dx)).coerceIn(0.0, 1.0)
    val endY = (scroll.y - along(scroll.dy)).coerceIn(0.0, 1.0)
    return (scroll.x to scroll.y) to (endX to endY)
}

private const val WHEEL_PIXELS_PER_SCREEN = 1000.0
private const val MAX_SWIPE = 0.4
