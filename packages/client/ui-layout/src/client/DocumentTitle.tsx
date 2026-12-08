/** Browser title selection follows the active main panel without subscribing the frame. */
import { useEffect } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Props for the browser title projection. */
export type DocumentTitleProps = Pick<PropsRuntime<'root'>, 'useSessions' | 'usePanelInfo'> & {
  /** Build-configured or localized product title. */
  productTitle: string
}

/**
 * Project the selected durable session title into the browser title and
 * restore the build-selected product title when unmounted.
 * @param props - Selected session title projection.
 * @returns No rendered content.
 */
export function DocumentTitle({ useSessions, usePanelInfo, productTitle }: DocumentTitleProps): null {
  const showSessionTitle = usePanelInfo(info => info.activePanelId === null)
  const current = useSessions(state => Object.values(state.byId).find(session => (session.retainedBy.mainView ?? 0) > 0))
  const companion = current?.id.startsWith('rededa-') && location.hash.startsWith('#rededaDesign=') ? current.id : undefined
  const title = companion === undefined ? (showSessionTitle ? current?.title : undefined)
    : new URLSearchParams(location.hash.slice(1)).get('rededaDesign')?.split(/[\\/]/u).at(-1)
  useEffect(() => {
    document.title = title === undefined ? productTitle : `${title} — ${productTitle}`
    if (companion !== undefined) document.documentElement.dataset.rededaSession = companion
    return () => {
      document.title = productTitle
      if (companion !== undefined) delete document.documentElement.dataset.rededaSession
    }
  }, [productTitle, title, companion])
  return null
}
