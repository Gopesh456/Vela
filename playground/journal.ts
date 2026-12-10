// The trade journal page (journal.html): log every order you place, and see what you made after
// charges — today, this month and to date — with a monthly bar chart, a calendar of daily P&L,
// the running total, your open positions at live prices and your best and worst stocks. Orders
// and charge rates are shared items (saved.ts), so every device shows the same journal. The math
// is journal-math.ts.
import { createBarChart } from '@luxalgo/vela-ui/bar-chart';
import { createCard } from '@luxalgo/vela-ui/card';
import { createDataTable } from '@luxalgo/vela-ui/data-table';
import { createEmpty } from '@luxalgo/vela-ui/empty';
import { createFigure, toneOf } from '@luxalgo/vela-ui/figure';
import { createLineChart } from '@luxalgo/vela-ui/line-chart';
import { createMonthGrid, type MonthGridDay } from '@luxalgo/vela-ui/month-grid';
import { createToaster, toast } from '@luxalgo/vela-ui/toast';
import { createButton, createToggleGroup, ensureUIHost, Input, NumberInput } from '../src/ui';
import { DARK_THEME } from '../src/core/theme';
import { byTime, chargesOf, valueBeforeCharges, DEFAULT_RATES, fromCsv, ledger, maxDrawdown, sumBy, toCsv, type Charges, type Closed, type Fill, type Holding, type Market, type Rates } from './journal-math';
import type { SymbolDescriptor } from '../src';
import { getSaved, onSavedChange, setSaved } from './saved';
import { nseStocks, usStocks } from './stocks';

const FILLS = 'vela-play:journal';
const RATES = 'vela-play:journal-rates';
const MARKET = 'vela-play:journal-market';

const app = document.getElementById('app')!;
ensureUIHost(app, DARK_THEME);
createToaster({ host: app, position: 'bottom-center' });

// ── Data ──
const readFills = (): Fill[] => JSON.parse(getSaved(FILLS) ?? '[]') as Fill[];
const saveFills = (fills: Fill[]): void => setSaved(FILLS, JSON.stringify(fills));
const readRates = (): Rates => {
    const saved = JSON.parse(getSaved(RATES) ?? '{}') as Partial<Rates>;
    return { in: { ...DEFAULT_RATES.in, ...saved.in }, us: { ...DEFAULT_RATES.us, ...saved.us } };
};
let market: Market = getSaved(MARKET) === 'US' ? 'US' : 'IN';

const isoDay = (d: Date): string => d.toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const today = (): string => isoDay(new Date());
const shortMonth = (ym: string): string => new Date(`${ym}-15T12:00:00`).toLocaleDateString('en-US', { month: 'short' });
const longMonth = (ym: string): string => new Date(`${ym}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const dayLabel = (d: string): string => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
const addMonths = (ym: string, n: number): string => {
    const d = new Date(`${ym}-15T12:00:00`);
    d.setMonth(d.getMonth() + n);
    return isoDay(d).slice(0, 7);
};

const cur = (m: Market): string => (m === 'IN' ? '₹' : '$');
const money = (n: number, m: Market = market, signed = true): string => {
    const s = Math.abs(n).toLocaleString(m === 'IN' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${signed ? (n > 0.004 ? '+' : n < -0.004 ? '−' : '') : n < 0 ? '−' : ''}${cur(m)}${s}`;
};
const compact = (n: number, m: Market = market): string => {
    const s = Math.abs(n).toLocaleString(m === 'IN' ? 'en-IN' : 'en-US', { notation: 'compact', maximumFractionDigits: Math.abs(n) < 1000 ? 0 : 1 });
    return `${n > 0.5 ? '+' : n < -0.5 ? '−' : ''}${s}`;
};
const qtyText = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 6 });
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// ── Layout ──
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
};

