import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Bell, BookOpen, CheckCheck, MessageCircle, Reply, Settings, UserRound, X } from 'lucide-react';
import type { AppNotification, NavigateTo } from '../types';
import type { Page } from '../App';
import { communityNotificationPostTarget } from '../utils/community';
import { navigatePath, isNavigationLocked, restoreLockedNavigation } from '../utils/navigation';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import { ResilientImage } from './ResilientImage';
import { notificationDestinationExpected, notificationEntityId, futureNotificationTime, notificationCopy, readableNotificationText, notificationTimestamp, notificationCalendarDay, notificationFloatingDay, notificationCalendarMonth, notificationMonthLabel } from '../utils/notificationPresentation';
import '../styles/notifications-v2.css';

const getNotificationIcon = (rawType: unknown) => {
    const type = typeof rawType === 'string' ? rawType : '';
    if (type === 'NEW_FOLLOWER') return UserRound;
    if (type.includes('REPLY')) return Reply;
    if (type.includes('COMMENT')) return MessageCircle;
    if (type === 'SYSTEM_UPDATE') return Settings;
    if (type.includes('CHAPTER') || type.includes('STORY') || type === 'COMMUNITY_RELEASE') return BookOpen;
    return Bell;
};

const getTimeAgo = (date: Date, now: number): string => {
    const recordedTime = futureNotificationTime(date, now);
    if (recordedTime) return recordedTime;
    const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60000));
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes.toLocaleString()}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours.toLocaleString()}h ago`;
    const days = Math.floor(hours / 24);
    return days < 7 ? `${days.toLocaleString()}d ago` : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

const NoticeTime = ({ value, now }: { value: string; now: number }) => {
    const month = notificationCalendarMonth(value);
    if (month) return <time dateTime={month}>{notificationMonthLabel(month)}</time>;
    const timestamp = notificationTimestamp(value);
    if (!Number.isFinite(timestamp)) return <small className="v2-notification-date-unavailable">Date unavailable</small>;
    const date = new Date(timestamp);
    const floatingDay = notificationFloatingDay(value);
    const calendarDay = notificationCalendarDay(value) ?? floatingDay;
    if (calendarDay) return <time dateTime={calendarDay}>{date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })}{floatingDay && ' · Time zone unavailable'}</time>;
    const relative = getTimeAgo(date, now);
    const exact = date.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    return <time dateTime={date.toISOString()} title={exact}><span aria-hidden="true">{relative}</span><span className="sr-only">{relative}. Recorded at {exact}.</span></time>;
};

const getNotificationTarget = (notification: AppNotification): Page | null => {
    const communityTarget = communityNotificationPostTarget(notification);
    const entityId = notificationEntityId(notification.entityId);
    if (communityTarget) return communityTarget;
    switch (notification.type) {
        case 'NEW_FOLLOWER': {
            const authorId = entityId || notificationEntityId(notification.actorId);
            return authorId ? { name: 'author', authorId } : null;
        }
        case 'NEW_COMMENT':
        case 'COMMENT_REPLY':
        case 'AUTHOR_NEW_CHAPTER': {
            const bookId = notificationEntityId(notification.metadata?.bookId);
            if (!bookId) return null;
            const chapterId = notificationEntityId(notification.metadata?.chapterId) || (notification.entityType === 'CHAPTER' || notification.type === 'AUTHOR_NEW_CHAPTER' ? entityId : undefined);
            return chapterId ? { name: 'reader', bookId, chapterId, chapterIndex: -1 } : { name: 'book-details', bookId };
        }
        case 'AUTHOR_NEW_STORY':
        case 'BOOK_UPDATE': {
            const storyId = entityId || notificationEntityId(notification.metadata?.bookId);
            return storyId ? { name: 'book-details', bookId: storyId } : null;
        }
        default: return null;
    }
};

const readNotificationHref = (notification: AppNotification, target: Page | null): string | undefined => {
    if (!target) return;
    if (target.name === 'author' && target.authorId) return `/author/${encodeURIComponent(target.authorId)}`;
    if (target.name === 'community-post' && target.postId) return `/community/post/${encodeURIComponent(target.postId)}${target.commentFragment || ''}`;
    if (target.name === 'reader' && target.bookId && target.chapterId) {
        const chapter = `/book/${encodeURIComponent(target.bookId)}/chapter/${encodeURIComponent(target.chapterId)}`;
        if (notification.type === 'NEW_COMMENT' || notification.type === 'COMMENT_REPLY') {
            const params = new URLSearchParams({ discussion: 'all' });
            const commentId = notificationEntityId(notification.metadata?.commentId);
            if (commentId) params.set('comment', commentId);
            return `${chapter}?${params}`;
        }
        if (notification.type === 'AUTHOR_NEW_CHAPTER') return chapter;
    }
    if (target.name === 'book-details' && target.bookId) {
        return `/book/${encodeURIComponent(target.bookId)}`;
    }
};

interface NotificationBellProps {
    unreadCount: number;
    unreadCountStatus: 'loading' | 'known' | 'unavailable';
    notifications: AppNotification[];
    listIncomplete?: boolean;
    olderNotice?: string;
    onMarkRead: (id: string) => void;
    onMarkAllRead: () => void;
    isMarkingAllRead: boolean;
    onNavigate: NavigateTo;
    hasMore: boolean;
    onLoadMore: () => void;
    isLoading: boolean;
    error?: string;
    olderLoadError?: boolean;
    failedReadNoticeId?: string | null;
    onRetry?: () => void;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
    unreadCount, unreadCountStatus, notifications, listIncomplete, olderNotice, onMarkRead, onMarkAllRead, isMarkingAllRead, onNavigate,
    hasMore, onLoadMore, isLoading, error, olderLoadError, failedReadNoticeId, onRetry,
}) => {
    const [retryingFailedList, setRetryingFailedList] = useState<'all' | 'older' | null>(null);
    useEffect(() => { if (!isLoading) setRetryingFailedList(null); }, [isLoading]);
    const [blockedLink, setBlockedLink] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const [noticeNow, setNoticeNow] = useState(Date.now);
    useEffect(() => {
        if (!isOpen) return;
        const refreshClock = () => setNoticeNow(Date.now());
        refreshClock();
        const timer = window.setInterval(refreshClock, 30_000);
        window.addEventListener('focus', refreshClock);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', refreshClock);
        };
    }, [isOpen]);
    const [keepMarkAllResult, setKeepMarkAllResult] = useState(false);
    const visibleUnreadCount = notifications.filter(notification => notification.read === false).length;
    const presentedUnreadStatus = unreadCountStatus === 'known' && unreadCount < visibleUnreadCount ? 'unavailable' : unreadCountStatus;
    const confirmedUnreadCount = presentedUnreadStatus === 'known' ? unreadCount : 0;
    const hasKnownUnread = confirmedUnreadCount > 0 || visibleUnreadCount > 0;
    const canRefreshMissingUnread = !!onRetry && confirmedUnreadCount > 0 && notifications.length === 0 && !hasMore && !error;
    const unreadDescriptionId = useId();
    const formattedUnreadCount = confirmedUnreadCount.toLocaleString();
    const present = usePresence(isOpen);
    const dialogRef = useDialog(isOpen, () => setIsOpen(false));
    const backdropPress = useRef(false);
    const keyboardReadRow = useRef<string | null>(null);
    const keyboardRetry = useRef<HTMLButtonElement | null>(null);
    const previewHeading = useRef<HTMLHeadingElement>(null);
    const loadEarlierButton = useRef<HTMLButtonElement>(null);
    const keyboardLoad = useRef<{ trigger: HTMLButtonElement; lastId: string | null; previousIds: Set<string>; pending?: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        const requested = keyboardLoad.current;
        if (!isOpen) { keyboardLoad.current = null; return; }
        if (!requested) return;
        const active = document.activeElement;
        if (isLoading) {
            // The failing Retry button is removed when the earlier-page request starts.
            // Keep the keyboard on its loading replacement, not behind the dialog.
            const pending = loadEarlierButton.current;
            if (retryingFailedList === 'older' && pending && (active === requested.trigger || active === document.body)) {
                requested.pending = pending;
                pending.focus();
            }
            return;
        }
        keyboardLoad.current = null;
        if (active !== requested.trigger && active !== requested.pending && active !== document.body) return;
        const panel = dialogRef.current;
        if (error) {
            panel?.querySelector<HTMLElement>('[data-notice-retry]')?.focus();
            return;
        }
        const rows = Array.from(panel?.querySelectorAll<HTMLElement>('[data-notice-row]') ?? []);
        const lastIndex = rows.findIndex(row => row.dataset.noticeRow === requested.lastId);
        const firstOlder = (lastIndex < 0 ? rows : rows.slice(lastIndex + 1))
            .find(row => !requested.previousIds.has(row.dataset.noticeRow ?? ''));
        (firstOlder ?? (hasMore ? requested.trigger : panel?.querySelector<HTMLElement>('.v2-notifications-footer')))?.focus();
    }, [dialogRef, error, hasMore, isLoading, isOpen, notifications, retryingFailedList]);
    useLayoutEffect(() => {
        const trigger = keyboardRetry.current;
        if (!isOpen) { keyboardRetry.current = null; return; }
        if (!trigger || isLoading) return;
        keyboardRetry.current = null;
        if (document.activeElement !== document.body && document.activeElement !== trigger && document.activeElement !== previewHeading.current) return;
        if (!error && trigger.isConnected && ((listIncomplete && trigger.hasAttribute('data-notice-retry-partial'))
            || trigger.hasAttribute('data-notice-refresh-empty'))) {
            if (document.activeElement !== trigger) trigger.focus();
            return;
        }
        dialogRef.current?.querySelector<HTMLElement>(error ? '[data-notice-retry]' : '[data-notice-row], [data-notice-empty]')?.focus();
    }, [dialogRef, error, isLoading, isOpen, listIncomplete, notifications]);
    useLayoutEffect(() => {
        const id = keyboardReadRow.current;
        if (!isOpen) { keyboardReadRow.current = null; return; }
        if (!id || document.activeElement !== document.body) return;
        const row = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('[data-notice-row]') ?? [])
            .find(element => element.dataset.noticeRow === id);
        row?.focus({ preventScroll: true });
    }, [dialogRef, isOpen, notifications]);
    useEffect(() => {
        const close = () => setIsOpen(false);
        window.addEventListener('wordweft:navigate', close);
        window.addEventListener('popstate', close);
        return () => {
            window.removeEventListener('wordweft:navigate', close);
            window.removeEventListener('popstate', close);
        };
    }, []);

    const retrySingleRead = error === 'That notification could not be marked as read. Try again.' &&
        notifications.some(notice => notice.id === failedReadNoticeId && notice.read === false) ? failedReadNoticeId : null;
    useLayoutEffect(() => {
        if (!isOpen || !retrySingleRead || keyboardReadRow.current !== retrySingleRead) return;
        const active = document.activeElement;
        if (active !== document.body && (!(active instanceof HTMLElement) || active.dataset.noticeRow !== retrySingleRead)) return;
        const retry = dialogRef.current?.querySelector<HTMLElement>('[data-notice-retry]');
        retry?.focus({ preventScroll: true });
        retry?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }, [dialogRef, isOpen, retrySingleRead]);
    const retryAllRead = error === 'Notifications could not be marked as read. Try again.' && hasKnownUnread;
    const retryAlert = error && <div className={`v2-notifications-error${retryAllRead ? " flex-wrap" : ""}`} role="alert"><p id="notification-preview-retry-error">{olderLoadError ? 'Couldn’t load earlier activity.' : retryAllRead ? 'WordWeft couldn’t confirm that all notifications were marked as read.' : error}</p>{(onRetry || retrySingleRead) && <button type="button" aria-describedby="notification-preview-retry-error" aria-label={olderLoadError ? "Retry loading earlier notifications" : undefined} data-notice-retry onClick={event => {
        if (retrySingleRead) {
            if (event.detail === 0 && document.activeElement === event.currentTarget) keyboardReadRow.current = retrySingleRead;
            onMarkRead(retrySingleRead);
            return;
        }
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
            if (olderLoadError) {
                keyboardLoad.current = {
                    trigger: event.currentTarget,
                    lastId: notifications.at(-1)?.id ?? null,
                    previousIds: new Set(notifications.map(item => item.id)),
                };
            } else {
                keyboardRetry.current = event.currentTarget;
                previewHeading.current?.focus({ preventScroll: true });
            }
        }
        setRetryingFailedList(olderLoadError ? 'older' : 'all');
        onRetry?.();
    }} disabled={isLoading}>{olderLoadError ? 'Retry' : retrySingleRead ? 'Retry marking as read' : retryAllRead ? 'Check latest notifications' : 'Reload notifications'}</button>}
        {retryAllRead && <div className="w-full min-w-0 basis-full">
            <p id="notification-preview-mark-all-scope">Marking all includes unread notifications that arrived after your last attempt.</p>
            <button type="button" aria-describedby="notification-preview-mark-all-scope" disabled={isLoading || isMarkingAllRead} onClick={event => {
                if (isMarkingAllRead || isLoading || !hasKnownUnread) return;
                if (event.detail === 0 && document.activeElement === event.currentTarget) {
                    setKeepMarkAllResult(true);
                    dialogRef.current?.querySelector<HTMLButtonElement>('[data-notification-preview-mark-all]')?.focus();
                }
                onMarkAllRead();
            }}>Mark all currently unread</button>
        </div>}
    </div>;

    return <>
        <button className="v2-icon-button v2-notifications-trigger" onClick={() => { setKeepMarkAllResult(false); setBlockedLink(""); setIsOpen(true); }}
            aria-label="Notifications" aria-haspopup="dialog" aria-expanded={isOpen} aria-controls={isOpen ? 'notification-preview' : undefined} aria-describedby={hasKnownUnread ? unreadDescriptionId : undefined}>
            <Bell size={20} aria-hidden="true" />
            {hasKnownUnread && <span className="v2-notifications-badge" aria-hidden="true">{presentedUnreadStatus !== 'known' || !confirmedUnreadCount ? '•' : confirmedUnreadCount > 99 ? `${(99).toLocaleString()}+` : formattedUnreadCount}</span>}
            {hasKnownUnread && <span id={unreadDescriptionId} className="sr-only">{confirmedUnreadCount ? `${formattedUnreadCount} unread ${confirmedUnreadCount === 1 ? 'notification' : 'notifications'}` : 'Unread notifications'}</span>}
        </button>
        {present && createPortal(
            <div className="v2-notifications-scrim ww-presence" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined}
                onPointerDown={event => { backdropPress.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget; }}
                onPointerUp={event => {
                    if (event.target !== event.currentTarget || document.elementFromPoint(event.clientX, event.clientY) !== event.currentTarget) {
                        backdropPress.current = false;
                    }
                }}
                onPointerCancel={() => { backdropPress.current = false; }}
                onClick={event => {
                    const dismiss = backdropPress.current && event.target === event.currentTarget;
                    backdropPress.current = false;
                    if (dismiss) setIsOpen(false);
                }}>
                <div id="notification-preview" ref={dialogRef} className="v2-notifications-panel" role="dialog" aria-modal="true" aria-label="Notification preview" tabIndex={-1}
                    onPointerDownCapture={() => { keyboardReadRow.current = null; }}
                    onFocusCapture={event => {
                        if ((event.target as HTMLElement).closest('[data-notice-row]')?.getAttribute('data-notice-row') !== keyboardReadRow.current) keyboardReadRow.current = null;
                    }}>
                    <header className="v2-notifications-heading">
                        <div><small>YOUR READING & WRITING</small><h2 ref={previewHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Notifications</h2></div>
                        <button className="v2-icon-button" aria-label="Close notifications" onClick={() => setIsOpen(false)}><X size={20} /></button>
                    </header>
                    {(hasKnownUnread || isMarkingAllRead || presentedUnreadStatus !== 'known' || keepMarkAllResult) && <div className="v2-notifications-tools"><span role={isMarkingAllRead || presentedUnreadStatus !== 'known' || keepMarkAllResult ? 'status' : undefined}>{isMarkingAllRead ? 'Updating notifications…' : presentedUnreadStatus === 'unavailable' ? 'Unread total unavailable' : unreadCountStatus === 'loading' ? 'Checking unread total…' : confirmedUnreadCount ? `${formattedUnreadCount} unread` : hasKnownUnread ? 'Unread notifications' : 'No unread notifications'}</span>{(hasKnownUnread || isMarkingAllRead || keepMarkAllResult) && <button type="button" data-notification-preview-mark-all aria-disabled={isLoading || isMarkingAllRead || !hasKnownUnread || undefined} aria-busy={isMarkingAllRead || undefined} tabIndex={!hasKnownUnread && !isMarkingAllRead ? -1 : 0} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:cursor-default aria-disabled:opacity-75" onClick={event => {
                        if (isLoading || isMarkingAllRead || !hasKnownUnread) return;
                        if (event.detail === 0 && document.activeElement === event.currentTarget) setKeepMarkAllResult(true);
                        onMarkAllRead();
                    }}><CheckCheck size={17} aria-hidden="true" />{isMarkingAllRead ? 'Marking as read…' : hasKnownUnread ? 'Mark all read' : unreadCountStatus === 'known' ? 'All read' : 'Read status unavailable'}</button>}</div>}
                    {retryingFailedList === 'older' && isLoading && <p className="v2-notifications-error" role="status">Loading earlier notifications…</p>}
                    {blockedLink && <p className="v2-notifications-error" role="status">{blockedLink}</p>}
                    {retryingFailedList === 'all' && isLoading && <span className="sr-only" role="status">Reloading notification preview…</span>}
                    <div className="v2-notifications-list focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2" aria-busy={isLoading}
                        role={notifications.length ? 'region' : undefined} aria-label={notifications.length ? 'Recent notifications' : undefined}
                        tabIndex={notifications.length ? 0 : undefined} onFocus={event => {
                            if (event.target !== event.currentTarget || event.currentTarget.contains(event.relatedTarget)) return;
                            const panel = dialogRef.current;
                            // In a short window the outer preview scrolls, rather than this list.
                            if (panel && panel.scrollHeight > panel.clientHeight) {
                                const titleBar = previewHeading.current?.closest('header');
                                const top = panel.getBoundingClientRect().top + panel.clientTop;
                                const visibleTop = Math.max(top, titleBar?.getBoundingClientRect().bottom ?? top);
                                panel.scrollTop += event.currentTarget.getBoundingClientRect().top - visibleTop;
                            }
                        }}>
                        {!olderLoadError && !retrySingleRead && retryAlert}
                        {retryingFailedList === 'all' && isLoading && <p className="v2-notifications-error" aria-hidden="true">Reloading notification preview…</p>}
                        {listIncomplete && notifications.length > 0 && !error && <div className="v2-notifications-error v2-notifications-partial"><p id="notification-preview-partial" role="status">{isLoading ? 'Retrying missing notifications…' : 'Some notifications couldn’t be shown. The available notices are below.'}</p>{onRetry && <button type="button" data-notice-retry-partial aria-describedby="notification-preview-partial" aria-disabled={isLoading || undefined} aria-busy={isLoading || undefined} onClick={event => {
                            if (isLoading) return;
                            keyboardRetry.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                            onRetry();
                        }}>Retry missing notifications</button>}</div>}
                        {notifications.map(notification => {
                            const Icon = getNotificationIcon(notification.type);
                            const copy = notificationCopy(notification);
                            const storyTitle = notification.type === 'AUTHOR_NEW_CHAPTER' ? readableNotificationText(notification.metadata?.bookTitle) : '';
                            const target = getNotificationTarget(notification);
                            const unread = notification.read === false;
                            const readUnknown = notification.read !== true && !unread;
                            const actionable = unread || !!target;
                            const notificationHref = readNotificationHref(notification, target);
                            const Row = notificationHref ? 'a' : actionable ? 'button' : 'div';
                            return <React.Fragment key={notification.id}><Row href={notificationHref} className={`v2-notification-item ww-arrive-quiet focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 ${unread ? 'is-unread' : ''}`} data-notice-row={notification.id} tabIndex={actionable ? undefined : -1} onClick={actionable ? event => {
                                if (notificationHref) {
                                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
                                    event.preventDefault();
                                }
                                if (target && isNavigationLocked()) {
                                    restoreLockedNavigation();
                                    setBlockedLink('Save your changes before opening this notification.');
                                    return;
                                }
                                if (unread) {
                                    if (!target && event.detail === 0 && document.activeElement === event.currentTarget) keyboardReadRow.current = notification.id;
                                    onMarkRead(notification.id);
                                }
                                if (target) {
                                    setIsOpen(false);
                                    if (notificationHref && target.name === 'reader' && (notification.type === 'NEW_COMMENT' || notification.type === 'COMMENT_REPLY')) {
                                        navigatePath(notificationHref);
                                    } else onNavigate(target);
                                }
                            } : undefined}>
                                {notification.metadata?.actorAvatar ? <ResilientImage src={notification.metadata.actorAvatar} alt="" aria-hidden="true" fallbackLabel={copy.actor || 'Reader'} className="v2-notification-avatar" /> : <span className="v2-notification-icon"><Icon size={19} /></span>}
                                <span className="v2-notification-copy"><span dir={copy.actor ? undefined : "auto"}>{copy.actor && <strong><bdi dir="auto">{copy.actor}</bdi> </strong>}{copy.actor ? <bdi dir="auto">{copy.message}</bdi> : copy.message}</span>{storyTitle && <small className="mt-1 block text-xs text-[var(--ww-ink)]">Story: <bdi dir="auto" className="font-semibold">{storyTitle}</bdi></small>}<NoticeTime value={notification.createdAt} now={noticeNow} />{unread && <small className="mt-1 block text-xs font-semibold text-[var(--ww-ink)]">Unread</small>}{readUnknown && <small className="v2-notification-date-unavailable">Read status unavailable</small>}{unread && !target && <small className="mt-1 block font-semibold underline underline-offset-2">Mark as read</small>}{!target && notificationDestinationExpected(notification.type) && <small className="v2-notification-date-unavailable">Destination unavailable</small>}</span>
                                {unread && <span className="v2-notification-unread" aria-hidden="true" />}
                            </Row>{retrySingleRead === notification.id && retryAlert}</React.Fragment>;
                        })}
                        {notifications.length === 0 && !error && <div className="v2-notifications-empty"><Bell size={28} /><h3 tabIndex={-1} data-notice-empty className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{isLoading ? 'Loading your updates…' : listIncomplete ? 'Notifications couldn’t be shown.' : hasMore ? 'No notifications in this batch.' : hasKnownUnread ? 'Unread notifications aren’t shown here.' : presentedUnreadStatus !== 'known' ? 'No notifications are shown.' : 'You’re all caught up.'}</h3><p id={canRefreshMissingUnread ? 'notification-preview-empty-refresh' : undefined} role={canRefreshMissingUnread && isLoading ? 'status' : undefined}>{isLoading ? canRefreshMissingUnread ? 'Refreshing notification preview…' : 'Your notifications will appear here.' : hasMore ? 'Older activity is still available.' : canRefreshMissingUnread ? 'Refresh this preview to check for your latest notifications.' : listIncomplete || hasKnownUnread || presentedUnreadStatus !== 'known' ? 'Open all notifications to check again.' : 'New chapters, conversations, and followers will appear here.'}</p>
                            {canRefreshMissingUnread && <button type="button" data-notice-refresh-empty aria-describedby="notification-preview-empty-refresh"
                                aria-disabled={isLoading || undefined} aria-busy={isLoading || undefined}
                                className="min-h-11 rounded-md px-3 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                                onClick={event => {
                                    if (isLoading) return;
                                    if (event.detail === 0 && document.activeElement === event.currentTarget) keyboardRetry.current = event.currentTarget;
                                    onRetry?.();
                                }}>{isLoading ? 'Refreshing preview…' : 'Refresh preview'}</button>}
                        </div>}
                        {olderNotice && <p className="v2-notifications-empty" role="status">{olderNotice}</p>}
                        {olderLoadError && !retrySingleRead && retryAlert}
                        {hasMore && (notifications.length > 0 || !isLoading) && !error && <button type="button" ref={loadEarlierButton} className="v2-notifications-load focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 aria-disabled:cursor-wait aria-disabled:opacity-50" aria-disabled={isLoading || undefined} aria-busy={isLoading || undefined} onClick={event => {
                            if (isLoading) return;
                            const last = notifications[notifications.length - 1];
                            keyboardLoad.current = event.detail === 0 ? { trigger: event.currentTarget, lastId: last?.id ?? null, previousIds: new Set(notifications.map(item => item.id)) } : null;
                            onLoadMore();
                        }}>{isLoading ? 'Loading…' : 'Load earlier notifications'}</button>}
                    </div>
                    <a href="/notifications" className="v2-notifications-footer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2" onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        if (isNavigationLocked()) {
                            restoreLockedNavigation();
                            setBlockedLink('Save your changes before opening all notifications.');
                            return;
                        }
                        setIsOpen(false);
                        onNavigate({ name: 'notifications' });
                    }}>View all notifications <ArrowRight size={17} aria-hidden="true" /></a>
                </div>
            </div>, document.querySelector('.ww-app') || document.body
        )}
    </>;
};
