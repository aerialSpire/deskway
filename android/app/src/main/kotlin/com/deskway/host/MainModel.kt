package com.deskway.host

import android.app.Application
import android.net.Uri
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
 * the activity and its screens anew while a sign-in or a copy goes on.
 */
class MainModel(private val app: Application) : AndroidViewModel(app) {
    /** Whether this phone has signed in, as the host's own file said at the last [check]. */
    var enrolled by mutableStateOf(HostProgram.enrolled(app))
        private set
    var signingIn by mutableStateOf(false)
        private set
    var signInError by mutableStateOf<String?>(null)
        private set

    /** What became of the files picked last. */
    var files by mutableStateOf<SharedFiles.Imported?>(null)
        private set

    fun check() {
        enrolled = HostProgram.enrolled(app)
    }

    /**
     * Signs this phone in to the person's own Deskway server through the host program's `enroll`
     * (the same sign-in as every other host), with the password on its standard input.
     */
    fun signIn(server: String, user: String, password: String, name: String, remote: Boolean) {
        if (signingIn) return
        signingIn = true
        signInError = null
        viewModelScope.launch {
            val args = listOf("enroll", "--server", server.trim(), "--user", user.trim(), "--name", name.trim()) +
                if (remote) listOf("--allow-remote") else emptyList()
            val result = withContext(Dispatchers.IO) { HostProgram.run(app, args, password) }
            signingIn = false
            if (result.code == 0) HostService.start(app)
            else signInError = HostProgram.reason(result).ifEmpty { app.getString(R.string.sign_in_failed) }
            check()
        }
    }

    fun signOut() {
        HostService.stop(app)
        HostProgram.forget(app)
        check()
    }

    fun addFiles(documents: List<Uri>) {
        viewModelScope.launch { files = withContext(Dispatchers.IO) { SharedFiles.import(app, documents) } }
    }
}
