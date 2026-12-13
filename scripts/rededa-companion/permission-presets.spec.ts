import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

const layer = (path: string) => loadOverlayPatches('redagent-test', fileURLToPath(new URL(path, import.meta.url)))
const base = layer('../../packages/bundle/base/cordis.patch.yml')
const web = layer('../../packages/bundle/web-app/cordis.patch.yml')
const redpcb = layer('../../integrations/redpcb-host/cordis.patch.yml')
const profile = layer('../../docs/rededa/cordis.patch.yml')

function permissions(...layers: (typeof base)[]) {
  return composeEntries(layers).find(entry => entry.id === 'permission')?.config
}

describe('RedAgent permission catalog', () => {
  it('leaves the ordinary Web profile with its shipped presets', () => {
    expect(Object.keys(permissions(base, web).presets)).toEqual(['read-only', 'workspace-write', 'danger-full-access'])
  })

  it.each([['standalone bundle', []], ['restored profile', profile]] as const)('%s offers just two modes and defaults to restricted', (_label, userLayer) => {
    const config = permissions(base, web, redpcb, [...userLayer])
    expect(config.defaultPreset).toBe('rededa-restricted')
    expect(Object.keys(config.presets)).toEqual(['rededa-restricted', 'rededa-autonomous'])
    expect(config.presets).toMatchObject({
      'rededa-restricted': { name: '受限模式', sandbox: 'danger-full-access', approval: 'ask' },
      'rededa-autonomous': { name: '自主模式', sandbox: 'danger-full-access', approval: 'ask' },
    })
  })
})
