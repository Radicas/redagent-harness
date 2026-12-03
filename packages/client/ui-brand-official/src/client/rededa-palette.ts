/**
 * RedEDA industrial palette layered over the built-in `--dsw-*` alias tokens.
 *
 * The token sheet (`ui-theme/src/styles/design-platform.css`) is the single
 * colour authority for every feature package, so overriding the alias layer
 * recolours the whole client without touching component CSS. Values mirror the
 * RedEDA desktop dock theme: black-to-graphite panel stack, 1px grey hairlines,
 * `#0d99ff` accent, and a compact 4/6/8/10px radius scale.
 *
 * Layer semantics come from `ThemeTokenOverrides`: the active colour scheme
 * picks `light` or `dark`. Both entries carry the industrial palette, so the
 * deployment stays dark even when the user preference resolves to light; the
 * profile pins `ui-theme.preference: dark` so native controls follow.
 * @module @deepseek-ai/dsh-client-ui-brand-official/client/rededa-palette
 */

/** Alias-layer overrides applied through `ctx.theme.overrideTokens`. */
export const REDEDA_TOKENS: Record<string, { light: string; dark: string }> = (() => {
  /** Industrial surface stack shared by both colour schemes. */
  const palette: Record<string, string> = {
    // Surfaces: black canvas under a graphite panel stack.
    '--dsw-alias-bg-base': '#242424',
    '--dsw-alias-bg-layer-1': '#2a2a2a',
    '--dsw-alias-bg-layer-2': '#2f2f2f',
    '--dsw-alias-bg-layer-3': '#353535',
    '--dsw-alias-bg-overlay': '#353535',
    '--dsw-alias-bg-skeleton': 'rgba(255, 255, 255, 0.08)',
    '--dsw-alias-card-fill': '#313131',
    '--dsw-alias-card-fill-hover': '#373737',
    '--dsw-specific-sidebar-fill': '#2c2c2c',
    '--dsw-specific-sidebar-nav-item-active': '#1a6094',
    '--dsw-specific-sidebar-nav-item-active-accent': '#1a6094',
    '--dsw-specific-input-major': '#1f2123',
    '--dsw-specific-bubble': '#383838',
    '--dsw-specific-bubble-highlight': '#414141',
    '--dsw-specific-selector': '#353535',
    '--dsw-specific-tip': '#353535',
    '--dsw-specific-menu': 'rgba(44, 44, 44, 0.94)',
    '--dsw-menu-surface-fill': 'rgba(44, 44, 44, 0.94)',
    '--dsw-alias-menu-group-header-fill': 'rgba(44, 44, 44, 0.98)',
    '--dsw-alias-hovercard-bg': '#353535',
    '--dsw-alias-toast-bg': '#3b3b3b',
    '--dsw-alias-tooltip-bg': '#3b3b3b',

    // Hairlines: visible 1px greys instead of the upstream alpha-white ladder.
    '--dsw-alias-border-l1': '#3a3a3a',
    '--dsw-alias-border-l2': '#464646',
    '--dsw-alias-border-l3': '#535353',
    '--dsw-alias-border-l4': '#5f5f5f',
    '--dsw-alias-border-l2-darkmode-thin': '#464646',
    '--dsw-alias-border-selected': '#0d99ff',
    '--dsw-alias-border-inverted': 'rgba(255, 255, 255, 0.06)',
    '--dsw-alias-border-inverted2': 'rgba(255, 255, 255, 0.08)',

    // Type: bright primary down to placeholder grey.
    '--dsw-alias-label-primary': '#f1f1f1',
    '--dsw-alias-label-primary-bluish': '#f1f1f1',
    '--dsw-alias-label-primary-dimmed': '#e5e5e5',
    '--dsw-alias-label-secondary': '#c4c4c4',
    '--dsw-alias-label-tertiary': '#b7b7b7',
    '--dsw-alias-label-caption': '#989898',
    '--dsw-alias-label-dimmed': '#7b7b7b',
    '--dsw-alias-label-primary-foreground': '#ffffff',
    '--dsw-alias-label-on-color': '#ffffff',
    '--dsw-alias-label-shimmer': 'rgba(241, 241, 241, 0.45)',

    // Accent: RedEDA blue only on lines, selection, links and primary fills.
    '--dsw-alias-brand-primary': '#0d99ff',
    '--dsw-alias-brand-primary-invert': '#1a6094',
    '--dsw-alias-brand-primary-new-colorprimary-new-color': '#0d99ff',
    '--dsw-alias-brand-text': '#ffffff',
    '--dsw-alias-link': '#67b8ff',
    '--dsw-alias-toast-action': '#67b8ff',
    '--dsw-alias-state-business-primary': '#0d99ff',
    '--dsw-alias-state-business-tertiary': '#1a6094',
    '--dsw-alias-trajectory-accent': '#0d99ff',
    '--dsw-alias-appearance-selected-border': '#0d99ff',

    // Control fills.
    '--dsw-alias-button-primary-fill': '#0d99ff',
    '--dsw-alias-button-primary-hover': '#00c3ff',
    '--dsw-alias-button-primary-dimmed': '#1a6094',
    '--dsw-alias-button-info-fill': '#0d99ff',
    '--dsw-alias-button-info-hover': '#00c3ff',
    '--dsw-alias-button-elevated-fill': '#353535',
    '--dsw-alias-button-floating-fill': '#3b3b3b',
    '--dsw-alias-button-floating-hover': '#454545',
    '--dsw-alias-button-contrast-fill': '#f1f1f1',
    '--dsw-alias-button-ghost-active-fill': '#2f2f2f',
    '--dsw-alias-button-ghost-active-border': '#535353',
    '--dsw-alias-button-ghost-active-hover': '#353535',
    '--dsw-alias-interactive-bg-hover': 'rgba(255, 255, 255, 0.07)',
    '--dsw-alias-interactive-bg-active': 'rgba(255, 255, 255, 0.12)',
    '--dsw-alias-interactive-bg-hover-accent': 'rgba(13, 153, 255, 0.18)',
    '--dsw-alias-appearance-selected-fill': '#1a6094',

    // Status colours keep their semantic hue from the dock theme.
    '--dsw-alias-state-error-primary': '#fe5f5f',
    '--dsw-alias-state-error-secondary': '#fe5f5f',
    '--dsw-alias-state-success-primary': '#67c23a',
    '--dsw-alias-state-success-secondary': '#67c23a',
    '--dsw-alias-state-warn-primary': '#e6a23c',
    '--dsw-alias-state-warn-secondary': '#e6a23c',

    // Markdown and code.
    '--dsw-alias-markdown-inline-code': '#1a1a1a',
    '--dsw-alias-markdown-code-block': '#111111',
    '--dsw-alias-markdown-code-block-banner': '#1a1a1a',
    '--dsw-alias-markdown-citation': '#313131',
    '--dsw-alias-markdown-placeholder': '#2a2a2a',
    '--dsw-alias-markdown-tag': '#353535',

    // Chrome details.
    '--dsw-alias-scrollbar-bg-l1': '#2c2c2c',
    '--dsw-alias-scrollbar-hover-l1': '#7b7b7b',
    '--dsw-alias-turn-trigger-bg': 'rgba(255, 255, 255, 0.07)',
    '--dsw-alias-turn-trigger-bg-hover': 'rgba(255, 255, 255, 0.12)',
    '--dsw-menu-backdrop-filter': 'none',

    // Flatter corner scale: the dock reads as a panel, not a card.
    '--dsw-radius-xs': '4px',
    '--dsw-radius-sm': '4px',
    '--dsw-radius-md': '6px',
    '--dsw-radius-lg': '8px',
    '--dsw-radius-xl': '10px',
    '--dsw-radius-panel': '8px',
  }

  return Object.fromEntries(Object.entries(palette).map(([name, value]) => [name, { light: value, dark: value }]))
})()