const style = el('style');
style.textContent = `
#app { font-family: var(--vela-font); color: var(--vela-fg); background: var(--vela-bg); min-height: 100vh; box-sizing: border-box; padding: 16px clamp(12px, 3vw, 32px) 48px; }
.jr { max-width: 1240px; margin: 0 auto; display: grid; gap: 16px; }
.jr-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.jr-title { font-size: 20px; font-weight: 600; color: var(--vela-fg-bright); margin: 0 auto 0 0; }
.jr-stats { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
.jr-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.jr-chart { height: 220px; }
.jr-table { max-height: 320px; }
.jr-log { max-height: 520px; }
.jr-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; }
.jr-form label { display: grid; gap: 4px; font-size: 11px; color: var(--vela-fg-muted); min-width: 0; }
.jr-form .wide { grid-column: 1 / -1; }
.jr-native { box-sizing: border-box; height: 32px; width: 100%; padding: 0 8px; border-radius: 6px; border: 1px solid var(--vela-border); background: transparent; color: var(--vela-fg); font: inherit; font-size: 13px; color-scheme: dark; }
.jr-native:focus { outline: 2px solid var(--vela-accent); outline-offset: -1px; }
.jr-cost { font-size: 12px; color: var(--vela-fg-muted); line-height: 1.6; background: var(--vela-surface-elev, transparent); border: 1px dashed var(--vela-border-soft); border-radius: 6px; padding: 8px 10px; }
.jr-cost b { color: var(--vela-fg-bright); font-weight: 600; }
.jr-suggest-wrap { position: relative; }
.jr-suggest { position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 20; display: grid; padding: 4px; max-height: 300px; overflow: auto; background: var(--vela-surface-elev); border: 1px solid var(--vela-border); border-radius: 8px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); }
.jr-suggest[hidden] { display: none; }
.jr-suggest button { all: unset; box-sizing: border-box; display: flex; align-items: baseline; gap: 10px; padding: 7px 8px; border-radius: 6px; cursor: pointer; font-size: 13px; min-width: 0; }
.jr-suggest button:hover, .jr-suggest button[data-active] { background: var(--vela-hover); }
.jr-suggest b { color: var(--vela-fg-bright); font-weight: 600; flex: none; }
.jr-suggest span { color: var(--vela-fg-muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jr-actions { display: flex; gap: 8px; justify-content: flex-end; }
.jr-nav { display: flex; align-items: center; gap: 2px; margin-bottom: 8px; }
.jr-nav b { flex: 1; font-size: 13px; color: var(--vela-fg-bright); }
.jr-month-total { font-size: 12px; margin-right: 8px; font-variant-numeric: tabular-nums; }
.jr-profit { color: var(--vela-profit); } .jr-loss { color: var(--vela-loss); } .jr-muted { color: var(--vela-fg-muted); }
.jr-filter { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--vela-fg-muted); }
.jr-side { font-weight: 600; } .jr-side[data-side=buy] { color: var(--vela-profit); } .jr-side[data-side=sell] { color: var(--vela-loss); }
.jr-row-actions { display: inline-flex; gap: 2px; }
.jr-rates { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px 12px; }
.jr-rates label { display: grid; gap: 4px; font-size: 11px; color: var(--vela-fg-muted); }
.jr-note { font-size: 11px; color: var(--vela-fg-muted); line-height: 1.5; margin: 10px 0 0; }
.jr-note a { color: var(--vela-accent); }
@media (max-width: 900px) { .jr-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } .jr-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 420px) { .jr-form { grid-template-columns: minmax(0, 1fr); } }
`;
document.head.append(style);

const root = el('div', 'jr');
app.append(root);

// Header
const head = el('div', 'jr-head');
const marketToggle = createToggleGroup({
    size: 'sm',
    label: 'Market',
    defaultValue: market,
    items: [
        { value: 'IN', label: '₹ India' },
        { value: 'US', label: '$ US' },
    ],
    onValueChange: (v) => {
        market = v === 'US' ? 'US' : 'IN';
        setSaved(MARKET, market);
        selectedDay = null;
        form.reset();
        render();
    },
});
const fileInput = el('input');
fileInput.type = 'file';
fileInput.accept = '.csv,text/csv';
fileInput.hidden = true;
fileInput.addEventListener('change', () => void importCsv());
head.append(
    createButton({ icon: 'chevron-left', variant: 'ghost', size: 'icon-sm', label: 'Back to the playground home', onClick: () => location.assign('/') }).el,
    el('h1', 'jr-title', 'Trade journal'),
    marketToggle.el,
    fileInput,
);
// The Android app's web view opens no file picker and saves no downloads: import and export on the PC, and the orders sync.
if (!('VelaNative' in globalThis)) {
    head.insertBefore(createButton({ text: 'Import CSV', variant: 'outline', size: 'sm', onClick: () => fileInput.click() }).el, fileInput);
    head.insertBefore(createButton({ text: 'Export CSV', variant: 'outline', size: 'sm', onClick: () => exportCsv() }).el, fileInput);
}
root.append(head);

// Figures
const stats = el('div', 'jr-stats');
const figToday = createFigure({ label: 'Today' });
const figMonth = createFigure({ label: 'This month' });
const figAll = createFigure({ label: 'Till date' });
const figWin = createFigure({ label: 'Win rate' });
const figCharges = createFigure({ label: 'Charges paid' });
for (const f of [figToday, figMonth, figAll, figWin, figCharges]) stats.append(createCard({ size: 'sm', content: f.el }).el);
root.append(stats);

