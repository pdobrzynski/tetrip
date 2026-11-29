package com.tetrip.testapp

import android.Manifest
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navDeepLink
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.foundation.text.KeyboardOptions
import java.util.Locale

// ─── Entry point ─────────────────────────────────────────────────────────────

class MainActivity : ComponentActivity() {
    /** A deep link delivered to the running activity (launchMode singleTask). */
    private var newIntent by mutableStateOf<Intent?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        LifecycleLog.creates++
        LifecycleLog.restored = savedInstanceState != null
        // Test builds only: the backend URL comes from the launch intent (tetrip's mock server),
        // and so can a session token from a login the test made through the API.
        val debuggable = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        if (debuggable) {
            intent.getStringExtra("baseUrl")?.let { Backend.baseUrl = it }
            intent.getStringExtra("authToken")?.let { Backend.token = it }
        }
        Notifications.createChannels(this)
        Favorites.load(this)
        openPushDeepLink(intent)
        // A fresh start only: a recreated activity (rotation, process death) keeps its screen.
        val launchLink = if (savedInstanceState == null) intent.data else null
        val loggedIn = debuggable && savedInstanceState == null && intent.hasExtra("authToken")
        setContent { TetripTestApp(newIntent, launchLink, loggedIn) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openPushDeepLink(intent)
        setIntent(intent)
        newIntent = intent
    }

    /**
     * A tapped push notification shown by the system opens the launcher activity
     * with the message's data as extras; its `deeplink` becomes the intent's link.
     */
    private fun openPushDeepLink(intent: Intent) {
        val link = intent.getStringExtra("deeplink") ?: return
        if (intent.data != null) return
        intent.action = Intent.ACTION_VIEW
        intent.data = Uri.parse(link)
    }

    override fun onResume() {
        super.onResume()
        LifecycleLog.resumes++
    }

