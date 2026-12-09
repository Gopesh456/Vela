// Buyside & sellside liquidity, a native indicator for the playground's charts. Resting orders
// gather just beyond equal highs (buyside liquidity) and equal lows (sellside liquidity): two or
// more swing highs (or lows) within a small distance of each other mark a level. The level runs
// on until price trades through it; that sweep is shaded as a zone. Liquidity voids are the
// ranges a strong candle skipped over (the gap between the bars before and after it), shaded
// until price trades back through them.
//   Present mode shows what is still live: levels not yet swept, voids not yet filled, and the
//   latest sweep on each side. Historical mode shows the last levels, sweeps and voids of the
//   whole history, to see how price behaved around them.
import { registerNativeIndicator, type NativeIndicator, type NativeIndicatorContext } from '../src/plugin';
import type { InputSchema, InputValue } from '../src/core/model/inputs';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { DrawingBox, DrawingLine } from '../src/core/model/drawings';

export interface LiquidityOptions {
    /** Bars on each side of a swing high or low. */
    length: number;
    /** Swing points within ATR / margin of each other are "equal". */
    margin: number;
    buyside: boolean;
    /** A swept zone's depth beyond its level: ATR / zoneMargin. */
    buysideMargin: number;
    sellside: boolean;
    sellsideMargin: number;
    voids: boolean;
    mode: 'Present' | 'Historical';
    /** The most levels shown on each side. */
    visible: number;
}

export interface Level {
    side: 'buy' | 'sell';
    price: number;
    /** Bar index of the first swing point of the level, and of the latest. */
    from: number;
    last: number;
    /** Swing points that make it. */
    touches: number;
    /** Bar index where price traded through it, if it has. */
    swept?: number;
    /** The swept zone's far edge (above a buyside level, below a sellside one). */
    zoneEdge: number;
}

export interface Void {
    side: 'bull' | 'bear';
    top: number;
    bottom: number;
    /** The candle that left it. */
    at: number;
    /** Bar index where price traded back through all of it. */
    filled?: number;
}

/** Wilder's average true range, one value per bar (NaN until `len` bars). */
export function atr(bars: readonly OHLCV[], len: number): number[] {
    const out: number[] = new Array(bars.length).fill(NaN);
    let avg = 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i]!;
        const tr = i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1]!.close), Math.abs(b.low - bars[i - 1]!.close));
        if (i < len) {
            avg += tr / len;
            if (i === len - 1) out[i] = avg;
        } else {
            avg = (avg * (len - 1) + tr) / len;
            out[i] = avg;
        }
    }
    return out;
}

const isPivot = (bars: readonly OHLCV[], p: number, len: number, side: 'buy' | 'sell'): boolean => {
    const v = side === 'buy' ? bars[p]!.high : bars[p]!.low;
    for (let j = p - len; j <= p + len; j++) {
        if (j === p) continue;
        const w = side === 'buy' ? bars[j]!.high : bars[j]!.low;
        // ties on the left side count as the earlier pivot's, so one flat top makes one pivot
        if (side === 'buy' ? w > v || (j < p && w === v) : w < v || (j < p && w === v)) return false;
    }
    return true;
};

