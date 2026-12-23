package com.deskway.host.control

import com.deskway.host.bridge.HostMessage
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** How fingers and wheel turns become strokes on the screen. */
class InputTest {
    private val a = Spot(10, 10)
    private val b = Spot(20, 20)
    private val c = Spot(30, 30)

    /** The strokes from [held] fingers, long down, and with no finger lifted lately unless [upFor] says so. */
    private fun plan(held: Map<Int, Spot>, vararg moments: Pair<Long, Map<Int, Spot>>, downFor: Long = 1_000, upFor: Long = 1_000) =
        strokes(held, held.mapValues { downFor }, upFor, moments.map { (at, fingers) -> Moment(at, fingers) })

    @Test
    fun fingersGoDownMoveAndLiftAsTheyDid() {
        assertEquals("a finger goes down and stays", listOf(Stroke(1, listOf(a), 0, STEP_MS, continues = false, stay = true)), plan(emptyMap(), 0L to mapOf(1 to a)))
        assertEquals("it goes on from where it is, at once however long it stayed",
            listOf(Stroke(1, listOf(a, b, c), 0, STEP_MS + 16, continues = true, stay = true)), plan(mapOf(1 to a), 900L to mapOf(1 to b), 916L to mapOf(1 to c)))
        assertEquals("one lifts while another stays", listOf(
            Stroke(1, listOf(a), 0, STEP_MS, continues = true, stay = false),
            Stroke(2, listOf(b), 0, STEP_MS, continues = true, stay = true),
        ), plan(mapOf(1 to a, 2 to b), 0L to mapOf(2 to b)))
        assertEquals("a second finger joins", listOf(
            Stroke(1, listOf(a), 0, 2 * STEP_MS, continues = true, stay = true),
            Stroke(2, listOf(b), STEP_MS, 2 * STEP_MS, continues = false, stay = true),
        ), plan(mapOf(1 to a), 0L to mapOf(1 to a, 2 to b)))
        assertEquals("nothing was down and nothing is", emptyList<Stroke>(), plan(emptyMap(), 0L to emptyMap()))
    }

    @Test
    fun tapsLastAndLieFarEnoughApartForAppsToTellThem() {
        assertEquals("a tap of no time", listOf(Stroke(1, listOf(a), 0, TAP_MS, continues = false, stay = false)), plan(emptyMap(), 0L to mapOf(1 to a), 0L to emptyMap()))
        assertEquals("one that has only just gone down", TAP_MS - 20, plan(mapOf(1 to a), 0L to emptyMap(), downFor = 20).single().end)
        assertEquals("one right after another", TAP_MS - 20, plan(emptyMap(), 0L to mapOf(1 to a), upFor = 20).single().start)
    }

    @Test
    fun aFingerThatTakesAnothersPlaceGoesDownAfterItLifted() {
        assertEquals(listOf(
            Stroke(1, listOf(a), 0, STEP_MS, continues = true, stay = false),
            Stroke(2, listOf(b), STEP_MS + TAP_MS, 2 * STEP_MS + TAP_MS, continues = false, stay = true),
        ), plan(mapOf(1 to a), 0L to mapOf(2 to b)))
    }

    /**
     * Whatever the fingers do, Android's injector gets the right finger from the place of its
     * stroke: a wrong one aborts the phone's system process. Follows
     * `MotionEventInjector.appendUpEvents` and `appendDownEvents` over gestures that go on.
     */
    @Test
    fun androidNumbersEveryFingerAsItIsWhateverTheyDo() {
        val random = Random(7)
        var held = emptyMap<Int, Spot>()
        var down = listOf<Int>()
        repeat(2_000) { round ->
            val moments = List(1 + random.nextInt(5)) { i ->
                Moment(i * 16L, (0..4).filter { random.nextInt(3) == 0 }.shuffled(random).associateWith { Spot(random.nextInt(50), random.nextInt(50)) })
            }
            val strokes = strokes(held, held.mapValues { random.nextLong(100) }, random.nextLong(100), moments)
            for (stroke in strokes) {
                assertTrue("round $round: $stroke lasts", stroke.end > stroke.start)
                if (stroke.continues) assertEquals("round $round: goes on where it was", 0L to held[stroke.finger], stroke.start to stroke.path.first())
            }
            for (at in strokes.flatMap { listOf(it.start, it.end) }.distinct().sorted()) {
                val points = strokes.filter { at in it.start..it.end }
                down = down - points.filter { it.end == at && !it.stay }.map { it.finger }.toSet()
                points.forEachIndexed { i, stroke ->
                    if (stroke.start == at && !stroke.continues) {
                        down = down + stroke.finger
                        assertEquals("round $round at $at: the finger's number in $points", down.lastIndex, i)
                    }
                }
            }
            held = strokes.filter { it.stay }.associate { it.finger to it.path.last() }
            assertEquals("round $round: the fingers down", moments.last().fingers, held)
            assertEquals("round $round: in the order they went down", down, held.keys.toList())
        }
    }

    @Test
    fun aGestureThatFellBehindIsBroughtForward() {
        val moments = listOf(Moment(100, emptyMap()), Moment(200, emptyMap()), Moment(500, emptyMap()))
        assertEquals(listOf(0L, 50L, 200L), moments.within(200).map { it.at })
        assertEquals(listOf(100L, 200L, 500L), moments.within(400).map { it.at })
    }

    @Test
    fun turningTheWheelDownSwipesUpFromThePointerWithinTheScreen() {
        fun path(x: Double, y: Double, dx: Double, dy: Double) = scrollPath(HostMessage.Scroll(false, x, y, dx, dy))
        assertEquals((0.5 to 0.5) to (0.5 to 0.4), path(0.5, 0.5, 0.0, 100.0))
        assertEquals((0.5 to 0.5) to (0.5 to 0.9), path(0.5, 0.5, 0.0, -5000.0))
        assertEquals((0.9 to 0.2) to (1.0 to 0.2), path(0.9, 0.2, -300.0, 0.0))
    }
}
