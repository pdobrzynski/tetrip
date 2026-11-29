package com.tetrip.daemon.server

import com.tetrip.daemon.proto.AccessibilityNode
import org.junit.Assert.assertEquals
import org.junit.Test

class ControlsTest {

    private fun node(key: String, srf: Boolean = false, enabled: Boolean = true) =
        AccessibilityNode.newBuilder()
            .setNodeKey(key)
            .setScreenReaderFocusable(srf)
            .setEnabled(enabled)
            .build()

    // Jetchat's Send IconButton as captured on a device: the description is on
    // the icon, the enabled state on the screen-reader-focusable button around it.
    private val bar = node("android.view.View:w47/0/2")
    private val button = node("android.view.View:w47/0/2/8", srf = true, enabled = false)
    private val icon = node("android.view.View:w47/0/2/8/0")
    private val roleLeaf = node("android.widget.Button:w47/0/2/8/1")

    @Test
    fun `a label's control is its nearest screen-reader-focusable ancestor`() {
        val nodes = listOf(bar, button, icon, roleLeaf)
        assertEquals(button, Controls.controlOf(nodes, icon))
    }

    @Test
    fun `the nearest one wins over one further out`() {
        val card = node("android.view.View:w47/0", srf = true)
        assertEquals(button, Controls.controlOf(listOf(card, bar, button, icon), icon))
    }

    @Test
    fun `a screen-reader-focusable node is its own control`() {
        val outer = node("android.view.View:w47/0", srf = true)
        assertEquals(button, Controls.controlOf(listOf(outer, button), button))
    }

    @Test
    fun `without any, the node itself - view-based apps`() {
        val row = node("android.widget.LinearLayout:w60/0")
        val title = node("android.widget.TextView:w60/0/0")
        assertEquals(title, Controls.controlOf(listOf(row, title), title))
    }

    @Test
    fun `a sibling with a longer key is not an ancestor`() {
        val sibling = node("android.view.View:w47/0/22", srf = true)
        val target = node("android.view.View:w47/0/2/1")
        assertEquals(target, Controls.controlOf(listOf(sibling, target), target))
    }
}
