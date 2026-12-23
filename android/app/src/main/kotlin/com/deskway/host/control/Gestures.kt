package com.deskway.host.control

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.GestureResultCallback
import android.accessibilityservice.GestureDescription
import android.accessibilityservice.GestureDescription.StrokeDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.WindowManager
import com.deskway.host.bridge.Finger
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/** A place on the screen in pixels: whole ones, so that a stroke goes on exactly where it stopped. */
data class Spot(val x: Int, val y: Int)

/** The fingers down at one moment, [at] milliseconds of a clock only differences count of. */
class Moment(val at: Long, val fingers: Map<Int, Spot>)

/**
 * One finger's part of a gesture: along [path] from [start] to [end] (milliseconds into the
 * gesture). It [continues] a finger that was down before, and may [stay] down after.
 */
data class Stroke(val finger: Int, val path: List<Spot>, val start: Long, val end: Long, val continues: Boolean, val stay: Boolean)

/** The least time between two moments, and the least a finger stays down or a lifted one stays up: apps take two taps closer than 40 ms as one. */
internal const val STEP_MS = 8L
internal const val TAP_MS = 50L

/**
 * The strokes that take the screen from the fingers [held] now through [moments]. [downFor] is
 * how long each held one has been down and [upFor] how long ago the last one was lifted. The
 * first moment comes at once and the others as far apart as they were.
 *
 * Strokes come in the order their fingers went down ([held] is in that order too), and none
 * begins at the time another ends: Android numbers a finger that goes down by its stroke's place
 * among those of that time (MotionEventInjector). Any other order names the wrong finger, and a
 * finger that is down already going down again in another window aborts Android's system process.
 */
internal fun strokes(held: Map<Int, Spot>, downFor: Map<Int, Long>, upFor: Long, moments: List<Moment>): List<Stroke> {
    class Open(val finger: Int, val path: MutableList<Spot>, val start: Long, val downAt: Long, val continues: Boolean) {
        var end: Long? = null
    }

    val all = held.map { (finger, spot) -> Open(finger, mutableListOf(spot), 0, -(downFor[finger] ?: 0), continues = true) }.toMutableList()
    var liftedAt = -upFor
    var now = 0L

    /** The fingers down become [fingers], some lifted or some new but not both, at [earliest] or as soon as they may. */
    fun step(fingers: Map<Int, Spot>, earliest: Long) {
        val open = all.filter { it.end == null }
        val lifted = open.filter { it.finger !in fingers }
        val new = fingers.keys - open.map { it.finger }.toSet()
        now = maxOf(earliest, lifted.maxOfOrNull { it.downAt + TAP_MS } ?: 0, if (new.isEmpty()) 0 else liftedAt + TAP_MS)
        for (stroke in lifted) {
            stroke.end = now
            liftedAt = now
        }
        for (stroke in open - lifted.toSet()) fingers.getValue(stroke.finger).let { if (stroke.path.last() != it) stroke.path += it }
        for (finger in new) all += Open(finger, mutableListOf(fingers.getValue(finger)), now, now, continues = false)
    }

    var before: Moment? = null
    for (moment in moments) {
        val down = all.filter { it.end == null }.map { it.finger }.toSet()
        val earliest = when (val last = before) {
            // A finger that goes on needs time to do it in.
            null -> if (down.isEmpty()) 0 else STEP_MS
            else -> now + maxOf(STEP_MS, moment.at - last.at)
        }
        val staying = moment.fingers.filterKeys { it in down }
        if (staying.size < down.size && staying.size < moment.fingers.size) step(staying, earliest)
        step(moment.fingers, maxOf(now, earliest))
        before = moment
    }
    // One that has just gone down is down for a moment before this gesture ends.
    val end = if (all.any { it.end == null && it.start == now }) now + STEP_MS else now
    return all.map { Stroke(it.finger, it.path, it.start, it.end ?: end, it.continues, stay = it.end == null) }
}

/** These moments brought within [most] milliseconds: a gesture that fell behind the hand catches up. */
internal fun List<Moment>.within(most: Long): List<Moment> {
    val first = firstOrNull()?.at ?: return this
    val took = last().at - first
    return if (took <= most) this else map { Moment((it.at - first) * most / took, it.fingers) }
}

/**
 * Fingers on the screen through [service], which performs whole gestures: each call plays what
 * the fingers did since the last one, and those still down go on in the next (`continueStroke`).
 * One gesture runs at a time, with every finger in it. Called from one thread.
 */
class Gestures(private val service: AccessibilityService) {
    private class Held(val spot: Spot, val since: Long, val stroke: StrokeDescription)

