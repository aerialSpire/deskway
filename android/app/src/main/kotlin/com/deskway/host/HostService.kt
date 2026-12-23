package com.deskway.host

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import com.deskway.host.bridge.AppMessage
import com.deskway.host.bridge.BridgeConnection
import com.deskway.host.bridge.BridgeListener
import androidx.core.content.IntentCompat
import com.deskway.host.capture.Projection
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach

/** What the host shows the person: whether it runs, and whether it reaches the server. */
data class HostState(val running: Boolean = false, val online: Boolean = false, val problem: String? = null)

/**
 * Runs the host program in the foreground, with a notification that says how it is and stops
 * it. A program that ends while it should run is started again after a pause that grows with
 * each failure; the program itself reconnects to the server when the network comes back.
 */
class HostService : Service() {
    @Volatile private var wanted = false
    private var worker: Thread? = null
    @Volatile private var process: Process? = null
    @Volatile private var bridge: BridgeConnection? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        // Without a projection the service no longer holds the screen-capture type.
        Projection.source.drop(1).onEach { source -> if (wanted && source == null) goForeground(projection = false) }.launchIn(scope)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopHost()
                return START_NOT_STICKY
            }
            ACTION_PROJECTION -> {
                goForeground(projection = true)
                val data = IntentCompat.getParcelableExtra(intent, EXTRA_DATA, Intent::class.java)
                if (data != null) Projection.grant(this, intent.getIntExtra(EXTRA_RESULT, 0), data)
            }
            else -> goForeground(projection = Projection.source.value != null)
        }
        startHost()
        return START_STICKY
    }

    private fun goForeground(projection: Boolean) {
        val types = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
            (if (projection) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0)
        startForeground(NOTIFICATION_ID, notification(state.value), types)
    }

    @Synchronized
    private fun startHost() {
        if (wanted) return
        wanted = true
        state.value = HostState(running = true)
        worker = Thread(::runHost, "host").also { it.start() }
    }

    private fun runHost() {
        var failures = 0
        while (wanted) {
            val started = SystemClock.elapsedRealtime()
            try {
                runOnce()
            } catch (e: Exception) {
                // A bridge that breaks (closed, or a line it cannot read) ends this run only.
                Log.w(TAG, "host program", e)
            }
            if (!wanted) break
            failures = if (SystemClock.elapsedRealtime() - started > HEALTHY_MS) 1 else failures + 1
            update(HostState(running = true, online = false, problem = getString(R.string.status_restarting)))
            try {
                Thread.sleep(minOf(MAX_BACKOFF_MS, BACKOFF_MS shl minOf(failures, 6)))
            } catch (_: InterruptedException) {
                break
            }
        }
    }

    /** One run of the program, from start to end. */
    private fun runOnce() {
        BridgeListener().use { listener ->
            val program = HostProgram.start(this, emptyList(), listener.name)
            process = program
            HostProgram.log(program)
            // The program may end without connecting: then the wait for it must end too.
            Thread { program.waitFor(); listener.unblock() }.apply { isDaemon = true }.start()
            try {
                listener.accept().use { connection ->
                    connection.handshake()
                    bridge = connection
                    val session = HostSession(this, connection, Projection.source) { status ->
                        update(HostState(running = true, online = status.online, problem = status.problem))
                    }
                    try {
                        while (true) session.handle(connection.receive() ?: break)
                    } finally {
                        bridge = null
                        session.close()
                    }
                }
            } finally {
                if (!program.waitFor(STOP_WAIT_S, TimeUnit.SECONDS)) program.destroy()
                process = null
            }
        }
    }

    private fun stopHost() {
        wanted = false
        // Asked to stop, the program ends on its own; the wait in runOnce ends it otherwise.
        bridge?.let { connection ->
            try {
                connection.send(AppMessage.Stop)
            } catch (_: IOException) {
                process?.destroy()
            }
        } ?: process?.destroy()
        worker?.interrupt()
        Projection.stop()
        state.value = HostState()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun update(next: HostState) {
        if (!wanted) return
        state.value = next
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(next))
    }

    private fun notification(state: HostState): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.channel_status), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, HostService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        val text = when {
            state.online -> getString(R.string.status_online)
            state.problem != null -> state.problem
            else -> getString(R.string.status_connecting)
        }
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_status)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, getString(R.string.action_stop), stop).build())
            .build()
    }

    override fun onDestroy() {
        if (wanted) stopHost()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "HostService"
        private const val CHANNEL = "status"
        private const val NOTIFICATION_ID = 1
        private const val ACTION_STOP = "com.deskway.host.STOP"
        private const val ACTION_PROJECTION = "com.deskway.host.PROJECTION"
        private const val EXTRA_RESULT = "result"
        private const val EXTRA_DATA = "data"
        private const val STOP_WAIT_S = 3L
        private const val BACKOFF_MS = 500L
        private const val MAX_BACKOFF_MS = 30_000L
        /** A run this long was not a failure to start: the next pause starts short again. */
        private const val HEALTHY_MS = 60_000L

        private val state = MutableStateFlow(HostState())
        val status: StateFlow<HostState> = state.asStateFlow()

        fun start(context: Context) {
            context.startForegroundService(Intent(context, HostService::class.java))
        }

        fun stop(context: Context) {
            context.startService(Intent(context, HostService::class.java).setAction(ACTION_STOP))
        }

        /** Hands the person's screen-capture consent to the service, which must hold it in the foreground. */
        fun allowProjection(context: Context, resultCode: Int, data: Intent) {
            context.startForegroundService(
                Intent(context, HostService::class.java).setAction(ACTION_PROJECTION)
                    .putExtra(EXTRA_RESULT, resultCode).putExtra(EXTRA_DATA, data),
            )
        }
    }
}
