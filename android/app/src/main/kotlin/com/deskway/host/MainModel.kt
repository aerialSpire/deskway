package com.deskway.host

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What the app's screens start and must hear the end of: a turned phone or another theme builds
 * the activity and its screens anew while a sign-in goes on.
 */
class MainModel(private val app: Application) : AndroidViewModel(app) {
    /** Whether this phone has signed in, as the host's own file said at the last [check]. */
    var enrolled by mutableStateOf(HostProgram.enrolled(app))
        private set
    var signingIn by mutableStateOf(false)
        private set
    var signInError by mutableStateOf<String?>(null)
        private set
    // Only a new sign-in asks. Reopening an enrolled phone keeps the saved choice.
    data class AccessRequest(val server: String, val user: String, val failed: Boolean = false)
    var accessRequest by mutableStateOf<AccessRequest?>(null)
        private set

    fun answerAccess(allow: Boolean) {
        val request = accessRequest ?: return
        if (signingIn) return
        signingIn = true
        viewModelScope.launch {
            // The host must read the person's choice on its first start.
            val confirmed = try {
                withContext(Dispatchers.IO) {
                    // An unsuccessful attempt may already have changed the file.
                    (!allow && HostProgram.remoteAccess(app) == false) || HostProgram.setRemoteAccess(app, allow)
                }
            } finally {
                signingIn = false
            }
            if (accessRequest !== request) return@launch
            accessRequest = if (confirmed) null else request.copy(failed = true)
            if (confirmed) HostService.start(app)
        }
    }

    fun check() {
        enrolled = HostProgram.enrolled(app)
        if (!enrolled) accessRequest = null
    }

    /**
     * Signs this phone in to the person's own Deyrion server through the host program's `enroll`
     * (the same sign-in as every other host), with the password on its standard input.
     */
    fun signIn(server: String, user: String, password: String, name: String) {
        if (signingIn) return
        signingIn = true
        signInError = null
        viewModelScope.launch {
            val account = AccessRequest(server.trim(), user.trim())
            val args = listOf("enroll", "--server", account.server, "--user", account.user, "--name", name.trim())
            val result = withContext(Dispatchers.IO) { HostProgram.run(app, args, password) }
            signingIn = false
            if (result.code == 0) {
                accessRequest = account
            } else signInError = HostProgram.reason(result).ifEmpty { app.getString(R.string.sign_in_failed) }
            check()
        }
    }

    fun signOut() {
        HostService.stop(app)
        HostProgram.forget(app)
        check()
    }
}
