import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Build configurations run outside both application compiler programs.
const configUrl = new URL('../tsdown.config.ts', import.meta.url).href

interface IdentityResolver {
  readonly name: string
  readonly resolveId: (source: string, importer?: string) => string | null
}

function findResolver(plugins: unknown, name: string): IdentityResolver | undefined {
  if (!Array.isArray(plugins)) return undefined
  for (const item of plugins) {
    if (Array.isArray(item)) {
      const nested = findResolver(item, name)
      if (nested !== undefined) return nested
    } else if (typeof item === 'object' && item !== null && 'name' in item && item.name === name
      && 'resolveId' in item && typeof item.resolveId === 'function') {
      return item as IdentityResolver
    }
  }
  return undefined
}

describe('ui-workspace Client bundle', () => {
  it('resolves the emitted RedEDA identity import to the existing integration source', async () => {
    const { default: config } = await import(configUrl)
    const configs: { name?: string; plugins?: unknown }[] = config({ env: { DSH_BUILD_FACE: 'client' } })
    const client = configs.find(candidate => candidate.name?.endsWith('/client'))
    const plugin = findResolver(client?.plugins, 'ui-workspace-rededa-identity')
    expect(plugin?.resolveId(
      '../../../../../integrations/redpcb-host/identity.mjs',
      'C:/Repos/redAgent/packages/client/ui-workspace/lib/types/client/rededa-design.js',
    )).toBe(resolve(import.meta.dirname, '../../../../integrations/redpcb-host/identity.mjs'))
  })
})
