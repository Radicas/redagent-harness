/** Product-line adapters for engineering conversations: one adapter decides how its product is found, verified, and described. */
/**
 * Build the adapter registry for engineering conversations.
 * @param initial - adapters available before any runtime registration.
 * @returns `match` by Session id plus `register`, which returns its disposer.
 */
export function createAdapterRegistry(initial = []) {
  const adapters = [...initial]
  return {
    /** Resolve the adapter that owns this Session id, or undefined when no product line matches. */
    match(sessionId) {
      return adapters.find(adapter => adapter.recognizes(sessionId))
    },
    /** Add one adapter; the returned disposer removes it. */
    register(adapter) {
      adapters.push(adapter)
      return () => {
        const index = adapters.indexOf(adapter)
        if (index >= 0) adapters.splice(index, 1)
      }
    },
  }
}
