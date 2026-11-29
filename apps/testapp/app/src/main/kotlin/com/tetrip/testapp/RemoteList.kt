package com.tetrip.testapp

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import kotlinx.coroutines.launch

// ─── Screen: List from the backend (when a base URL is set) ──────────────────

@Composable
fun RemoteListScreen(nav: NavHostController) {
    val items = remember { mutableStateListOf<Item>() }
    var page by remember { mutableIntStateOf(0) }
    var hasMore by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun loadNext() {
        scope.launch {
            loading = true
            error = null
            try {
                val next = Backend.api.items(page + 1)
                items.addAll(next.items.orEmpty())
                hasMore = next.hasMore
                page++
            } catch (e: Exception) {
                error = describeFailure(e)
            } finally {
                loading = false
            }
        }
    }
    LaunchedEffect(Unit) { loadNext() }

    Column(Modifier.fillMaxSize()) {
        Text("List", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.padding(16.dp).testTag("screen_list")
                 .semantics { contentDescription = "List screen" })

        if (loading) {
            LinearProgressIndicator(Modifier.fillMaxWidth().testTag("list_loading"))
        }
        error?.let { message ->
            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(message, color = MaterialTheme.colorScheme.error,
                     modifier = Modifier.weight(1f).testTag("list_error"))
                Button(onClick = { loadNext() }, enabled = !loading,
                       modifier = Modifier.testTag("btn_retry")) { Text("Retry") }
            }
        }

        LazyColumn(Modifier.testTag("list_items")) {
            items(items, key = { it.id }) { item ->
                ListItem(
                    headlineContent = { Text(item.title) },
                    modifier = Modifier.clickable { nav.navigate("detail/${item.id}") }
                        .testTag("list_item_${item.id}")
                )
                HorizontalDivider()
            }
            if (hasMore) {
                item {
                    TextButton(onClick = { loadNext() }, enabled = !loading,
                               modifier = Modifier.fillMaxWidth().testTag("btn_load_more")) { Text("Load more") }
                }
            }
        }
    }
}

// ─── Offline banner ──────────────────────────────────────────────────────────

/** "You're offline" across the top of every screen while the device has no network. */
@Composable
fun OfflineBanner() {
    val context = LocalContext.current
    val connectivity = remember { context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager }
    var online by remember { mutableStateOf(connectivity.activeNetwork != null) }
    DisposableEffect(connectivity) {
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { online = true }
            override fun onLost(network: Network) { online = connectivity.activeNetwork != null && connectivity.activeNetwork != network }
        }
        connectivity.registerDefaultNetworkCallback(callback)
        onDispose { connectivity.unregisterNetworkCallback(callback) }
    }
    if (!online) {
        Text("You're offline",
             color = MaterialTheme.colorScheme.onErrorContainer,
             modifier = Modifier.fillMaxWidth()
                 .background(MaterialTheme.colorScheme.errorContainer)
                 .statusBarsPadding()
                 .padding(8.dp)
                 .testTag("network_banner"))
    }
}
