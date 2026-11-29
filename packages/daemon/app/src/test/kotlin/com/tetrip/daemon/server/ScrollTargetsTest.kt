package com.tetrip.daemon.server

import com.tetrip.daemon.proto.AccessibilityNode
import com.tetrip.daemon.proto.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

    // ── Drag lanes ──────────────────────────────────────────────────────────

    private val display = ScrollTargets.Box(0, 0, 1080, 2340)
    private val margin = 144

    private fun lane(nodes: List<AccessibilityNode>, container: AccessibilityNode, forward: Boolean = true,
                     covered: List<ScrollTargets.Box> = emptyList()) =
        ScrollTargets.dragLane(nodes, container, forward, display, covered, margin)

    @Test
    fun `forward, the finger goes up the middle of a vertical list`() {
        val l = lane(nodes, list)!!
        assertEquals(540f, l.x1)
        assertEquals(540f, l.x2)
        assertEquals(300f + 1700 * 0.85f, l.y1)
        assertEquals(300f + 1700 * 0.1f, l.y2)
    }

    @Test
    fun `backward, the finger goes down`() {
        val l = lane(nodes, list, forward = false)!!
        assertEquals(300f + 1700 * 0.15f, l.y1, 0.01f)
        assertEquals(300f + 1700 * 0.9f, l.y2, 0.01f)
    }

    @Test
    fun `a sideways list is dragged along x, through its middle`() {
        val l = lane(nodes, carousel.toBuilder().addActions("scrollRight").build())!!
        assertEquals(150f, l.y1)
        assertEquals(1080 * 0.85f, l.x1)
        // Its end would be 108px from the screen's left edge: kept clear of the back gesture.
        assertEquals(margin.toFloat(), l.x2)
    }

    @Test
    fun `the finger does not go down on a bar drawn over the list`() {
        // Scaffold's bottom bar comes after the content, over the list's lower part.
        val bar = node("android.view.View:w1/2", rect(0, 1500, 1080, 2000))
        val l = lane(nodes + bar, list)!!
        assertTrue(l.y1 < 1500)
    }

    @Test
    fun `a node drawn before the list, behind it, does not block it`() {
        // A full-screen image under the list, an earlier sibling of the list's parent.
        val background = node("android.view.View:w1/0", rect(0, 0, 1080, 2340))
        val nested = node("list:w1/1/0", rect(0, 300, 1080, 2000), scrollable = true)
        assertEquals(300f + 1700 * 0.85f, lane(listOf(background, nested), nested)!!.y1)
    }

    @Test
    fun `a window above the list, like the keyboard, keeps the finger off it`() {
        val keyboard = ScrollTargets.Box(0, 1400, 1080, 2340)
        val l = lane(nodes, list, covered = listOf(keyboard))!!
        assertTrue(l.y1 < 1400)
    }

    @Test
    fun `a dialog window listed before the list's window covers it`() {
        val dialog = node("android.widget.FrameLayout:w9", rect(0, 0, 1080, 2340))
        assertNull(lane(listOf(dialog) + nodes, list))
    }

    @Test
    fun `no lane in a list too close to the screen edge`() {
        val strip = node("strip:w1/3", rect(0, 2250, 1080, 2340), scrollable = true, actions = listOf("scrollRight"))
        assertNull(lane(nodes + strip, strip))
    }

    @Test
    fun `a list's own content does not block it`() {
        val rowInside = node("android.view.View:w1/1/2", rect(0, 1600, 1080, 1800))
        assertEquals(300f + 1700 * 0.85f, lane(nodes + rowInside, list)!!.y1)
    }

    // ── Distance to an off-screen target ────────────────────────────────────

    @Test
    fun `a card far below is brought to a quarter in from the top`() {
        // MD3 Showcase, as captured on the S23: the top is real, the bottom clipped.
        val card = node("android.widget.TextView:w1/1/0/71", rect(90, 12393, 972, 2000), visible = false)
        assertEquals(12393f - (300 + 1700 * 0.25f), ScrollTargets.distanceToShow(card, list, horizontal = false)!!, 0.01f)
    }

    @Test
    fun `a row above is brought back to a quarter in from the bottom`() {
        val above = node("android.view.View:w1/1/0", rect(0, 300, 1080, -400), visible = false)
        assertEquals(-400f - (2000 - 1700 * 0.25f), ScrollTargets.distanceToShow(above, list, horizontal = false)!!, 0.01f)
    }

    @Test
    fun `a chip to the right of its row is scrolled to along x`() {
        val chipRow = node("row:w1/1/4", rect(0, 900, 1000, 1000), scrollable = true)
        val chip = node("android.view.View:w1/1/4/6", rect(1400, 900, 1000, 1000), visible = false)
        assertEquals(1400f - 250f, ScrollTargets.distanceToShow(chip, chipRow, horizontal = true)!!, 0.01f)
    }

    @Test
    fun `no distance for a target partly shown or without a position`() {
        val partly = node("android.view.View:w1/1/9", rect(0, 1900, 1080, 2000))
        assertNull(ScrollTargets.distanceToShow(partly, list, horizontal = false))
        val unplaced = node("android.view.View:w1/1/9", rect(0, 0, 0, 0), visible = false)
        assertNull(ScrollTargets.distanceToShow(unplaced, list, horizontal = false))
    }

    // ── Placing a target just shown ─────────────────────────────────────────

    // The label MD3's slider test reveals, flush with the bottom after ACTION_SHOW_ON_SCREEN.
    private val shownLabel = node("android.widget.TextView:w1/1/0/40", rect(90, 1940, 990, 2000))

    @Test
    fun `a target shown at the bottom is moved a quarter in`() {
        val farBelow = node("android.view.View:w1/1/0/60", rect(0, 5000, 1080, 2000), visible = false)
        val d = ScrollTargets.distanceToPlace(listOf(list, shownLabel, farBelow), shownLabel, list, horizontal = false, fromForward = true)
        assertEquals(1940f - (300 + 1700 * 0.25f), d, 0.01f)
    }

    @Test
    fun `it moves no further than the content is known to reach`() {
        // The slider right below it is the last thing in the list: it starts 150px past the edge.
        val slider = node("android.widget.SeekBar:w1/1/0/41", rect(90, 2150, 990, 2000), visible = false)
        val d = ScrollTargets.distanceToPlace(listOf(list, shownLabel, slider), shownLabel, list, horizontal = false, fromForward = true)
        assertEquals(149f, d, 0.01f)
    }

    @Test
    fun `nothing past the edge, nothing moves`() {
        assertEquals(0f, ScrollTargets.distanceToPlace(listOf(list, shownLabel), shownLabel, list, horizontal = false, fromForward = true), 0f)
    }

    @Test
    fun `a target shown at the top is moved a quarter down`() {
        val label = node("android.widget.TextView:w1/1/0/2", rect(90, 300, 990, 360))
        val farAbove = node("android.view.View:w1/1/0/0", rect(0, 300, 1080, -3000), visible = false)
        val d = ScrollTargets.distanceToPlace(listOf(list, farAbove, label), label, list, horizontal = false, fromForward = false)
        assertEquals(-((2000 - 1700 * 0.25f) - 360f), d, 0.01f)
    }

    // ── Shown whole ─────────────────────────────────────────────────────────

    @Test
    fun `a target cut off where content comes in is still coming`() {
        val entering = node("android.view.View:w1/1/9", rect(0, 1900, 1080, 2000))
        assertTrue(ScrollTargets.clippedAtLeading(entering, list, horizontal = false, forward = true))
        assertFalse(ScrollTargets.clippedAtLeading(entering, list, horizontal = false, forward = false))
    }

    @Test
    fun `a target cut off where content leaves has gone past`() {
        val leaving = node("android.view.View:w1/1/0", rect(0, 300, 1080, 340))
        assertFalse(ScrollTargets.clippedAtLeading(leaving, list, horizontal = false, forward = true))
        assertTrue(ScrollTargets.clippedAtLeading(leaving, list, horizontal = false, forward = false))
    }

    @Test
    fun `a chip cut off at the right of its row is still coming in`() {
        val chipRow = node("row:w1/1/4", rect(0, 900, 1080, 1000), scrollable = true)
        val chip = node("android.view.View:w1/1/4/6", rect(950, 900, 1080, 1000))
        assertTrue(ScrollTargets.clippedAtLeading(chip, chipRow, horizontal = true, forward = true))
    }

    @Test
    fun `content positions differ once a row moves`() {
        val rowA = node("android.view.View:w1/1/2", rect(0, 600, 1080, 800))
        val moved = rowA.toBuilder().setBounds(rect(0, 500, 1080, 700)).build()
        val outside = node("android.view.View:w1/0/1", rect(0, 0, 10, 10))
        val before = ScrollTargets.contentOf(listOf(list, rowA, outside), list)
        assertEquals(before, ScrollTargets.contentOf(listOf(list, rowA, outside.toBuilder().setBounds(rect(1, 1, 2, 2)).build()), list))
        assertNotEquals(before, ScrollTargets.contentOf(listOf(list, moved, outside), list))
    }
}