    override fun onPause() {
        super.onPause()
        LifecycleLog.pauses++
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TetripTestApp(newIntent: Intent? = null, launchLink: Uri? = null, loggedIn: Boolean = false) {
    val navController = rememberNavController()
    LaunchedEffect(Unit) {
        // Started with a session: skip the login screen, as after a login.
        if (!navController.openFromLink(launchLink) && loggedIn) {
            navController.navigate("dashboard") { popUpTo("login") { inclusive = true } }
        }
    }
    LaunchedEffect(newIntent) {
        newIntent?.let { if (!navController.openFromLink(it.data)) navController.handleDeepLink(it) }
    }
    TetripTheme {
        // testTagsAsResourceId makes every testTag() value appear as
        // viewIdResourceName in the accessibility tree (what the daemon reads).
        Column(Modifier.fillMaxSize()
                   .background(MaterialTheme.colorScheme.background)
                   .semantics { testTagsAsResourceId = true }) {
            OfflineBanner()
            PushBanner()
            WhatsNewDialog()
            NavHost(navController, startDestination = "login") {
                composable("login")              { LoginScreen(navController) }
                composable("dashboard")          { DashboardScreen(navController) }
                composable("forms")              { FormsScreen(navController) }
                composable("form_result/{data}") { back ->
                    FormResultScreen(back.arguments?.getString("data") ?: "")
                }
                composable("list")               { ListScreen(navController) }
                composable("detail/{id}",
                           deepLinks = listOf(navDeepLink { uriPattern = "tetrip://detail/{id}" })) { back ->
                    DetailScreen(back.arguments?.getString("id") ?: "")
                }
                composable("async")              { AsyncScreen(navController) }
                composable("gestures")           { GesturesScreen(navController) }
                composable("permissions")        { PermissionsScreen() }
                composable("lifecycle",
                           deepLinks = listOf(navDeepLink { uriPattern = "tetrip://lifecycle" })) {
                    LifecycleScreen()
                }
                composable("notifications",
                           deepLinks = listOf(navDeepLink { uriPattern = "tetrip://notifications" })) {
                    NotificationsScreen()
                }
            }
        }
    }
}

/**
 * `tetrip://open/<route>` opens a screen with the dashboard behind it - the back
 * stack a logged-in user has - so tests can start on any screen without logging
 * in. Returns false for other links.
 */
fun NavHostController.openFromLink(uri: Uri?): Boolean {
    if (uri?.scheme != "tetrip" || uri.host != "open") return false
    val route = uri.pathSegments.firstOrNull() ?: return false
    if (graph.findNode(route) == null) return false
    navigate("dashboard") { popUpTo("login") { inclusive = true } }
    if (route != "dashboard") navigate(route)
    return true
}

// ─── Screen 1: Login ─────────────────────────────────────────────────────────

@Composable
fun LoginScreen(nav: NavHostController) {
    var email    by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error    by remember { mutableStateOf("") }
    var loading  by remember { mutableStateOf(false) }
    val scope    = rememberCoroutineScope()

    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center
    ) {
        Image(painterResource(R.drawable.logo), contentDescription = "tetrip logo",
              modifier = Modifier.height(56.dp).testTag("app_logo"))

        Spacer(Modifier.height(24.dp))

        Text("Tetrip Test App", fontSize = 22.sp, fontWeight = FontWeight.Medium,
             modifier = Modifier.testTag("screen_title")
                 .semantics { contentDescription = "App title: Tetrip Test App" })

        Spacer(Modifier.height(32.dp))

        OutlinedTextField(
            value = email,
            onValueChange = { email = it; error = "" },
            label = { Text("Email") },
            modifier = Modifier.fillMaxWidth()
                .testTag("input_email")
                .semantics { contentDescription = "Email input field" },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            singleLine = true
        )

        Spacer(Modifier.height(12.dp))

        OutlinedTextField(
            value = password,
            onValueChange = { password = it; error = "" },
            label = { Text("Password") },
            modifier = Modifier.fillMaxWidth()
                .testTag("input_password")
                .semantics { contentDescription = "Password input field" },
            visualTransformation = PasswordVisualTransformation(),
            singleLine = true
        )

        Spacer(Modifier.height(8.dp))

        if (error.isNotEmpty()) {
            Text(error,
                 color = MaterialTheme.colorScheme.error,
                 modifier = Modifier.testTag("label_error")
                     .semantics { contentDescription = "Login error: $error" })
        }

        Spacer(Modifier.height(16.dp))

        Button(
            onClick = {
                when {
                    email.isEmpty()    -> error = "Email required"
                    password.isEmpty() -> error = "Password required"
                    Backend.enabled -> {
                        loading = true
                        scope.launch {
                            try {
                                val token = Backend.api.login(LoginRequest(email, password)).token
                                if (token == null) {
                                    error = "Unexpected response"
                                } else {
                                    Backend.token = token
                                    nav.navigate("dashboard") { popUpTo("login") { inclusive = true } }
                                }
                            } catch (e: Exception) {
                                error = describeFailure(e)
                            } finally {
                                loading = false
                            }
                        }
                    }
                    else -> {
                        loading = true
                        scope.launch {
                            delay(1500)
                            loading = false
                            if (email == "user@tetrip.test" && password == "password123") {
                                nav.navigate("dashboard") {
                                    popUpTo("login") { inclusive = true }
                                }
                            } else {
                                error = "Invalid credentials"
                            }
                        }
                    }
                }
            },
            enabled = !loading && email.isNotEmpty() && password.isNotEmpty(),
            modifier = Modifier.fillMaxWidth()
                .testTag("btn_login")
                .semantics { contentDescription = "Login button" }
        ) {
            if (loading) {
                CircularProgressIndicator(
                    Modifier.size(18.dp).testTag("spinner_login")
                        .semantics { contentDescription = "Login loading spinner" },
                    strokeWidth = 2.dp
                )
            } else {
                Text("Log in")
            }
        }
    }
}

// ─── Screen 2: Dashboard ─────────────────────────────────────────────────────

@Composable
fun DashboardScreen(nav: NavHostController) {
    var counter by remember { mutableStateOf(0) }
    val context = LocalContext.current

    LaunchedEffect(Unit) {
        while (true) { delay(1000); counter++ }
    }

    Scaffold(
        bottomBar = {
            NavigationBar {
                val routes = listOf("forms", "list", "async", "gestures", "permissions")
                val labels = listOf("Forms", "List", "Async", "Gestures", "Perms")
                routes.forEachIndexed { i, route ->
                    NavigationBarItem(
                        selected = false,
                        onClick = { nav.navigate(route) },
                        icon = {},
                        label = { Text(labels[i]) },
                        modifier = Modifier.testTag("nav_$route")
                            .semantics { contentDescription = "Navigate to ${labels[i]}" }
                    )
                }
            }
        }
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text("Dashboard", fontSize = 20.sp, fontWeight = FontWeight.Medium,
                 modifier = Modifier.testTag("screen_dashboard")
                     .semantics { contentDescription = "Dashboard screen" })

            Spacer(Modifier.height(32.dp))

            Text("Tick: $counter", fontSize = 32.sp,
                 modifier = Modifier.testTag("label_counter")
                     .semantics { contentDescription = "Tick counter: $counter" })

            Spacer(Modifier.height(8.dp))
            Text("Updates every second. Tests event streaming.",
                 color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("Favourites: ${Favorites.ids.size}", modifier = Modifier.testTag("favorites_count"))
                Text("Version ${BuildConfig.VERSION_NAME}", modifier = Modifier.testTag("label_version"))
            }

            Spacer(Modifier.height(32.dp))

            listOf("forms" to "Forms screen", "list" to "List screen",
                   "async" to "Async screen", "gestures" to "Gestures screen",
                   "lifecycle" to "Lifecycle screen", "notifications" to "Notifications screen")
                .forEach { (route, label) ->
                    OutlinedButton(
                        onClick = { nav.navigate(route) },
                        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)
                            .testTag("btn_go_$route")
                            .semantics { contentDescription = "Go to $label" }
                    ) { Text(label) }
                }

            OutlinedButton(
                onClick = {
                    context.startActivity(
                        Intent().setClassName(context, "com.tetrip.testapp.AnrActivity")
                    )
                },
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)
                    .testTag("btn_trigger_anr_sim")
                    .semantics { contentDescription = "Trigger ANR sim" }
            ) { Text("Trigger ANR sim") }
        }
    }
}