export function findLiquidity(bars: readonly OHLCV[], o: LiquidityOptions): { levels: Level[]; voids: Void[] } {
    const range = atr(bars, 10);
    const levels: Level[] = [];
    const voids: Void[] = [];
    const len = Math.max(1, Math.round(o.length));
    const sides: Array<'buy' | 'sell'> = [...(o.buyside ? (['buy'] as const) : []), ...(o.sellside ? (['sell'] as const) : [])];
    // Swing points still waiting for an equal partner, per side.
    const loose: Record<'buy' | 'sell', number[]> = { buy: [], sell: [] };
    const open: Level[] = [];

    for (let i = 0; i < bars.length; i++) {
        const b = bars[i]!;
        // Sweeps: a bar trading through a live level takes that liquidity.
        for (let k = open.length - 1; k >= 0; k--) {
            const lv = open[k]!;
            if (lv.last >= i - len) continue; // the swing that set it is still being confirmed
            if (lv.side === 'buy' ? b.high > lv.price : b.low < lv.price) {
                lv.swept = i;
                open.splice(k, 1);
            }
        }
        // Swing points confirm `len` bars late.
        const p = i - len;
        const a = range[p] ?? NaN;
        if (p >= len && Number.isFinite(a)) {
            for (const side of sides) {
                if (!isPivot(bars, p, len, side)) continue;
                const price = side === 'buy' ? bars[p]!.high : bars[p]!.low;
                const tol = a / Math.max(0.1, o.margin);
                const zone = a / Math.max(0.1, side === 'buy' ? o.buysideMargin : o.sellsideMargin);
                const joined = open.find((lv) => lv.side === side && Math.abs(lv.price - price) <= tol);
                if (joined) {
                    joined.touches++;
                    joined.last = p;
                    joined.price = side === 'buy' ? Math.max(joined.price, price) : Math.min(joined.price, price);
                    joined.zoneEdge = side === 'buy' ? joined.price + zone : joined.price - zone;
                    continue;
                }
                const pool = loose[side];
                // A swing point beyond an older loose one ends that one's chance: price already went past it.
                for (let k = pool.length - 1; k >= 0; k--) {
                    const q = side === 'buy' ? bars[pool[k]!]!.high : bars[pool[k]!]!.low;
                    if (side === 'buy' ? price > q + tol : price < q - tol) pool.splice(k, 1);
                }
                const partner = pool.findIndex((q) => Math.abs((side === 'buy' ? bars[q]!.high : bars[q]!.low) - price) <= tol);
                if (partner >= 0) {
                    const q = pool.splice(partner, 1)[0]!;
                    const qp = side === 'buy' ? bars[q]!.high : bars[q]!.low;
                    const lvPrice = side === 'buy' ? Math.max(qp, price) : Math.min(qp, price);
                    const lv: Level = { side, price: lvPrice, from: q, last: p, touches: 2, zoneEdge: side === 'buy' ? lvPrice + zone : lvPrice - zone };
                    // price may already have traded through it between the two swings' confirmation and now
                    let swept: number | undefined;
                    for (let j = p + 1; j <= i && swept === undefined; j++) if (side === 'buy' ? bars[j]!.high > lvPrice : bars[j]!.low < lvPrice) swept = j;
                    if (swept !== undefined) lv.swept = swept;
                    else open.push(lv);
                    levels.push(lv);
                } else {
                    pool.push(p);
                    if (pool.length > 50) pool.shift();
                }
            }
        }
        // Voids: a strong candle whose neighbours leave a gap between them.
        if (o.voids && i >= 2 && Number.isFinite(range[i - 1]!)) {
            const before = bars[i - 2]!;
            const mid = bars[i - 1]!;
            const strong = Math.abs(mid.close - mid.open) > range[i - 1]!;
            if (strong && b.low > before.high) voids.push({ side: 'bull', top: b.low, bottom: before.high, at: i - 1 });
            if (strong && b.high < before.low) voids.push({ side: 'bear', top: before.low, bottom: b.high, at: i - 1 });
        }
        // Price trading back into a void fills it from the near side.
        for (const v of voids) {
            if (v.filled !== undefined || v.at >= i - 1) continue;
            if (v.side === 'bull') v.top = Math.min(v.top, Math.max(v.bottom, b.low));
            else v.bottom = Math.max(v.bottom, Math.min(v.top, b.high));
            if (v.top - v.bottom <= 1e-12) v.filled = i;
        }
    }
    return { levels, voids };
}

