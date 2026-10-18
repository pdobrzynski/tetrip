package com.moblight.daemon.server

import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.QueryLocator
import org.junit.Assert.assertEquals
import org.junit.Test

class QueryMatcherTest {

    private fun node(key: String, resourceId: String = "", className: String = "android.widget.TextView", text: String = "") =
        AccessibilityNode.newBuilder()
            .setNodeKey(key)
            .setResourceId(resourceId)
            .setClassName(className)
            .setText(text)
            .build()

    private val nodes = listOf(
        node("save", resourceId = "com.app:id/save", className = "android.widget.Button", text = "Save"),
        node("xsave", resourceId = "com.app:id/xsave", text = "Not a button"),
        node("btn_login", resourceId = "btn_login", className = "android.view.View"),
        node("opt_a", resourceId = "com.app:id/opt_a", className = "android.widget.RadioButton", text = "Save"),
    )

    private fun keys(query: QueryLocator.Builder) = QueryMatcher.matches(nodes, query.build()).map { it.nodeKey }

    @Test
    fun `resource id matches exactly or as the suffix after a slash`() {
        assertEquals(listOf("save"), keys(QueryLocator.newBuilder().setResourceId("save")))
        assertEquals(listOf("btn_login"), keys(QueryLocator.newBuilder().setResourceId("btn_login")))
        assertEquals(emptyList<String>(), keys(QueryLocator.newBuilder().setResourceId("login")))
    }

    @Test
    fun `text matches exactly, in tree order`() {
        assertEquals(listOf("save", "opt_a"), keys(QueryLocator.newBuilder().setText("Save")))
    }

    @Test
    fun `class name is a case-insensitive partial match`() {
        assertEquals(listOf("save", "opt_a"), keys(QueryLocator.newBuilder().setClassName("button")))
    }

    @Test
    fun `index picks the nth match`() {
        val query = QueryLocator.newBuilder().setText("Save").setIndex(1).build()
        assertEquals("opt_a", QueryMatcher.find(nodes, query)?.nodeKey)
    }
}
