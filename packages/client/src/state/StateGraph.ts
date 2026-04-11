import Graph from 'graphology'

export interface StateNode {
  hash: string
  visitCount: number
  firstSeen: number
}

export interface StateEdge {
  action: string
  count: number
}

export class StateGraph {
  private graph = new Graph<StateNode, StateEdge>({ type: 'directed', multi: false })
  private currentHash: string | null = null

  record(hash: string, action?: string): void {
    if (!this.graph.hasNode(hash)) {
      this.graph.addNode(hash, { hash, visitCount: 0, firstSeen: Date.now() })
    }
    this.graph.updateNodeAttribute(hash, 'visitCount', v => (v ?? 0) + 1)

    if (this.currentHash && action) {
      const edgeKey = `${this.currentHash}->${hash}`
      if (!this.graph.hasEdge(edgeKey)) {
        this.graph.addEdgeWithKey(edgeKey, this.currentHash, hash, { action, count: 0 })
      }
      this.graph.updateEdgeAttribute(edgeKey, 'count', c => (c ?? 0) + 1)
    }

    this.currentHash = hash
  }

  export(): object {
    return this.graph.export()
  }

  get nodeCount(): number {
    return this.graph.order
  }
}
