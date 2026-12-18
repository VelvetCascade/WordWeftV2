import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { hasManuscriptMarkup, manuscriptPlainText } from '../utils/manuscriptText';
import { chapterSearchNumber } from '../utils/chapterSearchNumber';
import { plainText, publicBookTitle } from '../seo/metadata.mjs';
import { useReleaseClock } from '../hooks/useReleaseClock';
import { storyReleasePresentation } from '../utils/storyReleasePresentation';

import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import type { Book, User, Shelf, LibraryBook, BookProgress, Review } from '../types';
import { discussLink } from '../utils/community';
import { BookCard } from '../components/BookCard';
import { StoryPlaceholder } from '../components/ContentPlaceholder';
import { Footer } from '../components/Footer';
import { ArrowLeftIcon, BookmarkIcon, BookmarkIconSolid, CheckCircleIcon, LockClosedIcon, StarIcon, PlusIcon, PencilIcon, TrashIcon, ArrowUturnLeftIcon, ChatBubbleLeftIcon, EyeIcon, HeartIcon, HeartIconSolid, XMarkIcon, ShareIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { useFeedback } from '../contexts/FeedbackContext';
import { CharacterList } from '../components/CharacterList';
import { ReaderStoryBible } from '../components/ReaderStoryBible';
import { AIBadge } from '../components/AIBadge';
import { ShareModal } from '../components/ShareModal';
import AdUnit from '../components/AdUnit';
import { FeatureSparkle } from '../components/FeatureSparkle';
import { AgeRatingBadge } from '../components/AgeRatingBadge';
import { displayContentWarning } from '../components/ChapterDisclaimerModal';
import { ReportModal } from '../components/ReportModal';
import { goBackOrReplace, isCurrentHistoryTraversal, openReaderFromStory } from '../utils/navigation';
import { applyBookMetadata } from '../utils/entityMetadata';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ResilientImage } from '../components/ResilientImage';
import { completedChapterCount, hasUnfinishedReadingPlace, isReadingFinished, knownChapterProgress, resumeChapterIndex } from '../utils/readingJourney';
import '../styles/reader-v2.css';
import { useDialog } from '../hooks/useDialog';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { ReturnNavigation } from '../components/ReturnNavigation';


const storyPercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });
const decodeLegacyStoryText = (text: string) => {
    if (typeof document === 'undefined' || !/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(text)) return text;
    const decoder = document.createElement('textarea');
    decoder.innerHTML = text.replace(/</g, '&lt;');
    return decoder.value;
};
const isStoryCounter = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const readStoryCounter = (raw: unknown): number | null => {
    const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
    return isStoryCounter(value) ? value : null;
};

const storyChapterRows = (chapters: Book['chapters']): Book['chapters'] => {
    const seen = new Set<string>();
    return chapters.filter(chapter => {
        if (!chapter || typeof chapter.id !== 'string' || !chapter.id.trim() || seen.has(chapter.id)) return false;
        seen.add(chapter.id);
        return true;
    }).map(chapter => ({ ...chapter, title: typeof chapter.title === 'string' ? decodeLegacyStoryText(chapter.title) : '',
        likesCount: readStoryCounter(chapter.likesCount) ?? chapter.likesCount,
        viewCount: readStoryCounter(chapter.viewCount) ?? chapter.viewCount,
        commentCount: readStoryCounter(chapter.commentCount) ?? chapter.commentCount,
        wordCount: readStoryCounter(chapter.wordCount) ?? chapter.wordCount,
    }));
};

function normalizeStoryChapterProgress(progress: BookProgress | null): BookProgress | null {
    if (!progress?.chapters || typeof progress.chapters !== 'object') return progress;
    let changed = false;
    const chapters = Object.fromEntries(Object.entries(progress.chapters).map(([id, chapter]) => {
        const raw: unknown = chapter?.progress;
        if (typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw.trim())) return [id, chapter];
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0 || value > 100) return [id, chapter];
        changed = true;
        return [id, { ...chapter, progress: value }];
    }));
    return changed ? { ...progress, chapters } : progress;
}

function storyResumeChapterIndex(chapters: Book['chapters'], progress?: BookProgress | null) {
    const savedId = typeof progress?.lastReadChapterId === 'string' ? progress.lastReadChapterId.trim() : '';
    if (!progress || !savedId || chapters.some(chapter => chapter.status === 'published' && chapter.id === savedId)) {
        return resumeChapterIndex(chapters, progress);
    }
    const partialIndex = chapters.findIndex(chapter =>
        chapter.status === 'published' && hasUnfinishedReadingPlace(progress.chapters?.[chapter.id]));
    return partialIndex >= 0 ? partialIndex : resumeChapterIndex(chapters, { ...progress, lastReadChapterIndex: -1 });
}

function hasSavedStoryChapterOffset(chapter: Book['chapters'][number], progress?: BookProgress | null) {
    if (chapter.status !== 'published') return false;
    const saved = progress?.chapters?.[chapter.id];
    // The chapter can report zero percent while still retaining an exact scroll position.
    const offset = saved?.scrollPosition;
    return knownChapterProgress(saved?.progress) === 0 && typeof offset === 'number' && Number.isFinite(offset) && offset > 0;
}

function storyChapterDisplayProgress(chapter: Book['chapters'][number], progress: BookProgress | null): number | null {
    const chapters = progress?.chapters;
    if (chapter.status !== 'published' || !chapters || !Object.prototype.hasOwnProperty.call(chapters, chapter.id)) return 0;
    return knownChapterProgress(chapters[chapter.id]?.progress);
}

function useSharePrompt(scope: string, delay: number) {
    const [shownFor, setShownFor] = useState<string | null>(null);
    const [focused, setFocused] = useState(false);
    const [hovered, setHovered] = useState(false);
    const visible = shownFor === scope;

    useEffect(() => {
        if (!visible || focused || hovered) return;
        const timer = window.setTimeout(() => setShownFor(current => current === scope ? null : current), delay);
        return () => window.clearTimeout(timer);
    }, [visible, focused, hovered, scope, delay]);

    const setVisible = (next: boolean) => {
        if (next) {
            setFocused(false);
            setHovered(false);
        }
        setShownFor(next ? scope : null);
    };
    const interaction = {
        onFocusCapture: () => setFocused(true),
        onBlurCapture: (event: React.FocusEvent<HTMLDivElement>) => {
            if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        },
        onPointerEnter: (event: React.PointerEvent<HTMLDivElement>) => {
            if (event.pointerType !== 'touch') setHovered(true);
        },
        onPointerLeave: () => setHovered(false),
    };
    return [visible, setVisible, interaction] as const;
}

const storyGroupedChapterNumbers = new Intl.NumberFormat();

const chapterTitleForDisplay = (chapter: Book['chapters'][number], index: number, orderUnconfirmed = false) =>
    chapter.title?.trim() ? chapter.title : orderUnconfirmed || index < 0 ? 'Untitled chapter' : `Chapter ${(index + 1).toLocaleString()}`;

