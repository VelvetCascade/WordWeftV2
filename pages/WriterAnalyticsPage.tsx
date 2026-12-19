import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { useReleaseClock } from '../hooks/useReleaseClock';
import { storyReleasePresentation } from '../utils/storyReleasePresentation';
import { manuscriptPlainText } from '../utils/manuscriptText';
import React, { useEffect, useMemo, useState } from 'react';
import * as api from '../api/client';
import type { Book, WriterAnalytics, WriterStoryAnalytics } from '../types';
import { formatRate, normalizeDailyTrend } from '../utils/writerAnalytics';
import { isCurrentHistoryTraversal, navigatePath, routePath } from '../utils/navigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import '../styles/writer-experience.css';

const isAnalyticsCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const readAnalyticsNumber = (value: unknown, whole: boolean, rateMaximum = 100) => {
    const n = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    return typeof n === 'number' && Number.isFinite(n) && n >= 0 &&
        (whole ? Number.isSafeInteger(n) : n <= rateMaximum) ? n : undefined;
};
const analyticsCountLabel = (value: unknown) => isAnalyticsCount(value) ? value.toLocaleString() : 'Unavailable';
const isAnalyticsRate = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

const analyticsChapterNumber = new Intl.NumberFormat(undefined, { minimumIntegerDigits: 2, useGrouping: false });
const compactChartAxisTick = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const compactChartCount = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 0 });
const oneDecimalPercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

const displayNextChapterReach = (rate: unknown): string => {
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) return 'Unavailable';
    const edge = (value: number) => oneDecimalPercent.format(value / 100);
    if (rate > 0 && rate < 0.05) return `Less than ${edge(0.1)}`;
    if (rate < 100 && rate >= 99.95) return `More than ${edge(99.9)}`;
    if (rate > 100 && rate < 100.05) return `More than ${edge(100)}`;
    return edge(rate);
};

const displayCompletion = (rate: number, oneDecimal = false): string => {
    const step = oneDecimal ? 0.1 : 1;
    const edge = (value: number) => (oneDecimal ? oneDecimalPercent.format(value / 100) : formatRate(value));
    if (rate > 0 && rate < step / 2) return `Less than ${edge(step)}`;
    if (rate < 100 && rate >= 100 - step / 2) return `More than ${edge(100 - step)}`;
    return edge(rate);
};

const EMPTY_ANALYTICS: WriterAnalytics = {
    summary: {
        uniqueReaders: 0,
        views: 0,
        completedReaders: 0,
        completionRate: 0,
        returningReaders: 0,
        averageCompletion: 0,
        likes: 0,
        comments: 0,
    },
    stories: [],
    chapterFunnel: [],
    dailyTrend: [],
    referrers: [],
    releaseMarkers: [],
};

const analyticsReadableTitle = (value: unknown) => typeof value === 'string'
    ? (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(value) ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : value.trim())
    : '';
const storyLabelKey = (label: string | undefined) => (label || '').trim().normalize('NFC').toLocaleLowerCase();

const readStoryDirectory = (stories: unknown): { items: WriterStoryAnalytics[]; incomplete: boolean } | null => {
    if (!Array.isArray(stories)) return null;
    const readable = stories.filter(story => story && typeof story.bookId === 'string' && story.bookId.trim() !== '');
    const ids = new Set<string>();
    const items = readable.map(story => ({ ...story, bookId: story.bookId.trim(), title: typeof story.title === 'string' ? story.title.trim() : '' })).filter(story => {
        if (ids.has(story.bookId)) return false;
        ids.add(story.bookId);
        return true;
    });
    return stories.length && !items.length ? null : { items, incomplete: readable.length !== stories.length };
};

function revealAnalyticsTable(table: HTMLElement, moveFocus: boolean) {
    if (moveFocus) table.focus({ preventScroll: true });
    table.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
}

/** Keep the keyboard reader in this table when its shortcut is about to disappear. */
function keepAnalyticsTableFocus(table: HTMLDivElement, shortcut: HTMLButtonElement | null, clips: boolean) {
    if (clips || !shortcut || document.activeElement !== shortcut) return;
    table.focus({ preventScroll: true });
    requestAnimationFrame(() => {
        if (table.isConnected && document.activeElement === table) revealAnalyticsTable(table, false);
    });
}

