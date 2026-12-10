// The trade journal's arithmetic (journal.ts): what each order costs, and the profit of the
// trades it closes. Buys and sells of one stock are matched first in, first out; a sell with
// nothing bought opens a short that a later buy closes. A closed trade carries its own share of
// both orders' charges, and its profit counts on the day it closed.

export type Market = 'IN' | 'US';

export interface Fill {
    id: string;
    /** The trading day, `2026-12-04`. */
    date: string;
    /** `09:41`, optional: orders of one day without a time keep the order they were logged in. */
    time?: string;
    symbol: string;
    market: Market;
    side: 'buy' | 'sell';
    qty: number;
    /** The limit price the order was placed at. */
    price: number;
    /** What the order was worth before charges, as the broker debits or credits it (default
     *  qty × price). Profit is worked out from it: value / qty is the price actually paid. */
    value: number;
    product: 'delivery' | 'intraday';
    note?: string;
    /** Logged at (ms): the order of fills on one day without a time. */
    created: number;
}

/** Percentages are of the order value. */
export interface Rates {
    in: {
        brokeragePct: number;
        brokerageMax: number;
        brokerageMin: number;
        sttDelivery: number; // both sides
        sttIntradaySell: number;
        exchange: number;
        sebi: number;
        stampDelivery: number; // buy side
        stampIntraday: number;
        dpPerSell: number; // per stock sold from the demat, per day
        gst: number;
    };
    /** `perOrder`: a flat fee on every order, outside the brokerage and its GST; `perSell`: the regulatory fees a sell adds. */
    us: { brokeragePct: number; brokerageMax: number; gst: number; perOrder: number; perSell: number };
}

// INDmoney's published pricing and India's statutory charges, December 2026. Editable on the page.
export const DEFAULT_RATES: Rates = {
    in: {
        brokeragePct: 0.1,
        brokerageMax: 20,
        brokerageMin: 2,
        sttDelivery: 0.1,
        sttIntradaySell: 0.025,
        exchange: 0.00297,
        sebi: 0.0001,
        stampDelivery: 0.015,
        stampIntraday: 0.003,
        dpPerSell: 18.5,
        gst: 18,
    },
    us: { brokeragePct: 0.25, brokerageMax: 25, gst: 18, perOrder: 0.01, perSell: 0.01 },
};

export interface Charges {
    brokerage: number;
    stt: number;
    exchange: number;
    sebi: number;
    stamp: number;
    dp: number;
    gst: number;
    total: number;
}

/** What one order costs. `firstSellOfDay`: the depository charge falls on the first delivery sell of a stock on a day. */
export function chargesOf(f: Pick<Fill, 'market' | 'side' | 'value' | 'product'>, rates: Rates, firstSellOfDay = true): Charges {
    const v = f.value;
    const pct = (p: number): number => (v * p) / 100;
    if (f.market === 'US') {
        const brokerage = Math.min(pct(rates.us.brokeragePct), rates.us.brokerageMax);
        const gst = (brokerage * rates.us.gst) / 100;
        const fee = v > 0 ? rates.us.perOrder + (f.side === 'sell' ? rates.us.perSell : 0) : 0;
        return { brokerage, stt: 0, exchange: fee, sebi: 0, stamp: 0, dp: 0, gst, total: brokerage + fee + gst };
    }
    const r = rates.in;
    const delivery = f.product === 'delivery';
    const sell = f.side === 'sell';
    const brokerage = v > 0 ? Math.max(Math.min(pct(r.brokeragePct), r.brokerageMax), Math.min(r.brokerageMin, v)) : 0;
    const stt = delivery ? pct(r.sttDelivery) : sell ? pct(r.sttIntradaySell) : 0;
    const exchange = pct(r.exchange);
    const sebi = pct(r.sebi);
    const stamp = sell ? 0 : pct(delivery ? r.stampDelivery : r.stampIntraday);
    const dp = delivery && sell && firstSellOfDay ? r.dpPerSell : 0;
    const gst = ((brokerage + exchange + sebi + dp) * r.gst) / 100;
    return { brokerage, stt, exchange, sebi, stamp, dp, gst, total: brokerage + stt + exchange + sebi + stamp + dp + gst };
}

/** The order value before charges, from the money that left your wallet on a buy (the value plus its
 *  charges) or reached it on a sell (the value minus its charges). Charges depend on the value, so this
 *  settles on the value whose charges account for the difference. */
