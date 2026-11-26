package com.tetrip.daemon.server

import com.tetrip.daemon.proto.AccessibilityNode
import com.tetrip.daemon.proto.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScrollTargetsTest {

    private fun node(
        key: String,
        bounds: Rect,
        scrollable: Boolean = false,
        visible: Boolean = true,
        actions: List<String> = emptyList(),
        className: String = "",
    ) =
        AccessibilityNode.newBuilder()
            .setNodeKey(key)
            .setBounds(bounds)
            .setScrollable(scrollable)
            .setVisible(visible)
            .addAllActions(actions)
            .setClassName(className)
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
    fun `a row scrolled out of sight scrolls the list around it first`() {
        val hiddenRow = node("hscroll:w1/1/9", rect(0, 2100, 1080, 2400), scrollable = true, visible = false)
        val chip = node("android.view.View:w1/1/9/3", rect(800, 2100, 1000, 2400), visible = false)
        assertEquals("list:w1/1", ScrollTargets.containerFor(nodes + hiddenRow + chip, chip)?.nodeKey)
    }

    @Test
    fun `nothing to scroll while every container is off screen`() {
        val offScreen = nodes.map { it.toBuilder().setVisible(false).build() }
        assertNull(ScrollTargets.containerFor(offScreen, offScreen[3]))
    }

    @Test
    fun `without a target, scrolls the largest visible scrollable`() {
        assertEquals("list:w1/1", ScrollTargets.containerFor(nodes, null)?.nodeKey)
    }

    // A HorizontalPager whose page is a grid of the same size (Sunflower's plant list).
    private val screen = rect(0, 300, 1080, 2000)
    private val pager = node(
        "android.view.View:w1/0", screen, scrollable = true,
        actions = listOf("scrollForward", "scrollBackward", "scrollLeft", "pageRight"),
    )
    private val grid = node(
        "android.view.View:w1/0/0", screen, scrollable = true,
        actions = listOf("scrollForward", "scrollDown"),
    )

    @Test
    fun `without a target, scrolls the grid inside a pager of the same size, not the pager`() {
        assertEquals("android.view.View:w1/0/0", ScrollTargets.containerFor(listOf(pager, grid), null)?.nodeKey)
        assertEquals("android.view.View:w1/0/0", ScrollTargets.containerFor(listOf(grid, pager), null)?.nodeKey)
    }

    @Test
    fun `a larger pager loses to a vertical list it wraps`() {
        val bigPager = pager.toBuilder().setBounds(rect(0, 200, 1080, 2000)).build()
        assertEquals("android.view.View:w1/0/0", ScrollTargets.containerFor(listOf(bigPager, grid), null)?.nodeKey)
    }

    @Test
    fun `a ViewPager offers only forward and backward but still counts as sideways`() {
        val viewPager = node(
            "androidx.viewpager.widget.ViewPager:w1/0", rect(0, 0, 1080, 2000), scrollable = true,
            actions = listOf("scrollForward"), className = "androidx.viewpager.widget.ViewPager",
        )
        assertEquals("list:w1/1", ScrollTargets.containerFor(listOf(viewPager, list), null)?.nodeKey)
    }

    @Test
    fun `with only a pager on screen, scrolls the pager`() {
        assertEquals("android.view.View:w1/0", ScrollTargets.containerFor(listOf(pager), null)?.nodeKey)
    }

    @Test
    fun `equal scrollables without direction hints resolve to the innermost`() {
        val outer = node("android.view.View:w1/0", screen, scrollable = true)
        val inner = node("android.view.View:w1/0/0/1", screen, scrollable = true)
        assertEquals("android.view.View:w1/0/0/1", ScrollTargets.containerFor(listOf(outer, inner), null)?.nodeKey)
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