// ─── Screen 3: Forms ─────────────────────────────────────────────────────────

@Composable
fun FormsScreen(nav: NavHostController) {
    var name      by remember { mutableStateOf("") }
    var age       by remember { mutableStateOf("") }
    var enabled   by remember { mutableStateOf(false) }
    var selected  by remember { mutableStateOf("option_a") }
    var sliderVal by remember { mutableStateOf(0.5f) }
    val checkboxes = remember { mutableStateMapOf("alpha" to false, "beta" to false, "gamma" to false) }
    val scrollState = rememberScrollState()

    Column(Modifier.fillMaxSize().padding(16.dp).verticalScroll(scrollState)) {
        Text("Forms", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.testTag("screen_forms")
                 .semantics { contentDescription = "Forms screen" })
        Spacer(Modifier.height(16.dp))

        OutlinedTextField(value = name, onValueChange = { name = it },
            label = { Text("Name") },
            modifier = Modifier.fillMaxWidth().testTag("input_name")
                .semantics { contentDescription = "Name input field" })

        Spacer(Modifier.height(12.dp))

        OutlinedTextField(value = age, onValueChange = { age = it },
            label = { Text("Age") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.fillMaxWidth().testTag("input_age")
                .semantics { contentDescription = "Age input field" })

        Spacer(Modifier.height(16.dp))

        Row(Modifier.fillMaxWidth().testTag("row_toggle_enabled"),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically) {
            Text("Enable feature")
            Switch(checked = enabled, onCheckedChange = { enabled = it },
                   modifier = Modifier
                    .testTag("switch_enabled")
                    .semantics { contentDescription = "Enable feature toggle, currently ${if (enabled) "on" else "off"}" })
        }

        Spacer(Modifier.height(16.dp))

        Text("Select option", fontWeight = FontWeight.Medium)
        listOf("option_a", "option_b", "option_c").forEach { opt ->
            Row(Modifier.fillMaxWidth().testTag("row_radio_$opt"),
                verticalAlignment = Alignment.CenterVertically) {
                RadioButton(selected = selected == opt, onClick = { selected = opt },
                            modifier = Modifier.testTag("radio_$opt")
                                .semantics { contentDescription = "${opt.replace("_", " ").replaceFirstChar { it.uppercase() }} radio button" })
                Text(opt.replace("_", " ").replaceFirstChar { it.uppercase() })
            }
        }

        Spacer(Modifier.height(16.dp))

        Text("Threshold: ${(sliderVal * 100).toInt()}%",
             modifier = Modifier.testTag("label_slider_value")
                 .semantics { contentDescription = "Threshold value: ${(sliderVal * 100).toInt()} percent" })
        Slider(value = sliderVal, onValueChange = { sliderVal = it },
               modifier = Modifier.fillMaxWidth().testTag("slider_threshold")
                   .semantics { contentDescription = "Threshold slider" })

        Spacer(Modifier.height(16.dp))

        Text("Select features", fontWeight = FontWeight.Medium)
        checkboxes.forEach { (key, checked) ->
            Row(Modifier.fillMaxWidth().testTag("row_checkbox_$key"),
                verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = checked, onCheckedChange = { checkboxes[key] = it },
                         modifier = Modifier.testTag("checkbox_$key")
                             .semantics { contentDescription = "${key.replaceFirstChar { it.uppercase() }} checkbox, ${if (checked) "checked" else "unchecked"}" })
                Text(key.replaceFirstChar { it.uppercase() })
            }
        }

        Spacer(Modifier.height(24.dp))

        Button(
            onClick = {
                val data = "name=$name,age=$age,enabled=$enabled,selected=$selected"
                nav.navigate("form_result/${Uri.encode(data)}")
            },
            modifier = Modifier.fillMaxWidth().testTag("btn_submit_form")
                .semantics { contentDescription = "Submit form button" }
        ) { Text("Submit") }
    }
}

