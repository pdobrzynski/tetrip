package com.tetrip.testapp

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Lives in a separate process (`:anr`) with its own android:label so its ANR
 * dialog reads "ANR Sim isn't responding" - distinct from the main app. Used
 * to exercise the test client's ANR-dismissal path without waiting for a real
 * Quickstep flake on slow CI emulators.
 */

@OptIn(ExperimentalComposeUiApi::class)
class AnrActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                androidx.compose.foundation.layout.Box(
                    Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }
                ) { AnrScreen() }
            }
        }
    }
}

@Composable
private fun AnrScreen() {
    Column(Modifier.fillMaxSize().padding(24.dp)) {
        Text(
            "ANR Sim",
            fontWeight = FontWeight.Medium,
            fontSize = 20.sp,
            modifier = Modifier.testTag("screen_anr_sim")
                .semantics { contentDescription = "ANR sim screen" }
        )
        Spacer(Modifier.height(24.dp))

        Button(
            onClick = {
                Handler(Looper.getMainLooper()).post {
                    try { Thread.sleep(30_000) } catch (_: InterruptedException) {}
                }
            },
            modifier = Modifier.testTag("btn_trigger_anr")
                .semantics { contentDescription = "Trigger ANR button" }
        ) { Text("Block main thread") }
    }
}
