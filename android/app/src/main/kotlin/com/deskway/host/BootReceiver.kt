package com.deskway.host

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager

/**
 * Starts the host again after the phone restarted (and was unlocked once: the sign-in is
 * encrypted until then) and after an update of the app, which ends it. The receiver is on from the host's start until the person stops it, so
 * a host that was stopped stays stopped.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action in STARTS && HostProgram.remoteAccess(context) == true) HostService.start(context)
    }

    companion object {
        private val STARTS = setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)

        fun turn(context: Context, on: Boolean) = context.packageManager.setComponentEnabledSetting(
            ComponentName(context, BootReceiver::class.java),
            if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
            PackageManager.DONT_KILL_APP,
        )
    }
}
