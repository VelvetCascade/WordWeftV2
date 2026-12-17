import { manuscriptPlainText } from './manuscriptText.ts';

export const readableNotificationText = (value: unknown) => typeof value === 'string'
    ? (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(value) ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : value.trim())
    : '';

/** Show the recorded time rather than claiming a future-dated notice happened just now. */
export function futureNotificationTime(date: Date, now = Date.now()): string | null {
    return date.getTime() > now + 60_000
        ? date.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
        : null;
}

/** Older notifications include the actor in the message; newer ones send it as metadata. */
export function notificationCopy(notification: { message?: unknown; metadata?: { actorName?: unknown } | null }) {
    const actor = readableNotificationText(notification.metadata?.actorName);
    const text = readableNotificationText(notification.message);
    const unavailable = 'Notification details unavailable';
    const startsWithActor = Boolean(actor) && text.slice(0, actor.length).toLocaleLowerCase() === actor.toLocaleLowerCase();
    const afterActor = startsWithActor ? text.slice(actor.length) : '';
    const hasActorBoundary = startsWithActor && (!afterActor || /^(?:\s|[:：])/u.test(afterActor));
    const remainder = hasActorBoundary ? afterActor.replace(/^\s*[:：]?\s*/u, '') : text;
    return { actor, message: remainder || unavailable };
}

/** A stored clock time without an offset cannot establish when it happened. */
export function notificationFloatingDay(value: unknown): string | null {
    const text = typeof value === 'string' ? value.trim() : '';
    return /^(\d{4}-\d{2}-\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/i.exec(text)?.[1] ?? null;
}

export function notificationTimestamp(value: unknown): number {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || /^\d+$/u.test(text)) return NaN;
    const floatingDay = notificationFloatingDay(text);
    const day = floatingDay ?? /^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/u.exec(text)?.[0];
    if (day) {
        const calendar = new Date(day + 'T00:00:00Z');
        if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return NaN;
    }
    return Date.parse(floatingDay ?? text);
}

export const notificationCalendarDay = (value: unknown) =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value.trim()) ? value.trim() : null;

export const notificationCalendarMonth = (value: unknown) =>
    typeof value === 'string' && /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(value.trim()) ? value.trim() : null;
export const notificationMonthLabel = (month: string) =>
    `${new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', timeZone: 'UTC' })} · Day unavailable`;

export function groupNotificationDays<T extends {createdAt: string}>(notifications: T[]): Array<{day: string; items: T[]}> {
    const groups = new Map<number, {day: string; items: T[]}>();
    const byDate = notifications
        .map(notification => ({ notification, timestamp: notificationTimestamp(notification.createdAt) }))
        .sort((a, b) => {
            if (Number.isNaN(a.timestamp)) return Number.isNaN(b.timestamp) ? 0 : 1;
            if (Number.isNaN(b.timestamp)) return -1;
            return b.timestamp - a.timestamp;
        });
    for (const { notification, timestamp } of byDate) {
        const month = notificationCalendarMonth(notification.createdAt);
        const fixedDay = notificationCalendarDay(notification.createdAt) || notificationFloatingDay(notification.createdAt);
        const date = new Date(timestamp);
        const day = month ? notificationMonthLabel(month) : Number.isNaN(timestamp) ? 'Date unavailable' : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', ...(fixedDay ? { timeZone: 'UTC' } : {}) });
        // Sort by the calendar day we display, not by the time assigned to a date-only notice.
        const key = month ? Number(month.replace('-', '')) * 100
            : Number.isNaN(timestamp) ? -Infinity
            : fixedDay ? Number(fixedDay.replaceAll('-', ''))
            : date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
        const existing = groups.get(key);
        if (existing) existing.items.push(notification);
        else groups.set(key, { day, items: [notification] });
    }
    const knownClock = (notice: T) => !notificationCalendarMonth(notice.createdAt)
        && !notificationCalendarDay(notice.createdAt) && !notificationFloatingDay(notice.createdAt)
        && Number.isFinite(notificationTimestamp(notice.createdAt));
    // Within a displayed day, put items with real times first. A date-only
    // notice does not have a midnight UTC timestamp that can outrank them.
    return [...groups.entries()].sort(([left], [right]) => right - left).map(([, group]) => ({
        ...group, items: group.items.sort((left, right) => Number(knownClock(right)) - Number(knownClock(left))),
    }));
}
export function notificationAction(rawType: unknown): string {
    const type = typeof rawType === 'string' ? rawType : '';
    if (type.startsWith('COMMUNITY_')) return 'View thread';
    if (type.includes('COMMENT') || type.includes('REPLY')) return 'View discussion';
    if (type === 'AUTHOR_NEW_CHAPTER') return 'Read chapter';
    if (type === 'NEW_FOLLOWER') return 'View profile';
    return 'View story';
}

export const notificationEntityId = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;

export const notificationDestinationExpected = (type: string): boolean =>
    ['NEW_FOLLOWER', 'NEW_COMMENT', 'COMMENT_REPLY', 'AUTHOR_NEW_CHAPTER', 'AUTHOR_NEW_STORY', 'BOOK_UPDATE', 'COMMUNITY_COMMENT', 'COMMUNITY_REPLY', 'COMMUNITY_RELEASE'].includes(type);
