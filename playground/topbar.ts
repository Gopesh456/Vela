// The chart pages' topbar: a back button to the landing page (index.html, which links both
// pages) at the left end, and the bell opening the Price alerts panel (alerts.ts) in place of
// the built-in alerts log. Imported BEFORE the workspace is built, like every contribution.
import { registerWidgetAction } from '../src/plugin';
import { TOPBAR_DEFAULT_LEFT, TOPBAR_DEFAULT_RIGHT, type TopbarComposition } from '../src/widget';
import './sync-status'; // the sync button

registerWidgetAction({
    id: 'dev.home',
    target: 'topbar',
    label: 'Back to the playground home',
    icon: 'chevron-left',
    iconOnly: true,
    run: () => location.assign('/'),
});

export const topbar: TopbarComposition = {
    left: ['dev.home', 'dev.sync', ...TOPBAR_DEFAULT_LEFT], // the sync state first: in sight on a phone too
    right: TOPBAR_DEFAULT_RIGHT.filter((id) => id !== 'alerts'),
};

/** In the Android app the pages keep the site's layout on a phone too: Vela gives narrow screens
 *  its touch layout, which moves these tools into menus. Past the screen's width the topbar scrolls
 *  sideways (the pages' CSS). Touch gestures work in either layout. */
export const layoutMode: 'desktop' | 'auto' = 'VelaNative' in globalThis ? 'desktop' : 'auto';
