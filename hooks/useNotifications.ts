
import { useState, useEffect, useCallback, useRef } from 'react';
import type { AppNotification } from '../types';
import * as api from '../api/client';
import { createReconnectController } from '../utils/runtimeLifecycle';
import { notificationTimestamp } from '../utils/notificationPresentation';

const normalizeReadFlag = (notice: AppNotification): AppNotification => {
    const value: unknown = notice?.read;
    return value === 'true' || value === 'false' ? { ...notice, read: value === 'true' } : notice;
};

const isNewerNotice = (incoming: AppNotification, current: AppNotification) => {
    const nextTime = notificationTimestamp(incoming.createdAt);
    const currentTime = notificationTimestamp(current.createdAt);
    return Number.isFinite(nextTime) && (!Number.isFinite(currentTime) || nextTime > currentTime);
};

interface UseNotificationsReturn {
    notifications: AppNotification[];
    unreadCount: number;
    unreadCountStatus: 'loading' | 'known' | 'unavailable';
    isLoading: boolean;
    error: string;
    failedReadNoticeId: string | null;
    hasMore: boolean;
    loadMoreError: boolean;
    listIncomplete: boolean;
    olderNotice: string;
    olderAddedIds: ReadonlySet<string>;
    toastNotification: AppNotification | null;
    loadMore: () => void;
    markAsRead: (id: string) => void;
    markAllAsRead: () => void;
    isMarkingAllRead: boolean;
    dismissToast: () => void;
    refresh: () => void;
}

