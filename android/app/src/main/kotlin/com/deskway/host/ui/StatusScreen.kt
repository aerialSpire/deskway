package com.deskway.host.ui

import android.widget.Toast
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import com.deskway.host.HostProgram
import com.deskway.host.HostService
import com.deskway.host.HostState
import com.deskway.host.MainModel.AccessRequest
import com.deskway.host.Permission
import com.deskway.host.Permissions
import com.deskway.host.R
import com.deskway.host.capture.Projection
import com.deskway.host.control.ControlService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What [StatusPage] shows. */
data class Status(
    val host: HostState,
    /** Null until the host has said how it stands. */
    val remote: Boolean? = null,
    val control: Boolean = false,
    val live: Boolean = false,
    val notifications: Boolean = false,
    val posting: Boolean = false,
    val files: Boolean = false,
    val battery: Boolean = false,
    /** The phone opens without a PIN, pattern or password. */
    val open: Boolean = false,
)

/** What a person can do on [StatusPage]. */
class StatusActions(
    val run: (Boolean) -> Unit,
    val remote: (Boolean) -> Unit,
    val ask: (Permission) -> Unit,
    val licences: () -> Unit,
    val signOut: () -> Unit,
)

/** The host as it is now. [checked] changes whenever settings may have changed (the app came back to the front). */
@Composable
fun StatusScreen(
    checked: Int,
    accessRequest: AccessRequest?,
    onAccess: (Boolean) -> Unit,
    onAsk: (Permission) -> Unit,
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
    LaunchedEffect(accessRequest) {
        if (accessRequest == null) remote = withContext(Dispatchers.IO) { HostProgram.remoteAccess(context) }
    }
    fun setRemote(want: Boolean) {
        scope.launch {
            val confirmed = withContext(Dispatchers.IO) { HostProgram.setRemoteAccess(context, want) }
            if (confirmed) remote = want
            else Toast.makeText(context, R.string.access_failed, Toast.LENGTH_LONG).show()
        }
    }
    if (accessRequest != null) {
        AccessDialog(accessRequest, { onAccess(false) }, { onAccess(true) })
    }
    val settings = remember(checked) {
        Status(
            HostState(), notifications = Permissions.readsNotifications(context), files = Permissions.reachesFiles(),
            posting = Permissions.postsNotifications(context), battery = Permissions.unrestrictedBattery(context),
            open = Permissions.opensWithoutSecret(context),
        )
    }
    StatusPage(
        settings.copy(host = host, remote = remote, control = control != null, live = projection != null),
        StatusActions(
            run = { if (it) HostService.start(context) else HostService.stop(context) },
            remote = ::setRemote,
            ask = onAsk, licences = onLicences, signOut = onSignOut,
        ),
    )
}

@Composable
fun AccessDialog(account: AccessRequest, onDismiss: () -> Unit, onAllow: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(if (account.failed) R.string.access_failed else R.string.access_question)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.access_explanation))
                Text(stringResource(R.string.field_user) + "\n" + account.user)
                Text(stringResource(R.string.field_server) + "\n" + account.server)
                Text(stringResource(R.string.access_warning), color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.access_later)) } },
        confirmButton = { Button(onClick = onAllow) { Text(stringResource(R.string.access_allow)) } },
    )
}

/**
 * Whether the host reaches the server, the remote access switch, what the phone allows (each row one capability, with
 * the way to allow it), the licences and signing out.
 */
@Composable
fun StatusPage(status: Status, actions: StatusActions) = Page {
    Host(status.host, actions.run)
    RemoteAccess(status.remote, actions.remote)
    Card {
        Capability(R.drawable.ic_control, R.string.cap_interactive, R.string.cap_interactive_hint, status.control) {
            RowAction(R.string.action_allow, status.control) { actions.ask(Permission.ACCESSIBILITY) }
        }
        RowDivider()
        Capability(R.drawable.ic_screenshot, R.string.cap_screenshots, R.string.cap_screenshots_hint, status.control) {
            RowAction(R.string.action_allow, status.control, offers = false)
        }
        RowDivider()
        Capability(R.drawable.ic_live, R.string.cap_live, R.string.cap_live_hint, status.live) {
            RowAction(if (status.live) R.string.action_stop else R.string.action_allow, offers = status.host.running) { actions.ask(Permission.PROJECTION) }
        }
        RowDivider()
        Capability(R.drawable.ic_bell, R.string.cap_notifications, R.string.cap_notifications_hint, status.notifications) {
            RowAction(R.string.action_allow, status.notifications) { actions.ask(Permission.NOTIFICATIONS) }
        }
        RowDivider()
        Capability(R.drawable.ic_folder, R.string.cap_files, R.string.cap_files_hint, status.files) {
            RowAction(R.string.action_allow, status.files) { actions.ask(Permission.FILES) }
        }
    }
    Card {
        Capability(R.drawable.ic_status_line, R.string.bg_notification, R.string.bg_notification_hint, status.posting) {
            RowAction(R.string.action_allow, status.posting) { actions.ask(Permission.POST_NOTIFICATIONS) }
        }
        RowDivider()
        Capability(R.drawable.ic_battery, R.string.bg_battery, R.string.bg_battery_hint, status.battery) {
            RowAction(R.string.action_allow, status.battery) { actions.ask(Permission.BATTERY) }
        }
        RowDivider()
        Capability(R.drawable.ic_lock, R.string.bg_unlocked, R.string.bg_unlocked_hint, status.open) {
            RowAction(R.string.action_change, status.open) { actions.ask(Permission.SCREEN_LOCK) }
        }
    }
    Card {
        CardRow(R.drawable.ic_licences, stringResource(R.string.licences), modifier = Modifier.clickable(role = Role.Button, onClick = actions.licences)) {
            Icon(painterResource(R.drawable.ic_forward), null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
        RowDivider()
        CardRow(R.drawable.ic_sign_out, stringResource(R.string.action_sign_out), modifier = Modifier.clickable(role = Role.Button, onClick = actions.signOut))
    }
}

/** The host itself: how it is, and the one button that starts or stops it. */
@Composable
private fun Host(host: HostState, onRun: (Boolean) -> Unit) = Card {
    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(16.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Mark(64.dp)
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.app_name), style = MaterialTheme.typography.titleLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val color = if (host.online) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.outline
                    // In the middle of the first line.
                    Box(Modifier.padding(top = 5.5.dp).size(10.dp).background(color, CircleShape))
                    Text(
                        when {
                            !host.running -> stringResource(R.string.status_stopped)
                            host.online -> stringResource(R.string.status_online)
                            else -> host.problem ?: stringResource(R.string.status_connecting)
                        },
                        // Room for the longest state in every language, so that the rows below stay in place.
                        Modifier.weight(1f), MaterialTheme.colorScheme.onSurfaceVariant, minLines = 2, maxLines = 4,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
        }
        val button = Modifier.fillMaxWidth().height(48.dp)
        val shape = MaterialTheme.shapes.medium
        if (host.running) FilledTonalButton({ onRun(false) }, button, shape = shape) { Text(stringResource(R.string.action_stop)) }
        else Button({ onRun(true) }, button, shape = shape) { Text(stringResource(R.string.action_start)) }
    }
}

/** One capability: whether it works now, what it needs, and at its [end] the way to allow it. */
@Composable
private fun Capability(@DrawableRes icon: Int, @StringRes title: Int, @StringRes hint: Int, on: Boolean, end: @Composable () -> Unit) {
    CardRow(
        icon, stringResource(title), Modifier.semantics(mergeDescendants = true) { toggleableState = ToggleableState(on) },
        stringResource(hint), end = end,
    )
}
