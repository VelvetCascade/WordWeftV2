import { normalizeDecimalDigits } from '../utils/chapterSearchNumber';
import { useReleaseClock } from '../hooks/useReleaseClock';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { Bell, BookOpen, MessageCircle, CornerDownRight, UserPlus, Settings2, CheckCheck } from 'lucide-react';
import '../styles/account-v2.css';
import React, { useLayoutEffect, useState, useEffect, useCallback, useRef } from 'react';
import type { AppNotification, User, NavigateTo, NotificationPreferences } from '../types';
import type { Page } from '../App';
import { communityNotificationPostTarget } from '../utils/community';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { ResilientImage } from '../components/ResilientImage';
import { notificationDestinationExpected, notificationEntityId, futureNotificationTime, notificationCopy, readableNotificationText, groupNotificationDays, notificationAction, notificationTimestamp, notificationCalendarDay, notificationFloatingDay, notificationCalendarMonth, notificationMonthLabel } from '../utils/notificationPresentation';
import { ReturnNavigation } from '../components/ReturnNavigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';

interface NotificationsPageProps {
    currentUser: User | null;
    onPreferencesChange?: (preferences: NotificationPreferences) => void;
    navigateTo: NavigateTo;
    onLogout: () => void;
    notifications: AppNotification[];
    onMarkRead: (id: string) => void;
    onMarkAllRead: () => void;
    isMarkingAllRead: boolean;
    unreadCount: number;
    unreadCountStatus: 'loading' | 'known' | 'unavailable';
    hasMore: boolean;
    loadMoreError: boolean;
    listIncomplete?: boolean;
    olderNotice?: string;
    olderAddedIds: ReadonlySet<string>;
    onLoadMore: () => void;
    isLoading: boolean;
    error: string;
    failedReadNoticeId?: string | null;
    onRetry: () => void;
}

const notificationDisplayCopy = (notice: AppNotification) => {
    const { actor, message } = notificationCopy(notice);
    return {
        actor,
        message,
        bookTitle: readableNotificationText(notice.metadata?.bookTitle),
    };
};

const NOTIFICATION_QUERY_LIMIT = 200;
const notificationPreferenceKeys: Array<keyof NotificationPreferences> = ['follows', 'comments', 'storyUpdates', 'systemAnnouncements'];
const completeNotificationPreferences = (value: NotificationPreferences | undefined): value is NotificationPreferences =>
    !!value && notificationPreferenceKeys.every(key => typeof value[key] === 'boolean');
const FILTER_TABS = [
    { key: 'ALL', label: 'All' },
    { key: 'UNREAD', label: 'Unread' },
    { key: 'SOCIAL', label: 'Social' },
    { key: 'COMMUNITY', label: 'Community' },
    { key: 'STORIES', label: 'Stories' },
    { key: 'SYSTEM', label: 'System' },
];

// Match width and decimal-digit variants while keeping meaningful accents outside Latin lettering.
const normalizeNotificationSearch = (value: string) => normalizeDecimalDigits(value.normalize('NFKC'))
    .toLocaleLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/ς/gu, 'σ').replace(/[‘’]/g, "'").replace(/[“”]/gu, '"').replace(/[‐‑‒–—−]/gu, '-');

const restoreNotificationView = (userId: string | undefined) => {
    const saved = userId ? readHistoryState().wordWeftNotificationView : null;
    const isOwnView = saved?.userId === userId && Boolean(userId);
    return {
        userId,
        filter: isOwnView && FILTER_TABS.some(tab => tab.key === saved.filter) ? String(saved.filter) : 'ALL',
        query: isOwnView && typeof saved.query === 'string' ? saved.query : '',
        settingsOpen: isOwnView && saved.settingsOpen === true,
    };
};

const getNotificationIcon = (rawType: unknown): React.ReactNode => {
    const type = typeof rawType === 'string' ? rawType : '';
    const Icon = type.includes('REPLY') ? CornerDownRight : type.includes('COMMENT') ? MessageCircle : type === 'NEW_FOLLOWER' ? UserPlus : type.includes('CHAPTER') || type.includes('STORY') || type.includes('RELEASE') ? BookOpen : type === 'SYSTEM_UPDATE' ? Settings2 : Bell;
    return <Icon size={19} strokeWidth={1.6} aria-hidden="true" />;
};

const getTimeAgo = (date: Date, now: number): string => {
    const recordedTime = futureNotificationTime(date, now);
    if (recordedTime) return preciseNotificationTime(date);
    const diffMs = now - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'just now';
    if (diffMins < 60) return `${diffMins.toLocaleString()}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours.toLocaleString()}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays.toLocaleString()}d ago`;
    return preciseNotificationTime(date);
};

function nextNotificationTimeLabel(value: unknown, now: number) {
    if (notificationCalendarMonth(value) || notificationCalendarDay(value) || notificationFloatingDay(value)) return Infinity;
    const timestamp = notificationTimestamp(value);
    if (!Number.isFinite(timestamp)) return Infinity;
    const minute = 60_000, hour = 60 * minute, day = 24 * hour;
    const age = now - timestamp;
    if (age < -minute) return timestamp - minute;
    if (age >= 7 * day) return Infinity;
    const step = age < hour ? minute : age < day ? hour : day;
    return timestamp + Math.max(1, Math.floor(age / step) + 1) * step;
}

const readableNotificationDay = (label: string, value: string | undefined, clock: number) => {
    if (notificationCalendarMonth(value) || notificationCalendarDay(value) || notificationFloatingDay(value)) return label;
    const date = new Date(notificationTimestamp(value));
    if (!Number.isFinite(date.getTime())) return label;
    const activeDay = date.toDateString();
    const now = new Date(clock);
    if (activeDay === now.toDateString()) return `Today · ${label}`;
    now.setDate(now.getDate() - 1);
    return activeDay === now.toDateString() ? `Yesterday · ${label}` : label;
};

const preciseNotificationTime = (date: Date) => date.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

const NotificationTimestamp = ({ value, clock }: { value: unknown; clock: number }) => {
    const className = 'ww-notification-time font-sans text-xs font-medium text-gray-400 dark:text-gray-500 mt-1.5 block';
    const month = notificationCalendarMonth(value);
    if (month) return <time className={className} data-notification-timestamp dateTime={month}>{notificationMonthLabel(month)}</time>;
    const timestamp = notificationTimestamp(value);
    if (!Number.isFinite(timestamp)) return <span className={className} data-notification-timestamp>Date unavailable</span>;
    const date = new Date(timestamp);
    const floatingDay = notificationFloatingDay(value);
    const calendarDay = notificationCalendarDay(value) ?? floatingDay;
    if (calendarDay) return <time className={className} data-notification-timestamp dateTime={calendarDay}>{date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })}{floatingDay && ' · Time zone unavailable'}</time>;
    const precise = preciseNotificationTime(date);
    const displayed = getTimeAgo(date, clock);
    return <time className={className} data-notification-timestamp dateTime={date.toISOString()} title={precise}>{displayed === precise ? displayed : <>
        <span aria-hidden="true">{displayed}<span className="ww-notification-touch-clock"> · {date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span></span><span className="sr-only">{displayed}. Recorded at {precise}.</span>
    </>}</time>;
};

const getTypeCategory = (rawType: unknown): string | null => {
    const type = typeof rawType === 'string' ? rawType : '';
    if (type.startsWith('COMMUNITY_')) return 'COMMUNITY';
    if (['NEW_FOLLOWER', 'NEW_COMMENT', 'COMMENT_REPLY'].includes(type)) return 'SOCIAL';
    if (['AUTHOR_NEW_CHAPTER', 'AUTHOR_NEW_STORY', 'BOOK_UPDATE'].includes(type)) return 'STORIES';
    return type === 'SYSTEM_UPDATE' || type === 'CONTENT_REPORT_NOTICE' ? 'SYSTEM' : null;
};

