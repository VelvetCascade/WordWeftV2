import type { AppNotification } from '../types';

/** Show the recorded time rather than claiming a future-dated notice happened just now. */
export function futureNotificationTime(date: Date, now = Date.now()): string | null {
    return date.getTime() > now + 60_000
        ? date.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
        : null;
}

/** Older notifications include the actor in the message; newer ones send it as metadata. */
export function notificationCopy(notification: Pick<AppNotification, 'message' | 'metadata'>) {
    const actor = notification.metadata?.actorName?.trim() || '';
    const message = notification.message?.trim() || '';
    const alreadyNamed = actor && message.toLocaleLowerCase().startsWith(`${actor.toLocaleLowerCase()} `);
    return { actor, message: alreadyNamed ? message.slice(actor.length).trimStart() : message };
}

export function groupNotificationDays<T extends {createdAt: string}>(notifications: T[]): Array<{day: string; items: T[]}> {
    const groups = new Map<string, T[]>();
    const byDate = notifications
        .map(notification => ({ notification, timestamp: Date.parse(notification.createdAt) }))
        .sort((a, b) => {
            if (Number.isNaN(a.timestamp)) return Number.isNaN(b.timestamp) ? 0 : 1;
            if (Number.isNaN(b.timestamp)) return -1;
            return b.timestamp - a.timestamp;
        });
    for (const { notification, timestamp } of byDate) {
        const day = Number.isNaN(timestamp) ? 'Earlier activity' : new Date(timestamp).toLocaleDateString(undefined, {year: 'numeric', month: 'long', day: 'numeric'});
        groups.set(day, [...(groups.get(day) || []), notification]);
    }
    return [...groups].map(([day, items]) => ({day, items}));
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
    typeof value === 'string' && value.trim() ? value : undefined;

export const notificationDestinationExpected = (type: string): boolean =>
    ['NEW_FOLLOWER', 'NEW_COMMENT', 'COMMENT_REPLY', 'AUTHOR_NEW_CHAPTER', 'AUTHOR_NEW_STORY', 'BOOK_UPDATE'].includes(type);
