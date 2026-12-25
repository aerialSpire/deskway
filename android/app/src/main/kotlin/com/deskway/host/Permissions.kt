package com.deskway.host

import android.Manifest
import android.app.KeyguardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/**
 * What the person allows in a dialog or settings page of the system's. The app only opens the
 * right one; the person decides there.
 */
enum class Permission {
    /** Taps, gestures, typing, navigation, screenshots and the elements on screen. */
    ACCESSIBILITY,

    /** Live viewing: the system asks each time screen capture starts. */
    PROJECTION,

    /** Reading and answering notifications. */
    NOTIFICATIONS,

    /** The storage the phone's apps share: photos, downloads, documents. */
    FILES,

    /** The status notification with its Stop button (Android 13+ asks). */
    POST_NOTIFICATIONS,

    /** Keeps the host running when the phone is idle. */
    BATTERY,

    /** The phone's own lock: the host lights a dark screen, but only the person gets past a PIN or password. */
    SCREEN_LOCK,
}

/** Permissions as the system has them now. The others are on while their service or projection runs. */
object Permissions {
    fun readsNotifications(context: Context) = NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)

    fun reachesFiles() = Environment.isExternalStorageManager()

    fun postsNotifications(context: Context) = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun unrestrictedBattery(context: Context) =
        context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)

    /** Whether the phone opens without a PIN, pattern or password. */
    fun opensWithoutSecret(context: Context) = !context.getSystemService(KeyguardManager::class.java).isDeviceSecure

    /** The settings page where the person grants [permission]; projection has none, Android asks in place. */
    fun settings(context: Context, permission: Permission): Intent? = when (permission) {
        Permission.ACCESSIBILITY -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        Permission.NOTIFICATIONS -> Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(
            Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
            ComponentName(context, com.deskway.host.control.NotificationService::class.java).flattenToString(),
        )
        Permission.FILES -> Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}"))
        Permission.BATTERY -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
        Permission.POST_NOTIFICATIONS -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        Permission.SCREEN_LOCK -> Intent(Settings.ACTION_SECURITY_SETTINGS)
        Permission.PROJECTION -> null
    }
}
