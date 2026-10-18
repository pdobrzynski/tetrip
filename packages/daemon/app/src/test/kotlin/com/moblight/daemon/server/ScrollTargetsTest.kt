package com.moblight.daemon.server

import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScrollTargetsTest {

    private fun node(key: String, bounds: Rect, scrollable: Boolean = false, visible: Boolean = true) =
        AccessibilityNode.newBuilder()
            .setNodeKey(key)
            .setBounds(bounds)
            .setScrollable(scrollable)
            .setVisible(visible)
            .build()

    private fun rect(left: Int, top: Int, right: Int, bottom: Int) =
        Rect.newBuilder().setLeft(left).setTop(top).setRight(right).setBottom(bottom).build()

    // A horizontal carousel above a vertical list, as on many home screens.
    private val carousel = node("carousel:w1/0", rect(0, 0, 1080, 300), scrollable = true)
    private val card = node("android.view.View:w1/0/2", rect(700, 0, 1000, 300))
    private val list = node("list:w1/1", rect(0, 300, 1080, 2000), scrollable = true)
    private val row = node("android.view.View:w1/1/7", rect(0, 1900, 1080, 2100), visible = false)
    private val nodes = listOf(carousel, card, list, row)

    @Test
    fun `scrolls the target's own container, not the first scrollable on screen`() {
        assertEquals("list:w1/1", ScrollTargets.containerFor(nodes, row)?.nodeKey)
        assertEquals("carousel:w1/0", ScrollTargets.containerFor(nodes, card)?.nodeKey)
    }

    @Test
    fun `a scrollable target is its own container`() {
        assertEquals("list:w1/1", ScrollTargets.containerFor(nodes, list)?.nodeKey)
    }

    @Test
    fun `without a target, scrolls the largest visible scrollable`() {
        assertEquals("list:w1/1", ScrollTargets.containerFor(nodes, null)?.nodeKey)
    }

    @Test
    fun `a sibling path with a shared prefix is not an ancestor`() {
        val other = node("android.view.View:w1/10", rect(0, 0, 10, 10))
        assertEquals("list:w1/1", ScrollTargets.containerFor(nodes + other, other)?.nodeKey)
    }

    @Test
    fun `nothing to scroll on a screen without scrollables`() {
        assertNull(ScrollTargets.containerFor(listOf(card), null))
    }
}
