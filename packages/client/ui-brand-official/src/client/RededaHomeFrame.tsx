/** Home frame layer: paints the RedEDA dock backdrop behind the blank home screen. */
import type { ReactNode } from 'react'
import type { HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import css from './RededaHomeFrame.module.css'

/** Home state plus the wrapped Conversation scroll body. */
export type RededaHomeFrameProps = HeroFrameOwnerProps & { children: ReactNode }

/**
 * Wrap the Conversation scroll body and, while the home is shown, paint the
 * RedEDA backdrop image below the Conversation content.
 * @param props - the home state and the wrapped scroll body.
 * @returns a layout-neutral frame around the children.
 */
export function RededaHomeFrame({ hero, children }: RededaHomeFrameProps) {
  return (
    <div className={css.layer}>
      {hero && <div className={css.backdrop} data-rededa-home-backdrop="" aria-hidden="true" />}
      {children}
    </div>
  )
}
