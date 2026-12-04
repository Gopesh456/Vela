// The multi-chart page's two touch-friendly tools: "Charts" steps the grid through 1, 2 and 4
// charts (two side by side on a wide screen, stacked on a phone held upright), and "Move chart"
// moves the selected chart to the next place in the grid. A mouse can also drag a chart by the
// handle that appears near its bottom; a touchscreen has no hover to show that handle.
import { registerIcon, registerWidgetAction } from '../src/plugin';
import type { VelaWorkspace } from '../src/workspace';

registerIcon(
    'charts-grid',
    '<svg viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>',
);
registerIcon(
    'move-chart',
    '<svg viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5.5h9M9 3l2.5 2.5L9 8M13.5 10.5h-9M7 8l-2.5 2.5L7 13"/></svg>',
);

let ws: VelaWorkspace | null = null;
const count = (id: string): number => (id === '1' ? 1 : id.startsWith('2') ? 2 : id === '4' ? 4 : 0);

registerWidgetAction({
    id: 'dev.charts',
    target: 'topbar',
    label: 'Charts: 1 · 2 · 4',
    icon: 'charts-grid',
    when: () => ws !== null,
    run: (ctx) => {
        if (!ws) return;
        const next = { 1: 2, 2: 4, 4: 1 }[count(ws.layout.id) as 1 | 2 | 4] ?? 1;
        const id = next === 2 ? (innerWidth > innerHeight ? '2h' : '2v') : String(next);
        ws.setLayout(id);
        ctx.toast(next === 1 ? '1 chart' : `${next} charts`, 'info');
    },
});

registerWidgetAction({
    id: 'dev.move-chart',
    target: 'topbar',
    label: 'Move chart',
    icon: 'move-chart',
    when: () => ws !== null,
    run: (ctx) => {
        if (!ws) return;
        const order = ws.cells().map((c) => c.id);
        if (order.length < 2) {
            ctx.toast('Show 2 or 4 charts to move one', 'info');
            return;
        }
        const from = order.indexOf(ws.active.id);
        ws.swapCells(ws.active.id, order[(from + 1) % order.length]!); // the selected chart stays selected, one place on
    },
});

/** Call once the multi-chart page's workspace exists: shows its two buttons. */
export function bindWorkspaceTools(workspace: VelaWorkspace): void {
    ws = workspace;
    workspace.refreshActions();
}
