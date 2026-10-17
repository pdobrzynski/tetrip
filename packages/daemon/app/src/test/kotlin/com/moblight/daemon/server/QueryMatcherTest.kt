package com.moblight.daemon.server

import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.QueryLocator
import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Runs the locator matching contract shared with the client (testdata/query-vectors.json). */
class QueryMatcherTest {

    // Unit tests run with the module directory (packages/daemon/app) as working directory.
    private val vectors = JSONObject(File("../../../testdata/query-vectors.json").readText())

    private fun node(json: JSONObject): AccessibilityNode = AccessibilityNode.newBuilder()
        .setNodeKey(json.getString("node_key"))
        .setResourceId(json.optString("resource_id"))
        .setClassName(json.optString("class_name"))
        .setText(json.optString("text"))
        .setContentDesc(json.optString("content_desc"))
        .setRoleDescription(json.optString("role_description"))
        .setClickable(json.optBoolean("clickable"))
        .setLongClickable(json.optBoolean("long_clickable"))
        .setCheckable(json.optBoolean("checkable"))
        .setEditable(json.optBoolean("editable"))
        .build()

    private fun query(json: JSONObject): QueryLocator = QueryLocator.newBuilder().apply {
        if (json.has("resource_id"))  resourceId  = json.getString("resource_id")
        if (json.has("text"))         text        = json.getString("text")
        if (json.has("content_desc")) contentDesc = json.getString("content_desc")
        if (json.has("class_name"))   className   = json.getString("class_name")
        if (json.has("name"))         name        = json.getString("name")
        if (json.has("role"))         role        = json.getString("role")
        if (json.has("index"))        index       = json.getInt("index")
    }.build()

    @Test
    fun `every shared query vector matches the expected nodes`() {
        val trees = vectors.getJSONObject("trees")
        val cases = vectors.getJSONArray("cases")
        val failures = mutableListOf<String>()

        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val treeJson = trees.getJSONArray(case.getString("tree"))
            val nodes = (0 until treeJson.length()).map { node(treeJson.getJSONObject(it)) }
            val q = query(case.getJSONObject("query"))
            val expected = case.getJSONArray("expect").let { arr -> (0 until arr.length()).map { arr.getString(it) } }

            val actual = if (q.hasIndex()) listOfNotNull(QueryMatcher.find(nodes, q)?.nodeKey)
                         else QueryMatcher.matches(nodes, q).map { it.nodeKey }
            if (actual != expected) {
                failures += "${case.getString("tree")} ${case.getJSONObject("query")}: expected $expected, got $actual"
            }
        }

        assertEquals(failures.joinToString("\n"), 0, failures.size)
    }
}
