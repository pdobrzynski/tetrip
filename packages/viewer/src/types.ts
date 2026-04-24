export type IndexEntry = {
  name:     string
  status:   string | undefined
  duration: number | undefined
  retries:  number
  savedAt:  number
  file?:    string
}

export type TraceEntry = {
  ms:        number
  kind:      'meta' | 'ui' | 'action' | 'navigation' | 'permission' | 'screenshot'
  [key: string]: unknown
}

export type Step = {
  type:   'action' | 'nav' | 'perm' | 'failure'
  index:  number
  entry:  TraceEntry
  events: TraceEntry[]
  ssUrl:  string | null
}

export type StepType = Step['type']
