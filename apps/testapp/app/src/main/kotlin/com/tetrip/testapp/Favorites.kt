package com.tetrip.testapp

import android.content.Context
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag

/**
 * Favourite items, stored in SharedPreferences - in a format that changes
 * between versions, so update tests have data to migrate:
 *
 * - 1.x stores a comma-separated string under `favorites` ("1,2,3").
 * - 2.x stores a string set under `favorite_ids`, migrates the old value on
 *   first start, and shows "What's new in 2.0" once after an update.
 */
object Favorites {
    private const val PREFS = "tetrip"
    private const val V1_KEY = "favorites"
    private const val V2_KEY = "favorite_ids"
    private const val LAST_VERSION_KEY = "last_version_code"

    val isV2 get() = BuildConfig.VERSION_CODE >= 2

    var ids by mutableStateOf(emptySet<String>())
        private set

    /** True on the first start of 2.x after an update from 1.x. */
    var showWhatsNew by mutableStateOf(false)

    fun load(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val lastVersion = prefs.getInt(LAST_VERSION_KEY, 0)
        if (isV2) {
            val old = prefs.getString(V1_KEY, null)
            if (old != null) {
                val migrated = old.split(",").filter { it.isNotBlank() }.toSet()
                prefs.edit().putStringSet(V2_KEY, migrated).remove(V1_KEY).apply()
            }
            if (lastVersion in 1 until 2) showWhatsNew = true
            ids = prefs.getStringSet(V2_KEY, emptySet())!!.toSet()
        } else {
            ids = prefs.getString(V1_KEY, "")!!.split(",").filter { it.isNotBlank() }.toSet()
        }
        prefs.edit().putInt(LAST_VERSION_KEY, BuildConfig.VERSION_CODE).apply()
    }

    fun toggle(context: Context, id: String) {
        ids = if (id in ids) ids - id else ids + id
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (isV2) prefs.putStringSet(V2_KEY, ids) else prefs.putString(V1_KEY, ids.sorted().joinToString(","))
        prefs.apply()
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun WhatsNewDialog() {
    if (!Favorites.showWhatsNew) return
    AlertDialog(
        onDismissRequest = { Favorites.showWhatsNew = false },
        title = { Text("What's new in 2.0") },
        text = { Text("Your favourites moved to a faster storage.") },
        confirmButton = {
            TextButton(onClick = { Favorites.showWhatsNew = false },
                       modifier = Modifier.testTag("btn_whats_new_ok")) { Text("Got it") }
        },
        // A dialog is its own window: it needs testTagsAsResourceId again.
        modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("whats_new"),
    )
}

/** The favourite button on the detail screen. */
@Composable
fun FavoriteButton(id: String) {
    val context = LocalContext.current
    val favorite = id in Favorites.ids
    TextButton(onClick = { Favorites.toggle(context, id) }, modifier = Modifier.testTag("btn_favorite")) {
        Text(if (favorite) "★ Favourite" else "☆ Add to favourites")
    }
}
