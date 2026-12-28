package com.deskway.host.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.deskway.host.R

/** A page that scrolls, keeps clear of the system's bars and the keyboard, and stays readable on a wide screen. */
@Composable
fun Page(scroll: ScrollState = rememberScrollState(), content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxSize()) {
        Box(Modifier.safeDrawingPadding().imePadding().verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp), content = content,
            )
        }
    }
}

/** The app's icon as launchers show it: the middle 72 of its 108 dp. */
@Composable
fun Mark(size: Dp) {
    Box(Modifier.size(size).clip(RoundedCornerShape(size * 0.225f)), contentAlignment = Alignment.Center) {
        for (layer in listOf(R.drawable.ic_launcher_ground, R.drawable.ic_launcher_mark)) {
            Image(painterResource(layer), null, Modifier.requiredSize(size * 1.5f))
        }
    }
}

/** Rows that belong together. */
@Composable
fun Card(content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), MaterialTheme.shapes.large, MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.padding(vertical = 4.dp), content = content)
    }
}

/** Between two rows of a card, from where their words start. */
@Composable
fun RowDivider() = HorizontalDivider(Modifier.padding(start = 72.dp), color = MaterialTheme.colorScheme.outlineVariant)

/**
 * One line of a card: what it is about, in a picture and a title, and what can be done at its end. The [hint] has all the
 * width under them, so that a long word on a button leaves the long words of a hint their room.
 */
@Composable
fun CardRow(
    @DrawableRes icon: Int,
    title: String,
    modifier: Modifier = Modifier,
    hint: String? = null,
    hintColor: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    end: @Composable () -> Unit = {},
) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.size(40.dp).background(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.shapes.small), Alignment.Center) {
            Icon(painterResource(icon), null, Modifier.size(24.dp), MaterialTheme.colorScheme.onPrimaryContainer)
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Row(Modifier.heightIn(min = 40.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                // A switch and a button are taller to touch than they look, which must not make the line taller.
                CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 40.dp, end)
            }
            hint?.let { Text(it, color = hintColor, style = MaterialTheme.typography.bodySmall) }
        }
    }
}

/** Whether the account's other devices may connect; null while that is not known. */
@Composable
fun RemoteAccess(on: Boolean?, onChange: (Boolean) -> Unit) = Card {
    val title = stringResource(R.string.remote_access)
    CardRow(R.drawable.ic_remote, title, hint = stringResource(R.string.remote_access_hint)) {
        Switch(on == true, onChange, modifier = Modifier.semantics { contentDescription = title }, enabled = on != null)
    }
}

/**
 * The button at the end of a row, or a check where there is nothing to do; neither when the row [offers] none. Whatever
 * it says, it takes the room of the wider of Allow and Stop, so that the title beside it never wraps anew.
 */
@Composable
fun RowAction(@StringRes label: Int, done: Boolean = false, offers: Boolean = true, onClick: () -> Unit = {}) {
    val shown = offers && !done
    Box(contentAlignment = Alignment.Center) {
        FilledTonalButton(
            onClick, if (shown) Modifier else Modifier.alpha(0f).clearAndSetSemantics {}, enabled = shown,
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 0.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                for (other in listOf(R.string.action_allow, R.string.action_stop)) {
                    Text(stringResource(other), Modifier.alpha(0f).clearAndSetSemantics {}, maxLines = 1)
                }
                Text(stringResource(label), maxLines = 1)
            }
        }
        if (done) Icon(painterResource(R.drawable.ic_check), null, Modifier.size(24.dp), MaterialTheme.colorScheme.tertiary)
    }
}
