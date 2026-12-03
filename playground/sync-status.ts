// The sync button, at the start of the topbar: "Live" while this page syncs its trades, alerts,
// watchlist and lines with the other pages and devices right now, "Offline" when it doesn't. A
// click syncs at once (the Android app also looks for the PC afresh) and says how it went.
import { registerIcon, registerWidgetAction } from '../src/plugin';
import type { VelaWorkspace } from '../src/workspace';
import { toast } from '@luxalgo/vela-ui/toast';
import { syncNow, syncState } from './saved';

const arrows =
    '<path d="M2.5 8a5.5 5.5 0 0 1 9.6-3.7M13.5 8a5.5 5.5 0 0 1-9.6 3.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M12.4 1.8v2.8H9.6M3.6 14.2v-2.8h2.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>';
registerIcon('sync-live', `<svg viewBox="0 0 16 16" width="1em" height="1em">${arrows}<circle cx="13" cy="13" r="2.6" fill="#089981"/></svg>`);
registerIcon('sync-off', `<svg viewBox="0 0 16 16" width="1em" height="1em">${arrows}<circle cx="13" cy="13" r="2.6" fill="#f23645"/></svg>`);

let busy = false;
function register(live: boolean): void {
    registerWidgetAction({
        id: 'dev.sync',
        target: 'topbar',
        mobile: 'bar', // a phone's bottom bar: the sync state in sight
        label: live ? 'Live' : 'Offline',
        icon: live ? 'sync-live' : 'sync-off',
        run: (ctx) => {
            if (busy) return;
            busy = true;
            ctx.toast('Syncing…', 'info');
            void syncNow()
                .then((s) => toast(s.live ? 'Live sync' : 'Not syncing', { description: s.detail, duration: s.live ? 4000 : 10_000 }))
                .finally(() => (busy = false));
        },
    });
}
register(false); // before the workspace is built: the topbar lists it (topbar.ts)

/** Call once the workspace exists: the button follows the sync state. */
export function bindSyncStatus(ws: VelaWorkspace): void {
    let shown = false;
    const draw = (): void => {
        const live = syncState().live;
        if (live === shown) return;
        shown = live;
        register(live);
        ws.refreshActions();
    };
    setInterval(draw, 2000);
    addEventListener('vela-sync-done', draw);
    addEventListener('vela-synced', draw);
    draw();
}