@Composable
fun FormResultScreen(data: String) {
    Column(Modifier.fillMaxSize().padding(24.dp)) {
        Text("Form submitted", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.testTag("screen_form_result")
                 .semantics { contentDescription = "Form result screen" })
        Spacer(Modifier.height(16.dp))
        Text(data, modifier = Modifier.testTag("label_form_data")
            .semantics { contentDescription = "Form data: $data" })
    }
}

// ─── Screen 4: List ──────────────────────────────────────────────────────────

data class RowItem(val id: String, val title: String, val subtitle: String)

@Composable
fun ListScreen(nav: NavHostController) {
    if (Backend.enabled) {
        RemoteListScreen(nav)
        return
    }
    val items = remember {
        mutableStateListOf(*Array(20) { i ->
            RowItem("item_$i", "Item ${i + 1}", "Subtitle for item ${i + 1}")
        })
    }

    Column(Modifier.fillMaxSize()) {
        Text("List", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.padding(16.dp).testTag("screen_list")
                 .semantics { contentDescription = "List screen" })

        LazyColumn(Modifier.testTag("list_items")
            .semantics { contentDescription = "Scrollable item list" }) {
            items(items, key = { it.id }) { item ->
                SwipeToDeleteItem(
                    item = item,
                    onDelete = { items.remove(item) },
                    onClick = { nav.navigate("detail/${item.id}") }
                )
                HorizontalDivider()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SwipeToDeleteItem(item: RowItem, onDelete: () -> Unit, onClick: () -> Unit) {
    val dismissState = rememberSwipeToDismissBoxState(
        confirmValueChange = { it == SwipeToDismissBoxValue.EndToStart }
    )

    if (dismissState.currentValue == SwipeToDismissBoxValue.EndToStart) {
        LaunchedEffect(Unit) { onDelete() }
    }

    SwipeToDismissBox(
        state = dismissState,
        backgroundContent = {
            Box(Modifier.fillMaxSize()
                    .background(MaterialTheme.colorScheme.errorContainer),
                contentAlignment = Alignment.CenterEnd) {
                Text("Delete", modifier = Modifier.padding(16.dp)
                    .testTag("label_delete_${item.id}")
                    .semantics { contentDescription = "Delete ${item.title}" })
            }
        },
        modifier = Modifier.testTag("swipeable_${item.id}")
            .semantics { contentDescription = "Swipeable row: ${item.title}" }
    ) {
        ListItem(
            headlineContent = { Text(item.title) },
            supportingContent = { Text(item.subtitle) },
            modifier = Modifier.clickable(onClick = onClick)
                .testTag("list_item_${item.id}")
                .semantics { contentDescription = "List item: ${item.title}, ${item.subtitle}" }
        )
    }
}

@Composable
fun DetailScreen(id: String) {
    Column(Modifier.fillMaxSize().padding(24.dp)) {
        Text("Detail: $id", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.testTag("screen_detail")
                 .semantics { contentDescription = "Detail screen for $id" })
        Spacer(Modifier.height(16.dp))
        Text("Content for $id", modifier = Modifier.testTag("label_detail_content")
            .semantics { contentDescription = "Detail content: Content for $id" })
        Spacer(Modifier.height(16.dp))
        FavoriteButton(id)
    }
}

// ─── Screen 5: Async ─────────────────────────────────────────────────────────

sealed class AsyncState {
    object Idle    : AsyncState()
    object Loading : AsyncState()
    data class Success(val data: String) : AsyncState()
    data class Error(val message: String) : AsyncState()
}

@Composable
fun AsyncScreen(nav: NavHostController) {
    var state      by remember { mutableStateOf<AsyncState>(AsyncState.Idle) }
    var delayMs    by remember { mutableStateOf(2000L) }
    var shouldFail by remember { mutableStateOf(false) }
    val scope      = rememberCoroutineScope()

    Column(Modifier.fillMaxSize().padding(24.dp)) {
        Text("Async", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.testTag("screen_async")
                 .semantics { contentDescription = "Async screen" })
        Spacer(Modifier.height(24.dp))

        Text("Delay: ${delayMs}ms", modifier = Modifier.testTag("label_delay")
            .semantics { contentDescription = "Current delay: ${delayMs} milliseconds" })
        Slider(
            value = delayMs.toFloat(),
            onValueChange = { delayMs = it.toLong() },
            valueRange = 500f..5000f,
            steps = 8,
            modifier = Modifier.testTag("slider_delay")
                .semantics { contentDescription = "Delay slider" }
        )

        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = shouldFail, onCheckedChange = { shouldFail = it },
                     modifier = Modifier.testTag("checkbox_should_fail")
                         .semantics { contentDescription = "Force error checkbox, ${if (shouldFail) "checked" else "unchecked"}" })
            Text("Force error")
        }

        Spacer(Modifier.height(24.dp))

        when (val s = state) {
            is AsyncState.Idle -> {
                Button(
                    onClick = {
                        state = AsyncState.Loading
                        scope.launch {
                            delay(delayMs)
                            state = if (shouldFail)
                                AsyncState.Error("Simulated network error")
                            else
                                AsyncState.Success("Loaded at ${System.currentTimeMillis()}")
                        }
                    },
                    modifier = Modifier.testTag("btn_load")
                        .semantics { contentDescription = "Load data button" }
                ) { Text("Load data") }
            }
            is AsyncState.Loading -> {
                Column(Modifier.fillMaxWidth(),
                       horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(Modifier.testTag("spinner_loading")
                        .semantics { contentDescription = "Loading spinner" })
                    Spacer(Modifier.height(8.dp))
                    Text("Loading...", modifier = Modifier.testTag("label_loading")
                        .semantics { contentDescription = "Loading in progress" })
                }
            }
            is AsyncState.Success -> {
                Column(modifier = Modifier.testTag("container_success")
                    .semantics { contentDescription = "Success state" }) {
                    Text("Success", fontWeight = FontWeight.Medium,
                         modifier = Modifier.testTag("label_success")
                             .semantics { contentDescription = "Operation succeeded" })
                    Spacer(Modifier.height(8.dp))
                    Text(s.data, modifier = Modifier.testTag("label_success_data")
                        .semantics { contentDescription = "Success data: ${s.data}" })
                    Spacer(Modifier.height(16.dp))
                    OutlinedButton(onClick = { state = AsyncState.Idle },
                                   modifier = Modifier.testTag("btn_reset")
                                       .semantics { contentDescription = "Reset button" }) {
                        Text("Reset")
                    }
                }
            }
            is AsyncState.Error -> {
                Column(modifier = Modifier.testTag("container_error")
                    .semantics { contentDescription = "Error state" }) {
                    Text("Error", color = MaterialTheme.colorScheme.error,
                         modifier = Modifier.testTag("label_error_async")
                             .semantics { contentDescription = "Error occurred" })
                    Spacer(Modifier.height(8.dp))
                    Text(s.message, modifier = Modifier.testTag("label_error_message")
                        .semantics { contentDescription = "Error message: ${s.message}" })
                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = {
                            state = AsyncState.Loading
                            scope.launch {
                                delay(delayMs)
                                state = if (shouldFail)
                                    AsyncState.Error("Still failing")
                                else
                                    AsyncState.Success("Retry succeeded")
                            }
                        },
                        modifier = Modifier.testTag("btn_retry")
                            .semantics { contentDescription = "Retry button" }
                    ) { Text("Retry") }
                }
            }
        }
    }
}

// ─── Screen 6: Gestures ──────────────────────────────────────────────────────

@Composable
fun GesturesScreen(nav: NavHostController) {
    var dragOffset  by remember { mutableStateOf(Offset.Zero) }
    var inDropZone  by remember { mutableStateOf(false) }
    var longPressed by remember { mutableStateOf(false) }
    var scale       by remember { mutableStateOf(1f) }

    Column(Modifier.fillMaxSize().padding(24.dp)) {
        Text("Gestures", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.testTag("screen_gestures")
                 .semantics { contentDescription = "Gestures screen" })
        Spacer(Modifier.height(24.dp))

        Text("Drag the box into the zone:")
        Spacer(Modifier.height(8.dp))

        Box(Modifier.fillMaxWidth().height(200.dp).border(1.dp, Color.Gray)) {
            Box(
                Modifier.align(Alignment.CenterEnd).size(80.dp)
                    .background(
                        if (inDropZone) MaterialTheme.colorScheme.primaryContainer
                        else MaterialTheme.colorScheme.surfaceVariant
                    )
                    .testTag("drop_zone")
                    .semantics { contentDescription = "Drop zone, ${if (inDropZone) "occupied" else "empty"}" },
                contentAlignment = Alignment.Center
            ) {
                Text("Drop here", fontSize = 12.sp)
            }

            Box(
                Modifier
                    .offset { IntOffset(dragOffset.x.roundToInt(), dragOffset.y.roundToInt()) }
                    .size(60.dp)
                    .background(MaterialTheme.colorScheme.primary)
                    .testTag("draggable_box")
                    .semantics { contentDescription = "Draggable box" }
                    .pointerInput(Unit) {
                        detectDragGestures(
                            onDragEnd = {
                                inDropZone = dragOffset.x > 200
                                if (!inDropZone) dragOffset = Offset.Zero
                            }
                        ) { change, dragAmount ->
                            change.consume()
                            dragOffset += dragAmount
                        }
                    }
            )
        }

        if (inDropZone) {
            Text("Dropped!", modifier = Modifier.testTag("label_dropped")
                .semantics { contentDescription = "Box dropped in zone" })
        }

        Spacer(Modifier.height(24.dp))

        Text("Long press the button:")
        Box(
            Modifier.size(120.dp, 56.dp)
                .background(
                    if (longPressed) MaterialTheme.colorScheme.primaryContainer
                    else MaterialTheme.colorScheme.surface,
                    RoundedCornerShape(8.dp)
                )
                .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(8.dp))
                .pointerInput(Unit) {
                    detectTapGestures(onLongPress = { longPressed = true })
                }
                .testTag("btn_long_press")
                .semantics { contentDescription = "Long press button, ${if (longPressed) "activated" else "waiting"}" },
            contentAlignment = Alignment.Center
        ) {
            Text(if (longPressed) "Long pressed!" else "Hold me",
                 modifier = Modifier.testTag("label_long_press_state"))
        }

        Spacer(Modifier.height(24.dp))

        Text("Scale: ${"%.2f".format(Locale.ROOT, scale)}x",
             modifier = Modifier.testTag("label_scale_value")
                 .semantics { contentDescription = "Current scale: ${"%.2f".format(Locale.ROOT, scale)}x" })
        Box(
            Modifier.size(120.dp).scale(scale)
                .background(MaterialTheme.colorScheme.secondary)
                .pointerInput(Unit) {
                    detectTransformGestures { _, _, zoom, _ ->
                        scale = (scale * zoom).coerceIn(0.5f, 3f)
                    }
                }
                .testTag("pinch_target")
                .semantics { contentDescription = "Pinch to scale target" },
            contentAlignment = Alignment.Center
        ) {
            Text("Pinch me", color = MaterialTheme.colorScheme.onSecondary)
        }
    }
}

