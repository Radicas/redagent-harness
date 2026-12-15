/** Check the live editor after the host has opened and bound the assigned design. */
import { z } from 'zod'
import { designMatches } from '../adapters/pcb.js'
import { boardAccuracy, boardUnit } from './board-units.js'

const settings = z.object({ unit: boardUnit, accuracy: boardAccuracy })

/** Read-only readiness check. Routing comes exclusively from the current project binding. */
export const startEnvironment = {
  id: 'start-environment', version: 1,
  description: '工程实例 ready 后只读核验编辑器响应、当前设计和板单位精度。不会启动软件或新建板，不检查导出或丝印。参数为 {}。',
  input: z.strictObject({}),
  tools: { ping: 'bridge_ping_v1', design: 'ecad_design_inspect_v1', settings: 'design_setting_design_inspect_v1' },
  calls() {
    return { ping: {}, design: {}, settings: {} }
  },
  async query(_input, read, { designPath }) {
    const ping = await read('ping')
    if (ping?.pong !== true) return { status: 'failed', reason: 'invalid_ping_response' }
    const design = (await read('design'))?.design
    if (!designMatches(design, designPath)) return { status: 'failed', reason: 'open_design_mismatch' }
    const result = settings.safeParse(await read('settings'))
    if (!result.success) return { status: 'failed', reason: 'invalid_board_settings' }
    return {
      status: 'verified', designPath, designName: design.name, pong: true,
      units: result.data.unit, accuracy: result.data.accuracy,
    }
  },
}
