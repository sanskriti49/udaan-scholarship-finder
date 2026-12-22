export function newerRun(current, incoming) {
  if (current?.runId !== incoming.runId) return incoming;
  if (current.revision > incoming.revision) return current;
  if (current.revision === incoming.revision) {
    const isExpired = run => ['interrupted', 'queued'].includes(run.status);
    if (current.status === 'interrupted' && incoming.status === 'queued') return current;
    if (isExpired(current) && incoming.status === 'running') return current;
    if (current.status === 'running' && isExpired(incoming)) {
      return (current.events?.length ?? 0) > (incoming.events?.length ?? 0) ? { ...incoming, events: current.events } : incoming;
    }
  }
  if (current.revision === incoming.revision && (current.events?.length ?? 0) > (incoming.events?.length ?? 0)) return current;
  return incoming;
}

export function mergeRunHistory(current, incoming) {
  const byId = new Map(current.map(run => [run.runId, run]));
  for (const run of incoming) byId.set(run.runId, newerRun(byId.get(run.runId), run));
  return [...byId.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 12);
}
