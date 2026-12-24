package com.deskway.host.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Deskway's own colours, as the web client's tokens (web/static/styles) have them. `tertiary` is
// its "ok" green, and `surfaceContainer` the raised card on the page's `background`.
private val Light = lightColorScheme(
    primary = Color(0xFF2563EB), onPrimary = Color.White,
    primaryContainer = Color(0xFFE3EBFD), onPrimaryContainer = Color(0xFF1D4FBF),
    secondaryContainer = Color(0xFFE3EBFD), onSecondaryContainer = Color(0xFF1D4FBF),
    tertiary = Color(0xFF2F7D5B), onTertiary = Color.White,
    error = Color(0xFF9A3B2E), onError = Color.White,
    background = Color(0xFFF6F7F8), onBackground = Color(0xFF272B30),
    surface = Color(0xFFF6F7F8), onSurface = Color(0xFF272B30), onSurfaceVariant = Color(0xFF5C636B),
    surfaceContainer = Color.White, surfaceContainerHighest = Color(0xFFE9ECEF),
    outline = Color(0xFF8A929B), outlineVariant = Color(0xFFE6E8EB),
)
private val Dark = darkColorScheme(
    primary = Color(0xFF8BADFF), onPrimary = Color(0xFF162238),
    primaryContainer = Color(0xFF3A4766), onPrimaryContainer = Color(0xFFC9D8FF),
    secondaryContainer = Color(0xFF3A4766), onSecondaryContainer = Color(0xFFC9D8FF),
    tertiary = Color(0xFF71CEA3), onTertiary = Color(0xFF12281E),
    error = Color(0xFFFFA99C), onError = Color(0xFF3B1510),
    background = Color(0xFF22262B), onBackground = Color(0xFFF1F3F6),
    surface = Color(0xFF22262B), onSurface = Color(0xFFF1F3F6), onSurfaceVariant = Color(0xFFB9C1CB),
    surfaceContainer = Color(0xFF2E333A), surfaceContainerHighest = Color(0xFF3D434B),
    outline = Color(0xFF8D96A1), outlineVariant = Color(0xFF3F454D),
)

// Words break where their language breaks them: German's between their parts, Japanese's not before a last syllable.
private val Words = TextStyle(hyphens = Hyphens.Auto, lineBreak = LineBreak.Heading)

private val Type = Typography(
    headlineSmall = Words.copy(fontSize = 22.sp, lineHeight = 30.sp, fontWeight = FontWeight.SemiBold),
    titleLarge = TextStyle(fontSize = 20.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold),
    bodyLarge = Words.copy(fontSize = 16.sp, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontSize = 15.sp, lineHeight = 21.sp),
    bodySmall = Words.copy(fontSize = 13.sp, lineHeight = 18.sp, lineBreak = LineBreak.Paragraph),
    labelLarge = TextStyle(fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium),
)

private val Corners = Shapes(small = RoundedCornerShape(12.dp), medium = RoundedCornerShape(14.dp), large = RoundedCornerShape(20.dp))

@Composable
fun DeskwayTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(if (dark) Dark else Light, shapes = Corners, typography = Type, content = content)
}
