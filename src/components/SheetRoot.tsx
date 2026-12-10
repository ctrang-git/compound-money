import { appTheme } from '@/lib/apps'

/**
 * Where sheets and dialogs mount. It carries Money's theme, since a portalled
 * sheet no longer sits inside the themed shell.
 */
export function SheetRoot() {
  return <div id="sheet-root" className="ui-theme" data-app="money" style={appTheme('money')} />
}