export function useNotifications(isLoggedIn: boolean, ownerId = 'current-account'): UseNotificationsReturn {
    const [notifications, setNotifications] = useState<AppNotification[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [unreadCountStatus, setUnreadCountStatus] = useState<'loading' | 'known' | 'unavailable'>('loading');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [failedReadNoticeId, setFailedReadNoticeId] = useState<string | null>(null);
    const [loadMoreError, setLoadMoreError] = useState(false);
    const [listIncomplete, setListIncomplete] = useState(false);
    const [olderNotice, setOlderNotice] = useState('');
    const [olderAddedIds, setOlderAddedIds] = useState<ReadonlySet<string>>(() => new Set());
    const [hasMore, setHasMore] = useState(true);
    const [page, setPage] = useState(0);
    const [toastNotification, setToastNotification] = useState<AppNotification | null>(null);
    const eventSourceRef = useRef<EventSource | null>(null);
    const streamedNotices = useRef(new Map<string, { notice: AppNotification; version: number }>());
    const streamVersion = useRef(0);
    const notificationsRequestRef = useRef(false);
    const readStateDuringRequest = useRef<Map<string, AppNotification['read']> | null>(null);
    const notificationsRef = useRef(notifications);
    notificationsRef.current = notifications;
    const pendingRead = useRef(new Set<string>());
    const pendingAllRead = useRef(false);
    const newerDuringRead = useRef(new Set<string>());
    const newerDuringAllRead = useRef(new Set<string>());
    const readMutationVersions = useRef(new Map<string, number>());
    const allReadMutationRevision = useRef(0);
    const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);

    const identity = `${isLoggedIn}:${ownerId}`;
    const identityRef = useRef(identity);
    const stateOwnerRef = useRef(identity);
    const generationRef = useRef(0);
    if (identityRef.current !== identity) { identityRef.current = identity; generationRef.current += 1; }

    const unreadCountRevision = useRef(0);
    const unreadPollInFlight = useRef<number | null>(null);
    const recheckCountAfterRead = useRef(false);
    const invalidatePollForRead = useCallback(() => {
        if (unreadPollInFlight.current === null) return;
        unreadCountRevision.current += 1;
        unreadPollInFlight.current = null;
        recheckCountAfterRead.current = true;
    }, []);

    // Fetch unread count
    const fetchUnreadCount = useCallback(async (recoverReadFailure = false) => {
        if (!isLoggedIn) return;
        if (!recoverReadFailure && (pendingAllRead.current || pendingRead.current.size)) {
            recheckCountAfterRead.current = true;
            return;
        }
        recheckCountAfterRead.current = false;
        const generation = generationRef.current;
        const revision = ++unreadCountRevision.current;
        unreadPollInFlight.current = revision;
        setUnreadCountStatus(previous => previous === 'known' ? previous : 'loading');
        try {
            const count = await api.getUnreadNotificationCount(recoverReadFailure);
            if (generation !== generationRef.current || revision !== unreadCountRevision.current) return;
            setUnreadCount(count);
            setUnreadCountStatus('known');
            return count;
        } catch (e) {
            if (generation === generationRef.current && revision === unreadCountRevision.current) {
                setUnreadCountStatus('unavailable');
            }
        } finally {
            if (generation === generationRef.current && unreadPollInFlight.current === revision) unreadPollInFlight.current = null;
        }
    }, [isLoggedIn, ownerId]);
    const flushDeferredUnreadCount = useCallback(() => {
        if (recheckCountAfterRead.current && !pendingAllRead.current && !pendingRead.current.size) void fetchUnreadCount();
    }, [fetchUnreadCount]);

    // Fetch notifications
    const fetchNotifications = useCallback(async (pageNum: number, append = false) => {
        if (!isLoggedIn || notificationsRequestRef.current) return;
        const generation = generationRef.current;
        notificationsRequestRef.current = true;
        // A list response may describe an earlier state than a read action taken while it was loading.
        const readOverrides = new Map(notificationsRef.current
            .filter(notice => pendingRead.current.has(notice.id) || pendingAllRead.current && notice.read === true)
            .map(notice => [notice.id, notice.read]));
        readStateDuringRequest.current = readOverrides;
        setIsLoading(true);
        setError('');
        setLoadMoreError(false);
        setOlderNotice('');
        setOlderAddedIds(new Set());
        try {
            const streamVersionAtRequest = streamVersion.current;
            const pageSize = 20;
            const data = await api.getNotifications(pageNum, pageSize);
            if (generation !== generationRef.current) return;
            const rawPage: unknown = data?.currentPage;
            const reportedPage = typeof rawPage === 'string' && /^\d+$/.test(rawPage.trim()) ? Number(rawPage) : rawPage;
            if (!Array.isArray(data?.notifications) ||
                (rawPage != null && (!Number.isSafeInteger(reportedPage) || reportedPage !== pageNum))) {
                throw new Error('Unexpected notification list format or page number.');
            }
            const rawHasNext: unknown = data.hasNext;
            const flag = rawHasNext === true || rawHasNext === 'true' ? true
                : rawHasNext === false || rawHasNext === 'false' ? false : undefined;
            const rawTotal: unknown = data.totalElements;
            const total = typeof rawTotal === 'string' && /^\d+$/u.test(rawTotal.trim()) ? Number(rawTotal) : rawTotal;
            const hasNext = flag ?? (Number.isSafeInteger(data.totalPages) && data.totalPages >= 0
                ? pageNum + 1 < data.totalPages
                : typeof total === 'number' && Number.isSafeInteger(total) && (pageNum + 1) * pageSize < total);
            const readableBatch = data.notifications.filter(notice => notice && typeof notice.id === 'string' && notice.id.trim())
                .map(notice => readOverrides.has(notice.id) ? { ...notice, read: readOverrides.get(notice.id)! } : normalizeReadFlag(notice));
            if (data.notifications.length && !readableBatch.length) throw new Error('Notification records are unreadable.');
            const incomplete = readableBatch.length !== data.notifications.length;
            setListIncomplete(previous => incomplete || (append && previous));
            if (append) {
                const alreadyVisible = new Set(notificationsRef.current.map(notice => notice.id));
                const appendedIds = new Set(readableBatch
                    .filter(notice => !alreadyVisible.has(notice.id) && !streamedNotices.current.has(notice.id))
                    .map(notice => notice.id));
                setOlderAddedIds(appendedIds);
                if (readableBatch.length && readableBatch.every(notice => alreadyVisible.has(notice.id))) {
                    setOlderNotice(hasNext ? 'That page repeated notices already shown. You can keep loading older activity.' : 'No new notices were added. You’ve reached the end of the list.');
                }
                setNotifications(prev => {
                    const seen = new Set(prev.map(notification => notification.id));
                    const older = readableBatch.filter(notification => {
                        if (seen.has(notification.id)) return false;
                        seen.add(notification.id);
                        return true;
                    });
                    return [...prev, ...older];
                });
            } else {
                const returned = new Map(readableBatch.map(notification => [notification.id, notification]));
                const newer = [...streamedNotices.current.values()]
                    .filter(({ notice, version }) => {
                        const fetched = returned.get(notice.id);
                        return version > streamVersionAtRequest && (!fetched || isNewerNotice(notice, fetched));
                    })
                    .reverse();
                const updatedIds = new Set(newer.map(({ notice }) => notice.id));
                setNotifications(previous => [
                    ...newer.map(({ notice }) => {
                        const displayed = previous.find(item => item.id === notice.id);
                        return displayed && !isNewerNotice(notice, displayed) ? displayed : notice;
                    }),
                    ...readableBatch.filter(notice => !updatedIds.has(notice.id)),
                ]);
            }
            setHasMore(hasNext);
            setPage(pageNum);
        } catch (e) {
            if (generation === generationRef.current) {
                setLoadMoreError(append);
                setError('Notifications could not be loaded. Please try again.');
            }
        } finally {
            if (generation === generationRef.current) { notificationsRequestRef.current = false; readStateDuringRequest.current = null; setIsLoading(false); }
        }
    }, [isLoggedIn, ownerId]);

    // Initial load
    useEffect(() => {
        stateOwnerRef.current = identity;
        unreadPollInFlight.current = null; recheckCountAfterRead.current = false;
        streamedNotices.current.clear(); streamVersion.current = 0;
        notificationsRequestRef.current = false; readStateDuringRequest.current = null; pendingRead.current.clear(); pendingAllRead.current = false; setIsMarkingAllRead(false);
        newerDuringRead.current.clear(); newerDuringAllRead.current.clear(); readMutationVersions.current.clear();
        setLoadMoreError(false);
        setListIncomplete(false);
        setOlderNotice('');
        setOlderAddedIds(new Set());
        setNotifications([]); notificationsRef.current = []; setUnreadCount(0); setUnreadCountStatus('loading'); setPage(0); setHasMore(true); setToastNotification(null); setError('');
        if (isLoggedIn) {
            fetchUnreadCount();
            fetchNotifications(0);
        } else {
            setNotifications([]);
            setUnreadCount(0);
            setError('');
        }
    }, [isLoggedIn, ownerId, fetchUnreadCount, fetchNotifications]);

    // SSE connection
    useEffect(() => {
        if (!isLoggedIn) return;

        const generation = generationRef.current;
        let connectSSE: () => void;
        const reconnectController = createReconnectController(() => connectSSE(), 5000);

        connectSSE = () => {
            const url = api.getNotificationStreamUrl();
            const es = new EventSource(url);
            eventSourceRef.current = es;

            es.addEventListener('notification', (event) => {
                if (generation !== generationRef.current) return;
                try {
                    const notification = normalizeReadFlag(JSON.parse(event.data) as AppNotification);
                    if (typeof notification?.id !== 'string' || !notification.id.trim()) return;
                    const seen = streamedNotices.current;
                    const current = notificationsRef.current.find(item => item.id === notification.id) ?? seen.get(notification.id)?.notice;
                    // The server can reuse an ID when newer activity updates an existing notice.
                    // An equal or older timestamp is a replay, not another unread item.
                    if (current && !isNewerNotice(notification, current)) return;
                    if (current) {
                        readStateDuringRequest.current?.delete(notification.id);
                        if (pendingRead.current.has(notification.id)) newerDuringRead.current.add(notification.id);
                        if (pendingAllRead.current) newerDuringAllRead.current.add(notification.id);
                    }
                    seen.delete(notification.id);
                    seen.set(notification.id, { notice: notification, version: ++streamVersion.current });
                    if (seen.size > 500) {
                        const oldest = seen.keys().next().value;
                        if (oldest !== undefined) seen.delete(oldest);
                    }
                    const replaceNotice = (list: AppNotification[]) => [notification, ...list.filter(item => item.id !== notification.id)];
                    notificationsRef.current = replaceNotice(notificationsRef.current);
                    setNotifications(replaceNotice);
                    if ((current && typeof current.read !== 'boolean') || typeof notification.read !== 'boolean') {
                        if (current) void fetchUnreadCount();
                    } else {
                        const delta = Number(notification.read === false) - Number(current?.read === false);
                        if (delta) {
                            if (current) invalidatePollForRead();
                            setUnreadCount(prev => Math.max(0, prev + delta));
                            if (current) flushDeferredUnreadCount();
                        }
                    }
                    if (notification.read === false) setToastNotification(notification);
                } catch (e) {
                    // Silently fail
                }
            });

            es.addEventListener('unread-count', (event) => {
                if (generation !== generationRef.current) return;
                try {
                    const data = JSON.parse(event.data);
                    const count = api.readUnreadNotificationCount(data?.count);
                    if (count === null) return;
                    // A live total supersedes any count request already in flight.
                    unreadCountRevision.current += 1;
                    unreadPollInFlight.current = null;
                    setUnreadCount(count);
                    setUnreadCountStatus('known');
                    setError(previous => previous === 'Notifications could not be refreshed.' ? '' : previous);
                } catch (e) {
                    // Silently fail
                }
            });

            es.onerror = () => {
                es.close();
                if (eventSourceRef.current === es) eventSourceRef.current = null;
                reconnectController.schedule();
            };
        };

        connectSSE();

        return () => {
            reconnectController.dispose();
            if (eventSourceRef.current) {
                eventSourceRef.current.close();
                eventSourceRef.current = null;
            }
        };
    }, [isLoggedIn, ownerId, fetchUnreadCount, flushDeferredUnreadCount, invalidatePollForRead]);

    // Periodic unread count poll as fallback (every 60s)
    useEffect(() => {
        if (!isLoggedIn) return;
        const interval = setInterval(fetchUnreadCount, 60000);
        return () => clearInterval(interval);
    }, [isLoggedIn, ownerId, fetchUnreadCount]);

    const loadMore = useCallback(() => {
        if (!notificationsRequestRef.current && !isLoading && hasMore) {
            fetchNotifications(page + 1, true);
        }
    }, [isLoading, hasMore, page, fetchNotifications]);

    // A successful ID-based read can race a newer revision either way on
    // the server. Check only those rows, without resetting loaded pages.
    const reconcileChangedReadNotices = useCallback(async (ids: ReadonlySet<string>, generation: number) => {
        const allRevision = allReadMutationRevision.current;
        const versions = new Map([...ids].map(id => [id, readMutationVersions.current.get(id)]));
        try {
            const data = await api.getNotifications(0, 20);
            if (generation !== generationRef.current || allRevision !== allReadMutationRevision.current || !Array.isArray(data?.notifications)) return;
            const verified = new Map(data.notifications
                .filter(notice => notice && typeof notice.id === 'string' && ids.has(notice.id))
                .map(raw => normalizeReadFlag(raw))
                .filter(notice => typeof notice.read === 'boolean' && Number.isFinite(notificationTimestamp(notice.createdAt)))
                .map(notice => [notice.id, notice]));
            const updateReadFlags = (items: AppNotification[]) => items.map(notice => {
                const result = verified.get(notice.id);
                if (!result || allRevision !== allReadMutationRevision.current
                    || versions.get(notice.id) !== readMutationVersions.current.get(notice.id)
                    || isNewerNotice(notice, result)) return notice;
                return isNewerNotice(result, notice) ? result
                    : notice.read === result.read ? notice : { ...notice, read: result.read };
            });
            const updated = updateReadFlags(notificationsRef.current);
            if (readStateDuringRequest.current) {
                updated.forEach(notice => {
                    const result = verified.get(notice.id);
                    if (result && !isNewerNotice(notice, result)) readStateDuringRequest.current?.set(notice.id, notice.read);
                });
            }
            notificationsRef.current = updated;
            setNotifications(updateReadFlags);
        } catch {
            // If verification fails, retain the last live row rather than assume it was read.
        } finally {
            if (generation === generationRef.current) void fetchUnreadCount();
        }
    }, [fetchUnreadCount]);

    const markAsRead = useCallback(async (id: string) => {
        const original = notificationsRef.current.find(n => n.id === id && n.read === false);
        if (pendingAllRead.current || pendingRead.current.has(id) || !original) return;
        const generation = generationRef.current;
        pendingRead.current.add(id);
        readMutationVersions.current.set(id, (readMutationVersions.current.get(id) ?? 0) + 1);
        invalidatePollForRead();
        readStateDuringRequest.current?.set(id, true);
        setFailedReadNoticeId(null);
        setError(previous => previous === 'That notification could not be marked as read. Try again.' ? '' : previous);
        notificationsRef.current = notificationsRef.current.map(n => n.id === id ? { ...n, read: true } : n);
        setNotifications(notificationsRef.current);
        setUnreadCount(prev => Math.max(0, prev - 1));
        let readSucceeded = false;
        try {
            await api.markNotificationRead(id);
            readSucceeded = true;
        } catch (e) {
            if (generation !== generationRef.current) return;
            if (notificationsRef.current.some(notice => notice.id === id && isNewerNotice(notice, original))) {
                await fetchUnreadCount(true);
                return;
            }
            readStateDuringRequest.current?.set(id, false);
            setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: false } : n));
            setFailedReadNoticeId(id);
            setError('That notification could not be marked as read. Try again.');
            // A stream update may already have restored the total while the request was pending.
            await fetchUnreadCount(true);
        } finally {
            if (generation === generationRef.current) {
                pendingRead.current.delete(id);
                const changed = newerDuringRead.current.delete(id);
                if (changed && readSucceeded) void reconcileChangedReadNotices(new Set([id]), generation);
                else flushDeferredUnreadCount();
            }
        }
    }, [fetchUnreadCount, flushDeferredUnreadCount, invalidatePollForRead, reconcileChangedReadNotices]);

    const markAllAsRead = useCallback(async () => {
        if (pendingAllRead.current || pendingRead.current.size) return;
        const generation = generationRef.current;
        pendingAllRead.current = true;
        newerDuringAllRead.current.clear();
        allReadMutationRevision.current += 1;
        invalidatePollForRead();
        setIsMarkingAllRead(true);
        setError(previous => previous === 'Notifications could not be marked as read. Try again.' ? '' : previous);
        const originalStreamVersion = streamVersion.current;
        const listRequestOverlapped = notificationsRequestRef.current;
        const previousReadStatus = new Map(notificationsRef.current.map(n => [n.id, n]));
        previousReadStatus.forEach((_, id) => readStateDuringRequest.current?.set(id, true));
        notificationsRef.current = notificationsRef.current.map(n => ({ ...n, read: true }));
        setNotifications(notificationsRef.current);
        setUnreadCount(0);
        let readSucceeded = false;
        try {
            await api.markAllNotificationsRead();
            readSucceeded = true;
        } catch (e) {
            if (generation !== generationRef.current) return;
            const explicitlyRejected = e instanceof api.ApiError && e.status >= 400 && e.status < 500 && e.status !== 408;
            const remaining = await fetchUnreadCount(true);
            if (generation !== generationRef.current) return;
            // An interrupted response can still follow a completed update.
            // Trust a fresh zero only when no overlapping list or stream update
            // could mean some displayed rows refer to a different snapshot.
            if (!explicitlyRejected && remaining === 0 && originalStreamVersion === streamVersion.current
                && !listRequestOverlapped && !notificationsRequestRef.current) {
                readSucceeded = true;
                return;
            }
            previousReadStatus.forEach((before, id) => {
                if (!notificationsRef.current.some(n => n.id === id && isNewerNotice(n, before))) {
                    readStateDuringRequest.current?.set(id, before.read);
                }
            });
            setNotifications(prev => prev.map(n => {
                const before = previousReadStatus.get(n.id);
                return before && !isNewerNotice(n, before) ? { ...n, read: before.read } : n;
            }));
            setError('Notifications could not be marked as read. Try again.');
        } finally {
            if (generation === generationRef.current) {
                pendingAllRead.current = false;
                setIsMarkingAllRead(false);
                const changed = new Set(newerDuringAllRead.current);
                newerDuringAllRead.current.clear();
                if (changed.size && readSucceeded) void reconcileChangedReadNotices(changed, generation);
                else flushDeferredUnreadCount();
            }
        }
    }, [fetchUnreadCount, flushDeferredUnreadCount, invalidatePollForRead, reconcileChangedReadNotices]);

    const dismissToast = useCallback(() => {
        setToastNotification(null);
    }, []);

    const refresh = useCallback(() => {
        if (notificationsRequestRef.current) return;
        setError('');
        fetchNotifications(0);
        fetchUnreadCount();
    }, [fetchNotifications, fetchUnreadCount]);

    const belongsToAccount = stateOwnerRef.current === identity;
    return {
        notifications: belongsToAccount ? notifications : [],
        unreadCount: belongsToAccount ? unreadCount : 0,
        unreadCountStatus: belongsToAccount ? unreadCountStatus : 'loading',
        isLoading,
        error,
        failedReadNoticeId: belongsToAccount ? failedReadNoticeId : null,
        hasMore,
        loadMoreError: belongsToAccount && loadMoreError,
        listIncomplete: stateOwnerRef.current === identity && listIncomplete,
        olderNotice: stateOwnerRef.current === identity ? olderNotice : '',
        olderAddedIds: belongsToAccount ? olderAddedIds : new Set(),
        toastNotification: belongsToAccount ? toastNotification : null,
        loadMore,
        markAsRead,
        markAllAsRead,
        isMarkingAllRead: belongsToAccount && isMarkingAllRead,
        dismissToast,
        refresh,
    };
}
