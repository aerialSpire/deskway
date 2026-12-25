package com.deskway.host

import android.Manifest
import android.app.AppOpsManager
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Resources
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.StatFs
import com.deskway.host.bridge.DeviceStatus
import com.deskway.host.bridge.Form
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** A tablet is at least this wide on its shorter side, as Android's own layouts have it. */
private const val TABLET_DP = 600

fun deviceForm(): Form = if (Resources.getSystem().configuration.smallestScreenWidthDp >= TABLET_DP) Form.TABLET else Form.PHONE

/** The phone's own state as it is now, for the account and its AI clients. */
fun deviceStatus(context: Context): DeviceStatus {
    // The battery's broadcast is sticky: asking without a receiver gives the last one.
    val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    fun of(extra: String) = battery?.getIntExtra(extra, 0) ?: 0
    val scale = of(BatteryManager.EXTRA_SCALE)
    val present = scale > 0 && battery?.getBooleanExtra(BatteryManager.EXTRA_PRESENT, true) == true
    val storage = StatFs(Environment.getDataDirectory().path)
    return DeviceStatus(
        android = Build.VERSION.RELEASE,
        battery = if (present) of(BatteryManager.EXTRA_LEVEL) * 100 / scale else null,
        pluggedIn = of(BatteryManager.EXTRA_PLUGGED) != 0,
        storageFree = storage.availableBytes,
        storageTotal = storage.totalBytes,
    )
}

/** Whether the person allows the phone's files, read again whenever that changes in the system's settings. */
class FilesAccess(context: Context) : AutoCloseable {
    private val state = MutableStateFlow(Permissions.reachesFiles())
    val allowed: StateFlow<Boolean> = state.asStateFlow()

    private val ops = context.getSystemService(AppOpsManager::class.java)
    private val listener = AppOpsManager.OnOpChangedListener { _, _ -> state.value = Permissions.reachesFiles() }

    init {
        AppOpsManager.permissionToOp(Manifest.permission.MANAGE_EXTERNAL_STORAGE)?.let { ops.startWatchingMode(it, context.packageName, listener) }
    }

    override fun close() = ops.stopWatchingMode(listener)
}

private fun locked(context: Context) = context.getSystemService(KeyguardManager::class.java).isKeyguardLocked

/** Whether the lock screen is up, read again whenever the screen turns on or off or is unlocked. */
class LockScreen(private val context: Context) : AutoCloseable {
    private val state = MutableStateFlow(locked(context))
    val locked: StateFlow<Boolean> = state.asStateFlow()

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            state.value = locked(context)
        }
    }

    init {
        // Broadcasts only the system may send need no exported flag.
        context.registerReceiver(receiver, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_USER_PRESENT)
        })
    }

    override fun close() = context.unregisterReceiver(receiver)
}
