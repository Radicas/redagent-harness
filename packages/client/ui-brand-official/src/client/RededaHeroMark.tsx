/** RedEDA mark leading the blank-home headline. */
import type { HeroBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Square edge requested by the blank home; the mark stays square. */
export type RededaHeroMarkProps = HeroBrandMarkOwnerProps

/**
 * Draw the RedEDA app mark at the size the blank home requests.
 * @param props - the requested square edge in pixels.
 * @returns the brand mark image.
 */
export function RededaHeroMark({ size }: RededaHeroMarkProps) {
  return (
    <img
      src="/rededa-mark.png"
      alt=""
      width={size}
      height={size}
      draggable={false}
      style={{ display: 'block', borderRadius: Math.round(size * 0.22), objectFit: 'contain' }}
    />
  )
}
