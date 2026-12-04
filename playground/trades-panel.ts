// The Trades panel: every open trade (Buy / Sell, positions.ts) across all symbols, each with its
// live P&L, and their total at the top. Tap a trade to open its chart; × closes it (with Undo).
// Prices refresh while the panel is on screen, through the charts' own data sources.
import { registerIcon, registerSidePanel } from '../src/plugin';
import { createButton } from '../src/ui';
import { allPositions, onPositionsChange, pnl, removePosition } from './positions';
import { CSS, fetchQuote, fmtPrice } from './watchlist';

registerIcon(
    'trades',
    '<svg viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12.5l3.5-4 3 2.5L14 4.5"/><path d="M10.5 4.5H14V8"/></svg>',
);

const REFRESH_MS = 15_000;
const money = (n: number): string => (n >= 0 ? '+' : '') + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tone = (n: number): string => (n >= 0 ? 'var(--vela-up)' : 'var(--vela-down)');

registerSidePanel({
    id: 'dev.trades',
    title: 'Trades',
    icon: 'trades',
    order: 6,
    width: 290,
    resizable: true,
    mount: (ctx, body) => {
        const prices = new Map<string, number>();
        const style = document.createElement('style');
        style.textContent = CSS;
        const total = document.createElement('div');
        total.style.cssText = 'display:flex;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--vela-border-soft);font-size:var(--vela-font-size-md);';
        const list = document.createElement('div');
        list.className = 'wl-list';
        body.append(style, total, list);
        const span = (cls: string, text: string, color?: string): HTMLSpanElement => {
            const s = document.createElement('span');
            s.className = cls;
            s.textContent = text;
            if (color) s.style.color = color;
            return s;
        };

        const render = (): void => {
            const trades = allPositions();
            list.replaceChildren();
            let sum = 0;
            let invested = 0;
            for (const p of trades) {
                const now = prices.get(p.symbol);
                const r = now === undefined ? null : pnl(p, now);
                if (r) [sum, invested] = [sum + r.value, invested + p.amount];
                const row = document.createElement('div');
                row.className = 'wl-row';
                const open = document.createElement('button');
                open.className = 'wl-open';
                open.title = `Open ${p.symbol} on the chart`;
                open.append(
                    span('wl-sym', p.symbol.replace(/^[^:]+:/, '')),
                    span('wl-num', r ? money(r.value) : '…', r ? tone(r.value) : undefined),
                    span('wl-desc', `${p.side.toUpperCase()} ${(p.amount / p.price).toLocaleString(undefined, { maximumFractionDigits: 4 })} @ ${fmtPrice(p.price)}`),
                    span('wl-chg', r ? `${money(r.pct)}% · now ${fmtPrice(now!)}` : '', r ? tone(r.value) : undefined),
                );
                open.addEventListener('click', () => ctx.setSymbol(p.symbol));
                const close = createButton({ icon: 'close', label: `Close the ${p.symbol} trade`, variant: 'ghost', size: 'icon-xs', className: 'wl-remove', onClick: () => removePosition(p.id) });
                row.append(open, close.el);
                list.append(row);
            }
            if (trades.length === 0) list.append(span('wl-empty', 'No open trades. Add one with Buy or Sell.'));
            total.replaceChildren(
                span('', `${trades.length} open ${trades.length === 1 ? 'trade' : 'trades'}`, 'var(--vela-fg-muted)'),
                span('', invested ? `${money(sum)} (${money((sum / invested) * 100)}%)` : '', tone(sum)),
            );
        };

        let hasChart = false;
        const refresh = async (): Promise<void> => {
            if (!hasChart || !body.isConnected || body.offsetParent === null) return;
            await ctx.chart.data.ready();
            const symbols = [...new Set(allPositions().map((p) => p.symbol))];
            await Promise.all(
                symbols.map(async (s) => {
                    const q = await fetchQuote(ctx, s).catch(() => null);
                    if (q) prices.set(s, q.last);
                }),
            );
            render();
        };
        const timer = setInterval(() => void refresh(), REFRESH_MS);
        const off = onPositionsChange(() => {
            render();
            void refresh();
        });
        return {
            onChart: () => {
                hasChart = true;
                render();
                void refresh();
            },
            onOpen: () => void refresh(),
            destroy: () => {
                clearInterval(timer);
                off();
            },
        };
    },
});
