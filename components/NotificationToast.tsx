
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AppNotification, NavigateTo } from '../types';
import type { Page } from '../App';
import { communityNotificationPostTarget } from '../utils/community';
import { isNavigationLocked, navigatePath, restoreLockedNavigation } from '../utils/navigation';
import { notificationCopy, notificationDestinationExpected, notificationEntityId, readableNotificationText } from '../utils/notificationPresentation';
import { ResilientImage } from './ResilientImage';
import { hasActiveModal } from '../utils/onboarding';
import '../styles/notification-toast.css';

interface NotificationToastProps {
    notification: AppNotification | null;
    onDismiss: () => void;
    onNavigate: NavigateTo;
}

const getNotificationIcon = (type: string): string => {
    switch (type) {
        case 'COMMUNITY_COMMENT': return '💬';
        case 'COMMUNITY_REPLY': return '↩️';
        case 'COMMUNITY_RELEASE': return '📚';
        case 'NEW_FOLLOWER': return '👤';
        case 'NEW_COMMENT': return '💬';
        case 'COMMENT_REPLY': return '↩️';
        case 'AUTHOR_NEW_CHAPTER': return '📖';
        case 'AUTHOR_NEW_STORY': return '📚';
        case 'BOOK_UPDATE': return '🔔';
        case 'SYSTEM_UPDATE': return '⚙️';
        default: return '🔔';
    }
};

