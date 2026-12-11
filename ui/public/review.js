import { post } from './api.js';
import { listNavigation, listSection, navigateList, searchCandidate } from './list-controls.js';
import { detailLabel, detailToggle, listCells, listHeader, listMinimumWidth, revealSymbolRow, selectSymbolRow, setListColumns, symbolRow } from './symbol-row.js';
import { $, dayKey, nyTime } from './types.js';
const labels = { trades: 'Trades', focus: 'Focus' };
const columns = [
    { field: 'symbol', label: 'Symbol', width: 'minmax(max-content, 1fr)' },
    { field: 'date', label: 'Last event · ET', width: 'max-content' },
];
function monday(day) {
    const date = new Date(day + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return date.toISOString().slice(0, 10);
}
function tabState() {
    return { symbol: '', event: undefined, position: undefined,
        scroll: 0, collapsed: new Set(), expanded: new Set() };
}
export class ReviewList {
    select;
    capture;
    redraw;
    apply;
    width;
    tabs = { trades: tabState(), focus: tabState() };
    tab = 'trades';
    data;
    rows = new Map();
    items = { trades: [], focus: [] };
    contentKey = '';
    pending = false;
    constructor(select, capture, redraw, apply, width) {
        this.select = select;
        this.capture = capture;
        this.redraw = redraw;
        this.apply = apply;
        this.width = width;
    }
    get selected() { return this.tabs[this.tab].symbol; }
    get selectedEvent() { return this.tabs[this.tab].event; }
    get selectedSymbols() { return new Set(Object.values(this.tabs).map(tab => tab.symbol)); }
    events(symbol) { return this.items[this.tab].find(item => item.symbol === symbol)?.events ?? []; }
    clearEvent() { this.tabs[this.tab].event = undefined; }
    update(data) {
        const previous = this.data;
        this.data = data;
        if (previous?.session !== data.session || previous.events_revision !== data.events_revision) {
            for (const tab of Object.keys(labels)) {
                this.items[tab] = [...data[tab]].sort((a, b) => b.events[0].day.localeCompare(a.events[0].day) ||
                    (b.events[0].time ?? 0) - (a.events[0].time ?? 0) || a.symbol.localeCompare(b.symbol))
                    .concat(data.unclassified.map(symbol => ({ symbol, events: [] })));
                if (!this.items[tab].some(item => item.symbol === this.tabs[tab].symbol)) {
                    this.tabs[tab].symbol = this.items[tab][0]?.symbol ?? '';
                    this.tabs[tab].event = undefined;
                    this.tabs[tab].position = undefined;
                }
            }
        }
        this.navigation();
    }
    remember() {
        this.tabs[this.tab].scroll = $('list-body').scrollTop;
        this.tabs[this.tab].position = this.capture();
    }
    restore() {
        this.contentKey = '';
        this.redraw();
        $('list-body').scrollTop = this.tabs[this.tab].scroll;
        this.select(this.selected, this.tabs[this.tab].position);
    }
    switchTo(tab) {
        if (tab === this.tab)
            return;
        this.remember();
        this.tab = tab;
        this.navigation();
        this.restore();
    }
    navigation() {
        if (!this.data)
            return;
        const tabs = Object.keys(labels).map(id => ({ id, label: labels[id], count: this.data[id].length }));
        listNavigation('Review list', tabs, this.tab, id => this.switchTo(id), () => void this.refresh(), {
            pending: false, running: this.pending, date: false, title: 'Refresh Review and update Unclassified to the latest available day',
        });
    }
    async refresh() {
        this.pending = true;
        this.navigation();
        $('list-notice').textContent = '';
        try {
            this.apply(await post('review', { action: 'refresh' }));
        }
        catch (error) {
            $('list-notice').textContent = error.message;
        }
        finally {
            this.pending = false;
            if ($('workspace').dataset.mode === 'review')
                this.navigation();
        }
    }
    find(ticker) {
        const symbol = ticker.endsWith('.US') ? ticker : ticker + '.US';
        return this.items[this.tab].some(item => item.symbol === symbol) ||
            this.items[this.tab === 'trades' ? 'focus' : 'trades'].some(item => item.symbol === symbol) ? symbol : undefined;
    }
    locate(symbol) {
        if (!this.items[this.tab].some(item => item.symbol === symbol)) {
            this.remember();
            this.tab = this.tab === 'trades' ? 'focus' : 'trades';
            this.navigation();
            this.contentKey = '';
        }
        const item = this.items[this.tab].find(item => item.symbol === symbol);
        if (!item)
            return;
        this.tabs[this.tab].collapsed.delete(item.events.length ? monday(item.events[0].day) : 'Unclassified');
        this.choose(symbol);
        revealSymbolRow(this.rows.get(symbol));
    }
    choose(symbol, event) {
        const state = this.tabs[this.tab];
        if (state.symbol !== symbol || event)
            state.position = undefined;
        state.symbol = symbol;
        state.event = event;
        this.redraw();
        this.select(symbol);
    }
    click(target) {
        const toggle = target.closest('[data-toggle]');
        if (toggle) {
            const key = toggle.dataset.toggle;
            const collapsed = this.tabs[this.tab].collapsed;
            if (collapsed.has(key))
                collapsed.delete(key);
            else
                collapsed.add(key);
            this.redraw();
            $('symbols').querySelector(`[data-toggle="${key}"]`)?.focus({ preventScroll: true });
            return;
        }
        const event = target.closest('[data-review-event]');
        if (event) {
            const symbol = event.dataset.symbol;
            this.choose(symbol, this.events(symbol)[Number(event.dataset.reviewEvent)]);
            return;
        }
        const row = target.closest('.symbol-row[data-symbol]');
        if (!row)
            return;
        const symbol = row.dataset.symbol;
        if (target.closest('.holdings-trades')) {
            const expanded = this.tabs[this.tab].expanded;
            if (expanded.has(symbol))
                expanded.delete(symbol);
            else
                expanded.add(symbol);
            this.redraw();
            this.rows.get(symbol)?.querySelector('.holdings-trades')?.focus({ preventScroll: true });
        }
        else {
            this.choose(symbol);
            revealSymbolRow(this.rows.get(symbol), false);
        }
    }
    keydown(event) {
        navigateList(event, this.rows, this.selected, (symbol, section) => {
            if (section)
                this.tabs[this.tab].collapsed.delete(section);
            this.choose(symbol);
        });
    }
    render(query, candidate, busy) {
        if (!this.data)
            return;
        const { session, events_revision } = this.data;
        const { collapsed, expanded } = this.tabs[this.tab];
        const key = JSON.stringify([session, events_revision, this.tab, [...collapsed], [...expanded], query, candidate, busy]);
        if (this.contentKey !== key) {
            this.contentKey = key;
            const scroller = $('list-body'), top = scroller.scrollTop;
            const header = $('list-columns'), content = $('list-content'), host = $('symbols');
            const groups = new Map();
            const result = document.createDocumentFragment();
            this.rows.clear();
            if (candidate && !this.find(candidate.ticker))
                result.append(searchCandidate(candidate, busy));
            for (const item of this.items[this.tab]) {
                if (!item.symbol.replace(/\.US$/, '').includes(query))
                    continue;
                const group = item.events.length ? monday(item.events[0].day) : 'Unclassified';
                const items = groups.get(group) ?? [];
                items.push(item);
                groups.set(group, items);
            }
            for (const [group, items] of groups) {
                const folded = !query && collapsed.has(group);
                const { section } = listSection(group, group === 'Unclassified' ? group : 'Week of ' + group, items.length, folded, items[0].symbol);
                if (!folded)
                    for (const item of items)
                        this.appendItem(section, item);
                result.append(section);
            }
            if (!result.childNodes.length) {
                const empty = document.createElement('div');
                empty.className = 'empty-list';
                empty.textContent = 'No symbols';
                result.append(empty);
            }
            setListColumns(content, columns, 'date');
            listHeader(header, columns, () => { });
            header.hidden = !!query && !groups.size;
            host.replaceChildren(result);
            scroller.scrollTop = top;
            this.width(listMinimumWidth(header, content));
        }
        for (const [symbol, row] of this.rows)
            selectSymbolRow(row, symbol === this.selected);
    }
    appendItem(section, item) {
        const ticker = item.symbol.replace(/\.US$/, '');
        const { row, cells } = symbolRow(ticker, columns, 'date');
        const toggle = document.createElement('button');
        const expanded = this.tabs[this.tab].expanded.has(item.symbol);
        detailToggle(toggle, ticker, expanded, !!item.events.length);
        cells.symbol.prepend(toggle);
        cells.date.textContent = item.events[0]?.day ?? '';
        row.dataset.symbol = item.symbol;
        section.append(row);
        this.rows.set(item.symbol, row);
        if (!expanded)
            return;
        item.events.forEach((event, index) => {
            const detail = document.createElement('div');
            detail.className = 'list-grid-row holding-trade holding-history';
            detail.dataset.detailKind = event.kind;
            const cells = listCells(detail, columns);
            detailLabel(cells.symbol, event.kind === 'Focus' ? '' : event.kind);
            const date = document.createElement('button');
            date.type = 'button';
            date.dataset.part = 'date';
            date.dataset.symbol = item.symbol;
            date.dataset.reviewEvent = String(index);
            date.textContent = event.time == null ? event.day : event.day + ' ' + nyTime.format(new Date(event.time * 1000));
            date.setAttribute('aria-label', `Show ${ticker} ${event.kind} · ${date.textContent} ET`);
            cells.date.append(date);
            section.append(detail);
        });
    }
}
export function reviewProgress(data) {
    const sync = data.trade_sync ? 'Trades synced ' + dayKey(Date.parse(data.trade_sync) / 1000) : 'Trades waiting for Schwab history';
    return { text: data.job ? 'Downloading ' + data.job.replace(/\.US$/, '') : sync, running: !!data.job,
        warning: data.error ?? data.trade_error ?? data.focus_error ?? (Object.keys(data.errors).length ? 'Some Review history is unavailable' : '') };
}
