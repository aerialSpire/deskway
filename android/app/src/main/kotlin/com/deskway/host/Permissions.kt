package com.deskway.host

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/**
 * The permissions the person grants in system settings, each checked as it is now. The app only
 * opens the right settings page; the person decides there.
 */
enum class Permission {
    /** Taps, gestures, typing, navigation, screenshots and the elements on screen. */
    ACCESSIBILITY,

    /** Live viewing: the system asks each time screen capture starts. */
    PROJECTION,

    /** Reading and answering notifications. */
    NOTIFICATIONS,

    /** The status notification with its Stop button (Android 13+ asks). */
    POST_NOTIFICATIONS,

    /** Keeps the host running when the phone is idle. */
    BATTERY,
}

object Permissions {
    fun granted(context: Context, permission: Permission): Boolean = when (permission) {
        Permission.ACCESSIBILITY -> com.deskway.host.control.ControlService.instance.value != null
        Permission.PROJECTION -> com.deskway.host.capture.Projection.source.value != null
        Permission.NOTIFICATIONS -> NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
        Permission.POST_NOTIFICATIONS -> Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        Permission.BATTERY -> context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)
    }

    /** The settings page where the person grants [permission]; projection and notification posting ask in place instead. */
    fun settings(context: Context, permission: Permission): Intent? = when (permission) {
        Permission.ACCESSIBILITY -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        Permission.NOTIFICATIONS -> Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(
            Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
            ComponentName(context, com.deskway.host.control.NotificationService::class.java).flattenToString(),
        )
        Permission.BATTERY -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
        Permission.PROJECTION, Permission.POST_NOTIFICATIONS -> null
    }
}
