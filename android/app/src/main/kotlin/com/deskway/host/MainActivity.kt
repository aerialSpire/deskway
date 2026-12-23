package com.deskway.host

import android.Manifest
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.deskway.host.capture.Projection
import com.deskway.host.ui.LicencesScreen
import com.deskway.host.ui.SignInScreen
import com.deskway.host.ui.StatusScreen

class MainActivity : ComponentActivity() {
    private val model by viewModels<MainModel>()
    private var licences by mutableStateOf(false)

    /** Bumped when the app comes back to the front: permissions are read again then. */
    private var checked by mutableIntStateOf(0)

    private val projectionConsent = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        if (result.resultCode == RESULT_OK && data != null) HostService.allowProjection(this, result.resultCode, data)
    }

    /** Whether posting notifications had been refused once when Android was asked last. */
    private var refusedBefore = true

    private val postNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        checked++
        // Neither before nor after: refused twice, so Android did not ask and only its settings help.
        if (!granted && !refusedBefore && !refusedOnce()) open(Permission.POST_NOTIFICATIONS)
    }

    private val pickFiles = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { documents ->
        if (documents.isNotEmpty()) model.addFiles(documents)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val context = LocalContext.current
            val dark = isSystemInDarkTheme()
            // The system's colours where it has them (Android 12+).
            val colors = when {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
                dark -> darkColorScheme()
                else -> lightColorScheme()
            }
            LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
                checked++
                model.check()
            }
            MaterialTheme(colorScheme = colors) {
                if (!model.enrolled) {
                    SignInScreen(deviceName(), model.signingIn, model.signInError, model::signIn)
                } else if (licences) {
                    LicencesScreen { licences = false }
                } else {
                    StatusScreen(
                        checked = checked,
                        files = model.files,
                        onAsk = ::ask,
                        onAddFiles = { pickFiles.launch(arrayOf("*/*")) },
                        onLicences = { licences = true },
                        onSignOut = model::signOut,
                    )
                }
            }
        }
    }

    /** Opens the place where the person grants [permission]. */
    private fun ask(permission: Permission) {
        when (permission) {
            Permission.PROJECTION -> {
                if (Projection.source.value != null) Projection.stop()
                else projectionConsent.launch(Projection.consent(this))
            }
            Permission.POST_NOTIFICATIONS -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                refusedBefore = refusedOnce()
                postNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            else -> open(permission)
        }
    }

    /** Android has the app explain itself between the first refusal and the second. */
    private fun refusedOnce() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)

    private fun open(permission: Permission) {
        Permissions.settings(this, permission)?.let(::startActivity)
    }

    private fun deviceName(): String = Settings.Global.getString(contentResolver, Settings.Global.DEVICE_NAME) ?: Build.MODEL
}