// ── The order form ──
const form = (() => {
    const box = el('div', 'jr-form');
    const field = (label: string, control: HTMLElement, wide = false): HTMLElement => {
        const l = el('label', wide ? 'wide' : undefined);
        l.append(label, control);
        return l;
    };
    const native = (type: string): HTMLInputElement => {
        const i = el('input', 'jr-native');
        i.type = type;
        return i;
    };
    const date = native('date');
    const time = native('time');
    const symbol = new Input({ placeholder: 'RELIANCE, TCS, NVDA…', fill: true, onChange: () => preview() });
    // Suggestions from the market's symbol list, as you type: ticker first, then company name.
    const stockWrap = el('div', 'jr-suggest-wrap');
    const list = el('div', 'jr-suggest');
    list.hidden = true;
    list.setAttribute('role', 'listbox');
    stockWrap.append(symbol.el, list);
    let matches: SymbolDescriptor[] = [];
    let active = -1;
    const pick = (s: SymbolDescriptor): void => {
        symbol.setValue(s.ticker);
        list.hidden = true;
        preview();
    };
    const paint = (): void => {
        list.replaceChildren(
            ...matches.map((m, i) => {
                const b = el('button');
                b.type = 'button';
                b.setAttribute('role', 'option');
                if (i === active) b.dataset.active = '';
                b.append(el('b', undefined, m.ticker), el('span', undefined, m.description ?? ''));
                b.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the focus in the field
                b.addEventListener('click', () => pick(m));
                return b;
            }),
        );
        list.hidden = matches.length === 0;
    };
    symbol.input.addEventListener('input', async () => {
        const q = symbol.input.value.trim().toUpperCase().replace(/^[A-Z]+:/, '');
        const all = q ? await symbolList(market) : [];
        if (symbol.input.value.trim().toUpperCase().replace(/^[A-Z]+:/, '') !== q) return; // typed on meanwhile
        const rank = (d: SymbolDescriptor): number => {
            const t = d.ticker.toUpperCase();
            const n = (d.description ?? '').toUpperCase();
            return t === q ? 0 : t.startsWith(q) ? 1 : n.startsWith(q) ? 2 : n.split(/[\s.&-]+/).some((w) => w.startsWith(q)) ? 3 : t.includes(q) || n.includes(q) ? 4 : 9;
        };
        matches = all
            .map((d) => [rank(d), d] as const)
            .filter(([r]) => r < 9)
            .sort((a, b) => a[0] - b[0] || a[1].ticker.length - b[1].ticker.length)
            .slice(0, 8)
            .map(([, d]) => d);
        active = matches.length ? 0 : -1;
        paint();
    });
    symbol.input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
    stockWrap.addEventListener(
        'keydown',
        (e) => {
            if (list.hidden || matches.length === 0) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                active = (active + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
                paint();
            } else if (e.key === 'Enter' && active >= 0) pick(matches[active]!);
            else if (e.key === 'Escape') list.hidden = true;
            else return;
            e.preventDefault();
            e.stopPropagation(); // Enter picks the stock; it does not log the order
        },
        { capture: true },
    );
    let side: Fill['side'] = 'buy';
    let product: Fill['product'] = 'delivery';
    const sideToggle = createToggleGroup({ fill: true, label: 'Side', items: [{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }], onValueChange: (v) => ((side = v === 'sell' ? 'sell' : 'buy'), edited(null)) });
    const productToggle = createToggleGroup({ fill: true, label: 'Product', items: [{ value: 'delivery', label: 'Delivery' }, { value: 'intraday', label: 'Intraday' }], onValueChange: (v) => ((product = v === 'intraday' ? 'intraday' : 'delivery'), edited(null)) });
    // The order value (before charges) and the limit price set the quantity; typing a quantity instead sets the value.
    let driver: 'value' | 'qty' = 'value';
    let syncing = false;
    const qty = new NumberInput({ value: 0, min: 0, step: 1, commit: 'live', fill: true, onChange: () => edited('qty') });
    const price = new NumberInput({ value: 0, min: 0, step: 0.05, commit: 'live', fill: true, onChange: () => edited(null) });
    const value = new NumberInput({ value: 0, min: 0, step: 1, commit: 'live', fill: true, onChange: () => edited('value') });
    const note = new Input({ placeholder: 'Why you took it (optional)', fill: true });
    const cost = el('div', 'jr-cost');
    let editing: Fill | null = null;
    const submit = createButton({ text: 'Log order', onClick: () => save() });
    const cancel = createButton({ text: 'Cancel', variant: 'ghost', onClick: () => reset() });
    const actions = el('div', 'jr-actions wide');
    actions.append(cancel.el, submit.el);
    const productField = field('Product', productToggle.el);

    function edited(field: 'value' | 'qty' | null): void {
        if (syncing) return;
        if (field) driver = field;
        syncing = true;
        if (driver === 'value' && price.value > 0) {
            const q = tradeValue() / price.value;
            qty.setValue(market === 'IN' ? Math.round(q) : Math.round(q * 1e6) / 1e6); // Indian stocks trade in whole shares
        } else if (driver === 'qty') value.setValue(withCharges(qty.value * price.value));
        syncing = false;
        preview();
    }
    const order = (): Pick<Fill, 'market' | 'side' | 'product'> => ({ market, side, product: market === 'US' ? 'delivery' : product });
    /** The Order value field holds what left (a buy) or reached (a sell) the wallet, charges included. */
    const tradeValue = (): number => valueBeforeCharges(value.value, order(), readRates());
    const withCharges = (v: number): number => (v > 0 ? Math.round((v + (side === 'buy' ? 1 : -1) * chargesOf({ ...order(), value: v }, readRates()).total) * 100) / 100 : 0);
    function preview(): void {
        const v = tradeValue();
        productField.hidden = market === 'US';
        if (!(v > 0)) {
            cost.textContent = `Enter the quantity and price to see what this order costs with ${market === 'IN' ? 'INDmoney’s brokerage and the exchange charges' : 'INDmoney’s US brokerage'}.`;
            return;
        }
        const c = chargesOf({ ...order(), value: v }, readRates());
        const parts: Array<[string, number]> = [['Brokerage', c.brokerage], ['STT', c.stt], [market === 'US' ? 'Fees' : 'Exchange', c.exchange], ['SEBI', c.sebi], ['Stamp duty', c.stamp], ['DP', c.dp], ['GST', c.gst]];
        cost.innerHTML = '';
        cost.append(
            'This order costs ',
            el('b', undefined, money(c.total, market, false)),
            ` (${((c.total / v) * 100).toFixed(3)}% of the ${money(v, market, false)} order before charges): `,
            parts.filter(([, n]) => n > 0.0005).map(([k, n]) => `${k} ${money(n, market, false)}`).join(' · '),
        );
    }
    function reset(): void {
        editing = null;
        date.value = date.value || today();
        time.value = '';
        symbol.setValue('');
        syncing = true;
        qty.setValue(0);
        price.setValue(0);
        value.setValue(0);
        syncing = false;
        driver = 'value';
        note.setValue('');
        submit.el.textContent = 'Log order';
        cancel.el.hidden = true;
        preview();
    }
    function load(f: Fill): void {
        editing = f;
        date.value = f.date;
        time.value = f.time ?? '';
        symbol.setValue(f.symbol);
        syncing = true; // the toggles may report their change
        side = f.side;
        sideToggle.setValue(f.side);
        product = f.product;
        productToggle.setValue(f.product);
        qty.setValue(f.qty);
        price.setValue(f.price);
        value.setValue(withCharges(f.value));
        syncing = false;
        driver = 'value';
        note.setValue(f.note ?? '');
        submit.el.textContent = 'Save changes';
        cancel.el.hidden = false;
        preview();
        box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    function save(): void {
        const sym = symbol.value.trim().toUpperCase().replace(/^[A-Z]+:/, '');
        const problem = !date.value ? 'Pick the date' : !sym ? 'Enter the stock' : !(qty.value > 0) ? 'Enter the quantity' : !(price.value > 0) ? 'Enter the price' : null;
        if (problem) return void toast(problem, { description: 'An order needs its date, stock, quantity and price.' });
        const f: Fill = {
            id: editing?.id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
            date: date.value,
            time: time.value || undefined,
            symbol: sym,
            market,
            side,
            qty: qty.value,
            price: price.value,
            value: value.value > 0 ? tradeValue() : qty.value * price.value,
            product: market === 'US' ? 'delivery' : product,
            note: note.value.trim() || undefined,
            created: editing?.created ?? Date.now(),
        };
        const fills = readFills().filter((x) => x.id !== f.id);
        saveFills([...fills, f]);
        toast(editing ? 'Order updated' : 'Order logged', { description: `${f.side === 'buy' ? 'Bought' : 'Sold'} ${qtyText(f.qty)} ${f.symbol} at ${money(f.price, f.market, false)}` });
        const keepDate = date.value;
        reset();
        date.value = keepDate; // the next order is most likely the same day
        render();
    }
    box.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) save();
    });
    box.append(
        field('Date', date),
        field('Time (optional)', time),
        field('Stock', stockWrap, true),
        field('Side', sideToggle.el),
        productField,
        field('Limit price', price.el),
        field('Order value (with charges)', value.el),
        field('Quantity', qty.el),
        field('Note', note.el),
        el('div', 'wide'),
        actions,
    );
    box.querySelector('div.wide:not(.jr-actions)')!.append(cost);
    reset();
    return { el: box, reset, load, preview };
})();

