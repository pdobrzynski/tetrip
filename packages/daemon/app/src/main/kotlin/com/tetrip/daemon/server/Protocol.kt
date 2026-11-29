package com.tetrip.daemon.server

/** What this daemon speaks, reported by the Hello RPC. */
object Protocol {
    /** Bump together with the client's PROTOCOL_VERSION on any incompatible change. */
    const val VERSION = 5

    /**
     * Feature flags a client may check before relying on them:
     *  - tree_version:   action results carry the stream version reflecting the action
     *  - batch_interact: BatchAction.interact and query-based WaitCondition
     *  - query_index:    QueryLocator.index selects the nth match
     *  - keyboard_state: GetKeyboard, and hideKeyboard driven by the input-method window
     *  - multi_window:   the tree spans all interactive windows; nodes carry window_id/window_type
     *  - reveal:         InteractRequest.reveal, used by Locator.scrollIntoView()
     *  - keep_keyboard_hidden: StreamRequest.keep_keyboard_hidden and SetKeyboard
     */
    val CAPABILITIES = listOf("tree_version", "batch_interact", "query_index", "keyboard_state", "multi_window", "reveal", "click", "await_configuration", "notification_changes", "keep_keyboard_hidden", "drag_to")
}
