// The selected chart's live price in the window title ("BTCUSDT 59,834.10 ▲ · Vela"): in sight on
// the taskbar, in the browser tab and, in the Android app, on the recent-apps screen.
import type { VelaWorkspace } from '../src/workspace';
import { fmtPrice } from './watchlist';

const app = (globalThis as { VelaNative?: { setTitle?(title: string): void } }).VelaNative;

export function bindTitleTicker(ws: VelaWorkspace): void {
    const base = document.title;
    let last: number | undefined;
    let shown = '';
    let at = 0;
    const show = (close?: number): void => {
        const symbol = (ws.chart.market.symbol ?? '').replace(/^[^:]+:/, '');
        const arrow = close === undefined || last === undefined || close === last ? '' : close > last ? ' ▲' : ' ▼';
        const title = close === undefined ? `${symbol} · Vela` : `${symbol} ${fmtPrice(close)}${arrow} · Vela`;
        if (close !== undefined) last = close;
        if (title === shown || !symbol) return;
        shown = title;
        document.title = title;
        app?.setTitle?.(title);
    };
    const watch = (id: string): void => {
        const chart = ws.cell(id)?.chart;
        if (!chart) return;
        chart.on('bar', (bar) => {
            if (chart !== ws.chart || Date.now() - at < 1000) return; // the selected chart only, once a second at most
            at = Date.now();
            show(bar.close);
        });
        chart.on('market:changed', () => {
            if (chart !== ws.chart) return;
            last = undefined;
            show();
        });
    };
    ws.cells().forEach((c) => watch(c.id));
    ws.on('cell:created', ({ id }) => watch(id));
    void ws.chart.ready().then(() => show()); // the symbol at once; its price with the first tick
    addEventListener('pagehide', () => (document.title = base));
}