// ── Calendar ──
let month = today().slice(0, 7);
let selectedDay: string | null = null;
const calendar = createMonthGrid({
    month,
    today: today(),
    onSelect: (d) => {
        selectedDay = selectedDay === d ? null : d;
        render();
        if (selectedDay) logCard.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
});
const monthLabel = el('b');
const monthTotal = el('span', 'jr-month-total');
const step = (n: number): void => {
    month = addMonths(month, n);
    calendar.setMonth(month);
    render();
};
const calNav = el('div', 'jr-nav');
calNav.append(
    monthLabel,
    monthTotal,
    createButton({ icon: 'chevron-left', label: 'Previous month', variant: 'ghost', size: 'icon-xs', onClick: () => step(-1) }).el,
    createButton({ icon: 'chevron-right', label: 'Next month', variant: 'ghost', size: 'icon-xs', onClick: () => step(1) }).el,
);
const calBox = el('div');
calBox.append(calNav, calendar.el);

const grid1 = el('div', 'jr-grid');
grid1.append(
    createCard({ title: 'Log an order', description: 'Each buy and each sell is its own order. Sells are matched to your earliest buys.', content: form.el }).el,
    createCard({ title: 'Calendar', description: 'Profit after charges on the day each trade closed. Press a day to see its orders.', content: calBox }).el,
);
root.append(grid1);

// ── Charts ──
const bars = createBarChart({ axes: true, labelFormat: shortMonth, format: (d) => `${longMonth(d.label)}: ${money(d.value)}`, yFormat: (v) => compact(v).replace('+', '') });
const barsBox = el('div', 'jr-chart');
barsBox.append(bars.el);
const curve = createLineChart({ axes: true, baseline: 0, xFormat: (x) => new Date(x).toLocaleDateString('en-US', { day: 'numeric', month: 'short' }), yFormat: (v) => compact(v).replace('+', ''), format: (p) => `${dayLabel(isoDay(new Date(p.x)))}: ${money(p.y)} in all` });
const curveBox = el('div', 'jr-chart');
curveBox.append(curve.el);
const curveCard = createCard({ title: 'Running total', description: 'Profit after charges, added up day by day.', content: curveBox });
const grid2 = el('div', 'jr-grid');
grid2.append(createCard({ title: 'Monthly profit', description: 'The last 12 months, after charges.', content: barsBox }).el, curveCard.el);
root.append(grid2);

// ── Open positions and stocks ──
interface OpenRow extends Holding {
    last?: number;
}
const quotes = new Map<string, number>();
const openTable = createDataTable<OpenRow>({
    columns: [
        { id: 'symbol', header: 'Stock', cell: (r) => r.symbol, sort: (r) => r.symbol },
        { id: 'qty', header: 'Qty', align: 'end', cell: (r) => (r.qty < 0 ? `${qtyText(r.qty)} short` : qtyText(r.qty)), sort: (r) => r.qty },
        { id: 'avg', header: 'Avg price', align: 'end', cell: (r) => money(r.avg, r.market, false) },
        { id: 'last', header: 'Live', align: 'end', cell: (r) => (r.last ? money(r.last, r.market, false) : '…') },
        {
            id: 'pnl',
            header: 'Open P&L',
            title: 'At the live price, after the charges already paid (selling costs more)',
            align: 'end',
            cell: (r) => (r.last ? money(unrealized(r)) : '…'),
            sort: (r) => (r.last ? unrealized(r) : 0),
            tone: (r) => (r.last ? (unrealized(r) > 0 ? 'profit' : unrealized(r) < 0 ? 'loss' : 'muted') : 'muted'),
        },
    ],
    rowKey: (r) => r.symbol,
    empty: () => createEmpty({ icon: 'bell', title: 'Nothing open', description: 'Buys you have not sold yet show here, at live prices.' }).el,
});
openTable.el.classList.add('jr-table');
const unrealized = (r: OpenRow): number => (r.last! - r.avg) * r.qty - r.charges;
const openCard = createCard({ title: 'Open positions', description: 'Live prices refresh every 30 seconds.', content: openTable.el });

interface StockRow {
    symbol: string;
    trades: number;
    wins: number;
    net: number;
}
const stockTable = createDataTable<StockRow>({
    columns: [
        { id: 'symbol', header: 'Stock', cell: (r) => r.symbol, sort: (r) => r.symbol },
        { id: 'trades', header: 'Trades', align: 'end', cell: (r) => r.trades, sort: (r) => r.trades },
        { id: 'win', header: 'Win %', align: 'end', cell: (r) => `${Math.round((r.wins / r.trades) * 100)}%`, sort: (r) => r.wins / r.trades },
        { id: 'net', header: 'Profit', align: 'end', cell: (r) => money(r.net), sort: (r) => r.net, tone: (r) => (r.net > 0 ? 'profit' : r.net < 0 ? 'loss' : 'muted') },
    ],
    rowKey: (r) => r.symbol,
    sort: { column: 'net', dir: 'desc' },
    empty: () => createEmpty({ icon: 'indicators', title: 'No closed trades yet', description: 'Each stock’s results show here once you sell what you bought.' }).el,
});
stockTable.el.classList.add('jr-table');
const grid3 = el('div', 'jr-grid');
grid3.append(openCard.el, createCard({ title: 'By stock', description: 'Which stocks make you money, and which cost you.', content: stockTable.el }).el);
root.append(grid3);

// ── The order log ──
interface LogRow {
    fill: Fill;
    charges: Charges;
    closed?: Closed;
}
const logTable = createDataTable<LogRow>({
    columns: [
        { id: 'date', header: 'Date', cell: (r) => `${dayLabel(r.fill.date)}${r.fill.time ? ` ${r.fill.time}` : ''}`, sort: (r) => `${r.fill.date} ${r.fill.time ?? ''} ${r.fill.created}` },
        { id: 'symbol', header: 'Stock', cell: (r) => r.fill.symbol, sort: (r) => r.fill.symbol },
        {
            id: 'side',
            header: 'Side',
            cell: (r) => {
                const s = el('span', 'jr-side', r.fill.side === 'buy' ? 'Buy' : 'Sell');
                s.dataset.side = r.fill.side;
                if (r.fill.market === 'IN' && r.fill.product === 'intraday') s.append(el('span', 'jr-muted', ' · intraday'));
                return s;
            },
        },
        { id: 'qty', header: 'Qty', align: 'end', cell: (r) => qtyText(r.fill.qty), sort: (r) => r.fill.qty },
        { id: 'price', header: 'Price', align: 'end', cell: (r) => money(r.fill.price, r.fill.market, false), sort: (r) => r.fill.price },
        { id: 'value', header: 'Value', align: 'end', cell: (r) => money(r.fill.value, r.fill.market, false), sort: (r) => r.fill.value },
        {
            id: 'charges',
            header: 'Charges',
            align: 'end',
            cell: (r) => {
                const c = r.charges;
                const s = el('span', undefined, money(c.total, r.fill.market, false));
                s.title = (
                    [
                        ['Brokerage', c.brokerage],
                        ['STT', c.stt],
                        [r.fill.market === 'US' ? 'Fees' : 'Exchange', c.exchange],
                        ['SEBI', c.sebi],
                        ['Stamp duty', c.stamp],
                        ['DP', c.dp],
                        ['GST', c.gst],
                    ] as const
                )
                    .filter(([, n]) => n > 0.0005)
                    .map(([k, n]) => `${k}: ${money(n, r.fill.market, false)}`)
                    .join('\n');
                return s;
            },
            sort: (r) => r.charges.total,
            tone: () => 'muted',
        },
        {
            id: 'pnl',
            header: 'Profit',
            title: 'What a sell (or a buy that covers a short) made, after both orders’ charges',
            align: 'end',
            cell: (r) => (r.closed ? money(r.closed.net, r.fill.market) : '—'),
            sort: (r) => r.closed?.net ?? 0,
            tone: (r) => (!r.closed ? 'muted' : r.closed.net > 0 ? 'profit' : r.closed.net < 0 ? 'loss' : 'muted'),
        },
        {
            id: 'actions',
            header: '',
            align: 'end',
            cell: (r) => {
                const box = el('span', 'jr-row-actions');
                box.append(
                    createButton({ icon: 'pen', label: 'Edit this order', variant: 'ghost', size: 'icon-xs', onClick: () => form.load(r.fill) }).el,
                    createButton({ icon: 'trash', label: 'Delete this order', variant: 'ghost', size: 'icon-xs', onClick: () => remove(r.fill) }).el,
                );
                return box;
            },
        },
    ],
    rowKey: (r) => r.fill.id,
    sort: { column: 'date', dir: 'desc' },
    empty: () => createEmpty({ icon: 'pen', title: 'No orders here yet', description: 'Log your first buy above, or import a CSV of your tradebook.' }).el,
});
logTable.el.classList.add('jr-log');
const filterLine = el('div', 'jr-filter');
const logBox = el('div');
logBox.append(filterLine, logTable.el);
const logCard = createCard({ title: 'Orders', content: logBox });
root.append(logCard.el);

function remove(f: Fill): void {
    saveFills(readFills().filter((x) => x.id !== f.id));
    render();
    toast('Order deleted', {
        description: `${f.side === 'buy' ? 'Buy' : 'Sell'} ${qtyText(f.qty)} ${f.symbol} on ${dayLabel(f.date)}`,
        duration: 8000,
        action: { label: 'Undo', onClick: () => (saveFills([...readFills().filter((x) => x.id !== f.id), f]), render()) },
    });
}

// ── Charge rates ──
const ratesBox = el('div');
const ratesCard = createCard({ title: 'Charges', description: 'The rates every order is charged at. Change them if your plan or the exchange rates change.', content: ratesBox });
root.append(ratesCard.el);
function renderRates(): void {
    const rates = readRates();
    ratesBox.innerHTML = '';
    const grid = el('div', 'jr-rates');
    const fields: Array<[string, string, number]> =
        market === 'IN'
            ? [
                  ['brokeragePct', 'Brokerage (% of order)', 0.01],
                  ['brokerageMax', 'Brokerage cap (₹ per order)', 1],
                  ['brokerageMin', 'Brokerage minimum (₹)', 1],
                  ['sttDelivery', 'STT delivery, buy and sell (%)', 0.001],
                  ['sttIntradaySell', 'STT intraday, sell (%)', 0.001],
                  ['exchange', 'Exchange charge (%)', 0.00001],
                  ['sebi', 'SEBI fee (%)', 0.00001],
                  ['stampDelivery', 'Stamp duty delivery, buy (%)', 0.001],
                  ['stampIntraday', 'Stamp duty intraday, buy (%)', 0.001],
                  ['dpPerSell', 'DP charge (₹ per stock sold a day)', 0.5],
                  ['gst', 'GST (%)', 1],
              ]
            : [
                  ['brokeragePct', 'Brokerage (% of order)', 0.01],
                  ['brokerageMax', 'Brokerage cap ($ per order)', 1],
                  ['gst', 'GST on brokerage (%)', 1],
                  ['perOrder', 'Other fees ($ per order)', 0.01],
                  ['perSell', 'Sell fees, SEC and FINRA ($ per sell)', 0.01],
              ];
    const side = market === 'IN' ? 'in' : 'us';
    for (const [key, label, stepBy] of fields) {
        const l = el('label');
        const input = new NumberInput({
            value: (rates[side] as Record<string, number>)[key]!,
            min: 0,
            step: stepBy,
            fill: true,
            onChange: (v) => {
                const next = readRates();
                (next[side] as Record<string, number>)[key] = v;
                setSaved(RATES, JSON.stringify(next));
                render();
            },
        });
        l.append(label, input.el);
        grid.append(l);
    }
    const note = el('p', 'jr-note');
    note.append(
        market === 'IN'
            ? 'Defaults: INDmoney’s 0.1% or ₹20 per order (whichever is lower, ₹2 at least) on delivery and intraday, and ₹18.50 + GST per stock sold from your demat on a day, plus the government and exchange charges (STT, NSE’s transaction charge, the SEBI fee, stamp duty, 18% GST). Some reviews quote 0.05% instead; check your plan in the app. '
            : 'Defaults: INDmoney’s 0.25% per US order, capped at $25, plus 18% GST, $0.01 in other fees per order and $0.01 more on a sell for the SEC and FINRA fees. A cheaper 0.1% plan exists; check yours in the app. Currency conversion costs are not counted. ',
        Object.assign(el('a', undefined, 'INDmoney pricing'), { href: 'https://www.indmoney.com/pricing', target: '_blank', rel: 'noopener' }),
    );
    const resetBtn = createButton({
        text: 'Reset to defaults',
        variant: 'outline',
        size: 'sm',
        onClick: () => {
            const next = readRates();
            next[side] = { ...DEFAULT_RATES[side] } as never;
            setSaved(RATES, JSON.stringify(next));
            render();
        },
    });
    const actions = el('div', 'jr-actions');
    actions.style.marginTop = '10px';
    actions.append(resetBtn.el);
    ratesBox.append(grid, note, actions);
}

// ── CSV ──
function exportCsv(): void {
    const fills = readFills().filter((f) => f.market === market);
    if (fills.length === 0) return void toast('Nothing to export', { description: 'Log an order first.' });
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([toCsv(fills)], { type: 'text/csv' }));
    a.download = `vela-journal-${market === 'IN' ? 'india' : 'us'}-${today()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importCsv(): Promise<void> {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    const { fills, skipped } = fromCsv(await file.text(), market);
    const have = readFills();
    const sig = (f: Fill): string => [f.market, f.date, f.time ?? '', f.symbol, f.side, f.qty, f.price].join('|');
    const known = new Set(have.map(sig));
    const fresh = fills.filter((f) => !known.has(sig(f)));
    saveFills([...have, ...fresh]);
    render();
    const dupes = fills.length - fresh.length;
    toast(`Imported ${plural(fresh.length, 'order')}`, {
        description: [dupes ? `${plural(dupes, 'order')} already in the journal` : '', skipped ? `${plural(skipped, 'row')} could not be read (each needs a date, stock, buy or sell, quantity and price)` : ''].filter(Boolean).join('. ') || 'Everything in the file is in your journal now.',
        duration: 8000,
    });
}

// ── Live prices for open positions ──
const providers = { IN: nseStocks(), US: usStocks() };
const lists = new Map<Market, Promise<SymbolDescriptor[]>>();
function symbolList(m: Market): Promise<SymbolDescriptor[]> {
    if (!lists.has(m)) lists.set(m, (providers[m].listSymbols?.() ?? Promise.resolve([])).catch(() => (lists.delete(m), [])));
    return lists.get(m)!;
}
let lastOpen: Holding[] = [];
async function refreshQuotes(): Promise<void> {
    await Promise.all(
        lastOpen.map(async (h) => {
            try {
                const bars = await providers[h.market].getBars(h.symbol, 'D', { limit: 5 });
                const last = bars[bars.length - 1]?.close;
                if (last) quotes.set(`${h.market}:${h.symbol}`, last);
            } catch {
                // an unknown symbol or no network: the row keeps its dots
            }
        }),
    );
    paintOpen();
}
function paintOpen(): void {
    openTable.setRows(lastOpen.map((h) => ({ ...h, last: quotes.get(`${h.market}:${h.symbol}`) })));
}
setInterval(() => void refreshQuotes(), 30_000);

// ── Render ──
function render(): void {
    const rates = readRates();
    const all = readFills();
    const fills = all.filter((f) => f.market === market);
    const { closed, open, charges } = ledger(fills, rates);
    const days = sumBy(closed, (d) => d);
    const months = sumBy(closed, (d) => d.slice(0, 7));
    const now = today();
    const nowMonth = now.slice(0, 7);
    const sum = (ts: readonly Closed[]): number => ts.reduce((a, t) => a + t.net, 0);

    // Figures
    const td = days.get(now);
    figToday.set(money(td?.net ?? 0), toneOf(td?.net ?? 0), td ? `${plural(td.trades, 'trade')} closed` : 'No trades closed today');
    const tm = months.get(nowMonth);
    const monthDays = [...days].filter(([d]) => d.startsWith(nowMonth));
    const best = monthDays.reduce<[string, number] | null>((b, [d, s]) => (!b || s.net > b[1] ? [d, s.net] : b), null);
    figMonth.set(money(tm?.net ?? 0), toneOf(tm?.net ?? 0), best && best[1] > 0 ? `Best day ${dayLabel(best[0]).replace(/, \d{4}$/, '')}: ${money(best[1])}` : tm ? `${plural(tm.trades, 'trade')}` : 'No trades closed this month');
    const total = sum(closed);
    const dayList = [...days].sort(([a], [b]) => a.localeCompare(b));
    const dd = maxDrawdown(dayList.map(([, s]) => s.net));
    figAll.set(money(total), toneOf(total), closed.length ? `${plural(closed.length, 'trade')} · deepest dip ${money(-dd, market, false)}` : 'Your total after charges');
    const wins = closed.filter((t) => t.net > 0);
    const losses = closed.filter((t) => t.net < 0);
    let streak = 0; // winning days in a row, up to the latest trading day
    for (let i = dayList.length - 1; i >= 0 && dayList[i]![1].net > 0; i--) streak++;
    figWin.set(
        closed.length ? `${Math.round((wins.length / closed.length) * 100)}%` : '—',
        closed.length ? (wins.length >= losses.length ? 'profit' : 'loss') : 'neutral',
        closed.length ? `Avg win ${money(sum(wins) / (wins.length || 1))} · avg loss ${money(sum(losses) / (losses.length || 1))}${streak > 1 ? ` · ${streak} green days in a row` : ''}` : 'Of your closed trades',
    );
    const paid = [...charges.values()].reduce((a, c) => a + c.total, 0);
    const gross = closed.reduce((a, t) => a + t.gross, 0);
    figCharges.set(money(paid, market, false), 'neutral', fills.length ? `${plural(fills.length, 'order')}${gross > 0 ? ` · ${Math.round((closed.reduce((a, t) => a + t.charges, 0) / gross) * 100)}% of your gross profit` : ''}` : 'Brokerage, taxes and fees');

    // Calendar
    const cal: Record<string, MonthGridDay> = {};
    for (const [d, s] of days) {
        if (!d.startsWith(month)) continue;
        cal[d] = { value: compact(s.net), detail: `${plural(s.trades, 'trade')} · ${Math.round((s.wins / s.trades) * 100)}%`, tone: s.net > 0.004 ? 'profit' : s.net < -0.004 ? 'loss' : 'neutral', label: `${dayLabel(d)}: ${money(s.net)}, ${plural(s.trades, 'trade')}` };
    }
    for (const f of fills) if (f.date.startsWith(month) && !cal[f.date]) cal[f.date] = { detail: plural(fills.filter((x) => x.date === f.date).length, 'order'), tone: 'neutral' };
    calendar.setDays(cal);
    calendar.setSelected(selectedDay);
    monthLabel.textContent = longMonth(month);
    const mNet = months.get(month)?.net ?? 0;
    monthTotal.textContent = months.has(month) ? money(mNet) : '';
    monthTotal.className = `jr-month-total ${mNet > 0 ? 'jr-profit' : mNet < 0 ? 'jr-loss' : 'jr-muted'}`;

    // Monthly bars: the 12 months ending this one
    const barData = Array.from({ length: 12 }, (_, i) => addMonths(nowMonth, i - 11)).map((m) => ({ label: m, value: Math.round((months.get(m)?.net ?? 0) * 100) / 100 }));
    bars.setData(barData);

    // Running total
    let run = 0;
    const points = dayList.map(([d, s]) => ({ x: new Date(`${d}T12:00:00`).getTime(), y: Math.round((run += s.net) * 100) / 100 }));
    curve.setData(points.length === 1 ? [{ x: points[0]!.x - 86_400_000, y: 0 }, ...points] : points);
    curveCard.el.querySelector('[data-slot="card-description"]')?.replaceChildren(dd > 0 ? `Profit after charges, added up day by day. Deepest dip from a high: ${money(-dd, market, false)}.` : 'Profit after charges, added up day by day.');

    // By stock
    const perStock = new Map<string, StockRow>();
    for (const t of closed) {
        const r = perStock.get(t.symbol) ?? { symbol: t.symbol, trades: 0, wins: 0, net: 0 };
        r.trades++;
        r.net += t.net;
        if (t.net > 0) r.wins++;
        perStock.set(t.symbol, r);
    }
    stockTable.setRows([...perStock.values()]);

    // Open positions
    const changed = open.map((h) => `${h.market}:${h.symbol}`).join() !== lastOpen.map((h) => `${h.market}:${h.symbol}`).join();
    lastOpen = open;
    paintOpen();
    if (changed) void refreshQuotes();

    // Log
    const closedBy = new Map(closed.map((t) => [t.fillId, t]));
    const shown = (selectedDay ? fills.filter((f) => f.date === selectedDay) : fills).sort(byTime);
    logTable.setRows(shown.map((fill) => ({ fill, charges: charges.get(fill.id)!, closed: closedBy.get(fill.id) })));
    filterLine.replaceChildren();
    if (selectedDay) {
        const s = days.get(selectedDay);
        filterLine.append(
            `${dayLabel(selectedDay)}: ${plural(shown.length, 'order')}${s ? `, ${money(s.net)} after charges` : ''}`,
            createButton({ text: 'Show all', variant: 'ghost', size: 'xs', onClick: () => ((selectedDay = null), render()) }).el,
        );
        filterLine.style.marginBottom = '8px';
    } else filterLine.style.marginBottom = '0';
    logCard.setTitle(`Orders${fills.length ? ` (${fills.length})` : ''}`);

    renderRates();
    form.preview();
}

onSavedChange(FILLS, render);
onSavedChange(RATES, render);
render();
// The page stays open across midnight: today's figures move on to the new day.
const shownDay = today();
setInterval(() => {
    if (today() === shownDay) return;
    location.reload(); // the calendar's today mark is set once, when it is built
}, 60_000);
