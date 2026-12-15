/** RedPCB design units and the number of decimal places reported by the editor. */
import { z } from 'zod'

export const nanometers = { mils: 25400, millimeters: 1000000, inches: 25400000, microns: 1000, centimeters: 10000000 }
export const boardUnit = z.enum(Object.keys(nanometers))
export const boardAccuracy = z.int().min(0).max(4)
