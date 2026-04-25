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
  private _currentHash: string | null = null

  get currentHash(): string | null {
    return this._currentHash
  }

  /**
   * Records a state visit and returns `true` when `hash` is seen for the
   * first time (i.e. the transition is a navigation to a brand-new screen).
   */
  record(hash: string, action?: string): boolean {
    const isNew = !this.graph.hasNode(hash)
    if (isNew) {
      this.graph.addNode(hash, { hash, visitCount: 0, firstSeen: Date.now() })
    }
    this.graph.updateNodeAttribute(hash, 'visitCount', (v) => (v ?? 0) + 1)

    if (this._currentHash && action) {
      const edgeKey = `${this._currentHash}->${hash}`
      if (!this.graph.hasEdge(edgeKey)) {
        this.graph.addEdgeWithKey(edgeKey, this._currentHash, hash, { action, count: 0 })
      }
      this.graph.updateEdgeAttribute(edgeKey, 'count', (c) => (c ?? 0) + 1)
    }

    this._currentHash = hash
    return isNew
  }

  export(): object {
    return this.graph.export()
  }

  get nodeCount(): number {
    return this.graph.order
  }
}
