
import React, { useEffect, useState } from 'react';
import type { AppNotification, NavigateTo } from '../types';
import type { Page } from '../App';
import { communityNotificationPostTarget } from '../utils/community';
import { navigatePath } from '../utils/navigation';
import { notificationCopy, notificationDestinationExpected, notificationEntityId } from '../utils/notificationPresentation';
import { ResilientImage } from './ResilientImage';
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

export const NotificationToast: React.FC<NotificationToastProps> = ({ notification, onDismiss, onNavigate }) => {
    const [isVisible, setIsVisible] = useState(false);
    const [isHovered, setIsHovered] = useState(false);
    const [hasFocus, setHasFocus] = useState(false);

    useEffect(() => {
        if (!notification || isHovered || hasFocus) return;
        const timer = window.setTimeout(onDismiss, 5000);
        return () => window.clearTimeout(timer);
    }, [notification, isHovered, hasFocus, onDismiss]);

    useEffect(() => {
        if (notification) {
            // Small delay for enter animation
            requestAnimationFrame(() => setIsVisible(true));
        } else {
            setIsVisible(false);
            setIsHovered(false);
            setHasFocus(false);
        }
    }, [notification]);

    if (!notification) return null;
    const { actor, message } = notificationCopy(notification);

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
    const href = target?.name === 'author' ? `/author/${encodeURIComponent(target.authorId)}`
        : target?.name === 'community-post' ? `/community/post/${encodeURIComponent(target.postId)}${target.commentFragment || ''}`
        : target?.name === 'book-details' ? `/book/${encodeURIComponent(target.bookId)}`
        : target?.name === 'reader' && target.chapterId ? (() => {
            const chapter = `/book/${encodeURIComponent(target.bookId)}/chapter/${encodeURIComponent(target.chapterId)}`;
            if (notification.type !== 'NEW_COMMENT' && notification.type !== 'COMMENT_REPLY') return chapter;
            const params = new URLSearchParams({ discussion: 'all' });
            const commentId = notificationEntityId(notification.metadata?.commentId);
            if (commentId) params.set('comment', commentId);
            return `${chapter}?${params}`;
        })() : undefined;
    const Body = href ? 'a' : 'div';

    return (
            <div className="ww-notification-toast" data-visible={isVisible}
                onMouseEnter={() => setIsHovered(true)} onMouseLeave={() => setIsHovered(false)}
                onFocusCapture={() => setHasFocus(true)}
                onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setHasFocus(false); }}>
            <Body href={href} className="ww-notification-toast-open no-underline text-inherit"
                aria-label={href ? `Open notification: ${actor ? actor + ' ' : ''}${message}` : undefined}
                onClick={href && target ? event => {
                    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    onDismiss();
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
                    {href && <small className="mt-1 block font-semibold underline underline-offset-2" aria-hidden="true">Open</small>}
                    {!target && notificationDestinationExpected(notification.type) && <small className="mt-1 block">Destination unavailable</small>}
                </span>
            </Body>

                {/* Close button */}
                <button
                    type="button" className="ww-notification-toast-dismiss" aria-label="Dismiss notification"
                    onClick={(e) => { e.stopPropagation(); onDismiss(); }}
                >
                    ×
                </button>
            </div>
    );
};
