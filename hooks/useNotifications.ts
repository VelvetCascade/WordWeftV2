
import { useState, useEffect, useCallback, useRef } from 'react';
import type { AppNotification } from '../types';
import * as api from '../api/client';
import { createReconnectController } from '../utils/runtimeLifecycle';

const normalizeReadFlag = (notice: AppNotification): AppNotification => {
    const value: unknown = notice?.read;
    return value === 'true' || value === 'false' ? { ...notice, read: value === 'true' } : notice;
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
            const count = await api.getUnreadNotificationCount();
            if (generation !== generationRef.current || revision !== unreadCountRevision.current) return;
            setUnreadCount(count);
            setUnreadCountStatus('known');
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
            const data = await api.getNotifications(pageNum, 20);
            if (generation !== generationRef.current) return;
            const rawPage: unknown = data?.currentPage;
            const reportedPage = typeof rawPage === 'string' && /^\d+$/.test(rawPage.trim()) ? Number(rawPage) : rawPage;
            if (!Array.isArray(data?.notifications) ||
                (rawPage != null && (!Number.isSafeInteger(reportedPage) || reportedPage !== pageNum))) {
                throw new Error('Unexpected notification list format or page number.');
            }
            const rawHasNext: unknown = data.hasNext;
            const hasNext = typeof rawHasNext === 'boolean' ? rawHasNext
                : rawHasNext === 'true' || rawHasNext !== 'false' && Number.isSafeInteger(data.totalPages) && pageNum + 1 < data.totalPages;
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
                const returned = new Set(readableBatch.map(notification => notification.id));
                const newer = [...streamedNotices.current.values()]
                    .filter(item => item.version > streamVersionAtRequest && !returned.has(item.notice.id))
                    .reverse();
                setNotifications(previous => [
                    ...newer.map(({ notice }) => previous.find(item => item.id === notice.id) ?? notice),
                    ...readableBatch,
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
                    if (seen.has(notification.id) || notificationsRef.current.some(item => item.id === notification.id)) return;
                    seen.set(notification.id, { notice: notification, version: ++streamVersion.current });
                    if (seen.size > 500) {
                        const oldest = seen.keys().next().value;
                        if (oldest !== undefined) seen.delete(oldest);
                    }
                    setNotifications(prev => [notification, ...prev]);
                    if (notification.read === false) {
                        setUnreadCount(prev => prev + 1);
                        setToastNotification(notification);
                    }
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
    }, [isLoggedIn, ownerId]);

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

    const markAsRead = useCallback(async (id: string) => {
        if (pendingAllRead.current || pendingRead.current.has(id) || !notificationsRef.current.some(n => n.id === id && n.read === false)) return;
        const generation = generationRef.current;
        pendingRead.current.add(id);
        invalidatePollForRead();
        readStateDuringRequest.current?.set(id, true);
        setFailedReadNoticeId(null);
        setError(previous => previous === 'That notification could not be marked as read. Try again.' ? '' : previous);
        notificationsRef.current = notificationsRef.current.map(n => n.id === id ? { ...n, read: true } : n);
        setNotifications(notificationsRef.current);
        setUnreadCount(prev => Math.max(0, prev - 1));
        try {
            await api.markNotificationRead(id);
        } catch (e) {
            if (generation !== generationRef.current) return;
            readStateDuringRequest.current?.set(id, false);
            setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: false } : n));
            setFailedReadNoticeId(id);
            setError('That notification could not be marked as read. Try again.');
            // A stream update may already have restored the total while the request was pending.
            await fetchUnreadCount(true);
        } finally {
            if (generation === generationRef.current) {
                pendingRead.current.delete(id);
                flushDeferredUnreadCount();
            }
        }
    }, [fetchUnreadCount, flushDeferredUnreadCount, invalidatePollForRead]);

    const markAllAsRead = useCallback(async () => {
        if (pendingAllRead.current || pendingRead.current.size) return;
        const generation = generationRef.current;
        pendingAllRead.current = true;
        invalidatePollForRead();
        setIsMarkingAllRead(true);
        setError(previous => previous === 'Notifications could not be marked as read. Try again.' ? '' : previous);
        const previousReadStatus = new Map(notificationsRef.current.map(n => [n.id, n.read]));
        previousReadStatus.forEach((_, id) => readStateDuringRequest.current?.set(id, true));
        notificationsRef.current = notificationsRef.current.map(n => ({ ...n, read: true }));
        setNotifications(notificationsRef.current);
        setUnreadCount(0);
        try {
            await api.markAllNotificationsRead();
        } catch (e) {
            if (generation !== generationRef.current) return;
            previousReadStatus.forEach((read, id) => readStateDuringRequest.current?.set(id, read));
            setNotifications(prev => prev.map(n => previousReadStatus.has(n.id) ? { ...n, read: previousReadStatus.get(n.id)! } : n));
            await fetchUnreadCount(true);
            if (generation === generationRef.current) setError('Notifications could not be marked as read. Try again.');
        } finally {
            if (generation === generationRef.current) {
                pendingAllRead.current = false;
                setIsMarkingAllRead(false);
                flushDeferredUnreadCount();
            }
        }
    }, [fetchUnreadCount, flushDeferredUnreadCount, invalidatePollForRead]);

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
