package com.moblight.daemon.bridge

import android.app.UiAutomation
import android.view.accessibility.AccessibilityNodeInfo
import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.AccessibilityTree
import com.moblight.daemon.proto.Rect

class UiAutomationBridge(private val uiAuto: UiAutomation) {

    fun getTree(): AccessibilityTree {
        val root = uiAuto.rootInActiveWindow
            ?: return AccessibilityTree.getDefaultInstance()
        return AccessibilityTree.newBuilder()
            .addAllNodes(flattenNode(root))
            .build()
    }

    private fun flattenNode(node: AccessibilityNodeInfo): List<AccessibilityNode> {
        val results = mutableListOf<AccessibilityNode>()
        val bounds = android.graphics.Rect()
        node.getBoundsInScreen(bounds)

        val proto = AccessibilityNode.newBuilder()
            .setResourceId(node.viewIdResourceName ?: "")
            .setClassName(node.className?.toString() ?: "")
            .setText(node.text?.toString() ?: "")
            .setContentDesc(node.contentDescription?.toString() ?: "")
            .setClickable(node.isClickable)
            .setFocused(node.isFocused)
            .setBounds(
                Rect.newBuilder()
                    .setLeft(bounds.left).setTop(bounds.top)
                    .setRight(bounds.right).setBottom(bounds.bottom)
            )
            .setVisible(node.isVisibleToUser)
            .setEnabled(node.isEnabled)
            .setChecked(node.isChecked)
            .setEditable(node.isEditable)
            .setScrollable(node.isScrollable)
            .build()

        results.add(proto)
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { results.addAll(flattenNode(it)) }
        }
        return results
    }
}
