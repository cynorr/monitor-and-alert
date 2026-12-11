import type { SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';
import type { Panel, linkTradingDay } from './chart.js';
import { palette } from './palette.js';
import type { ReviewEvent, ReviewList, ReviewPosition } from './review.js';
import type { ChartSnapshot } from './chart-history.js';

const seconds: Record<string, number> = { '5m': 300, '15m': 900, '30m': 1800, '1h': 3600 };

function eventCandle(panel: Panel, timeframe: string, event: ReviewEvent) {
    const rows = panel.days.get(event.day);
    if (panel.daily) return rows?.[0];
    const time = event.time;
    if (time === undefined) return undefined;
    return rows?.find(row => {
        const period = seconds[timeframe];
        const end = row.time + period - (timeframe === '1h' ? row.time % period : 0);
        return row.time <= time && time < end;
    });
}

function seriesMarkers(panel: Panel, timeframe: string, events: ReviewEvent[]) {
    const markers = new Map<string, SeriesMarker<Time>>();
    for (const event of events) {
        const row = eventCandle(panel, timeframe, event);
        if (!row) continue;
        const time = row.time as UTCTimestamp;
        const marker: SeriesMarker<Time> = event.kind === 'Focus'
            ? { time, position: 'belowBar', shape: 'circle', color: palette.tagNeutral }
            : event.kind === 'Buy'
                ? { time, position: 'belowBar', shape: 'arrowUp', color: palette.candleUp }
                : { time, position: 'aboveBar', shape: 'arrowDown', color: palette.candleDown };
        markers.set(`${time}/${event.kind}`, marker);
    }
    return [...markers.values()].sort((a, b) => Number(a.time) - Number(b.time));
}

export class ReviewCharts {
    private event?: ReviewEvent;
    private eventTime?: number;
    private position?: ReviewPosition;
    private markerKey = '';

    constructor(private readonly daily: Panel, private readonly intraday: Panel,
                private readonly link: ReturnType<typeof linkTradingDay>, private readonly list: ReviewList) {}

    select(position?: ReviewPosition) {
        this.event = undefined;
        this.eventTime = undefined;
        this.position = position && { ...position };
        this.markerKey = '';
    }

    draw(symbol: string, timeframe: string, snapshot: ChartSnapshot) {
        const charts = snapshot.charts;
        if (charts['1d']) this.daily.render(charts['1d'], true);
        if (charts[timeframe]) this.intraday.render(charts[timeframe], true);
        const markerKey = [this.list.data?.session, this.list.tab, symbol, timeframe, charts['1d']?.revision, charts[timeframe]?.revision,
            this.list.data?.events_revision].join('/');
        if (markerKey !== this.markerKey) {
            this.markerKey = markerKey;
            const events = this.list.events(symbol);
            this.daily.setMarkers(seriesMarkers(this.daily, '1d', events));
            this.intraday.setMarkers(seriesMarkers(this.intraday, timeframe, events));
        }
        const event = this.list.selectedEvent;
        if (event) {
            const time = eventCandle(this.intraday, timeframe, event)?.time;
            if (event !== this.event || time !== this.eventTime) {
                this.link.select(event.day, time, event.time !== undefined);
                this.event = event;
                this.eventTime = time;
            }
        }
        this.link.restore();
        if (this.position?.daily && this.daily.rows.length) {
            this.daily.restorePosition(this.position.daily);
            this.position.daily = null;
        }
        if (this.position?.intraday && this.intraday.rows.length) {
            this.intraday.restorePosition(this.position.intraday);
            this.position.intraday = null;
        }
    }
}
