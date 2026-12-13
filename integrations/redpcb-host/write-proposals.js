import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const unavailable = reason => ({ status: 'unavailable', reason })
const object = value => typeof value === 'object' && value !== null
const maxJsonBytes = 64 * 1024

function sameOwner(a, b) {
  return a.child === b.child && a.parent === b.parent && a.generation === b.generation && a.tool === b.tool && a.designPath === b.designPath && a.scope === b.scope && a.accessDetail === b.accessDetail
}

/** Instance-local, one-use write proposals. isCurrent authenticates both live Agents and the design binding. */
export function createWriteProposals({ isCurrent, now = () => performance.now(), ttlMs = 300_000, maxEntries = 128 }) {
  if (typeof isCurrent !== 'function' || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 2_147_483_647 || !Number.isSafeInteger(maxEntries) || maxEntries < 1) {
    throw new TypeError('Write proposals require a live identity check, a positive timer interval and a positive entry limit.')
  }
  const records = new Map()
  function forget(r) {
    if (!records.delete(r.proposalId)) return
    clearTimeout(r.timer)
    r.input?.removeEventListener('abort', r.cancel)
    r.decision.resolve(false)
    r.lifetime.abort()
  }
  function discardWhere(predicate) {
    for (const r of records.values()) if (predicate(r)) forget(r)
  }
  function current(owner) {
    try { return isCurrent(owner) === true } catch (error) { return false }
  }
  function usable(r) {
    if (!r || records.get(r.proposalId) !== r) return false
    if (now() < r.expires && current(r.owner)) return true
    forget(r)
    return false
  }
  return {
    /** Hold a snapshot for the original write call. Duplicates never obtain its claim handle. */
    prepare({ child, parent, generation, tool, designPath, args, accessDetail, scope }, input) {
      if (!object(child) || !object(parent) || child === parent || !object(generation) || typeof tool !== 'string' || !tool || tool.length > 512 || typeof designPath !== 'string' || !designPath || designPath.length > 32767) return unavailable('invalid_proposal')
      const owner = { child, parent, generation, tool, designPath, accessDetail, scope }
      if (input?.aborted || !current(owner)) return unavailable('binding_changed')
      let snapshot
      try {
        if (!object(args) || Array.isArray(args)) return unavailable('invalid_arguments')
        const encoded = JSON.stringify(args)
        if (Buffer.byteLength(encoded) > maxJsonBytes) return unavailable('arguments_too_large')
        snapshot = JSON.parse(encoded)
        if (!isDeepStrictEqual(snapshot, args)) return unavailable('invalid_arguments')
      } catch (error) { return unavailable('invalid_arguments') }
      discardWhere(r => now() >= r.expires)
      for (const r of records.values()) {
        if (sameOwner(owner, r.owner) && isDeepStrictEqual(r.args, snapshot)) return unavailable('proposal_busy')
      }
      if (records.size >= maxEntries) return unavailable('proposal_capacity')
      const proposalId = randomUUID()
      const r = {proposalId, owner, args: snapshot, state: 'pending', expires: now() + ttlMs, input, decision: Promise.withResolvers(), lifetime: new AbortController()}
      r.cancel = () => forget(r)
      r.timer = setTimeout(r.cancel, ttlMs).unref()
      records.set(proposalId, r)
      input?.addEventListener('abort', r.cancel, {once:true})
      return {status:'approval_required', proposalId}
    },
    /** Wait for review without retaining the worker beyond its call or design lifetime. */
    async waitForDecision(proposalId, child, signal) {
      const r = records.get(proposalId)
      if (!r || r.owner.child !== child || !usable(r)) return false
      if (signal?.aborted) { forget(r); return false }
      // prepare already owns its signal; an independent wait signal can withdraw the same request.
      const extra = signal !== r.input ? signal : undefined
      extra?.addEventListener('abort', r.cancel, {once:true})
      try { return await r.decision.promise && usable(r) }
      finally { extra?.removeEventListener('abort', r.cancel) }
    },
    /** Ask the exact parent once, withdrawing both the question and the waiter on expiry or teardown. */
    async approve(parent, proposalId, decide) {
      const r = records.get(proposalId)
      if (!r || parent !== r.owner.parent || !usable(r)) return unavailable('proposal_unavailable')
      if (r.state !== 'pending') return unavailable('proposal_already_reviewed')
      r.state = 'deciding'
      let granted
      try {
        const response = decide({...r.owner, proposalId, args:structuredClone(r.args), signal:r.lifetime.signal})
        granted = await Promise.race([response, r.decision.promise])
      } catch (error) { granted = false }
      if (!usable(r)) return unavailable('proposal_unavailable')
      if (r.owner.accessDetail ? granted !== 'once' && granted !== 'session' : granted !== true) { forget(r); return unavailable('not_approved') }
      r.choice = granted
      r.state = 'approved'
      r.decision.resolve(true)
      return {status:'approved', proposalId}
    },
    /** Synchronously claim an existing reviewed request; no child call is issued by this store. */
    consume(proposalId, action) {
      const r = records.get(proposalId)
      if (!usable(r) || r.state !== 'approved' || !sameOwner(r.owner, action) || !isDeepStrictEqual(r.args, action.args)) return unavailable('proposal_unavailable')
      forget(r)
      return {status:'authorized', args:r.args, ...(r.owner.accessDetail ? {choice:r.choice} : {})}
    },
    disposeAgent(agent) { discardWhere(r => agent === r.owner.parent || agent === r.owner.child) },
    disposeGeneration(generation) { discardWhere(r => generation === r.owner.generation) },
    clear() { discardWhere(() => true) },
  }
}
