export type NodeTest = {
  batchId: string
  kind: 'delay' | 'download'
  controller: AbortController
}

export function createNodeTest(kind: NodeTest['kind']): NodeTest {
  return { batchId: crypto.randomUUID(), kind, controller: new AbortController() }
}

export async function runDownloads<T>(
  targets: readonly T[], mixed: boolean, signal: AbortSignal,
  measure: (target: T) => Promise<void>,
) {
  let cursor = 0
  async function worker() {
    while (!signal.aborted && cursor < targets.length) {
      await measure(targets[cursor++])
    }
  }
  await Promise.all(Array.from({ length: Math.min(targets.length, mixed ? 10 : 1) }, worker))
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

export async function runDelayPages<T>(
  targets: readonly T[], signal: AbortSignal, probe: (page: T[]) => Promise<void>, wait = pause,
) {
  for (let i = 0; i < targets.length && !signal.aborted; i += 1000) {
    if (i) await wait(1000, signal)
    if (signal.aborted) return
    await probe(targets.slice(i, i + 1000))
  }
}
