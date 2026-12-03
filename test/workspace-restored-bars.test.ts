// @vitest-environment jsdom
// A workspace restored from saved state must still honor its `bars` option. A saved cell that
// carries no history depth of its own used to drop the option and load the built-in 500.
import { describe, it, expect, beforeAll } from 'vitest';

// This jsdom build ships no `CSS` global; the style injector only needs `escape`.
(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
// jsdom has no ResizeObserver and no Web Animations — the chrome uses both decoratively.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

import { VelaWorkspace } from '../src/workspace/VelaWorkspace';
import type { DataProvider } from '../src/core/ports/DataProvider';

beforeAll(() => {
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});

const provider: DataProvider = {
    info: () => ({ name: 'fake', capabilities: { enumerate: false, stream: false, symbolInfo: false } }),
    getBars: async () => [],
};

function mount(opts: Record<string, unknown>) {
    const host = document.createElement('div');
    document.body.append(host);
    return new VelaWorkspace(host, { layout: '1', symbol: 'fake:AAA', providers: { fake: () => provider }, ...opts } as never);
}

describe('a workspace restored from saved state', () => {
    it("takes the bars option for a cell that saved no depth of its own", () => {
        const first = mount({});
        const doc = first.getState();
        first.destroy();
        for (const c of doc.charts) delete (c as { bars?: number }).bars;
        const saved = JSON.stringify(doc);

        const ws = mount({ bars: 1000, persist: 'restored', storage: { get: () => saved, set: () => undefined, remove: () => undefined } });
        expect(ws.chart.market.bars).toBe(1000);
        ws.destroy();
    });

    it("keeps a depth the cell saved itself", () => {
        const first = mount({});
        const doc = first.getState();
        first.destroy();
        for (const c of doc.charts) (c as { bars?: number }).bars = 3000;
        const saved = JSON.stringify(doc);

        const ws = mount({ bars: 1000, persist: 'restored', storage: { get: () => saved, set: () => undefined, remove: () => undefined } });
        expect(ws.chart.market.bars).toBe(3000);
        ws.destroy();
    });
});