// ── The indicator ──
const GREEN = '#4caf50';
const RED = '#f23645';
const tint = (hex: string, alpha: number): string => `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;

// The settings dialog, row for row: one "Liquidity detection" group of five rows.
const G = 'Liquidity detection';
const INPUTS: InputSchema[] = [
    { key: 'length', title: 'Detection Length', type: 'int', defval: 7, min: 3, group: G, inline: 'ln' },
    { key: 'margin', title: 'Margin', type: 'float', defval: 6.9, min: 2, max: 7, step: 0.1, group: G, inline: 'ln' },
    { key: 'buyside', title: 'Buyside Liquidity Zones, Margin', type: 'bool', defval: true, group: G, inline: 'buyside' },
    { key: 'buysideMargin', title: '', type: 'float', defval: 2.3, min: 1.5, max: 10, step: 0.1, group: G, inline: 'buyside' },
    { key: 'buysideColor', title: '', type: 'color', defval: GREEN, group: G, inline: 'buyside' },
    { key: 'sellside', title: 'Sellside Liquidity Zones, Margin', type: 'bool', defval: true, group: G, inline: 'sellside' },
    { key: 'sellsideMargin', title: '', type: 'float', defval: 2.3, min: 1.5, max: 10, step: 0.1, group: G, inline: 'sellside' },
    { key: 'sellsideColor', title: '', type: 'color', defval: RED, group: G, inline: 'sellside' },
    { key: 'voids', title: 'Liquidity Voids, Bullish', type: 'bool', defval: false, group: G, inline: 'void' },
    { key: 'bullVoidColor', title: '', type: 'color', defval: GREEN, group: G, inline: 'void' },
    { key: 'bearVoidColor', title: 'Bearish', type: 'color', defval: RED, group: G, inline: 'void' },
    { key: 'labels', title: 'Label', type: 'bool', defval: false, group: G, inline: 'void' },
    { key: 'mode', title: 'Mode', type: 'string', defval: 'Present', options: ['Present', 'Historical'], group: G, inline: 'mode' },
    { key: 'visible', title: '# Visible Levels', type: 'int', defval: 3, min: 2, max: 50, group: G, inline: 'mode' },
];
const defaults = (): Record<string, InputValue> => Object.fromEntries(INPUTS.map((i) => [i.key, i.defval]));

function options(v: Record<string, InputValue>): LiquidityOptions & { colors: { buy: string; sell: string; bull: string; bear: string }; labels: boolean } {
    const n = (k: string, d: number): number => (typeof v[k] === 'number' && Number.isFinite(v[k]) ? (v[k] as number) : d);
    const b = (k: string, d: boolean): boolean => (typeof v[k] === 'boolean' ? (v[k] as boolean) : d);
    const c = (k: string, d: string): string => (typeof v[k] === 'string' && /^#[0-9a-f]{6}$/i.test(v[k] as string) ? (v[k] as string) : d);
    return {
        length: n('length', 7),
        margin: n('margin', 6.9),
        buyside: b('buyside', true),
        buysideMargin: n('buysideMargin', 2.3),
        sellside: b('sellside', true),
        sellsideMargin: n('sellsideMargin', 2.3),
        voids: b('voids', false),
        mode: v.mode === 'Historical' ? 'Historical' : 'Present',
        visible: Math.max(1, Math.round(n('visible', 3))),
        labels: b('labels', false),
        colors: { buy: c('buysideColor', GREEN), sell: c('sellsideColor', RED), bull: c('bullVoidColor', GREEN), bear: c('bearVoidColor', RED) },
    };
}

const line = (id: string, x1: number, x2: number, y: number, color: string, extend: DrawingLine['extend'], style: DrawingLine['style']): DrawingLine => ({
    id, paneId: '', xloc: 'bar_time', x1, y1: y, x2, y2: y, extend, color, invisible: false, width: 1, style, arrowLeft: false, arrowRight: false,
});
const box = (id: string, left: number, right: number, top: number, bottom: number, bg: string, extend: DrawingBox['extend'], text = '', textColor = ''): DrawingBox => ({
    id, paneId: '', xloc: 'bar_time', left, right, top, bottom, extend, bgColor: bg, borderColor: 'transparent', borderWidth: 0, borderStyle: 'solid',
    text, textColor, textSize: 'tiny', hAlign: 'right', vAlign: 'center', wrap: false, fontFamily: 'default', bold: false, italic: false,
});

function draw(bars: readonly OHLCV[], v: Record<string, InputValue>): Parameters<NativeIndicatorContext['emit']>[0] {
    const o = options(v);
    const { levels, voids } = findLiquidity(bars, o);
    const t = (i: number): number => bars[Math.min(i, bars.length - 1)]!.time;
    const lastT = t(bars.length - 1);
    const lines: DrawingLine[] = [];
    const boxes: DrawingBox[] = [];
    for (const side of ['buy', 'sell'] as const) {
        const color = o.colors[side];
        const mine = levels.filter((l) => l.side === side);
        const live = mine.filter((l) => l.swept === undefined);
        const swept = mine.filter((l) => l.swept !== undefined).sort((a, b) => a.swept! - b.swept!);
        const shown = o.mode === 'Present' ? [...live.slice(-o.visible), ...swept.slice(-1)] : mine.slice(-o.visible);
        for (const l of shown) {
            const id = `${side}-${t(l.from)}`;
            if (l.swept === undefined) {
                lines.push(line(`${id}-line`, t(l.from), lastT, l.price, color, 'right', 'dashed'));
                continue;
            }
            const top = side === 'buy' ? l.zoneEdge : l.price;
            const bottom = side === 'buy' ? l.price : l.zoneEdge;
            lines.push(line(`${id}-line`, t(l.from), t(l.swept), l.price, color, 'none', 'solid'));
            boxes.push(box(`${id}-zone`, t(l.from), t(l.swept), top, bottom, tint(color, 0.18), 'none'));
        }
    }
    if (o.voids) {
        const list = o.mode === 'Present' ? voids.filter((x) => x.filled === undefined) : voids;
        for (const x of list.slice(-50)) {
            const color = x.side === 'bull' ? o.colors.bull : o.colors.bear;
            const end = x.filled === undefined ? lastT : t(x.filled);
            boxes.push(box(`void-${x.side}-${t(x.at)}`, t(x.at), end, x.top, x.bottom, tint(color, x.filled === undefined ? 0.22 : 0.1), x.filled === undefined ? 'right' : 'none', o.labels && x.filled === undefined ? (x.side === 'bull' ? 'Bullish void' : 'Bearish void') : '', tint(color, 0.8)));
        }
    }
    return { lines, boxes };
}

registerNativeIndicator({
    type: 'dev.liquidity',
    title: 'Buyside & Sellside Liquidity',
    shortTitle: 'Liquidity',
    paneHint: 'price',
    overlay: true,
    inputsSchema: () => INPUTS,
    defaultInputs: defaults,
    create(): NativeIndicator {
        let ctx: NativeIndicatorContext | null = null;
        let inputs = defaults();
        let paused = false;
        const run = (): void => {
            if (!ctx || paused) return;
            const bars = ctx.bars();
            if (bars.length > 30) ctx.emit(draw(bars, inputs));
            else ctx.emit({});
        };
        return {
            start(c, values) {
                ctx = c;
                inputs = { ...defaults(), ...values };
                run();
            },
            onBars: run,
            onViewport() {},
            setInputs(values) {
                inputs = { ...defaults(), ...values };
                run();
            },
            suspend() {
                paused = true;
            },
            resume() {
                paused = false;
                run();
            },
            stop() {
                ctx = null;
            },
        };
    },
});
