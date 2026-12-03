/** RedEDA brand occupants: the alias-token palette, the home backdrop frame, and the profile-gated sidebar brand slots. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import { RededaHomeFrame } from './RededaHomeFrame.tsx'
import { RededaHeroMark } from './RededaHeroMark.tsx'
import { OfficialBrandMark, OfficialBrandName } from './Brand.tsx'
import { REDEDA_TOKENS } from './rededa-palette.ts'

/** Required services: the UI slot registry and the theme registry that hosts the alias-token override layer. */
export const inject = ['slots', 'theme']

/** Override-layer identity for the RedEDA palette; `overrideTokens` keeps one layer per source. */
const REDEDA_TOKEN_SOURCE = 'dsh-client-ui-brand-official/rededa'

/**
 * Install the RedEDA alias-token layer, frame the blank home with the RedEDA backdrop, and fill official sidebar artwork.
 * The token layer is installed first so a teardown removes it with the fiber.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.theme.overrideTokens(REDEDA_TOKEN_SOURCE, REDEDA_TOKENS), 'rededa brand token layer')
  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
    name: 'conversation.hero.frame',
    id: 'rededa-home-backdrop',
  }, RededaHomeFrame))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({
    name: 'conversation.hero.brand.mark',
  }, RededaHeroMark))
  if (process.env.DSH_CLIENT_BUILD_PROFILE !== 'official') return
  ctx.slots.inject('sidebar.brand.mark', () =>
    ctx.slots.inject('sidebar.brand.name', function* () {
      yield ctx.slots.register({ name: 'sidebar.brand.mark' }, OfficialBrandMark)
      yield ctx.slots.register({ name: 'sidebar.brand.name' }, OfficialBrandName)
    }))
}
