import type { DailyTrendPoint, WriterAnalytics, WriterStoryAnalytics } from '../types.ts';

export function normalizeDailyTrend(
    points: DailyTrendPoint[],
    days = 14,
    now = new Date(),
): DailyTrendPoint[] {
    const byDate = new Map(points.map(point => [point.date, point]));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const result: DailyTrendPoint[] = [];

    for (let offset = days - 1; offset >= 0; offset -= 1) {
        const date = new Date(end);
        date.setUTCDate(end.getUTCDate() - offset);
        const key = date.toISOString().slice(0, 10);
        const point = byDate.get(key);
        result.push({
            date: key,
            readers: finiteNonNegative(point?.readers),
            views: finiteNonNegative(point?.views),
        });
    }
    return result;
}

export function formatRate(value: number): string {
    const safe = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
    return `${Math.round(safe)}%`;
}

function finiteNonNegative(value: number | undefined): number {
    return Number.isFinite(value) ? Math.max(0, value ?? 0) : 0;
}

function hasFields(value: unknown, text: string[], numbers: string[] = []) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return text.every(field => typeof record[field] === 'string')
        && numbers.every(field => typeof record[field] === 'number' && Number.isFinite(record[field]));
}

export function readWriterStoryOptions(raw: unknown): WriterStoryAnalytics[] {
    if (!Array.isArray(raw) || !raw.every(story => hasFields(story, ['bookId', 'title']))) {
        throw new Error('The story list response was incomplete.');
    }
    return raw;
}

export function readWriterAnalytics(raw: unknown): WriterAnalytics {
    if (!raw || typeof raw !== 'object') throw new Error('The analytics response was incomplete.');
    const data = raw as Partial<WriterAnalytics>;
    const rows = (value: unknown, text: string[], numbers: string[] = []) =>
        Array.isArray(value) && value.every(row => hasFields(row, text, numbers));
    if (!hasFields(data.summary, [], [
        'uniqueReaders', 'views', 'completedReaders', 'completionRate', 'returningReaders', 'averageCompletion', 'likes', 'comments',
    ]) || !rows(data.stories, ['bookId', 'title'])
        || !rows(data.chapterFunnel, ['bookId', 'chapterId', 'title'], ['chapterNumber', 'views', 'reachedReaders', 'completionRate', 'continuationRate', 'likes', 'comments'])
        || !rows(data.dailyTrend, ['date'], ['readers', 'views'])
        || !rows(data.referrers, ['source'], ['readers', 'views'])
        || !rows(data.releaseMarkers, ['chapterTitle', 'publishedAt'])) {
        throw new Error('The analytics response was incomplete.');
    }
    return data as WriterAnalytics;
}
