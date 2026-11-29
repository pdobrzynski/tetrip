package com.tetrip.testapp

import android.content.Context
import android.content.res.Configuration
import android.media.AudioManager
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import java.util.Locale

/**
 * Counts MainActivity's lifecycle callbacks in this process. A new process
 * starts from zero, which is how tests tell a process death from a recreation.
 */
object LifecycleLog {
    var creates by mutableIntStateOf(0)
    var resumes by mutableIntStateOf(0)
    var pauses by mutableIntStateOf(0)
    /** Whether the latest onCreate got a saved instance state (recreation or process death). */
    var restored by mutableStateOf(false)
}

// ─── Screen: Lifecycle ───────────────────────────────────────────────────────

@Composable
fun LifecycleScreen() {
    // Survives rotation and process death; the other one does not - on purpose.
    var saved   by rememberSaveable { mutableStateOf("") }
    var unsaved by remember { mutableStateOf("") }

    val orientation = if (LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE)
        "landscape" else "portrait"
    val theme = if (isSystemInDarkTheme()) "dark" else "light"
    val fontScale = LocalDensity.current.fontScale
    val callState = rememberCallState()

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text("Lifecycle", fontSize = 20.sp, fontWeight = FontWeight.Medium,
             modifier = Modifier.testTag("screen_lifecycle")
                 .semantics { contentDescription = "Lifecycle screen" })

        Text("Created: ${LifecycleLog.creates}", modifier = Modifier.testTag("lifecycle_creates"))
        Text("Resumed: ${LifecycleLog.resumes}", modifier = Modifier.testTag("lifecycle_resumes"))
        Text("Paused: ${LifecycleLog.pauses}", modifier = Modifier.testTag("lifecycle_pauses"))
        Text("Restored: ${if (LifecycleLog.restored) "yes" else "no"}",
             modifier = Modifier.testTag("lifecycle_restored"))

        OutlinedTextField(
            value = saved,
            onValueChange = { saved = it },
            label = { Text("Kept on recreation") },
            modifier = Modifier.fillMaxWidth().testTag("input_saved"),
            singleLine = true
        )
        OutlinedTextField(
            value = unsaved,
            onValueChange = { unsaved = it },
            label = { Text("Lost on recreation") },
            modifier = Modifier.fillMaxWidth().testTag("input_unsaved"),
            singleLine = true
        )

        Text("Orientation: $orientation", modifier = Modifier.testTag("label_orientation"))
        Text("Theme: $theme", modifier = Modifier.testTag("label_theme"))
        Text("Font scale: ${"%.1f".format(Locale.ROOT, fontScale)}", modifier = Modifier.testTag("label_font_scale"))
        Text("Call: $callState", modifier = Modifier.testTag("call_state"))
    }
}

/**
 * "idle", "ringing" or "in call", from the audio mode - readable without the
 * phone-state permission, and what a media app reacts to.
 */
@Composable
fun rememberCallState(): String {
    val context = LocalContext.current
    var state by remember { mutableStateOf("idle") }
    LaunchedEffect(Unit) {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        while (true) {
            state = when (audio.mode) {
                AudioManager.MODE_RINGTONE -> "ringing"
                AudioManager.MODE_IN_CALL, AudioManager.MODE_IN_COMMUNICATION -> "in call"
                else -> "idle"
            }
            delay(250)
        }
    }
    return state
}