    /** The fingers down, in the order they went down. */
    private val held = linkedMapOf<Int, Held>()

    /** Fingers of a gesture the system cancelled (someone touched the phone): ignored, and what they do failed, until lifted. */
    private val lost = mutableSetOf<Int>()
    private var liftedAt = 0L

    /** Plays the fingers down at each moment (its time and the fingers); whether the phone took it all. */
    fun play(moments: List<Pair<Long, List<Finger>>>): Boolean {
        val size = size()
        return perform(moments.map { (at, fingers) -> Moment(at, fingers.associate { it.id to spot(it.x, it.y, size) }) }.within(MOST_BEHIND_MS))
    }

    /** One more finger from [from] to [to] over [durationMs], beside those down now. */
    fun swipe(from: Pair<Double, Double>, to: Pair<Double, Double>, durationMs: Long): Boolean {
        val size = size()
        val now = held.mapValues { it.value.spot }
        fun with(place: Pair<Double, Double>) = now + (SWIPE_FINGER to spot(place.first, place.second, size))
        return perform(listOf(Moment(0, with(from)), Moment(durationMs, with(to)), Moment(durationMs, now)))
    }

    /** Lifts every finger. */
    fun lift() {
        if (held.isNotEmpty()) perform(listOf(Moment(0, emptyMap())))
    }

    private fun size() = service.getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds

    private fun spot(x: Double, y: Double, size: Rect) =
        Spot((x * (size.width() - 1)).toInt(), (y * (size.height() - 1)).toInt())

    private fun perform(moments: List<Moment>): Boolean {
        val live = moments.map { moment ->
            lost.retainAll(moment.fingers.keys)
            Moment(moment.at, moment.fingers - lost)
        }
        val now = SystemClock.uptimeMillis()
        val strokes = strokes(held.mapValues { it.value.spot }, held.mapValues { now - it.value.since }, now - liftedAt, live)
        // The system refuses a gesture in which nothing goes down, moves or lifts.
        if (strokes.all { it.continues && it.stay && it.path.first() == it.path.last() }) return lost.isEmpty()
        val described = strokes.associateWith(::describe)
        val gesture = GestureDescription.Builder().apply { described.values.forEach(::addStroke) }.build()
        val length = strokes.maxOf { it.end }
        val performed = dispatch(gesture, length)
        val downSince = held.mapValues { it.value.since }
        held.clear()
        if (performed) {
            for ((stroke, description) in described) {
                if (stroke.stay) held[stroke.finger] = Held(stroke.path.last(), downSince[stroke.finger]?.takeIf { stroke.continues } ?: (now + stroke.start), description)
            }
        } else {
            lost += live.last().fingers.keys
        }
        if (strokes.any { !it.stay }) liftedAt = SystemClock.uptimeMillis()
        return performed && lost.isEmpty()
    }

    private fun describe(stroke: Stroke): StrokeDescription {
        val path = Path().apply {
            stroke.path.forEachIndexed { i, spot -> if (i == 0) moveTo(spot.x.toFloat(), spot.y.toFloat()) else lineTo(spot.x.toFloat(), spot.y.toFloat()) }
        }
        val duration = stroke.end - stroke.start
        return if (stroke.continues) held.getValue(stroke.finger).stroke.continueStroke(path, stroke.start, duration, stroke.stay)
        else StrokeDescription(path, stroke.start, duration, stroke.stay)
    }

    /** Performs [gesture] and waits until it has been; false when it was refused or cancelled. */
    private fun dispatch(gesture: GestureDescription, lengthMs: Long): Boolean {
        val completed = CompletableFuture<Boolean>()
        val taken = service.dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) {
                completed.complete(true)
            }

            override fun onCancelled(gestureDescription: GestureDescription?) {
                completed.complete(false)
            }
        }, null)
        val outcome = if (!taken) "refused" else try {
            if (completed.get(lengthMs + GRACE_MS, TimeUnit.MILLISECONDS)) return true
            "cancelled"
        } catch (_: TimeoutException) {
            "not finished in time"
        }
        Log.w(TAG, "gesture $outcome")
        return false
    }

    private companion object {
        const val TAG = "Gestures"

        /** An app that is slow to take a touch holds its gesture up; the host waits five seconds for an answer. */
        const val GRACE_MS = 4_000L

        /** How long one call plays at most, however long the fingers took. */
        const val MOST_BEHIND_MS = 150L

        /** No finger of the host's has a negative id. */
        const val SWIPE_FINGER = -1
    }
}
