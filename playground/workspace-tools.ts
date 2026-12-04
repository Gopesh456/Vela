// Moving and deleting charts on the multi-chart page by touch: hold the top strip of a chart (its
// name) until it is outlined, then drag it onto another chart and let go to swap the two, or let go
// on the same chart to delete it (the grid steps down 4 → 3 → 2 → 1). The rest of a chart keeps
// its own touch gestures (pan; hold for the crosshair). A mouse drags charts by the handle Vela
// shows near their bottom.
import { toast } from '@luxalgo/vela-ui/toast';
import { registerLayout } from '../src/workspace';
import type { VelaWorkspace } from '../src/workspace';

const HOLD_MS = 450;
const STRIP_PX = 40; // the top of a chart: its name and price line
const SLOP_PX = 8; // a finger that moves more than this before the hold is a pan, not a hold

const slots = (n: number): Array<{ id: string }> => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}` }));
registerLayout({ id: '3h', label: '3 side by side', cols: [1, 1, 1], rows: [1], cells: slots(3) });
registerLayout({ id: '3v', label: '3 stacked', cols: [1], rows: [1, 1, 1], cells: slots(3) });

const style = document.createElement('style');
style.textContent = `
.dev-picked { outline: 2px solid #2962ff; outline-offset: -2px; }
.dev-drop { outline: 2px dashed #f0f3fa; outline-offset: -2px; }
`;
document.head.append(style);

/** Call once the multi-chart page's workspace exists. */
export function bindWorkspaceTools(ws: VelaWorkspace): void {
    const cellAt = (x: number, y: number) => ws.cells().find((c) => {
        const r = c.host.getBoundingClientRect();
        return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    });
    const wide = (): boolean => innerWidth > innerHeight;

    /** Take the chart out of the grid: it moves to the last place, and the grid loses that place. */
    const remove = (id: string): void => {
        const order = ws.cells().map((c) => c.id);
        if (order.length < 2) {
            toast('The last chart stays', { description: 'Add charts with the layout button, then remove the ones you don’t need.' });
            return;
        }
        ws.swapCells(id, order[order.length - 1]!);
        if (ws.active.id === id) ws.setActiveCell(order.find((o) => o !== id)!); // a shrink always keeps the selected chart
        const next = order.length - 1;
        ws.setLayout(next === 1 ? '1' : `${next}${wide() ? 'h' : 'v'}`);
    };

    let pending: { id: number; x: number; y: number; cell: string; timer: number } | null = null;
    let held: { id: number; cell: string; over: string | null } | null = null;
    const mark = (cell: string | null, cls: string): void => {
        document.querySelectorAll(`.${cls}`).forEach((e) => e.classList.remove(cls));
        if (cell) ws.cell(cell)?.host.classList.add(cls);
    };
    const end = (): void => {
        if (pending) clearTimeout(pending.timer);
        pending = null;
        held = null;
        mark(null, 'dev-picked');
        mark(null, 'dev-drop');
    };

    ws.root.addEventListener(
        'pointerdown',
        (e) => {
            if (e.pointerType === 'mouse') return;
            const cell = cellAt(e.clientX, e.clientY);
            if (!cell || e.clientY - cell.host.getBoundingClientRect().top > STRIP_PX) return;
            e.stopPropagation(); // a touch on the strip is this gesture's alone: no pan, no crosshair hold
            end();
            pending = {
                id: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                cell: cell.id,
                timer: window.setTimeout(() => {
                    if (!pending) return;
                    held = { id: pending.id, cell: pending.cell, over: null };
                    pending = null;
                    mark(held.cell, 'dev-picked');
                    navigator.vibrate?.(20);
                }, HOLD_MS),
            };
        },
        { capture: true },
    );
    ws.root.addEventListener(
        'pointermove',
        (e) => {
            if (pending && e.pointerId === pending.id && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > SLOP_PX) end();
            if (!held || e.pointerId !== held.id) return;
            e.stopPropagation(); // while a chart is held, the finger moves it, not the candles
            e.preventDefault();
            const over = cellAt(e.clientX, e.clientY)?.id ?? null;
            held.over = over && over !== held.cell ? over : null;
            mark(held.over, 'dev-drop');
        },
        { capture: true },
    );
    const release = (e: PointerEvent): void => {
        if (pending && e.pointerId === pending.id) return end();
        if (!held || e.pointerId !== held.id) return;
        e.stopPropagation();
        const { cell, over } = held;
        end();
        if (e.type === 'pointercancel') return;
        if (over) return ws.swapCells(cell, over);
        toast('Delete this chart?', {
            description: `${ws.cell(cell)?.chart.market.symbol ?? 'This chart'} leaves the grid`,
            duration: 8000,
            action: { label: 'Delete', onClick: () => remove(cell) },
        });
    };
    ws.root.addEventListener('pointerup', release, { capture: true });
    ws.root.addEventListener('pointercancel', release, { capture: true });
}
