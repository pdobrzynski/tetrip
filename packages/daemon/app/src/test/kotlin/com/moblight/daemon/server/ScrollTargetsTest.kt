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
    fun `a node cut off at the bottom of its container is revealed by scrolling forward`() {
        // A button only 30px of which shows above the navigation bar.
        val sliver = node("android.view.View:w1/1/9", rect(45, 1970, 1035, 2000))
        assertEquals(1, ScrollTargets.clippedEdge(sliver, list))
    }

    @Test
    fun `a node cut off at the top of its container is revealed by scrolling back`() {
        val sliver = node("android.view.View:w1/1/0", rect(0, 300, 1080, 340))
        assertEquals(-1, ScrollTargets.clippedEdge(sliver, list))
    }

    @Test
    fun `a node inside its container, or the container itself, needs no extra scroll`() {
        val inside = node("android.view.View:w1/1/3", rect(0, 800, 1080, 1000))
        assertEquals(0, ScrollTargets.clippedEdge(inside, list))
        assertEquals(0, ScrollTargets.clippedEdge(list, list))
    }

    @Test
    fun `nothing to scroll on a screen without scrollables`() {
        assertNull(ScrollTargets.containerFor(listOf(card), null))
    }
}
