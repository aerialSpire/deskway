package com.deskway.host.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.deskway.host.R

/** Asks for what signing in needs; [busy] while it goes on, [error] says why the last one failed. */
@Composable
fun SignInScreen(
    defaultName: String,
    busy: Boolean,
    error: String?,
    onSignIn: (server: String, user: String, password: String, name: String, remote: Boolean) -> Unit,
) {
    var server by rememberSaveable { mutableStateOf("") }
    var user by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var shown by remember { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf(defaultName) }
    var remote by rememberSaveable { mutableStateOf(true) }
    val focus = LocalFocusManager.current
    val scroll = rememberScrollState()
    val ready = !busy && server.isNotBlank() && user.isNotBlank() && password.isNotEmpty()
    val signIn = {
        focus.clearFocus()
        onSignIn(server, user, password, name, remote)
    }
    // The error stands under everything else, so that it moves nothing when it appears.
    LaunchedEffect(error) { if (error != null) scroll.animateScrollTo(scroll.maxValue) }

    Page(scroll) {
        Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
            Mark(80.dp)
            Text(stringResource(R.string.sign_in_title), style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
        }
        Field(R.drawable.ic_server, R.string.field_server, server, { server = it }, KeyboardType.Uri)
        Field(R.drawable.ic_person, R.string.field_user, user, { user = it }, KeyboardType.Email, Modifier.semantics { contentType = ContentType.Username })
        Field(
            R.drawable.ic_lock, R.string.field_password, password, { password = it }, KeyboardType.Password,
            Modifier.semantics { contentType = ContentType.Password },
            hidden = !shown,
            end = {
                IconButton({ shown = !shown }) {
                    Icon(
                        painterResource(if (shown) R.drawable.ic_eye_off else R.drawable.ic_eye),
                        stringResource(if (shown) R.string.password_hide else R.string.password_show), Modifier.size(24.dp),
                    )
                }
            },
        )
        Field(R.drawable.ic_phone, R.string.field_name, name, { name = it }, KeyboardType.Text, last = { if (ready) signIn() else focus.clearFocus() })
        RemoteAccess(remote) { remote = it }
        Button(signIn, Modifier.fillMaxWidth().height(52.dp), enabled = ready, shape = MaterialTheme.shapes.medium) {
            if (busy) CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.5.dp)
            else Text(stringResource(R.string.action_sign_in), style = MaterialTheme.typography.bodyLarge)
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
    }
}

/** One thing to fill in. The keyboard's own button goes on to the next, or carries out [last] on the last one. */
@Composable
private fun Field(
    @DrawableRes icon: Int,
    @StringRes label: Int,
    value: String,
    onChange: (String) -> Unit,
    keyboard: KeyboardType,
    modifier: Modifier = Modifier,
    hidden: Boolean = false,
    end: (@Composable () -> Unit)? = null,
    last: (() -> Unit)? = null,
) {
    OutlinedTextField(
        value, onChange, modifier.fillMaxWidth(), label = { Text(stringResource(label)) }, singleLine = true,
        leadingIcon = { Icon(painterResource(icon), null, Modifier.size(24.dp)) }, trailingIcon = end,
        visualTransformation = if (hidden) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard, imeAction = if (last == null) ImeAction.Next else ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { last?.invoke() }),
        shape = MaterialTheme.shapes.medium,
    )
}
