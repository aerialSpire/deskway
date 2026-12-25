package com.deskway.host

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.deskway.host.bridge.AppEntry
import com.deskway.host.bridge.AppMessage
import com.deskway.host.bridge.BridgeConnection
import com.deskway.host.bridge.Failure
import com.deskway.host.bridge.HostMessage
import com.deskway.host.capture.LiveVideo
import com.deskway.host.capture.ScreenSize
import com.deskway.host.capture.ScreenSource
import com.deskway.host.control.ControlService
import com.deskway.host.control.InputQueue
import com.deskway.host.control.NotificationService
import com.deskway.host.control.Still
import java.io.IOException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch

/**
 * Carries out on the phone what the host program asks over one bridge connection, and reports
 * the permissions in effect and the lock screen as they change. The phone is kept awake for it,
 * and what needs its screen lights it first ([Awake]). Input runs in order
 * ([InputQueue]) with whatever acts on the phone; what only reads runs beside it, stills on a
 * thread of their own because Android makes them wait.
 *
 * [screen] is the screen source in effect (the projection, while allowed) for [LiveVideo].
 */
class HostSession(
    private val context: Context,
    private val bridge: BridgeConnection,
    screen: StateFlow<ScreenSource?>,
    private val onStatus: (HostMessage.Status) -> Unit,
) {
    private val queries: ExecutorService = Executors.newSingleThreadExecutor()
    private val stills: ExecutorService = Executors.newSingleThreadExecutor()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val awake = Awake(context)
    private val input = InputQueue(::control, awake::use, ::inputDone)
    private val video = LiveVideo(screen, scope, ::send)
    private val screenSize = ScreenSize(context)
    private val lockScreen = LockScreen(context)
    private val files = FilesAccess(context)

    init {
        combine(ControlService.instance, screen, NotificationService.instance, screenSize.size, lockScreen.locked) { control, source, listener, size, locked ->
            AppMessage.State(control != null, source != null, listener != null, files = false, locked, size.width, size.height)
        }.combine(files.allowed) { state, allowed -> state.copy(files = allowed) }.distinctUntilChanged().onEach(::send).launchIn(scope)
    }

    private fun send(message: AppMessage) {
        try {
            bridge.send(message)
        } catch (e: IOException) {
            Log.w(TAG, "bridge closed", e)
        }
    }

    fun handle(message: HostMessage) {
        when (message) {
            is HostMessage.Hello -> Unit
            is HostMessage.Status -> {
                awake.connected(message.inUse)
                onStatus(message)
            }
            is HostMessage.VideoStart -> {
                awake.watched(true)
                video.start(message)
            }
            HostMessage.VideoStop -> {
                video.stop()
                awake.watched(false)
            }
            HostMessage.Keyframe -> video.keyframe()
            is HostMessage.Bitrate -> video.bitrate(message.bps)
            is HostMessage.NetworkBehind -> video.behind(message.behind)
            is HostMessage.Snapshot -> stills.answer(message.id) {
                if (message.wake) awake.use()
                when (val still = control()?.screenshots?.take(message.max)) {
                    null -> null
                    is Still.Shot -> AppMessage.Snapshot(message.id, still.width, still.height, still.jpeg)
                    is Still.None -> AppMessage.Failed(message.id, still.why)
                }
            }
            is HostMessage.Input -> input.add(message)
            is HostMessage.Tree -> queries.answer(message.id) {
                awake.use()
                control()?.elements?.read()?.let { AppMessage.Tree(message.id, it.number, it.nodes) }
            }
            is HostMessage.Act -> act(message.id) {
                awake.use()
                val control = control()
                if (control == null) Failure.UNAVAILABLE else control.elements.act(message.tree, message.node, message.action, message.value)
            }
            is HostMessage.Front -> queries.answer(message.id) { control()?.let { AppMessage.Front(message.id, it.front()) } }
            is HostMessage.Clipboard -> act(message.id) { setClipboard(message.text) }
            is HostMessage.Apps -> queries.answer(message.id) { AppMessage.Apps(message.id, apps()) }
            is HostMessage.Launch -> act(message.id) { launch(message.pkg) }
            is HostMessage.Notifications -> queries.answer(message.id) { NotificationService.instance.value?.let { AppMessage.Notifications(message.id, it.list()) } }
            is HostMessage.Reply -> onNotification(message.id) { it.reply(message.key, message.text) }
            is HostMessage.Dismiss -> onNotification(message.id) { it.dismiss(message.key) }
            is HostMessage.Device -> queries.answer(message.id) { AppMessage.Device(message.id, deviceStatus(context)) }
        }
    }

    private fun control(): ControlService? = ControlService.instance.value

    /** Answers request [id] with what [read] gives, beside the input. */
    private fun ExecutorService.answer(id: String, read: () -> AppMessage?) = execute { reply(id, read) }

    /** Does what request [id] asks after the input before it, and answers that it is done or why it is not. */
    private fun act(id: String, act: () -> Failure?) = input.after {
        reply(id) { act()?.let { AppMessage.Failed(id, it) } ?: AppMessage.Done(id) }
    }

    /** Request [id] on a notification, which [answer] carries out or says it could not. */
    private fun onNotification(id: String, answer: (NotificationService) -> Boolean) = act(id) {
        val listener = NotificationService.instance.value
        when {
            listener == null -> Failure.UNAVAILABLE
            answer(listener) -> null
            else -> Failure.FAILED
        }
    }

    /** Sends the [answer] to request [id]; none means the permission it needs is off. */
    private fun reply(id: String, answer: () -> AppMessage?) = send(
        try {
            answer() ?: AppMessage.Failed(id, Failure.UNAVAILABLE)
        } catch (e: Exception) {
            // Other apps' services answer with whatever exception they like; a request must be answered.
            if (e is InterruptedException) Thread.currentThread().interrupt()
            Log.w(TAG, "request $id", e)
            AppMessage.Failed(id, Failure.FAILED)
        },
    )

    /** Says that input was carried out once the app in front had a moment to take it in. */
    private fun inputDone(id: String, why: Failure?) {
        if (why != null) return send(AppMessage.Failed(id, why))
        scope.launch {
            delay(SETTLE_MS)
            send(AppMessage.Done(id))
        }
    }

    private fun apps(): List<AppEntry> {
        val pm = context.packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return pm.queryIntentActivities(launcher, 0)
            .map { AppEntry(it.activityInfo.packageName, it.loadLabel(pm).toString()) }
            .distinctBy { it.pkg }
            .sortedBy { it.label.lowercase() }
    }

    /** Android lets any app put text on the clipboard; only reading it is kept from the background. */
    private fun setClipboard(text: String): Failure? {
        val set = FutureTask { context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Deskway", text)) }
        Handler(Looper.getMainLooper()).post(set)
        set.get(CLIPBOARD_WAIT_S, TimeUnit.SECONDS)
        return null
    }

    private fun launch(pkg: String): Failure? {
        val control = control() ?: return Failure.UNAVAILABLE
        awake.use()
        control.launch(context.packageManager.getLaunchIntentForPackage(pkg) ?: return Failure.FAILED)
        return null
    }

    /** Stops video and everything queued, and lifts what is held down, whichever of it fails to end. */
    fun close() {
        scope.cancel()
        val steps = listOf<() -> Unit>(screenSize::close, lockScreen::close, files::close, video::stop, input::close, awake::close, { queries.shutdownNow() }, { stills.shutdownNow() })
        for (step in steps) {
            try {
                step()
            } catch (e: Exception) {
                Log.w(TAG, "closing", e)
            }
        }
    }

    private companion object {
        const val TAG = "HostSession"
        const val SETTLE_MS = 250L
        const val CLIPBOARD_WAIT_S = 5L
    }
}
