package com.deskway.host.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import com.deskway.host.HostProgram
import com.deskway.host.HostService
import com.deskway.host.Permission
import com.deskway.host.Permissions
import com.deskway.host.R
import com.deskway.host.SharedFiles
import com.deskway.host.capture.Projection
import com.deskway.host.control.ControlService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The running host: whether it reaches the server, what the phone allows (each line one
 * capability, with the way to allow it), adding files, the remote access switch, the licences and
 * signing out.
 * [checked] changes whenever settings may have changed (the app came back to the front); [files]
 * is what became of the files added last.
 */
@Composable
fun StatusScreen(
    checked: Int,
    files: SharedFiles.Imported?,
    onAsk: (Permission) -> Unit,
    onAddFiles: () -> Unit,
    onLicences: () -> Unit,
    onSignOut: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val host by HostService.status.collectAsState()
    // Read so that the lines follow the services as they connect and go.
    val control by ControlService.instance.collectAsState()
    val projection by Projection.source.collectAsState()
    var remote by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(Unit) { remote = withContext(Dispatchers.IO) { HostProgram.remoteAccess(context) } }
    // Settings are read again whenever [checked] changes.
    val notifications = remember(checked) { Permissions.readsNotifications(context) }
    val posting = remember(checked) { Permissions.postsNotifications(context) }
    val battery = remember(checked) { Permissions.unrestrictedBattery(context) }

    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(stringResource(R.string.app_name), style = MaterialTheme.typography.headlineSmall)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Dot(host.online)
                Text(
                    when {
                        !host.running -> stringResource(R.string.status_stopped)
                        host.online -> stringResource(R.string.status_online)
                        else -> host.problem ?: stringResource(R.string.status_connecting)
                    },
                    // Room for the longest state in every language, so that the lines below stay in place.
                    Modifier.weight(1f), minLines = 2, maxLines = 4,
                )
                val label = @Composable { SteadyText(if (host.running) R.string.action_stop else R.string.action_start, R.string.action_stop, R.string.action_start) }
                if (host.running) OutlinedButton({ HostService.stop(context) }) { label() } else Button({ HostService.start(context) }) { label() }
            }
            HorizontalDivider()
            Capability(stringResource(R.string.cap_interactive), stringResource(R.string.cap_interactive_hint), control != null) { onAsk(Permission.ACCESSIBILITY) }
            Capability(stringResource(R.string.cap_screenshots), stringResource(R.string.cap_screenshots_hint), control != null, action = null)
            Capability(
                stringResource(R.string.cap_live), stringResource(R.string.cap_live_hint), projection != null,
                enabled = host.running, action = { onAsk(Permission.PROJECTION) },
                actionLabel = if (projection != null) R.string.action_stop else R.string.action_allow,
            )
            Capability(stringResource(R.string.cap_notifications), stringResource(R.string.cap_notifications_hint), notifications) { onAsk(Permission.NOTIFICATIONS) }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.files_title))
                    Text(
                        if (files == null) stringResource(R.string.files_hint) else listOfNotNull(
                            if (files.added > 0) stringResource(R.string.files_added, files.added) else null,
                            if (files.failed.isNotEmpty()) stringResource(R.string.files_failed, files.failed.joinToString()) else null,
                        ).joinToString("\n"),
                        color = if (files?.failed.isNullOrEmpty()) Color.Unspecified else MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                TextButton(onAddFiles) { Text(stringResource(R.string.action_add)) }
            }
            HorizontalDivider()
            Capability(stringResource(R.string.bg_notification), stringResource(R.string.bg_notification_hint), posting) { onAsk(Permission.POST_NOTIFICATIONS) }
            Capability(stringResource(R.string.bg_battery), stringResource(R.string.bg_battery_hint), battery) { onAsk(Permission.BATTERY) }
            HorizontalDivider()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.remote_access))
                    Text(stringResource(R.string.remote_access_hint), style = MaterialTheme.typography.bodySmall)
                }
                // Off and not to be touched until the host has said how it stands.
                Switch(remote == true, { want ->
                    scope.launch {
                        val result = withContext(Dispatchers.IO) { HostProgram.run(context, listOf("remote-access", if (want) "on" else "off")) }
                        if (result.code == 0) remote = want
                    }
                }, enabled = remote != null)
            }
            TextButton(onLicences) { Text(stringResource(R.string.licences)) }
            TextButton(onSignOut) { Text(stringResource(R.string.action_sign_out)) }
        }
    }
}

/** [text] in the room of the widest of [all]: a button keeps its size whichever it says. */
@Composable
private fun SteadyText(text: Int, vararg all: Int) {
    Box(contentAlignment = Alignment.Center) {
        for (other in all) Text(stringResource(other), Modifier.alpha(0f).clearAndSetSemantics {})
        Text(stringResource(text))
    }
}

/**
 * One capability: whether it works now, what it needs, and the way to allow it while it does not. The button keeps its
 * place when there is nothing to allow, so the words beside it never wrap anew.
 */
@Composable
private fun Capability(
    title: String,
    hint: String,
    on: Boolean,
    actionLabel: Int = R.string.action_allow,
    enabled: Boolean = true,
    action: (() -> Unit)?,
) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Dot(on)
        Column(Modifier.weight(1f)) {
            Text(title)
            Text(hint, style = MaterialTheme.typography.bodySmall)
        }
        if (action != null) {
            val offered = enabled && (!on || actionLabel != R.string.action_allow)
            TextButton(action, if (offered) Modifier else Modifier.alpha(0f).clearAndSetSemantics {}, enabled = offered) {
                SteadyText(actionLabel, R.string.action_allow, R.string.action_stop)
            }
        }
    }
}

@Composable
private fun Dot(on: Boolean) {
    Box(Modifier.size(10.dp).background(if (on) Color(0xFF2E7D32) else MaterialTheme.colorScheme.outline, CircleShape))
}