export function valueBeforeCharges(amount: number, f: Pick<Fill, 'market' | 'side' | 'product'>, rates: Rates): number {
    const sign = f.side === 'buy' ? -1 : 1;
    let v = amount;
    for (let i = 0; i < 30; i++) v = Math.max(0, amount + sign * chargesOf({ ...f, value: v }, rates).total);
    return Math.round(v * 100) / 100;
}

/** One closing order's result: the shares it closed, against the orders that opened them. */
export interface Closed {
    fillId: string;
    date: string;
    symbol: string;
    market: Market;
    direction: 'long' | 'short';
    qty: number;
    /** The average opening price of the shares closed. */
    entry: number;
    exit: number;
    /** The date the first of those shares was opened. */
    opened: string;
    gross: number;
    charges: number;
    net: number;
}

export interface Holding {
    symbol: string;
    market: Market;
    /** Positive long, negative short. */
    qty: number;
    /** Average price of what is still open. */
    avg: number;
    /** Charges already paid on what is still open. */
    charges: number;
}

export interface Ledger {
    closed: Closed[];
    open: Holding[];
    /** Each order's charges, by fill id. */
    charges: Map<string, Charges>;
}

interface Lot {
    qty: number; // signed
    price: number;
    costPerShare: number;
    date: string;
}

export const byTime = (a: Fill, b: Fill): number => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '') || a.created - b.created;

export function ledger(fills: readonly Fill[], rates: Rates): Ledger {
    const lots = new Map<string, Lot[]>();
    const closed: Closed[] = [];
    const charges = new Map<string, Charges>();
    const soldToday = new Set<string>();
    for (const f of [...fills].sort(byTime)) {
        const key = `${f.market}:${f.symbol}`;
        const dpKey = `${key}|${f.date}`;
        const c = chargesOf(f, rates, !soldToday.has(dpKey));
        if (f.side === 'sell' && f.product === 'delivery') soldToday.add(dpKey);
        charges.set(f.id, c);
        const perShare = f.qty > 0 ? c.total / f.qty : 0;
        const fillPrice = f.qty > 0 && f.value > 0 ? f.value / f.qty : f.price;
        const sign = f.side === 'buy' ? 1 : -1;
        const queue = lots.get(key) ?? [];
        lots.set(key, queue);
        let left = f.qty;
        let qty = 0;
        let cost = 0;
        let costCharges = 0;
        let opened = f.date;
        while (left > 1e-12 && queue.length > 0 && Math.sign(queue[0]!.qty) === -sign) {
            const lot = queue[0]!;
            const take = Math.min(left, Math.abs(lot.qty));
            if (qty === 0) opened = lot.date;
            qty += take;
            cost += take * lot.price;
            costCharges += take * lot.costPerShare;
            lot.qty += sign * take;
            left -= take;
            if (Math.abs(lot.qty) < 1e-12) queue.shift();
        }
        if (qty > 0) {
            const entry = cost / qty;
            const direction = sign === -1 ? 'long' : 'short';
            const gross = (fillPrice - entry) * qty * (direction === 'long' ? 1 : -1);
            const fees = costCharges + qty * perShare;
            closed.push({ fillId: f.id, date: f.date, symbol: f.symbol, market: f.market, direction, qty, entry, exit: fillPrice, opened, gross, charges: fees, net: gross - fees });
        }
        if (left > 1e-12) queue.push({ qty: sign * left, price: fillPrice, costPerShare: perShare, date: f.date });
    }
    const open: Holding[] = [];
    for (const [key, queue] of lots) {
        if (queue.length === 0) continue;
        const qty = queue.reduce((a, l) => a + l.qty, 0);
        const shares = Math.abs(qty);
        const avg = queue.reduce((a, l) => a + Math.abs(l.qty) * l.price, 0) / shares;
        const paid = queue.reduce((a, l) => a + Math.abs(l.qty) * l.costPerShare, 0);
        const [market, symbol] = [key.slice(0, 2) as Market, key.slice(3)];
        open.push({ symbol, market, qty, avg, charges: paid });
    }
    return { closed, open, charges };
}

export interface DayStat {
    net: number;
    gross: number;
    charges: number;
    trades: number;
    wins: number;
}

/** Closed trades summed by a key of their date (the day, `2026-12-04`, or the month, `2026-12`). */
export function sumBy(closed: readonly Closed[], key: (date: string) => string): Map<string, DayStat> {
    const out = new Map<string, DayStat>();
    for (const t of closed) {
        const k = key(t.date);
        const s = out.get(k) ?? { net: 0, gross: 0, charges: 0, trades: 0, wins: 0 };
        s.net += t.net;
        s.gross += t.gross;
        s.charges += t.charges;
        s.trades += 1;
        if (t.net > 0) s.wins += 1;
        out.set(k, s);
    }
    return out;
}