const getNotificationTarget = (n: AppNotification): Page | null => {
    const communityTarget = communityNotificationPostTarget(n);
    const entityId = notificationEntityId(n.entityId);
    if (communityTarget) return communityTarget;
    switch (n.type) {
        case 'NEW_FOLLOWER': {
            const authorId = entityId || notificationEntityId(n.actorId);
            return authorId ? { name: 'author', authorId } : null;
        }
        case 'NEW_COMMENT':
        case 'COMMENT_REPLY':
        case 'AUTHOR_NEW_CHAPTER': {
            const bookId = notificationEntityId(n.metadata?.bookId);
            if (!bookId) return null;
            const chapterId = notificationEntityId(n.metadata?.chapterId) || (n.entityType === 'CHAPTER' || n.type === 'AUTHOR_NEW_CHAPTER' ? entityId : undefined);
            return chapterId ? { name: 'reader', bookId, chapterId, chapterIndex: -1 } : { name: 'book-details', bookId };
        }
        case 'AUTHOR_NEW_STORY':
        case 'BOOK_UPDATE': {
            const storyId = entityId || notificationEntityId(n.metadata?.bookId);
            return storyId ? { name: 'book-details', bookId: storyId } : null;
        }
        default:
            return null;
    }
};

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
    currentUser, onPreferencesChange, navigateTo, onLogout, notifications, onMarkRead,
    onMarkAllRead, isMarkingAllRead, unreadCount, unreadCountStatus, hasMore, loadMoreError, listIncomplete, olderNotice, olderAddedIds, onLoadMore, isLoading, error, failedReadNoticeId, onRetry,
}) => {
    const now = Date.now();
    const nextLocalDay = new Date(now);
    nextLocalDay.setHours(24, 0, 0, 0);
    // One timer serves both relative row labels and the local-day section headings.
    const nextClockChange = notifications.reduce((earliest, notice) =>
        Math.min(earliest, nextNotificationTimeLabel(notice.createdAt, now)), nextLocalDay.getTime());
    const dayClock = useReleaseClock(notifications.length ? nextClockChange : NaN);
    const viewerId = currentUser?.id;
    const retrySingleRead = error === 'That notification could not be marked as read. Try again.' ? failedReadNoticeId : null;
    const retryAllRead = error === 'Notifications could not be marked as read. Try again.';
    const [view, setView] = useState(() => restoreNotificationView(viewerId));
    const currentView = view.userId === viewerId ? view : restoreNotificationView(viewerId);
    const { filter: activeFilter, query: searchQuery } = currentView;
    const [pasteWarningViewer, setPasteWarningViewer] = useState<string | null>(null);
    const pasteWarning = Boolean(viewerId) && pasteWarningViewer === viewerId;
    const [composingSearch, setComposingSearch] = useState<{ viewerId: string | undefined; text: string } | null>(null);
    const composingCurrentSearch = composingSearch?.viewerId === viewerId ? composingSearch : null;
    const setActiveFilter = (filter: string) => setView(previous => ({
        ...(previous.userId === viewerId ? previous : restoreNotificationView(viewerId)), filter,
    }));
    const setSearchQuery = (query: string) => {
        setPasteWarningViewer(null);
        setView(previous => ({
            ...(previous.userId === viewerId ? previous : restoreNotificationView(viewerId)), query,
        }));
    };
    useEffect(() => {
        if (view.userId !== viewerId) {
            setComposingSearch(null);
            setView(restoreNotificationView(viewerId));
            return;
        }
        if (viewerId && window.location.pathname === '/notifications') {
            updateHistoryState({ wordWeftNotificationView: view });
        }
    }, [viewerId, view]);
    const [verticalFilters, setVerticalFilters] = useState(() => window.matchMedia('(min-width: 1000px)').matches);
    useEffect(() => {
        const query = window.matchMedia('(min-width: 1000px)');
        const sync = () => setVerticalFilters(query.matches);
        query.addEventListener('change', sync);
        return () => query.removeEventListener('change', sync);
    }, []);
    const { trackEvent } = useAnalytics();
    const notificationSearch = useRef<HTMLInputElement>(null);
    const notificationPasteNotice = useRef<HTMLParagraphElement>(null);
    const notificationsMain = useRef<HTMLDivElement>(null);
    const olderRecovery = useRef<HTMLDivElement>(null);
    const olderListStatus = useRef<HTMLParagraphElement>(null);
    const [olderPageScope, setOlderPageScope] = useState<{ viewer: typeof viewerId; filter: string; query: string } | null>(null);
    const keyboardLoad = useRef<{ previousIds: Set<string>; trigger: HTMLButtonElement; filter: string; query: string; refresh?: boolean; waitUnreadTotal?: boolean } | null>(null);
    const allFilter = useRef<HTMLButtonElement>(null);
    const revealAllActivity = () => {
        setActiveFilter('ALL');
        const tab = allFilter.current;
        if (!tab) return;
        tab.focus({ preventScroll: true });
        requestAnimationFrame(() => {
            if (document.activeElement === tab) tab.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        });
    };
    const unreadFilter = useRef<HTMLButtonElement>(null);
    const showSettings = currentView.settingsOpen;
    const setShowSettings = (settingsOpen: boolean) => setView(previous => ({
        ...(previous.userId === viewerId ? previous : restoreNotificationView(viewerId)), settingsOpen,
    }));
    const preferencesToggle = useRef<HTMLButtonElement>(null);
    const preferencesHeading = useRef<HTMLHeadingElement>(null);
    const keyboardPreferencesOpen = useRef(false);
    useLayoutEffect(() => {
        const shouldFocus = showSettings && keyboardPreferencesOpen.current;
        keyboardPreferencesOpen.current = false;
        const heading = preferencesHeading.current;
        if (!shouldFocus || !heading) return;
        heading.focus({ preventScroll: true });
        const frame = requestAnimationFrame(() => {
            if (document.activeElement === heading) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [showSettings]);
    const [preferences, setPreferences] = useState<NotificationPreferences>({
        follows: true, comments: true, storyUpdates: true, systemAnnouncements: true,
    });
    const prefViewer = useRef(viewerId);
    prefViewer.current = viewerId;
    const [invalidPreferences, setInvalidPreferences] = useState(() => !!currentUser && !completeNotificationPreferences(currentUser.notificationPreferences));
    const [checkingPreferences, setCheckingPreferences] = useState(false);
    const [preferenceCheckFailed, setPreferenceCheckFailed] = useState(false);
    const pendingPreferenceRequest = useRef(false);
    const [pendingPreference, setPendingPreference] = useState<keyof NotificationPreferences | null>(null);
    const [preferenceError, setPreferenceError] = useState<{ key: keyof NotificationPreferences; message: string; detail?: string; settingsUncertain?: boolean } | null>(null);
    const [preferenceReceipt, setPreferenceReceipt] = useState<{ key: keyof NotificationPreferences; viewerId: typeof viewerId } | null>(null);
    const [checkedPreference, setCheckedPreference] = useState<{ key: keyof NotificationPreferences; viewerId: typeof viewerId } | null>(null);
    const preferenceChangeTrigger = useRef<{ element: HTMLButtonElement; key: keyof NotificationPreferences; viewerId: typeof viewerId } | null>(null);
    useLayoutEffect(() => {
        const trigger = preferenceChangeTrigger.current;
        if (!trigger || trigger.viewerId !== viewerId || !preferenceError || trigger.key !== preferenceError.key) return;
        preferenceChangeTrigger.current = null;
        revealPlanningFieldFeedback(trigger.element, `notification-pref-error-${trigger.key}`);
    }, [preferenceError, viewerId]);

    // Load preferences from user
    useEffect(() => {
        if (currentUser) {
            const userPrefs = currentUser.notificationPreferences;
            setInvalidPreferences(!completeNotificationPreferences(userPrefs));
            if (completeNotificationPreferences(userPrefs)) setPreferences(userPrefs);
        }
    }, [currentUser]);

    const checkPreferences = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (checkingPreferences || !viewerId) return;
        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
        const checkedKey = preferenceError?.settingsUncertain ? preferenceError.key : null;
        setCheckingPreferences(true);
        setPreferenceCheckFailed(false);
        if (keyboard && invalidPreferences) revealPlanningFieldFeedback(event.currentTarget, 'notification-pref-check');
        try {
            const refreshed = await api.getMe();
            if (prefViewer.current !== viewerId) return;
            if (refreshed?.id !== viewerId || !completeNotificationPreferences(refreshed.notificationPreferences)) {
                throw new Error('Preferences unavailable');
            }
            setPreferences(refreshed.notificationPreferences);
            setInvalidPreferences(false);
            if (preferenceError?.settingsUncertain) setCheckedPreference({ key: preferenceError.key, viewerId });
            setPreferenceError(null);
            onPreferencesChange?.(refreshed.notificationPreferences);
            requestAnimationFrame(() => {
                if (prefViewer.current !== viewerId || document.activeElement !== document.body) return;
                const heading = preferencesHeading.current;
                const receipt = keyboard && checkedKey
                    ? heading?.closest('.ww-notification-preferences')?.querySelector<HTMLElement>(`[data-checked-notification-preference="${checkedKey}"]`)
                    : null;
                const target = receipt ?? heading;
                target?.focus({ preventScroll: true });
                target?.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
        } catch {
            if (prefViewer.current === viewerId) setPreferenceCheckFailed(true);
        } finally {
            if (prefViewer.current === viewerId) setCheckingPreferences(false);
        }
    };

    const handlePreferenceChange = async (key: keyof NotificationPreferences, element: HTMLButtonElement) => {
        if (pendingPreferenceRequest.current || pendingPreference || invalidPreferences || checkingPreferences || preferenceError?.settingsUncertain) return;
        pendingPreferenceRequest.current = true;
        preferenceChangeTrigger.current = { element, key, viewerId };
        const newPrefs = { ...preferences, [key]: !preferences[key] };
        setPendingPreference(key);
        setPreferenceError(null);
        setPreferenceReceipt(null);
        setCheckedPreference(null);
        setPreferences(newPrefs);
        let settingsUncertain = false;
        try {
            const saved = await api.updateNotificationPreferences(newPrefs);
            settingsUncertain = completeNotificationPreferences(saved) && notificationPreferenceKeys.some(preference => saved[preference] !== newPrefs[preference]);
            if (!completeNotificationPreferences(saved) || settingsUncertain) {
                throw new Error('Notification preference change was not confirmed.');
            }
            preferenceChangeTrigger.current = null;
            setPreferences(saved);
            setPreferenceReceipt({ key, viewerId });
            onPreferencesChange?.(saved);
        } catch (e) {
            // Revert on error
            setPreferences(preferences);
            const rejected = e instanceof api.ApiError && e.status >= 400 && e.status < 500 && e.status !== 408;
            setPreferenceError({ key, settingsUncertain: !rejected, detail: rejected && e instanceof Error ? e.message.trim() : undefined, message: settingsUncertain
                ? 'WordWeft received different settings and couldn’t confirm this change.'
                : rejected ? 'That preference could not be saved. Please try again.'
                : 'WordWeft couldn’t confirm whether this preference was saved.' });
        } finally {
            pendingPreferenceRequest.current = false;
            setPendingPreference(null);
        }
    };

    // Search only the actor, message and story title shown in each notification.
    const normalizedSearch = normalizeNotificationSearch(searchQuery).trim();
    const searchTerms = normalizedSearch.split(/\s+/u).filter(Boolean);
    const matchesSearch = (notice: AppNotification) => {
        if (searchTerms.length === 0) return true;
        const { actor, message, bookTitle } = notificationDisplayCopy(notice);
        const fields = [actor, message, bookTitle].map(normalizeNotificationSearch);
        return searchTerms.every(term => fields.some(field => field.includes(term)));
    };
    const filtered = notifications.filter(n => {
        // A release is both a story update and a conversation in its circle.
        const matchesFilter = activeFilter === 'ALL' || (activeFilter === 'UNREAD' ? n.read === false
            : getTypeCategory(n.type) === activeFilter || (activeFilter === 'STORIES' && n.type === 'COMMUNITY_RELEASE'));
        return matchesFilter && matchesSearch(n);
    });

    const olderPageHadNoMatches = !isLoading && !error && olderAddedIds.size > 0
        && olderPageScope?.viewer === viewerId && olderPageScope?.filter === activeFilter && olderPageScope?.query === searchQuery
        && !filtered.some(notice => olderAddedIds.has(notice.id));
    const shownOlderNotice = olderNotice || (olderPageHadNoMatches
        ? hasMore ? 'That page didn’t add any matches to this view.' : 'The last page didn’t add any matches to this view.'
        : '');

    const liveKeyboardRow = useRef<{ id: string; at: number; scope: string; element: HTMLElement } | null>(null);
    const liveFocusScope = JSON.stringify([viewerId, activeFilter, normalizedSearch]);
    useEffect(() => {
        const leaveRow = (event: FocusEvent) => {
            const saved = liveKeyboardRow.current;
            if (saved && event.target !== document.body && event.target instanceof Node && !saved.element.contains(event.target)) {
                liveKeyboardRow.current = null;
            }
        };
        const pointerIntent = () => { liveKeyboardRow.current = null; };
        document.addEventListener('focusin', leaveRow);
        document.addEventListener('pointerdown', pointerIntent, true);
        return () => {
            document.removeEventListener('focusin', leaveRow);
            document.removeEventListener('pointerdown', pointerIntent, true);
        };
    }, []);
    useLayoutEffect(() => {
        const saved = liveKeyboardRow.current;
        if (!saved || saved.element.isConnected) return;
        liveKeyboardRow.current = null;
        if (saved.scope !== liveFocusScope || document.activeElement !== document.body) return;
        const updated = filtered.find(notice => notice.id === saved.id);
        const at = notificationTimestamp(updated?.createdAt);
        if (!updated || !Number.isFinite(at) || (Number.isFinite(saved.at) && at <= saved.at)) return;
        const row = document.getElementById(`notification-${saved.id}`);
        if (row?.matches('.ww-notification-row:is(button,a[href])')) row.focus({ preventScroll: true });
    }, [notifications, liveFocusScope]);

    useEffect(() => {
        const previous = keyboardLoad.current;
        if (!previous || isLoading || (previous.waitUnreadTotal && unreadCountStatus === 'loading')) return;
        keyboardLoad.current = null;
        if (previous.filter !== activeFilter || previous.query !== searchQuery) return;
        if (document.activeElement !== document.body && document.activeElement !== previous.trigger) return;
        const firstNew = filtered.find(notice => previous.refresh
            ? !previous.previousIds.has(notice.id) : olderAddedIds.has(notice.id));
        const row = firstNew ? document.getElementById(`notification-${firstNew.id}`) : null;
        if (row) {
            row.focus();
            return;
        }
        if ((hasMore || (previous.refresh && listIncomplete && !error) || (previous.waitUnreadTotal && unreadCountStatus === 'unavailable')) && previous.trigger.isConnected) {
            previous.trigger.focus({ preventScroll: true });
            const recovery = loadMoreError && !previous.refresh ? olderRecovery.current : null;
            if (recovery) {
                requestAnimationFrame(() => {
                    if (!recovery.isConnected || document.activeElement !== previous.trigger) return;
                    const box = recovery.getBoundingClientRect();
                    window.scrollBy({ top: (box.top + box.bottom - window.innerHeight) / 2, behavior: 'instant' });
                });
            }
            return;
        }
        if (!previous.refresh && shownOlderNotice && !hasMore && olderListStatus.current) {
            olderListStatus.current.focus({ preventScroll: true });
            olderListStatus.current.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        const empty = previous.refresh && !filtered.length ? notificationsMain.current?.querySelector<HTMLElement>('#notification-empty-result') : null;
        const selectedFilter = notificationsMain.current?.querySelector<HTMLElement>('.ww-notification-tabs [aria-selected="true"]');
        (empty || selectedFilter)?.focus();
    }, [activeFilter, error, filtered, hasMore, isLoading, listIncomplete, loadMoreError, shownOlderNotice, olderAddedIds, searchQuery, unreadCountStatus]);

    const visibleUnreadCount = notifications.filter(notification => notification.read === false).length;
    const hasUnknownReadStatus = notifications.some(notification => notification.read !== true && notification.read !== false);
    const presentedUnreadStatus = unreadCountStatus === 'known' && unreadCount < visibleUnreadCount ? 'unavailable' : unreadCountStatus;
    const shownUnreadCount = presentedUnreadStatus === 'known' ? unreadCount : 0;
    const hasConfirmedUnread = shownUnreadCount > 0 || visibleUnreadCount > 0;
    const [missingReturnedNoticeView, setMissingReturnedNoticeView] = useState<{ viewer: string; filter: string; query: string; keyboard: boolean } | null>(null);
    const missingReturnedNotice = useRef<HTMLParagraphElement>(null);
    const showMissingReturnedNotice = Boolean(viewerId && missingReturnedNoticeView?.viewer === viewerId
        && missingReturnedNoticeView.filter === activeFilter && missingReturnedNoticeView.query === searchQuery);
    useLayoutEffect(() => {
        const notice = missingReturnedNotice.current;
        const active = document.activeElement;
        if (!showMissingReturnedNotice || !notice || (active !== document.body && active?.id !== 'main-content')) return;
        if (missingReturnedNoticeView?.keyboard) notice.focus({ preventScroll: true });
        const bounds = notice.getBoundingClientRect();
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
            notice.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [showMissingReturnedNotice, missingReturnedNoticeView]);
    useEffect(() => {
        if (!viewerId || isLoading || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftNotificationReturn;
        if (saved?.viewerId !== viewerId || saved.entryId !== state.wordWeftEntryId || typeof saved.id !== 'string') return;
        const keyboard = saved.keyboard !== false;
        const row = document.getElementById(`notification-${saved.id}`);
        const readOnOpen = keyboard && activeFilter === 'UNREAD' && notifications.some(notification => notification.id === saved.id && notification.read);
        const focusTarget = row?.matches('.ww-notification-row:is(button,a[href])') ? row : readOnOpen
            ? notificationsMain.current?.querySelector<HTMLElement>('.ww-notification-row:is(button,a[href])') ?? unreadFilter.current
            : null;
        if (!focusTarget) {
            if (!isLoading && !error && !hasMore && !listIncomplete && !notifications.some(notification => notification.id === saved.id)) {
                updateHistoryState({ wordWeftNotificationReturn: undefined });
                setMissingReturnedNoticeView({ viewer: viewerId, filter: activeFilter, query: searchQuery, keyboard });
            }
            return;
        }
        const frame = requestAnimationFrame(() => {
            if (!focusTarget.isConnected) return;
            updateHistoryState({ wordWeftNotificationReturn: undefined });
            const active = document.activeElement;
            if (active !== document.body && active?.id !== 'main-content') return;
            if (keyboard) focusTarget.focus({ preventScroll: true });
            const bounds = focusTarget.getBoundingClientRect();
            if (bounds.top < 96 || bounds.top + Math.min(bounds.height, 44) > window.innerHeight - 68) {
                if (bounds.height > window.innerHeight - 164) window.scrollBy({ top: bounds.top - 96, behavior: 'instant' });
                else focusTarget.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [viewerId, filtered, activeFilter, searchQuery, notifications, isLoading, error, hasMore, listIncomplete]);

    const unreadSearchCountMismatch = activeFilter === 'UNREAD' && !!normalizedSearch && !hasMore
        && shownUnreadCount > 0 && visibleUnreadCount === 0;
    const unreadListIncomplete = activeFilter === 'UNREAD' && !hasMore
        && (unreadSearchCountMismatch || !normalizedSearch && (shownUnreadCount > 0 || Boolean(listIncomplete)));
    const allActivityCountMismatch = activeFilter === 'ALL' && !hasMore && !normalizedSearch
        && notifications.length === 0 && shownUnreadCount > 0;
    const unreadStatusUnconfirmed = activeFilter === 'UNREAD' && hasUnknownReadStatus
        && (!normalizedSearch || notifications.some(notice => typeof notice.read !== 'boolean' && matchesSearch(notice)));
    const unreadTotalUnavailableInEmptyView = activeFilter === 'UNREAD' && !hasMore
        && notifications.length === 0 && presentedUnreadStatus === 'unavailable';
    const needsNotificationRefresh = unreadListIncomplete || allActivityCountMismatch || unreadStatusUnconfirmed || unreadTotalUnavailableInEmptyView;
    const emptyRefreshRequest = useRef<{ viewerId: string | undefined; filter: string; query: string; waitUnreadTotal?: boolean } | null>(null);
    const emptyRefreshButton = useRef<HTMLButtonElement>(null);
    const emptyRefreshScope = emptyRefreshRequest.current;
    const refreshingEmptyView = !!emptyRefreshScope && (isLoading || (emptyRefreshScope.waitUnreadTotal === true && unreadCountStatus === 'loading')) && emptyRefreshScope.viewerId === viewerId
        && emptyRefreshScope.filter === activeFilter && emptyRefreshScope.query === searchQuery;
    useLayoutEffect(() => {
        if (!refreshingEmptyView) {
            emptyRefreshRequest.current = null;
            return;
        }
        const button = emptyRefreshButton.current;
        if (button) revealPlanningFieldFeedback(button, 'notification-unread-refresh-context');
    }, [refreshingEmptyView, viewerId, activeFilter, searchQuery]);
    const noUnreadToFind = activeFilter === 'UNREAD' && unreadCountStatus === 'known' && !hasConfirmedUnread && !hasUnknownReadStatus;
    const canLoadMoreInView = hasMore && !noUnreadToFind;
    const allLoadedAndRead = noUnreadToFind || (activeFilter === 'UNREAD' && !hasMore && !normalizedSearch && notifications.length > 0 && !hasUnknownReadStatus);
    const markAllReadFocus = useRef<{ trigger: HTMLButtonElement; viewerId: string | undefined; sawPending: boolean } | null>(null);
    useLayoutEffect(() => {
        const pending = markAllReadFocus.current;
        if (!pending) return;
        if (pending.viewerId !== viewerId || activeFilter !== 'UNREAD' || normalizedSearch || document.activeElement !== pending.trigger) {
            markAllReadFocus.current = null;
            return;
        }
        if (isMarkingAllRead) {
            pending.sawPending = true;
            return;
        }
        markAllReadFocus.current = null;
        if (!pending.sawPending || error || hasConfirmedUnread || !allLoadedAndRead || needsNotificationRefresh) return;
        const result = notificationsMain.current?.querySelector<HTMLElement>('#notification-empty-result');
        result?.focus({ preventScroll: true });
        result?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [viewerId, activeFilter, normalizedSearch, isMarkingAllRead, error, hasConfirmedUnread, allLoadedAndRead, needsNotificationRefresh]);
    const categoryIsEmpty = !hasMore && !normalizedSearch && notifications.length > 0 && activeFilter !== 'ALL' && activeFilter !== 'UNREAD';
    const searchNavigationAvailable = !!normalizedSearch && (filtered.length > 0 ||
        (!isLoading && (!error || loadMoreError) && !(activeFilter === 'UNREAD' && isMarkingAllRead)));

    return (
        <div className="account-v2-notifications min-h-screen flex flex-col bg-gray-50 dark:bg-dark-background transition-colors duration-300 pb-20 xl:pb-0">
            <div ref={notificationsMain} className="ww-notification-main flex-1 w-full max-w-3xl mx-auto px-4 py-6 md:py-8">
                <ReturnNavigation fallbackPath="/edit-profile" fallbackLabel="Back to settings" />
                {/* Header */}
                <div className="ww-notifications-header flex flex-wrap items-center justify-between mb-6 gap-3">
                    <div>
                        <p className="ww-page-eyebrow">Your activity</p>
                        <h1 className="font-sans text-2xl md:text-3xl font-bold text-text-rich dark:text-dark-text-rich m-0">
                            Notifications
                        </h1>
                        <p className="mt-2 text-sm text-gray-500">New chapters, replies, and the people around your stories.</p>
                        {(shownUnreadCount > 0 || (hasConfirmedUnread && presentedUnreadStatus !== 'known')) && (
                            <p role={presentedUnreadStatus === 'known' ? undefined : 'status'} className="font-sans mt-1 text-[13px] font-medium text-gray-500 dark:text-gray-400">
                                {presentedUnreadStatus === 'unavailable' ? 'Unread total unavailable' : presentedUnreadStatus === 'loading' ? 'Checking unread total…' : `${shownUnreadCount.toLocaleString()} unread`}
                            </p>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button
                                aria-disabled={isMarkingAllRead || !hasConfirmedUnread}
                                aria-busy={isMarkingAllRead}
                                aria-describedby={(activeFilter !== 'ALL' || normalizedSearch) && hasConfirmedUnread ? 'notification-mark-all-scope' : undefined}
                                tabIndex={isMarkingAllRead || !hasConfirmedUnread ? -1 : 0}
                                onClick={event => {
                                    if (isMarkingAllRead || !hasConfirmedUnread) return;
                                    markAllReadFocus.current = event.detail === 0 && document.activeElement === event.currentTarget
                                        && activeFilter === 'UNREAD' && !normalizedSearch
                                        ? { trigger: event.currentTarget, viewerId, sawPending: false } : null;
                                    onMarkAllRead();
                                }}
                                className="px-3.5 py-2 text-[13px] font-sans font-semibold bg-accent text-white rounded-lg hover:bg-primary transition-colors hover:shadow-md aria-disabled:cursor-default aria-disabled:opacity-60 aria-disabled:hover:bg-accent aria-disabled:hover:shadow-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                <CheckCheck size={17} aria-hidden="true" /> {isMarkingAllRead ? 'Marking as read…' : hasConfirmedUnread ? 'Mark all read' : listIncomplete || hasUnknownReadStatus ? 'Unread status unconfirmed' : unreadCountStatus === 'known' ? 'All read' : unreadCountStatus === 'loading' ? 'Checking unread…' : 'Unread count unavailable'}
                            </button>
                        <button
                            ref={preferencesToggle}
                            onClick={event => { keyboardPreferencesOpen.current = !showSettings && event.detail === 0; setShowSettings(!showSettings); }}
                            aria-expanded={showSettings}
                            aria-controls="notification-preferences"
                            className="px-3.5 py-2 text-[13px] font-sans font-semibold bg-white dark:bg-dark-surface border border-gray-200 dark:border-dark-border text-text-body dark:text-dark-text-body rounded-lg hover:bg-gray-50 dark:hover:bg-dark-surface-alt transition-colors shadow-sm"
                        >
                            <Settings2 size={17} aria-hidden="true" /> Preferences
                        </button>
                    </div>
                </div>

                {!showSettings && (pendingPreference || preferenceError || preferenceReceipt?.viewerId === viewerId && preferenceReceipt) && <p
                    className="mb-4 text-sm text-text-body dark:text-dark-text-body" role={preferenceError ? "alert" : "status"}>
                    {pendingPreference ? 'Saving your notification preference…' : preferenceError
                        ? 'Your notification preference couldn’t be confirmed. Open Preferences to review it.'
                        : 'Your notification preference was saved.'}
                </p>}
                {/* Settings Panel */}
                {showSettings && (
                    <div id="notification-preferences" role="region" aria-labelledby="notification-preferences-heading" aria-describedby="notification-preferences-save-help" onKeyDown={event => {
                        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        event.stopPropagation();
                        setShowSettings(false);
                        preferencesToggle.current?.focus();
                    }} className="ww-notification-preferences bg-white dark:bg-dark-surface rounded-xl border border-gray-200 dark:border-dark-border shadow-sm p-5 mb-5 max-[480px]:p-[16px] animate-fade-in">
                        <h2 id="notification-preferences-heading" ref={preferencesHeading} tabIndex={-1} className="font-sans tracking-[-0.015em] m-0 mb-4 text-[15px] font-bold text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                            Notification Preferences
                        </h2>
                        <p id="notification-preferences-save-help" className="mb-2 text-sm text-text-body dark:text-dark-text-body">Each switch saves on its own. There’s no separate Save button.</p>
                        {invalidPreferences ? <div className="mb-3">
                            <p role="status" id="notification-pref-check">{checkingPreferences ? 'Checking your notification preferences…'
                                : preferenceCheckFailed ? 'Your notification preferences still couldn’t be confirmed. No changes were submitted.'
                                : 'Some saved notification preferences couldn’t be confirmed. Check them again before making changes.'}</p>
                            <button type="button" className="ww-notification-clear-search mt-2 min-h-11" aria-describedby="notification-pref-check"
                                aria-disabled={checkingPreferences || undefined} aria-busy={checkingPreferences || undefined}
                                onClick={event => void checkPreferences(event)}>{checkingPreferences ? 'Checking saved preferences…' : 'Check saved preferences'}</button>
                        </div> : [
                            { key: 'follows' as const, label: 'Follows', desc: 'When someone follows you' },
                            { key: 'comments' as const, label: 'Comments', desc: 'Comments on your chapters or Community posts, and replies to your comments.' },
                            { key: 'storyUpdates' as const, label: 'Story Updates', desc: 'New stories, chapter releases, book updates, and Community release posts from authors you follow.' },
                            { key: 'systemAnnouncements' as const, label: 'System Announcements', desc: 'Updates from the developers' },
                        ].map(({ key, label, desc }, i, arr) => (
                            <div key={key} className={`flex items-center justify-between gap-[12px] py-3 max-[480px]:flex-wrap ${i !== arr.length - 1 ? 'border-b border-gray-100 dark:border-dark-border' : ''}`}>
                                <div className="min-w-0 flex-1 [overflow-wrap:anywhere] max-[480px]:flex-[1_1_8rem]">
                                    <p className="font-sans m-0 text-sm font-semibold text-text-body dark:text-dark-text-body">
                                        {label} <span aria-hidden="true" className="ml-1 rounded border border-current px-1 text-xs font-medium">{preferenceError?.key === key && preferenceError.settingsUncertain ? 'Unconfirmed' : preferences[key] ? 'On' : 'Off'}</span>
                                    </p>
                                    <p id={`notification-pref-description-${key}`} className="font-sans m-0 mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                                        {desc}
                                    </p>
                                    {preferenceError?.key === key && <p id={`notification-pref-error-${key}`} role="alert" className="mt-2 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger dark:text-red-300 [overflow-wrap:anywhere]">{preferenceError.message} {preferenceError.settingsUncertain ? <>Previously shown: {label} notifications {preferences[key] ? "on" : "off"}.</> : <>{label} notifications are still {preferences[key] ? "on" : "off"}.</>}{preferenceError.detail && <span dir="auto" className="mt-1 block text-start">{preferenceError.detail}</span>}</p>}
                                    {preferenceError?.key === key && preferenceError.settingsUncertain && <div className="mt-2">
                                        <button type="button" className="ww-notification-clear-search min-h-11" aria-disabled={checkingPreferences || undefined} aria-describedby={`notification-pref-error-${key}`} onClick={event => void checkPreferences(event)}>{checkingPreferences ? 'Checking saved preference…' : 'Check saved preference'}</button>
                                        <p className="text-xs">Check the saved setting before changing notification preferences again.</p>
                                        {preferenceCheckFailed && <p role="status" className="text-xs">The saved preference still couldn’t be confirmed.</p>}
                                    </div>}
                                    <div role="status">
                                        {pendingPreference === key && <p className="mt-1 text-xs text-text-body dark:text-dark-text-body">Saving this notification preference…</p>}
                                        {checkedPreference?.viewerId === viewerId && checkedPreference?.key === key &&
                                            <p data-checked-notification-preference={key} tabIndex={-1} className="mt-1 text-xs text-text-body dark:text-dark-text-body focus-visible:outline focus-visible:outline-2">Checked saved setting: {label} notifications are {preferences[key] ? 'on' : 'off'}.</p>}
                                        {preferenceReceipt?.viewerId === viewerId && preferenceReceipt?.key === key
                                            && <p className="mt-1 text-xs text-text-body dark:text-dark-text-body">{label} notifications are now {preferences[key] ? "on" : "off"}.</p>}
                                    </div>
                                </div>
                                <button
                                    onClick={event => void handlePreferenceChange(key, event.currentTarget)}
                                    role="switch"
                                    aria-checked={preferences[key]}
                                    aria-label={`${label} notifications`}
                                    aria-describedby={`notification-pref-description-${key}${preferenceError?.key === key ? ` notification-pref-error-${key}` : ""}`}
                                    aria-busy={pendingPreference === key}
                                    aria-disabled={pendingPreference !== null || checkingPreferences || preferenceError?.settingsUncertain || undefined}
                                    className="ml-auto grid h-[44px] w-[44px] shrink-0 place-items-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 aria-disabled:cursor-wait aria-disabled:opacity-60"
                                >
                                    <span aria-hidden="true" className={`ww-notification-switch-track relative block h-[24px] w-[44px] rounded-full transition-colors duration-200 ${preferences[key] ? 'bg-accent' : 'bg-gray-200 dark:bg-gray-700'}`}>
                                        <span className={`absolute top-[2px] left-[2px] bg-white w-[20px] h-[20px] rounded-full shadow transition-transform duration-200 transform ${preferences[key] ? 'translate-x-[20px]' : 'translate-x-0'}`} />
                                    </span>
                                </button>
                            </div>
                        ))}
                        <button type="button" className="ww-notification-clear-search mt-3 min-h-11" aria-label="Close preferences" onClick={() => { setShowSettings(false); preferencesToggle.current?.focus(); }}><span className="hidden max-[150px]:inline">Close</span><span className="max-[150px]:hidden">Close preferences</span></button>
                    </div>
                )}

                {error && (!loadMoreError || error !== 'Notifications could not be loaded. Please try again.') && (
                    <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">
                        <span id="notification-request-error" dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
                        <button type="button" aria-describedby="notification-request-error" onClick={event => {
                            if (event.detail === 0 && document.activeElement === event.currentTarget) notificationSearch.current?.focus();
                            if (retrySingleRead) onMarkRead(retrySingleRead);
                            else if (retryAllRead) onMarkAllRead();
                            else onRetry();
                        }} className="font-bold underline max-[640px]:inline-flex max-[640px]:min-h-11 max-[640px]:items-center max-[640px]:rounded-md max-[640px]:px-2">{retryAllRead ? 'Retry marking all as read' : retrySingleRead ? 'Retry marking as read' : 'Try again'}</button>
                    </div>
                )}

                <div className="ww-notification-workspace"><div className="ww-notification-filters">
                {/* Filter Tabs */}
                <div role="tablist" aria-label="Notification filters" aria-orientation={verticalFilters ? 'vertical' : 'horizontal'} onKeyDown={event => {
                    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
                        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                    // Only arrows along the tablist axis switch filters. On phones, leave Up/Down for page scrolling.
                    const arrows = verticalFilters ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
                    if (event.key !== 'Home' && event.key !== 'End' && !arrows.includes(event.key)) return;
                    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'));
                    const index = items.indexOf(event.target as HTMLButtonElement);
                    if (index < 0) return;
                    event.preventDefault();
                    const rtl = !verticalFilters && getComputedStyle(event.currentTarget).direction === 'rtl';
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
                        : (index + (event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1) * (rtl ? -1 : 1) + items.length) % items.length;
                    items[next]?.click(); items[next]?.focus();
                }} className="ww-notification-tabs flex gap-1 mb-4 bg-white dark:bg-dark-surface rounded-xl p-1 border border-gray-200 dark:border-dark-border shadow-sm overflow-x-auto scrollbar-hide">
                    {FILTER_TABS.map(tab => (
                        <button
                            key={tab.key}
                            ref={tab.key === 'ALL' ? allFilter : tab.key === 'UNREAD' ? unreadFilter : undefined}
                            role="tab" id={`notification-filter-${tab.key}`} aria-controls="notification-filter-results"
                            aria-selected={activeFilter === tab.key}
                            tabIndex={activeFilter === tab.key ? 0 : -1}
                            onClick={() => setActiveFilter(tab.key)}
                            className={`flex-[1_0_auto] px-3 md:px-0 md:flex-1 py-2 border-none rounded-lg font-sans text-[13px] font-semibold transition-colors ${activeFilter === tab.key ? 'bg-accent text-white shadow' : 'bg-transparent text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-dark-surface-alt'}`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                {/* Search */}
                <div className="ww-notification-search-row mb-4 flex items-center gap-2" role="search" aria-label="Find a notification">
                    <input
                        type="text" dir="auto" maxLength={NOTIFICATION_QUERY_LIMIT}
                        value={composingCurrentSearch?.text ?? searchQuery}
                        onPaste={event => {
                            const input = event.currentTarget;
                            const raw = event.clipboardData.getData('text/plain');
                            const pasted = raw.replace(/[\r\n]+/g, ' ');
                            const start = input.selectionStart ?? input.value.length;
                            const end = input.selectionEnd ?? start;
                            const tooLong = input.value.length - (end - start) + pasted.length > NOTIFICATION_QUERY_LIMIT;
                            if (tooLong || raw !== pasted) event.preventDefault();
                            if (tooLong) {
                                setPasteWarningViewer(viewerId ?? null);
                                requestAnimationFrame(() => {
                                    const notice = notificationPasteNotice.current;
                                    if (!notice || document.activeElement !== input) return;
                                    const viewport = window.visualViewport;
                                    const offset = viewport?.offsetTop ?? 0;
                                    const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
                                    const dock = document.querySelector('.v2-bottom-nav');
                                    const header = document.querySelector('.v2-nav-wrap');
                                    const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
                                    const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
                                    const fieldTop = input.getBoundingClientRect().top;
                                    const noticeEnd = notice.getBoundingClientRect().bottom;
                                    const shift = fieldTop < top || noticeEnd - fieldTop > bottom - top
                                        ? fieldTop - top : Math.max(0, noticeEnd - bottom);
                                    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                                });
                                return;
                            }
                            setPasteWarningViewer(null);
                            if (raw !== pasted) {
                                input.setRangeText(pasted, start, end, 'end');
                                if (composingCurrentSearch) setComposingSearch({ viewerId, text: input.value });
                                else setSearchQuery(input.value);
                            }
                        }}
                        onCompositionStart={event => setComposingSearch({ viewerId, text: event.currentTarget.value })}
                        onCompositionEnd={event => {
                            if (!composingCurrentSearch) { event.currentTarget.value = searchQuery; return; }
                            setComposingSearch(null);
                            setSearchQuery(event.currentTarget.value);
                        }}
                        onChange={event => {
                            if (composingCurrentSearch) setComposingSearch({ viewerId, text: event.currentTarget.value });
                            else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = searchQuery;
                            else setSearchQuery(event.currentTarget.value);
                        }}
                        onKeyDown={event => {
                            if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || composingCurrentSearch || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                            if (event.key === 'Escape' && (pasteWarning || searchQuery)) {
                                event.preventDefault();
                                event.stopPropagation();
                                if (event.repeat) return;
                                if (pasteWarning) setPasteWarningViewer(null);
                                else setSearchQuery('');
                                return;
                            }
                            if (!searchQuery) return;
                            if (event.key === 'Enter') {
                                if (!searchNavigationAvailable) return;
                                const destination = notificationsMain.current?.querySelector<HTMLElement>(filtered.length
                                    ? '#notification-filter-results .ww-notification-row'
                                    : '#notification-empty-result');
                                if (!destination) return;
                                event.preventDefault();
                                destination.focus();
                            }

                        }}
                        aria-keyshortcuts={searchQuery ? searchNavigationAvailable ? 'Escape Enter' : 'Escape' : undefined}
                        placeholder="Search notifications..."
                        aria-label="Search notifications"
                        aria-describedby={[hasMore && 'notification-search-loaded-help', searchNavigationAvailable && 'notification-search-keyboard-help', pasteWarning && 'notification-search-paste-limit'].filter(Boolean).join(' ') || undefined}
                        ref={notificationSearch}
                        className="min-w-0 flex-1 px-4 py-2.5 font-sans text-sm bg-white dark:bg-dark-surface border border-gray-200 dark:border-dark-border rounded-xl text-text-body dark:text-dark-text-body outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all shadow-sm"
                    />
                    {(composingCurrentSearch?.text ?? searchQuery) && <button type="button" className="ww-notification-clear-search shrink-0" onClick={() => {
                        setComposingSearch(null);
                        setSearchQuery('');
                        notificationSearch.current?.focus();
                    }}>Clear search</button>}
                </div>
                {pasteWarning && <p ref={notificationPasteNotice} id="notification-search-paste-limit" className="mb-3 text-sm text-text-body dark:text-dark-text-body" role="status">Nothing was pasted. Notification search supports up to {NOTIFICATION_QUERY_LIMIT.toLocaleString()} characters.</p>}
                {hasMore && <p id="notification-search-loaded-help" className="mb-3 text-sm [overflow-wrap:anywhere] max-[185px]:text-xs text-text-body dark:text-dark-text-body">Search checks the notifications loaded here. {canLoadMoreInView
                    ? 'Load older notifications below to search further back.'
                    : 'Open All to load and search older activity.'}</p>}

                {searchNavigationAvailable && <p id="notification-search-keyboard-help" className="mb-3 text-sm text-text-body dark:text-dark-text-body">{filtered.length > 0 ? 'Press Enter in search to go to the first match.' : 'Press Enter in search to go to the results message.'}</p>}
                </div>
                {showMissingReturnedNotice && <p ref={missingReturnedNotice} role="status" tabIndex={-1} className="mb-3 text-sm text-text-body focus-visible:outline focus-visible:outline-2 dark:text-dark-text-body">The notification you opened is no longer listed.</p>}
                <div id="notification-filter-results" role="tabpanel" aria-labelledby={`notification-filter-${activeFilter}`} className="min-w-0">
                {normalizedSearch && !isLoading && (!error || retrySingleRead || retryAllRead) && filtered.length > 0 && <p role="status" aria-atomic="true" className="mb-3 text-sm text-text-body dark:text-dark-text-body">
                    {filtered.length.toLocaleString()} {filtered.length === 1 ? 'match' : 'matches'} in {hasMore || listIncomplete ? 'loaded notifications' : 'notifications'}
                </p>}
                {(activeFilter !== 'ALL' || normalizedSearch) && hasConfirmedUnread && <p id="notification-mark-all-scope" className="mb-3 text-sm [overflow-wrap:anywhere] max-[185px]:text-xs text-text-body dark:text-dark-text-body">
                    Mark all read includes notifications outside this search or filter.
                </p>}
                {listIncomplete && <div className="mb-3 text-sm text-text-body dark:text-dark-text-body">
                    <p id="notification-partial-list" role="status">Some notifications couldn’t be shown. The available activity is still listed below.</p>
                    {!hasMore && !error && filtered.length > 0 && <button type="button" className="ww-notification-clear-search min-h-11"
                        aria-describedby="notification-partial-list" aria-disabled={isLoading || undefined} aria-busy={isLoading || undefined} onClick={event => {
                            if (isLoading) return;
                            if (event.detail === 0 && document.activeElement === event.currentTarget) keyboardLoad.current = {
                                previousIds: new Set(filtered.map(notice => notice.id)), trigger: event.currentTarget,
                                filter: activeFilter, query: searchQuery, refresh: true,
                            };
                            onRetry();
                        }}>{isLoading ? 'Refreshing notifications…' : 'Refresh latest notifications'}</button>}
                </div>}
                {/* Notification List */}
                {(!error || loadMoreError || filtered.length > 0) && <div className="ww-notification-list bg-white dark:bg-dark-surface rounded-xl border border-gray-200 dark:border-dark-border overflow-hidden shadow-sm">
                    {filtered.length === 0 ? activeFilter === 'UNREAD' && isMarkingAllRead ? (
                        <p className="px-5 py-10 text-center text-sm text-text-body dark:text-dark-text-body" role="status">Marking your unread notifications as read…</p>
                    ) : isLoading && !refreshingEmptyView ? (
                        <p className="px-5 py-10 text-center text-sm text-text-body dark:text-dark-text-body" role="status">Loading notifications…</p>
                    ) : (
                        <div className="py-16 px-5 text-center">
                            <Bell className="w-9 h-9 mx-auto mb-4 text-teal-700" strokeWidth={1.5} aria-hidden="true" />
                            <div role="status"><h2 id="notification-empty-result" tabIndex={-1} className="font-sans [text-wrap:pretty] m-0 text-[15px] font-semibold text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                                {refreshingEmptyView ? emptyRefreshScope?.waitUnreadTotal ? 'Checking unread status' : 'Checking notifications' : allActivityCountMismatch ? 'Notifications not shown' : unreadListIncomplete ? 'Unread notifications not shown' : unreadStatusUnconfirmed || unreadTotalUnavailableInEmptyView ? 'Unread status unavailable' : allLoadedAndRead ? 'No unread notifications' : hasMore ? !normalizedSearch && activeFilter !== 'ALL' ? `No ${FILTER_TABS.find(tab => tab.key === activeFilter)?.label.toLocaleLowerCase() || 'matching'} notifications in the latest activity` : 'No matches in the latest notifications' : normalizedSearch ? listIncomplete ? 'No matches in the notifications that loaded' : 'No matching notifications' : listIncomplete ? 'No results in the notifications that loaded' : categoryIsEmpty ? `No notifications in ${FILTER_TABS.find(tab => tab.key === activeFilter)?.label || 'this category'}` : 'No notifications yet'}
                            </h2></div>
                            <p id="notification-unread-refresh-context" role={refreshingEmptyView ? "status" : undefined} className="font-sans mt-1 text-[13px] text-gray-500 dark:text-gray-400">
                                {refreshingEmptyView ? 'Checking for notifications that match this view.' : needsNotificationRefresh ? unreadStatusUnconfirmed ? 'WordWeft couldn’t check whether some notifications have been read. Refresh to check again.' : unreadTotalUnavailableInEmptyView ? 'The unread total couldn’t be confirmed. Refresh to check again.' : listIncomplete ? 'Some activity couldn’t be loaded. Refresh to check for unread notifications.' : 'The unread count and list don’t match yet. Refresh to check again.' : allLoadedAndRead ? 'You’ve read all your notifications. Your previous activity is still available.' : hasMore ? 'Load older notifications to keep looking.' : normalizedSearch ? listIncomplete ? 'Some notifications didn’t load. Refresh to check again, or try a different search term.' : 'Try a different search term' : listIncomplete ? 'Some activity couldn’t be loaded. Refresh notifications to check again.' : categoryIsEmpty ? 'Your other activity is still available in All.'  : presentedUnreadStatus === 'loading' ? 'The unread total is still loading.' : presentedUnreadStatus === 'unavailable' ? 'No activity is shown. The unread total couldn’t be confirmed.' : "You're all caught up!"}
                            </p>
                            {(refreshingEmptyView || needsNotificationRefresh || listIncomplete && !hasMore) && <button type="button" ref={emptyRefreshButton}
                                className="ww-notification-clear-search min-h-11" aria-describedby="notification-unread-refresh-context"
                                aria-disabled={isLoading || refreshingEmptyView || undefined} aria-busy={refreshingEmptyView || undefined} onClick={event => {
                                if (isLoading || refreshingEmptyView) return;
                                emptyRefreshRequest.current = { viewerId, filter: activeFilter, query: searchQuery, waitUnreadTotal: unreadTotalUnavailableInEmptyView };
                                if (event.detail === 0 && document.activeElement === event.currentTarget) keyboardLoad.current = {
                                    previousIds: new Set(filtered.map(notice => notice.id)), trigger: event.currentTarget,
                                    filter: activeFilter, query: searchQuery, refresh: true, waitUnreadTotal: unreadTotalUnavailableInEmptyView,
                                };
                                onRetry();
                            }}>{refreshingEmptyView ? 'Refreshing notifications…' : 'Refresh notifications'}</button>}
                            {normalizedSearch && <p className="mt-2 text-sm [overflow-wrap:anywhere]">{refreshingEmptyView ? 'Checking for' : unreadSearchCountMismatch || unreadStatusUnconfirmed ? 'Search to retry:' : 'No matches for'} <bdi dir="auto">“{searchQuery.trim()}”</bdi>{!refreshingEmptyView && (unreadSearchCountMismatch || unreadStatusUnconfirmed) ? '.' : ' in this view.'}</p>}
                            {normalizedSearch && !isLoading && <button type="button" className="ww-notification-clear-search min-h-11" onClick={() => {
                                notificationSearch.current?.focus();
                                notificationSearch.current?.select();
                            }}>Edit notification search</button>}
                            {normalizedSearch && activeFilter !== 'ALL' && <button type="button" className="ww-notification-clear-search min-h-11" onClick={revealAllActivity}>Search all activity</button>}
                            {!normalizedSearch && (allLoadedAndRead || categoryIsEmpty) && <button type="button" className="ww-notification-clear-search" onClick={revealAllActivity}>View all activity</button>}
                        </div>
                    ) : (
                        groupNotificationDays(filtered).map(group => <section key={group.day} aria-label={readableNotificationDay(group.day, group.items[0]?.createdAt, dayClock)}><h2 className="ww-notification-day">{readableNotificationDay(group.day, group.items[0]?.createdAt, dayClock)}</h2>{group.items.map(n => {
                            const target = getNotificationTarget(n);
                            const copy = notificationDisplayCopy(n);
                            const { bookTitle } = copy;
                            const commentId = notificationEntityId(n.metadata?.commentId);
                            const discussionHref = target?.name === 'reader' && ['NEW_COMMENT', 'COMMENT_REPLY'].includes(n.type)
                                ? `/book/${encodeURIComponent(target.bookId)}/chapter/${encodeURIComponent(target.chapterId || '')}?discussion=all${commentId ? `&comment=${encodeURIComponent(commentId)}` : ''}` : undefined;
                            const notificationHref = target?.name === 'author' && target.authorId ? `/author/${encodeURIComponent(target.authorId)}`
                                : target?.name === 'community-post' && target.postId ? `/community/post/${encodeURIComponent(target.postId)}${target.commentFragment || ''}`
                                : discussionHref ? discussionHref
                                : n.type === 'AUTHOR_NEW_CHAPTER' && target?.name === 'reader' && target.chapterId
                                    ? `/book/${encodeURIComponent(target.bookId)}/chapter/${encodeURIComponent(target.chapterId)}`
                                    : target?.name === 'book-details' && target.bookId
                                        ? `/book/${encodeURIComponent(target.bookId)}` : undefined;
                            const isUnread = n.read === false;
                            const readStatusUnavailable = n.read !== true && !isUnread;
                            const actionable = isUnread || !!target;
                            const Row = notificationHref ? 'a' : actionable ? 'button' : 'div';
                            const rowId = `notification-${n.id}`;
                            return <Row
                                key={n.id} id={rowId} href={notificationHref} tabIndex={actionable ? undefined : -1}
                                onFocus={event => {
                                    const row = event.currentTarget;
                                    if (event.target !== row || !row.matches(':focus-visible')) return;
                                    liveKeyboardRow.current = { id: n.id, at: notificationTimestamp(n.createdAt), scope: liveFocusScope, element: row };
                                    requestAnimationFrame(() => {
                                        if (document.activeElement !== row || !row.isConnected) return;
                                        const lead = row.querySelector('.ww-notification-copy > p');
                                        if (!lead) return;
                                        const bounds = lead.getBoundingClientRect();
                                        const x = bounds.left + bounds.width / 2;
                                        const y = bounds.top + Math.min(16, bounds.height / 2);
                                        if (y >= 0 && y < window.innerHeight && row.contains(document.elementFromPoint(x, y))) return;
                                        const header = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect();
                                        const top = Math.max(12, (header?.bottom ?? 0) + 12);
                                        window.scrollBy({ top: row.getBoundingClientRect().top - top, behavior: 'instant' });
                                    });
                                }}
                                onClick={actionable ? (event: React.MouseEvent<HTMLElement>) => {
                                    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                    if (notificationHref) event.preventDefault();
                                    if (isUnread) {
                                        const moveWithinUnread = !target && activeFilter === 'UNREAD' && event.detail === 0;
                                        const clickedRow = event.currentTarget;
                                        const rows = moveWithinUnread
                                            ? Array.from(clickedRow.closest('.ww-notification-list')?.querySelectorAll<HTMLElement>('.ww-notification-row:is(button, a[href])') ?? [])
                                            : [];
                                        const rowIndex = rows.indexOf(clickedRow);
                                        const nextRowId = (rows[rowIndex + 1] ?? rows[rowIndex - 1])?.id;
                                        onMarkRead(n.id);
                                        if (!target) requestAnimationFrame(() => {
                                            if (document.activeElement !== document.body) return;
                                            const current = document.getElementById(rowId);
                                            const next = nextRowId ? document.getElementById(nextRowId) : null;
                                            const destination = current ?? (moveWithinUnread ? next ?? unreadFilter.current : null);
                                            destination?.focus({ preventScroll: true });
                                            if (destination && moveWithinUnread) {
                                                const bounds = destination.getBoundingClientRect();
                                                const visibleBottom = window.innerHeight - 68;
                                                if (bounds.top < 96 || Math.min(bounds.bottom, bounds.top + 44) > visibleBottom) {
                                                    if (bounds.height > visibleBottom - 96) {
                                                        window.scrollBy({ top: bounds.top - 96, behavior: 'instant' });
                                                    } else {
                                                        destination.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                                                    }
                                                }
                                            }
                                        });
                                    }
                                    if (target && viewerId && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                                        const entryId = readHistoryState().wordWeftEntryId;
                                        if (entryId) {
                                            updateHistoryState({ wordWeftNotificationReturn: { viewerId, id: n.id, entryId, keyboard: event.detail === 0 && document.activeElement === event.currentTarget } });
                                            flushHistoryState();
                                        }
                                    }
                                    if (notificationHref) navigatePath(notificationHref);
                                    else if (target) navigateTo(target);
                                } : undefined}
                                className={`ww-notification-row ww-arrive-quiet ${actionable ? '' : 'cursor-auto'} ${isUnread ? 'unread' : ''} flex items-start gap-4 w-full p-4 border-b border-gray-100 dark:border-dark-border last:border-0 text-left transition-colors ${isUnread ? 'bg-accent/5 dark:bg-accent/10 hover:bg-accent/10 dark:hover:bg-accent/20' : actionable ? 'bg-transparent hover:bg-gray-50 dark:hover:bg-dark-surface-alt' : 'bg-transparent'}`}
                            >
                                {/* Icon / Avatar */}
                                {n.metadata?.actorAvatar ? (
                                    <ResilientImage src={n.metadata.actorAvatar} alt="" aria-hidden="true" fallbackLabel={copy.actor} className="ww-notification-avatar w-10 h-10 rounded-full object-cover flex-shrink-0 shadow-sm" />
                                ) : (
                                    <div className="ww-notification-symbol w-10 h-10 rounded-full bg-gray-100 dark:bg-dark-surface-alt flex items-center justify-center flex-shrink-0 text-xl shadow-inner text-gray-700 dark:text-gray-300">
                                        {getNotificationIcon(n.type)}
                                    </div>
                                )}

                                {/* Content */}
                                <div className="ww-notification-copy flex-1 min-w-0 font-sans">
                                    <p dir={copy.actor ? undefined : "auto"} className={`m-0 text-start text-sm leading-relaxed ${isUnread ? 'font-semibold text-text-rich dark:text-dark-text-rich' : 'font-medium text-text-body dark:text-dark-text-body'}`}>
                                        {copy.actor && (
                                            <><bdi dir="auto" className="font-bold text-accent dark:text-accent">{copy.actor}</bdi>{' '}</>
                                        )}
                                        {copy.actor ? <bdi dir="auto">{copy.message}</bdi> : copy.message}
                                    </p>
                                    {bookTitle && (
                                        <p className="ww-notification-book font-sans m-0 mt-1 text-xs font-semibold text-accent">
                                            <BookOpen size={14} aria-hidden="true" /> <bdi dir="auto">{bookTitle}</bdi>
                                        </p>
                                    )}
                                    <NotificationTimestamp value={n.createdAt} clock={dayClock} />
                                    {isUnread && <span className="mb-1 inline-block w-fit rounded-full border border-current px-2 py-0.5 text-xs font-semibold text-accent">Unread</span>}
                                    {readStatusUnavailable && <span className="ww-notification-time block">Read status unavailable</span>}
                                    {target ? <span className="ww-notification-action">{target.name === 'community-post' ? 'View thread' : target.name === 'book-details' ? 'Open story' : notificationAction(n.type)} →</span> : <>
                                        {notificationDestinationExpected(n.type) && <span className="ww-notification-time ww-notification-destination-unavailable block">Destination unavailable</span>}
                                        {isUnread && <span className="ww-notification-action">Mark as read</span>}
                                    </>}
                                </div>
                                {/* Unread dot */}
                                {isUnread && (
                                    <span aria-hidden="true" className="ww-notification-unread-dot w-2.5 h-2.5 rounded-full bg-accent flex-shrink-0 mt-3" />
                                )}
                            </Row>;
                        })}</section>)
                    )}

                    {filtered.length > 10 && <button type="button" className="ww-notification-clear-search min-h-11" onClick={() => {
                        const search = notificationSearch.current;
                        search?.focus({ preventScroll: true });
                        search?.scrollIntoView({ block: 'center', behavior: 'instant' });
                    }}>Back to notification search</button>}
                    {/* Load More */}
                    {shownOlderNotice && <p id="notification-older-page-status" ref={olderListStatus} tabIndex={-1} role="status" className="border-t px-4 py-3 text-center text-sm text-text-body focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 dark:text-dark-text-body">{shownOlderNotice}</p>}
                    {((loadMoreError && !noUnreadToFind) || canLoadMoreInView) && <div ref={olderRecovery} className={loadMoreError ? "flex flex-col items-stretch rounded-lg border border-danger/30 bg-danger/5 p-2" : undefined}>
                    {loadMoreError && !noUnreadToFind && <p id="notification-older-load-error" role="alert" className="m-0 px-2 py-1 text-center text-sm leading-tight text-danger">Couldn’t load older activity.</p>}
                    {canLoadMoreInView && (
                        <button
                            onClick={event => {
                                if (isLoading) return;
                                if (event.detail === 0) keyboardLoad.current = {
                                    previousIds: new Set(notifications.map(notice => notice.id)),
                                    trigger: event.currentTarget,
                                    filter: activeFilter,
                                    query: searchQuery,
                                };
                                setOlderPageScope({ viewer: viewerId, filter: activeFilter, query: searchQuery });
                                onLoadMore();
                            }}
                            aria-disabled={isLoading || undefined}
                            aria-busy={isLoading}
                            aria-describedby={loadMoreError ? "notification-older-load-error" : shownOlderNotice ? "notification-older-page-status" : undefined}
                            aria-label={!isLoading && loadMoreError ? "Retry loading older notifications" : undefined}
                            className={`ww-notification-load-more w-full font-sans text-sm font-semibold text-accent aria-disabled:text-gray-400 hover:bg-gray-50 dark:hover:bg-dark-surface-alt transition-colors ${loadMoreError ? 'min-h-11 rounded-md px-2 py-1 leading-tight' : 'p-3.5'}`}
                        >
                            {isLoading ? 'Loading...' : loadMoreError ? 'Retry' : 'Load older notifications'}
                        </button>
                    )}
                    </div>}
                </div>}
                </div>
                </div>
            </div>
        </div>
    );
};
