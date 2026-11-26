package com.tetrip.daemon.server

import com.tetrip.daemon.proto.AccessibilityNode
import com.tetrip.daemon.proto.QueryLocator

/**
 * Locator matching, mirroring the client's TreeCache.query.
 *
 * All present fields must match (AND semantics); `index` then picks the nth
 * match in tree order.
 */
object QueryMatcher {

    /** The node [query] targets: its `index`-th match, or the first. */
    fun find(nodes: List<AccessibilityNode>, query: QueryLocator): AccessibilityNode? =
        matches(nodes, query).getOrNull(if (query.hasIndex()) query.index else 0)

    /** Every node matching [query], in tree order (ignores `index`). */
    fun matches(nodes: List<AccessibilityNode>, query: QueryLocator): List<AccessibilityNode> =
        nodes.filter { node ->
            (!query.hasResourceId()  || node.resourceId == query.resourceId ||
                                        node.resourceId.endsWith("/${query.resourceId}"))                &&
            (!query.hasText()        || hasText(node, query.text))                                      &&
            (!query.hasContentDesc() || node.contentDesc == query.contentDesc)                          &&
            (!query.hasClassName()   || node.className.lowercase().contains(query.className.lowercase()))
        }

    /**
     * Whether [node] shows [text]: its own text, or - for an input - its hint. A
     * View field's hint (`android:hint`, a TextInputLayout's label, a SearchBar's
     * placeholder) exists only as the field's hint; Compose shows a label or
     * placeholder as a text node of its own.
     */
    fun hasText(node: AccessibilityNode, text: String): Boolean =
        node.text == text || (node.editable && node.hint == text)
}