export const NotificationToast: React.FC<NotificationToastProps> = ({ notification: incomingNotification, onDismiss, onNavigate }) => {
    const [isVisible, setIsVisible] = useState(false);
    const [isHovered, setIsHovered] = useState(false);
    const [hasFocus, setHasFocus] = useState(false);
    const [heldNotification, setHeldNotification] = useState<AppNotification | null>(null);
    const toast = useRef<HTMLDivElement>(null);
    // A live update must not change the target of a link the reader is already using.
    const notification = incomingNotification && (isHovered || hasFocus ? heldNotification ?? incomingNotification : incomingNotification);
    const [blockedDestination, setBlockedDestination] = useState<string | null>(null);
    const [pageHidden, setPageHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
    useEffect(() => {
        const update = () => setPageHidden(document.hidden);
        document.addEventListener('visibilitychange', update);
        update();
        return () => document.removeEventListener('visibilitychange', update);
    }, []);

    const [pausedForCurrentView, setPausedForCurrentView] = useState(false);
    useLayoutEffect(() => {
        if (!notification) { setPausedForCurrentView(false); return; }
        let observedReader: Element | null = null;
        let disposed = false;
        const update = () => {
            const reader = document.querySelector('.reader-experience.reader-v2');
            if (reader !== observedReader) {
                readerObserver.disconnect();
                observedReader = reader;
                if (reader) readerObserver.observe(reader, { attributes: true, attributeFilter: ['class'] });
            }
            const editingManuscript = document.activeElement?.closest('.ww-editor-paper [contenteditable="true"]') != null;
            const feedback = document.querySelector<HTMLElement>('.ww-feedback-toast')?.getBoundingClientRect();
            const notice = toast.current?.getBoundingClientRect();
            // Let an existing feedback prompt finish if a live notice would
            // cover its controls. The notice remains unread and can show next.
            const overlapsFeedback = !!feedback && !!notice
                && feedback.left < notice.right && feedback.right > notice.left
                && feedback.top < notice.bottom && feedback.bottom > notice.top;
            setPausedForCurrentView(hasActiveModal() || reader?.classList.contains('reader-focus-mode') === true || editingManuscript || overlapsFeedback);
        };
        const updateAfterFocus = () => queueMicrotask(() => { if (!disposed) update(); });
        const readerObserver = new MutationObserver(update);
        const observer = new MutationObserver(update);
        observer.observe(document.body, {
            subtree: true, childList: true, attributes: true,
            attributeFilter: ['role', 'aria-modal', 'aria-hidden', 'inert', 'hidden'],
        });
        document.addEventListener('focusin', update);
        document.addEventListener('focusout', updateAfterFocus);
        window.addEventListener('resize', update);
        const toastSize = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
        if (toast.current) toastSize?.observe(toast.current);
        update();
        return () => {
            disposed = true;
            observer.disconnect();
            readerObserver.disconnect();
            document.removeEventListener('focusin', update);
            document.removeEventListener('focusout', updateAfterFocus);
            window.removeEventListener('resize', update);
            toastSize?.disconnect();
        };
    }, [notification]);

    useEffect(() => {
        if (!notification || isHovered || hasFocus || pageHidden || pausedForCurrentView) return;
        const timer = window.setTimeout(onDismiss, 5000);
        return () => window.clearTimeout(timer);
    }, [notification, isHovered, hasFocus, pageHidden, pausedForCurrentView, onDismiss]);

    useEffect(() => {
        setBlockedDestination(null);
        if (notification) {
            // Small delay for enter animation
            requestAnimationFrame(() => setIsVisible(true));
        } else {
            setIsVisible(false);
            setIsHovered(false);
            setHasFocus(false);
            setHeldNotification(null);
        }
    }, [notification]);

    const toastBody = useRef<HTMLAnchorElement & HTMLDivElement>(null);
    const [scrollableMessage, setScrollableMessage] = useState(false);
    useEffect(() => {
        const node = toastBody.current;
        if (!notification || !node) return;
        const update = () => setScrollableMessage(node.scrollHeight > node.clientHeight + 1);
        const observer = new ResizeObserver(update);
        observer.observe(node);
        update();
        return () => observer.disconnect();
    }, [notification]);
    const previousFocus = useRef<HTMLElement | null>(null);
    const dismissButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (notification && hasFocus && document.activeElement === document.body) {
            dismissButton.current?.focus({ preventScroll: true });
        }
    }, [notification, hasFocus]);
    const dismissDisplayed = () => {
        if (incomingNotification && notification !== incomingNotification) {
            // Let the latest banner take its turn, without reusing the focused link for a new target.
            const active = document.activeElement;
            if (active instanceof HTMLElement && toast.current?.contains(active)) active.blur();
            setHasFocus(false);
            setHeldNotification(isHovered ? incomingNotification : null);
        } else {
            onDismiss();
        }
    };
    const dismissFromKeyboard = () => {
        const previous = previousFocus.current;
        dismissDisplayed();
        requestAnimationFrame(() => {
            if (document.activeElement === document.body && previous?.isConnected) previous.focus({ preventScroll: true });
        });
    };
    if (!notification) return null;
    const { actor, message } = notificationCopy(notification);
    // Chapter alerts name the chapter in the message, but carry its story separately.
    const chapterStory = notification.type === 'AUTHOR_NEW_CHAPTER' ? readableNotificationText(notification.metadata?.bookTitle) : '';

    const communityTarget = communityNotificationPostTarget(notification);
    const destination = (): Page | null => {
        if (communityTarget) return communityTarget;
        switch (notification.type) {
            case 'NEW_FOLLOWER': {
                const authorId = notificationEntityId(notification.entityId) || notificationEntityId(notification.actorId);
                return authorId ? { name: 'author', authorId } : null;
            }
            case 'AUTHOR_NEW_CHAPTER': {
                const bookId = notificationEntityId(notification.metadata?.bookId);
                const chapterId = notificationEntityId(notification.metadata?.chapterId) || notificationEntityId(notification.entityId);
                if (!bookId) return null;
                return chapterId
                    ? { name: 'reader', bookId, chapterId, chapterIndex: -1 }
                    : { name: 'book-details', bookId };
            }
            case 'NEW_COMMENT':
            case 'COMMENT_REPLY': {
                const bookId = notificationEntityId(notification.metadata?.bookId);
                if (!bookId) return null;
                const chapterId = notificationEntityId(notification.metadata?.chapterId)
                    || (notification.entityType === 'CHAPTER' ? notificationEntityId(notification.entityId) : undefined);
                return chapterId ? { name: 'reader', bookId, chapterId, chapterIndex: -1 } : { name: 'book-details', bookId };
            }
            case 'AUTHOR_NEW_STORY':
            case 'BOOK_UPDATE': {
                const bookId = notificationEntityId(notification.entityId) || notificationEntityId(notification.metadata?.bookId);
                return bookId ? { name: 'book-details', bookId } : null;
            }
            default:
                return null;
        }
    };
    const target = destination();
    const chapterDiscussion = notification.type === 'NEW_COMMENT' || notification.type === 'COMMENT_REPLY';
    const discussionCommentId = chapterDiscussion ? notificationEntityId(notification.metadata?.commentId) : undefined;
    const href = target?.name === 'author' ? `/author/${encodeURIComponent(target.authorId)}`
        : target?.name === 'community-post' ? `/community/post/${encodeURIComponent(target.postId)}${target.commentFragment || ''}`
        : target?.name === 'book-details' ? `/book/${encodeURIComponent(target.bookId)}`
        : target?.name === 'reader' && target.chapterId ? (() => {
            const chapter = `/book/${encodeURIComponent(target.bookId)}/chapter/${encodeURIComponent(target.chapterId)}`;
            if (!chapterDiscussion) return chapter;
            const params = new URLSearchParams({ discussion: 'all' });
            if (discussionCommentId) params.set('comment', discussionCommentId);
            return `${chapter}?${params}`;
        })() : undefined;
    const destinationLabel = target?.name === 'author' ? 'Open profile'
        : target?.name === 'community-post' ? (target.commentFragment ? 'Open comment' : 'Open discussion')
        : target?.name === 'book-details' ? 'Open story'
        : target?.name === 'reader' ? (chapterDiscussion ? discussionCommentId ? 'Open comment' : 'Open discussion' : 'Open chapter')
        : 'Open';
    const Body = href ? 'a' : 'div';

    return (
            <div ref={toast} className="ww-notification-toast" data-visible={isVisible} aria-hidden={pausedForCurrentView || undefined} inert={pausedForCurrentView}
                style={pausedForCurrentView ? { visibility: 'hidden' } : undefined} onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                event.stopPropagation();
                dismissFromKeyboard();
            }}
                onMouseEnter={() => {
                    if (!hasFocus) setHeldNotification(notification);
                    setIsHovered(true);
                }} onMouseLeave={() => setIsHovered(false)}
                onFocusCapture={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) {
                        if (!isHovered && !hasFocus) setHeldNotification(notification);
                        previousFocus.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
                    }
                    setHasFocus(true);
                }}
                onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setHasFocus(false); }}>
            <Body ref={toastBody} href={href} tabIndex={!href && scrollableMessage ? 0 : undefined} role={!href && scrollableMessage ? "region" : undefined} className="ww-notification-toast-open no-underline text-inherit focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"
                aria-label={href ? `Open notification: ${actor ? actor + ' ' : ''}${message}${chapterStory ? `; Story: ${chapterStory}` : ''}` : scrollableMessage ? 'Scrollable notification' : undefined}
                onClick={href && target ? event => {
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    if (isNavigationLocked()) {
                        restoreLockedNavigation();
                        setBlockedDestination(notification.id);
                        return;
                    }
                    dismissDisplayed();
                    if (target.name === 'reader' && target.chapterId && (notification.type === 'NEW_COMMENT' || notification.type === 'COMMENT_REPLY')) {
                        navigatePath(href);
                    } else onNavigate(target);
                } : undefined}
            >
                {/* Icon / Avatar */}
                {notification.metadata?.actorAvatar ? (
                    <ResilientImage
                        src={notification.metadata.actorAvatar}
                        alt=""
                        aria-hidden="true"
                        fallbackLabel={actor || 'Reader'}
                        className="ww-notification-toast-avatar"
                    />
                ) : (
                    <span className="ww-notification-toast-icon" aria-hidden="true">
                        {getNotificationIcon(notification.type)}
                    </span>
                )}

                {/* Content */}
                <span className="ww-notification-toast-copy" role="status">
                    {actor && <><strong><bdi dir="auto">{actor}</bdi></strong>{' '}</>}<bdi dir="auto">{message}</bdi>
                    {chapterStory && <small className="mt-1 block">Story: <bdi dir="auto">{chapterStory}</bdi></small>}
                    {href && <small className="mt-1 block font-semibold underline underline-offset-2" aria-hidden="true">{destinationLabel}</small>}
                    {blockedDestination === notification.id && <small className="mt-1 block">Save your changes before opening this notification.</small>}
                    {!target && notificationDestinationExpected(notification.type) && <small className="mt-1 block">Destination unavailable. <a className="inline-flex items-center min-h-11 font-semibold underline underline-offset-2" href="/notifications" onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        if (isNavigationLocked()) {
                            restoreLockedNavigation();
                            setBlockedDestination(notification.id);
                            return;
                        }
                        if (window.location.pathname === '/notifications' && event.detail === 0) document.getElementById('main-content')?.focus();
                        dismissDisplayed();
                        navigatePath('/notifications');
                    }}>View notifications</a></small>}
                </span>
            </Body>

                {/* Close button */}
                <button
                    ref={dismissButton} type="button" className="ww-notification-toast-dismiss" aria-label="Dismiss notification"
                    onClick={(e) => { e.stopPropagation(); if (e.detail === 0) dismissFromKeyboard(); else dismissDisplayed(); }}
                >
                    ×
                </button>
            </div>
    );
};
