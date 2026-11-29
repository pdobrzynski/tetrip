package com.tetrip.testapp

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color

// The docs site's palette (moblight-docs/site/src/index.css): the logo's blue and
// orange on the neutral greys of the Chrome window frame. Errors keep Material's
// red so they never read as the brand orange.

private val Light = lightColorScheme(
    primary = Color(0xFF2596BE),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFD4EDF6),
    onPrimaryContainer = Color(0xFF0D4A60),
    secondary = Color(0xFFE0774F),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFFBE3D9),
    onSecondaryContainer = Color(0xFF6E2A10),
    tertiary = Color(0xFFC2552C),
    onTertiary = Color(0xFFFFFFFF),
    background = Color(0xFFF1F3F4),
    onBackground = Color(0xFF202124),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF202124),
    surfaceVariant = Color(0xFFE8EAED),
    onSurfaceVariant = Color(0xFF5F6368),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF8F9FA),
    surfaceContainer = Color(0xFFFFFFFF),
    surfaceContainerHigh = Color(0xFFFFFFFF),
    surfaceContainerHighest = Color(0xFFE8EAED),
    outline = Color(0xFFBDC1C6),
    outlineVariant = Color(0xFFDADCE0),
)

private val Dark = darkColorScheme(
    primary = Color(0xFF4FB8E0),
    onPrimary = Color(0xFF0B2A36),
    primaryContainer = Color(0xFF1D4F63),
    onPrimaryContainer = Color(0xFFCDEEFB),
    secondary = Color(0xFFE0774F),
    onSecondary = Color(0xFF2B1206),
    secondaryContainer = Color(0xFF6B3220),
    onSecondaryContainer = Color(0xFFFFDCCD),
    tertiary = Color(0xFFEF9572),
    onTertiary = Color(0xFF2B1206),
    background = Color(0xFF202124),
    onBackground = Color(0xFFE8EAED),
    surface = Color(0xFF292A2D),
    onSurface = Color(0xFFE8EAED),
    surfaceVariant = Color(0xFF35363A),
    onSurfaceVariant = Color(0xFF9AA0A6),
    surfaceContainerLowest = Color(0xFF1B1C1E),
    surfaceContainerLow = Color(0xFF232427),
    surfaceContainer = Color(0xFF292A2D),
    surfaceContainerHigh = Color(0xFF35363A),
    surfaceContainerHighest = Color(0xFF3C4043),
    outline = Color(0xFF5F6368),
    outlineVariant = Color(0xFF3C4043),
)

/** The app's theme. Text without its own colour takes onBackground, so it stays readable in dark mode. */
@Composable
fun TetripTheme(content: @Composable () -> Unit) {
    val colors = if (isSystemInDarkTheme()) Dark else Light
    MaterialTheme(colorScheme = colors) {
        CompositionLocalProvider(LocalContentColor provides colors.onBackground, content = content)
    }
}
