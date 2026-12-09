// Logs a broker's holdings into the playground as trades (playground/positions.ts), through the PC
// server's sync endpoint, so every device gets them. Reads JSON on stdin:
//   { "source": "indmoney", "holdings": [{ "symbol": "NASDAQ:NVDA", "units": 0.7656, "invested": 119.56 }] }
// Each holding becomes one BUY at its average price (invested / units), under a fixed id
// (`<source>:<symbol>`): importing again updates it, and a holding no longer listed (sold) is removed.
// Trades entered by hand are never touched.
//   node scripts/import-holdings.mjs < holdings.json
const SERVER = process.env.VELA_SERVER ?? 'http://localhost:5190';
const { source, holdings } = JSON.parse(await new Response(process.stdin).text());
if (!/^[a-z]+$/.test(source ?? '') || !Array.isArray(holdings)) throw new Error('expected { source, holdings: [...] }');

const state = await (await fetch(`${SERVER}/__state`)).json();
const items = JSON.parse(state['vela-play:positions'] ?? '{"$items":{}}').$items ?? {};
const now = Date.now();
const next = {};
const keep = new Set();
for (const h of holdings) {
    if (typeof h.symbol !== 'string' || !(h.units > 0) || !(h.invested > 0)) throw new Error(`bad holding: ${JSON.stringify(h)}`);
    const id = `${source}:${h.symbol}`;
    keep.add(id);
    const v = { id, symbol: h.symbol, side: 'buy', price: h.invested / h.units, amount: h.invested, source };
    const old = items[id];
    if (old && !old.d && JSON.stringify(old.v) === JSON.stringify(v)) continue; // unchanged
    next[id] = { t: now, c: old?.c ?? now, v };
}
for (const [id, item] of Object.entries(items)) {
    if (id.startsWith(`${source}:`) && !item.d && !keep.has(id)) next[id] = { t: now, d: 1 }; // sold
}
if (Object.keys(next).length === 0) {
    console.log('Already up to date.');
} else {
    const res = await fetch(`${SERVER}/__sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ 'vela-play:positions': JSON.stringify({ $items: next }) }) });
    if (!res.ok) throw new Error(`server answered ${res.status}`);
    for (const [id, item] of Object.entries(next)) console.log(item.d ? `removed ${id}` : `logged ${id}: BUY ${item.v.amount / item.v.price} @ ${item.v.price.toFixed(2)}`);
}
