import { attentionState } from './attention.js';
import { installPalette } from './palette.js';
import { $, money, mdvText, nyTime, scanProgress, selectionRequest } from './types.js';
import { Panel, linkTradingDay } from './chart.js';
import { ChartHistory } from './chart-history.js';
import { Watchlist } from './list.js';
import { initLayout } from './layout.js';
import { ScanControls } from './scan.js';
import { post } from './api.js';
import { TradeController } from './trade.js';
import { SchwabHoldings } from './schwab-holdings.js';
import { AlertController } from './alerts.js';
import { AdditionalInfoDisplay, acceptsAdditional } from './additional-info.js';
import { setWarning, warningButton, warningCapsule } from './warnings.js';
import { ReviewList, reviewProgress } from './review.js';
import { ReviewCharts } from './review-charts.js';
installPalette();
const layout = initLayout();
const daily = new Panel('daily', true), intraday = new Panel('intraday', false);
const history = new ChartHistory();
const dayLink = linkTradingDay(daily, intraday, () => { if (appMode === 'review')
    review.clearEvent(); });
const additional = new AdditionalInfoDisplay();
const dailyWarning = warningButton($('daily-warning'), 'Daily data warning');
const intradayWarning = warningButton($('intraday-warning'), 'Intraday data warning');
const earningsWarning = warningButton($('earnings-filter-warning'), 'Earnings coverage warning');
let symbol = '', epoch = 0;
const intradayTimeframes = new Map();
let socket = null;
let appDisconnected = false, quoteHealth = null;
let reconnectTimer, lastMessage = 0, reconnectDelay = 1000, currentView = null;
let readyKey = '', readySince = 0, lastStage = '';
let selectionSource = 'watchlist', holdingKey = '';
const watchlist = new Watchlist(next => select(next, 'watchlist', ''), applyList, toggleAutoPause, layout.setWatchlistWidth);
let appMode = 'monitor', scanDate = '', modePending = false;
const review = new ReviewList((next, position) => select(next, 'review', '', position), () => ({
    daily: daily.position(), intraday: intraday.position(),
}), () => watchlist.render(), applyList, layout.setWatchlistWidth);
const reviewCharts = new ReviewCharts(daily, intraday, dayLink, review);
const trade = new TradeController([daily, intraday], () => appMode);
const schwab = new SchwabHoldings((next, key) => select(next, 'holdings', key), () => appMode === 'monitor' && selectionSource === 'holdings', id => void trade.cancel(id), width => { if (appMode === 'monitor')
    layout.setHoldingsWidth(width); }, toggleAutoPause);
const scan = new ScanControls(applyList, () => { watchlist.render(); const rows = scan.visible(watchlist.tickers); if (selectionSource === 'watchlist' && !rows.some(row => row.symbol === symbol))
    select(rows[0]?.symbol ?? ''); });
