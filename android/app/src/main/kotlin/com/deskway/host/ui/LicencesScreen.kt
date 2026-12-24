package com.deskway.host.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.deskway.host.HostProgram
import com.deskway.host.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The licences of the app's own libraries, then those the host program carries. */
@Composable
fun LicencesScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    val lines by produceState(emptyList<String>()) {
        value = withContext(Dispatchers.IO) {
            val app = context.assets.open("app-notices.txt").bufferedReader().use { it.readText() }
            (app + HostProgram.licences(context)).lines()
        }
    }
    BackHandler(onBack = onBack)
    Surface(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.safeDrawingPadding(), contentPadding = PaddingValues(24.dp)) {
            item { Text(stringResource(R.string.licences), style = MaterialTheme.typography.headlineSmall) }
            items(lines) { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
    }
}
