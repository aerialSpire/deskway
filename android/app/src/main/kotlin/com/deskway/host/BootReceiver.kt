package com.deskway.host

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager

/**
 * Starts the host again after the phone restarted (and was unlocked once: the sign-in is
 * encrypted until then). The receiver is on from the host's start until the person stops it, so
 * a host that was stopped stays stopped.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED && HostProgram.remoteAccess(context) == true) HostService.start(context)
    }

    companion object {
        fun turn(context: Context, on: Boolean) = context.packageManager.setComponentEnabledSetting(
            ComponentName(context, BootReceiver::class.java),
            if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
            PackageManager.DONT_KILL_APP,
        )
    }
}
