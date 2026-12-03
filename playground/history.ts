// Older candles as you scroll back: when a chart's left edge comes near the oldest candle it
// holds, it asks for 1,000 more. Vela deepens the series in place (the view stays where it is)
// and fetches the extra candles behind it; once a source has nothing older (a coin's listing,
// Yahoo's 60-day intraday window), the chart stops asking.
import type { DataProvider } from '../src';
import type { VelaWorkspace } from '../src/workspace';

const STEP = 1000;
/** provider:ticker|timeframe → the oldest candle time any request returned. */
const oldest = new Map<string, number>();

/** Wrap a data source so the charts know how far back each series reaches. */
export function tracked(name: string, provider: DataProvider): DataProvider {
    const getBars = provider.getBars.bind(provider);
    provider.getBars = async (ticker, timeframe, range) => {
        const bars = await getBars(ticker, timeframe, range);
        const first = bars[0]?.time;
        const key = `${name}:${ticker}|${timeframe}`;
        if (first !== undefined && first < (oldest.get(key) ?? Infinity)) oldest.set(key, first);
        return bars;
    };
    return provider;
}

/** Call once the workspace exists: every chart cell, and the ones a later layout switch adds. */
export function bindHistory(ws: VelaWorkspace): void {
    const watch = (id: string): void => {
        const chart = ws.cell(id)?.chart;
        if (!chart) return;
        let busy = false;
        const spent = new Set<string>(); // series that have nothing older
        chart.on('viewport:changed', ({ from, to }) => {
            const r = chart.data.resolve(chart.market.symbol ?? '');
            if (!r || busy) return;
            const key = `${r.provider}:${r.ticker}|${chart.market.timeframe}`;
            const first = oldest.get(key);
            if (first === undefined || spent.has(key) || from - first > (to - from) / 4) return; // more than a quarter screen still to the left
            busy = true;
            void chart
                .setMarket({ bars: (chart.market.bars ?? STEP) + STEP })
                .then(() => chart.historyComplete())
                .then(() => {
                    if (oldest.get(key) === first) spent.add(key);
                })
                .finally(() => (busy = false));
        });
    };
    ws.cells().forEach((c) => watch(c.id));
    ws.on('cell:created', ({ id }) => watch(id));
}