// ─── Screen 7: Permissions ───────────────────────────────────────────────────

@Composable
fun PermissionsScreen() {
    var cameraState   by remember { mutableStateOf("not_requested") }
    var locationState by remember { mutableStateOf("not_requested") }

    val cameraLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> cameraState = if (granted) "granted" else "denied" }

    val locationLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> locationState = if (granted) "granted" else "denied" }

    Column(Modifier.fillMaxSize().padding(24.dp)) {
        Text("Permissions", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.testTag("screen_permissions")
                 .semantics { contentDescription = "Permissions screen" })
        Spacer(Modifier.height(24.dp))

        PermissionRow(
            label = "Camera", state = cameraState, testTagPrefix = "camera",
            onRequest = { cameraLauncher.launch(Manifest.permission.CAMERA) }
        )
        Spacer(Modifier.height(16.dp))
        PermissionRow(
            label = "Location", state = locationState, testTagPrefix = "location",
            onRequest = { locationLauncher.launch(Manifest.permission.ACCESS_FINE_LOCATION) }
        )
    }
}

@Composable
fun PermissionRow(label: String, state: String, testTagPrefix: String, onRequest: () -> Unit) {
    Row(Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically) {
        Column {
            Text(label, fontWeight = FontWeight.Medium)
            Text(
                state.replace("_", " "),
                modifier = Modifier.testTag("label_${testTagPrefix}_state")
                    .semantics { contentDescription = "$label permission status: ${state.replace("_", " ")}" },
                color = when (state) {
                    "granted" -> Color(0xFF2E7D32)
                    "denied"  -> Color(0xFFC62828)
                    else      -> Color.Gray
                }
            )
        }
        Button(onClick = onRequest,
               modifier = Modifier.testTag("btn_request_$testTagPrefix")
                   .semantics { contentDescription = "Request $label permission" }) {
            Text("Request")
        }
    }
}
