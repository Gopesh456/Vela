import { describe, expect, it } from 'vitest';
import { chargesOf, valueBeforeCharges, DEFAULT_RATES, fromCsv, ledger, maxDrawdown, sumBy, toCsv, toIsoDate, type Fill } from '../playground/journal-math';

let n = 0;
const fill = (p: Partial<Fill> & Pick<Fill, 'side' | 'qty' | 'price'>): Fill => ({
    id: `f${++n}`,
    date: '2026-12-01',
    symbol: 'RELIANCE',
    market: 'IN',
    product: 'delivery',
    created: n,
    value: p.qty * p.price,
    ...p,
});
const ZERO = { in: { ...DEFAULT_RATES.in, brokeragePct: 0, brokerageMin: 0, sttDelivery: 0, sttIntradaySell: 0, exchange: 0, sebi: 0, stampDelivery: 0, stampIntraday: 0, dpPerSell: 0 }, us: { ...DEFAULT_RATES.us, brokeragePct: 0 } };

describe('journal charges', () => {
    it('caps Indian brokerage at ₹20 and floors it at ₹2', () => {
        expect(chargesOf({ market: 'IN', side: 'buy', value: 100_000, product: 'delivery' }, DEFAULT_RATES).brokerage).toBe(20);
        expect(chargesOf({ market: 'IN', side: 'buy', value: 5_000, product: 'delivery' }, DEFAULT_RATES).brokerage).toBeCloseTo(5);
        expect(chargesOf({ market: 'IN', side: 'buy', value: 500, product: 'delivery' }, DEFAULT_RATES).brokerage).toBe(2);
    });
    it('charges a delivery sell STT, the depository fee and GST; a buy stamp duty', () => {
        const sell = chargesOf({ market: 'IN', side: 'sell', value: 100_000, product: 'delivery' }, DEFAULT_RATES);
        expect(sell.stt).toBeCloseTo(100);
        expect(sell.stamp).toBe(0);
        expect(sell.dp).toBe(18.5);
        expect(sell.gst).toBeCloseTo((20 + 2.97 + 0.1 + 18.5) * 0.18);
        const buy = chargesOf({ market: 'IN', side: 'buy', value: 100_000, product: 'intraday' }, DEFAULT_RATES);
        expect(buy.stt).toBe(0);
        expect(buy.stamp).toBeCloseTo(3);
        expect(buy.dp).toBe(0);
    });
    it('caps US brokerage at $25 plus GST, and adds the flat fee', () => {
        const c = chargesOf({ market: 'US', side: 'buy', value: 20_000, product: 'delivery' }, DEFAULT_RATES);
        expect(c.brokerage).toBe(25);
        expect(c.exchange).toBe(0.01);
        expect(c.total).toBeCloseTo(29.51);
    });
});

