const RECENT_SYMBOLS = 12;
export class ChartHistory {
    runId;
    snapshots = new Map();
    keepIntraday = new Set();
    preload;
    preloadKey = '';
    use(runId) {
        if (this.runId === runId)
            return;
        this.stopPreload();
        this.snapshots.clear();
        this.runId = runId;
    }
    get(symbol) { return this.snapshots.get(symbol); }
    known(symbol, timeframe) {
        const snapshot = this.get(symbol);
        if (!this.runId || !snapshot)
            return;
        const revisions = {};
        for (const period of ['1d', timeframe]) {
            const chart = snapshot.charts[period];
            if (chart)
                revisions[period] = chart.revision;
        }
        return { run_id: this.runId, revisions };
    }
    retainIntraday(symbols) {
        this.keepIntraday = new Set(symbols);
        for (const [symbol, snapshot] of this.snapshots) {
            if (this.keepIntraday.has(symbol))
                continue;
            for (const period of Object.keys(snapshot.charts)) {
                if (period === '1d')
                    continue;
                delete snapshot.charts[period];
                delete snapshot.warnings[period];
            }
        }
    }
    receive(view) {
        const snapshot = this.get(view.symbol) ?? { charts: {}, warnings: {} };
        for (const [period, chart] of Object.entries(view.charts)) {
            const previous = snapshot.charts[period];
            const warning = view.status.warnings?.[period];
            if (chart.bars !== undefined)
                snapshot.charts[period] = chart;
            else if (previous?.revision === chart.revision && !warning)
                snapshot.charts[period] = { ...previous, ...chart };
            if (warning)
                snapshot.warnings[period] = warning;
            else
                delete snapshot.warnings[period];
        }
        if (view.summary)
            snapshot.summary = view.summary;
        this.snapshots.delete(view.symbol);
        this.snapshots.set(view.symbol, snapshot);
        if (this.snapshots.size > RECENT_SYMBOLS) {
            for (const symbol of this.snapshots.keys()) {
                if (this.keepIntraday.has(symbol))
                    continue;
                this.snapshots.delete(symbol);
                break;
            }
        }
    }
    stopPreload() {
        this.preload?.abort();
        this.preload = undefined;
        this.preloadKey = '';
    }
    preloadDaily(mode, neighbors) {
        const runId = this.runId;
        if (!runId)
            return;
        const symbols = [...new Set(neighbors)];
        const key = symbols.join(',');
        if (key === this.preloadKey)
            return;
        this.stopPreload();
        this.preloadKey = key;
        const controller = new AbortController();
        this.preload = controller;
        void this.readNeighbors(mode, runId, symbols, controller.signal);
    }
    async readNeighbors(mode, runId, symbols, signal) {
        for (const symbol of symbols) {
            if (signal.aborted)
                return;
            if (this.get(symbol)?.charts['1d'])
                continue;
            try {
                const params = new URLSearchParams({ symbol, timeframe: '1d' });
                const response = await fetch('/v1/chart?' + params, { signal });
                if (!response.ok)
                    continue;
                const view = await response.json();
                if (signal.aborted || this.runId !== runId)
                    return;
                if (view.run_id === runId && view.app_mode === mode && view.symbol === symbol && view.timeframe === '1d' &&
                    view.charts['1d']?.bars && !this.get(symbol)?.charts['1d'])
                    this.receive(view);
            }
            catch {
                // The selected symbol still uses the live stream if a speculative read fails.
            }
        }
    }
}
