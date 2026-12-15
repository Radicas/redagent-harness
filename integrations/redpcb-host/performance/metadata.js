/** Fingerprint the loaded business definitions once, never from a user's working directory. */
import { createHash } from 'node:crypto'
import host from '../package.json' with { type: 'json' }

/**
 * @param actions Enabled actions including resolved skill bodies.
 * @param capabilities Loaded editor declarations.
 * @returns Host version, action/declaration fingerprint and optional launcher revision.
 */
export function buildMetadata(actions, capabilities = new Map()) {
  const hash = createHash('sha256').update(JSON.stringify([[...actions], [...capabilities]])).digest('hex')
  const revision = process.env.REDEDA_HOST_REVISION
  return { hostVersion: host.version, businessVersion: `sha256:${hash}`,
    commit: /^[a-f0-9]{40}$/u.test(revision ?? '') ? revision : null }
}