watchlist.scan = scan;
const alerts = new AlertController([daily, intraday], () => symbol, () => appMode, async (selected) => {
    if (appMode === 'scan' && scan.activeList !== 'focus')
        await scan.showList();
    applyList(await (await fetch('/v1/scan')).json());
    if (selected)
        select(selected);
}, value => {
    watchlist.attention = schwab.attention = attentionState(value);
    watchlist.render();
    schwab.render();
});
function toggleAutoPause(next) { void alerts.toggleAutoPause(next); }
function showConnection() {
    warningCapsule($('connection-warning'), appDisconnected ? 'App disconnected' :
        quoteHealth === 'DISCONNECTED' ? 'Longbridge disconnected' : '');
}
function applyList(data) {
    const nextMode = data.app_mode ?? 'monitor';
    const reviewState = nextMode === 'review' ? data.review : undefined;
    const modeChanged = nextMode !== appMode;
    const changed = modeChanged || (nextMode === 'scan' && data.date !== scanDate) ||
        (!!reviewState && reviewState.session !== review.data?.session);
    if (appMode === 'review' && nextMode !== 'review')
        review.remember();
    if (changed || data.run_id)
        history.use(data.run_id ?? reviewState?.session);
    appMode = nextMode;
    scanDate = data.date ?? '';
    quoteHealth = data.quote_health ?? null;
    showConnection();
    if (changed)
        intraday.showPriceDayMarkers(false);
    $('intraday-panel').hidden = $('chart-gap').hidden = appMode === 'scan';
    $('daily-state').hidden = $('intraday-state').hidden = appMode !== 'monitor';
    layout.setMode(appMode);
    if (modeChanged)
        daily.resetLatest();
    document.querySelectorAll('[data-app-mode]').forEach(button => {
        button.classList.toggle('active', button.dataset.appMode === appMode);
        const reviewError = button.dataset.appMode === 'review' ? data.review_error : undefined;
        button.hidden = (button.dataset.appMode === 'monitor' && data.mock === true) ||
            (button.dataset.appMode === 'review' && !data.review_available && !reviewError);
        button.disabled = modePending || data.mode === 'simulation' || !!reviewError;
        if (button.dataset.appMode === 'review')
            button.title = reviewError ?? '';
    });
    $('mock-data').hidden = !data.mock;
    $('symbol-count').hidden = appMode !== 'scan';
    const progress = $('scan-progress');
    const status = reviewState ? reviewProgress(reviewState) : appMode === 'scan' && data.massive ? scanProgress(data.massive) : null;
    progress.hidden = !status?.text;
    if (progress.textContent !== (status?.text ?? ''))
        progress.textContent = status?.text ?? '';
    warningCapsule($('scan-warning'), status?.warning ?? '');
    setWarning(earningsWarning, appMode === 'scan' && data.earnings_warning ? 'Earnings data may be stale' : '');
    $('scan-divider').dataset.running = String(!!status?.running);
    scan.update(data);
    watchlist.useReview(reviewState ? review : undefined);
    if (changed) {
        symbol = '';
        watchlist.selected = '';
        selectionSource = 'watchlist';
        holdingKey = '';
        schwab.selected = '';
        ++epoch;
    }
    trade.update(data.schwab ?? null);
    watchlist.quoteWarnings = schwab.quoteWarnings = appDisconnected ? {} : data.quote_warnings ?? {};
    schwab.update(data.schwab ?? null, data.current_regular_session === true, data.intraday);
    if (reviewState) {
        $('workspace-error').textContent = '';
        $('simulation').hidden = true;
        review.update(reviewState);
        if (changed)
            review.restore();
        else if (review.selected !== symbol)
            select(review.selected, 'review');
        else {
            watchlist.render();
            drawReview(activeTimeframe());
        }
        preloadNearby();
        return;
    }
    watchlist.update(data, selectionSource === 'watchlist');
    if (selectionSource === 'holdings' && !schwab.has(holdingKey)) {
        const first = schwab.first();
        if (first)
            select(first.symbol, 'holdings', first.key);
        else
            select(scan.visible(data.board)[0]?.symbol ?? '', 'watchlist');
    }
    else if (!symbol && schwab.first()) {
        const first = schwab.first();
        select(first.symbol, 'holdings', first.key);
    }
    if (changed && !symbol)
        select('');
    preloadNearby();
}
function state(text, kind = '') {
    if (appMode !== 'monitor')
        return;
    for (const id of ['daily', 'intraday']) {
        const node = $(id + '-state');
        node.textContent = text;
        node.className = 'state ' + kind;
    }
}
function showState(view) {
    const warnings = appDisconnected ? undefined : view.status.warnings;
    setWarning(dailyWarning, warnings?.['1d']);
    const timeframe = view.timeframe === '1h' ? '30m' : view.timeframe;
    setWarning(intradayWarning, warnings?.[timeframe]);
    if (appMode !== 'monitor')
        return;
    const key = view.run_id + '/' + symbol;
    if (key !== readyKey || lastStage !== view.status.stage) {
        readyKey = key;
        lastStage = view.status.stage;
        readySince = Date.now();
    }
    if (appDisconnected || quoteHealth === 'DISCONNECTED')
        state('');
    else if (view.quote.connection_health === 'CONNECTING')
        state('Loading');
    else if (view.status.refreshing)
        state('Refreshing');
    else if (view.status.stage === 'loading')
        state('Loading');
    else if (view.status.stage === 'basic')
        state('Ready', 'basic');
    else
        state(Date.now() - readySince < 3000 ? 'Ready' : '', 'full');
}
function showDailyMdv(value) {
    const formatted = mdvText(value);
    const unit = formatted.match(/[KMBT]$/)?.[0] ?? '';
    $('daily-mdv-value').textContent = unit ? formatted.slice(0, -1) : formatted;
    $('daily-mdv-unit').textContent = unit;
}
function activeTimeframe() {
    return intradayTimeframes.get(timeframeKey()) ?? '1h';
}
function timeframeKey() {
    return appMode === 'review' ? review.tab + '/' + symbol : symbol;
}
function showClock(time) {
    document.querySelectorAll('.clock').forEach(node => node.textContent = nyTime.format(new Date(time * 1000)) + ' ET');
}
function showSummary(summary) {
    document.querySelectorAll('.adr').forEach(node => node.textContent = summary?.adr20 == null ? '—' : summary.adr20.toFixed(2) + '%');
    showDailyMdv(summary?.mdv20);
}
function drawReview(timeframe) {
    if (!symbol)
        return;
    const snapshot = history.get(symbol);
    if (snapshot)
        reviewCharts.draw(symbol, timeframe, snapshot);
    if (snapshot?.summary)
        showSummary(snapshot.summary);
    $('intraday-panel').querySelector('.last-price').textContent = money(intraday.rows.at(-1)?.close);
    const dailyError = snapshot?.warnings['1d'] ?? review.data?.daily_error ?? undefined;
    const intradayError = snapshot?.warnings[timeframe] ?? review.data?.errors[symbol];
    setWarning(dailyWarning, dailyError);
    setWarning(intradayWarning, intradayError);
    $('daily-empty').textContent = dailyError ? 'History unavailable' : snapshot?.charts['1d'] ? 'No Daily history' : 'Waiting for Daily data';
    $('intraday-empty').textContent = intradayError ? 'History unavailable' : 'Waiting for intraday history';
}
function preloadNearby() {
    if (!symbol || document.hidden || appDisconnected || socket?.readyState !== WebSocket.OPEN || !history.get(symbol)?.charts['1d'])
        return;
    history.preloadDaily(appMode, selectionSource === 'holdings' ? schwab.nearbySymbols() : watchlist.nearbySymbols());
}
function apply(view) {
    const timeframe = activeTimeframe();
    if (view.symbol !== symbol || view.timeframe !== timeframe || (view.app_mode && view.app_mode !== appMode))
        return;
    if (appMode === 'review' && view.run_id !== review.data?.session)
        return;
    history.use(view.run_id);
    history.receive(view);
    if (view.charts['1d']?.bars !== undefined)
        preloadNearby();
    if (appMode === 'review') {
        showClock(view.server_time);
        drawReview(timeframe);
        return;
    }
    currentView = view;
    daily.render(view.charts['1d']);
    daily.setQuotePrice(view.quote, appMode !== 'scan');
    if (appMode !== 'scan') {
        intraday.render(view.charts[timeframe]);
        intraday.setQuotePrice(view.quote, true);
        dayLink.restore();
    }
    const quote = appMode === 'scan' ? null : view.quote.latest;
    document.querySelectorAll('.last-price').forEach(node => node.textContent = money(quote?.last_price));
    showClock(view.server_time);
    const bid = quote?.bid_price, ask = quote?.ask_price;
    document.querySelectorAll('.spread').forEach(node => { node.hidden = !bid && !ask; const sell = node.querySelector('.bid'), buy = node.querySelector('.ask'); sell.hidden = !bid; buy.hidden = !ask; sell.textContent = `Sell ${money(bid)}`; buy.textContent = `Buy ${money(ask)}`; });
    showSummary(view.summary);
    $('simulation').hidden = view.mode !== 'simulation';
    showState(view);
    trade.view(view);
    alerts.redraw();
    void alerts.read(view.symbol);
}
function select(next, source = selectionSource, key = holdingKey, position) {
    if (appMode !== 'review')
        void alerts.read(next);
    const previous = symbol;
    if (next !== symbol || source !== selectionSource || position)
        dayLink.clear();
    symbol = next;
    trade.setSymbol(next);
    alerts.changeSymbol();
    selectionSource = source;
    holdingKey = source === 'holdings' ? key : '';
    const timeframe = activeTimeframe();
    ++epoch;
    currentView = null;
    history.retainIntraday(source === 'review' ? review.selectedSymbols : [symbol, previous]);
    const cached = history.get(symbol);
    if (!cached?.charts['1d'])
        history.stopPreload();
    sendSelection();
    const context = appMode + '/' + (appMode === 'review' ? review.data?.session ?? '' : scanDate) + '/' + symbol + '/';
    daily.reset(context + '1d', cached?.charts['1d']);
    intraday.reset(context + timeframe, cached?.charts[timeframe]);
    document.querySelectorAll('.symbol').forEach(node => node.textContent = symbol.replace('.US', '') || '—');
    additional.update(null);
    document.querySelectorAll('.last-price,.adr').forEach(node => node.textContent = '—');
    showSummary(cached?.summary);
    document.querySelectorAll('.spread').forEach(node => node.hidden = true);
    setWarning(dailyWarning);
    setWarning(intradayWarning);
    document.querySelectorAll('[data-tf]').forEach(button => { button.classList.toggle('active', button.dataset.tf === timeframe); button.setAttribute('aria-pressed', String(button.dataset.tf === timeframe)); });
    watchlist.selected = source === 'watchlist' ? symbol : '';
    watchlist.keyboardEnabled = source !== 'holdings';
    schwab.selected = source === 'holdings' ? holdingKey : '';
    schwab.render();
    watchlist.render();
    for (const id of ['daily', 'intraday'])
        $(id + '-empty').textContent = symbol ? 'Loading' : 'No symbol selected';
    state(symbol ? 'Loading' : '');
    if (source === 'review') {
        reviewCharts.select(position);
        drawReview(timeframe);
    }
    preloadNearby();
}
function sendSelection() {
    if (symbol && socket?.readyState === WebSocket.OPEN) {
        const timeframe = activeTimeframe();
        socket.send(JSON.stringify(selectionRequest(symbol, timeframe, epoch, appMode, selectionSource, history.known(symbol, timeframe))));
    }
}
function connect() {
    clearTimeout(reconnectTimer);
    const current = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/v1/stream`);
    socket = current;
    current.onopen = () => { if (socket !== current)
        return; lastMessage = Date.now(); reconnectDelay = 1000; sendSelection(); };
    current.onmessage = event => {
        if (socket !== current)
            return;
        lastMessage = Date.now();
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'list') {
                appDisconnected = false;
                applyList(data);
                return;
            }
            if (data.type === 'schwab_quote') {
                if (appMode === 'monitor' && data.mode === appMode && data.symbol === symbol && data.request_id === epoch && data.source === selectionSource)
                    trade.updateQuote(data.quote);
                return;
            }
            if (data.type === 'additional_info') {
                const info = data;
                if (acceptsAdditional(info, { symbol, request_id: epoch, mode: appMode, source: selectionSource }))
                    additional.update(info);
                return;
            }
            if (data.type === 'alerts') {
                if (appMode !== 'review')
                    alerts.update(data);
                return;
            }
            const view = data;
            if (view.type === 'view' && view.request_id === epoch)
                apply(view);
        }
        catch {
            current.close();
        }
    };
    current.onclose = () => {
        if (socket !== current)
            return;
        history.use(undefined);
        if (!appDisconnected) {
            appDisconnected = true;
            showConnection();
            watchlist.quoteWarnings = schwab.quoteWarnings = {};
            watchlist.render();
            schwab.render();
        }
        if (currentView)
            showState(currentView);
        else if (appMode !== 'review')
            state('Loading');
        reconnectTimer = window.setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 10000);
    };
    current.onerror = () => current.close();
}
document.querySelectorAll('[data-tf]').forEach(button => button.addEventListener('click', () => {
    const timeframe = button.dataset.tf;
    if (!symbol || timeframe === activeTimeframe())
        return;
    intradayTimeframes.set(timeframeKey(), timeframe);
    select(symbol);
}));
const workspace = $('workspace');
let mousePosition;
function restoreRowHover(event) {
    if (event.pointerType !== 'mouse')
        return;
    const moved = event.clientX !== mousePosition?.[0] || event.clientY !== mousePosition?.[1];
    mousePosition = [event.clientX, event.clientY];
    if (moved || event.type === 'pointerdown')
        workspace.classList.remove('keyboard-row-nav');
}
document.addEventListener('pointermove', restoreRowHover, { passive: true });
document.addEventListener('pointerdown', restoreRowHover, { capture: true, passive: true });
document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.shiftKey || event.isComposing ||
        event.target.closest('input,textarea,select,[contenteditable]'))
        return;
    if (!event.metaKey && event.code === 'KeyD' && appMode === 'monitor') {
        event.preventDefault();
        if (!event.repeat)
            intraday.showPriceDayMarkers(true);
        return;
    }
    if (!event.metaKey && event.code === 'KeyM' &&
        (selectionSource === 'holdings' ? schwab.canPause(symbol) : watchlist.canPause(symbol))) {
        event.preventDefault();
        if (!event.repeat)
            toggleAutoPause(symbol);
        return;
    }
    if (!event.metaKey && event.code === 'KeyR') {
        event.preventDefault();
        if (!event.repeat) {
            daily.resetLatest();
            if (appMode !== 'scan')
                intraday.resetLatest();
        }
        return;
    }
    if (appMode === 'review')
        return;
    const key = event.metaKey ? event.key.toLowerCase()
        : event.key === 'Home' ? 'u' : event.key === 'End' ? 'g' : '';
    if (!event.metaKey && key)
        event.preventDefault();
    if (key === 'g') {
        event.preventDefault();
        void watchlist.jumpUnread();
    }
    if (key === 'u' && appMode !== 'scan') {
        event.preventDefault();
        schwab.jumpUnread();
    }
});
document.addEventListener('keyup', event => {
    if (event.code === 'KeyD')
        intraday.showPriceDayMarkers(false);
});
window.addEventListener('blur', () => intraday.showPriceDayMarkers(false));
document.querySelectorAll('[data-app-mode]').forEach(button => button.addEventListener('click', async () => {
    if (button.dataset.appMode === appMode || modePending)
        return;
    modePending = true;
    document.querySelectorAll('[data-app-mode]').forEach(node => { node.disabled = true; });
    try {
        applyList(await post('mode', { mode: button.dataset.appMode }));
    }
    catch (error) {
        $('list-notice').textContent = error.message;
    }
    finally {
        modePending = false;
        document.querySelectorAll('[data-app-mode]').forEach(node => { node.disabled = false; });
    }
}));
setInterval(() => {
    additional.tick();
    schwab.tick();
    if (appMode === 'review')
        showClock(Date.now() / 1000);
    if (socket?.readyState === WebSocket.OPEN && Date.now() - lastMessage > 15000)
        socket.close();
    if (currentView && socket?.readyState === WebSocket.OPEN)
        showState(currentView);
}, 1000);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        intraday.showPriceDayMarkers(false);
        history.stopPreload();
    }
    else if (symbol && socket?.readyState === WebSocket.OPEN) {
        sendSelection();
        preloadNearby();
    }
});
select('');
connect();
