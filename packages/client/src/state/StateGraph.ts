/**
 * Tracks the most recent state hash so navigation events can name the
 * previous screen. Visit counts and edge tracking were unused — kept the
 * surface minimal until a public consumer exists for them.
 */
export class StateGraph {
  private _currentHash: string | null = null
  private readonly seen = new Set<string>()

  get currentHash(): string | null {
    return this._currentHash
  }

  /** Records a state visit. Returns true the first time `hash` is seen. */
  record(hash: string): boolean {
    const isNew = !this.seen.has(hash)
    this.seen.add(hash)
    this._currentHash = hash
    return isNew
  }

  get nodeCount(): number {
    return this.seen.size
  }
}
