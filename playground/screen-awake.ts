// The keep-screen-on button, in the Android app only: while Vela is on screen the display stays
// lit (a chart to watch) or sleeps as usual. The choice belongs to the device (android/), unsynced.
import { registerIcon, registerWidgetAction } from '../src/plugin';
import type { VelaWorkspace } from '../src/workspace';

interface Screen {
    screenKeptOn(): boolean;
    keepScreenOn(on: boolean): void;
}
const app = (globalThis as { VelaNative?: Partial<Screen> }).VelaNative;
const screen = typeof app?.keepScreenOn === 'function' ? (app as Screen) : null;

const phone = '<rect x="4.5" y="1.5" width="7" height="13" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/>';
registerIcon('screen-auto', `<svg viewBox="0 0 16 16" width="1em" height="1em">${phone}</svg>`);
registerIcon('screen-on', `<svg viewBox="0 0 16 16" width="1em" height="1em">${phone}<rect x="6" y="3" width="4" height="8.5" rx=".5" fill="currentColor"/></svg>`);

let ws: VelaWorkspace | null = null;
function register(on: boolean): void {
    registerWidgetAction({
        id: 'dev.screen',
        target: 'topbar',
        iconOnly: true,
        label: on ? 'Screen stays on' : 'Keep screen on',
        icon: on ? 'screen-on' : 'screen-auto',
        when: () => screen !== null,
        run: (ctx) => {
            if (!screen) return;
            const next = !screen.screenKeptOn();
            screen.keepScreenOn(next);
            ctx.toast(next ? 'The screen stays on while Vela is open' : 'The screen turns off as usual', 'info');
            register(next);
            ws?.refreshActions();
        },
    });
}
register(screen?.screenKeptOn() ?? false); // before the workspace is built

/** Call once the workspace exists, so the button can show its new state after a click. */
export function bindScreenAwake(workspace: VelaWorkspace): void {
    ws = workspace;
}