const ChapterItem: React.FC<{ bookId: string; chapter: Book['chapters'][0]; index: number; chapterNumbersUnconfirmed?: boolean; repeatedChapterTitle?: boolean; onRead: (byKeyboard: boolean) => void; progress: number | null; hasSavedOffset?: boolean; current?: boolean; signedIn: boolean; readingPlaceStatus?: 'checking' | 'ready' | 'unavailable'; likeError?: string; reactionNeedsCheck?: boolean; onToggleLike: (chapterId: string, keyboard: boolean) => void; isLikePending: boolean; currentChapterLinkRef?: React.Ref<HTMLAnchorElement>; titleHeading?: 'h3' | 'h4' }> = ({ bookId, chapter, index, chapterNumbersUnconfirmed = false, repeatedChapterTitle = false, onRead, progress, hasSavedOffset = false, current = false, signedIn, readingPlaceStatus = 'ready', likeError, reactionNeedsCheck = false, onToggleLike, isLikePending, currentChapterLinkRef, titleHeading: TitleHeading = 'h4' }) => {
    const chapterName = chapterTitleForDisplay(chapter, index, chapterNumbersUnconfirmed);
    const invalidProgress = progress === null;
    const progressValue = progress ?? 0;
    const isCompleted = !invalidProgress && progressValue >= 90;
    const showProgress = !invalidProgress && progressValue > 0 && !isCompleted;
    const releaseStatusUnavailable = chapter.status !== 'published' && chapter.status !== 'draft' && chapter.status !== 'scheduled';
    const accessUnknown = chapter.accessLabel !== undefined && !(['FULL', 'PREVIEW', 'SIGN_IN'] as unknown[]).includes(chapter.accessLabel);
    const accessLabel = signedIn && chapter.accessLabel === 'SIGN_IN' ? 'FULL' : chapter.accessLabel ?? 'FULL';
    const likeCountDescription = React.useId();
    const likeErrorDescription = React.useId();
    const likeControl = useRef<HTMLButtonElement>(null);
    const likeFeedback = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const notice = likeFeedback.current;
        if (!likeError || !notice || document.activeElement !== likeControl.current) return;
        const viewport = window.visualViewport;
        const offset = viewport?.offsetTop ?? 0;
        const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
        const dock = document.querySelector('.v2-bottom-nav');
        const header = document.querySelector('.v2-nav-wrap');
        const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
        const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
        const bounds = notice.getBoundingClientRect();
        if (bounds.top < top || bounds.bottom > bottom) {
            if (notice.closest('.ww-story-contents-scroll')) {
                notice.scrollIntoView({ block: 'center', behavior: 'instant' });
            } else {
                const shift = bounds.top < top ? bounds.top - top : bounds.bottom - bottom;
                window.scrollBy({ top: shift, behavior: 'instant' });
            }
        }
    }, [likeError]);
    // A saved like and a total of zero cannot both describe this chapter.
    const inconsistentLikeCount = signedIn && chapter.isLiked === true && chapter.likesCount === 0;
    const likeCount = !inconsistentLikeCount && isStoryCounter(chapter.likesCount) ? chapter.likesCount.toLocaleString() : null;
    const viewCount = isStoryCounter(chapter.viewCount) ? chapter.viewCount : null;
    const commentCount = isStoryCounter(chapter.commentCount) ? chapter.commentCount : null;
    const chapterProgressText = progressValue > 0 && progressValue < 1 ? `Less than ${(1).toLocaleString()}% read`
        : progressValue >= 89.5 && progressValue < 90 ? `More than ${(89).toLocaleString()}% read` : `${Math.round(progressValue).toLocaleString()}% read`;
    const actionLabel = chapter.status !== 'published' ? releaseStatusUnavailable ? 'Release status unavailable' : 'Not released' : accessUnknown ? 'Check chapter access' : accessLabel === 'PREVIEW' ? 'Preview' : accessLabel === 'SIGN_IN' ? 'Sign in to read' : invalidProgress ? 'Progress unavailable' : isCompleted ? 'Finished' : current ? 'Continue' : progressValue > 0 ? chapterProgressText : signedIn && hasSavedOffset ? 'Saved place in this chapter' : signedIn && readingPlaceStatus !== 'ready' ? (readingPlaceStatus === 'checking' ? 'Checking progress…' : 'Progress unavailable') : index === 0 && !chapterNumbersUnconfirmed ? 'Start here' : !signedIn ? 'Progress not tracked' : 'Unread';
    return (
        <article className={`ww-chapter-timeline-row ww-arrive-quiet ${isCompleted ? 'is-finished' : ''} ${current ? 'is-current' : ''} ${chapter.status !== 'published' ? 'is-unreleased' : ''}`}>
            <span className="ww-chapter-timeline-marker" aria-hidden="true">{isCompleted ? '✓' : current ? '•' : chapterNumbersUnconfirmed ? '—' : (index + 1).toLocaleString()}</span>
            <div className="ww-chapter-timeline-content">
                <div className="ww-chapter-timeline-meta"><span>{chapterNumbersUnconfirmed ? 'Chapter number unavailable' : `Chapter ${(index + 1).toLocaleString(undefined, { minimumIntegerDigits: 2, useGrouping: false })}`}</span><span>{actionLabel}{showProgress && actionLabel !== chapterProgressText && <> · <span aria-hidden="true">{chapterProgressText}</span></>}</span></div>
                <TitleHeading className="[overflow-wrap:anywhere]">{chapter.status === 'published' ? <a ref={currentChapterLinkRef} href={`/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(chapter.id)}`} data-chapter-read={chapter.id} aria-current={current ? "location" : undefined} className="rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" aria-label={`${chapterName}${repeatedChapterTitle && !chapterNumbersUnconfirmed ? ` — Chapter ${(index + 1).toLocaleString()}` : ''} — ${actionLabel}`} onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); onRead(event.detail === 0 && document.activeElement === event.currentTarget); } }}><bdi>{chapterName}</bdi></a> : <bdi>{chapterName}</bdi>}</TitleHeading>
                {chapter.status === 'published' && <div className="ww-chapter-timeline-stats">
                    {chapter.status === 'published' ? <button ref={likeControl} data-chapter-like={chapter.id} type="button" onClick={event => onToggleLike(chapter.id, event.detail === 0 && event.currentTarget === document.activeElement)} aria-disabled={isLikePending || undefined} aria-busy={isLikePending} aria-label={isLikePending ? `${reactionNeedsCheck ? 'Checking' : 'Updating'} like for ${chapterName}` : reactionNeedsCheck ? `Check like for ${chapterName}` : `${!signedIn ? 'Sign in to like' : chapter.isLiked ? 'Unlike' : 'Like'} ${chapterName}`} aria-describedby={[reactionNeedsCheck || likeCount === null ? undefined : likeCountDescription, likeError ? likeErrorDescription : undefined].filter(Boolean).join(' ') || undefined} aria-pressed={signedIn && !reactionNeedsCheck ? !!chapter.isLiked : undefined} className={`aria-disabled:cursor-wait aria-disabled:opacity-70 max-[640px]:!min-h-11 ${chapter.isLiked ? 'is-liked' : ''}`}>{chapter.isLiked ? <HeartIconSolid className="w-3.5 h-3.5" /> : <HeartIcon className="w-3.5 h-3.5" />}{isLikePending && <span aria-hidden="true">{reactionNeedsCheck ? 'Checking…' : 'Updating…'}</span>}{!isLikePending && reactionNeedsCheck && <span>Check like</span>}{!signedIn && <span aria-hidden="true">Sign in to like</span>}{reactionNeedsCheck ? null : likeCount === null ? (signedIn ? (chapter.isLiked ? 'Unlike' : 'Like') : null) : <><span aria-hidden="true">{likeCount}</span><span id={likeCountDescription} className="sr-only">{likeCount} {chapter.likesCount === 1 ? 'like' : 'likes'}</span></>}</button>
                        : <span><HeartIcon className="w-3.5 h-3.5" aria-hidden="true" />{likeCount === null ? 'Likes unavailable' : <><span className="sr-only">Likes: </span>{likeCount}</>}</span>}
                    <span><EyeIcon className="w-3.5 h-3.5" aria-hidden="true" />{viewCount === null ? 'Views unavailable' : `${viewCount.toLocaleString()} ${viewCount === 1 ? 'view' : 'views'}`}</span>
                    <span><ChatBubbleLeftIcon className="w-3.5 h-3.5" aria-hidden="true" />{commentCount === null ? 'Comments unavailable' : `${commentCount.toLocaleString()} ${commentCount === 1 ? 'comment' : 'comments'}`}</span>
                    {isStoryCounter(chapter.wordCount) && chapter.wordCount > 0 && <span>· {chapter.wordCount < 230 ? 'Under 1 min' : `${Math.ceil(chapter.wordCount / 230).toLocaleString()} min`}{(accessLabel === 'PREVIEW' || accessLabel === 'SIGN_IN') && ' for full chapter'}</span>}
                </div>}
                {likeError && <p ref={likeFeedback} id={likeErrorDescription} role="alert" className="mt-2 text-sm text-danger dark:text-red-300 [overflow-wrap:anywhere]">{likeError}</p>}
                {showProgress && <div className="ww-chapter-timeline-progress" role="progressbar" aria-label={chapterNumbersUnconfirmed ? `Reading progress for ${chapterName}` : `Reading progress for chapter ${(index + 1).toLocaleString()}: ${chapterName}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, progressValue)} aria-valuetext={chapterProgressText}><span style={{ width: `${Math.min(100, progressValue)}%` }} /></div>}
            </div>
            {releaseStatusUnavailable ? <span aria-hidden="true" className="ww-chapter-access-icon inline-grid h-5 w-5 place-items-center rounded-full border border-current text-xs font-bold">?</span>
                : chapter.status !== 'published' || accessLabel === 'SIGN_IN' ? <LockClosedIcon aria-hidden="true" className="ww-chapter-access-icon w-4 h-4" /> : null}
        </article>
    );
};

const StarRatingInput: React.FC<{ rating: number; setRating: (r: number) => void; hoverRating: number; setHoverRating: (r: number) => void; disabled?: boolean }> = ({ rating, setRating, hoverRating, setHoverRating, disabled = false }) => {
    const showSelection = (button: HTMLButtonElement) => {
        const panel = button.closest<HTMLElement>('.ww-review-compose-panel');
        if (!panel) return;
        const stickySelector = (selector: string) => {
            const control = panel.querySelector(selector);
            return control && getComputedStyle(control).position === 'sticky' ? selector : undefined;
        };
        revealPlanningFieldFeedback(button, 'story-review-rating-selection', {
            element: panel,
            stickyStart: stickySelector('.ww-review-compose-heading'),
            stickyEnd: stickySelector('.ww-review-compose-actions'),
        });
    };
    return (
        <div role="radiogroup" aria-labelledby="story-review-rating-label" aria-required="true" className="flex flex-wrap items-center gap-y-1" onMouseLeave={() => setHoverRating(0)}>
            {[...Array(5)].map((_, i) => {
                const starValue = i + 1;
                return (
                    <button
                        type="button"
                        key={starValue}
                        role="radio"
                        tabIndex={starValue === (rating || 1) ? 0 : -1}
                        disabled={disabled}
                        onClick={event => {
                            if (event.detail === 0) setHoverRating(0);
                            setRating(starValue);
                            showSelection(event.currentTarget);
                        }}
                        onKeyDown={event => {
                            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                            const next = event.key === 'Home' ? 1 : event.key === 'End' ? 5
                                : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? starValue % 5 + 1
                                : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (starValue + 3) % 5 + 1 : null;
                            if (next === null) return;
                            event.preventDefault();
                            setHoverRating(0);
                            setRating(next);
                            const target = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.ww-review-star-button')[next - 1];
                            if (target) {
                                target.focus({ preventScroll: true });
                                showSelection(target);
                            }
                        }}
                        onMouseEnter={() => { if (!disabled) setHoverRating(starValue); }}
                        className="ww-review-star-button rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        aria-label={`Rate ${starValue.toLocaleString()} out of ${(5).toLocaleString()} stars`}
                        aria-checked={rating === starValue}
                    >
                        <StarIcon className={`w-6 h-6 transition-colors ${starValue <= ((!disabled && hoverRating) || rating) ? 'text-amber-700 dark:text-amber-400' : 'text-gray-300 dark:text-gray-600'}`} />
                    </button>
                );
            })}
        </div>
    );
};

const readReviewRating = (raw: unknown): number | null => {
    const value = typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : raw;
    return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 5 ? value : null;
};

const ReviewRating: React.FC<{ rating: number }> = ({ rating: savedRating }) => {
    const rating = readReviewRating(savedRating);
    if (rating === null) {
        return <span className="text-sm text-text-body dark:text-dark-text-body">Rating unavailable</span>;
    }
    const filledStar = 'text-amber-700 dark:text-amber-400';
    const outlineStar = 'fill-none stroke-current stroke-[1.5] text-gray-500 dark:text-gray-400';
    return (
    <span className="inline-flex max-w-full items-center gap-2 text-xs text-text-body dark:text-dark-text-body max-[230px]:flex-col max-[230px]:items-start max-[230px]:gap-1">
        <span className="flex max-w-full" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => {
                const fill = Math.min(Math.max(rating - index, 0), 1);
                if (fill <= 0 || fill >= 1) return <StarIcon key={index} className={`w-4 h-4 ${fill ? filledStar : outlineStar}`} />;
                return <span key={index} className="relative inline-flex h-4 w-4">
                    <StarIcon className={`h-4 w-4 ${outlineStar}`} />
                    <StarIcon className={`absolute inset-0 h-4 w-4 ${filledStar}`} style={{ clipPath: `inset(0 ${(100 - fill * 100).toFixed(2)}% 0 0)` }} />
                </span>;
            })}
        </span>
        <span>{rating.toLocaleString()} of {(5).toLocaleString()} stars</span>
    </span>
    );
};

const parseReviewDate = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) return null;
    const raw = value.trim();
    if (/^\d+(?:[-/]\d{1,2})?$/u.test(raw)) return null;
    const date = new Date(raw);
    if (!Number.isFinite(date.getTime())) return null;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
    const calendar = raw.match(/^\d{4}-\d{2}-\d{2}(?=$|[T ])/u)?.[0];
    if (calendar) {
        const calendarDay = new Date(`${calendar}T00:00:00.000Z`);
        if (!Number.isFinite(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== calendar) return null;
    }
    return { date, dateOnly, dateTime: dateOnly ? raw : date.toISOString() };
};
const ReviewTimestamp = ({ value, long = false, posted = false }: { value: unknown; long?: boolean; posted?: boolean }) => {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(raw)) {
        const label = new Date(`${raw}-01T00:00:00Z`).toLocaleDateString(undefined, {
            year: 'numeric', month: long ? 'long' : 'short', timeZone: 'UTC',
        });
        return <>{posted && 'Posted in '}<time dateTime={raw}>{label} · Day unavailable</time></>;
    }
    const { floatingRelease, releaseCalendarDate, releaseDayKey } = storyReleasePresentation(raw);
    if (floatingRelease && releaseCalendarDate) {
        const label = releaseCalendarDate.toLocaleDateString(undefined, {
            year: 'numeric', month: long ? 'long' : 'short', day: 'numeric', timeZone: 'UTC',
        });
        return <>{posted && 'Posted on '}<time dateTime={releaseDayKey}>{label} · Time zone unavailable</time></>;
    }
    const parsed = parseReviewDate(value);
    if (!parsed) return <>Date unavailable</>;
    const label = parsed.date.toLocaleDateString(undefined, {
        year: 'numeric', month: long ? 'long' : 'short', day: 'numeric', ...(parsed.dateOnly ? { timeZone: 'UTC' } : {}),
    });
    return <>{posted && 'Posted on '}<time dateTime={parsed.dateTime}>{label}</time></>;
};

const knownReviewerName = (name: unknown) => typeof name === 'string' ? decodeLegacyStoryText(name).trim() : '';
const reviewBodyText = (value: string) => {
    const text = decodeLegacyStoryText(value);
    return text.trim() ? text : 'No written review.';
};

const ReviewAuthorName: React.FC<{ user?: Review['user'] | null; fallback: string; className: string }> = ({ user, fallback, className }) => {
    const name = knownReviewerName(user?.name);
    const id = typeof user?.id === 'string' ? user.id.trim() || null : null;
    return name && id
        ? <a href={`/author/${encodeURIComponent(id)}`} dir="auto" className={`${className} hover:text-accent`}>{name}</a>
        : <span dir="auto" className={className}>{name || fallback}</span>;
};

class ReviewReplyNotConfirmed extends Error {}

const reviewBelongsToStory = (review: Review, bookId: string) => {
    const source: unknown = review.bookId;
    // Older rows from the story endpoint can omit this field, but an explicit
    // different story must never supply this page's reviews or edit actions.
    return source == null || (typeof source === 'string' && (!source.trim() || source.trim() === bookId));
};

const distinctStoryReviews = (reviews: Review[]) => {
    const seen = new Set<string>();
    return reviews.filter(review => {
        if (seen.has(review.id)) return false;
        seen.add(review.id);
        return true;
    });
};

const isReadableReviewReply = (reply: NonNullable<Review['replies']>[number] | null | undefined) =>
    Boolean(reply && typeof reply.id === 'string' && reply.id.trim() && typeof reply.content === 'string' && reply.content.trim());
const readableReviewReplies = (value: unknown): NonNullable<Review['replies']> => {
    const seen = new Set<string>();
    return Array.isArray(value) ? value.filter(reply => {
        if (!isReadableReviewReply(reply) || seen.has(reply.id)) return false;
        seen.add(reply.id);
        return true;
    }) : [];
};

const ReviewReplies: React.FC<{ replies: NonNullable<Review['replies']> }> = ({ replies }) => (
    <div className="mt-4 space-y-4 pl-4 sm:pl-8 max-[420px]:ps-2 border-l-2 border-gray-100 dark:border-dark-border/50">
        {readableReviewReplies(replies).map(reply => (
            <div key={reply.id} className="bg-gray-50 dark:bg-dark-surface-alt p-4 rounded-xl">
                <div className="ww-story-review-reply-byline relative flex items-center gap-2 mb-2">
                    <span aria-hidden="true" className="ww-review-reply-avatar inline-grid h-6 w-6 shrink-0">
                        <ResilientImage src={reply.user?.avatarUrl} fallbackLabel={knownReviewerName(reply.user?.name) || "Reader"} className="h-6 w-6 rounded-full" />
                    </span>
                    <ReviewAuthorName user={reply.user} fallback="Reply author unavailable" className="ww-review-reply-profile-link min-w-0 [overflow-wrap:anywhere] font-sans font-bold text-xs text-text-rich dark:text-dark-text-rich focus-visible:outline-accent" />
                    <span className="text-xs text-text-body dark:text-dark-text-body"><ReviewTimestamp value={reply.timestamp} /></span>
                </div>
                <p dir="auto" className="text-sm text-text-body dark:text-dark-text-body whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{decodeLegacyStoryText(reply.content)}</p>
            </div>
        ))}
    </div>
);

type ReviewReplyCheck = { content: string; priorIds: Set<string> };
const ReviewItem: React.FC<{ review: Review, currentUser: User | null, onReply: (reviewId: string, content: string) => Promise<void>; onCheckReply: (reviewId: string, attempt: ReviewReplyCheck) => Promise<'posted' | 'absent'>; restoreExpanded: boolean; rememberExpanded: (id: string, open: boolean) => void }> = ({ review, currentUser, onReply, onCheckReply, restoreExpanded, rememberExpanded }) => {
    const [isReplying, setIsReplying] = useState(false);
    const readReplyDrafts = () => {
        const state = readHistoryState();
        const saved = state.wordWeftReviewReplyDrafts;
        const drafts: Array<{ id: string; text: string }> = state.wordWeftEntryId && saved?.entryId === state.wordWeftEntryId
            && saved.bookId === review.bookId && saved.viewerId === currentUser?.id && Array.isArray(saved.drafts)
            ? saved.drafts.filter((draft: { id?: unknown; text?: unknown } | null): draft is { id: string; text: string } =>
                Boolean(draft && typeof draft.id === 'string' && typeof draft.text === 'string'))
            : [];
        return { entryId: state.wordWeftEntryId, drafts };
    };
    const [replyContent, setReplyContent] = useState(() => readReplyDrafts().drafts.find(draft => draft.id === review.id)?.text ?? '');
    const updateReplyContent = (text: string) => {
        setReplyContent(text);
        if (!currentUser?.id || window.location.pathname !== `/book/${encodeURIComponent(review.bookId)}`) return;
        const { entryId, drafts } = readReplyDrafts();
        if (!entryId) return;
        const next = drafts.filter(draft => draft.id !== review.id);
        if (text) next.push({ id: review.id, text });
        updateHistoryState({ wordWeftReviewReplyDrafts: next.length ? { entryId, bookId: review.bookId, viewerId: currentUser.id, drafts: next.slice(-20) } : undefined });
    };
    const [areRepliesExpanded, setAreRepliesExpanded] = useState(restoreExpanded);
    const repliesId = React.useId();
    const repliesToggle = useRef<HTMLButtonElement>(null);
    const returnFromReplies = useRef<HTMLButtonElement | null>(null);
    useLayoutEffect(() => {
        const trigger = returnFromReplies.current;
        if (areRepliesExpanded || !trigger) return;
        returnFromReplies.current = null;
        if (document.activeElement !== document.body && document.activeElement !== trigger) return;
        const target = repliesToggle.current;
        if (!target) return;
        target.focus({ preventScroll: true });
        const rect = target.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (rect.top < 96 || rect.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [areRepliesExpanded]);
    const readableReplies = readableReviewReplies(review.replies);
    const repliesCount = readableReplies.length;
    const partialReplies = Array.isArray(review.replies) && review.replies.some(reply => !isReadableReviewReply(reply));
    const [isReplySending, setIsReplySending] = useState(false);
    const [replyError, setReplyError] = useState('');
    const [replyErrorDetail, setReplyErrorDetail] = useState('');
    const [replyCheck, setReplyCheck] = useState<ReviewReplyCheck | null>(null);
    const [replyCheckNotice, setReplyCheckNotice] = useState('');
    const replyInFlight = useRef(false);
    const replyTrigger = useRef<HTMLButtonElement>(null);
    const returnFromReplyComposer = useRef(false);
    useLayoutEffect(() => {
        if (isReplying || !returnFromReplyComposer.current) return;
        returnFromReplyComposer.current = false;
        const target = replyTrigger.current;
        if (!target || (document.activeElement !== document.body && document.activeElement !== target)) return;
        target.focus({ preventScroll: true });
        const rect = target.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (rect.top < 96 || rect.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [isReplying]);
    const [replyPosted, setReplyPosted] = useState(false);
    const [replyDiscarded, setReplyDiscarded] = useState(false);
    const replyKeyboardSubmit = useRef(false);
    const restoreReplyFocus = useRef<Element | null>(null);
    useEffect(() => {
        const previous = restoreReplyFocus.current;
        if (isReplySending || isReplying || !previous) return;
        restoreReplyFocus.current = null;
        if (document.activeElement === document.body || document.activeElement === previous) {
            replyTrigger.current?.focus();
        }
    }, [isReplying, isReplySending]);

    const handleSubmitReply = async (e: React.FormEvent) => {
        e.preventDefault();
        if ((!replyCheck && !replyContent.trim()) || replyInFlight.current) return;
        const checking = replyCheck;
        const attempt = checking ?? { content: replyContent, priorIds: new Set(readableReplies.map(reply => reply.id)) };
        const submitTrigger = replyKeyboardSubmit.current ? document.activeElement : null;
        replyKeyboardSubmit.current = false;
        replyInFlight.current = true;
        setIsReplySending(true);
        setReplyError('');
        setReplyErrorDetail('');
        setReplyCheckNotice('');
        try {
            if (checking) {
                const result = await onCheckReply(review.id, checking);
                setReplyCheck(null);
                if (result === 'absent') {
                    setReplyCheckNotice('No matching reply was found in the saved thread. Your draft is still here to post.');
                    if (submitTrigger instanceof HTMLElement) revealPlanningFieldFeedback(submitTrigger, `${repliesId}-reply-check-result`);
                    return;
                }
            } else await onReply(review.id, replyContent);
            setReplyPosted(true);
            if (!checking || replyContent === checking.content) {
                if (submitTrigger && document.activeElement === submitTrigger) restoreReplyFocus.current = submitTrigger;
                updateReplyContent('');
                setIsReplying(false);
            } else setReplyCheckNotice('Your newer draft is still here.');
            setAreRepliesExpanded(true);
            rememberExpanded(review.id, true);
        } catch (failure) {
            const refused = !checking && failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
            if (refused) setReplyErrorDetail(failure.message.trim());
            else setReplyCheck(attempt);
            setReplyError(checking ? 'WordWeft still couldn’t confirm this reply. You can check again without posting.'
                : refused ? 'Your reply could not be posted. Please try again.'
                  : 'WordWeft couldn’t confirm this reply. Check the thread before trying again. Your draft is still here.');
            if (submitTrigger instanceof HTMLElement) revealPlanningFieldFeedback(submitTrigger, `${repliesId}-reply-error`);
        } finally {
            replyInFlight.current = false;
            setIsReplySending(false);
        }
    };

    return (
        <div className="ww-story-review-item ww-arrive-quiet bg-surface dark:bg-dark-surface p-6 rounded-2xl border border-gray-200/80 dark:border-dark-border">
            <div className="relative flex items-start gap-4">
                <span aria-hidden="true" className="inline-grid h-12 w-12 shrink-0">
                    <ResilientImage src={review.user?.avatarUrl} fallbackLabel={knownReviewerName(review.user?.name) || "Reader"} className="h-12 w-12 rounded-full" />
                </span>
                <div className="flex-1 min-w-0">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between sm:gap-3 mb-1">
                        <h4 id={`${repliesId}-reviewer`} className="font-sans font-semibold text-text-rich dark:text-dark-text-rich">
                            <ReviewAuthorName user={review.user} fallback="Reviewer unavailable" className="ww-review-profile-link [overflow-wrap:anywhere]" />
                        </h4>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 sm:mt-0">
                            <ReviewTimestamp value={review.date} long posted />
                        </p>
                    </div>
                    <div className="mb-2"><ReviewRating rating={review.rating} /></div>
                    <p dir="auto" className="text-text-body dark:text-dark-text-body whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{reviewBodyText(review.comment)}</p>

                    <div className="ww-story-review-actions flex items-center gap-4 mt-4">
                        {currentUser && (
                            <button
                                ref={replyTrigger}
                                aria-describedby={`${repliesId}-reviewer`}
                                aria-expanded={isReplying}
                                aria-controls={isReplying ? `${repliesId}-composer` : undefined}
                                disabled={isReplySending}
                                onClick={() => { setReplyError(''); setReplyPosted(false); setReplyDiscarded(false); setIsReplying(!isReplying); }}
                                className="text-sm font-semibold text-gray-500 hover:text-accent dark:text-gray-400 dark:hover:text-accent flex items-center gap-1 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                <ArrowUturnLeftIcon className="w-4 h-4" aria-hidden="true" /> {isReplying ? 'Hide reply' : 'Reply'}
                            </button>
                        )}

                        {repliesCount > 0 && (
                            <button
                                type="button"
                                ref={repliesToggle}
                                aria-expanded={areRepliesExpanded}
                                aria-controls={repliesId}
                                aria-describedby={`${repliesId}-reviewer`}
                                onClick={() => { setAreRepliesExpanded(!areRepliesExpanded); rememberExpanded(review.id, !areRepliesExpanded); }}
                                className="text-sm font-semibold text-accent dark:text-[var(--reading-umber)] hover:underline transition-colors"
                            >
                                {areRepliesExpanded ? 'Hide' : 'Show'} {repliesCount.toLocaleString()} {repliesCount === 1 ? 'reply' : 'replies'}
                            </button>
                        )}
                    </div>

                    {!isReplying && replyCheck && <p role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Earlier reply delivery wasn’t confirmed. Open Reply to check the saved thread.</p>}
                    {!isReplying && !replyCheck && !!replyContent.trim() && <div className="mt-2 text-sm text-text-body dark:text-dark-text-body">
                        <p role="status">Unsent reply kept on this page.</p>
                        <button type="button" className="min-h-11 underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => {
                            updateReplyContent(''); setReplyDiscarded(true); replyTrigger.current?.focus({ preventScroll: true });
                        }}>Discard unsent reply</button>
                    </div>}
                    {replyDiscarded && <p role="status" className="mt-2 text-sm">Unsent reply discarded.</p>}

                    {replyPosted && <p role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Reply posted.</p>}

                    {isReplying && (
                        <form id={`${repliesId}-composer`} onKeyDown={event => {
                            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isReplySending) return;
                            event.preventDefault();
                            event.stopPropagation();
                            returnFromReplyComposer.current = true;
                            setReplyError('');
                            setIsReplying(false);
                        }} onSubmit={handleSubmitReply} className="mt-4 animate-slide-in-bottom">
                            <div className="flex gap-3">
                                <span aria-hidden="true" className="hidden h-8 w-8 shrink-0 sm:inline-grid"><ResilientImage src={currentUser?.avatarUrl} fallbackLabel={currentUser?.name || "Reader"} alt="" className="h-8 w-8 rounded-full" loading="eager" /></span>
                                <div className="flex-1">
                                    <label htmlFor={`${repliesId}-draft`} className="mb-1 block text-sm font-semibold text-text-body dark:text-dark-text-body">Your reply</label>
                                    <p id={`${repliesId}-replying-to`} className="mb-2 text-sm text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">Replying to <bdi dir="auto">{knownReviewerName(review.user?.name) || 'a reviewer whose name is unavailable'}</bdi></p>
                                    <textarea
                                        id={`${repliesId}-draft`}
                                        aria-describedby={`${repliesId}-replying-to`}
                                        dir="auto"
                                        value={replyContent}
                                        onChange={e => { updateReplyContent(e.target.value); if (!replyCheck) setReplyError(''); }}
                                        readOnly={isReplySending}
                                        placeholder="Write a reply..."
                                        className="w-full p-3 rounded-xl border border-gray-300 dark:border-dark-border dark:bg-dark-surface-alt dark:text-dark-text-body focus:ring-2 focus:ring-accent text-sm resize-none"
                                        rows={2}
                                        autoFocus
                                    />
                                    {replyError && <p id={`${repliesId}-reply-error`} role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300 [overflow-wrap:anywhere]">{replyError}{replyErrorDetail && <span dir="auto" className="mt-1 block text-start">{replyErrorDetail}</span>}</p>}
                                    {replyCheck && !replyError && !isReplySending && <p id={`${repliesId}-reply-check-hint`} role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Earlier reply delivery wasn’t confirmed. Check the saved thread before posting again.</p>}
                                    {replyCheckNotice && <p id={`${repliesId}-reply-check-result`} role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">{replyCheckNotice}</p>}
                                    <div className="flex justify-end gap-2 mt-2">
                                        <button type="button" disabled={isReplySending} onClick={event => {
                                            returnFromReplyComposer.current = event.detail === 0 && document.activeElement === event.currentTarget;
                                            setReplyError('');
                                            setIsReplying(false);
                                        }} className="px-3 py-1.5 text-sm font-semibold text-gray-500 dark:text-dark-text-body hover:bg-gray-100 dark:hover:bg-dark-surface-alt rounded-lg disabled:opacity-50">{replyContent.trim() ? "Keep draft" : "Cancel"}</button>
                                        <button type="submit" onClick={event => { replyKeyboardSubmit.current = event.detail === 0; }} disabled={!replyCheck && !replyContent.trim()} aria-describedby={replyError ? `${repliesId}-reply-error` : replyCheck && !isReplySending ? `${repliesId}-reply-check-hint` : undefined} aria-disabled={isReplySending || undefined} aria-busy={isReplySending || undefined} className="px-3 py-1.5 text-sm font-semibold text-white bg-accent rounded-lg hover:bg-primary disabled:opacity-50 aria-disabled:cursor-wait aria-disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{isReplySending ? replyCheck ? 'Checking reply…' : 'Posting reply…' : replyCheck ? 'Check reply' : 'Post Reply'}</button>
                                    </div>
                                </div>
                            </div>
                        </form>
                    )}

                    {partialReplies && <p role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Some replies couldn’t be shown.</p>}
                    {repliesCount > 0 && (
                        <div id={repliesId} className="max-[420px]:-ms-16" hidden={!areRepliesExpanded}>
                            {areRepliesExpanded && <>
                                <ReviewReplies replies={readableReplies} />
                                {repliesCount >= 4 && <button type="button" className="min-h-11 rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
                                    onClick={event => {
                                        returnFromReplies.current = event.currentTarget;
                                        setAreRepliesExpanded(false);
                                        rememberExpanded(review.id, false);
                                    }}>Hide replies and return to review</button>}
                            </>}
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

function StorySynopsis({ summary, bookId, viewerId }: { summary: string; bookId: string; viewerId: string | null }) {
    const paragraph = useRef<HTMLParagraphElement>(null);
    const synopsisToggle = useRef<HTMLButtonElement>(null);
    const returnFromSynopsis = useRef(false);
    const synopsisId = React.useId();
    const collapseTrigger = useRef<HTMLButtonElement | null>(null);
    const moveToExpandedSynopsis = useRef(false);
    const [expanded, setExpanded] = useState(() => {
        if (!isCurrentHistoryTraversal()) return false;
        const state = readHistoryState();
        const saved = state.wordWeftStorySynopsis;
        return !!state.wordWeftEntryId && saved?.entryId === state.wordWeftEntryId
            && saved?.bookId === bookId && saved?.viewerId === viewerId;
    });
    const chooseExpansion = (value: boolean) => {
        const entryId = readHistoryState().wordWeftEntryId;
        if (entryId) updateHistoryState({ wordWeftStorySynopsis: value ? { entryId, bookId, viewerId } : undefined });
        setExpanded(value);
    };
    const [hasHiddenLines, setHasHiddenLines] = useState(false);
    // Short text remains fully visible at all sizes as before.
    const canClamp = summary.length > 240;
    useLayoutEffect(() => {
        const text = paragraph.current;
        if (!text || !canClamp) { setHasHiddenLines(false); setExpanded(false); return; }
        const measure = () => {
            const style = getComputedStyle(text);
            const lines = Number(style.getPropertyValue('--ww-synopsis-lines'));
            const lineHeight = parseFloat(style.lineHeight);
            const clipped = lines > 0 && Number.isFinite(lineHeight) && text.scrollHeight > lines * lineHeight + 1;
            if (!clipped && synopsisToggle.current && document.activeElement === synopsisToggle.current) {
                // The wider layout no longer needs the focused expander. Keep focus on its content.
                text.focus({ preventScroll: true });
                text.scrollIntoView({ block: 'start', behavior: 'instant' });
            }
            setHasHiddenLines(clipped);
            if (!clipped) setExpanded(false);
        };
        measure();
        const size = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        size?.observe(text);
        window.addEventListener('resize', measure);
        document.fonts?.addEventListener('loadingdone', measure);
        return () => {
            size?.disconnect();
            window.removeEventListener('resize', measure);
            document.fonts?.removeEventListener('loadingdone', measure);
        };
    }, [summary, canClamp]);
    useLayoutEffect(() => {
        if (expanded && moveToExpandedSynopsis.current) {
            moveToExpandedSynopsis.current = false;
            paragraph.current?.focus({ preventScroll: true });
            paragraph.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
            return;
        }
        if (expanded) return;
        if (returnFromSynopsis.current) {
            returnFromSynopsis.current = false;
            synopsisToggle.current?.focus({ preventScroll: true });
            synopsisToggle.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        if (!collapseTrigger.current) return;
        const trigger = collapseTrigger.current;
        collapseTrigger.current = null;
        if (!trigger.isConnected) return;
        const bounds = trigger.getBoundingClientRect();
        const viewport = window.visualViewport;
        const offset = viewport?.offsetTop ?? 0;
        const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
        const dock = document.querySelector('.v2-bottom-nav');
        const header = document.querySelector('.v2-nav-wrap');
        const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
        const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
        if (bounds.top < top || bounds.bottom > bottom) {
            trigger.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [expanded]);
    return <section aria-labelledby="story-synopsis-heading" className={`ww-story-summary ${expanded ? 'is-expanded' : ''}`} data-synopsis-clamp={canClamp || undefined} onKeyDown={event => {
        if (!expanded || !synopsisToggle.current || event.key !== 'Escape' || event.defaultPrevented
            || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        returnFromSynopsis.current = true;
        chooseExpansion(false);
    }}>
        <h2 id="story-synopsis-heading" className="mb-2 text-sm font-semibold text-text-rich dark:text-dark-text-rich">Synopsis</h2>
        <p id={synopsisId} dir="auto" ref={paragraph} tabIndex={-1} className="scroll-mt-24 whitespace-pre-line [overflow-wrap:anywhere] [unicode-bidi:plaintext] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{summary}</p>
        {hasHiddenLines && <button ref={synopsisToggle} type="button" aria-controls={synopsisId} aria-expanded={expanded} onClick={event => {
            if (expanded) collapseTrigger.current = event.currentTarget;
            else moveToExpandedSynopsis.current = event.detail === 0 && document.activeElement === event.currentTarget;
            chooseExpansion(!expanded);
        }}>{expanded ? 'Show less' : 'Read full synopsis'}</button>}
    </section>;
}

interface BookDetailsPageProps {
    bookId: string;
    currentUser: User | null;
    onUserUpdate: (user: User) => void;
    onSignInToReview: () => void;
    onSignInWithStoryReturn: (tab?: 'reviews' | 'characters' | 'story-bible') => void;
}

export const BookDetailsPage: React.FC<BookDetailsPageProps> = ({ bookId, currentUser, onUserUpdate, onSignInToReview, onSignInWithStoryReturn }) => {
    const { triggerFeedback } = useFeedback();
    const { trackEvent } = useAnalytics();
    const [book, setBook] = useState<Book | null>(null);
    const [chapterRosterIncomplete, setChapterRosterIncomplete] = useState(false);
    const releaseValue = typeof book?.nextScheduledReleaseAt === 'string' ? book.nextScheduledReleaseAt.trim() : '';
    const releaseMonth = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(releaseValue) ? releaseValue : '';
    const releaseMonthLabel = releaseMonth ? new Date(`${releaseMonth}-01T00:00:00Z`).toLocaleDateString(undefined, {
        month: 'long', year: 'numeric', timeZone: 'UTC',
    }) : '';
    const { floatingRelease, releaseDayKey, releaseCalendarDate, nextReleaseTime, releaseDateUnavailable } = storyReleasePresentation(book?.nextScheduledReleaseAt);
    // A date or month without a zone is not an instant. Wait until the
    // whole recorded period has ended even in UTC−12 before calling it past.
    const releaseMonthEnd = releaseMonth ? new Date(`${releaseMonth}-01T00:00:00Z`) : null;
    if (releaseMonthEnd) releaseMonthEnd.setUTCMonth(releaseMonthEnd.getUTCMonth() + 1);
    const calendarPeriodEnd = releaseCalendarDate ? releaseCalendarDate.getTime() + 36 * 3_600_000
        : releaseMonthEnd ? releaseMonthEnd.getTime() + 12 * 3_600_000 : NaN;
    const releaseClock = useReleaseClock(Number.isFinite(nextReleaseTime) ? nextReleaseTime : calendarPeriodEnd);
    const releaseUpcoming = nextReleaseTime > releaseClock;
    const calendarAnnouncementPassed = Number.isFinite(calendarPeriodEnd) && releaseClock >= calendarPeriodEnd;
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [loadAttempt, setLoadAttempt] = useState(0);
    // Library and profile mutations replace the user object. Only changes to
    // the viewer's access should reload the story's account-specific data.
    const bookAccessKey = JSON.stringify([bookId, currentUser?.id ?? null, currentUser?.dateOfBirth ?? null, currentUser?.allowMatureContent ?? false]);
    const [loadedBookAccessKey, setLoadedBookAccessKey] = useState<string | null>(null);
    const [releaseCheck, setReleaseCheck] = useState<{ scope: string; status: 'pending' | 'failed' | 'checked' | 'new' | 'refreshed' | 'unconfirmed'; origin: 'overview' | 'chapters'; firstNewChapterId?: string; missingPriorReleases?: number } | null>(null);
    const releaseRequest = useRef<symbol | null>(null);
    const keyboardReleaseCheck = useRef<{ scope: string; button: HTMLButtonElement; origin: 'overview' | 'chapters' } | null>(null);
    const latestReleaseLink = useRef<HTMLAnchorElement>(null);
    const releaseScope = JSON.stringify([bookAccessKey, loadAttempt]);
    const currentReleaseCheck = releaseCheck?.scope === releaseScope ? releaseCheck.status : null;
    const chapterListRefresh = releaseCheck?.origin === 'chapters' ? currentReleaseCheck : null;
    const missingPriorReleases = currentReleaseCheck ? releaseCheck?.missingPriorReleases ?? 0 : 0;
    const chapterAvailabilityNotice = missingPriorReleases === 1 ? 'A previously released chapter is no longer listed.'
        : missingPriorReleases > 1 ? 'Some previously released chapters are no longer listed.' : '';
    useLayoutEffect(() => () => { releaseRequest.current = null; }, [releaseScope]);
    useLayoutEffect(() => {
        const check = keyboardReleaseCheck.current;
        if (!check || !currentReleaseCheck) return;
        if (check.scope !== releaseScope || document.activeElement !== check.button) {
            keyboardReleaseCheck.current = null;
            return;
        }
        const statusId = check.origin === 'overview' ? 'story-release-check-status' : 'story-partial-chapter-list-status';
        if (currentReleaseCheck === 'pending') {
            revealPlanningFieldFeedback(check.button, statusId);
            return;
        }
        keyboardReleaseCheck.current = null;
        const target = check.origin === 'overview' && currentReleaseCheck === 'new' ? latestReleaseLink.current ?? check.button : check.button;
        if (target !== check.button) target.focus({ preventScroll: true });
        revealPlanningFieldFeedback(target, statusId);
    }, [currentReleaseCheck, releaseScope]);
    const checkLatestChapters = async (origin: 'overview' | 'chapters' = 'overview') => {
        if (releaseRequest.current || !book || loadedBookAccessKey !== bookAccessKey) return;
        const request = Symbol();
        releaseRequest.current = request;
        const previouslyPublished = new Set(book.chapters.filter(chapter => chapter.status === 'published').map(chapter => chapter.id));
        const earlierRosterIncomplete = chapterRosterIncomplete
            || book.chapters.some(chapter => !['published', 'scheduled', 'draft'].includes(chapter.status));
        setReleaseCheck({ scope: releaseScope, origin, status: 'pending' });
        try {
            const fresh = await api.getBookById(bookId);
            if (releaseRequest.current !== request) return;
            if (!fresh || fresh.id !== bookId || fresh.chapterRosterIncomplete || !Array.isArray(fresh.chapters)) throw new Error('Chapter list unavailable');
            const freshChapters = storyChapterRows(fresh.chapters);
            if (!freshChapters.length && previouslyPublished.size > 0) throw new Error('The released chapter list unexpectedly came back empty.');
            if (fresh.chapters.some(chapter => !chapter || typeof chapter.id !== 'string' || !chapter.id.trim()
                || (previouslyPublished.has(chapter.id) && !['published', 'scheduled', 'draft'].includes(chapter.status)))) {
                throw new Error('Chapter list unavailable');
            }
            const newRelease = earlierRosterIncomplete ? undefined
                : freshChapters.find(chapter => chapter.status === 'published' && !previouslyPublished.has(chapter.id));
            const nextPublished = new Set(freshChapters.filter(chapter => chapter.status === 'published').map(chapter => chapter.id));
            const missingPriorReleases = earlierRosterIncomplete ? 0 : [...previouslyPublished].filter(id => !nextPublished.has(id)).length;
            const freshReleaseStatusIncomplete = freshChapters.some(chapter => !['published', 'scheduled', 'draft'].includes(chapter.status));
            setChapterRosterIncomplete(false);
            setBook(previous => {
                if (previous?.id !== bookId) return previous;
                const known = new Map(previous.chapters.map(chapter => [chapter.id, chapter]));
                return {
                    ...previous,
                    nextScheduledReleaseAt: fresh.nextScheduledReleaseAt,
                    chapters: freshChapters.map(chapter => {
                        const same = known.get(chapter.id);
                        return same && same.status === chapter.status ? { ...chapter, likesCount: same.likesCount, isLiked: same.isLiked } : chapter;
                    }),
                };
            });
            setReleaseCheck({ scope: releaseScope, origin, status: earlierRosterIncomplete ? 'refreshed' : newRelease ? 'new' : freshReleaseStatusIncomplete ? 'unconfirmed' : 'checked', firstNewChapterId: newRelease?.id, missingPriorReleases });
        } catch {
            if (releaseRequest.current === request) setReleaseCheck({ scope: releaseScope, origin, status: 'failed' });
        } finally {
            if (releaseRequest.current === request) releaseRequest.current = null;
        }
    };
    const checkLatestChaptersFrom = (origin: 'overview' | 'chapters') => (event: React.MouseEvent<HTMLButtonElement>) => {
        if (releaseRequest.current) return;
        keyboardReleaseCheck.current = event.detail === 0 && document.activeElement === event.currentTarget
            ? { scope: releaseScope, button: event.currentTarget, origin } : null;
        void checkLatestChapters(origin);
    };
    const [storyErrorRetryKey, setStoryErrorRetryKey] = useState<string | null>(null);
    const retryingStoryError = isLoading && storyErrorRetryKey === bookAccessKey;
    const [unavailableStoryRetryKey, setUnavailableStoryRetryKey] = useState<string | null>(null);
    const checkedUnavailableStory = unavailableStoryRetryKey === bookAccessKey;
    const retryingUnavailableStory = isLoading && checkedUnavailableStory;
    const pendingKeyboardStoryRetry = useRef<{ accessKey: string; origin: 'story' | 'chapters'; trigger: HTMLButtonElement } | null>(null);
    const storyLoadRetry = useRef<HTMLButtonElement>(null);
    const chapterListRetry = useRef<HTMLButtonElement>(null);
    const storyLoadHeading = useRef<HTMLHeadingElement>(null);
    const retryStory = (event: React.MouseEvent<HTMLButtonElement>, origin: 'story' | 'chapters' = 'story') => {
        if (isLoading) return;
        const trigger = event.currentTarget;
        pendingKeyboardStoryRetry.current = event.detail === 0 && document.activeElement === trigger
            ? { accessKey: bookAccessKey, origin, trigger } : null;
        if (origin === 'story' && loadError) setStoryErrorRetryKey(bookAccessKey);
        else if (origin === 'story' && !book) setUnavailableStoryRetryKey(bookAccessKey);
        setIsLoading(true);
        setLoadAttempt(value => value + 1);
    };
    useLayoutEffect(() => {
        if (retryingStoryError && storyLoadRetry.current) {
            revealPlanningFieldFeedback(storyLoadRetry.current, 'story-load-error');
        } else if (storyErrorRetryKey !== null) {
            setStoryErrorRetryKey(null);
        }
    }, [bookAccessKey, retryingStoryError, storyErrorRetryKey]);
    useLayoutEffect(() => {
        if (!unavailableStoryRetryKey) return;
        if (unavailableStoryRetryKey !== bookAccessKey || book || (!isLoading && loadError)) {
            setUnavailableStoryRetryKey(null);
        } else if (storyLoadRetry.current) {
            revealPlanningFieldFeedback(storyLoadRetry.current, 'story-unavailable-recheck-status');
        }
    }, [book, bookAccessKey, isLoading, loadError, unavailableStoryRetryKey]);
    useEffect(() => {
        const pending = pendingKeyboardStoryRetry.current;
        if (!pending) return;
        if (pending.accessKey !== bookAccessKey) { pendingKeyboardStoryRetry.current = null; return; }
        if (isLoading || loadedBookAccessKey !== bookAccessKey) return;
        pendingKeyboardStoryRetry.current = null;
        if (document.activeElement !== document.body && document.activeElement !== pending.trigger) return;
        const target = loadError || !book ? storyLoadRetry.current : pending.origin === 'chapters'
            ? chapterListRetry.current ?? chapterListHeadingRef.current ?? storyLoadHeading.current
            : storyLoadHeading.current;
        target?.focus({ preventScroll: true });
        if (pending.origin === 'chapters') target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        else if (target && loadError) revealPlanningFieldFeedback(target, 'story-load-error');
    }, [book, bookAccessKey, isLoading, loadError, loadedBookAccessKey]);
    const [authorBooks, setAuthorBooks] = useState<Book[]>([]);
    const markAuthorStoryForReturn = (event: React.MouseEvent<HTMLElement>) => {
        if (event.detail !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('.ww-book-info h3 a[href]');
        if (!link || document.activeElement !== link) return;
        const entryId = readHistoryState().wordWeftEntryId;
        if (entryId) updateHistoryState({ wordWeftAuthorStoryReturn: { entryId, bookId, viewerId: currentUser?.id ?? null, href: link.getAttribute('href') } });
    };
    const [authorBooksStatus, setAuthorBooksStatus] = useState<'idle' | 'loading' | 'ready' | 'partial' | 'error'>('idle');
    const [authorBooksAttempt, setAuthorBooksAttempt] = useState(0);
    const [retriedAuthorBooksScope, setRetriedAuthorBooksScope] = useState<string | null>(null);
    const otherStoriesShelf = useRef<HTMLElement>(null);
    const otherStoriesHeading = useRef<HTMLHeadingElement>(null);
    const otherStoriesRetry = useRef<HTMLButtonElement>(null);
    const otherStoriesLoading = useRef<HTMLParagraphElement>(null);
    const [missingRecommendedStoryFor, setMissingRecommendedStoryFor] = useState<string | null>(null);
    const focusMissingRecommendation = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (focusMissingRecommendation.current !== bookAccessKey || missingRecommendedStoryFor !== bookAccessKey) return;
        focusMissingRecommendation.current = null;
        if (document.activeElement !== document.body) return;
        const heading = otherStoriesHeading.current;
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [bookAccessKey, missingRecommendedStoryFor]);
    const authorRetryDestination = useRef<{ key: string; trigger: HTMLButtonElement } | null>(null);
    useEffect(() => {
        const retry = authorRetryDestination.current;
        if (!retry) return;
        if (retry.key !== bookAccessKey) { authorRetryDestination.current = null; return; }
        if (authorBooksStatus === 'loading') {
            const status = otherStoriesLoading.current;
            if (status && (document.activeElement === document.body || document.activeElement === retry.trigger)) {
                status.focus({ preventScroll: true });
                const rect = status.getBoundingClientRect();
                const height = window.visualViewport?.height ?? window.innerHeight;
                if (rect.top < 96 || rect.bottom > height - 68) status.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
            return;
        }
        authorRetryDestination.current = null;
        if (document.activeElement !== document.body && document.activeElement !== retry.trigger && document.activeElement !== otherStoriesLoading.current) return;
        const entry = readHistoryState();
        const previous = entry.wordWeftAuthorStoryReturn;
        const restored = isCurrentHistoryTraversal() && previous?.entryId && previous.entryId === entry.wordWeftEntryId
            && previous.bookId === bookId && previous.viewerId === (currentUser?.id ?? null)
            ? Array.from(otherStoriesShelf.current?.querySelectorAll<HTMLAnchorElement>('.ww-book-info h3 a[href]') ?? [])
                .find(link => link.getAttribute('href') === previous.href) : null;
        const target = restored ?? (authorBooksStatus === 'error' || authorBooksStatus === 'partial' ? otherStoriesRetry.current
            : otherStoriesShelf.current?.querySelector<HTMLAnchorElement>('.ww-book-info h3 a[href]') ?? otherStoriesHeading.current);
        if (restored) {
            restored.focus({ preventScroll: true });
            restored.scrollIntoView({ block: 'center', behavior: 'instant' });
        } else target?.focus();
    }, [authorBooksStatus, authorBooks, bookAccessKey, bookId, currentUser?.id]);

    useEffect(() => {
        if (!isCurrentHistoryTraversal() || isLoading || (authorBooksStatus !== 'ready' && authorBooksStatus !== 'partial') || loadedBookAccessKey !== bookAccessKey) return;
        const entry = readHistoryState();
        const destination = entry.wordWeftAuthorStoryReturn;
        if (!destination || destination.entryId !== entry.wordWeftEntryId || destination.bookId !== bookId || destination.viewerId !== (currentUser?.id ?? null)) return;
        const link = Array.from(otherStoriesShelf.current?.querySelectorAll<HTMLAnchorElement>('.ww-book-info h3 a[href]') || [])
            .find(candidate => candidate.getAttribute('href') === destination.href);
        const frame = requestAnimationFrame(() => {
            if (link?.isConnected || authorBooksStatus === 'ready') {
                updateHistoryState({ wordWeftAuthorStoryReturn: null });
            }
            if (!link?.isConnected) {
                if (authorBooksStatus === 'ready') focusMissingRecommendation.current = bookAccessKey;
                setMissingRecommendedStoryFor(bookAccessKey);
                if (authorBooksStatus === 'ready') return;
            } else setMissingRecommendedStoryFor(null);
            if (document.activeElement !== document.body) return;
            const target = link?.isConnected ? link : otherStoriesHeading.current;
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [authorBooks, authorBooksStatus, bookAccessKey, bookId, currentUser?.id, isLoading, loadedBookAccessKey]);

    const chapterSearchViewer = currentUser?.id ?? null;
    const restoreChapterSearch = (id: string, viewerId: string | null) => {
        const saved = readHistoryState().wordWeftChapterSearch;
        return saved?.bookId === id && saved.viewerId === viewerId && typeof saved.query === 'string'
            ? saved.query : '';
    };
    const [chapterSearch, updateChapterSearch] = useState(() => restoreChapterSearch(bookId, chapterSearchViewer));
    const [chapterSearchPasteWarning, setChapterSearchPasteWarning] = useState(false);
    const [pausedChapterSearch, setPausedChapterSearch] = useState<string | null>(null);
    const chapterSearchLimit = 200;
    const chapterSearchRef = useRef<HTMLInputElement>(null);
    const focusChapterFinder = (selectQuery = false) => {
        const field = chapterSearchRef.current;
        if (!field) return;
        field.focus({ preventScroll: true });
        if (selectQuery) field.select();
        field.scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    const [composingChapterSearch, setComposingChapterSearch] = useState<string | null>(null);
    const chapterSearchComposing = useRef(false);
    useEffect(() => { chapterSearchComposing.current = false; setComposingChapterSearch(null); setChapterSearchPasteWarning(false); setPausedChapterSearch(null); updateChapterSearch(restoreChapterSearch(bookId, chapterSearchViewer)); }, [bookId, chapterSearchViewer]);
    const setChapterSearch = (query: string, preservePaused = false) => {
        if (!preservePaused) setPausedChapterSearch(null);
        setChapterSearchPasteWarning(false);
        chapterSearchComposing.current = false;
        setComposingChapterSearch(null);
        updateChapterSearch(query);
        if (window.location.pathname === `/book/${encodeURIComponent(bookId)}`) {
            updateHistoryState({ wordWeftChapterSearch: { bookId, viewerId: chapterSearchViewer, query } });
        }
    };
    const [isShareModalOpen, setIsShareModalOpen] = useState(false);
    const [isReportModalOpen, setIsReportModalOpen] = useState(false);
    const [readingProgress, setReadingProgress] = useState<BookProgress | null>(null);
    const [readingPlaceStatus, setReadingPlaceStatus] = useState<'checking' | 'ready' | 'unavailable'>('checking');
    const [readingPlaceAttempt, setReadingPlaceAttempt] = useState(0);
    const [readingPlaceRetryScope, setReadingPlaceRetryScope] = useState<string | null>(null);
    const retryingReadingPlace = readingPlaceStatus === 'checking' && readingPlaceRetryScope === bookAccessKey;
    const readingPlaceRevision = useRef(0);
    const readingPlaceRetry = useRef<HTMLButtonElement>(null);
    const readingPlaceAction = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null);
    const alternatePreviewAction = useRef<HTMLAnchorElement>(null);
    const keyboardReadingPlaceRetry = useRef<{ ownerId: string | undefined; bookId: string; trigger: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        const retry = readingPlaceRetry.current;
        if (retryingReadingPlace && retry) revealPlanningFieldFeedback(retry, 'story-reading-place-status');
        else if (readingPlaceRetryScope !== null) setReadingPlaceRetryScope(null);
    }, [readingPlaceRetryScope, retryingReadingPlace]);
    useLayoutEffect(() => {
        const request = keyboardReadingPlaceRetry.current;
        if (!request || readingPlaceStatus === 'checking') return;
        keyboardReadingPlaceRetry.current = null;
        if (request.ownerId !== currentUser?.id || request.bookId !== bookId ||
            (document.activeElement !== document.body && document.activeElement !== request.trigger)) return;
        (readingPlaceStatus === 'ready' ? readingPlaceAction.current : readingPlaceRetry.current)?.focus();
    }, [readingPlaceStatus, currentUser?.id, bookId]);

    const [allReviews, setAllReviews] = useState<Review[]>([]);
    const [reviewsLoading, setReviewsLoading] = useState(true);
    const [reviewsError, setReviewsError] = useState('');
    const [partialReviews, setPartialReviews] = useState(false);
    const keepReadableReviewsOnReload = useRef(false);
    const [reviewsAttempt, setReviewsAttempt] = useState(0);
    const reviewRecoveryHeading = useRef<HTMLHeadingElement>(null);
    const reviewRetryProgress = useRef<HTMLParagraphElement>(null);
    const reviewRetryButton = useRef<HTMLButtonElement>(null);
    const keyboardReviewRetry = useRef<{ bookId: string; viewerId: string | null; trigger: HTMLButtonElement } | null>(null);
    const guideQuery = new URLSearchParams(window.location.search).get('tab');
    const requestedGuideTab = guideQuery === 'chapters' ? 'Chapters' : guideQuery === 'reviews' ? 'Reviews' : guideQuery === 'characters' ? 'Characters' : guideQuery === 'story-bible' ? 'Story Bible' : null;
    const storyTabs = ['Chapters', 'Characters', 'Story Bible', 'Reviews'] as const;
    const storyTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const storyViewerId = currentUser?.id ?? null;
    const primaryAuthorLink = useRef<HTMLAnchorElement>(null);
    const rememberPrimaryAuthor = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const entryId = readHistoryState().wordWeftEntryId;
        const href = event.currentTarget.getAttribute('href');
        updateHistoryState({ wordWeftStoryAuthorReturn: entryId && href && event.detail === 0 && document.activeElement === event.currentTarget
            ? { entryId, bookId, viewerId: storyViewerId, href } : undefined });
    };
    useEffect(() => {
        if (!isCurrentHistoryTraversal() || isLoading || loadedBookAccessKey !== bookAccessKey) return;
        const state = readHistoryState();
        const saved = state.wordWeftStoryAuthorReturn;
        if (!saved || saved.entryId !== state.wordWeftEntryId || saved.bookId !== bookId || saved.viewerId !== storyViewerId) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftStoryAuthorReturn: undefined });
            const target = primaryAuthorLink.current;
            if (!target?.isConnected || target.getAttribute('href') !== saved.href
                || (document.activeElement !== document.body && document.activeElement !== storyLoadHeading.current)) return;
            target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [book, bookAccessKey, bookId, isLoading, loadedBookAccessKey, storyViewerId]);
    const initialStoryTab = (): typeof storyTabs[number] => {
        // A fresh link opens its requested tab; Back reopens the tab actually used on that visit.
        if (requestedGuideTab && (!isCurrentHistoryTraversal() || window.location.hash === '#published-chapters')) return requestedGuideTab;
        const saved = readHistoryState().wordWeftStoryTab;
        return saved?.bookId === bookId && saved.viewerId === storyViewerId && storyTabs.includes(saved.tab)
            ? saved.tab : requestedGuideTab ?? 'Chapters';
    };
    const [activeTab, setActiveTab] = useState<typeof storyTabs[number]>(initialStoryTab);
    type StorySignInOrigin = 'library' | 'review' | 'bookmark-header' | 'report-header';
    const returnedStoryActionScope = useRef<string | null>(null);
    const storySignInActions = useRef<Record<StorySignInOrigin, HTMLButtonElement | null>>({ library: null, review: null, 'bookmark-header': null, 'report-header': null });
    const rememberStorySignIn = (event: React.MouseEvent<HTMLButtonElement>, origin: StorySignInOrigin) => {
        if (currentUser) return;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftStorySignInReturn: entryId && event.detail === 0 && document.activeElement === event.currentTarget
            ? { entryId, bookId, origin } : undefined });
    };
    useEffect(() => {
        if (!isCurrentHistoryTraversal() || isLoading || loadedBookAccessKey !== bookAccessKey) return;
        const state = readHistoryState();
        const destination = state.wordWeftStorySignInReturn;
        if (!destination || destination.entryId !== state.wordWeftEntryId || destination.bookId !== bookId ||
            (destination.origin !== 'library' && destination.origin !== 'review' && destination.origin !== 'bookmark-header' && destination.origin !== 'report-header' &&
                (destination.origin !== 'chapter-like' || typeof destination.chapterId !== 'string'
                    || !['rail', 'chapters'].includes(destination.surface)))) return;
        const chapterLike = destination.origin === 'chapter-like';
        const chapterList = destination.surface === 'rail' ? chapterRailRef.current : fullChapterListRef.current;
        const action = chapterLike
            ? Array.from(chapterList?.querySelectorAll<HTMLButtonElement>('button[data-chapter-like]') ?? [])
                .find(control => control.dataset.chapterLike === destination.chapterId && control.getClientRects().length)
            : storySignInActions.current[destination.origin as StorySignInOrigin];
        if (!currentUser && !action) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftStorySignInReturn: null });
            if (currentUser || document.activeElement !== document.body || !action?.isConnected) return;
            returnedStoryActionScope.current = bookAccessKey;
            action.focus({ preventScroll: true });
            const bounds = action.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            const nav = document.querySelector('.v2-nav-wrap');
            const top = (destination.origin === 'bookmark-header' || destination.origin === 'report-header') ? (nav?.getBoundingClientRect().bottom ?? 0) : 96;
            if (bounds.top < top || bounds.bottom > height - 68) {
                action.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, bookAccessKey, bookId, chapterSearch, currentUser, isLoading, loadedBookAccessKey]);

    const [initialReviewReplies] = useState(() => {
        if (!isCurrentHistoryTraversal() || initialStoryTab() !== 'Reviews') return null;
        const state = readHistoryState();
        const saved = state.wordWeftReviewReplies;
        if (!saved || !state.wordWeftEntryId || saved.entryId !== state.wordWeftEntryId ||
            saved.bookId !== bookId || saved.viewerId !== storyViewerId || !Array.isArray(saved.ids)) return null;
        return saved.ids.filter((id: unknown): id is string => typeof id === 'string').slice(-20);
    });
    const reviewRepliesToRestore = useRef(initialReviewReplies);
    useEffect(() => {
        if (activeTab !== 'Reviews' || (!reviewsLoading && !reviewsError && allReviews.length > 0)) {
            reviewRepliesToRestore.current = null;
        }
    }, [activeTab, allReviews, reviewsLoading, reviewsError]);
    const rememberReviewReplies = (id: string, open: boolean) => {
        if (window.location.pathname !== `/book/${encodeURIComponent(bookId)}` || activeTab !== 'Reviews') return;
        const state = readHistoryState();
        const entryId = state.wordWeftEntryId;
        if (!entryId) return;
        const saved = state.wordWeftReviewReplies;
        const ids: string[] = saved?.entryId === entryId && saved.bookId === bookId && saved.viewerId === storyViewerId &&
            Array.isArray(saved.ids) ? saved.ids.filter((value: unknown): value is string => typeof value === 'string' && value !== id) : [];
        if (open) ids.push(id);
        updateHistoryState({ wordWeftReviewReplies: ids.length ? { entryId, bookId, viewerId: storyViewerId, ids: ids.slice(-20) } : undefined });
    };
    useEffect(() => {
        const pending = keyboardReviewRetry.current;
        if (!pending) return;
        if (activeTab !== 'Reviews' || pending.bookId !== bookId || pending.viewerId !== storyViewerId) {
            keyboardReviewRetry.current = null;
            return;
        }
        const focusIfStillRetrying = (target: HTMLElement | null) => {
            const active = document.activeElement;
            if (!target || (active !== document.body && active !== pending.trigger && active !== reviewRetryProgress.current)) return;
            target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            if (bounds.top < 96 || bounds.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
        };
        if (reviewsLoading) {
            focusIfStillRetrying(reviewRetryProgress.current);
            return;
        }
        keyboardReviewRetry.current = null;
        focusIfStillRetrying((reviewsError || partialReviews ? reviewRetryButton : reviewRecoveryHeading).current);
    }, [activeTab, bookId, partialReviews, reviewsError, reviewsLoading, storyViewerId]);
    const [returnedChapterUnavailable, setReturnedChapterUnavailable] = useState(false);
    useEffect(() => { setReturnedChapterUnavailable(false); }, [bookId, chapterSearch, storyViewerId]);
    const chapterListHeadingRef = useRef<HTMLHeadingElement>(null);
    const fullChapterListRef = useRef<HTMLDivElement>(null);
    const chapterSearchResultRef = useRef<HTMLParagraphElement>(null);
    const chapterRailRef = useRef<HTMLElement>(null);
    const chapterRailScrollRef = useRef<HTMLDivElement>(null);
    const [chapterRailClips, setChapterRailClips] = useState(false);
    useEffect(() => {
        const rail = chapterRailScrollRef.current;
        if (!rail) { setChapterRailClips(false); return; }
        const measure = () => setChapterRailClips(rail.scrollHeight > rail.clientHeight + 1);
        measure();
        if (typeof ResizeObserver !== 'function') return;
        const observer = new ResizeObserver(measure);
        observer.observe(rail);
        Array.from(rail.children).forEach(child => observer.observe(child));
        return () => observer.disconnect();
    }, [book, isLoading]);
    useEffect(() => {
        if (!isCurrentHistoryTraversal() || isLoading || loadedBookAccessKey !== bookAccessKey) return;
        const state = readHistoryState();
        const destination = state.wordWeftChapterReturn;
        if (!destination || destination.entryId !== state.wordWeftEntryId || destination.bookId !== bookId ||
            destination.viewerId !== storyViewerId || typeof destination.chapterId !== 'string') return;
        if (destination.origin === 'primary' || destination.origin === 'alternate-preview') {
            const alternate = destination.origin === 'alternate-preview';
            if (!alternate && readingPlaceStatus === 'checking' && readingPlaceAction.current instanceof HTMLButtonElement && readingPlaceAction.current.disabled) return;
            const frame = requestAnimationFrame(() => {
                updateHistoryState({ wordWeftChapterReturn: null });
                if (document.activeElement !== document.body) return;
                const action = alternate
                    ? alternatePreviewAction.current?.dataset.chapterId === destination.chapterId ? alternatePreviewAction.current : null
                    : readingPlaceAction.current;
                const target = action && !(action instanceof HTMLButtonElement && action.disabled) ? action : storyLoadHeading.current;
                if (!target?.isConnected) return;
                target.focus({ preventScroll: true });
                const bounds = target.getBoundingClientRect();
                const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
                if (bounds.top < 96 || bounds.bottom > viewportHeight - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
            return () => cancelAnimationFrame(frame);
        }
        const isOpeningShortcut = destination.origin === 'rail-opening';
        const isNewReleaseReturn = destination.origin === 'new-release';
        const isRail = destination.origin === 'rail' || isOpeningShortcut;
        if (!isRail && !isNewReleaseReturn && activeTab !== 'Chapters') return;
        const originList = isRail ? chapterRailRef.current : fullChapterListRef.current;
        const targetAttribute = isOpeningShortcut ? 'data-story-opening-chapter' : 'data-chapter-read';
        const selector = `a[${targetAttribute}="${CSS.escape(destination.chapterId)}"]`;
        const target = originList?.querySelector<HTMLElement>(selector)
            ?? (isNewReleaseReturn ? chapterRailRef.current?.querySelector<HTMLElement>(selector)
                ?? (activeTab !== 'Chapters' ? chapterRailRef.current?.querySelector<HTMLButtonElement>('.ww-story-view-contents') : null) : null);
        if (!target && (isRail || !book)) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftChapterReturn: null });
            const keyboard = destination.keyboard !== false;
            if (!target) {
                if (!keyboard) return;
                setReturnedChapterUnavailable(true);
                if (document.activeElement === document.body) {
                    const fallback = chapterSearchRef.current ?? chapterListHeadingRef.current;
                    fallback?.focus({ preventScroll: true });
                    fallback?.scrollIntoView({ block: 'center', behavior: 'instant' });
                }
                return;
            }
            if (!target.isConnected || document.activeElement !== document.body) return;
            if (keyboard) target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            if (!target.contains(hit) || bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, book, bookAccessKey, isLoading, loadedBookAccessKey, storyViewerId, bookId, chapterSearch, readingPlaceStatus]);
    const currentChapterLinkRef = useRef<HTMLAnchorElement>(null);
    const reviewEntryScrolled = useRef<string | null>(null);
    useEffect(() => {
        setActiveTab(initialStoryTab());
        reviewEntryScrolled.current = null;
    }, [bookId, requestedGuideTab, storyViewerId]);
    useEffect(() => {
        if (window.location.pathname !== `/book/${encodeURIComponent(bookId)}`) return;
        updateHistoryState({ wordWeftStoryTab: { bookId, viewerId: storyViewerId, tab: activeTab } });
    }, [bookId, activeTab, storyViewerId]);
    useEffect(() => {
        if (!requestedGuideTab || isLoading || !book || loadedBookAccessKey !== bookAccessKey || activeTab !== requestedGuideTab || reviewEntryScrolled.current === bookId) return;
        const frame = requestAnimationFrame(() => {
            reviewEntryScrolled.current = bookId;
            // Do not scroll the newly restored keyboard control out of view.
            if (returnedStoryActionScope.current === bookAccessKey) return;
            // The route surface restores the exact Contents heading for this fragment.
            if (requestedGuideTab === 'Chapters' && window.location.hash === '#published-chapters') return;
            document.getElementById('story-guide-tabs')?.scrollIntoView({ behavior: 'instant', block: 'start' });
        });
        return () => cancelAnimationFrame(frame);
    }, [requestedGuideTab, activeTab, isLoading, book, bookId, loadedBookAccessKey, bookAccessKey]);
    const [userRating, setUserRating] = useState(0);
    const [hoverRating, setHoverRating] = useState(0);
    const [userComment, setUserComment] = useState('');
    const reviewCharacterLimit = 5000;
    const submittedReviewText = userComment.trim();
    const reviewCharacterCount = submittedReviewText.length;
    const reviewOverLimit = reviewCharacterCount > reviewCharacterLimit;
    const [isEditingReview, setIsEditingReview] = useState(false);
    const [isReviewComposeOpen, setIsReviewComposeOpen] = useState(false);
    const [unconfirmedReview, setUnconfirmedReview] = useState<{
        bookId: string; userId: string; rating: number; comment: string; newReview: boolean;
    } | null>(null);
    const reviewNeedsCheck = unconfirmedReview?.bookId === bookId && unconfirmedReview.userId === currentUser?.id
        ? unconfirmedReview : null;
    const [reviewConflict, setReviewConflict] = useState<{ bookId: string; userId: string } | null>(null);
    const keepReviewDraft = reviewConflict?.bookId === bookId && reviewConflict.userId === currentUser?.id;
    // Share nudge state
    const [showLibraryNudge, setShowLibraryNudge, libraryNudgeInteraction] = useSharePrompt(bookAccessKey, 6000);
    const [showReviewShareNudge, setShowReviewShareNudge, reviewNudgeInteraction] = useSharePrompt(bookAccessKey, 10000);
    const [deletedReviewReceipt, setDeletedReviewReceipt] = useState<{bookId: string; reviewerId: string; checked?: boolean} | null>(null);
    const [updatedReviewReceipt, setUpdatedReviewReceipt] = useState<{ bookId: string; reviewerId: string; reviewId: string } | null>(null);

    const currentUserReview = useMemo(() => {
        if (!currentUser) return null;
        return allReviews.find(r => r.userId === currentUser.id && reviewBelongsToStory(r, bookId));
    }, [allReviews, currentUser, bookId]);

    const reviewPresenceUnconfirmed = !!currentUser && !currentUserReview && partialReviews;
    const storedReviewRating = readReviewRating(currentUserReview?.rating);
    const editableReviewRating = storedReviewRating !== null && Number.isInteger(storedReviewRating) ? storedReviewRating : 0;
    const reviewHasUnsavedChanges = userRating !== editableReviewRating
        || userComment !== (currentUserReview?.comment ?? '');
    const reviewUnchanged = !!currentUserReview && !reviewHasUnsavedChanges;

    // Manage Shelves State
    const [isManageShelvesModalOpen, setIsManageShelvesModalOpen] = useState(false);
    const [selectedShelfIds, setSelectedShelfIds] = useState<Set<string>>(new Set());
    const [isSavingShelves, setIsSavingShelves] = useState(false);
    const [shelfQuery, setShelfQuery] = useState('');
    const [shelfQueryDraft, setShelfQueryDraft] = useState<string | null>(null);
    const [showSelectedShelves, setShowSelectedShelves] = useState(false);
    const composingShelfQuery = useRef(false);
    useEffect(() => {
        if (isManageShelvesModalOpen) return;
        composingShelfQuery.current = false;
        setShelfQueryDraft(null);
        setShowSelectedShelves(false);
    }, [isManageShelvesModalOpen]);
    const shelfSearchInput = useRef<HTMLInputElement>(null);
    const clearShelfSearch = () => {
        composingShelfQuery.current = false;
        setShelfQueryDraft(null);
        setShelfQuery('');
        setRevealedCreatedShelfId(null);
        shelfSearchInput.current?.focus();
    };
    const [revealedCreatedShelfId, setRevealedCreatedShelfId] = useState<string | null>(null);
    const [shelfSort, setShelfSort] = useState<'name'|'recent'>('name');
    const [newShelfName, setNewShelfName] = useState('');
    const shelfNameLimit = 100;
    const shelfNameLength = newShelfName.trim().length;
    const shelfNameTooLong = shelfNameLength > shelfNameLimit;
    const [newShelfVisibility, setNewShelfVisibility] = useState<'PRIVATE'|'PUBLIC'>('PRIVATE');
    const [inlineShelfCheck, setInlineShelfCheck] = useState<{ scope: string; name: string; visibility: 'PRIVATE' | 'PUBLIC'; previousIds: Set<string> } | null>(null);
    const inlineShelfScope = useRef(bookAccessKey);
    inlineShelfScope.current = bookAccessKey;
    const inlineShelfInFlight = useRef<symbol | null>(null);
    const confirmedInlineShelfFocus = useRef<{ scope: string; id: string; trigger: HTMLButtonElement } | null>(null);
    const pendingInlineShelf = inlineShelfCheck?.scope === bookAccessKey ? inlineShelfCheck : null;
    const [shelfError, setShelfError] = useState('');
    const [shelfStatus, setShelfStatus] = useState('');
    const [shelfSavedFor, setShelfSavedFor] = useState<{ bookId: string; viewerId: string } | null>(null);
    const customShelves = (currentUser?.library ?? [])
        .filter(shelf => !['all','reading','toread','completed','1'].includes(shelf.id))
        .map(shelf => ({ ...shelf, name: typeof shelf.name === 'string' && shelf.name.trim() ? shelf.name.trim() : 'Untitled shelf' }));
    const duplicateInlineShelfName = !pendingInlineShelf && !!shelfNameLength && customShelves.some(shelf =>
        shelf.name.trim().normalize('NFC').toLocaleLowerCase() === newShelfName.trim().normalize('NFC').toLocaleLowerCase());
    const distinctShelfBookCount = (shelf: Shelf) => new Set(shelf.books.flatMap(book =>
        typeof book?.id === 'string' && book.id.trim() ? [book.id] : [])).size;
    const savedShelfIds = customShelves.filter(shelf => shelf.books.some(story => story.id === bookId)).map(shelf => shelf.id);
    const shelfSelectionChanged = selectedShelfIds.size !== savedShelfIds.length || savedShelfIds.some(id => !selectedShelfIds.has(id));
    const canAddStoryToShelf = (shelf: Shelf) => savedShelfIds.includes(shelf.id) || shelf.visibility === 'PRIVATE' ||
        (shelf.visibility === 'PUBLIC' && book?.publicationStatus === 'published');
    const newlySelectedPublicShelves = customShelves.filter(shelf => shelf.visibility === 'PUBLIC'
        && selectedShelfIds.has(shelf.id) && !shelf.books.some(book => book.id === bookId));
    const newlySelectedPublicShelfIds = new Set(newlySelectedPublicShelves.map(shelf => shelf.id));
    const normalizeShelfSearch = (value: string) => value
        .replace(/[\u3000\uFF01-\uFF9F]+/gu, chunk => chunk.normalize('NFKC'))
        .toLocaleLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
    const shelfSearchTerm = normalizeShelfSearch(shelfQuery.trim());
    const matchesShelfQuery = (name: string) => normalizeShelfSearch(name).includes(shelfSearchTerm);
    const isShelfInSearch = (shelf: Shelf) => matchesShelfQuery(shelf.name) || shelf.id === revealedCreatedShelfId;
    const pickerShelves = customShelves.filter(shelf => isShelfInSearch(shelf) || (showSelectedShelves && selectedShelfIds.has(shelf.id))).sort((a,b) => shelfSort === 'name' ? a.name.localeCompare(b.name) : 0);
    const selectedOutsideSearch = shelfSearchTerm ? customShelves.filter(shelf => selectedShelfIds.has(shelf.id) && !isShelfInSearch(shelf)).length : 0;
    const createShelfInline = async (event: React.MouseEvent<HTMLButtonElement>) => {
        const trigger = event.currentTarget;
        const keyboard = event.detail === 0 && document.activeElement === trigger;
        if (!currentUser || inlineShelfInFlight.current || isSavingShelves || (!pendingInlineShelf && (!shelfNameLength || shelfNameTooLong))) return;
        const request = pendingInlineShelf ?? {
            scope: bookAccessKey,
            name: newShelfName.trim(),
            visibility: newShelfVisibility,
            previousIds: new Set(currentUser.library.map(shelf => shelf.id)),
        };
        const operation = Symbol();
        inlineShelfInFlight.current = operation;
        setIsSavingShelves(true);
        setShelfError('');
        setShelfStatus('');
        const stillHere = () => inlineShelfScope.current === request.scope;
        const unconfirmedNotice = 'WordWeft couldn’t confirm the shelf was created. Your name and selections are still here.';
        try {
            const updated = pendingInlineShelf ? await api.getMe() : await api.createShelf(currentUser.id, request.name, request.visibility);
            if (!stillHere()) return;
            const matches = updated?.id === currentUser.id && Array.isArray(updated.library) ? updated.library.filter(shelf =>
                typeof shelf.id === 'string' && !!shelf.id.trim() && !request.previousIds.has(shelf.id)
                && shelf.name === request.name && shelf.visibility === request.visibility) : [];
            if (!updated || matches.length !== 1) {
                setInlineShelfCheck(request);
                setShelfError(unconfirmedNotice);
                return;
            }
            const [created] = matches;
            if (keyboard) confirmedInlineShelfFocus.current = { scope: request.scope, id: created.id, trigger };
            onUserUpdate(updated);
            setSelectedShelfIds(ids => new Set(ids).add(created.id));
            setRevealedCreatedShelfId(matchesShelfQuery(created.name) ? null : created.id);
            setInlineShelfCheck(null);
            setNewShelfName('');
            setNewShelfVisibility('PRIVATE');
            setShelfStatus('Shelf created and selected. Save changes to organize this story.');
        } catch (failure) {
            if (stillHere()) {
                const nameRejected = !pendingInlineShelf && failure instanceof api.ApiError && [400, 409, 422].includes(failure.status);
                if (nameRejected) {
                    setShelfError('This shelf wasn’t created. You can edit the name and try again.');
                } else {
                    setInlineShelfCheck(request);
                    setShelfError(unconfirmedNotice);
                }
            }
        } finally {
            if (inlineShelfInFlight.current === operation) {
                inlineShelfInFlight.current = null;
                setIsSavingShelves(false);
            }
        }
    };
    const [deleteReviewError, setDeleteReviewError] = useState<string | null>(null);
    const [reviewDeleteCheck, setReviewDeleteCheck] = useState<{ scope: string; id: string; rating: Review['rating']; comment: string } | null>(null);
    const pendingReviewDeleteCheck = reviewDeleteCheck?.scope === bookAccessKey ? reviewDeleteCheck : null;
    const reviewDeleteScope = useRef(bookAccessKey);
    reviewDeleteScope.current = bookAccessKey;
    const [reviewDeleteNotice, setReviewDeleteNotice] = useState<{ scope: string; text: string } | null>(null);
    const [libraryRemovalError, setLibraryRemovalError] = useState<string | null>(null);
    const [libraryRemovalCheckScope, setLibraryRemovalCheckScope] = useState<string | null>(null);
    const pendingLibraryRemovalCheck = libraryRemovalCheckScope === bookAccessKey;
    const [confirmation, setConfirmation] = useState<'library' | 'review' | null>(null);
    const [pendingAction, setPendingAction] = useState<string | null>(null);
    const libraryAddInFlight = useRef(false);
    const libraryAddScope = useRef(bookAccessKey);
    libraryAddScope.current = bookAccessKey;
    const [libraryAddCheck, setLibraryAddCheck] = useState<{ scope: string; priorShelfIds: Set<string> } | null>(null);
    const libraryNeedsCheck = libraryAddCheck?.scope === bookAccessKey;
    const [libraryAddReceipt, setLibraryAddReceipt] = useState<{ scope: string; text: string } | null>(null);
    const [libraryAddError, setLibraryAddError] = useState<{ bookId: string; origin: 'header' | 'actions'; scope?: string; message?: string } | null>(null);
    const libraryAddErrorOrigin = libraryAddError?.bookId === bookId && (!libraryAddError.scope || libraryAddError.scope === bookAccessKey) ? libraryAddError.origin : undefined;
    const libraryAddErrorText = libraryAddError?.message || 'Couldn’t add this story. Try again.';
    const [reviewError, setReviewError] = useState<string | null>(null);
    const [pendingChapterLikes, setPendingChapterLikes] = useState<Set<string>>(new Set());
    const reviewDialogRef = useDialog(isReviewComposeOpen, () => setIsReviewComposeOpen(false), pendingAction !== 'save-review');
    const ownReviewHeading = useRef<HTMLHeadingElement>(null);
    const reviewShareReturnTarget = useRef<HTMLHeadingElement | null>(null);
    const libraryShareReturnTarget = useRef<{ scope: string; button: HTMLButtonElement } | null>(null);
    const closeStoryShare = () => {
        const reviewTarget = reviewShareReturnTarget.current;
        const libraryTarget = libraryShareReturnTarget.current;
        const target = reviewTarget ?? libraryTarget?.button;
        reviewShareReturnTarget.current = null;
        libraryShareReturnTarget.current = null;
        setIsShareModalOpen(false);
        if (target) requestAnimationFrame(() => {
            const stillCurrent = reviewTarget ? ownReviewHeading.current === target :
                libraryAddScope.current === libraryTarget?.scope && storySignInActions.current.library === target;
            if (!target.isConnected || !stillCurrent || document.activeElement !== document.body) return;
            target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            if (bounds.top < 96 || bounds.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
    };
    const dismissReviewShareNudge = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (event.detail === 0 && document.activeElement === event.currentTarget) ownReviewHeading.current?.focus();
        setShowReviewShareNudge(false);
    };

    const keyboardReviewSubmission = useRef(false);
    const reviewComposerTrigger = useRef<HTMLButtonElement | null>(null);
    const confirmReviewFocus = useRef<{ bookId: string; userId: string; reviewId: string; trigger: HTMLButtonElement | null } | null>(null);
    useEffect(() => {
        const target = confirmReviewFocus.current;
        if (!target || isReviewComposeOpen) return;
        confirmReviewFocus.current = null;
        if (target.bookId !== bookId || target.userId !== currentUser?.id || target.reviewId !== currentUserReview?.id) return;
        const heading = ownReviewHeading.current;
        if (heading && (document.activeElement === document.body || document.activeElement === target.trigger)) {
            heading.focus({ preventScroll: true });
            if (document.activeElement === heading) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [bookId, currentUser?.id, currentUserReview?.id, isReviewComposeOpen]);
    const shelvesDialogRef = useDialog(isManageShelvesModalOpen, () => setIsManageShelvesModalOpen(false), !isSavingShelves);
    useLayoutEffect(() => {
        const pending = confirmedInlineShelfFocus.current;
        if (!pending || isSavingShelves) return;
        confirmedInlineShelfFocus.current = null;
        if (!isManageShelvesModalOpen || pending.scope !== bookAccessKey
            || (document.activeElement !== pending.trigger && document.activeElement !== document.body)) return;
        const shelf = shelvesDialogRef.current?.querySelector<HTMLInputElement>(`input[data-inline-shelf-choice="${CSS.escape(pending.id)}"]`);
        if (!shelf?.checked || shelf.disabled) return;
        shelf.focus({ preventScroll: true });
        shelf.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }, [bookAccessKey, isManageShelvesModalOpen, isSavingShelves, shelvesDialogRef]);


    const openManageShelvesModal = () => {
        if (!currentUser) return;
        setSelectedShelfIds(new Set(savedShelfIds));
        setRevealedCreatedShelfId(null);
        setNewShelfName(pendingInlineShelf?.name ?? '');
        setNewShelfVisibility(pendingInlineShelf?.visibility ?? 'PRIVATE');
        setShelfError(pendingInlineShelf ? 'WordWeft couldn’t confirm the shelf was created. Your name and selections are still here.' : '');
        setShelfStatus('');
        setShelfSavedFor(null);
        setIsManageShelvesModalOpen(true);
    };

    const handleSaveShelves = async () => {
        if (!currentUser || isSavingShelves || !shelfSelectionChanged) return;
        if (customShelves.some(shelf => selectedShelfIds.has(shelf.id) && !canAddStoryToShelf(shelf))) {
            setShelfError('This story can’t be added to one of these shelves. Check its visibility and unselect it before saving.');
            return;
        }
        setIsSavingShelves(true);
        try {
            setShelfError('');
            const updatedUser = await api.updateBookShelves(currentUser.id, bookId, Array.from(selectedShelfIds));
            const confirmedIds = new Set((updatedUser?.library ?? []).flatMap(shelf =>
                customShelves.some(known => known.id === shelf.id) && shelf.books.some(story => story.id === bookId) ? [shelf.id] : []));
            const returnedShelfIds = new Set((updatedUser?.library ?? []).map(shelf => shelf.id));
            if (updatedUser?.id !== currentUser.id || confirmedIds.size !== selectedShelfIds.size ||
                [...selectedShelfIds].some(id => !confirmedIds.has(id)) ||
                savedShelfIds.some(id => !returnedShelfIds.has(id))) {
                setShelfError('WordWeft didn’t confirm these shelf choices. Check your library before trying again. Your selections are still here.');
                return;
            }
            onUserUpdate(updatedUser);
            setIsManageShelvesModalOpen(false);
            setShelfSavedFor({ bookId, viewerId: currentUser.id });
        } catch (e) {
            setShelfError('Your shelf choices could not be saved. Your selections are still here; try again.');
        } finally {
            setIsSavingShelves(false);
        }
    };

    const removalStartedFromShelves = useRef(false);
    const shelvesCoveredByConfirmation = confirmation === 'library' && removalStartedFromShelves.current;
    const openLibraryRemoval = (fromShelves = false) => {
        removalStartedFromShelves.current = fromShelves;
        setLibraryRemovalError(null);
        setConfirmation('library');
    };
    const handleRemoveFromLibrary = async () => {
        if (!currentUser || !book || pendingAction) return;
        const checking = pendingLibraryRemovalCheck;
        const unconfirmed = () => {
            setLibraryRemovalCheckScope(bookAccessKey);
            setLibraryRemovalError(checking ? 'WordWeft still couldn’t confirm what’s on your shelves. Check again before removing.'
                : 'WordWeft couldn’t confirm removal. Check your library before sending another removal.');
        };
        setPendingAction('remove-library');
        setLibraryRemovalError(null);
        try {
            const updatedUser = checking ? await api.getMe() : await api.removeBookFromLibrary(currentUser.id, book.id);
            if (libraryAddScope.current !== bookAccessKey) return;
            if (!updatedUser || updatedUser.id !== currentUser.id || !Array.isArray(updatedUser.library)
                || !updatedUser.library.some(shelf => shelf.id === 'all')) {
                unconfirmed();
                return;
            }
            const stillOnShelf = updatedUser.library.some(shelf => shelf.books.some(item => item.id === book.id));
            if (stillOnShelf) {
                if (checking) {
                    setLibraryRemovalCheckScope(null);
                    onUserUpdate(updatedUser);
                    setLibraryRemovalError('This story is still on your shelves. You can choose Remove story to try again.');
                } else unconfirmed();
                return;
            }
            setLibraryRemovalCheckScope(null);
            onUserUpdate(updatedUser);
            setShowLibraryNudge(false);
            setIsManageShelvesModalOpen(false);
            setConfirmation(null);
            if (checking) setLibraryAddReceipt({ scope: bookAccessKey, text: 'This story is no longer on your library shelves.' });
        } catch (error) {
            if (libraryAddScope.current !== bookAccessKey) return;
            const refused = !checking && error instanceof api.ApiError && error.status >= 400
                && error.status < 500 && ![404, 408].includes(error.status);
            if (refused) setLibraryRemovalError(error.message || 'The story could not be removed from your library.');
            else unconfirmed();
        } finally {
            setPendingAction(previous => previous === 'remove-library' ? null : previous);
        }
    };


    useEffect(() => {
        let active = true;
        setBook(null);
        setAuthorBooks([]);
        setAuthorBooksStatus('idle');
        setMissingRecommendedStoryFor(null);
        focusMissingRecommendation.current = null;
        setIsLoading(true);
        setLoadError(null);
        api.getBookById(bookId).then(fetchedBook => {
            if (!active) return;
            if (fetchedBook && fetchedBook.id !== bookId) throw new Error('WordWeft returned a different story. Try again to load this one.');
            setChapterRosterIncomplete(fetchedBook?.chapterRosterIncomplete === true);
            setBook(fetchedBook ? { ...fetchedBook, chapters: storyChapterRows(fetchedBook.chapters) } : null);
            setLoadedBookAccessKey(bookAccessKey);
            if (fetchedBook) {
                trackEvent('content', 'book_view', fetchedBook.title, undefined, { bookId, authorId: fetchedBook.author?.id, genre: fetchedBook.genres[0] });
            }
            setIsLoading(false);
        }).catch((error) => { if (active) { setBook(null); setLoadedBookAccessKey(bookAccessKey); setLoadError(error instanceof Error ? error.message : 'This story could not be loaded.'); setIsLoading(false); } });
        return () => { active = false; };
    }, [bookAccessKey, loadAttempt]);

    const recommendationAuthorId = book?.author?.id;
    useEffect(() => {
        if (!recommendationAuthorId) return;
        let active = true;
        setAuthorBooksStatus('loading');
        api.getBooksByAuthor(recommendationAuthorId, bookId)
            .then(result => {
                if (active) {
                    const seenRecommendations = new Set<string>();
                    const incomplete = result.some(candidate => !candidate || typeof candidate.id !== 'string' || !candidate.id.trim());
                    const unavailableIds = new Set(result.flatMap(candidate => candidate && typeof candidate.id === 'string'
                        && (candidate.publicationStatus !== 'published' || (candidate as Book & { isDiscoverable?: unknown }).isDiscoverable === false)
                        ? [candidate.id.trim()] : []));
                    const readable = result.filter(candidate => {
                        const id = typeof candidate?.id === 'string' ? candidate.id.trim() : '';
                        if (!id || unavailableIds.has(id) || seenRecommendations.has(id)) return false;
                        seenRecommendations.add(id);
                        return true;
                    });
                    // An incomplete retry can't confirm that a previously public recommendation vanished.
                    setAuthorBooks(previous => incomplete && retriedAuthorBooksScope === bookAccessKey
                        ? [...readable, ...previous.filter(item => !seenRecommendations.has(item.id.trim()) && !unavailableIds.has(item.id.trim()))]
                        : readable);
                    setAuthorBooksStatus(incomplete ? 'partial' : 'ready');
                }
            })
            .catch(() => { if (active) setAuthorBooksStatus('error'); });
        return () => { active = false; };
    }, [recommendationAuthorId, bookId, bookAccessKey, authorBooksAttempt, retriedAuthorBooksScope]);

    useEffect(() => {
        let active = true;
        const keepReadable = keepReadableReviewsOnReload.current;
        keepReadableReviewsOnReload.current = false;
        if (!keepReadable) setAllReviews([]);
        setReviewsLoading(true);
        setReviewsError('');
        setPartialReviews(false);
        api.getBookReviews(bookId, reviewsAttempt > 0).then(result => {
            if (!active) return;
            if (!Array.isArray(result)) throw new Error('Reviews could not be loaded.');
            const readable = result.filter(review => review && typeof review.id === 'string' && review.id.trim()
                && typeof review.comment === 'string' && reviewBelongsToStory(review, bookId));
            if (result.length > 0 && readable.length === 0) throw new Error('Reviews could not be loaded.');
            const incomplete = readable.length < result.length;
            setAllReviews(previous => distinctStoryReviews(keepReadable && incomplete ? [...readable, ...previous] : readable));
            setPartialReviews(incomplete);
        })
            .catch(error => { if (active) setReviewsError(keepReadable ? 'Couldn’t load the missing reviews. The earlier reviews are still shown.'
                : error instanceof Error ? error.message : 'Reviews could not be loaded.'); })
            .finally(() => { if (active) setReviewsLoading(false); });
        return () => { active = false; };
    }, [bookId, loadAttempt, reviewsAttempt]);

    useEffect(() => {
        let active = true;
        setReadingProgress(null);
        const revision = readingPlaceRevision.current;
        if (currentUser) {
            setReadingPlaceStatus('checking');
            api.getReadingProgressForBook(currentUser.id, bookId).then(result => {
                if (!active || revision !== readingPlaceRevision.current) return;
                setReadingProgress(normalizeStoryChapterProgress(result));
                setReadingPlaceStatus('ready');
            }).catch(() => {
                if (active && revision === readingPlaceRevision.current) setReadingPlaceStatus('unavailable');
            });
        }
        return () => { active = false; };
    }, [currentUser?.id, bookId, loadAttempt, readingPlaceAttempt]);

    useEffect(() => book ? applyBookMetadata(book) : undefined, [book]);

    useEffect(() => {
        if (!currentUser) return;
        let active = true;
        const refresh = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (detail?.userId === currentUser.id && detail?.bookId === bookId) {
                if (active) {
                    readingPlaceRevision.current += 1;
                    setReadingProgress(normalizeStoryChapterProgress(detail.progress));
                    setReadingPlaceStatus('ready');
                }
            }
        };
        window.addEventListener(api.READING_PROGRESS_UPDATED_EVENT, refresh);
        return () => { active = false; window.removeEventListener(api.READING_PROGRESS_UPDATED_EVENT, refresh); };
    }, [currentUser?.id, bookId]);

    useEffect(() => {
        if (reviewNeedsCheck || keepReviewDraft) return;
        if (currentUserReview) {
            setUserRating(editableReviewRating);
            setUserComment(currentUserReview.comment);
            setIsEditingReview(false);
        } else {
            setUserRating(0);
            setUserComment('');
        }
    }, [currentUserReview]);

    const [optimisticInLibrary, setOptimisticInLibrary] = useState<boolean | null>(null);

    const isBookInLibrary = useMemo(() => {
        if (optimisticInLibrary !== null) return optimisticInLibrary;
        if (!currentUser) return false;
        return currentUser.library.some(shelf => shelf.books.some(b => b.id === bookId));
    }, [currentUser, bookId, optimisticInLibrary]);

    const hasCustomShelves = useMemo(() => {
        if (!currentUser) return false;
        return currentUser.library.some(s => s.id !== 'all' && s.id !== 'reading' && s.id !== 'toread' && s.id !== 'completed' && s.id !== '1' && s.name !== 'My List');
    }, [currentUser]);

    const handleBack = () => {
        goBackOrReplace('/category');
    };

    const signInFromActiveStoryTab = () => {
        const guide = activeTab === 'Reviews' ? 'reviews' : activeTab === 'Characters' ? 'characters' : activeTab === 'Story Bible' ? 'story-bible' : undefined;
        onSignInWithStoryReturn(guide);
    };

    const handleToggleLibrary = async (origin: 'header' | 'actions') => {
        if (!book) return;
        if (!currentUser) {
            signInFromActiveStoryTab();
            return;
        }

        if (libraryAddInFlight.current || pendingAction === 'toggle-library' || pendingAction === 'remove-library') return;
        if (isBookInLibrary && !libraryNeedsCheck) {
            openLibraryRemoval();
            return;
        }
        const previous = libraryNeedsCheck ? libraryAddCheck : null;
        const recovery = previous ?? { scope: bookAccessKey, priorShelfIds: new Set(currentUser.library.map(shelf => shelf.id)) };
        const waiting = 'WordWeft couldn’t confirm this library change. Check your library before trying again.';
        const noteProblem = (message: string) => setLibraryAddError({ bookId: book.id, origin, scope: bookAccessKey, message });
        if (!previous) setOptimisticInLibrary(true);
        libraryAddInFlight.current = true;
        setPendingAction('toggle-library');
        setLibraryAddError(null);
        setLibraryAddReceipt(null);

        try {
            const updatedUser = previous ? await api.getMe() : await api.toggleBookInLibrary(currentUser.id, book);
            if (libraryAddScope.current !== bookAccessKey) return;
            if (!updatedUser || updatedUser.id !== currentUser.id || !Array.isArray(updatedUser.library)
                || updatedUser.library.some(shelf => !shelf?.id || !Array.isArray(shelf.books))) {
                throw new Error('Unknown library status');
            }
            const saved = updatedUser.library.some(shelf => shelf.books.some(item => item.id === book.id));
            const plausibleAbsence = previous && updatedUser.library.length > 0 &&
                [...previous.priorShelfIds].every(shelfId => updatedUser.library.some(shelf => shelf.id === shelfId));
            if (!saved && !plausibleAbsence) throw new Error('Unknown library status');
            onUserUpdate(updatedUser);
            setLibraryAddCheck(null);
            if (previous) {
                setLibraryAddReceipt({ scope: bookAccessKey, text: saved ? 'This story is in your library.' : 'This story isn’t in your library. You can add it now.' });
            } else {
                triggerFeedback('FIRST_EXPERIENCE');
                setShowLibraryNudge(true);
            }
        } catch (failure) {
            if (libraryAddScope.current !== bookAccessKey) return;
            const refused = !previous && failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
            if (refused) noteProblem('Couldn’t add this story. Try again.');
            else {
                setLibraryAddCheck(recovery);
                noteProblem(previous ? 'WordWeft couldn’t confirm this library change yet. You can check again.' : waiting);
            }
        } finally {
            libraryAddInFlight.current = false;
            setOptimisticInLibrary(null);
            setPendingAction(null);
        }
    };

    const handleReadClick = (byKeyboard: boolean) => {
        if (!book) return;
        const startChapter = storyResumeChapterIndex(book.chapters, readingProgress);
        if (startChapter === null) return;
        trackEvent('reading', 'start_reading', book.title, undefined, { bookId: book.id, chapterIndex: startChapter });
        handleReadChapterClick(startChapter, byKeyboard, byKeyboard ? 'primary' : undefined);
    };

    const handleReadChapterClick = (chapterIndex: number, retainKeyboardFocus = false, origin?: 'full' | 'rail' | 'primary' | 'rail-opening' | 'new-release') => {
        if (!book) return;
        const chapterId = book.chapters[chapterIndex]?.id;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftChapterReturn: (origin || retainKeyboardFocus) && chapterId && entryId
            ? { entryId, bookId: book.id, viewerId: storyViewerId, chapterId, origin: origin ?? 'full', keyboard: retainKeyboardFocus } : null });
        openReaderFromStory(book.id, chapterIndex, chapterId);
    }

    const openReviewComposer = (editing: boolean, trigger: HTMLButtonElement) => {
        if (!editing && reviewPresenceUnconfirmed) return;
        reviewComposerTrigger.current = trigger;
        setLibraryAddError(null);
        if (!reviewNeedsCheck) setReviewError(null);
        setUpdatedReviewReceipt(null);
        if (editing) setShowReviewShareNudge(false);
        setIsEditingReview(editing);
        setIsReviewComposeOpen(true);
    };

    const discardReviewEdits = () => {
        if (pendingAction === 'save-review') return;
        setUserRating(editableReviewRating);
        setHoverRating(0);
        setUserComment(currentUserReview?.comment ?? '');
        setReviewError(null);
        setReviewConflict(null);
        reviewDialogRef.current?.querySelector<HTMLTextAreaElement>('#story-review-content')?.focus();
    };

    const applyConfirmedReviewList = (reviews: Review[]) => {
        const distinct = distinctStoryReviews(reviews);
        setAllReviews(distinct);
        const reviewsCount = distinct.length;
        const knownRatings = distinct.map(review => readReviewRating(review.rating)).filter((value): value is number => value !== null);
        const average = knownRatings.length ? knownRatings.reduce((sum, value) => sum + value, 0) / knownRatings.length : 0;
        const rating = knownRatings.length === reviewsCount ? average : 0;
        setBook(previous => previous?.id === bookId ? { ...previous, rating, reviewsCount } : previous);
    };

    const handleSubmitReview = async (e: React.FormEvent) => {
        e.preventDefault();
        const keyboard = keyboardReviewSubmission.current;
        keyboardReviewSubmission.current = false;
        if (!currentUser || pendingAction || (!reviewNeedsCheck && (reviewPresenceUnconfirmed || userRating === 0 || !submittedReviewText || reviewOverLimit || reviewUnchanged))) return;
        const submitter = (e.nativeEvent as SubmitEvent).submitter;
        const attempt = reviewNeedsCheck ?? {
            userId: currentUser.id, bookId, rating: userRating, comment: submittedReviewText, newReview: !currentUserReview,
        };
        const checking = !!reviewNeedsCheck;
        const readable = (review: Review | null | undefined): review is Review =>
            !!review && typeof review.id === 'string' && !!review.id.trim()
            && typeof review.userId === 'string' && typeof review.comment === 'string';
        setPendingAction('save-review');
        setReviewError(null);
        try {
            const updatedReviews = checking
                ? await api.getBookReviews(bookId, true)
                : await api.submitReview(attempt.userId, bookId, attempt.rating, attempt.comment);
            const reviews = Array.isArray(updatedReviews) ? updatedReviews.filter(readable) : [];
            const confirmed = reviews.find(review => review.userId === attempt.userId && review.bookId === bookId
                && readReviewRating(review.rating) === attempt.rating && review.comment === attempt.comment);
            if (!confirmed) {
                if (checking && Array.isArray(updatedReviews) && reviews.length === updatedReviews.length) {
                    setUnconfirmedReview(null);
                    const online = reviews.find(review => review.userId === attempt.userId && review.bookId === bookId);
                    if (online && reviews.every(review => reviewBelongsToStory(review, bookId))) {
                        setReviewConflict({ bookId, userId: attempt.userId });
                        applyConfirmedReviewList(reviews);
                        setIsEditingReview(true);
                        setReviewError('A different review is already on this story. Your draft is still here.');
                    } else {
                        setReviewError('WordWeft didn’t find this version on the story. Your draft is still here.');
                    }
                    return;
                }
                throw new Error('Review result unknown');
            }
            if (keyboard && (document.activeElement === submitter || document.activeElement === document.body)) {
                confirmReviewFocus.current = { bookId, userId: attempt.userId, reviewId: confirmed.id, trigger: reviewComposerTrigger.current };
            }
            if (!checking) trackEvent('social', 'write_review', book?.title, attempt.rating, { bookId, reviewLength: attempt.comment.length });
            setUnconfirmedReview(null);
            setReviewConflict(null);
            applyConfirmedReviewList(reviews);
            setDeletedReviewReceipt(null);
            setIsEditingReview(false);
            setIsReviewComposeOpen(false);
            if (attempt.newReview) {
                setShowReviewShareNudge(true);
            } else {
                setUpdatedReviewReceipt({ bookId, reviewerId: attempt.userId, reviewId: confirmed.id });
            }
        } catch (error) {
            if (checking || !(error instanceof api.ApiError) || error.status < 400 || error.status === 408 || error.status >= 500) {
                setUnconfirmedReview(attempt);
                setReviewError(checking ? 'WordWeft still couldn’t confirm the review. Your draft is still here.'
                    : 'WordWeft couldn’t confirm whether this review was posted. Check the story before sending it again.');
            } else setReviewError(error.message || 'Your review could not be saved.');
        } finally {
            setPendingAction(null);
        }
    };

    const handleDeleteReview = async () => {
        if (!currentUser || !currentUserReview || pendingAction) return;
        const check = pendingReviewDeleteCheck;
        const attempt = check ?? { scope: bookAccessKey, id: currentUserReview.id, rating: currentUserReview.rating, comment: currentUserReview.comment };
        setPendingAction('delete-review');
        setDeleteReviewError(null);
        setReviewDeleteNotice(null);
        try {
            const updatedReviews = check ? await api.getBookReviews(bookId, true) : await api.deleteReview(currentUser.id, bookId);
            if (reviewDeleteScope.current !== bookAccessKey) return;
            if (!Array.isArray(updatedReviews) || !updatedReviews.every(review =>
                typeof review?.id === 'string' && !!review.id.trim() && typeof review.userId === 'string' && reviewBelongsToStory(review, bookId))) {
                throw new Error('The list of reviews wasn’t confirmed.');
            }
            const online = updatedReviews.find(review => review.userId === currentUser.id || review.id === attempt.id);
            if (online) {
                if (!check || online.userId !== currentUser.id) throw new Error('The review may still be online.');
                setReviewDeleteCheck(null);
                applyConfirmedReviewList(updatedReviews);
                const sameVersion = online.id === attempt.id && readReviewRating(online.rating) === readReviewRating(attempt.rating)
                    && online.comment === attempt.comment;
                if (sameVersion) setDeleteReviewError('Your review is still on the story. You can choose Delete review to try again.');
                else {
                    setReviewDeleteNotice({ scope: bookAccessKey, text: 'A different version of your review is on the story. It was not removed after checking.' });
                    setConfirmation(null);
                }
                return;
            }
            setReviewDeleteCheck(null);
            applyConfirmedReviewList(updatedReviews);
            setReviewConflict(null);
            setShowReviewShareNudge(false);
            setDeletedReviewReceipt({ bookId, reviewerId: currentUser.id, checked: !!check });
            setUserRating(0);
            setUserComment('');
            setConfirmation(null);
        } catch (error) {
            if (reviewDeleteScope.current !== bookAccessKey) return;
            const explicitlyRefused = !check && error instanceof api.ApiError
                && error.status >= 400 && error.status < 500 && ![404, 408].includes(error.status);
            if (explicitlyRefused) setDeleteReviewError(error.message || 'Your review could not be deleted.');
            else {
                setReviewDeleteCheck(attempt);
                setDeleteReviewError(check ? 'WordWeft still couldn’t confirm whether your review is on the story. Check again before deleting.'
                    : 'WordWeft couldn’t confirm the deletion. Check the story before deleting again.');
            }
        } finally {
            setPendingAction(previous => previous === 'delete-review' ? null : previous);
        }
    };

    const handleReplyToReview = async (reviewId: string, content: string) => {
        if (!currentUser) throw new Error('Sign in to post a reply.');
        const knownReplyIds = new Set(allReviews.find(review => review.id === reviewId)?.replies?.map(reply => reply.id));
        const updatedReviews = await api.replyToReview(currentUser.id, bookId, reviewId, content);
        const updatedReview = Array.isArray(updatedReviews) ? updatedReviews.find(review => review.id === reviewId) : undefined;
        const postedReply = Array.isArray(updatedReview?.replies) && updatedReview.replies.some(reply =>
            typeof reply.id === 'string' && !!reply.id.trim() && !knownReplyIds.has(reply.id)
            && reply.user?.id === currentUser.id && reply.content === content);
        if (!updatedReview || !postedReply) throw new ReviewReplyNotConfirmed();
        setAllReviews(previous => previous.map(review => review.id === reviewId ? updatedReview : review));
    };

    const replyCheckScope = useRef(bookAccessKey);
    replyCheckScope.current = bookAccessKey;
    const checkReplyToReview = async (reviewId: string, attempt: ReviewReplyCheck): Promise<'posted' | 'absent'> => {
        if (!currentUser) throw new ReviewReplyNotConfirmed();
        const viewerId = currentUser.id;
        const result = await api.getBookReviews(bookId, true);
        if (replyCheckScope.current !== bookAccessKey) throw new ReviewReplyNotConfirmed();
        const savedReview = Array.isArray(result) ? result.find(review => review?.id === reviewId && review.bookId === bookId) : undefined;
        if (!savedReview || !Array.isArray(savedReview.replies) || savedReview.replies.some(reply => !isReadableReviewReply(reply))) {
            throw new ReviewReplyNotConfirmed();
        }
        const ids = new Set(savedReview.replies.map(reply => reply.id));
        if (ids.size !== savedReview.replies.length || [...attempt.priorIds].some(id => !ids.has(id))) throw new ReviewReplyNotConfirmed();
        const matches = savedReview.replies.filter(reply => !attempt.priorIds.has(reply.id)
            && reply.user?.id === viewerId && reply.content.trim() === attempt.content.trim());
        if (matches.length > 1) throw new ReviewReplyNotConfirmed();
        setAllReviews(previous => previous.map(review => review.id === reviewId ? savedReview : review));
        return matches.length === 1 ? 'posted' : 'absent';
    };

    const chapterLikeRequests = useRef(new Set<string>());
    const chapterLikeChecks = useRef(new Set<string>());
    const chapterLikeScope = useRef(bookAccessKey);
    chapterLikeScope.current = bookAccessKey;
    const [needsChapterLikeCheck, setNeedsChapterLikeCheck] = useState<Set<string>>(() => new Set());
    const chapterLikeRequestKey = (id: string) => JSON.stringify([bookAccessKey, id]);
    const [chapterLikeErrors, setChapterLikeErrors] = useState<Record<string, string>>({});
    const chapterLikeKey = (id: string, surface: 'rail' | 'chapters') => JSON.stringify([bookId, currentUser?.id, id, surface]);
    const handleToggleChapterLike = async (chapterId: string, surface: 'rail' | 'chapters', keyboard: boolean) => {
        const chapter = book?.chapters.find(item => item.id === chapterId);
        if (!book || chapter?.status !== 'published') return;
        if (!currentUser) {
            const entryId = readHistoryState().wordWeftEntryId;
            updateHistoryState({ wordWeftStorySignInReturn: entryId && keyboard
                ? { entryId, bookId, origin: 'chapter-like', chapterId, surface } : undefined });
            onSignInWithStoryReturn();
            return;
        }

        const requestKey = chapterLikeRequestKey(chapterId);
        const checking = chapterLikeChecks.current.has(requestKey);
        if (pendingChapterLikes.has(requestKey) || chapterLikeRequests.current.has(requestKey)) return;
        chapterLikeRequests.current.add(requestKey);
        const errorKey = chapterLikeKey(chapterId, surface);
        setChapterLikeErrors(previous => { const next = { ...previous }; delete next[errorKey]; return next; });
        const prevIsLiked = chapter.isLiked;
        const prevCount = chapter.likesCount;

        const updateChapterLike = (isLiked: boolean, likesCount: number) => {
            setBook(current => {
                if (!current || current.id !== book.id || chapterLikeScope.current !== bookAccessKey) return current;
                const currentChapter = current.chapters.find(item => item.id === chapterId);
                if (!currentChapter) return current;
                return {
                    ...current,
                    likesCount: isStoryCounter(current.likesCount) && isStoryCounter(likesCount) && isStoryCounter(currentChapter.likesCount)
                        ? Math.max(0, current.likesCount + likesCount - currentChapter.likesCount) : current.likesCount,
                    chapters: current.chapters.map(item => item.id === chapterId ? { ...item, isLiked, likesCount } : item),
                };
            });
        };
        setPendingChapterLikes(previous => new Set(previous).add(requestKey));
        setLibraryAddError(null);
        if (!checking) updateChapterLike(!prevIsLiked, isStoryCounter(prevCount) ? Math.max(0, prevCount + (prevIsLiked ? -1 : 1)) : prevCount);

        try {
            const updatedBook = checking ? await api.getBookById(book.id) : await api.toggleChapterLike(book.id, chapterId);
            const updatedChapter = updatedBook?.id === book.id && Array.isArray(updatedBook.chapters) && updatedBook.chapters.find(item => item.id === chapterId);
            if (!updatedChapter || updatedChapter.status !== 'published' || typeof updatedChapter.isLiked !== 'boolean' || (!checking && updatedChapter.isLiked === !!prevIsLiked)) {
                throw new Error('Unknown chapter reaction');
            }
            updateChapterLike(updatedChapter.isLiked, readStoryCounter(updatedChapter.likesCount) ?? updatedChapter.likesCount);
            if (checking) {
                chapterLikeChecks.current.delete(requestKey);
                setNeedsChapterLikeCheck(new Set(chapterLikeChecks.current));
                setChapterLikeErrors(previous => {
                    const next = { ...previous };
                    delete next[chapterLikeKey(chapterId, 'rail')];
                    delete next[chapterLikeKey(chapterId, 'chapters')];
                    return next;
                });
            }
        } catch (e) {
            if (!checking) updateChapterLike(prevIsLiked, prevCount);
            const rejected = !checking && e instanceof api.ApiError && e.status >= 400 && e.status < 500 && e.status !== 408;
            if (!rejected) {
                chapterLikeChecks.current.add(requestKey);
                setNeedsChapterLikeCheck(new Set(chapterLikeChecks.current));
            }
            if (chapterLikeScope.current === bookAccessKey) {
                const message = checking ? 'WordWeft still couldn’t confirm this chapter like. You can check again.'
                    : rejected ? e.message : 'WordWeft couldn’t confirm the update. Check the chapter like before trying again.';
                setChapterLikeErrors(previous => ({ ...previous, [errorKey]: message }));
            }
        } finally {
            chapterLikeRequests.current.delete(requestKey);
            setPendingChapterLikes(previous => {
                const next = new Set(previous);
                next.delete(requestKey);
                return next;
            });
        }
    };

    if (!retryingStoryError && !retryingUnavailableStory && (isLoading || loadedBookAccessKey !== bookAccessKey)) {
        return <StoryPlaceholder />;
    }

    if (loadError || retryingStoryError) {
        return <section className="v2-load-state ww-error-recovery">
            <ReturnNavigation fallbackPath="/category" fallbackLabel="Back to stories" />
            <h1>This story couldn’t be loaded.</h1>
            <p id="story-load-error" dir="auto" role="status" className="[overflow-wrap:anywhere]">
                {retryingStoryError ? 'Trying to load this story again.' : loadError}
            </p>
            <div className="v2-hero-actions">
                <button ref={storyLoadRetry} type="button" aria-describedby="story-load-error"
                    aria-disabled={retryingStoryError || undefined} onClick={retryStory} className="v2-button aria-disabled:cursor-wait">
                    {retryingStoryError ? 'Retrying story…' : 'Try again'}
                </button>
                <a href="/category" className="v2-button secondary">Browse stories</a>
            </div>
        </section>;
    }

    if (!book) {
        return <section className="v2-load-state ww-error-recovery"><ReturnNavigation fallbackPath="/category" fallbackLabel="Back to stories" /><h1 ref={storyLoadHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">This story is unavailable</h1><p id="story-unavailable-recheck-status" role="status">{retryingUnavailableStory ? 'Checking whether this story is available.' : checkedUnavailableStory ? 'Checked again. This story is still unavailable.' : 'It may have been removed or made private. Your other stories are still waiting for you.'}</p><div className="v2-hero-actions"><a href="/category" className="v2-button">Browse stories</a><button ref={storyLoadRetry} type="button" aria-disabled={retryingUnavailableStory || undefined} aria-busy={retryingUnavailableStory || undefined} aria-describedby="story-unavailable-recheck-status" className="v2-button secondary aria-disabled:cursor-wait" onClick={retryStory}>{retryingUnavailableStory ? 'Checking story…' : 'Check again'}</button></div></section>;
    }

    const storyDisplayTitle = decodeLegacyStoryText(publicBookTitle(book));
    const rawContentNote = typeof book.customDisclaimer === 'string' ? book.customDisclaimer.trim() : '';
    const contentNote = /<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(rawContentNote)
        ? manuscriptPlainText(rawContentNote) : decodeLegacyStoryText(rawContentNote);
    const storyWarningLabels = [...new Set((book.contentWarnings ?? []).map(displayContentWarning))];
    const tagKey = (value: string) => value.trim().normalize('NFC').toLocaleLowerCase();
    const displayStoryGenres = book.genres.flatMap(value => {
        const label = decodeLegacyStoryText(value).trim();
        return label ? [{ value, label }] : [];
    }).filter((genre, index, genres) =>
        genres.findIndex(other => tagKey(other.label) === tagKey(genre.label)) === index);
    const shownTagKeys = new Set(displayStoryGenres.flatMap(genre => [tagKey(genre.value), tagKey(genre.label)]));
    const displayTags = (Array.isArray(book.tags) ? book.tags : [book.tags])
        .flatMap(value => {
            if (typeof value !== 'string') return [];
            const label = decodeLegacyStoryText(value).trim().replace(/^#+\s*/, '');
            return label ? [{ value, label }] : [];
        })
        .filter(({ value, label }) => {
            const keys = [tagKey(label), tagKey(value.trim().replace(/^#+\s*/, ''))];
            if (keys.some(key => shownTagKeys.has(key))) return false;
            keys.forEach(key => shownTagKeys.add(key));
            return true;
        });
    const savedChapterId = typeof readingProgress?.lastReadChapterId === 'string' ? readingProgress.lastReadChapterId.trim() : '';
    const firstReleasedChapterIndex = book.chapters.findIndex(chapter => chapter.status === 'published');
    const savedReleasedChapterIndex = savedChapterId
        ? book.chapters.findIndex(chapter => chapter.status === 'published' && chapter.id === savedChapterId) : -1;
    const hasSavedLaterChapter = firstReleasedChapterIndex >= 0 && savedReleasedChapterIndex > firstReleasedChapterIndex;
    const hasStartedReading = Boolean(
        readingProgress && (hasSavedLaterChapter
        || book.chapters.some(chapter => chapter.status === 'published' && (
            (knownChapterProgress(readingProgress.chapters?.[chapter.id]?.progress) ?? 0) > 0
            || hasSavedStoryChapterOffset(chapter, readingProgress)
        ))),
    );
    const hasUnknownReleaseStatus = book.chapters.some(chapter => !['published', 'draft', 'scheduled'].includes(chapter.status));
    const hasFinishedShownChapters = isReadingFinished(book.chapters, readingProgress);
    const finishedChapterCount = completedChapterCount(book.chapters, readingProgress);
    const finishedChapterCountUnconfirmed = chapterRosterIncomplete || hasUnknownReleaseStatus
        || book.chapters.some(chapter => storyChapterDisplayProgress(chapter, readingProgress) === null);
    const finishedChapterCountLabel = finishedChapterCountUnconfirmed && finishedChapterCount === 0
        ? 'Finished chapter count unavailable'
        : `${finishedChapterCountUnconfirmed ? 'At least ' : ''}${finishedChapterCount.toLocaleString()} ${finishedChapterCount === 1 ? 'chapter' : 'chapters'} finished`;
    const completionUnconfirmed = hasFinishedShownChapters && (chapterRosterIncomplete || hasUnknownReleaseStatus);
    const isFinished = hasFinishedShownChapters && !completionUnconfirmed;
    const rawStoryProgress: unknown = readingProgress?.overallProgress;
    const storyProgressPercent = typeof rawStoryProgress === 'string' && /^\d+(?:\.\d+)?$/.test(rawStoryProgress.trim())
        ? Number(rawStoryProgress) : rawStoryProgress;
    // A new release can make a previously saved 100% total stale.
    const overallProgressUnconfirmed = completionUnconfirmed || (storyProgressPercent === 100 && !hasFinishedShownChapters);
    const hasStoryProgressPercent = !overallProgressUnconfirmed && typeof storyProgressPercent === 'number' && Number.isFinite(storyProgressPercent)
        && storyProgressPercent >= 0 && storyProgressPercent <= 100;
    const storyProgressLabel = overallProgressUnconfirmed ? 'Overall progress unconfirmed' : !hasStoryProgressPercent ? 'Overall progress unavailable'
        : storyProgressPercent === 0 ? storyPercent.format(0)
            : Math.round(storyProgressPercent) === 0 ? `Less than ${storyPercent.format(0.01)}`
            : storyProgressPercent >= 99.5 && storyProgressPercent < 100 ? `More than ${storyPercent.format(0.99)}`
                : storyPercent.format(storyProgressPercent / 100);
    const resumeIndex = storyResumeChapterIndex(book.chapters, readingProgress);
    const openingChapter = resumeIndex === null ? undefined : book.chapters[resumeIndex];
    const guestPreviewHref = !currentUser && openingChapter?.status === 'published' && (openingChapter.accessLabel === 'PREVIEW' || openingChapter.accessLabel === 'FULL')
        ? `/book/${encodeURIComponent(book.id)}/chapter/${encodeURIComponent(openingChapter.id)}`
        : null;
    const readyReadingHref = currentUser && readingPlaceStatus === 'ready' && openingChapter?.status === 'published'
        ? `/book/${encodeURIComponent(book.id)}/chapter/${encodeURIComponent(openingChapter.id)}`
        : null;
    const readActionHref = guestPreviewHref || readyReadingHref;
    const openingNeedsSignIn = !currentUser && openingChapter?.status === 'published' && openingChapter.accessLabel === 'SIGN_IN';
    const openingAccessUnknown = !currentUser && openingChapter?.status === 'published'
        && !['FULL', 'PREVIEW', 'SIGN_IN'].includes(openingChapter.accessLabel ?? '');
    const alternateGuestChapter = (openingNeedsSignIn || openingAccessUnknown)
        ? book.chapters.find(chapter => chapter.status === 'published' && chapter.accessLabel === 'PREVIEW')
            ?? book.chapters.find(chapter => chapter.status === 'published' && chapter.accessLabel === 'FULL')
        : undefined;
    const checkingReadingPlace = !!currentUser && resumeIndex !== null && readingPlaceStatus === 'checking';
    const firstNewChapterIndex = currentReleaseCheck === 'new' && releaseCheck?.firstNewChapterId
        ? book.chapters.findIndex(chapter => chapter.id === releaseCheck.firstNewChapterId && chapter.status === 'published') : -1;
    const firstNewChapter = firstNewChapterIndex >= 0 ? book.chapters[firstNewChapterIndex] : undefined;
    const contentsPreviewLimit = 8;
    const openChapterListFromRail = () => {
        setChapterSearch(''); setActiveTab('Chapters');
        requestAnimationFrame(() => {
            const heading = chapterListHeadingRef.current;
            heading?.focus({ preventScroll: true });
            heading?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
        });
    };
    const releasedChapterCount = book.chapters.filter(chapter => chapter.status === 'published').length;
    const chapterCountUnavailable = chapterRosterIncomplete && book.chapters.length === 0;
    const releasedChapterLabel = chapterCountUnavailable ? 'Released chapter count unavailable'
        : releasedChapterCount === 0 ? (hasUnknownReleaseStatus || chapterRosterIncomplete) ? 'No releases confirmed' : 'No released chapters yet'
        : `${chapterRosterIncomplete || hasUnknownReleaseStatus ? 'At least ' : ''}${releasedChapterCount.toLocaleString()} released ${releasedChapterCount === 1 ? 'chapter' : 'chapters'}`;
    const noPublishedChapters = resumeIndex === null && !chapterRosterIncomplete && !hasUnknownReleaseStatus;
    const chapterOrderUnconfirmed = chapterRosterIncomplete || (resumeIndex !== null
        && book.chapters.slice(0, resumeIndex).some(chapter => !['published', 'draft', 'scheduled'].includes(chapter.status)));
    const laterOpeningChapter = !chapterOrderUnconfirmed && resumeIndex !== null && resumeIndex > 0
        ? `chapter ${(resumeIndex + 1).toLocaleString()}` : null;
    const mainButtonText = resumeIndex === null
        ? chapterRosterIncomplete ? (book.chapters.length === 0 ? 'Chapters unavailable' : 'Chapter availability unconfirmed') : hasUnknownReleaseStatus ? 'Release status unavailable' : 'No chapters published'
        : checkingReadingPlace ? 'Checking reading place…'
        : isFinished ? 'Read again'
        : completionUnconfirmed ? 'Read available chapters'
        : hasStartedReading ? 'Continue reading'
        : chapterOrderUnconfirmed ? openingNeedsSignIn ? 'Sign in to read the first listed chapter'
            : openingAccessUnknown ? 'Check access to the first listed chapter'
            : !currentUser && openingChapter?.accessLabel === 'PREVIEW' ? 'Read first listed chapter preview' : 'Read first listed chapter'
        : openingNeedsSignIn ? laterOpeningChapter ? `Sign in to read ${laterOpeningChapter}` : 'Sign in to read from the beginning'
        : openingAccessUnknown ? `Check access to ${laterOpeningChapter ?? 'the first chapter'}`
        : !currentUser && openingChapter?.accessLabel === 'PREVIEW' ? `Read ${laterOpeningChapter ?? 'first chapter'} preview`
        : laterOpeningChapter ? `Read ${laterOpeningChapter}`
        : !currentUser && openingChapter?.accessLabel === 'FULL' ? 'Read first chapter'
        : 'Read from beginning';
    const resumeChapter = resumeIndex === null ? undefined : book.chapters[resumeIndex];
    const lastSavedChapterId = typeof readingProgress?.lastReadChapterId === 'string' ? readingProgress.lastReadChapterId.trim() : '';
    const resumesSavedChapter = resumeIndex !== null && (lastSavedChapterId
        ? resumeChapter?.id === lastSavedChapterId
        : readingProgress?.lastReadChapterIndex === resumeIndex);
    const resumeHasSavedOffset = !!resumeChapter && hasSavedStoryChapterOffset(resumeChapter, readingProgress);
    const resumeChapterName = !checkingReadingPlace && hasStartedReading && !hasFinishedShownChapters && resumeIndex !== null && resumeChapter?.status === 'published'
        ? (typeof resumeChapter.title === 'string' && resumeChapter.title.trim()) || (chapterOrderUnconfirmed ? 'Untitled chapter' : `Chapter ${(resumeIndex + 1).toLocaleString()}`)
        : undefined;
    const canRevealSavedChapter = !!currentUser && readingPlaceStatus === 'ready' && hasStartedReading
        && !hasFinishedShownChapters && resumeIndex !== null && resumeChapter?.status === 'published';
    const showContinueChapter = canRevealSavedChapter && resumeIndex !== null && resumeIndex >= contentsPreviewLimit;
    const storyIsPrivateDraft = book.publicationStatus === 'draft';
    const canShareStory = book.publicationStatus === 'published';
    const reviewTotal = readStoryCounter(book.reviewsCount);
    const rawRating: unknown = book.rating;
    const rating = typeof rawRating === 'string' && /^\d+(?:\.\d+)?$/.test(rawRating.trim()) ? Number(rawRating) : rawRating;
    const formattedRating = typeof rating === 'number' && Number.isFinite(rating) && rating >= 1 && rating <= 5
        ? rating < 5 && rating >= 4.995 ? `Almost ${(5).toLocaleString()}` : rating.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 }) : null;
    const formatMetric = (value: unknown) => readStoryCounter(value)?.toLocaleString() ?? 'Unavailable';
    const readingStatusKey = typeof book.readingStatus === 'string' ? book.readingStatus.trim().toLowerCase() : '';
    const readingStatusLabel = readingStatusKey === 'ongoing' ? 'Ongoing' : readingStatusKey === 'hiatus' ? 'Hiatus' : readingStatusKey === 'completed' ? 'Completed' : 'Status unavailable';
    const storyAuthor = book.author;
    const storyAuthorName = typeof storyAuthor?.name === "string" ? decodeLegacyStoryText(storyAuthor.name).trim() : "";
    const isStoryAuthor = Boolean(storyAuthor?.id && currentUser?.id === storyAuthor.id);
    const storySummary = [book.description, book.summary].map(value => {
        if (typeof value !== 'string') return '';
        const text = value.trim();
        if (!hasManuscriptMarkup(text)) return decodeLegacyStoryText(text);
        return manuscriptPlainText(text, false).replace(/\s+/g, ' ').trim();
    }).find(Boolean) || '';
    const releasedTitleCounts = new Map<string, number>();
    if (!chapterRosterIncomplete) book.chapters.forEach((chapter, index) => {
        if (chapter.status !== 'published') return;
        const title = chapterTitleForDisplay(chapter, index, false);
        releasedTitleCounts.set(title, (releasedTitleCounts.get(title) ?? 0) + 1);
    });
    const isRepeatedReleasedTitle = (chapter: Book['chapters'][0], index: number) =>
        (releasedTitleCounts.get(chapterTitleForDisplay(chapter, index, chapterRosterIncomplete)) ?? 0) > 1;
    const showChapterFinder = book.chapters.length > 12;
    // Fold Latin accents without merging distinct letters in other scripts.
    const normalizeChapterTitle = (text: string) => text
        .replace(/[\u3000\uFF01-\uFF9F]+/gu, part => part.normalize('NFKC'))
        .replace(/[\u2010-\u2013\u2212]/gu, '-')
        // The title keeps its authored vowels; readers can search without
        // typing those optional marks. Hamza and base letters stay distinct.
        .replace(/[\u064B-\u0652\u0670]/gu, '')
        .toLocaleLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
    const chapterQuery = showChapterFinder ? normalizeChapterTitle(chapterSearch.trim()) : '';
    const chapterNumber = chapterSearchNumber(chapterQuery, storyGroupedChapterNumbers);
    const explicitChapterNumber = /^(?:chapter\s+|#\s*)/u.test(chapterQuery);
    const hasChapterNumber = !chapterRosterIncomplete && chapterNumber >= 1 && chapterNumber <= book.chapters.length;
    const exactChapterNumber = !chapterRosterIncomplete && explicitChapterNumber && !Number.isNaN(chapterNumber);
    const matchingChapters = book.chapters.map((chapter, index) => ({ chapter, index })).filter(({chapter, index}) => {
        if (!chapterQuery) return true;
        // On a complete list, an explicitly numbered query must not find a
        // different chapter by matching a prefix of that chapter's title.
        const displayTitle = chapterRosterIncomplete ? chapterTitleForDisplay(chapter, index, true) : chapter.title || '';
        const title = normalizeChapterTitle(displayTitle).trim();
        if (exactChapterNumber) return hasChapterNumber ? index + 1 === chapterNumber : title === chapterQuery;
        const equivalentNumericTitle = !explicitChapterNumber && Number.isFinite(chapterNumber) && !/^(?:chapter\s+|#\s*)/u.test(title) && chapterSearchNumber(title, storyGroupedChapterNumbers) === chapterNumber;
        return hasChapterNumber
            ? index + 1 === chapterNumber || (!explicitChapterNumber && (title === chapterQuery || equivalentNumericTitle))
            : title.includes(chapterQuery) || equivalentNumericTitle;
    });

    const unreleasedChapterMatches = chapterQuery ? matchingChapters.filter(({ chapter }) => chapter.status === 'draft' || chapter.status === 'scheduled').length : 0;
    const unknownChapterMatches = chapterQuery ? matchingChapters.filter(({ chapter }) => !['published', 'draft', 'scheduled'].includes(chapter.status)).length : 0;
    const hasAvailableChapterMatch = !!chapterQuery && matchingChapters.some(({ chapter }) => chapter.status === 'published');
    const savedChapterHiddenBySearch = canRevealSavedChapter && !!chapterQuery
        && !matchingChapters.some(({ index }) => index === resumeIndex);
    const chapterFocusViewport = () => {
        const viewport = window.visualViewport;
        const offset = viewport?.offsetTop ?? 0;
        const end = offset + (viewport?.height ?? window.innerHeight);
        const nav = document.querySelector('.v2-nav-wrap');
        const dock = document.querySelector('.v2-bottom-nav');
        const top = Math.max(offset, nav?.getClientRects().length ? nav.getBoundingClientRect().bottom : offset);
        const bottom = Math.min(end, dock?.getClientRects().length ? dock.getBoundingClientRect().top : end);
        return { top, bottom };
    };
    const moveChapterLinkFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!["Home", "End", "ArrowUp", "ArrowDown"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
            || event.defaultPrevented || event.nativeEvent.isComposing || !(event.target instanceof Element)) return;
        const focused = event.target.closest<HTMLAnchorElement>('a[data-chapter-read][href]');
        if (!focused) return;
        const chapters = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[data-chapter-read][href]'));
        const index = chapters.indexOf(focused);
        if (index < 0) return;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? chapters.length - 1
            : Math.min(chapters.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)));
        event.preventDefault();
        const link = chapters[next];
        if (!link) return;
        link.focus({ preventScroll: true });
        link.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        const bounds = link.getBoundingClientRect();
        const { top, bottom } = chapterFocusViewport();
        if (bounds.top < top || bounds.bottom > bottom) revealChapterTitle(link);
    };
    const revealChapterTitle = (link: HTMLElement, behavior: ScrollBehavior = 'instant') => {
        const { top, bottom } = chapterFocusViewport();
        const bounds = link.getBoundingClientRect();
        // Center a title that fits between the actual bars. Keep the start visible for a taller title.
        const free = bottom - top - bounds.height;
        const start = top + (free >= 0 ? free / 2 : Math.max(0, Math.min(4, bottom - top)));
        window.scrollBy({ top: bounds.top - start, behavior });
    };
    const showSavedChapterInContents = () => {
        if (savedChapterHiddenBySearch) {
            setPausedChapterSearch(chapterSearch);
            setChapterSearch('', true);
        }
        setActiveTab('Chapters');
        requestAnimationFrame(() => {
            const chapterLink = currentChapterLinkRef.current;
            chapterLink?.focus({ preventScroll: true });
            if (chapterLink) revealChapterTitle(chapterLink, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');
        });
    };

    return (
        <div className="ww-story-page ww-story-v2">
            {/* Sticky Header */}
            <div className="ww-story-header sticky top-0 z-30 bg-white/80 dark:bg-dark-surface/80 backdrop-blur-md border-b border-gray-200 dark:border-dark-border">
                <div className="ww-story-header-inner container mx-auto px-4 sm:px-6 h-20 flex items-center justify-between">
                    <button onClick={handleBack} className="ww-story-back flex items-center gap-2 text-sm font-sans font-medium hover:text-accent transition-colors">
                        <ArrowLeftIcon className="w-5 h-5" /> Back
                    </button>
                    <div className="flex-1 min-w-0 text-center px-4 flex items-center justify-center">
                        <h2 className="ww-story-header-title font-sans font-bold text-lg line-clamp-2 leading-tight dark:text-dark-text-rich">{storyDisplayTitle}</h2>
                    </div>
                    <div className="ww-story-header-actions flex items-center gap-4">
                        {!isStoryAuthor && <button ref={node => { storySignInActions.current['report-header'] = node; }} aria-label={currentUser ? "Report this book" : "Sign in to report this book"} onClick={event => {
                            if (currentUser) { setIsReportModalOpen(true); return; }
                            rememberStorySignIn(event, 'report-header');
                            signInFromActiveStoryTab();
                        }} className="ww-story-report text-xs font-semibold text-gray-500 hover:text-danger">{currentUser ? 'Report' : 'Sign in to report'}</button>}
                        {canShareStory && <button className="ww-story-header-icon" aria-label="Share this book" aria-haspopup="dialog" aria-controls={isShareModalOpen ? "story-share-dialog" : undefined} onClick={() => setIsShareModalOpen(true)}>
                            <ShareIcon className="w-6 h-6 text-gray-400 dark:text-gray-500 hover:text-accent dark:hover:text-accent transition-colors" />
                        </button>}
                        <button ref={node => { storySignInActions.current['bookmark-header'] = node; }} className="ww-story-header-icon aria-disabled:cursor-wait aria-disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-disabled={pendingAction === 'toggle-library' || pendingAction === 'remove-library'} aria-busy={pendingAction === 'toggle-library' || pendingAction === 'remove-library'} aria-label={!currentUser ? 'Sign in to bookmark this book' : libraryNeedsCheck ? 'Check bookmark status' : isBookInLibrary ? 'Remove bookmark' : 'Bookmark this book'} aria-pressed={libraryNeedsCheck ? undefined : isBookInLibrary} aria-describedby={libraryAddErrorOrigin === 'header' ? 'story-library-add-error' : undefined} onClick={event => { rememberStorySignIn(event, 'bookmark-header'); void handleToggleLibrary('header'); }}>
                            {isBookInLibrary ? (
                                <BookmarkIconSolid className="w-6 h-6 text-accent transition-colors" />
                            ) : (
                                <BookmarkIcon className="w-6 h-6 text-gray-400 dark:text-gray-500 hover:text-accent dark:hover:text-accent transition-colors" />
                            )}
                        </button>
                    </div>
                </div>
                {libraryAddErrorOrigin === 'header' && <p id="story-library-add-error" role="alert" className="container mx-auto px-4 pb-3 text-sm font-semibold text-danger [overflow-wrap:anywhere] dark:text-red-300 sm:px-6">{libraryAddErrorText}</p>}
            </div>

            <div className="container mx-auto px-4 sm:px-6 py-12">
                <nav className="ww-story-breadcrumb max-[640px]:[&_a]:inline-flex max-[640px]:[&_a]:min-h-11 max-[640px]:[&_a]:items-center max-[640px]:[&_a]:min-w-[44px] max-[640px]:[&_a]:justify-center" aria-label="Breadcrumb"><a href="/category">Read</a><span aria-hidden="true">›</span>{displayStoryGenres[0] && <><a dir="auto" href={`/genre/${encodeURIComponent(displayStoryGenres[0].value)}`}>{displayStoryGenres[0].label}</a><span aria-hidden="true">›</span></>}<span dir="auto" aria-current="page">{storyDisplayTitle}</span></nav>
                <section className="ww-story-hero-v2">
                    <div className="ww-story-art-column">
                        <ResilientImage src={book.coverUrl} alt="" aria-hidden="true" fallbackLabel={storyDisplayTitle} variant="cover" className="ww-story-art" />
                        <div className="ww-story-art-caption"><span className="ww-page-eyebrow">The story at a glance</span></div>
                        <div className="ww-story-genre-tags max-[640px]:[&_a]:inline-flex max-[640px]:[&_a]:min-h-11 max-[640px]:[&_a]:items-center"><AgeRatingBadge rating={book.ageRatingUnavailable ? null : book.ageRating} />{book.isAIGenerated === true && <AIBadge />}{displayStoryGenres.map(genre => <a dir="auto" key={genre.value} href={`/genre/${encodeURIComponent(genre.value)}`}>{genre.label}</a>)}<span>{readingStatusLabel}</span></div>
                    </div>
                    <div className="ww-story-copy-column">
                        <span className="ww-page-eyebrow">A WordWeft story</span>
                        <h1 ref={storyLoadHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><bdi>{storyDisplayTitle}</bdi></h1>
                        {storyAuthor?.id && storyAuthorName ? <a ref={primaryAuthorLink} className="ww-story-author-v2 max-w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" href={`/author/${encodeURIComponent(storyAuthor.id)}`} onClick={rememberPrimaryAuthor}><ResilientImage src={storyAuthor.avatarUrl} alt="" aria-hidden="true" fallbackLabel={storyAuthorName} className="w-11 h-11 shrink-0 rounded-full" /><span className="min-w-0 [overflow-wrap:anywhere]"><strong><bdi>{storyAuthorName}</bdi></strong><small>Writer</small></span></a>
                            : <div className="ww-story-author-v2 max-w-full"><span className="min-w-0 [overflow-wrap:anywhere]"><strong><bdi>{storyAuthorName || 'Author unavailable'}</bdi></strong></span></div>}
                        <div className="ww-story-actions-v2">{noPublishedChapters ? <p role="status" className="ww-story-read-action is-availability">{mainButtonText}</p> : readActionHref ? <a ref={node => { readingPlaceAction.current = node; }} className={`ww-story-read-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${hasStartedReading ? 'is-resume' : ''}`} aria-describedby={resumeChapterName ? "story-resume-chapter" : undefined} href={readActionHref} onClick={event => {
                            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                            event.preventDefault();
                            handleReadClick(event.detail === 0);
                        }}>{mainButtonText}<ArrowLeftIcon className="w-4 h-4 rotate-180" /></a> : <button ref={node => { readingPlaceAction.current = node; }} className={`ww-story-read-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${hasStartedReading ? 'is-resume' : ''}`} onClick={event => handleReadClick(event.detail === 0)} aria-busy={checkingReadingPlace || undefined} aria-describedby={resumeChapterName ? "story-resume-chapter" : undefined} disabled={resumeIndex === null || checkingReadingPlace}>{mainButtonText}<ArrowLeftIcon className="w-4 h-4 rotate-180" /></button>}{alternateGuestChapter && <a ref={alternatePreviewAction} data-chapter-id={alternateGuestChapter.id} onClick={event => {
                            if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                                || event.detail !== 0 || document.activeElement !== event.currentTarget) return;
                            const entryId = readHistoryState().wordWeftEntryId;
                            if (entryId) updateHistoryState({ wordWeftChapterReturn: { entryId, bookId, viewerId: storyViewerId, chapterId: alternateGuestChapter.id, origin: 'alternate-preview', keyboard: true } });
                        }} className="ww-story-preview-action focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[480px]:col-span-full" href={`/book/${encodeURIComponent(book.id)}/chapter/${encodeURIComponent(alternateGuestChapter.id)}`}><span className="min-w-0 [overflow-wrap:anywhere]">{alternateGuestChapter.accessLabel === 'PREVIEW' ? 'Read an open preview:' : 'Read an open chapter:'} <bdi dir="auto">{chapterTitleForDisplay(alternateGuestChapter, book.chapters.indexOf(alternateGuestChapter), chapterRosterIncomplete)}</bdi></span></a>}<button ref={node => { storySignInActions.current.library = node; }} className="ww-story-save-action aria-disabled:cursor-wait" onClick={event => {
                            rememberStorySignIn(event, 'library');
                            void handleToggleLibrary('actions');
                        }} aria-describedby={libraryAddErrorOrigin === 'actions' ? 'story-library-add-error' : undefined} aria-disabled={pendingAction === 'toggle-library' || pendingAction === 'remove-library'} aria-busy={pendingAction === 'toggle-library' || pendingAction === 'remove-library'} aria-pressed={libraryNeedsCheck ? undefined : isBookInLibrary}>{pendingAction === 'toggle-library' ? libraryNeedsCheck ? 'Checking library…' : 'Updating…' : !currentUser ? 'Sign in to add to library' : libraryNeedsCheck ? 'Check library' : isBookInLibrary ? 'In your library' : 'Add to library'}{isBookInLibrary ? <CheckCircleIcon className="w-4 h-4" /> : <PlusIcon className="w-4 h-4" />}</button>{canShareStory && <button className="ww-story-share-action" aria-haspopup="dialog" aria-controls={isShareModalOpen ? "story-share-dialog" : undefined} onClick={() => setIsShareModalOpen(true)}>Share<ShareIcon className="w-4 h-4" /></button>}{isBookInLibrary && <button className="ww-story-share-action" onClick={openManageShelvesModal}>Organize shelves</button>}</div>{isBookInLibrary && shelfSavedFor?.bookId === bookId && shelfSavedFor.viewerId === currentUser?.id && <p className="ww-shelf-help" role="status">Your shelf choices were saved.</p>}
                        {libraryAddReceipt?.scope === bookAccessKey && <p className="ww-shelf-help" role="status">{libraryAddReceipt.text}</p>}
                        {libraryAddErrorOrigin === 'actions' && <p id="story-library-add-error" role="alert" className="my-2 text-sm font-semibold text-danger [overflow-wrap:anywhere] dark:text-red-300">{libraryAddErrorText}</p>}
                        {currentUser && resumeIndex !== null && (readingPlaceStatus === 'unavailable' || retryingReadingPlace) && (
                            <p className="ww-shelf-status" role="status">
                                <span id="story-reading-place-status">{retryingReadingPlace ? 'Checking your saved reading place.' : 'Your saved reading place could not load.'}</span>{' '}
                                <button type="button" aria-describedby="story-reading-place-status" aria-disabled={retryingReadingPlace || undefined}
                                    aria-busy={retryingReadingPlace || undefined} className="font-semibold underline underline-offset-4 max-[720px]:inline-flex max-[720px]:min-h-11 max-[720px]:items-center aria-disabled:cursor-wait"
                                    ref={readingPlaceRetry} onClick={event => {
                                        if (readingPlaceStatus === 'checking') return;
                                        keyboardReadingPlaceRetry.current = event.detail === 0 && document.activeElement === event.currentTarget
                                            ? { ownerId: currentUser.id, bookId, trigger: event.currentTarget } : null;
                                        setReadingPlaceRetryScope(bookAccessKey);
                                        setReadingPlaceStatus('checking');
                                        setReadingPlaceAttempt(value => value + 1);
                                    }}>{retryingReadingPlace ? 'Retrying reading place…' : 'Retry reading place'}</button>
                            </p>
                        )}
                        {!canShareStory && !storyIsPrivateDraft && <p className="ww-shelf-status">Sharing is unavailable until this story’s publication is confirmed.</p>}
                        {shelfStatus && !isManageShelvesModalOpen && <p role="status" className="ww-shelf-status">{shelfStatus}</p>}
                        {storySummary && <StorySynopsis key={bookAccessKey} summary={storySummary} bookId={bookId} viewerId={storyViewerId} />}
                        {displayTags.length > 0 && <div className="ww-story-tag-list">{displayTags.map(tag => <a key={tag.value} href={`/tag/${encodeURIComponent(tag.value)}`}><bdi dir="auto">#{tag.label}</bdi></a>)}</div>}
                        {hasStartedReading && <div className="ww-saved-reading-progress"><div><span>Your reading progress</span><strong>{storyProgressLabel}</strong></div>{hasStoryProgressPercent && <div className="ww-reading-progress-track" role="progressbar" aria-label="Overall reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={storyProgressPercent} aria-valuetext={storyProgressLabel}><span style={{ width: `${storyProgressPercent}%` }} /></div>}<p>{finishedChapterCountLabel}{isFinished ? ' · All released chapters read' : completionUnconfirmed ? ' · Full chapter list unconfirmed' : resumeIndex !== null && !chapterOrderUnconfirmed ? ` · Continue with chapter ${(resumeIndex + 1).toLocaleString()}` : ''}{readingProgress.syncError ? ' · Your reading place hasn’t synced yet.' : readingProgress.pendingSync ? ' · Syncing your reading place…' : ''}</p>{resumeChapterName && <p id="story-resume-chapter" className="[overflow-wrap:anywhere]">{resumesSavedChapter ? 'Saved chapter: ' : 'Continue with: '}<bdi dir="auto">{resumeChapterName}</bdi>{chapterOrderUnconfirmed && ' · Chapter number unavailable'}</p>}{resumeHasSavedOffset && resumeChapterName && <p>Saved place in this chapter.</p>}</div>}

                        <dl className="ww-story-stats-v2">
                            <div><dt>Reader rating</dt><dd>
                                {reviewTotal === 0 ? <small>{formattedRating ? 'Rating unavailable: the rating and review count don’t match.' : 'No ratings yet'}</small> : <>
                                    {formattedRating ? <><StarIcon className="w-4 h-4" aria-hidden="true" /><span><span aria-hidden="true">{formattedRating} / {(5).toLocaleString()}</span><span className="sr-only">{formattedRating} out of {(5).toLocaleString()}</span></span></> : <small>Rating unavailable</small>}
                                    {reviewTotal !== null && <small>{reviewTotal.toLocaleString()} {reviewTotal === 1 ? 'review' : 'reviews'}</small>}
                                </>}
                            </dd></div>
                            <div><dt>Story views</dt><dd>{formatMetric(book.viewCount)}</dd></div>
                            <div><dt>Likes</dt><dd>{formatMetric(book.likesCount)}</dd></div>
                            <div><dt>Comments</dt><dd>{formatMetric(book.commentCount)}</dd></div>
                        </dl>
                        <p className="ww-story-publication-meta">{releasedChapterLabel} · {readingStatusLabel}{hasUnknownReleaseStatus && ' · Some chapter release statuses are unavailable'}</p>
                        {Number.isFinite(nextReleaseTime) && <div className="ww-next-release" role="status"><span>{releaseUpcoming ? 'Next chapter' : 'Scheduled release'}</span><strong>{!releaseUpcoming && 'Scheduled for '}<time dateTime={new Date(nextReleaseTime).toISOString()}>{new Date(nextReleaseTime).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset' })}</time>{!releaseUpcoming && ' · This time has passed.'}</strong><small>{releaseUpcoming ? (storyAuthorName ? <>Scheduled by <bdi dir="auto">{storyAuthorName}</bdi></> : 'Scheduled chapter release') : 'You can check whether a new chapter has been released.'}</small></div>}
                        {releaseCalendarDate && <div className="ww-next-release" role="status"><span>{calendarAnnouncementPassed ? 'Past release announcement' : 'Next chapter announced'}</span><strong><time dateTime={releaseDayKey}>{releaseCalendarDate.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })}</time></strong><small>{floatingRelease ? 'Release time zone unavailable.' : 'No release time was provided.'}{calendarAnnouncementPassed && ' Check the chapter list to see whether it was released.'}</small></div>}
                        {releaseMonth && <div className="ww-next-release" role="status"><span>{calendarAnnouncementPassed ? 'Past release announcement' : 'Next chapter announced'}</span><strong><time dateTime={releaseMonth}>{releaseMonthLabel}</time></strong><small>Release day and time unavailable.{calendarAnnouncementPassed && ' Check the chapter list to see whether it was released.'}</small></div>}
                        {releaseDateUnavailable && !releaseMonth && <div className="ww-next-release" role="status"><span>Scheduled release</span><strong>Release date unavailable.</strong><small>You can still check for a new chapter.</small></div>}
                        {((Number.isFinite(nextReleaseTime) && !releaseUpcoming) || releaseCalendarDate || releaseDateUnavailable || (currentReleaseCheck && !chapterListRefresh)) && <div className="mb-4">
                            <button type="button" className="v2-button secondary" aria-disabled={currentReleaseCheck === 'pending' || undefined} aria-busy={currentReleaseCheck === 'pending' || undefined} aria-describedby="story-release-check-status" onClick={checkLatestChaptersFrom('overview')}>{currentReleaseCheck === 'pending' ? 'Checking chapters…' : 'Check for new chapters'}</button>
                            <p id="story-release-check-status" className="mt-2 text-sm" role={chapterListRefresh ? undefined : "status"}>{currentReleaseCheck === 'pending' ? 'Checking the latest chapter list.' : currentReleaseCheck === 'failed' ? 'Couldn’t check for new chapters. Your previous chapter list is still shown.' : currentReleaseCheck === 'new' ? 'The chapter list now includes a new release.' : currentReleaseCheck === 'refreshed' ? 'Chapter list refreshed. The earlier list was incomplete, so WordWeft can’t tell which chapters are new.' : currentReleaseCheck === 'unconfirmed' ? `Chapter list checked. Some release statuses are still unavailable.${chapterAvailabilityNotice ? ` ${chapterAvailabilityNotice}` : ''}` : currentReleaseCheck === 'checked' ? chapterAvailabilityNotice || 'Chapter list checked. No new release was found.' : ''}{currentReleaseCheck === 'new' && chapterAvailabilityNotice && ` ${chapterAvailabilityNotice}`}</p>
                            {firstNewChapter && <a ref={latestReleaseLink} aria-describedby="story-release-check-status" className="mt-2 inline-block max-w-full min-h-11 content-center [overflow-wrap:anywhere] font-semibold underline" href={`/book/${encodeURIComponent(book.id)}/chapter/${encodeURIComponent(firstNewChapter.id)}`} onClick={event => {
                                if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                event.preventDefault();
                                const returnByKeyboard = event.detail === 0 && document.activeElement === event.currentTarget;
                                handleReadChapterClick(firstNewChapterIndex, returnByKeyboard, returnByKeyboard ? 'new-release' : undefined);
                            }}>{!currentUser && firstNewChapter.accessLabel === 'PREVIEW' ? 'Preview new chapter' : !currentUser && firstNewChapter.accessLabel === 'SIGN_IN' ? 'Sign in to read new chapter' : firstNewChapter.accessLabel !== undefined && !['FULL', 'PREVIEW', 'SIGN_IN'].includes(firstNewChapter.accessLabel) ? 'Check access to new chapter' : 'Read new chapter'} {(firstNewChapterIndex + 1).toLocaleString()}{firstNewChapter.title?.trim() && <>: <bdi dir="auto">{firstNewChapter.title.trim()}</bdi></>}</a>}
                        </div>}
                        {(storyWarningLabels.length > 0 || contentNote) && <section className="book-content-guidance" aria-labelledby="story-content-guidance-title"><strong role="heading" aria-level={2} id="story-content-guidance-title">Content guidance</strong>{storyWarningLabels.length > 0 && <ul className="content-warning-list m-0 list-none p-0" role="list" aria-label="Story content warnings">{storyWarningLabels.map(label => <li key={label} className="min-w-0 max-w-full [overflow-wrap:anywhere]"><span>{label}</span></li>)}</ul>}{contentNote && <p dir="auto" className="text-start whitespace-pre-wrap [overflow-wrap:anywhere]">{contentNote}</p>}{storyWarningLabels.includes('Warning details unavailable') && <a className="mt-2 inline-flex min-h-11 items-center font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" href="/safety#safety-12">How WordWeft labels sensitive content</a>}</section>}
                        {!storyIsPrivateDraft && <a href={discussLink(book.id, null, isStoryAuthor)} className="ww-story-community-link"><ChatBubbleLeftIcon className="w-4 h-4" />Discuss in Community</a>}
                        {storyIsPrivateDraft && <p className="mt-3 text-sm text-text-body dark:text-dark-text-body">This is a private draft. Publish it before sharing a public link.</p>}
                        {!storyIsPrivateDraft && showLibraryNudge && <div className="ww-library-saved-nudge ww-arrive-quiet" {...libraryNudgeInteraction}><span role="status">{canShareStory ? "Saved to your library. Share this story?" : "Saved to your library."}</span>{canShareStory && <button type="button" aria-haspopup="dialog" onClick={event => {
                            const button = storySignInActions.current.library;
                            libraryShareReturnTarget.current = button && event.detail === 0 && document.activeElement === event.currentTarget
                                ? { scope: bookAccessKey, button } : null;
                            setShowLibraryNudge(false);
                            setIsShareModalOpen(true);
                        }}>Share</button>}</div>}
                    </div>
                    <aside ref={chapterRailRef} className="ww-story-contents-rail" aria-label="Table of contents"><span className="ww-page-eyebrow">Table of contents</span><h2>{chapterCountUnavailable ? 'Chapter count unavailable' : <>{book.chapters.length.toLocaleString()} {book.chapters.length === 1 ? 'chapter' : 'chapters'}{chapterRosterIncomplete ? ' shown' : ''}</>}</h2>{book.chapters.length > 0 ? <><p>{book.chapters.length > contentsPreviewLimit ? <>Showing the first {contentsPreviewLimit.toLocaleString()} of {book.chapters.length.toLocaleString()} {chapterRosterIncomplete ? 'loaded chapters' : 'chapters'}.{releasedChapterCount < book.chapters.length && <> {releasedChapterLabel}.</>}</> : releasedChapterCount < book.chapters.length ? <>{releasedChapterLabel}{(chapterRosterIncomplete || hasUnknownReleaseStatus) && '.'}</> : 'Read in chapter order.'}{chapterRosterIncomplete ? ' The full chapter list couldn’t be confirmed.' : hasUnknownReleaseStatus && ' Some chapter release statuses are unavailable.'}</p><div ref={chapterRailScrollRef} onKeyDown={moveChapterLinkFocus} role={chapterRailClips ? "region" : undefined} aria-label={chapterRailClips ? "Scrollable chapter preview" : undefined} tabIndex={chapterRailClips ? 0 : undefined} className="ww-story-contents-scroll rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{book.chapters.slice(0, contentsPreviewLimit).map((chapter, index) => <ChapterItem key={chapter.id} bookId={book.id} titleHeading="h3" chapter={chapter} index={index} chapterNumbersUnconfirmed={chapterRosterIncomplete} repeatedChapterTitle={isRepeatedReleasedTitle(chapter, index)} signedIn={!!currentUser} readingPlaceStatus={readingPlaceStatus} progress={storyChapterDisplayProgress(chapter, readingProgress)} hasSavedOffset={hasSavedStoryChapterOffset(chapter, readingProgress)} current={hasStartedReading && !hasFinishedShownChapters && resumeIndex === index} onRead={keyboard => handleReadChapterClick(index, keyboard, 'rail')} onToggleLike={(id, keyboard) => handleToggleChapterLike(id, 'rail', keyboard)} likeError={chapterLikeErrors[chapterLikeKey(chapter.id, 'rail')]} isLikePending={pendingChapterLikes.has(chapterLikeRequestKey(chapter.id))} reactionNeedsCheck={needsChapterLikeCheck.has(chapterLikeRequestKey(chapter.id))} />)}</div><button className="ww-story-view-contents" onClick={openChapterListFromRail}>View all chapters<ArrowLeftIcon className="w-4 h-4 rotate-180" /></button>
                    {!currentUser && openingChapter && resumeIndex !== null && resumeIndex >= contentsPreviewLimit && <a data-story-opening-chapter={openingChapter.id} className="ww-story-view-contents min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" href={`/book/${encodeURIComponent(book.id)}/chapter/${encodeURIComponent(openingChapter.id)}`} onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        handleReadChapterClick(resumeIndex, event.detail === 0, 'rail-opening');
                    }}>{chapterOrderUnconfirmed ? 'Open first listed released chapter' : `Open first released chapter (${(resumeIndex + 1).toLocaleString()})`}<ArrowLeftIcon className="w-4 h-4 rotate-180" aria-hidden="true" /></a>}
                    {showContinueChapter && resumeIndex !== null && <button type="button" className="ww-story-view-contents" aria-describedby={resumeChapterName && chapterOrderUnconfirmed ? 'story-resume-chapter' : undefined} onClick={showSavedChapterInContents}>
                        {chapterOrderUnconfirmed ? (resumesSavedChapter ? 'Show saved chapter in contents' : 'Show chapter to continue') : `Show chapter ${(resumeIndex + 1).toLocaleString()} in contents`}<ArrowLeftIcon className="w-4 h-4 rotate-180" aria-hidden="true" /></button>}</> : chapterRosterIncomplete ? <><p>The chapter list couldn’t be read.</p><button type="button" className="ww-story-view-contents min-h-11 focus-visible:outline focus-visible:outline-2" onClick={openChapterListFromRail}>Go to chapter retry options<ArrowLeftIcon className="w-4 h-4 rotate-180" aria-hidden="true" /></button></> : <p>No published chapters yet.</p>}</aside>
                </section>

                {/* Tab Navigation */}
                <div id="story-guide-tabs" role="tablist" aria-label="Story details" className="ww-story-tabs flex border-b border-gray-200 dark:border-dark-border mb-8 max-w-4xl mx-auto">
                    {storyTabs.map((tab, index) => {
                        const btn = (
                            <button
                                key={tab}
                                type="button"
                                ref={node => { storyTabRefs.current[index] = node; }}
                                id={`story-guide-tab-${index}`}
                                role="tab"
                                tabIndex={activeTab === tab ? 0 : -1}
                                aria-selected={activeTab === tab}
                                aria-controls="story-guide-panel"
                                onClick={() => setActiveTab(tab)}
                                onKeyDown={event => {
                                    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
                                        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                                    const step = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
                                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? storyTabs.length - 1
                                        : event.key === 'ArrowRight' ? (index + step + storyTabs.length) % storyTabs.length
                                        : event.key === 'ArrowLeft' ? (index - step + storyTabs.length) % storyTabs.length : -1;
                                    if (next < 0) return;
                                    event.preventDefault();
                                    setActiveTab(storyTabs[next]);
                                    storyTabRefs.current[next]?.focus();
                                }}
                                className={`px-6 py-3 font-sans font-medium text-sm transition-colors border-b-2 ${activeTab === tab
                                    ? 'border-accent text-accent'
                                    : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-text-rich dark:hover:text-dark-text-rich'
                                    }`}
                            >
                                {tab}
                            </button>
                        );
                        if (tab === 'Characters') {
                            return (
                                <FeatureSparkle key={tab} featureId="character-tab" tooltip="Meet the characters in this story" position="bottom" delay={3000}>
                                    {btn}
                                </FeatureSparkle>
                            );
                        }
                        return btn;
                    })}
                </div>

                <div id="story-guide-panel" role="tabpanel" aria-labelledby={`story-guide-tab-${storyTabs.indexOf(activeTab)}`} tabIndex={0} className="ww-story-tab-content max-w-4xl mx-auto mb-16 min-h-[400px]" onFocus={event => {
                    if (event.target !== event.currentTarget || !event.currentTarget.matches(':focus-visible')) return;
                    const heading = activeTab === 'Chapters' ? chapterListHeadingRef.current : activeTab === 'Reviews' ? reviewRecoveryHeading.current : null;
                    if (!heading) return;
                    heading.focus({ preventScroll: true });
                    const box = heading.getBoundingClientRect();
                    const height = window.visualViewport?.height ?? window.innerHeight;
                    if (box.top < 96 || box.bottom > height - 68) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
                }}>
                    {activeTab === 'Chapters' && (
                        <section className="animate-fade-in">
                            <h3 id="published-chapters" ref={chapterListHeadingRef} tabIndex={-1} className="mb-4 scroll-mt-[96px] font-sans text-2xl font-bold text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">Chapters</h3>
                            {(chapterRosterIncomplete && book.chapters.length > 0 || chapterListRefresh) && <div className="mb-3 text-sm">
                                <p id="story-partial-chapter-list-status" role="status" className="mb-2">{chapterListRefresh === 'pending' ? 'Reloading the chapter list. You can still read the chapters below.'
                                    : chapterListRefresh === 'failed' ? 'Couldn’t reload the chapter list. The available chapters are still shown.'
                                    : chapterListRefresh === 'unconfirmed' ? `Chapter list refreshed. Some release statuses are still unavailable.${chapterAvailabilityNotice ? ` ${chapterAvailabilityNotice}` : ''}`
                                    : chapterListRefresh ? chapterAvailabilityNotice || 'Chapter list refreshed.'
                                    : 'Some chapter entries couldn’t be shown. The chapters available to read are below.'}</p>
                                <button type="button" data-retry-partial-chapters className="v2-button secondary min-h-11"
                                    aria-describedby="story-partial-chapter-list-status" aria-disabled={currentReleaseCheck === 'pending' || undefined}
                                    aria-busy={chapterListRefresh === 'pending' || undefined} onClick={checkLatestChaptersFrom('chapters')}>
                                    {chapterListRefresh === 'pending' ? 'Reloading chapters…' : chapterRosterIncomplete ? 'Retry chapter list' : 'Refresh chapter list'}
                                </button>
                            </div>}
                            {returnedChapterUnavailable && <p role="status" className="mb-3 text-sm">That chapter is no longer available in this list.{showChapterFinder && chapterSearch ? ' Your search is still here.' : ''}</p>}
                            {showChapterFinder && <div className="mb-4 rounded-xl border border-gray-200 px-4 py-3 dark:border-dark-border">
                                <label className="block text-sm font-semibold" htmlFor="story-chapter-search">Find a chapter</label>
                                <div className="mt-2 flex flex-wrap items-center gap-2 max-[420px]:flex-col max-[420px]:items-stretch">
                                    <input ref={chapterSearchRef} dir="auto" id="story-chapter-search" type="search" value={composingChapterSearch ?? chapterSearch} maxLength={chapterSearchLimit}
                                        aria-describedby={[(hasAvailableChapterMatch || chapterQuery) && 'story-chapter-search-keyboard-help', chapterSearchPasteWarning && 'story-chapter-search-paste-limit'].filter(Boolean).join(' ') || undefined}
                                        onPaste={event => {
                                            const field = event.currentTarget;
                                            const raw = event.clipboardData.getData('text/plain');
                                            const text = raw.replace(/[\r\n]+/g, ' ');
                                            const start = field.selectionStart ?? field.value.length;
                                            const end = field.selectionEnd ?? start;
                                            const tooLong = field.value.length - (end - start) + text.length > chapterSearchLimit;
                                            if (tooLong || raw !== text) event.preventDefault();
                                            setChapterSearchPasteWarning(tooLong);
                                            if (tooLong) revealPlanningFieldFeedback(field, 'story-chapter-search-paste-limit');
                                            if (!tooLong && raw !== text) {
                                                field.setRangeText(text, start, end, 'end');
                                                if (chapterSearchComposing.current) setComposingChapterSearch(field.value);
                                                else setChapterSearch(field.value);
                                            }
                                        }}
                                        onKeyDown={event => {
                                            if (event.key === 'Escape' && (chapterSearch || chapterSearchPasteWarning) && composingChapterSearch === null
                                                && !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229
                                                && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                                                event.preventDefault();
                                                event.stopPropagation();
                                                if (event.repeat) return;
                                                if (chapterSearchPasteWarning) setChapterSearchPasteWarning(false);
                                                else setChapterSearch('');
                                                return;
                                            }
                                            if ((event.key !== 'Enter' && event.key !== 'ArrowDown') || !chapterQuery || composingChapterSearch !== null
                                                || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.keyCode === 229) return;
                                            const firstMatch = fullChapterListRef.current?.querySelector<HTMLAnchorElement>('a[data-chapter-read]');
                                            const target = firstMatch ?? chapterSearchResultRef.current;
                                            if (!target) return;
                                            event.preventDefault();
                                            target.focus({ preventScroll: true });
                                            if (firstMatch) revealChapterTitle(firstMatch);
                                            else target.scrollIntoView({ block: 'center', behavior: 'instant' });
                                        }}
                                        onCompositionStart={event => { chapterSearchComposing.current = true; setComposingChapterSearch(event.currentTarget.value); }}
                                        onCompositionEnd={event => {
                                            if (chapterSearchComposing.current) setChapterSearch(event.currentTarget.value);
                                            else event.currentTarget.value = chapterSearch;
                                        }}
                                        onChange={event => {
                                            if (chapterSearchComposing.current) setComposingChapterSearch(event.currentTarget.value);
                                            else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = chapterSearch;
                                            else setChapterSearch(event.currentTarget.value);
                                        }} placeholder={chapterRosterIncomplete ? 'Chapter title' : 'Chapter number or title'} className="min-w-0 flex-1 scroll-mt-[80px] rounded-lg border border-gray-300 bg-transparent px-3 py-2 dark:border-dark-border [&::-webkit-search-cancel-button]:appearance-none" />
                                    {(composingChapterSearch ?? chapterSearch) && <button type="button" className="min-h-11 px-2 font-semibold underline max-[420px]:self-start" onClick={() => { setChapterSearch(''); chapterSearchRef.current?.focus(); }}>Clear chapter search</button>}
                                </div>
                                {pausedChapterSearch && !(composingChapterSearch ?? chapterSearch) && <button type="button"
                                    className="mt-2 min-h-11 max-w-full px-2 text-start font-semibold underline [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2"
                                    onClick={() => {
                                        setChapterSearch(pausedChapterSearch);
                                        focusChapterFinder();
                                    }}>Restore chapter search: <bdi dir="auto">“{pausedChapterSearch}”</bdi></button>}
                                {chapterSearchPasteWarning && <div className="mt-2 text-sm">
                                    <p id="story-chapter-search-paste-limit" role="status">Nothing was pasted. Chapter search supports up to {chapterSearchLimit.toLocaleString()} characters.</p>
                                    <button type="button" className="min-h-11 rounded px-2 text-start font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={event => {
                                        setChapterSearchPasteWarning(false);
                                        if (event.detail === 0 && document.activeElement === event.currentTarget) focusChapterFinder();
                                    }}>Dismiss paste warning</button>
                                </div>}
                                {composingChapterSearch !== null && <p role="status" className="mt-2 text-sm">Finish typing to update the chapter results.</p>}
                                <p ref={chapterSearchResultRef} tabIndex={chapterQuery ? -1 : undefined} className={chapterQuery ? 'mt-2 rounded-sm text-sm [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2' : undefined} role={composingChapterSearch === null ? "status" : undefined}>{chapterQuery && (matchingChapters.length === 0 ? chapterRosterIncomplete && Number.isFinite(chapterNumber) && chapterNumber >= 1 ? 'Chapter numbers are unconfirmed. Search by chapter title.' : exactChapterNumber && Number.isSafeInteger(chapterNumber) ? `Chapter ${chapterNumber.toLocaleString()} isn’t in this list. Try searching by title.` : <>{chapterRosterIncomplete ? 'No matches in the chapters shown for' : 'No chapters match'} <bdi dir="auto">“{chapterSearch.trim()}”</bdi>.</> : `${matchingChapters.length.toLocaleString()} ${matchingChapters.length === 1 ? 'chapter matches' : 'chapters match'}`)}{unreleasedChapterMatches > 0 && ` · ${unreleasedChapterMatches.toLocaleString()} not released yet`}{unknownChapterMatches > 0 && ` · ${unknownChapterMatches.toLocaleString()} with release status unavailable`}</p>
                                {chapterQuery && !hasAvailableChapterMatch && <button type="button" className="min-h-11 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => focusChapterFinder(true)}>Edit chapter search</button>}
                                {(hasAvailableChapterMatch || chapterQuery) && <p id="story-chapter-search-keyboard-help" className="mt-1 text-sm text-text-body dark:text-dark-text-body">{hasAvailableChapterMatch
                                    ? 'Press Enter or Down Arrow to focus the first available chapter.'
                                    : 'Press Enter or Down Arrow to go to the search result message.'}</p>}
                                {savedChapterHiddenBySearch && resumeIndex !== null && <button type="button" className="mt-2 min-h-11 rounded-lg border border-gray-300 px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent dark:border-dark-border" onClick={showSavedChapterInContents}>{resumesSavedChapter ? (chapterOrderUnconfirmed ? 'Show saved chapter' : `Show saved chapter ${(resumeIndex + 1).toLocaleString()}`) : (chapterOrderUnconfirmed ? 'Show chapter to continue' : `Show chapter ${(resumeIndex + 1).toLocaleString()} to continue`)}</button>}
                            </div>}
                            <div ref={fullChapterListRef} className="ww-story-full-contents" onKeyDown={moveChapterLinkFocus}>
                                {chapterRosterIncomplete && book.chapters.length === 0 && <div className="ww-section-retry"><p role="status" id="story-chapter-list-unreadable">The chapter list couldn’t be read. Try loading the story again.</p><button type="button" className="v2-button secondary min-h-11" aria-describedby="story-chapter-list-unreadable" ref={chapterListRetry} onClick={event => retryStory(event, 'chapters')}>Retry chapter list</button></div>}
                                {releasedChapterCount === 0 && !(chapterRosterIncomplete && book.chapters.length === 0) && <p className="text-text-body dark:text-dark-text-body">{chapterRosterIncomplete
                                    ? 'No releases could be confirmed from the available chapter entries.'
                                    : hasUnknownReleaseStatus ? 'No releases could be confirmed. Some chapter release statuses are unavailable.'
                                    : <>No chapters have been released yet.{book.chapters.length > 0 && ' Unreleased chapters are shown below.'}</>}</p>}
                                {matchingChapters.map(({ chapter, index: i }) => {
                                    const chapterProgress = storyChapterDisplayProgress(chapter, readingProgress);
                                    return (
                                        <ChapterItem
                                            bookId={book.id}
                                            key={chapter.id}
                                            chapter={chapter}
                                            index={i} chapterNumbersUnconfirmed={chapterRosterIncomplete} repeatedChapterTitle={isRepeatedReleasedTitle(chapter, i)}
                                            progress={chapterProgress}
                                            hasSavedOffset={hasSavedStoryChapterOffset(chapter, readingProgress)}
                                            signedIn={!!currentUser} readingPlaceStatus={readingPlaceStatus}
                                            current={hasStartedReading && !hasFinishedShownChapters && resumeIndex === i}
                                            currentChapterLinkRef={canRevealSavedChapter && resumeIndex === i ? currentChapterLinkRef : undefined}
                                            onRead={keyboard => handleReadChapterClick(i, keyboard, 'full')}
                                            onToggleLike={(id, keyboard) => handleToggleChapterLike(id, 'chapters', keyboard)} likeError={chapterLikeErrors[chapterLikeKey(chapter.id, 'chapters')]}
                                            isLikePending={pendingChapterLikes.has(chapterLikeRequestKey(chapter.id))} reactionNeedsCheck={needsChapterLikeCheck.has(chapterLikeRequestKey(chapter.id))}
                                        />
                                    )
                                })}
                            </div>
                            {showChapterFinder && matchingChapters.length > 12 && <button type="button" className="mt-4 min-h-11 rounded-lg border border-gray-300 px-4 text-sm font-semibold underline underline-offset-4 dark:border-dark-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" onClick={() => focusChapterFinder()}>Back to chapter search</button>}
                        </section>
                    )}

                    {activeTab === 'Characters' && (
                        <section className="animate-fade-in">
                            <CharacterList bookId={bookId} readOnly={true} />
                        </section>
                    )}

                    {activeTab === 'Story Bible' && <ReaderStoryBible bookId={bookId} chapters={book.chapters} refreshKey={currentUser?.id || 'guest'} />}
                    {activeTab === 'Reviews' && (
                        <section className="animate-fade-in">
                            <h3 ref={reviewRecoveryHeading} tabIndex={-1} className="font-sans text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-6 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Community Reviews</h3>
                            {storyIsPrivateDraft ? <p>Public reviews aren’t available while this story is a private draft.</p> : <>
                            {deletedReviewReceipt?.bookId === bookId && deletedReviewReceipt.reviewerId === currentUser?.id && !currentUserReview && <p role="status" className="mb-4 font-medium">{deletedReviewReceipt.checked ? 'Your review is no longer on this story.' : 'Your review was deleted.'}</p>}
                            {reviewDeleteNotice?.scope === bookAccessKey && <p role="status" className="mb-4 font-medium">{reviewDeleteNotice.text}</p>}
                            {reviewsLoading && <p ref={reviewRetryProgress} tabIndex={-1} role="status" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Loading reviews…</p>}
                            {reviewsError && <div className="ww-section-retry" role="alert"><p id="story-reviews-load-error" dir="auto" className="[overflow-wrap:anywhere]">{reviewsError}</p><button type="button" ref={reviewRetryButton} className="v2-button secondary" aria-describedby="story-reviews-load-error" onClick={event => {
                                if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                    keyboardReviewRetry.current = { bookId, viewerId: storyViewerId, trigger: event.currentTarget };
                                }
                                keepReadableReviewsOnReload.current = allReviews.length > 0;
                                setReviewsAttempt(value => value + 1);
                            }}>Retry reviews</button></div>}
                            {!reviewsLoading && !reviewsError && partialReviews && <div className="ww-section-retry">
                                <p id="story-reviews-partial-error" role="status">{reviewPresenceUnconfirmed
                                    ? 'We couldn’t confirm whether you’ve already reviewed this story. Retry missing reviews before writing one.'
                                    : 'Some reviews couldn’t be shown.'}</p><button type="button" ref={reviewRetryButton} className="v2-button secondary min-h-11" aria-describedby="story-reviews-partial-error" onClick={event => {
                                    if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                        keyboardReviewRetry.current = { bookId, viewerId: storyViewerId, trigger: event.currentTarget };
                                    }
                                    keepReadableReviewsOnReload.current = true;
                                    setReviewsAttempt(value => value + 1);
                                }}>Retry missing reviews</button>
                            </div>}
                            {!reviewsLoading && !reviewsError && !partialReviews && allReviews.length > 0 && reviewTotal !== null && allReviews.length !== reviewTotal && (
                                <div className="ww-section-retry">
                                    <p id="story-reviews-count-mismatch" role="status">Showing {allReviews.length.toLocaleString()} {allReviews.length === 1 ? 'review' : 'reviews'}. The story summary lists {reviewTotal.toLocaleString()} {reviewTotal === 1 ? 'review' : 'reviews'}.</p>
                                    <button type="button" ref={reviewRetryButton} className="v2-button secondary min-h-11" aria-describedby="story-reviews-count-mismatch" onClick={event => {
                                        if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                            keyboardReviewRetry.current = { bookId, viewerId: storyViewerId, trigger: event.currentTarget };
                                        }
                                        keepReadableReviewsOnReload.current = true;
                                        setReviewsAttempt(value => value + 1);
                                    }}>Retry review list</button>
                                </div>
                            )}
                            {!reviewsLoading && !reviewsError && !partialReviews && allReviews.length === 0 && (reviewTotal !== null && reviewTotal > 0 ? (
                                <div className="ww-section-retry">
                                    <p id="story-reviews-empty-mismatch" role="status">No reviews are available to read right now, though the story summary lists reviews.</p>
                                    <button type="button" ref={reviewRetryButton} className="v2-button secondary min-h-11" aria-describedby="story-reviews-empty-mismatch" onClick={event => {
                                        if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                            keyboardReviewRetry.current = { bookId, viewerId: storyViewerId, trigger: event.currentTarget };
                                        }
                                        setReviewsAttempt(value => value + 1);
                                    }}>Retry reviews</button>
                                </div>
                            ) : (
                                <p className="mb-4 text-sm text-text-body dark:text-dark-text-body" role="status">No reviews yet. Be the first to share what you thought of this story.</p>
                            ))}
                            {((!reviewsLoading && !reviewsError && !reviewPresenceUnconfirmed) || currentUserReview) && <div className="ww-story-review-entry">
                                {!currentUser ? <div><p>Sign in to share your thoughts on this story.</p><button type="button" ref={node => { storySignInActions.current.review = node; }} data-story-review-sign-in onClick={event => {
                                    rememberStorySignIn(event, 'review');
                                    onSignInToReview();
                                }}>Sign in to review</button></div> : currentUserReview ? <div><div className="ww-story-own-review-heading"><h4 ref={ownReviewHeading} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">Your review</h4>{!reviewsLoading && !reviewsError && <div><button onClick={event => openReviewComposer(true, event.currentTarget)} aria-label="Edit your review"><PencilIcon className="w-4 h-4" /></button><button onClick={() => { setDeleteReviewError(null); setConfirmation('review'); }} aria-label="Delete your review"><TrashIcon className="w-4 h-4" /></button></div>}</div><div><ReviewRating rating={currentUserReview.rating} /></div><p className="text-xs text-text-body dark:text-dark-text-body"><ReviewTimestamp value={currentUserReview.date} long posted /></p><p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{reviewBodyText(currentUserReview.comment)}</p>
                                    {updatedReviewReceipt?.bookId === bookId && updatedReviewReceipt.reviewerId === currentUser?.id && updatedReviewReceipt.reviewId === currentUserReview.id && <p role="status" className="mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body">Your review was updated.</p>}
                                    {Array.isArray(currentUserReview.replies) && (() => {
                                        const readable = readableReviewReplies(currentUserReview.replies);
                                        return <>{readable.length > 0 && <details className="ww-story-own-review-replies" onKeyDown={event => {
                                            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                                                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
                                            event.preventDefault();
                                            event.stopPropagation();
                                            closeDisclosureAndRevealSummary(event.currentTarget);
                                        }}>
                                            <summary>{readable.length.toLocaleString()} {readable.length === 1 ? 'reply' : 'replies'} to your review</summary>
                                            <ReviewReplies replies={readable} />
                                            {readable.length >= 4 && <button type="button" className="mt-3 min-h-[44px] rounded px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                                const details = event.currentTarget.closest('details');
                                                if (details) closeDisclosureAndRevealSummary(details);
                                            }}>Hide replies to your review</button>}
                                        </details>}
                                        {currentUserReview.replies.some(reply => !isReadableReviewReply(reply)) && <p role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Some replies to your review couldn’t be shown.</p>}</>;
                                    })()}
                                </div> : <div><p>{reviewHasUnsavedChanges && !reviewNeedsCheck ? 'Your review draft is kept on this page.' : 'What stayed with you?'}</p><button onClick={event => openReviewComposer(false, event.currentTarget)}>{reviewHasUnsavedChanges && !reviewNeedsCheck ? 'Resume review draft' : 'Write a review'}<PencilIcon className="w-4 h-4" /></button></div>}
                            </div>}

                            {/* Other Reviews */}
                            <div className="space-y-6" aria-busy={reviewsLoading || undefined}>
                                {allReviews.filter(review => review.userId !== currentUser?.id && reviewBelongsToStory(review, bookId)).map(review => (
                                    <ReviewItem
                                        key={`${storyViewerId ?? 'guest'}:${review.id}`}
                                        review={review}
                                        currentUser={currentUser}
                                        onReply={handleReplyToReview}
                                        onCheckReply={checkReplyToReview}
                                        restoreExpanded={reviewRepliesToRestore.current?.includes(review.id) ?? false}
                                        rememberExpanded={rememberReviewReplies}
                                    />
                                ))}
                            </div></>}
                        </section>
                    )}
                </div>

                <AdUnit format="article" />

                {/* More from author */}
                {recommendationAuthorId && (authorBooks.length > 0 || !['idle', 'ready'].includes(authorBooksStatus) || retriedAuthorBooksScope === bookAccessKey || missingRecommendedStoryFor === bookAccessKey) && (
                    <section ref={otherStoriesShelf} onClickCapture={markAuthorStoryForReturn} className="ww-more-from-author max-w-6xl mx-auto">
                        <h3 ref={otherStoriesHeading} tabIndex={-1} className="font-sans text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">More from {storyAuthorName ? <bdi dir="auto">{storyAuthorName}</bdi> : 'this writer'}</h3>
                        {authorBooksStatus === 'loading' && <p ref={otherStoriesLoading} tabIndex={-1} role="status">Loading more stories…</p>}
                        {(authorBooksStatus === 'error' || authorBooksStatus === 'partial') && <div className="ww-section-retry" role={authorBooksStatus === 'error' ? 'alert' : 'status'}><p id="story-other-books-load-error">{authorBooksStatus === 'partial' ? authorBooks.length && retriedAuthorBooksScope === bookAccessKey
                            ? 'Some recommendations couldn’t be shown. Available recommendations are still below.'
                            : 'Some recommendations couldn’t be shown.' : 'More stories from this author could not be loaded.'}</p><button ref={otherStoriesRetry} type="button" className="v2-button secondary" aria-describedby="story-other-books-load-error" onClick={event => {
                            authorRetryDestination.current = event.detail === 0 && document.activeElement === event.currentTarget
                                ? { key: bookAccessKey, trigger: event.currentTarget } : null;
                            setRetriedAuthorBooksScope(bookAccessKey);
                            setAuthorBooksAttempt(value => value + 1);
                        }}>Retry more stories</button></div>}
                        {missingRecommendedStoryFor === bookAccessKey && (authorBooksStatus === 'ready' || authorBooksStatus === 'partial') && <p role="status">{authorBooksStatus === 'partial'
                            ? 'The story you opened couldn’t be confirmed in this partial list.'
                            : 'That story is no longer listed here.'}</p>}
                        {authorBooksStatus === 'ready' && retriedAuthorBooksScope === bookAccessKey && <p role="status">{authorBooks.length
                            ? `Recommendations updated. ${authorBooks.length.toLocaleString()} ${authorBooks.length === 1 ? 'story is' : 'stories are'} available.`
                            : 'No other stories from this author are available yet.'}</p>}
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6">
                            {authorBooks.map(b => (
                                <BookCard key={b.id} book={b} coverTabStop={false} mobileGenreBelowCover onClick={() => window.location.hash = `/book/${encodeURIComponent(b.id)}`} />
                            ))}
                        </div>
                    </section>
                )}
            </div>

            {isReviewComposeOpen && currentUser && !storyIsPrivateDraft && <div className="ww-review-compose-overlay" onClick={event => { if (event.target === event.currentTarget && pendingAction !== 'save-review') setIsReviewComposeOpen(false); }}><div ref={reviewDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="review-compose-title" className="ww-review-compose-panel"><div className="ww-review-compose-heading"><h2 id="review-compose-title">{isEditingReview ? 'Edit your review' : 'Rate & review'}</h2><button type="button" onClick={() => setIsReviewComposeOpen(false)} disabled={pendingAction === 'save-review'} aria-label="Close review"><XMarkIcon className="w-5 h-5" /></button></div><p className="[overflow-wrap:anywhere]"><bdi dir="auto">{storyDisplayTitle}</bdi>{storyAuthorName && <> by <bdi dir="auto">{storyAuthorName}</bdi></>}</p><form onSubmit={handleSubmitReview}><p id="story-review-visibility" className="text-sm text-text-body dark:text-dark-text-body">Your rating and review will be public on this story.</p><div id="story-review-rating-label" className="mb-[9px] mt-6 text-xs font-medium">Your rating <span aria-hidden="true">(required)</span></div><StarRatingInput rating={userRating} setRating={value => { setUserRating(value); if (reviewError) setReviewError(null); }} hoverRating={hoverRating} setHoverRating={setHoverRating} disabled={pendingAction === 'save-review' || !!reviewNeedsCheck} /><p id="story-review-rating-selection" role="status" aria-atomic="true" className="text-sm font-medium text-text-body dark:text-dark-text-body">{userRating > 0 ? `Selected: ${userRating.toLocaleString()} of ${(5).toLocaleString()} stars.` : 'Choose a star rating.'}</p><label htmlFor="story-review-content">Your review</label><textarea id="story-review-content" dir="auto" readOnly={pendingAction === 'save-review' || !!reviewNeedsCheck} aria-describedby="story-review-count story-review-visibility" aria-invalid={reviewOverLimit || undefined} value={userComment} onChange={event => {
    const field = event.currentTarget;
    setUserComment(field.value);
    if (reviewError) setReviewError(null);
    if (!reviewOverLimit && field.value.trim().length > reviewCharacterLimit) {
        const element = reviewDialogRef.current;
        if (element) revealPlanningFieldFeedback(field, 'story-review-count', {
            element,
            stickyStart: window.matchMedia('(max-height: 620px)').matches ? '.ww-review-compose-heading' : undefined,
            stickyEnd: window.matchMedia('(min-height: 341px) and (max-height: 620px)').matches ? '.ww-review-compose-actions' : undefined,
        });
    }
}} placeholder="What stayed with you?" rows={6} required data-dialog-focus /><p id="story-review-count" role={reviewOverLimit ? 'status' : undefined}>{reviewCharacterCount.toLocaleString()} of {reviewCharacterLimit.toLocaleString()} characters{reviewOverLimit ? ` · Remove ${(reviewCharacterCount - reviewCharacterLimit).toLocaleString()} ${reviewCharacterCount - reviewCharacterLimit === 1 ? 'character' : 'characters'} to post.` : ''}</p>{pendingAction === 'save-review' && <p role="status">{reviewNeedsCheck ? 'Checking the story for this review…' : 'Saving this rating and review.'}</p>}{reviewError && <p id="story-review-save-error" dir="auto" className="ww-review-compose-error [overflow-wrap:anywhere]" role="alert">{reviewError}</p>}{reviewPresenceUnconfirmed && !reviewNeedsCheck && <p id="story-review-presence" role="status">WordWeft couldn’t check for an existing review. Close this form and use Retry missing reviews. Your draft will stay here.</p>}{keepReviewDraft && currentUserReview && <aside aria-label="Saved review" className="mt-3 rounded-md border border-current px-3 py-2 text-sm text-text-body dark:text-dark-text-body">
    <p className="font-semibold">Currently on the story</p>
    <ReviewRating rating={currentUserReview.rating} />
    <p dir="auto" className="whitespace-pre-wrap text-start [overflow-wrap:anywhere]">{reviewBodyText(currentUserReview.comment)}</p>
    <p className="mt-2">Update review replaces this saved version with your draft.</p>
</aside>}{reviewHasUnsavedChanges && !reviewNeedsCheck && pendingAction !== 'save-review' && <p className="mt-3 text-sm text-text-body dark:text-dark-text-body">Closing keeps these edits on this page. <button type="button" className="min-h-[44px] min-w-[44px] font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={discardReviewEdits}>Discard changes</button></p>}{reviewUnchanged && !reviewNeedsCheck && pendingAction !== "save-review" && <p id="story-review-unchanged" role="status" className="text-sm text-text-body dark:text-dark-text-body">No changes to save. Edit your rating or review to update it.</p>}{pendingAction !== "save-review" && (!userRating || !submittedReviewText) && <p id="story-review-submit-help" className="text-sm text-text-body dark:text-dark-text-body">{!userRating && !submittedReviewText ? "Choose a rating and write a review before posting." : !userRating ? "Choose a rating before posting." : "Write a review before posting."}</p>}{pendingAction !== "save-review" && !reviewNeedsCheck && submittedReviewText && !userRating && <button type="button" className="min-h-11 rounded-sm text-sm font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={() => {
    const panel = reviewDialogRef.current;
    const firstStar = panel?.querySelector<HTMLButtonElement>('[aria-labelledby="story-review-rating-label"] button[role="radio"]:not(:disabled)');
    if (!panel || !firstStar) return;
    firstStar.focus({ preventScroll: true });
    const sticky = (selector: string) => {
        const item = panel.querySelector(selector);
        return item && getComputedStyle(item).position === 'sticky' ? selector : undefined;
    };
    revealPlanningFieldFeedback(firstStar, 'story-review-rating-selection', {
        element: panel,
        stickyStart: sticky('.ww-review-compose-heading'),
        stickyEnd: sticky('.ww-review-compose-actions'),
    });
}}>Go to star rating</button>}<div className="ww-review-compose-actions"><button type="button" disabled={pendingAction === 'save-review'} onClick={() => setIsReviewComposeOpen(false)}>{reviewHasUnsavedChanges ? 'Keep draft' : 'Cancel'}</button><button type="submit" aria-describedby={[reviewError && "story-review-save-error", pendingAction !== "save-review" && (!userRating || !submittedReviewText) && "story-review-submit-help", reviewOverLimit && "story-review-count", reviewUnchanged && !reviewNeedsCheck && "story-review-unchanged", reviewPresenceUnconfirmed && !reviewNeedsCheck && "story-review-presence"].filter(Boolean).join(" ") || undefined} onClick={event => { keyboardReviewSubmission.current = event.detail === 0; }} disabled={!reviewNeedsCheck && (reviewPresenceUnconfirmed || !userRating || !submittedReviewText || reviewOverLimit || reviewUnchanged)} aria-disabled={pendingAction === 'save-review' || undefined} aria-busy={pendingAction === 'save-review' || undefined}>{pendingAction === 'save-review' ? reviewNeedsCheck ? 'Checking…' : 'Saving…' : reviewNeedsCheck ? 'Check review' : currentUserReview ? 'Update review' : 'Post review'}</button></div></form></div></div>}

            {/* Manage Shelves Modal */}
            {isManageShelvesModalOpen && (
                <div inert={shelvesCoveredByConfirmation} className={`fixed inset-0 z-50 items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200 ${shelvesCoveredByConfirmation ? 'hidden' : 'flex'}`}>
                    <div ref={shelvesDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="manage-shelves-title" aria-describedby="manage-shelves-story" className="ww-story-shelves-panel bg-white dark:bg-dark-surface w-full max-w-md rounded-2xl shadow-2xl p-6 transform transition-all scale-100">
                        <div className="flex justify-between items-center mb-6">
                            <h3 id="manage-shelves-title" tabIndex={-1} data-dialog-focus className="rounded-sm text-xl font-bold font-sans text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Manage shelves</h3>
                            <button aria-label="Close manage shelves" disabled={isSavingShelves} onClick={() => setIsManageShelvesModalOpen(false)} className="inline-flex shrink-0 items-center justify-center rounded-lg max-[720px]:min-h-11 max-[720px]:min-w-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 text-gray-500 hover:text-gray-700 dark:text-gray-300 dark:hover:text-gray-100">
                                <XMarkIcon className="w-6 h-6" />
                            </button>
                        </div>

                        <p id="manage-shelves-story" className="ww-shelf-help [overflow-wrap:anywhere]">Organizing <bdi dir="auto" className="font-semibold">{storyDisplayTitle}</bdi></p>
                        <p className="ww-shelf-help">Private shelves are visible only to you. Public shelves appear on your public profile.</p>
                        <div className="ww-shelf-picker-tools"><label>Find a shelf<input ref={shelfSearchInput} type="text" role="searchbox" inputMode="search" dir="auto" disabled={isSavingShelves} value={shelfQueryDraft ?? shelfQuery}
                            onKeyDown={event => {
                                if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229
                                    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !composingShelfQuery.current && shelfQuery) {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    clearShelfSearch();
                                }
                            }}
                            onCompositionStart={event => { composingShelfQuery.current = true; setShelfQueryDraft(event.currentTarget.value); }}
                            onCompositionEnd={event => {
                                if (!composingShelfQuery.current) { event.currentTarget.value = shelfQuery; return; }
                                composingShelfQuery.current = false; setShelfQueryDraft(null);
                                setShelfQuery(event.currentTarget.value); setRevealedCreatedShelfId(null);
                            }}
                            onChange={event => {
                                if (composingShelfQuery.current) setShelfQueryDraft(event.currentTarget.value);
                                else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = shelfQuery;
                                else { setShelfQuery(event.currentTarget.value); setRevealedCreatedShelfId(null); }
                            }} /></label><label>Sort shelves<select disabled={isSavingShelves} value={shelfSort} onChange={event => setShelfSort(event.target.value as 'name'|'recent')}><option value="name">Name A–Z</option><option value="recent">Created order</option></select></label></div>
                        {selectedOutsideSearch > 0 && <div className="ww-shelf-help">
                            <p role="status">{selectedOutsideSearch.toLocaleString()} selected {selectedOutsideSearch === 1 ? 'shelf is' : 'shelves are'} outside this search. Your selections are kept.</p>
                            <button type="button" className="min-h-11 font-semibold underline focus-visible:outline focus-visible:outline-2"
                                aria-pressed={showSelectedShelves} disabled={isSavingShelves} onClick={() => setShowSelectedShelves(value => !value)}
                            >{showSelectedShelves ? 'Hide shelves outside search' : 'Show selected shelves'}</button>
                        </div>}
                        <div className="space-y-3 max-h-60 overflow-y-auto mb-6 pr-2">
                            {!pickerShelves.length && (shelfSearchTerm && customShelves.length > 0
                                ? <p role="status">No matching shelves.</p>
                                : <p>Create your first shelf below.</p>)}
                            {(shelfQueryDraft ?? shelfQuery) && <button type="button" disabled={isSavingShelves}
                                className="min-h-11 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                                onClick={clearShelfSearch}>Clear shelf search</button>}
                            {pickerShelves.map(shelf => (
                                <label key={shelf.id} className="flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 dark:hover:bg-dark-surface-alt cursor-pointer transition-colors border border-transparent hover:border-gray-200 dark:hover:border-dark-border">
                                    <input
                                        type="checkbox"
                                        data-inline-shelf-choice={shelf.id}
                                        disabled={isSavingShelves || !canAddStoryToShelf(shelf)}
                                        checked={selectedShelfIds.has(shelf.id)}
                                        onChange={(e) => {
                                            const newSet = new Set(selectedShelfIds);
                                            if (e.target.checked) newSet.add(shelf.id);
                                            else {
                                                newSet.delete(shelf.id);
                                                if (!isShelfInSearch(shelf) && e.currentTarget === document.activeElement && e.currentTarget.matches(':focus-visible')) {
                                                    const search = shelfSearchInput.current;
                                                    search?.focus({ preventScroll: true });
                                                    search?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
                                                }
                                            }
                                            setSelectedShelfIds(newSet);
                                        }}
                                        className="w-5 h-5 text-accent rounded border-gray-300 focus:ring-accent"
                                    />
                                    <span className="font-sans font-medium text-text-rich dark:text-dark-text-rich flex-1"><bdi dir="auto" className="[overflow-wrap:anywhere]">{shelf.name}</bdi><small className="block text-xs">{shelf.visibility === 'PUBLIC' ? (canAddStoryToShelf(shelf) ? 'Public · On your profile' : 'Public · Only published stories can be added')
                                        : shelf.visibility === 'PRIVATE' ? 'Private · Only you'
                                        : canAddStoryToShelf(shelf) ? 'Visibility unavailable' : 'Visibility unavailable · Can’t add this story'}</small>{shelf.id === revealedCreatedShelfId && <small className="block text-xs text-accent">New shelf · Shown outside your search</small>}{newlySelectedPublicShelfIds.has(shelf.id) && <small className="block text-xs font-semibold text-text-body dark:text-dark-text-body">This story will appear on your public profile after you save.</small>}</span>
                                    <span className="text-xs text-gray-400 bg-gray-100 dark:bg-dark-border px-2 py-0.5 rounded-full">{distinctShelfBookCount(shelf).toLocaleString()} {distinctShelfBookCount(shelf) === 1 ? 'book' : 'books'}</span>
                                </label>
                            ))}
                        </div>

                        <details className="ww-shelf-inline-create" onKeyDown={event => {
                            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isSavingShelves || !event.currentTarget.open) return;
                            event.preventDefault();
                            event.stopPropagation();
                            const disclosure = event.currentTarget;
                            disclosure.open = false;
                            const trigger = disclosure.querySelector<HTMLElement>('summary');
                            trigger?.focus({ preventScroll: true });
                            trigger?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
                        }}><summary>New shelf</summary><label>Shelf name<input dir="auto" aria-describedby={duplicateInlineShelfName ? "inline-shelf-name-limit inline-shelf-duplicate-name" : "inline-shelf-name-limit"} aria-invalid={shelfNameTooLong || undefined} disabled={isSavingShelves} readOnly={!!pendingInlineShelf} value={newShelfName} onChange={event => {
                            const field = event.currentTarget;
                            setNewShelfName(field.value);
                            const panel = shelvesDialogRef.current;
                            if (panel && !shelfNameTooLong && field.value.trim().length > shelfNameLimit) {
                                const header = panel.firstElementChild;
                                revealPlanningFieldFeedback(field, 'inline-shelf-name-limit', {
                                    element: panel,
                                    stickyStart: header && getComputedStyle(header).position === 'sticky' ? ':scope > div:first-child' : undefined,
                                });
                            }
                        }} placeholder="For example, Weekend reads" /></label><p id="inline-shelf-name-limit" role={shelfNameTooLong ? 'status' : undefined} className={shelfNameTooLong ? 'text-xs text-danger dark:text-red-300' : 'ww-shelf-help'}>{shelfNameLength.toLocaleString()} of {shelfNameLimit.toLocaleString()} characters{shelfNameTooLong ? ' · Shorten the name before creating this shelf.' : ''}</p>
                            {duplicateInlineShelfName && <p id="inline-shelf-duplicate-name" role="status" className="ww-shelf-help">A shelf already has this name. A different name will make it easier to find.</p>}
                            <fieldset disabled={isSavingShelves || !!pendingInlineShelf}><legend>Who can see this shelf?</legend><label><input type="radio" name="inline-shelf-visibility" checked={newShelfVisibility === 'PRIVATE'} onChange={() => setNewShelfVisibility('PRIVATE')} />Private · Only you</label><label><input type="radio" name="inline-shelf-visibility" aria-describedby={newShelfVisibility === 'PUBLIC' ? 'inline-public-shelf-visibility' : undefined} checked={newShelfVisibility === 'PUBLIC'} onChange={event => {
                                setNewShelfVisibility('PUBLIC');
                                const field = event.currentTarget;
                                const panel = shelvesDialogRef.current;
                                if (panel) {
                                    const header = panel.firstElementChild;
                                    revealPlanningFieldFeedback(field.closest('label') ?? field, 'inline-public-shelf-visibility', {
                                        element: panel,
                                        stickyStart: header && getComputedStyle(header).position === 'sticky' ? ':scope > div:first-child' : undefined,
                                    }, field);
                                }
                            }} />Public · On your profile</label></fieldset>
                            {newShelfVisibility === 'PUBLIC' && <p id="inline-public-shelf-visibility" className="ww-shelf-help">The shelf name appears on your public profile when you create it. This story stays off the shelf until you save changes.</p>}<button type="button" disabled={!pendingInlineShelf && (!shelfNameLength || shelfNameTooLong)} aria-disabled={isSavingShelves || undefined}
                            aria-busy={isSavingShelves || undefined} aria-describedby={[pendingInlineShelf && shelfError && 'story-shelf-save-error', newShelfVisibility === 'PUBLIC' && 'inline-public-shelf-visibility'].filter(Boolean).join(' ') || undefined}
                            onClick={createShelfInline}>{isSavingShelves ? pendingInlineShelf ? 'Checking shelf…' : 'Creating…' : pendingInlineShelf ? 'Check shelf' : newShelfVisibility === 'PUBLIC' ? 'Create and select public shelf' : 'Create and select shelf'}</button></details>
                        {isSavingShelves && <p role="status" className="ww-shelf-help">Wait for this change to finish before editing your shelves.</p>}
                        {shelfError && <p id="story-shelf-save-error" role="alert" className="ww-shelf-error">{shelfError}</p>}{shelfStatus && <p role="status">{shelfStatus}</p>}
                        {newlySelectedPublicShelves.length > 0 && <p id="story-shelf-public-save-notice" role="status" className="ww-shelf-help mb-3 break-words">
                            Saving will show this story on your public profile in {newlySelectedPublicShelves.map((shelf, index) => <React.Fragment key={shelf.id}>{index > 0 && ", "}<bdi dir="auto" className="[overflow-wrap:anywhere]">“{shelf.name}”</bdi></React.Fragment>)}.
                        </p>}
                        {!isSavingShelves && !shelfSelectionChanged && <p id="story-shelf-save-hint" className="ww-shelf-help">Select or unselect a shelf to make a change.</p>}
                        <div className="flex flex-col gap-3">
                            <button
                                onClick={handleSaveShelves}
                                disabled={!isSavingShelves && !shelfSelectionChanged}
                                aria-disabled={isSavingShelves || undefined}
                                aria-busy={isSavingShelves || undefined}
                                aria-describedby={[
                                    shelfError && "story-shelf-save-error",
                                    newlySelectedPublicShelves.length > 0 && "story-shelf-public-save-notice",
                                    !isSavingShelves && !shelfSelectionChanged && "story-shelf-save-hint",
                                ].filter(Boolean).join(" ") || undefined}
                                className="w-full py-3 font-bold text-white bg-accent hover:bg-primary disabled:opacity-60 aria-disabled:opacity-70 aria-disabled:cursor-wait rounded-xl transition-colors shadow-lg shadow-accent/20"
                            >
                                {isSavingShelves ? 'Saving...' : newlySelectedPublicShelves.length > 0 ? 'Save and show publicly' : 'Save Changes'}
                            </button>
                            <button
                                onClick={() => openLibraryRemoval(true)}
                                disabled={isSavingShelves || pendingAction === 'remove-library'}
                                className="w-full py-2.5 font-bold text-danger bg-danger/10 hover:bg-danger/20 rounded-xl transition-colors text-sm dark:text-red-300"
                            >
                                Remove from Library
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <ShareModal dialogId="story-share-dialog"
                isOpen={isShareModalOpen && canShareStory} 
                onClose={closeStoryShare} 
                book={book} 
            />
            <ReportModal isOpen={isReportModalOpen} onClose={() => setIsReportModalOpen(false)} targetType="BOOK" targetId={book.id} targetTitle={storyDisplayTitle} />
            <ConfirmDialog
                isOpen={confirmation !== null}
                title={confirmation === 'review' ? pendingReviewDeleteCheck ? 'Check whether your review is still online' : 'Delete your review?' : pendingLibraryRemovalCheck ? 'Check whether this story is still in your library' : 'Remove from library?'}
                message={confirmation === 'review'
                    ? pendingReviewDeleteCheck ? 'Check what’s on the story now. This check will not delete anything.' : 'Your rating and review text will be permanently removed.'
                    : pendingLibraryRemovalCheck ? 'Check your saved shelves. This check will not remove anything.' : `“${storyDisplayTitle}” will be removed from every shelf. Your reading progress will remain available if you add it again.`}
                error={(confirmation === 'review' ? deleteReviewError : libraryRemovalError) ?? undefined}
                confirmLabel={confirmation === 'review' ? pendingReviewDeleteCheck ? 'Check review' : 'Delete review' : pendingLibraryRemovalCheck ? 'Check library' : 'Remove story'}
                tone={(confirmation === 'review' ? pendingReviewDeleteCheck : pendingLibraryRemovalCheck) ? 'primary' : 'danger'}
                processingLabel={confirmation === 'review' ? pendingReviewDeleteCheck ? 'Checking…' : 'Deleting…' : pendingLibraryRemovalCheck ? 'Checking…' : 'Removing…'}
                isProcessing={pendingAction === 'delete-review' || pendingAction === 'remove-library'}
                onCancel={() => {
                    if (confirmation === 'library') removalStartedFromShelves.current = false;
                    setConfirmation(null);
                }}
                onConfirm={confirmation === 'review' ? handleDeleteReview : handleRemoveFromLibrary}
            />

            {/* R2: Post-review share nudge */}
            {!storyIsPrivateDraft && showReviewShareNudge && (
                <div {...reviewNudgeInteraction} data-blocks-feedback onKeyDown={event => {
                    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing ||
                        event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    event.stopPropagation();
                    ownReviewHeading.current?.focus({ preventScroll: true });
                    ownReviewHeading.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
                    setShowReviewShareNudge(false);
                }} className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-full max-w-sm bg-white dark:bg-dark-surface border border-gray-200 dark:border-dark-border shadow-lifted rounded-2xl px-5 py-4 flex items-start gap-4 animate-fade-in max-[900px]:bottom-[calc(96px+env(safe-area-inset-bottom,0px))] max-[900px]:max-h-[calc(100dvh-112px-env(safe-area-inset-bottom,0px))] max-[900px]:overflow-y-auto max-[480px]:w-[calc(100%_-_24px)] max-[480px]:gap-2 max-[480px]:px-3 max-[220px]:grid max-[220px]:grid-cols-1 max-[220px]:px-2">
                    <CheckCircleIcon className="w-6 h-6 text-success flex-shrink-0 mt-0.5 max-[220px]:hidden" aria-hidden="true" />
                    <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">Your review is live!</p>
                        <p className="text-xs text-text-body dark:text-dark-text-body mt-0.5 [overflow-wrap:anywhere]">Help {storyDisplayTitle} reach more readers.</p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 max-[220px]:grid max-[220px]:grid-cols-1 max-[220px]:items-stretch max-[220px]:[overflow-wrap:anywhere]">
                            <button
                                onClick={event => {
                                    reviewShareReturnTarget.current = event.detail === 0 && document.activeElement === event.currentTarget ? ownReviewHeading.current : null;
                                    setShowReviewShareNudge(false);
                                    setIsShareModalOpen(true);
                                }}
                                className="min-h-11 text-sm font-bold text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                Share this Book
                            </button>
                            <button
                                onClick={dismissReviewShareNudge}
                                className="min-h-[44px] rounded text-sm text-text-body underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 dark:text-dark-text-body"
                            >
                                Maybe Later
                            </button>
                        </div>
                    </div>
                    <button type="button" onClick={dismissReviewShareNudge} aria-label="Dismiss review sharing prompt" className="inline-flex size-[44px] shrink-0 items-center justify-center rounded-lg text-text-body hover:bg-black/5 focus-visible:outline focus-visible:outline-2 dark:text-dark-text-body dark:hover:bg-white/10">
                        <XMarkIcon className="h-5 w-5" aria-hidden="true" />
                    </button>
                </div>
            )}

            <Footer />
        </div>
    );
};
