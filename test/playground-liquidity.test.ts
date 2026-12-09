import { describe, expect, it } from 'vitest';
import { findLiquidity, type LiquidityOptions } from '../playground/liquidity';
import type { OHLCV } from '../src/core/model/ohlcv';

const OPTS: LiquidityOptions = { length: 2, margin: 2, buyside: true, buysideMargin: 2.3, sellside: true, sellsideMargin: 2.3, voids: true, mode: 'Historical', visible: 3 };

/** Bars from a list of [high, low] (open and close in the middle unless given). */
const bars = (rows: Array<[number, number, number?, number?]>): OHLCV[] =>
    rows.map(([high, low, open, close], i) => ({ time: i * 60_000, open: open ?? (high + low) / 2, high, low, close: close ?? (high + low) / 2, volume: 1 }));

// Two swing highs at 110 and 110.2, then a rally through them.
const LEAD: Array<[number, number]> = Array.from({ length: 12 }, (_, i): [number, number] => [100 + (i % 2) * 0.5, 98]); // lets the range average settle
const DOUBLE_TOP: Array<[number, number]> = [
    ...LEAD,
    [100, 98], [101, 99], [102, 100], [104, 101], [110, 103], [105, 101], [103, 100], [102, 99], [105, 100], [110.2, 104], [106, 102], [104, 100], [103, 99], [104, 100], [106, 101], [108, 103], [112, 107], [113, 109],
];

describe('buyside & sellside liquidity', () => {
    it('marks equal highs as one buyside level and records the sweep', () => {
        const { levels } = findLiquidity(bars(DOUBLE_TOP), { ...OPTS, sellside: false });
        expect(levels).toHaveLength(1);
        expect(levels[0]).toMatchObject({ side: 'buy', price: 110.2, from: 16, last: 21, touches: 2, swept: 28 });
        expect(levels[0]!.zoneEdge).toBeGreaterThan(110.2);
    });
    it('keeps a level live while price stays under it', () => {
        const { levels } = findLiquidity(bars(DOUBLE_TOP.slice(0, 27)), { ...OPTS, sellside: false });
        expect(levels).toHaveLength(1);
        expect(levels[0]!.swept).toBeUndefined();
    });
    it('does not pair swing highs too far apart', () => {
        const apart = DOUBLE_TOP.map(([h, l], i): [number, number] => (i === 21 ? [h - 5, l] : [h, l]));
        expect(findLiquidity(bars(apart), { ...OPTS, sellside: false }).levels).toEqual([]);
    });
    it('mirrors equal lows into a sellside level', () => {
        const flipped = DOUBLE_TOP.map(([h, l]): [number, number] => [200 - l, 200 - h]);
        const { levels } = findLiquidity(bars(flipped), { ...OPTS, buyside: false });
        expect(levels[0]).toMatchObject({ side: 'sell', price: 200 - 110.2, swept: 28 });
    });
    it('shades a void a strong candle leaves, and fills it as price comes back', () => {
        const rows: Array<[number, number, number?, number?]> = Array.from({ length: 12 }, (): [number, number] => [101, 99]);
        rows.push([101, 99], [120, 100, 100, 119], [125, 110], [124, 112], [113, 105], [104, 98]);
        const { voids } = findLiquidity(bars(rows), OPTS);
        const v = voids.find((x) => x.side === 'bull')!;
        expect(v).toMatchObject({ bottom: 101, at: 13 });
        expect(v.filled).toBe(17);
    });
});
