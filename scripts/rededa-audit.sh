#!/bin/bash
# RedEDA customization audit: reports whether every customization anchor still
# exists after an upstream DSH upgrade. Static checks only (files + grep); the
# runtime result still needs a build and a screenshot pass.
#
# Usage: bash scripts/rededa-audit.sh
set -uo pipefail
cd "$(dirname "$0")/.."

pass=0
fail=0

check_file() {
  local id="$1" path="$2" note="${3:-}"
  if [ -f "$path" ]; then
    printf 'PASS  %-22s %s\n' "$id" "$path"
    pass=$((pass + 1))
  else
    printf 'MISSING %-19s %s  %s\n' "$id" "$path" "$note"
    fail=$((fail + 1))
  fi
}

check_grep() {
  local id="$1" path="$2" pattern="$3" note="${4:-}"
  if [ ! -f "$path" ]; then
    printf 'MISSING %-19s %s  (file absent) %s\n' "$id" "$path" "$note"
    fail=$((fail + 1))
  elif grep -q "$pattern" "$path"; then
    printf 'PASS  %-22s %s\n' "$id" "$path"
    pass=$((pass + 1))
  else
    printf 'MISSING %-19s %s  (no "%s") %s\n' "$id" "$path" "$pattern" "$note"
    fail=$((fail + 1))
  fi
}

echo '== L1 theme tokens =='
check_file  'L1 palette-file'   'packages/client/ui-brand-official/src/client/rededa-palette.ts'
check_grep  'L1 palette-const'  'packages/client/ui-brand-official/src/client/rededa-palette.ts' 'REDEDA_TOKENS'
check_grep  'L1 overrideTokens' 'packages/client/ui-brand-official/src/client/index.ts' 'ctx.theme.overrideTokens'
check_grep  'L1 theme-api'      'packages/client/ui-theme/src/client/index.ts' 'overrideTokens(source: string'

echo '== L2 slot assembly =='
check_file  'L2 home-frame'     'packages/client/ui-brand-official/src/client/RededaHomeFrame.tsx'
check_file  'L2 home-frame-css' 'packages/client/ui-brand-official/src/client/RededaHomeFrame.module.css'
check_file  'L2 hero-mark'      'packages/client/ui-brand-official/src/client/RededaHeroMark.tsx'
check_grep  'L2 frame-slot'     'packages/client/ui-brand-official/src/client/index.ts' "conversation.hero.frame"
check_grep  'L2 mark-slot'      'packages/client/ui-brand-official/src/client/index.ts' "conversation.hero.brand.mark"
check_grep  'L2 upstream-slot'  'packages/client/ui-conversation/src/client/contract/slots.ts' "conversation.hero.brand.mark"

echo '== L3 component source =='
check_grep  'L3 sidebar-hidden' 'packages/client/ui-sidebar/src/client/SidebarRoot.tsx' 'HIDDEN_PANEL_IDS' 're-apply the visiblePanels filter'
check_grep  'L3 sidebar-brand'  'packages/client/ui-sidebar/src/client/SidebarRoot.tsx' 'function BrandLogo' 're-apply the RedEDA mark fallback'
check_grep  'L3 sidebar-css'    'packages/client/ui-sidebar/src/client/SidebarRoot.module.css' '.brandLogo'
check_grep  'L3 fixed-panel'    'packages/client/ui-sidebar/src/client/panel-pins.ts' "FIXED_PANEL_ID = 'plugins'" 'upstream constant changed'
check_grep  'L3 settings-allow' 'packages/client/ui-settings-general/src/client/index.ts' 'VISIBLE_SECTION_IDS' 're-apply the section filter'
check_grep  'L3 settings-src'   'packages/client/ui-settings-general/src/client/index.ts' "slots.entries('settings.section')" 'nav data source moved'

echo '== L4 copy =='
check_grep  'L4 brand-name'     'packages/client/locale/src/locales/en.ts' "brand.localBuild': 'RedEDA'"
check_grep  'L4 hero-headline'  'packages/client/ui-conversation/src/client/locales.ts' "hero.headline': 'From idea to layout'"
check_grep  'L4 hero-badge'     'packages/client/ui-conversation/src/client/locales.ts' "hero.preview': 'RedEDA'"
check_grep  'L4 welcome'        'packages/client/ui-settings-models/src/client/locales.ts' 'RedEDA is ready'

