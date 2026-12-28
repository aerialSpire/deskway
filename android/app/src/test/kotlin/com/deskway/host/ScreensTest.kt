package com.deskway.host

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.deskway.host.ui.AccessDialog
import com.deskway.host.ui.DeskwayTheme
import com.deskway.host.ui.LicencesPage
import com.deskway.host.ui.SignInScreen
import com.deskway.host.ui.Status
import com.deskway.host.ui.StatusActions
import com.deskway.host.ui.StatusPage
import java.io.File
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The app's screens on a narrow phone, tall enough for all of them, in every language: a state changes words and
 * colours, and moves nothing. What was drawn is in build/screens, to look at.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h1100dp-xhdpi")
class ScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()
    private var language by mutableStateOf("en")
    private var dark by mutableStateOf(false)

    private fun translated(context: Context): Context =
        context.createConfigurationContext(Configuration(context.resources.configuration).apply { setLocale(Locale.forLanguageTag(language)) })

    @Composable
    private fun Phone(content: @Composable () -> Unit) {
        val local = translated(LocalContext.current)
        CompositionLocalProvider(LocalConfiguration provides local.resources.configuration, LocalResources provides local.resources) {
            key(language) { DeskwayTheme(dark, content) }
        }
    }

    private fun all(): List<SemanticsNode> {
        fun under(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::under)
        compose.waitForIdle()
        return under(compose.onRoot(useUnmergedTree = true).fetchSemanticsNode())
    }

    /** Every text with its place and size, without those in [skip]: the words that are the state. */
    private fun places(skip: Set<String>) = all().mapNotNull { node ->
        val text = node.config.getOrNull(SemanticsProperties.Text)?.joinToString()
        if (text != null && text !in skip) "$text at ${node.positionInRoot}, ${node.size}" else null
    }

    private fun words(vararg ids: Int): Set<String> {
        val local = translated(RuntimeEnvironment.getApplication())
        return ids.map(local::getString).toSet()
    }

    private fun picture(name: String) {
        val file = File("build/screens/$name-$language${if (dark) "-dark" else ""}.png").apply { parentFile!!.mkdirs() }
        compose.waitForIdle()
        val window = compose.activity.window.decorView
        val drawn = Bitmap.createBitmap(window.width, window.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { window.draw(Canvas(drawn)) }
        file.outputStream().use { drawn.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun noStateOfTheHostOrThePhoneMovesTheStatusPage() {
        val off = Status(HostState())
        val connecting = off.copy(host = HostState(running = true), remote = true)
        val on = Status(HostState(running = true, online = true), true, control = true, live = true, notifications = true, files = true, posting = true, battery = true, open = true)
        var shown by mutableStateOf(off)
        compose.setContent { Phone { StatusPage(shown, StatusActions({}, {}, {}, {}, {})) } }
        for (tag in LANGUAGES) {
            language = tag
            val states = words(R.string.status_stopped, R.string.status_connecting, R.string.status_online, R.string.action_start, R.string.action_stop, R.string.action_allow, R.string.action_change)
            shown = off
            val before = places(states)
            assertTrue("$tag: the page's rows", before.size > 15)
            picture("status-stopped")
            for (state in listOf(connecting, on)) {
                shown = state
                assertEquals("$tag: $state", before, places(states))
            }
            picture("status-online")
        }
        dark = true
        picture("status-online")
    }

    @Test
    fun signingInMovesNothing() {
        var busy by mutableStateOf(false)
        compose.setContent { Phone { SignInScreen("Phone", busy, null) { _, _, _, _ -> } } }
        for (tag in LANGUAGES) {
            language = tag
            busy = false
            val action = words(R.string.action_sign_in)
            val before = places(action)
            assertEquals("$tag: the fields", 4, all().count { SemanticsActions.SetText in it.config })
            compose.onNode(isToggleable()).assertDoesNotExist()
            picture("sign-in")
            busy = true
            assertEquals(tag, before, places(action))
        }
        dark = true
        picture("sign-in")
    }

    @Test
    fun remoteAccessRequiresAnExplicitChoiceAfterSignIn() {
        var account by mutableStateOf(MainModel.AccessRequest("https://desk.example", "me"))
        val choices = mutableListOf<Boolean>()
        compose.setContent { Phone { AccessDialog(account, { choices.add(false) }, { choices.add(true) }) } }
        for (tag in LANGUAGES) {
            language = tag
            account = account.copy(failed = false)
            compose.onNodeWithText(words(R.string.access_question).single()).assertExists()
            compose.onNodeWithText(words(R.string.field_user).single() + "\n" + account.user).assertExists()
            compose.onNodeWithText(words(R.string.field_server).single() + "\n" + account.server).assertExists()
            compose.onNodeWithText(words(R.string.access_warning).single()).assertExists()
            choices.clear()
            compose.onNodeWithText(words(R.string.access_later).single()).performClick()
            compose.onNodeWithText(words(R.string.access_allow).single()).performClick()
            account = account.copy(failed = true)
            compose.onNodeWithText(words(R.string.access_failed).single()).assertExists()
            compose.onNodeWithText(words(R.string.access_allow).single()).performClick()
            compose.onNodeWithText(words(R.string.access_later).single()).performClick()
            compose.waitForIdle()
            assertEquals(tag, listOf(false, true, true, false), choices)
        }
    }

    @Test
    @Config(qualifiers = "w800dp-h360dp-land-xhdpi")
    fun aWideScreenKeepsAPageInItsMiddle() {
        var shown by mutableStateOf<@Composable () -> Unit>({ SignInScreen("Phone", false, null) { _, _, _, _ -> } })
        compose.setContent { Phone { shown() } }
        picture("wide-sign-in")
        val field = all().first { SemanticsActions.SetText in it.config }.boundsInRoot
        assertEquals(compose.activity.window.decorView.width - field.right, field.left, 1f)
        shown = { StatusPage(Status(HostState(running = true, online = true), true), StatusActions({}, {}, {}, {}, {})) }
        picture("wide-status")
        shown = { LicencesPage(List(40) { "A library, its version and its licence, line $it" }) {} }
        picture("wide-licences")
    }

    private companion object {
        val LANGUAGES = listOf("en", "zh-CN", "zh-TW", "ja", "de", "es", "pt")
    }
}
