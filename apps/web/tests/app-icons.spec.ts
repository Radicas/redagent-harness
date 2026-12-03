/** Verify the shipped favicon artwork and generated install icon pixels. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { ICON_OUTPUT_DIRECTORY, renderAppIcons, tileDocument } from '../scripts/render-app-icons.ts'
import { pngSize } from './png-size.ts'

describe('web application icons', () => {
  it('ships the same red tile and white monogram for light and dark browser tabs', async () => {
    for (const file of ['favicon.svg', 'favicon-dark.svg']) {
      const svg = await readFile(join(ICON_OUTPUT_DIRECTORY, file), 'utf8')
      expect(svg.trimEnd()).toBe(tileDocument('rounded').trimEnd())
      expect(svg).toContain('fill="#be2035"')
      expect(svg).toContain('fill="#fff"')
    }
  })

  it('ships the generated install artwork at the declared dimensions', async () => {
    for (const { variant, png } of await renderAppIcons()) {
      const shipped = await readFile(join(ICON_OUTPUT_DIRECTORY, variant.file))
      expect(pngSize(shipped)).toEqual([variant.size, variant.size])
      const pixels = (bytes: Buffer) => sharp(bytes).ensureAlpha().raw().toBuffer()
      expect((await pixels(shipped)).equals(await pixels(png)), variant.file).toBe(true)
    }
  })

  it('rejects non-PNG bytes and incomplete image headers', () => {
    expect(() => pngSize(Buffer.from('<svg/>'))).toThrow(/PNG IHDR/)
    expect(() => pngSize(Buffer.alloc(33))).toThrow(/PNG IHDR/)
  })
})