echo '== L5 shell assets =='
check_file  'L5 favicon'        'apps/web/public/favicon.png'
check_file  'L5 mark'           'apps/web/public/rededa-mark.png'
check_file  'L5 home-bg'        'apps/web/public/rededa-home-bg.png'
check_file  'L5 mobile-bg'      'apps/web/public/rededa-home-bg-mobile.png'
check_grep  'L5 page-title'     'apps/web/index.html' '<title>RedEDA</title>'
check_grep  'L5 manifest'       'apps/web/public/manifest.webmanifest' '"name": "RedEDA"'

echo '== L6 RedPCB integration =='
check_file  'L6 binding'          'integrations/redpcb-host/binding.js'
check_grep  'L6 binding-factory'  'integrations/redpcb-host/binding.js' 'createBindings'
check_file  'L6 prompt'           'integrations/redpcb-host/prompt.js'
check_grep  'L6 prompt-section'   'integrations/redpcb-host/prompt.js' 'redpcb:design-binding'
check_file  'L6 mcp-tools'        'integrations/redpcb-host/mcp-tools.js'
check_file  'L6 adapter-registry' 'integrations/redpcb-host/adapters/registry.js'
check_file  'L6 adapter-pcb'      'integrations/redpcb-host/adapters/pcb.js'
check_grep  'L6 agent-lifecycle'  'integrations/redpcb-host/index.js' 'agent/created'

echo '== L6 minimal loop delegation =='
check_file  'L6 action-catalog'    'rededa_bussiness_package/redpcb/catalog.json'
check_grep  'L6 loop-action'       'rededa_bussiness_package/redpcb/catalog.json' '"id": "pcb-min-loop"'
check_grep  'L6 loop-lifecycle'    'rededa_bussiness_package/redpcb/catalog.json' '"lifecycle": "development"'
check_file  'L6 capabilities'     'rededa_bussiness_package/redpcb/capabilities.json'
check_grep  'L6 free-config'      'rededa_bussiness_package/redpcb/capabilities.json' '"approval": "free"'
check_file  'L6 action-loader'    'integrations/redpcb-host/business-actions.js'
check_file  'L6 loop-scenario'   'rededa_bussiness_package/redpcb/bussiness/最小闭环实验/SKILL.md'
check_grep  'L6 loop-controller' 'rededa_bussiness_package/主控Agent/development.md' '开发期编辑链路冒烟'
check_grep  'L6 development-flag' 'integrations/redpcb-host/cordis.patch.yml' 'includeDevelopmentActions: true'
check_grep  'L6 default-preset'   'integrations/redpcb-host/cordis.patch.yml' 'defaultPreset: rededa-confirm'
check_grep  'L6 full-access-grant' 'integrations/redpcb-host/approval.js' 'standingGrant' 'Full access must stay a standing authorization for root sessions'
check_file  'L6 loop-tests'       'integrations/redpcb-host/tests/min-loop.test.mjs'
check_grep  'L6 assign-wait'      'integrations/redpcb-host/binding.js' 'export async function waitForBinding' 'assign_action must wait for the verified MCP binding'

echo '== L6 companion window =='
check_grep  'L6 dock-outside'     'scripts/rededa-companion/window-core.ps1' 'function Get-DockedPosition' 'side window docks outside the editor, off-screen when no room'
check_grep  'L6 no-focus-steal'   'scripts/rededa-companion/window-follow.ps1' 'without stealing keyboard focus' 'forced foreground flashing/IME regression must not return'
check_grep  'L6 no-translate'     'scripts/rededa-companion/auth-browser.cjs' "setAttribute('translate','no')" 'suppress the Edge translate offer'
check_grep  'L6 pid-identity'     'scripts/rededa-companion/window-native.cs' 'public static IntPtr CompanionWindow' 'window identity is the guest process, not an app-owned title mark'
check_grep  'L6 offscreen-start'  'scripts/rededa-companion/auth-browser.cjs' 'Browser.setWindowBounds' 'park the startup guest off-screen to avoid the black desktop flash'

echo
printf 'total: %d passed, %d missing\n' "$pass" "$fail"
if [ "$fail" -gt 0 ]; then
  echo 'MISSING rows need a manual re-apply; see REDEDA-CUSTOMIZATION.md §4.'
  exit 1
fi
echo 'all anchors present.'
