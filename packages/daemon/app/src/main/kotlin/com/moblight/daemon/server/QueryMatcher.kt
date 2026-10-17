package com.moblight.daemon.server

import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.QueryLocator

/**
 * Locator matching, mirroring the client's TreeCache.query / roleMatch.ts.
 * testdata/query-vectors.json is the contract both sides are tested against.
 *
 * All present fields must match (AND semantics); `index` then picks the nth
 * match in tree order. With a role, the role and accessible name may come from
 * a control's non-actionable descendants - Compose often spreads one control
 * over several nodes (clickable node, label child, role-marker child).
 */
object QueryMatcher {

    private val CLASS_RULES: Map<String, (String) -> Boolean> = mapOf(
        "button"   to { c -> c.endsWith("Button") && !c.endsWith("RadioButton") && !c.endsWith("ToggleButton") && c != "CompoundButton" },
        "textbox"  to { c -> c.endsWith("EditText") || c.endsWith("AutoCompleteTextView") },
        "checkbox" to { c -> c.endsWith("CheckBox") },
        "radio"    to { c -> c.endsWith("RadioButton") },
        "switch"   to { c -> c.endsWith("Switch") || c.endsWith("SwitchCompat") || c.endsWith("SwitchMaterial") },
        "slider"   to { c -> c.endsWith("SeekBar") || c.endsWith("Slider") },
        "img"      to { c -> c.endsWith("ImageView") },
        "tab"      to { c -> c.endsWith("TabView") },
    )

    /** roleDescription values that name a role differently. */
    private val ROLE_DESCRIPTION_ALIASES = mapOf("image" to "img")

    /** Roles of controls: the matching node itself must be actionable. */
    private val INTERACTIVE_ROLES = setOf("button", "textbox", "checkbox", "radio", "switch", "tab")

    /** The node [query] targets: its `index`-th match, or the first. */
    fun find(nodes: List<AccessibilityNode>, query: QueryLocator): AccessibilityNode? =
        matches(nodes, query).getOrNull(if (query.hasIndex()) query.index else 0)

    /** Every node matching [query], in tree order (ignores `index`). */
    fun matches(nodes: List<AccessibilityNode>, query: QueryLocator): List<AccessibilityNode> {
        val byFields = nodes.filter { node ->
            (!query.hasResourceId()  || node.resourceId == query.resourceId ||
                                        node.resourceId.endsWith("/${query.resourceId}"))                &&
            (!query.hasText()        || node.text == query.text)                                        &&
            (!query.hasContentDesc() || node.contentDesc == query.contentDesc)                          &&
            (!query.hasClassName()   || node.className.lowercase().contains(query.className.lowercase())) &&
            // Without a role, `name` is the node's own text or content description.
            (!query.hasName() || query.hasRole() || node.text == query.name || node.contentDesc == query.name)
        }
        if (!query.hasRole()) return byFields
        return matchRole(byFields, nodes, query.role, if (query.hasName()) query.name else null)
    }

    private fun matchRole(
        candidates: List<AccessibilityNode>,
        all: List<AccessibilityNode>,
        role: String,
        name: String?,
    ): List<AccessibilityNode> {
        val r = role.lowercase()
        val interactive = r in INTERACTIVE_ROLES
        return candidates.filter { node ->
            if (interactive && !isActionable(node)) return@filter false
            val own = hasOwnRole(node, r)
            if (!own && !interactive) return@filter false
            val descendants = if (interactive || name != null) ownDescendants(node, all) else emptyList()
            if (!own && descendants.none { hasOwnRole(it, r) }) return@filter false
            name == null || (listOf(node) + descendants).any { it.text == name || it.contentDesc == name }
        }
    }

    private fun hasOwnRole(node: AccessibilityNode, role: String): Boolean {
        val description = node.roleDescription.lowercase()
        if (description.isNotEmpty() && (ROLE_DESCRIPTION_ALIASES[description] ?: description) == role) return true
        return CLASS_RULES[role]?.invoke(node.className.substringAfterLast('.')) ?: false
    }

    private fun isActionable(n: AccessibilityNode) = n.clickable || n.editable || n.longClickable || n.checkable

    /** Tree path of a node: the part of its key after the last ':' (e.g. "w12/3/1"). */
    private fun pathOf(n: AccessibilityNode) = n.nodeKey.substringAfterLast(':')

    /** Everything below [node] except what sits inside a nested actionable descendant. */
    private fun ownDescendants(node: AccessibilityNode, all: List<AccessibilityNode>): List<AccessibilityNode> {
        val prefix = pathOf(node) + "/"
        val below = all.filter { pathOf(it).startsWith(prefix) }
        val nested = below.filter(::isActionable).map { pathOf(it) + "/" }
        return below.filter { d -> !isActionable(d) && nested.none { pathOf(d).startsWith(it) } }
    }
}
