import { FishLogo } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SidebarBrandMarkOwnerProps, SidebarBrandNameOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the official mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the official whale mark.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return <FishLogo size={size} />
}

/**
 * Render the product name without its independently slotted mark.
 * @param props - Localized label from the sidebar.
 * @returns the product name.
 */
export function OfficialBrandName({ label }: SidebarBrandNameOwnerProps) {
  return <span>{label}</span>
}