const ChapterFunnelScroll: React.FC<React.PropsWithChildren> = ({ children }) => {
    const region = React.useRef<HTMLDivElement>(null);
    const columnShortcut = React.useRef<HTMLButtonElement>(null);
    const [hasOverflow, setHasOverflow] = useState(false);
    const [atLastColumns, setAtLastColumns] = useState(false);
    const syncScrollEnd = (element: HTMLElement) =>
        setAtLastColumns(element.scrollWidth > element.clientWidth + 1
            && element.scrollWidth - element.clientWidth - Math.abs(element.scrollLeft) < 2);
    useEffect(() => {
        const element = region.current;
        const table = element?.querySelector('table');
        if (!element || !table) return;
        const measure = () => {
            const clips = element.scrollWidth > element.clientWidth + 1;
            keepAnalyticsTableFocus(element, columnShortcut.current, clips);
            setHasOverflow(clips);
            syncScrollEnd(element);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        observer.observe(table);
        return () => observer.disconnect();
    }, []);
    return <>
        {hasOverflow && <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p id="ww-funnel-scroll-hint" className="text-xs text-text-body dark:text-dark-text-body" role="status">{atLastColumns ? "Showing the last columns. Scroll back for earlier statistics." : "Scroll sideways to see more columns."}</p>
            <button ref={columnShortcut} type="button" aria-controls="ww-funnel-scroll-region" className="min-h-11 rounded-lg border border-gray-300 px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-dark-border" onClick={event => {
                const element = region.current;
                if (!element) return;
                element.scrollTo({
                    left: atLastColumns ? 0 : element.scrollWidth * (getComputedStyle(element).direction === 'rtl' ? -1 : 1),
                    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
                });
                revealAnalyticsTable(element, event.detail === 0 && document.activeElement === event.currentTarget);
            }}>{atLastColumns ? 'Back to first columns' : 'Show last columns'}</button>
        </div>}
        <div id="ww-funnel-scroll-region" ref={region} onScroll={event => syncScrollEnd(event.currentTarget)} className="ww-funnel-table-wrap scroll-mt-[112px]" role="region" aria-label="Chapter reader statistics" aria-describedby={hasOverflow ? 'ww-funnel-scroll-hint' : undefined} tabIndex={hasOverflow ? 0 : -1}>
            {children}
        </div>
    </>;
};

const reconcileStoryDirectory = (
    previous: WriterStoryAnalytics[],
    directory: { items: WriterStoryAnalytics[]; incomplete: boolean },
) => {
    if (!directory.incomplete) return directory.items;
    // A partial reply can add or update choices, but it cannot establish a story was removed.
    const freshIds = new Set(directory.items.map(story => story.bookId));
    return [...directory.items, ...previous.filter(story => !freshIds.has(story.bookId))];
};

export const WriterAnalyticsPage: React.FC<{ ownedBooks?: Book[] }> = ({ ownedBooks: storyRecords }) => {
    const ownedBooks = useMemo(() => (storyRecords ?? []).filter(book =>
        typeof book?.id === 'string' && !!book.id.trim()), [storyRecords]);
    const scheduleNow = Date.now();
    const upcomingChapterSchedule = ownedBooks.reduce((nearest, story) => {
        if (!Array.isArray(story.chapters)) return nearest;
        return story.chapters.reduce((next, chapter) => {
            if (chapter?.status !== 'scheduled') return next;
            const { nextReleaseTime } = storyReleasePresentation(chapter.scheduledAt);
            return nextReleaseTime > scheduleNow ? Math.min(next, nextReleaseTime) : next;
        }, nearest);
    }, Infinity);
    const chapterScheduleClock = Math.max(scheduleNow, useReleaseClock(upcomingChapterSchedule));
    const [analytics, setAnalytics] = useState<WriterAnalytics>(EMPTY_ANALYTICS);
    const summary: Partial<WriterAnalytics['summary']> = useMemo(() => {
        const raw = analytics.summary;
        return {
            uniqueReaders: readAnalyticsNumber(raw?.uniqueReaders, true),
            views: readAnalyticsNumber(raw?.views, true),
            completedReaders: readAnalyticsNumber(raw?.completedReaders, true),
            returningReaders: readAnalyticsNumber(raw?.returningReaders, true),
            likes: readAnalyticsNumber(raw?.likes, true),
            comments: readAnalyticsNumber(raw?.comments, true),
            completionRate: readAnalyticsNumber(raw?.completionRate, false),
            averageCompletion: readAnalyticsNumber(raw?.averageCompletion, false),
        };
    }, [analytics.summary]);
    const readerCount = isAnalyticsCount(summary.uniqueReaders) ? summary.uniqueReaders : null;
    const averageCompletion = readerCount !== null && readerCount > 0 && isAnalyticsRate(summary.averageCompletion)
        ? summary.averageCompletion : null;
    const completedCountDisagrees = readerCount !== null && isAnalyticsCount(summary.completedReaders) && summary.completedReaders > readerCount;
    const completionRateDisagrees = readerCount !== null && readerCount > 0
        && isAnalyticsCount(summary.completedReaders) && isAnalyticsRate(summary.completionRate)
        && ((summary.completedReaders === 0 && summary.completionRate > 0)
            || (summary.completedReaders === readerCount && summary.completionRate < 100));
    const returningCountDisagrees = readerCount !== null && isAnalyticsCount(summary.returningReaders) && summary.returningReaders > readerCount;
    const completionNote = completedCountDisagrees ? 'Completed-reader count exceeds the reader total.' : completionRateDisagrees ? 'Reported rate doesn’t match the completed-reader count.' : readerCount === null ? 'Reader count unavailable.'
        : readerCount === 0 ? 'No recorded readers to calculate a completion rate.'
        : isAnalyticsCount(summary.completedReaders)
            ? `${formatCountLabel(summary.completedReaders, 'distinct reader')} reached 90% of a story`
            : 'Completed-reader count unavailable.';
    const [loadedBookId, setLoadedBookId] = useState<string | null>(null);
    const [lastLoadedAt, setLastLoadedAt] = useState<string | null>(null);
    const [storyOptions, setStoryOptions] = useState<WriterStoryAnalytics[]>([]);
    const [storyListState, setStoryListState] = useState<'idle' | 'loading' | 'failed' | 'partial' | 'ready'>('idle');
    const [storyListAttempt, setStoryListAttempt] = useState(0);
    const storyListReady = storyListState === 'ready';
    const [selectedBookId, setSelectedBookId] = useState(() => new URLSearchParams(window.location.search).get('book') || '');
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');
    const [unavailableStoryId, setUnavailableStoryId] = useState('');
    const [refreshKey, setRefreshKey] = useState(0);
    const [showDailyData, setShowDailyData] = useState(() => {
        const saved = readHistoryState().wordWeftAnalyticsDailyData;
        return saved?.path === routePath() && saved.open === true;
    });
    const [newestDailyFirst, setNewestDailyFirst] = useState(() => {
        const saved = readHistoryState().wordWeftAnalyticsDailySort;
        return saved?.path === routePath() && saved.newestFirst === true;
    });
    const dailyTable = React.useRef<HTMLDivElement>(null);
    const resetDailyRowScroll = React.useRef(false);
    React.useLayoutEffect(() => {
        if (!resetDailyRowScroll.current) return;
        resetDailyRowScroll.current = false;
        if (dailyTable.current) dailyTable.current.scrollTop = 0;
    }, [newestDailyFirst]);
    const dailyColumnShortcut = React.useRef<HTMLButtonElement>(null);
    const [dailyTableClips, setDailyTableClips] = useState(false);
    const [dailyRowsClip, setDailyRowsClip] = useState(false);
    const [dailyTableEnd, setDailyTableEnd] = useState(false);
    useEffect(() => {
        const table = dailyTable.current;
        if (!showDailyData || !table) { setDailyTableClips(false); setDailyRowsClip(false); return; }
        const measure = () => {
            const clips = table.scrollWidth > table.clientWidth + 1;
            keepAnalyticsTableFocus(table, dailyColumnShortcut.current, clips);
            setDailyTableClips(clips);
            setDailyRowsClip(table.scrollHeight > table.clientHeight + 1);
        };
        measure();
        const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        watcher?.observe(table);
        const content = table.querySelector('table');
        if (content) watcher?.observe(content);
        window.addEventListener('resize', measure);
        return () => { watcher?.disconnect(); window.removeEventListener('resize', measure); };
    }, [showDailyData, analytics]);
    const storyPicker = React.useRef<HTMLSelectElement>(null);
    useEffect(() => {
        const state = readHistoryState();
        const backToPicker = isCurrentHistoryTraversal() && Boolean(state.wordWeftEntryId)
            && state.wordWeftAnalyticsPickerReturn === state.wordWeftEntryId;
        if (isLoading || (!backToPicker && state.wordWeftAnalyticsFocusPicker !== true)) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftAnalyticsFocusPicker: undefined, wordWeftAnalyticsPickerReturn: undefined });
            const active = document.activeElement;
            const picker = storyPicker.current;
            if (!picker || (active !== document.body && active?.id !== 'ww-story-statistics-heading')) return;
            picker.focus({ preventScroll: true });
            const bounds = picker.getBoundingClientRect();
            if (bounds.top < 90 || bounds.bottom > window.innerHeight - 68) {
                picker.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [isLoading, selectedBookId]);
    const refreshButton = React.useRef<HTMLButtonElement>(null);
    const statsRetryButton = React.useRef<HTMLButtonElement>(null);
    const statsRefreshFocus = React.useRef<string | null>(null);
    React.useLayoutEffect(() => {
        if (statsRefreshFocus.current === null) return;
        if (isLoading) {
            const button = refreshButton.current;
            if (statsRefreshFocus.current === selectedBookId && button) {
                revealPlanningFieldFeedback(button, 'ww-statistics-refresh-status');
            }
            return;
        }
        const requestedBook = statsRefreshFocus.current;
        statsRefreshFocus.current = null;
        if (requestedBook !== selectedBookId || document.activeElement !== refreshButton.current) return;
        if (selectedBookId && unavailableStoryId === selectedBookId) {
            const recovery = document.getElementById('ww-analytics-recovery-link');
            recovery?.focus({ preventScroll: true });
            recovery?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        if (!error) return;
        const retry = statsRetryButton.current;
        retry?.focus({ preventScroll: true });
        if (retry) revealPlanningFieldFeedback(retry, 'writer-statistics-error');
    }, [error, isLoading, selectedBookId, unavailableStoryId]);
    const storyListRetryButton = React.useRef<HTMLButtonElement>(null);
    const storyListFocusRecovery = React.useRef<string | null>(null);
    React.useLayoutEffect(() => {
        const requestedBook = storyListFocusRecovery.current;
        if (requestedBook === null) return;
        if (requestedBook !== selectedBookId) { storyListFocusRecovery.current = null; return; }
        if (storyListState === 'loading') return;
        storyListFocusRecovery.current = null;
        if (document.activeElement !== storyPicker.current) return;
        if (storyListState === 'failed' || storyListState === 'partial') {
            const retry = storyListRetryButton.current;
            retry?.focus({ preventScroll: true });
            if (!retry) return;
            requestAnimationFrame(() => {
                if (!retry.isConnected || document.activeElement !== retry) return;
                const rect = retry.getBoundingClientRect();
                const viewport = window.visualViewport;
                const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 4;
                const visibleBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
                const dock = document.querySelector('.v2-bottom-nav');
                const bottom = (dock?.getClientRects().length ? Math.min(visibleBottom, dock.getBoundingClientRect().top) : visibleBottom) - 4;
                const shift = rect.top < top ? rect.top - top : Math.max(0, rect.bottom - bottom);
                if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
            });
        }
    }, [selectedBookId, storyListState]);

    useEffect(() => {
        const sync = () => setSelectedBookId(new URLSearchParams(window.location.search).get('book') || '');
        window.addEventListener('wordweft:navigate', sync);
        window.addEventListener('popstate', sync);
        return () => { window.removeEventListener('wordweft:navigate', sync); window.removeEventListener('popstate', sync); };
    }, []);

    useEffect(() => {
        if ((!selectedBookId && storyListAttempt === 0) || storyListReady) return;
        let active = true;
        setStoryListState('loading');
        api.getWriterAnalytics().then(result => {
            if (!active) return;
            const directory = readStoryDirectory(result.stories);
            if (!directory) {
                setStoryListState('failed');
                return;
            }
            setStoryOptions(previous => reconcileStoryDirectory(previous, directory));
            setStoryListState(directory.incomplete ? 'partial' : 'ready');
        }).catch(() => { if (active) setStoryListState('failed'); });
        return () => { active = false; };
    }, [selectedBookId, refreshKey, storyListAttempt, storyListReady]);

    useEffect(() => {
        let active = true;
        setIsLoading(true);
        setError('');
        setUnavailableStoryId('');
        api.getWriterAnalytics(selectedBookId || undefined)
            .then(result => {
                if (!active) return;
                const hasSummary = result?.summary && typeof result.summary === 'object'
                    && !Array.isArray(result.summary) && Object.keys(result.summary).length > 0;
                const hasSection = result && [result.stories, result.dailyTrend, result.chapterFunnel, result.referrers, result.releaseMarkers]
                    .some(Array.isArray);
                if (!hasSummary && !hasSection) {
                    throw new Error('WordWeft didn’t return statistics. Try refreshing again.');
                }
                setAnalytics(result);
                setLoadedBookId(selectedBookId);
                setLastLoadedAt(new Date().toISOString());
                const directory = readStoryDirectory(result.stories);
                if (!selectedBookId) {
                    if (directory) {
                        setStoryOptions(previous => reconcileStoryDirectory(previous, directory));
                        setStoryListState(directory.incomplete ? 'partial' : 'ready');
                    } else {
                        setStoryListState('failed');
                    }
                } else if (directory) {
                    setStoryOptions(previous => previous.length ? previous : directory.items);
                }
            })
            .catch(failure => {
                if (!active) return;
                if (selectedBookId && failure instanceof api.ApiError && (failure.status === 403 || failure.status === 404)) {
                    setUnavailableStoryId(selectedBookId);
                    return;
                }
                setError(failure instanceof Error ? failure.message : 'Could not load analytics.');
            })
            .finally(() => active && setIsLoading(false));
        return () => { active = false; };
    }, [selectedBookId, refreshKey]);

    const trendRecords = Array.isArray(analytics.dailyTrend) ? analytics.dailyTrend : null;
    const trendNow = new Date();
    const trendDates = new Set(normalizeDailyTrend([], 14, trendNow).map(point => point.date));
    const sensibleDate = (value: unknown): value is string => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const date = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    const inScope = trendRecords?.filter(point => !sensibleDate(point?.date) || trendDates.has(point.date)) ?? [];
    const readableDays = inScope.flatMap(point => {
        const readers = readAnalyticsNumber(point?.readers, true);
        const views = readAnalyticsNumber(point?.views, true);
        return point && sensibleDate(point.date) && readers !== undefined && views !== undefined
            ? [{ ...point, readers, views }] : [];
    });
    const confirmedByDate = new Map<string, (typeof readableDays)[number] | null>();
    for (const point of readableDays) {
        const earlier = confirmedByDate.get(point.date);
        if (earlier === undefined) confirmedByDate.set(point.date, point);
        else if (earlier && (earlier.readers !== point.readers || earlier.views !== point.views)) confirmedByDate.set(point.date, null);
    }
    const confirmedDays = [...confirmedByDate.values()].flatMap(day => day ? [day] : []);
    // The daily endpoint includes an explicit zero for quiet days. An absent
    // date in a partial response is not evidence that nobody read that day.
    const trendPartial = confirmedDays.length > 0
        && (confirmedDays.length < trendDates.size || readableDays.length < inScope.length || confirmedDays.length < confirmedByDate.size);
    const allTrendRowsOutsidePeriod = !!trendRecords?.length && inScope.length === 0;
    // An empty response provides no dated counts, including no confirmed zero.
    const trendAvailable = confirmedDays.length > 0;
    const trend = trendPartial
        ? [...new Map(confirmedDays.map(day => [day.date, day])).values()].sort((a, b) => a.date.localeCompare(b.date))
        : trendAvailable ? normalizeDailyTrend(confirmedDays, 14, trendNow) : [];
    const trendSpansYears = trend[0]?.date.slice(0, 4) !== trend[trend.length - 1]?.date.slice(0, 4);
    const trendYearRange = trendSpansYears && trend.length > 0
        ? [trend[0].date, trend[trend.length - 1].date]
            .map(date => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }))
            .join(' to ')
        : '';
    const funnelRecords = Array.isArray(analytics.chapterFunnel) ? analytics.chapterFunnel : null;
    const scopedFunnel = funnelRecords?.filter(row => !selectedBookId || !row || typeof row.bookId !== 'string'
        || !row.bookId.trim() || row.bookId.trim() === selectedBookId) ?? [];
    const readableFunnel = scopedFunnel.filter(row => row
        && typeof row.bookId === 'string' && row.bookId.trim()
        && typeof row.chapterId === 'string' && row.chapterId.trim()).map(row => ({
            ...row,
            bookId: row.bookId.trim(),
            chapterId: row.chapterId.trim(),
            chapterNumber: readAnalyticsNumber(row.chapterNumber, true) ?? row.chapterNumber,
            reachedReaders: readAnalyticsNumber(row.reachedReaders, true) ?? row.reachedReaders,
            views: readAnalyticsNumber(row.views, true) ?? row.views,
            likes: readAnalyticsNumber(row.likes, true) ?? row.likes,
            comments: readAnalyticsNumber(row.comments, true) ?? row.comments,
            completionRate: readAnalyticsNumber(row.completionRate, false) ?? row.completionRate,
            continuationRate: readAnalyticsNumber(row.continuationRate, false, Infinity) ?? row.continuationRate,
        }));
    const funnelByKey = new Map<string, (typeof readableFunnel)[number]>();
    const conflictingFunnelKeys = new Set<string>();
    for (const row of readableFunnel) {
        const key = JSON.stringify([row.bookId, row.chapterId]);
        const earlier = funnelByKey.get(key);
        if (!earlier) funnelByKey.set(key, row);
        else if (earlier.reachedReaders !== row.reachedReaders || earlier.views !== row.views || earlier.completionRate !== row.completionRate
            || earlier.continuationRate !== row.continuationRate || earlier.likes !== row.likes || earlier.comments !== row.comments) conflictingFunnelKeys.add(key);
    }
    const chapterFunnel = [...funnelByKey].flatMap(([key, row]) => conflictingFunnelKeys.has(key) ? [] : [row]);
    const storyOrder = new Map<string, number>();
    for (const row of chapterFunnel) if (!storyOrder.has(row.bookId)) storyOrder.set(row.bookId, storyOrder.size);
    const chapterOrder = (number: unknown) => isAnalyticsCount(number) && number > 0 ? number : Number.MAX_SAFE_INTEGER;
    chapterFunnel.sort((left, right) => (storyOrder.get(left.bookId)! - storyOrder.get(right.bookId)!)
        || (chapterOrder(left.chapterNumber) - chapterOrder(right.chapterNumber)));
    const chapterJourney = React.useRef<HTMLElement>(null);
    React.useLayoutEffect(() => {
        if (isLoading || loadedBookId !== selectedBookId || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftAnalyticsChapterReturn;
        if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.path !== routePath() || typeof saved.href !== 'string') return;
        const link = Array.from(chapterJourney.current?.querySelectorAll<HTMLAnchorElement>('a[data-analytics-chapter-link]') ?? [])
            .find(item => item.getAttribute('href') === saved.href);
        if (!link) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftAnalyticsChapterReturn: undefined });
            const active = document.activeElement;
            if (!link.isConnected || (active !== document.body && active !== link && active?.id !== 'main-content')) return;
            link.focus({ preventScroll: true });
            link.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [chapterFunnel.length, isLoading, loadedBookId, selectedBookId]);
    const rememberAnalyticsChapter = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (event.defaultPrevented || event.detail !== 0 || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
            event.currentTarget !== document.activeElement) return;
        const entryId = readHistoryState().wordWeftEntryId;
        const href = event.currentTarget.getAttribute('href');
        if (!entryId || !href) return;
        updateHistoryState({ wordWeftAnalyticsChapterReturn: { entryId, path: routePath(), href } });
        flushHistoryState();
    };
    const funnelAvailable = funnelRecords !== null && (funnelRecords.length === 0 || chapterFunnel.length > 0);
    const funnelIncomplete = funnelAvailable && (scopedFunnel.length > readableFunnel.length || conflictingFunnelKeys.size > 0);
    const incompleteFunnelStories = new Set<string>();
    let funnelScopeUnknown = false;
    for (const row of scopedFunnel) {
        if (typeof row?.bookId !== 'string' || !row.bookId.trim()) funnelScopeUnknown = true;
        else if (typeof row.chapterId !== 'string' || !row.chapterId.trim()) incompleteFunnelStories.add(row.bookId.trim());
    }
    for (const key of conflictingFunnelKeys) {
        const row = funnelByKey.get(key);
        if (row) incompleteFunnelStories.add(row.bookId);
    }

    const referrerRecords = Array.isArray(analytics.referrers) ? analytics.referrers : null;
    const readableReferrers = referrerRecords?.filter(row => row && typeof row.source === 'string' && row.source.trim()) ?? [];
    const sourcesByKey = new Map<string, { source: string; readers: unknown; views: unknown }>();
    for (const row of readableReferrers) {
        const key = row.source.trim().normalize('NFC').toLowerCase();
        const readers = readAnalyticsNumber(row.readers, true);
        const views = readAnalyticsNumber(row.views, true);
        const previous = sourcesByKey.get(key);
        sourcesByKey.set(key, previous ? {
            source: previous.source,
            readers: previous.readers === readers ? readers : null,
            views: previous.views === views ? views : null,
        } : { source: row.source, readers, views });
    }
    const referrers = [...sourcesByKey.values()];
    const referrersAvailable = referrerRecords !== null && (referrerRecords.length === 0 || referrers.length > 0);
    const referrersIncomplete = referrersAvailable && referrerRecords.length > readableReferrers.length;
    const lastChapterNumberByBook = useMemo(() => {
        const finalChapters = new Map<string, number>();
        for (const row of chapterFunnel) {
            if (!isAnalyticsCount(row.chapterNumber) || row.chapterNumber === 0) continue;
            finalChapters.set(row.bookId, Math.max(finalChapters.get(row.bookId) ?? 0, row.chapterNumber));
        }
        return finalChapters;
    }, [chapterFunnel]);
    const trendViewCount = trend.reduce((sum, point) => sum + point.views, 0);
    const trendViewsLabel = isAnalyticsCount(trendViewCount) ? formatCountLabel(trendViewCount, 'view') : 'View total unavailable';
    const maxTrendValue = Math.max(1, ...trend.map(point => Math.max(point.readers, point.views)));
    const axisMax = Math.max(4, Math.ceil(maxTrendValue / 4) * 4);
    const { byDate: releasesByDate, incomplete: releaseDataIncomplete } = useMemo(() => {
        let incomplete = false;
        const releases = new Map<string, { storyTitle?: string; chapterTitle: string }[]>();
        const releaseKeys = new Set<string>();
        const storyTitles = new Map(storyOptions.map(story => [story.bookId, analyticsReadableTitle(story.title)]));
        const ownedById = new Map((ownedBooks ?? []).map(book => [book.id, book]));
        (Array.isArray(analytics.releaseMarkers) ? analytics.releaseMarkers : []).forEach(marker => {
            if (!marker) { incomplete = true; return; }
            const markerBookId = typeof marker.bookId === 'string' ? marker.bookId.trim() : '';
            const markerChapterId = typeof marker.chapterId === 'string' ? marker.chapterId.trim() : '';
            if (selectedBookId) {
                if (!markerBookId) { incomplete = true; return; }
                if (markerBookId !== selectedBookId) return;
            }
            const stamp = typeof marker.publishedAt === 'string'
                ? marker.publishedAt.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d{2}:\d{2})/, '$1T')
                : '';
            if (!stamp) { incomplete = true; return; }
            const calendarDate = /^\d{4}-\d{2}-\d{2}(?=T|$)/.exec(stamp)?.[0];
            // Parsing a bare month fabricates a release on the first day.
            if (!calendarDate) { incomplete = true; return; }
            const dateAtMidnight = new Date(`${calendarDate}T00:00:00Z`);
            if (!Number.isFinite(dateAtMidnight.getTime()) || dateAtMidnight.toISOString().slice(0, 10) !== calendarDate) {
                incomplete = true;
                return;
            }
            // Unqualified analytics timestamps already represent UTC.
            const instant = new Date(/^\d{4}-\d{2}-\d{2}T/.test(stamp) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(stamp) ? `${stamp}Z` : stamp);
            if (!Number.isFinite(instant.getTime())) { incomplete = true; return; }
            if (instant.getTime() > Date.now()) { incomplete = true; return; }
            const date = instant.toISOString().slice(0, 10);
            if (markerBookId && markerChapterId) {
                const key = JSON.stringify([date, markerBookId, markerChapterId]);
                if (releaseKeys.has(key)) return;
                releaseKeys.add(key);
            }
            const story = ownedById.get(markerBookId);
            const savedTitle = story?.chapters?.find(chapter => chapter.id === markerChapterId)?.title;
            const chapterTitle = analyticsReadableTitle(marker.chapterTitle) || analyticsReadableTitle(savedTitle) || 'Untitled chapter';
            const storyTitle = storyTitles.get(markerBookId) || analyticsReadableTitle(story?.title) || 'Untitled story';
            const release = { storyTitle: selectedBookId ? undefined : storyTitle, chapterTitle };
            releases.set(date, [...(releases.get(date) || []), release]);
        });
        return { byDate: releases, incomplete };
    }, [analytics.releaseMarkers, selectedBookId, storyOptions, ownedBooks]);
    const visibleReleaseCount = trend.reduce((count, point) => count + (releasesByDate.get(point.date)?.length ?? 0), 0);
    const hasVisibleRelease = visibleReleaseCount > 0;
    const countedDates = new Set(trend.map(point => point.date));
    const releasesWithoutCounts = [...releasesByDate].filter(([date]) => trendDates.has(date) && !countedDates.has(date))
        .sort(([a], [b]) => a.localeCompare(b));

    const storyOptionLabels = useMemo(() => {
        const ownedById = new Map((ownedBooks ?? []).map(book => [book.id, book]));
        const titleGroups = new Map<string, WriterStoryAnalytics[]>();
        const labels = new Map<string, string>();
        for (const story of storyOptions) {
            const ownedTitle = ownedById.get(story.bookId)?.title;
            const title = analyticsReadableTitle(story.title) || analyticsReadableTitle(ownedTitle) || 'Untitled story';
            labels.set(story.bookId, title);
            const key = storyLabelKey(title);
            titleGroups.set(key, [...(titleGroups.get(key) || []), story]);
        }
        for (const group of titleGroups.values()) {
            if (group.length < 2) continue;
            const contextual = group.map(story => ({
                story,
                opening: (() => {
                    const title = ownedById.get(story.bookId)?.chapters?.find(chapter => chapter.status === 'published')?.title;
                    return analyticsReadableTitle(title);
                })(),
            }));
            contextual.sort((a,b) => a.story.bookId < b.story.bookId ? -1 : a.story.bookId > b.story.bookId ? 1 : 0);
            const openingCounts = new Map<string, number>();
            for (const { opening } of contextual) {
                const key = storyLabelKey(opening);
                openingCounts.set(key, (openingCounts.get(key) || 0) + 1);
            }
            contextual.forEach(({ story, opening }, index) => {
                const needsNumber = !opening || (openingCounts.get(storyLabelKey(opening)) || 0) > 1;
                labels.set(story.bookId, `${labels.get(story.bookId)}${opening ? ` · Opens with “${opening}”` : ''}${needsNumber ? ` · Story ${(index + 1).toLocaleString()}` : ''}`);
            });
        }
        return labels;
    }, [ownedBooks, storyOptions]);

    const storiesInScope = ownedBooks?.filter(book => !selectedBookId || book.id === selectedBookId) ?? [];
    const hasReleasedChapters = storiesInScope.some(book => book.publicationStatus === 'published'
        && Array.isArray(book.chapters) && book.chapters.some(chapter => chapter.status === 'published'));
    const releaseStatusKnown = storiesInScope.length > 0 && storiesInScope.every(book => book.publicationStatus === 'draft'
        || (book.publicationStatus === 'published' && !book.studioChapterRosterIncomplete && Array.isArray(book.chapters)
            && book.chapters.every(chapter => chapter.status === 'published' || chapter.status === 'draft' || chapter.status === 'scheduled')));
    const storyUnavailable = Boolean(selectedBookId && unavailableStoryId === selectedBookId);
    useEffect(() => {
        const state = readHistoryState();
        if (isLoading || !storyUnavailable || !isCurrentHistoryTraversal() || !state.wordWeftEntryId
            || state.wordWeftAnalyticsUnavailableReturn !== state.wordWeftEntryId) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftAnalyticsUnavailableReturn: undefined });
            const active = document.activeElement;
            if (active !== document.body && active?.id !== 'ww-story-statistics-heading') return;
            const link = document.getElementById('ww-analytics-recovery-link');
            link?.focus({ preventScroll: true });
            link?.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [isLoading, storyUnavailable]);
    const deliveredAnalyticsFragment = React.useRef('');
    useEffect(() => {
        if (isLoading || loadedBookId !== selectedBookId || isCurrentHistoryTraversal()) return;
        const fragment = window.location.hash;
        if (!['#chapter-journey-heading', '#reader-momentum-heading', '#reader-sources-heading'].includes(fragment)) return;
        const locationKey = window.location.pathname + window.location.search + fragment;
        if (deliveredAnalyticsFragment.current === locationKey) return;
        const frame = requestAnimationFrame(() => {
            if (window.location.pathname + window.location.search + window.location.hash !== locationKey) return;
            const active = document.activeElement;
            deliveredAnalyticsFragment.current = locationKey;
            if (active !== document.body && active?.id !== 'ww-story-statistics-heading' && active?.id !== 'main-content') return;
            const heading = document.getElementById(fragment.slice(1));
            heading?.focus({ preventScroll: true });
            heading?.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [isLoading, loadedBookId, selectedBookId]);
    const allStoriesParams = new URLSearchParams(window.location.search);
    allStoriesParams.delete('book');
    const allStoriesHref = `/write/analytics${allStoriesParams.size ? `?${allStoriesParams}` : ''}`;
    const selectedStory = !storyUnavailable && selectedBookId
        ? storyOptions.find(story => story.bookId === selectedBookId)
        : undefined;
    const knownOwnedTitle = !storyUnavailable && selectedBookId
        ? ownedBooks?.find(book => book.id === selectedBookId)?.title : undefined;
    const selectedStoryLabel = selectedStory
        ? storyOptionLabels.get(selectedStory.bookId) || analyticsReadableTitle(selectedStory.title)
        : analyticsReadableTitle(knownOwnedTitle);

    return (
        <div className="ww-writer-analytics">
            <header className="ww-analytics-header">
                <div>
                    <span>Reader growth</span>
                    <h1 id="ww-story-statistics-heading">Story statistics</h1>
                    <p className="[overflow-wrap:anywhere]">{selectedStoryLabel ? <>Statistics for “<bdi dir="auto">{selectedStoryLabel}</bdi>”.</> : selectedBookId ? 'Statistics for the selected story.' : 'Statistics for all your stories.'}</p>
                </div>
                <label>
                    Story
                    <select ref={storyPicker} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-label="Story" value={selectedBookId} onChange={event => {
                        const keyboard = document.activeElement === event.currentTarget && event.currentTarget.matches(':focus-visible');
                        const params = new URLSearchParams(window.location.search);
                        if (event.target.value) params.set('book', event.target.value);
                        else params.delete('book');
                        const destination = `/write/analytics${params.size ? `?${params}` : ''}`;
                        if (destination === routePath()) return;
                        const entryId = readHistoryState().wordWeftEntryId;
                        if (keyboard && entryId) updateHistoryState({ wordWeftAnalyticsPickerReturn: entryId });
                        navigatePath(destination);
                        if (keyboard && routePath() === destination) updateHistoryState({ wordWeftAnalyticsFocusPicker: true });
                    }}>
                        <option value="">All stories</option>
                        {selectedBookId && !storyOptions.some(story => story.bookId === selectedBookId) && <option dir="auto" value={selectedBookId}>{storyUnavailable ? 'Unavailable story' : selectedStoryLabel || 'Selected story'}</option>}
                        {storyOptions.map(story => <option dir="auto" key={story.bookId} value={story.bookId}>{storyOptionLabels.get(story.bookId) || story.title}</option>)}
                    </select>
                </label>
                <button type="button" ref={refreshButton} className="ww-analytics-refresh focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                    if (isLoading) return;
                    statsRefreshFocus.current = event.detail === 0 && document.activeElement === event.currentTarget ? selectedBookId : null;
                    setIsLoading(true);
                    setRefreshKey(value => value + 1);
                }} aria-disabled={isLoading || undefined} aria-busy={isLoading || undefined} aria-describedby={isLoading ? "ww-statistics-refresh-status" : undefined}>{isLoading ? 'Refreshing…' : 'Refresh statistics'}</button>
            </header>
            <div className="ww-analytics-feedback" aria-live="polite">
                {isLoading && <p id="ww-statistics-refresh-status" role="status">{lastLoadedAt && loadedBookId === selectedBookId
                    ? 'Showing last loaded statistics while refreshing.' : 'Gathering your reader signals…'}</p>}
                {(storyListState === 'failed' || storyListState === 'partial') && <p role="alert"><span id="writer-story-list-error">{storyListState === 'partial' ? 'Some stories couldn’t be shown in the story picker.' : 'The full story list could not load.'}</span> <button type="button" aria-describedby="writer-story-list-error" ref={storyListRetryButton} onClick={event => {
                    storyListFocusRecovery.current = event.detail === 0 && document.activeElement === event.currentTarget ? selectedBookId : null;
                    if (storyListFocusRecovery.current !== null) {
                        const picker = storyPicker.current;
                        picker?.focus({ preventScroll: true });
                        requestAnimationFrame(() => {
                            if (picker && document.activeElement === picker) picker.scrollIntoView({ block: 'center', behavior: 'instant' });
                        });
                    }
                    setStoryListAttempt(value => value + 1);
                }}>Retry story list</button></p>}
                {storyListAttempt > 0 && storyListState === 'loading' && <p role="status">Loading the story list…</p>}
                {error && <p role="alert"><span id="writer-statistics-error" className="[overflow-wrap:anywhere]">Statistics could not load: <bdi dir="auto">{error}</bdi></span> <button type="button" ref={statsRetryButton} aria-describedby="writer-statistics-error" onClick={event => {
                    statsRefreshFocus.current = null;
                    if (event.detail === 0 && document.activeElement === event.currentTarget) {
                        statsRefreshFocus.current = selectedBookId;
                        const target = refreshButton.current;
                        target?.focus({ preventScroll: true });
                        requestAnimationFrame(() => {
                            if (target && document.activeElement === target) target.scrollIntoView({ block: 'center', behavior: 'instant' });
                        });
                    }
                    setIsLoading(true);
                    setRefreshKey(value => value + 1);
                }}>Try again</button></p>}
                {!isLoading && !error && lastLoadedAt && loadedBookId === selectedBookId && <p className="mt-2 text-sm text-text-body dark:text-dark-text-body">
                    Last loaded: <time dateTime={lastLoadedAt}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastLoadedAt))}</time> (your local time).
                </p>}
                {error && lastLoadedAt && loadedBookId === selectedBookId && <p className="ww-analytics-stale mt-2 text-sm">Showing last loaded statistics from <time dateTime={lastLoadedAt}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastLoadedAt))}</time> (your local time).</p>}
            </div>

            {storyUnavailable ? (
                <section className="ww-analytics-empty" role="status">
                    <h2>Statistics are unavailable for this story.</h2>
                    <p>You can still view statistics for your other stories.</p>
                    <a id="ww-analytics-recovery-link" href={allStoriesHref} className="inline-flex min-h-11 items-center rounded underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                        event.preventDefault();
                        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
                        const entryId = readHistoryState().wordWeftEntryId;
                        updateHistoryState({ wordWeftAnalyticsUnavailableReturn: keyboard ? entryId : undefined });
                        navigatePath(allStoriesHref);
                        if (keyboard && routePath() === allStoriesHref) updateHistoryState({ wordWeftAnalyticsFocusPicker: true });
                    }}>View all stories</a>
                </section>
            ) : !isLoading && !error && !selectedBookId && storyListReady && storyOptions.length === 0 ? (
                <section className="ww-analytics-empty">
                    <span>01</span>
                    <h2>Publish your first story to begin.</h2>
                    <p>Analytics will appear here as readers open chapters and save their progress.</p><a href="/write?view=stories" className="mt-2 inline-flex min-h-11 items-center rounded-md underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Find your drafts in Studio</a>
                    <a href="/write/book/create" className="mt-4 inline-flex min-h-11 items-center rounded-[11px] bg-[var(--ww-brand-strong)] px-[18px] font-bold text-white no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Create a story</a>
                </section>
            ) : loadedBookId === selectedBookId ? (
                <>
                    <nav className="mb-3 flex flex-wrap gap-3" aria-label="Jump to story statistics">
                        <a href="#chapter-journey-heading" className="inline-flex min-h-11 items-center rounded-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                            if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                            const heading = document.getElementById('chapter-journey-heading');
                            if (!heading) return;
                            event.preventDefault();
                            navigatePath(routePath() + "#" + heading.id, true);
                            heading.focus({ preventScroll: true });
                            heading.scrollIntoView({ block: 'start', behavior: 'instant' });
                        }}>Jump to chapter journey</a>
                        {([['reader-momentum-heading', 'Jump to reader momentum'], ['reader-sources-heading', 'Jump to reader sources']] as const).map(([id, label]) => <a key={id} href={`#${id}`} className="inline-flex min-h-11 items-center rounded-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                            if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                            const heading = document.getElementById(id);
                            if (!heading) return;
                            event.preventDefault();
                            navigatePath(routePath() + "#" + heading.id, true);
                            heading.focus({ preventScroll: true });
                            heading.scrollIntoView({ block: 'start', behavior: 'instant' });
                        }}>{label}</a>)}
                    </nav>
                    <section className="ww-analytics-summary" aria-label="Analytics summary" aria-busy={isLoading || undefined}>
                        <MetricCard label="Unique readers" value={analyticsCountLabel(summary.uniqueReaders)} note="distinct readers in the last 400 days, plus saved progress" />
                        <MetricCard label="Chapter views" value={analyticsCountLabel(summary.views)} note="all-time chapter opens" />
                        <MetricCard label="Completion" value={completedCountDisagrees || completionRateDisagrees ? 'Unavailable' : readerCount === 0 ? '—' : readerCount !== null && isAnalyticsRate(summary.completionRate) ? displayCompletion(summary.completionRate) : 'Unavailable'} note={completionNote} />
                        <MetricCard label="Returning readers" value={returningCountDisagrees ? 'Unavailable' : analyticsCountLabel(summary.returningReaders)} note={returningCountDisagrees ? 'Returning-reader count exceeds the reader total.' : 'reached two or more chapters'} />
                    </section>

                    <p className="text-sm mb-6">Chapter views are all-time chapter opens, including repeat visits. Reader counts combine recorded activity in the last 400 days with saved reading progress; they do not identify people. Completion means saved progress reached at least 90% of a story; Finished uses the same threshold for a chapter. The trend below covers only the last 14 days.</p>

                    <section className="ww-analytics-panel ww-trend-panel">
                        <div className="ww-analytics-panel-head">
                            <div><span>Last {(14).toLocaleString()} days · UTC</span><h2 id="reader-momentum-heading" tabIndex={-1} className="scroll-mt-28 focus-visible:outline focus-visible:outline-2">Reader momentum</h2>{trendYearRange && <p className="text-sm">{trendYearRange} · UTC</p>}</div>
                            {trendAvailable && !trendPartial && <div className="ww-trend-legend"><i aria-hidden="true" /><span>Readers</span><i aria-hidden="true" /><span>Views</span>{hasVisibleRelease && <span className="ww-trend-release-key"><b aria-hidden="true" />Chapter release</span>}</div>}
                        </div>
                        {trendAvailable ? <>
                        {trendPartial ? <p className="ww-analytics-honest-empty" role="status">Some days are unavailable. The table only shows days with confirmed counts.</p> : <div className="ww-trend-chart-frame">
                        <div className="ww-trend-axis" aria-hidden="true">{[axisMax, axisMax * .75, axisMax * .5, axisMax * .25, 0].map(value => <span key={value} title={value.toLocaleString()}>{value >= 10_000 ? compactChartAxisTick.format(value) : value.toLocaleString()}</span>)}</div>
                        <div className="ww-trend-chart" role="img" aria-label={`Last fourteen days (UTC): ${isAnalyticsCount(trendViewCount) ? formatCountLabel(trendViewCount, 'chapter view') : 'View total unavailable'}.`} aria-describedby="ww-trend-data-help">
                            {trend.map((point, index) => {
                                const releases = releasesByDate.get(point.date) || [];
                                const pointDate = new Date(`${point.date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
                                return (
                                    <div className="ww-trend-day" key={point.date}>
                                        <div className="ww-trend-bars" aria-label={`${point.date}: ${formatCountLabel(point.readers, 'reader')} and ${formatCountLabel(point.views, 'view')}`}>
                                            <i title={`${pointDate} (UTC) · ${formatCountLabel(point.readers, 'reader')}`} style={{ height: `${point.readers / axisMax * 100}%` }} />
                                            <i title={`${pointDate} (UTC) · ${formatCountLabel(point.views, 'view')}`} style={{ height: `${point.views / axisMax * 100}%` }} />
                                            <span className="ww-trend-value" aria-hidden="true">{compactChartCount.format(point.views)}</span>
                                            {releases.length > 0 && <b title={`Released:\n${releases.map(({ storyTitle, chapterTitle }) => storyTitle ? `${storyTitle}: ${chapterTitle}` : chapterTitle).join('\n')}`} aria-hidden="true" />}
                                        </div>
                                        <span>{index % 2 === 0 || index === trend.length - 1 ? new Date(`${point.date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''}</span>
                                    </div>
                                );
                            })}
                        </div>
                        </div>}
                        <p id="ww-trend-data-help" className="mt-3 text-sm">{hasVisibleRelease && <>{trendPartial ? "Available days include" : "Chart marks"} {formatCountLabel(visibleReleaseCount, "chapter release")}. </>}Open View daily data for exact counts and chapter releases.</p>
                        <details className="ww-trend-data" open={showDailyData} onKeyDown={event => {
                            if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
                            event.preventDefault();
                            event.currentTarget.open = false;
                            const summary = event.currentTarget.querySelector('summary');
                            summary?.focus({ preventScroll: true });
                            summary?.scrollIntoView({ block: 'start', behavior: 'instant' });
                        }} onToggle={event => {
                            const open = event.currentTarget.open;
                            setShowDailyData(open);
                            if (window.location.pathname === '/write/analytics') updateHistoryState({ wordWeftAnalyticsDailyData: { path: routePath(), open } });
                        }}>
                            <summary className="scroll-mt-[112px]">View daily data · {trendViewsLabel} {trendPartial ? "in available days" : "in this period"}</summary>
                            {trend.length > 1 && <button type="button" onClick={() => {
                                const newestFirst = !newestDailyFirst;
                                resetDailyRowScroll.current = true;
                                setNewestDailyFirst(newestFirst);
                                if (window.location.pathname === '/write/analytics') updateHistoryState({ wordWeftAnalyticsDailySort: { path: routePath(), newestFirst } });
                            }} aria-pressed={newestDailyFirst}
                                className="my-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-current px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2">
                                <span aria-hidden="true" data-date-order-mark className={newestDailyFirst ? undefined : 'invisible'}>✓</span>
                                Newest dates first
                            </button>}
                            {dailyTableClips && <div className="my-2 flex flex-wrap items-center gap-x-3">
                                <p id="ww-daily-scroll-hint" className="text-sm">Scroll sideways to see chapter releases.</p>
                                <button ref={dailyColumnShortcut} type="button" aria-controls="ww-analytics-daily-table" className="min-h-11 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                    const table = dailyTable.current;
                                    if (!table) return;
                                    table.scrollLeft = dailyTableEnd ? 0 : table.scrollWidth * (getComputedStyle(table).direction === 'rtl' ? -1 : 1);
                                    const offset = Math.abs(table.scrollLeft);
                                    setDailyTableEnd(offset > 0 && offset + table.clientWidth >= table.scrollWidth - 2);
                                    revealAnalyticsTable(table, event.detail === 0 && document.activeElement === event.currentTarget);
                                }}>{dailyTableEnd ? 'Back to dates' : 'Jump to chapter releases'}</button>
                            </div>}
                            {dailyRowsClip && <p id="ww-daily-row-scroll-hint" className="my-2 text-sm">Scroll down within the table to see more dates.</p>}
                            {releaseDataIncomplete && <p className="ww-analytics-honest-empty" role="status">{selectedBookId ? 'Some chapter releases couldn’t be dated or matched to this story. Confirmed releases are still shown.' : 'Some chapter releases couldn’t be dated. Confirmed releases are still shown.'}</p>}
                            <div id="ww-analytics-daily-table" ref={dailyTable} onScroll={event => { const table = event.currentTarget; const offset = Math.abs(table.scrollLeft); setDailyTableEnd(offset > 0 && offset + table.clientWidth >= table.scrollWidth - 2); }} role="region" aria-label="Daily reader activity" aria-describedby={[dailyTableClips && "ww-daily-scroll-hint", dailyRowsClip && "ww-daily-row-scroll-hint"].filter(Boolean).join(" ") || undefined} tabIndex={dailyTableClips || dailyRowsClip ? 0 : -1} className="ww-trend-table-scroll scroll-mt-[112px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                            <table>
                                <caption className="sr-only">Reader activity in the last fourteen days</caption>
                                <thead><tr><th scope="col" aria-sort={newestDailyFirst ? "descending" : "ascending"}>Date (UTC)</th><th scope="col">Readers</th><th scope="col">Chapter views</th><th scope="col">Chapter releases</th></tr></thead>
                                <tbody>{(newestDailyFirst ? trend.slice().reverse() : trend).map(point => {
                                    const releases = releasesByDate.get(point.date) || [];
                                    return <tr key={point.date}>
                                        <th scope="row"><time dateTime={point.date}>{new Date(`${point.date}T00:00:00Z`).toLocaleDateString(undefined, { year: trendSpansYears ? 'numeric' : undefined, month: 'short', day: 'numeric', timeZone: 'UTC' })}</time></th>
                                        <td>{point.readers.toLocaleString()}</td>
                                        <td>{point.views.toLocaleString()}</td>
                                        <td>{releases.length ? <ul className="m-0 list-disc space-y-1 pl-4 [overflow-wrap:anywhere]">{releases.map((release, index) => <li key={index}>{release.storyTitle && <><bdi dir="auto">{release.storyTitle}</bdi>: </>}<bdi dir="auto">{release.chapterTitle}</bdi></li>)}</ul> : releaseDataIncomplete ? 'Release data incomplete' : Array.isArray(analytics.releaseMarkers) ? 'No releases recorded' : 'Release data unavailable'}</td>
                                    </tr>;
                                })}</tbody>
                            </table>
                            </div>
                        </details>
                        {!trendPartial && !trend.some(point => point.readers > 0 || point.views > 0) && (
                            <p className="ww-analytics-honest-empty">No readers or chapter views recorded in the last {(14).toLocaleString()} days.</p>
                        )}
                        </> : <p className="ww-analytics-honest-empty" role="status">{allTrendRowsOutsidePeriod ? `No dated reader entries were returned for the last ${(14).toLocaleString()} days. Other periods may have activity.` : 'Daily reader activity unavailable. Other statistics are still shown.'}</p>}
                        {releasesWithoutCounts.length > 0 && <section className="mt-4" aria-labelledby="writer-releases-without-counts">
                            <h3 id="writer-releases-without-counts">Confirmed releases on days without reader counts</h3>
                            <ul className="space-y-1 [overflow-wrap:anywhere]">{releasesWithoutCounts.flatMap(([day, entries]) => entries.map((release, index) => <li key={`${day}-${index}`}>
                                <time dateTime={day}>{new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {year:'numeric', month:'short', day:'numeric', timeZone:'UTC'})}</time>
                                {' · '}{release.storyTitle && <><bdi dir="auto">{release.storyTitle}</bdi>: </>}<bdi dir="auto">{release.chapterTitle}</bdi>
                            </li>))}</ul>
                        </section>}
                    </section>

                    <div className="ww-analytics-grid">
                        <section ref={chapterJourney} className="ww-analytics-panel ww-funnel-panel">
                            <div className="ww-analytics-panel-head"><div><span>Chapter journey</span><h2 id="chapter-journey-heading" tabIndex={-1} className="scroll-mt-24 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">How far readers reach</h2></div></div>
                            {funnelIncomplete && <p className="ww-analytics-honest-empty" role="status">Some chapter journey rows couldn’t be shown.</p>}
                            {!funnelAvailable ? <p className="ww-analytics-honest-empty" role="status">Chapter journey data unavailable.</p> : chapterFunnel.length ? (
                                <ChapterFunnelScroll>
                                    <table className="ww-funnel-table">
                                        <caption className="sr-only">Reader activity by chapter</caption>
                                        <thead><tr><th scope="col">Chapter</th><th scope="col">Reached</th><th scope="col">Views</th><th scope="col">Finished</th><th scope="col">Next-chapter reach</th><th scope="col">Signals</th></tr></thead>
                                        <tbody>
                                            {chapterFunnel.map(row => {
                                                const hasNumber = isAnalyticsCount(row.chapterNumber) && row.chapterNumber > 0;
                                                const ownedStory = ownedBooks?.find(book => book.id === row.bookId);
                                                const ownedTitle = ownedStory?.title;
                                                const ownedChapters = Array.isArray(ownedStory?.chapters) ? ownedStory.chapters : [];
                                                const knownPosition = ownedChapters.findIndex(chapter => chapter.id === row.chapterId);
                                                const manuscriptNumber = knownPosition >= 0 && !ownedStory?.studioChapterRosterIncomplete ? knownPosition + 1 : null;
                                                const title = analyticsReadableTitle(row.title)
                                                    || analyticsReadableTitle(ownedChapters[knownPosition]?.title)
                                                    || (manuscriptNumber !== null ? `Chapter ${manuscriptNumber.toLocaleString()}` : 'Untitled chapter');
                                                const laterOwnedChapters = knownPosition >= 0 ? ownedChapters.slice(knownPosition + 1) : [];
                                                const hasUnmeasuredLaterRelease = laterOwnedChapters.some(chapter => chapter.status === 'published');
                                                const hasUnconfirmedLaterRelease = laterOwnedChapters.some(chapter =>
                                                    chapter.status !== 'draft' && chapter.status !== 'scheduled' && chapter.status !== 'published');
                                                const storyTitle = analyticsReadableTitle(storyOptions.find(story => story.bookId === row.bookId)?.title)
                                                    || analyticsReadableTitle(ownedTitle) || 'Story unavailable';
                                                const nextChapter = knownPosition >= 0 ? ownedChapters[knownPosition + 1] : undefined;
                                                const nextIsPrivate = nextChapter?.status === 'draft';
                                                const nextIsScheduled = nextChapter?.status === 'scheduled';
                                                const nextScheduledTime = nextIsScheduled ? storyReleasePresentation(nextChapter.scheduledAt).nextReleaseTime : NaN;
                                                const nextSchedulePassed = Number.isFinite(nextScheduledTime) && nextScheduledTime <= chapterScheduleClock;
                                                const releaseListKnown = ownedChapters.length > 0 && knownPosition >= 0 && (!nextChapter || nextChapter.status === 'draft' || nextChapter.status === 'scheduled' || nextChapter.status === 'published');
                                                const reached = isAnalyticsCount(row.reachedReaders) ? row.reachedReaders : null;
                                                const hasNext = hasNumber && row.chapterNumber < (lastChapterNumberByBook.get(row.bookId) ?? row.chapterNumber);
                                                return <tr key={`${row.bookId}-${row.chapterId}`}>
                                                    <th scope="row"><div className="ww-funnel-chapter-cell"><small>{manuscriptNumber !== null ? analyticsChapterNumber.format(manuscriptNumber) : hasNumber ? <><span className="sr-only">Published chapter </span>{analyticsChapterNumber.format(row.chapterNumber)}</> : <><span aria-hidden="true">—</span><span className="sr-only">Chapter number unavailable</span></>}</small><span className="ww-funnel-chapter"><strong dir="auto" className="text-start" title={title}><a data-analytics-chapter-link onClick={rememberAnalyticsChapter} href={`/book/${encodeURIComponent(row.bookId)}/chapter/${encodeURIComponent(row.chapterId)}`} className="rounded-sm underline underline-offset-4 focus-visible:outline focus-visible:outline-2">{title}</a></strong>{!selectedBookId && <small dir="auto" className="ww-funnel-story text-start" title={storyTitle}>{storyTitle}</small>}</span></div></th>
                                                    <td>{analyticsCountLabel(row.reachedReaders)}</td>
                                                    <td>{analyticsCountLabel(row.views)}</td>
                                                    <td>{reached === 0 ? 'No readers' : reached !== null && isAnalyticsRate(row.completionRate) ? displayCompletion(row.completionRate) : 'Unavailable'}</td>
                                                    <td>{funnelScopeUnknown || incompleteFunnelStories.has(row.bookId) || !hasNumber ? 'Unavailable' : !hasNext ? (ownedStory?.studioChapterRosterIncomplete ? 'Next chapter availability unconfirmed' : hasUnmeasuredLaterRelease ? 'Next chapter not measured yet' : hasUnconfirmedLaterRelease ? 'Next release unknown' : nextIsScheduled ? nextSchedulePassed ? 'Time passed · Release unknown' : 'Next chapter is scheduled' : nextIsPrivate ? 'Next chapter is still private' : releaseListKnown ? 'No next chapter' : 'Next chapter availability unconfirmed') : reached === 0 ? 'No readers' : reached !== null ? displayNextChapterReach(row.continuationRate) : 'Unavailable'}</td>
                                                    <td>{isAnalyticsCount(row.likes) ? `${row.likes.toLocaleString()} ${row.likes === 1 ? 'like' : 'likes'}` : 'Likes unavailable'} · {isAnalyticsCount(row.comments) ? `${row.comments.toLocaleString()} ${row.comments === 1 ? 'comment' : 'comments'}` : 'Comments unavailable'}</td>
                                                </tr>;
                                            })}
                                        </tbody>
                                    </table>
                                </ChapterFunnelScroll>
                            ) : <p className="ww-analytics-honest-empty">{hasReleasedChapters
                                ? 'No chapter journey data yet. Check back after readers open a chapter.'
                                : releaseStatusKnown ? 'Publish a chapter to see its reader journey.'
                                    : 'No reader journey data could be shown. Check the story’s release status in Studio.'}</p>}
                            {funnelAvailable && chapterFunnel.length === 0 && releaseStatusKnown && !hasReleasedChapters &&
                                <a className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                                    href={selectedBookId ? `/write/book/${encodeURIComponent(selectedBookId)}/manage` : '/write?view=stories'}>
                                    {selectedBookId ? 'Open this story’s chapters in Studio' : 'Open your stories in Studio'}
                                </a>}
                            {chapterFunnel.length > 0 && <p className="mt-3 text-xs text-text-muted dark:text-dark-text-muted">Finished isn’t calculated when no recorded readers reached the chapter. {funnelIncomplete && ' Next-chapter comparisons can’t be shown for stories with incomplete chapter data.'}{' Next-chapter reach compares the unique reader counts of two chapters, not who read both. It can exceed 100%.'}</p>}
                        </section>

                        <aside className="ww-analytics-side">
                            <section className="ww-analytics-panel">
                                <div className="ww-analytics-panel-head"><div><span>Discovery</span><h2 id="reader-sources-heading" tabIndex={-1} className="scroll-mt-28 focus-visible:outline focus-visible:outline-2">Reader sources</h2></div></div>
                                {referrersIncomplete && <p className="ww-analytics-honest-empty" role="status">Some reader sources couldn’t be shown.</p>}
                                {!referrersAvailable ? <p className="ww-analytics-honest-empty" role="status">Reader source data unavailable.</p> : referrers.length ? (
                                    <div className="ww-referrer-list" role="list" aria-label="Reader sources">{referrers.map(source => (
                                        <div role="listitem" key={source.source}><span dir="auto">{sourceLabel(source.source)}</span><strong>{isAnalyticsCount(source.readers) ? formatCountLabel(source.readers, 'reader') : 'Reader count unavailable'}</strong><small>{isAnalyticsCount(source.views) ? formatCountLabel(source.views, 'view') : 'View count unavailable'}</small></div>
                                    ))}</div>
                                ) : <p className="ww-analytics-honest-empty">{readerCount === 0 ? 'Sources appear after readers arrive.' : 'No reader sources were recorded.'}</p>}
                            </section>
                            <section className="ww-analytics-panel ww-engagement-panel">
                                <div className="ww-analytics-panel-head"><div><span>Engagement</span><h2>Story response</h2></div></div>
                                <div>
                                    <strong>{readerCount === 0 ? '—' : averageCompletion === null ? 'Unavailable' : displayCompletion(averageCompletion, true)}</strong>
                                    <span>average completion</span>
                                    {readerCount === 0 ? <small>No recorded readers yet.</small> : averageCompletion !== null && <small>
                                        Based on saved reading progress.{averageCompletion === 0 ? ' A zero can also mean no progress has been saved yet.' : ''}
                                    </small>}
                                </div>
                                <div><strong>{analyticsCountLabel(summary.likes)}</strong><span>{summary.likes === 1 ? 'chapter like' : 'chapter likes'}</span></div>
                                <div><strong>{analyticsCountLabel(summary.comments)}</strong><span>{summary.comments === 1 ? 'chapter comment' : 'chapter comments'}</span></div>
                            </section>
                        </aside>
                    </div>
                </>
            ) : null}
        </div>
    );
};

const MetricCard: React.FC<{ label: string; value: string; note: string }> = ({ label, value, note }) => {
    const characters = Array.from(value).length;
    const largeCount = (value.match(/\p{Nd}/gu)?.length ?? 0) >= 7;
    return <article style={largeCount ? { containerType: 'inline-size' } : undefined}>
        <span>{label}</span>
        <strong style={largeCount ? { fontSize: `clamp(0.875rem, ${140 / characters}cqi, 1.75rem)`, overflowWrap: 'anywhere' } : undefined}>{value}</strong>
        <small>{note}</small>
    </article>;
};

function formatCountLabel(count: number, label: string): string {
    return `${count.toLocaleString()} ${label}${count === 1 ? '' : 's'}`;
}

function sourceLabel(source: string): string {
    const key = source.trim().toLowerCase();
    if (key === 'direct') return 'Direct or private link';
    if (key === 'wordweft') return 'Inside WordWeft';
    return source;
}
