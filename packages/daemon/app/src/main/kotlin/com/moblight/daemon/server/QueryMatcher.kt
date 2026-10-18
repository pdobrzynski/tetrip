package com.moblight.daemon.server

import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.QueryLocator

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
            (!query.hasText()        || node.text == query.text)                                        &&
            (!query.hasContentDesc() || node.contentDesc == query.contentDesc)                          &&
            (!query.hasClassName()   || node.className.lowercase().contains(query.className.lowercase()))
        }
}
