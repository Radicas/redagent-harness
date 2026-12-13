import { resolve } from 'node:path'
import type { UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

const identitySpecifier = '../../../../../integrations/redpcb-host/identity.mjs'
const identityModule = resolve(import.meta.dirname, '../../../integrations/redpcb-host/identity.mjs')
const identityImportPlugin: NonNullable<UserConfig['plugins']> = [{
  name: 'ui-workspace-rededa-identity',
  resolveId(source) {
    if (source === identitySpecifier) return identityModule
    return null
  },
}]

const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'])

export default (options: Parameters<typeof bundle>[0]): UserConfig[] => bundle(options).map(config =>
  config.name?.endsWith('/client') === true
    ? { ...config, plugins: [config.plugins, identityImportPlugin] }
    : config,
)
