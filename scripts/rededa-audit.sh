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

echo
printf 'total: %d passed, %d missing\n' "$pass" "$fail"
if [ "$fail" -gt 0 ]; then
  echo 'MISSING rows need a manual re-apply; see REDEDA-CUSTOMIZATION.md §4.'
  exit 1
fi
echo 'all anchors present.'
