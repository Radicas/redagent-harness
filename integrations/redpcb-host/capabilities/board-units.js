/** RedPCB design units and the number of decimal places reported by the editor. */
import { z } from 'zod'

export const nanometers = { mils: 25400, millimeters: 1000000, inches: 25400000, microns: 1000, centimeters: 10000000 }
export const inputUnits = { mil: 'mils', mm: 'millimeters', inch: 'inches', um: 'microns', cm: 'centimeters' }
export const boardUnit = z.enum(Object.keys(nanometers))
export const boardAccuracy = z.int().min(0).max(4)

/** Convert a signed distance to the nearest editor tick, rounding halves away from zero.
 * @param value - signed distance in the requested unit.
 * @param unit - caller's unit abbreviation.
 * @param board - editor unit and precision.
 * @returns integer ticks, checked for safe range by the caller.
 */
export function boardTicks(value, unit, { units, accuracy }) {
  return Math.sign(value) * Math.round(Math.abs(value) * nanometers[inputUnits[unit]] * 10 ** accuracy / nanometers[units])
}