/** The largest fall of the running total from an earlier high, over days in order. */
export function maxDrawdown(dailyNet: readonly number[]): number {
    let total = 0;
    let peak = 0;
    let worst = 0;
    for (const n of dailyNet) {
        total += n;
        peak = Math.max(peak, total);
        worst = Math.max(worst, peak - total);
    }
    return worst;
}

// ── CSV ──
const COLUMNS = ['date', 'time', 'symbol', 'market', 'side', 'qty', 'price', 'value', 'product', 'note'] as const;

export function toCsv(fills: readonly Fill[]): string {
    const cell = (v: unknown): string => {
        const s = v == null ? '' : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [COLUMNS.join(','), ...[...fills].sort(byTime).map((f) => COLUMNS.map((c) => cell(f[c])).join(','))].join('\n');
}

function parseRows(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
            else if (ch === '"') quoted = false;
            else cell += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') row.push(cell), (cell = '');
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(cell);
            if (row.some((c) => c.trim() !== '')) rows.push(row);
            row = [];
            cell = '';
        } else cell += ch;
    }
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    return rows;
}

/** Fills from a CSV: this journal's export, or a broker's tradebook whose header names the same
 *  things (date, symbol or name, side or type, quantity, price; value and product optional).
 *  Rows it cannot read are counted, not guessed. */
export function fromCsv(text: string, market: Market, now = Date.now()): { fills: Fill[]; skipped: number } {
    const [head, ...rows] = parseRows(text);
    if (!head) return { fills: [], skipped: 0 };
    const names = head.map((h) => h.trim().toLowerCase());
    const col = (...keys: string[]): number => names.findIndex((n) => keys.some((k) => n === k || n.includes(k)));
    const at = {
        date: col('date'),
        time: col('time'),
        symbol: col('symbol', 'scrip', 'stock', 'name', 'ticker'),
        market: names.indexOf('market'),
        side: col('side', 'buy/sell', 'type', 'transaction'),
        qty: col('qty', 'quantity', 'units', 'shares'),
        price: col('price', 'rate'),
        value: col('value', 'amount'),
        product: col('product'),
        note: col('note'),
    };
    const fills: Fill[] = [];
    let skipped = 0;
    rows.forEach((r, i) => {
        const get = (c: number): string => (c >= 0 ? (r[c] ?? '').trim() : '');
        const num = (c: number): number => Number(get(c).replace(/[^0-9.\-]/g, ''));
        const date = toIsoDate(get(at.date));
        const side = /^s/i.test(get(at.side)) ? 'sell' : /^b/i.test(get(at.side)) ? 'buy' : null;
        const qty = Math.abs(num(at.qty));
        const price = num(at.price);
        const symbol = get(at.symbol).toUpperCase();
        if (!date || !side || !symbol || !(qty > 0) || !(price > 0)) return void skipped++;
        const value = num(at.value) > 0 ? num(at.value) : qty * price;
        const m = get(at.market).toUpperCase();
        fills.push({
            id: `${now.toString(36)}-${i}`,
            date,
            time: /^\d{1,2}:\d{2}/.test(get(at.time)) ? get(at.time).slice(0, 5).padStart(5, '0') : undefined,
            symbol,
            market: m === 'US' || m === 'IN' ? m : market,
            side,
            qty,
            price,
            value,
            product: /intra|mis/i.test(get(at.product)) ? 'intraday' : 'delivery',
            note: get(at.note) || undefined,
            created: now + i,
        });
    });
    return { fills, skipped };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** `2026-12-04`, `04/12/2026` or `04-12-2026` (day first, as Indian statements write it), `4 Dec 2026`. */
export function toIsoDate(s: string): string | null {
    const pad = (n: number): string => String(n).padStart(2, '0');
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return `${m[1]}-${pad(+m[2]!)}-${pad(+m[3]!)}`;
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s);
    if (m) return `${m[3]}-${pad(+m[2]!)}-${pad(+m[1]!)}`;
    m = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s-,]+(\d{4})/i.exec(s);
    const month = m ? MONTHS.indexOf(m[2]!.toLowerCase()) : -1;
    if (m && month >= 0) return `${m[3]}-${pad(month + 1)}-${pad(+m[1]!)}`;
    return null;
}
