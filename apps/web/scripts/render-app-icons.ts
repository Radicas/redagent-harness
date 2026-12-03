/** Render the RedAgent Web favicons and install icons with `pnpm --filter @deepseek-ai/dsh-web-frontend run render:app-icons`. */
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Directory containing the shipped Web application icons. */
export const ICON_OUTPUT_DIRECTORY = fileURLToPath(new URL('../public/', import.meta.url))

/** Fraction of the monogram size used for launchers that crop the tile. */
export const MASKABLE_ARTWORK_SCALE = 0.82

/** Radius guaranteed to remain visible under a platform mask, relative to the icon edge. */
export const MASKABLE_SAFE_RADIUS_RATIO = 0.4

/** Raster variants referenced by the manifest and the Apple touch link. */
export const APP_ICON_VARIANTS = [
  { file: 'icon-192.png', size: 192, kind: 'rounded' },
  { file: 'icon-512.png', size: 512, kind: 'rounded' },
  { file: 'icon-maskable-512.png', size: 512, kind: 'maskable' },
  { file: 'apple-touch-icon.png', size: 180, kind: 'tile' },
] as const

/**
 * Draw the R as an outline independent of installed fonts.
 * @param kind - Corner and safe-zone treatment for the target launcher.
 * @returns A stand-alone SVG with an opaque red tile behind the white monogram.
 */
export function tileDocument(kind: typeof APP_ICON_VARIANTS[number]['kind']): string {
  const corner = kind === 'rounded' ? ' rx="14.4"' : ''
  const transform = kind === 'maskable' ? ` transform="translate(32 32) scale(${MASKABLE_ARTWORK_SCALE}) translate(-32 -32)"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <rect width="64" height="64"${corner} fill="#be2035"/>
  <path${transform} fill="#fff" fill-rule="evenodd" d="M17 12h17c9 0 15 5 15 13 0 6-3 10-9 12l12 15H40L29 38h-3v14h-9zm9 8v10h8c4 0 6-2 6-5s-2-5-6-5z"/>
</svg>\n`
}

/** Rasterize the install tiles at four samples per pixel on each axis. */
export async function renderAppIcons() {
  const { default: sharp } = await import('sharp')
  return Promise.all(APP_ICON_VARIANTS.map(async (variant) => {
    const raster = await sharp(Buffer.from(tileDocument(variant.kind)), { density: 72 * 4 * variant.size / 64 }).png().toBuffer()
    const png = await sharp(raster).resize(variant.size, variant.size).png().toBuffer()
    return { variant, png }
  }))
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) {
  const icons = await renderAppIcons()
  await Promise.all([
    ...['favicon.svg', 'favicon-dark.svg'].map(file => writeFile(resolve(ICON_OUTPUT_DIRECTORY, file), tileDocument('rounded'))),
    ...icons.map(({ variant, png }) => writeFile(resolve(ICON_OUTPUT_DIRECTORY, variant.file), png)),
  ])
}