describe('journal ledger', () => {
    it('matches first in, first out and books profit on the closing day', () => {
        const fills = [
            fill({ side: 'buy', qty: 10, price: 100, date: '2026-11-03' }),
            fill({ side: 'buy', qty: 10, price: 120, date: '2026-11-04' }),
            fill({ side: 'sell', qty: 15, price: 130, date: '2026-12-02' }),
        ];
        const { closed, open } = ledger(fills, ZERO);
        expect(closed).toHaveLength(1);
        expect(closed[0]!.gross).toBeCloseTo(10 * 30 + 5 * 10);
        expect(closed[0]!.entry).toBeCloseTo((1000 + 600) / 15);
        expect(closed[0]!.opened).toBe('2026-11-03');
        expect(open).toEqual([{ symbol: 'RELIANCE', market: 'IN', qty: 5, avg: 120, charges: 0 }]);
        expect(sumBy(closed, (d) => d.slice(0, 7)).get('2026-12')!.net).toBeCloseTo(350);
    });
    it('works profit out from the order value, the amount paid before charges', () => {
        const fills = [fill({ side: 'buy', qty: 4, price: 100, value: 398 }), fill({ side: 'sell', qty: 4, price: 110, value: 441 })];
        const { closed, charges } = ledger(fills, ZERO);
        expect(closed[0]!.entry).toBeCloseTo(99.5);
        expect(closed[0]!.exit).toBeCloseTo(110.25);
        expect(closed[0]!.gross).toBeCloseTo(43);
        expect(ledger(fills, DEFAULT_RATES).charges.get(fills[0]!.id)!.brokerage).toBeCloseTo(2); // charged on 398, not 400
        expect(charges.size).toBe(2);
    });
    it('closes a short with a later buy', () => {
        const { closed, open } = ledger([fill({ side: 'sell', qty: 4, price: 50, product: 'intraday' }), fill({ side: 'buy', qty: 4, price: 45, product: 'intraday' })], ZERO);
        expect(closed[0]!.direction).toBe('short');
        expect(closed[0]!.gross).toBeCloseTo(20);
        expect(open).toEqual([]);
    });
    it('takes both orders’ charges out of the trade, the depository fee once per stock and day', () => {
        const fills = [fill({ side: 'buy', qty: 10, price: 1000 }), fill({ side: 'sell', qty: 5, price: 1100, date: '2026-12-02' }), fill({ side: 'sell', qty: 5, price: 1100, date: '2026-12-02' })];
        const { closed, charges } = ledger(fills, DEFAULT_RATES);
        const total = [...charges.values()].reduce((a, c) => a + c.total, 0);
        expect(closed.reduce((a, t) => a + t.charges, 0)).toBeCloseTo(total);
        expect([...charges.values()].filter((c) => c.dp > 0)).toHaveLength(1);
        expect(closed.reduce((a, t) => a + t.net, 0)).toBeCloseTo(1000 - total);
    });
    it('takes the charges out of what you paid, and adds them back to what you received', () => {
        const buy = { market: 'IN', side: 'buy', product: 'delivery' } as const;
        const v = valueBeforeCharges(10_023.66, buy, DEFAULT_RATES);
        expect(v).toBeCloseTo(10_000, 1);
        expect(v + chargesOf({ ...buy, value: v }, DEFAULT_RATES).total).toBeCloseTo(10_023.66, 1);
        const sell = { ...buy, side: 'sell' } as const;
        const s = valueBeforeCharges(9_950, sell, DEFAULT_RATES);
        expect(s - chargesOf({ ...sell, value: s }, DEFAULT_RATES).total).toBeCloseTo(9_950, 1);
        const us = { market: 'US', side: 'buy', product: 'delivery' } as const;
        expect(valueBeforeCharges(20, us, DEFAULT_RATES) / 172.64).toBeCloseTo(0.1155, 3);
    });
    it('matches a US sell statement: $15.00 sold, $14.94 credited', () => {
        const sell = { market: 'US', side: 'sell', product: 'delivery' } as const;
        const sold = 0.169683258 * 88.4107;
        expect(Math.round((sold - chargesOf({ ...sell, value: sold }, DEFAULT_RATES).total) * 100) / 100).toBe(14.94);
        expect(valueBeforeCharges(14.94, sell, DEFAULT_RATES)).toBeCloseTo(15, 1);
    });
    it('measures the deepest fall from a high', () => {
        expect(maxDrawdown([100, -30, -50, 40, -90, 200])).toBe(130);
    });
});

describe('journal CSV', () => {
    it('round-trips its own export', () => {
        const fills = [fill({ side: 'buy', qty: 3, price: 2500.5, note: 'gap up, "news"' }), fill({ side: 'sell', qty: 3, price: 2600, market: 'US', symbol: 'NVDA', time: '21:05' })];
        const back = fromCsv(toCsv(fills), 'IN', 0).fills;
        expect(back.map(({ id, created, ...f }) => f)).toEqual(fills.map(({ id, created, ...f }) => ({ time: undefined, note: undefined, ...f })));
    });
    it('reads a broker tradebook with day-first dates and skips rows it cannot read', () => {
        const csv = 'Trade Date,Stock Name,Transaction Type,Quantity,Price\n04/12/2026,TCS,BUY,2,"3,450.00"\nnot a date,TCS,BUY,2,3450\n';
        const { fills, skipped } = fromCsv(csv, 'IN');
        expect(skipped).toBe(1);
        expect(fills[0]).toMatchObject({ date: '2026-12-04', symbol: 'TCS', side: 'buy', qty: 2, price: 3450, value: 6900, market: 'IN' });
    });
    it('reads the date forms statements use', () => {
        expect(toIsoDate('2026-12-4')).toBe('2026-12-04');
        expect(toIsoDate('4-12-2026')).toBe('2026-12-04');
        expect(toIsoDate('4 Dec 2026')).toBe('2026-12-04');
        expect(toIsoDate('Dec')).toBeNull();
    });
});
