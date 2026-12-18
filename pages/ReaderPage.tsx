import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { chapterSearchNumber } from '../utils/chapterSearchNumber';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';
import { useReleaseClock } from '../hooks/useReleaseClock';
import { storyReleasePresentation } from '../utils/storyReleasePresentation';
import { applyMetadata } from '../utils/pageMetadata';
import { metadataFor, parseRoute, chapterPath, publicChapters } from '../seo/metadata.mjs';
import React, { useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from 'react';
import { Flag, MoreHorizontal, Search } from 'lucide-react';
import type { User, Book, BookProgress, Chapter, ChapterContentResult, Comment, Character, PassageBookmark  } from '../types';
import { ChevronLeftIcon, ChevronRightIcon, Bars3Icon, BookmarkIcon, BookmarkIconSolid, XMarkIcon, PlusIcon, ArrowUturnLeftIcon, HeartIcon, HeartIconSolid, ShareIcon, EyeIcon, ChatBubbleLeftIcon } from '../components/icons/Icons';
import { useTheme } from '../contexts/ThemeContext';
import * as api from '../api/client';
import { discussLink } from '../utils/community';
import { ChapterIllustration, ResilientImage } from '../components/ResilientImage';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { useFeedback } from '../contexts/FeedbackContext';
import { CharacterPreview } from '../components/CharacterPreview';
import { SpoilerReveal, soleSpoilerInLink } from '../components/SpoilerReveal';
import { MoodAtmosphere } from '../components/MoodAtmosphere';
import { readAtmosphereIntensity, type AtmosphereIntensity } from '../utils/atmosphere';
import { ReaderDiscoveryCoach, type ReaderCoachVisit } from '../components/ReaderDiscoveryCoach';
import { readerFootnoteNumber } from '../utils/readerFootnoteNumber';
import { FootnoteTooltip } from '../components/FootnoteTooltip';
import { ShareModal } from '../components/ShareModal';
import { ChapterDisclaimerModal } from '../components/ChapterDisclaimerModal';
import { ReportModal } from '../components/ReportModal';
import parse, { attributesToProps, domToReact, htmlToDOM, type DOMNode } from 'html-react-parser';
import { consumeNavigationScroll, isCurrentHistoryTraversal, navigatePath, replaceReaderChapter, returnToStory, routePath } from '../utils/navigation';
import { readReaderPreferences } from '../utils/runtimeLifecycle';
import { revealReaderBlock } from '../utils/revealReaderBlock';
import { LAMP_FINE_POINTER_QUERY, LAMP_REDUCED_MOTION_QUERY, readLampMode, type LampReadingMode } from '../utils/lampReading';
import { ReaderLamp } from '../components/ReaderLamp';
import { ReaderStoryBibleDialog } from '../components/ReaderStoryBible';
import { manuscriptProgress } from '../utils/readerProgress';
import { isReadingFinished, mergeReadingSnapshots } from '../utils/readingJourney';
import { WordWeftLogo } from '../components/icons/WordWeftLogo';
import { ReaderSignInGate } from '../components/ReaderSignInGate';
import { consumeReaderResumeIntent, readerChapterPath, saveReaderAuthIntent, type ReaderAuthView } from '../utils/readerAuthIntent';
import { ensureCipherFontLoaded, preloadCipherFonts } from '../utils/cipherFont';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import { ReaderPlaceholder } from '../components/ContentPlaceholder';
import '../styles/reader-v2.css';
import { ReaderPassageTools } from '../components/ReaderPassageTools';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ReaderCodeBlock } from '../components/ReaderCodeBlock';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { captureReaderTextAnchor, currentReaderTextTop, readerTextOffset, readerTextRectAtOffset, readerTextTopAtOffset, type ReaderTextAnchor } from '../utils/readerTextAnchor';
import { ReaderTable, ReaderTablePassageActions } from '../components/ReaderTable';
import { authoredPassages, authoredPassageTexts, discussionComments, HIDDEN_SPOILER_MARKER, normalizePassage, readerPassageExcerpt, resolvePassageIndex, type DiscussionScope } from '../utils/readingTools';
import { readOptionalValue, writeOptionalValue, readOptionalSessionValue, writeOptionalSessionValue } from '../utils/optionalStorage';

type ContentTheme = 'light' | 'dark' | 'sepia';
type ReaderFont = 'literary' | 'modern';
type ReaderWidth = 'narrow' | 'standard' | 'wide';
const handleChapterListKeys = (event: React.KeyboardEvent<HTMLElement>) => {
            if (!['Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key) || event.altKey || event.ctrlKey || event.shiftKey
                || event.metaKey || event.nativeEvent.isComposing || event.defaultPrevented
                || !(event.target instanceof Element)) return;
            const source = event.target.closest('a[data-contents-chapter-id], [data-reader-current-row]');
            if (!source || !event.currentTarget.contains(source)) return;
            const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[data-contents-chapter-id][href]'));
            const focused = links.findIndex(link => link === source);
            const down = event.key === 'ArrowDown';
            const target = event.key === 'Home' ? links[0] : event.key === 'End' ? links[links.length - 1]
                : focused >= 0 ? links[Math.min(links.length - 1, Math.max(0, focused + (down ? 1 : -1)))]
                // Jump to current can focus an unavailable row that isn't a link.
                // Continue from its actual position, skipping unavailable rows.
                : (down ? links : [...links].reverse()).find(link => Boolean(source.compareDocumentPosition(link)
                    & (down ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING)));
            if (!target) return;
            event.preventDefault();
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'nearest' });
        };
const knownChapterTitle = (title: unknown) => typeof title === 'string' ? decodeDisplayEntities(title).trim() : '';
const contentsChapterTitle = (title: unknown, activeTitle?: unknown) => knownChapterTitle(title) || knownChapterTitle(activeTitle) || 'Untitled chapter';
const readerAccessUnconfirmed = (value: unknown) => value !== undefined && value !== 'FULL' && value !== 'PREVIEW' && value !== 'SIGN_IN';
const visibleChapterNodes = (nodes: DOMNode[]): boolean => nodes.some(node => {
    if (node.type === 'text') return Boolean(node.data.replace(/[\u200B\uFEFF]/gu, '').trim());
    if (!('name' in node) || !('children' in node) || ['script', 'style', 'template', 'noscript'].includes(node.name)) return false;
    // Scenes and illustrations are meaningful even when there are no words.
    if (['hr', 'img', 'svg', 'math', 'audio', 'video'].includes(node.name)
        || node.attribs?.['data-footnote'] || node.attribs?.['data-type'] === 'mention') return true;
    return visibleChapterNodes(node.children as DOMNode[]);
});
const knownChapterProgress = (value: unknown) => {
    const percent = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    return typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
};

const MIN_READER_TEXT_SIZE = 12;
const MAX_READER_TEXT_SIZE = 32;
const READER_WORDS_PER_MINUTE = 230;
const readerMinuteLabel = (wordCount: number) =>
    wordCount < READER_WORDS_PER_MINUTE ? `Under ${(1).toLocaleString()} min` : `${Math.ceil(wordCount / READER_WORDS_PER_MINUTE).toLocaleString()} min`;
const READER_WIDE_TEXT_DEFAULT_QUERY = '(min-width: 721px)';
const READER_WIDTH_FITS_VIEWPORT_QUERY = '(max-width: 620px)';
const MAX_READER_QUOTE_LENGTH = 280;
// The chapter-comment endpoint validates UTF-16 length for comments and replies.
const MAX_READER_COMMENT_LENGTH = 2000;
function ReaderCommentCount({ id, value }: { id: string; value: string }) {
    const excess = value.length - MAX_READER_COMMENT_LENGTH;
    return <p id={id} className="mb-2 text-xs">
        {value.length.toLocaleString()} / {MAX_READER_COMMENT_LENGTH.toLocaleString()} characters
        {value.length > 0 && !value.trim() && <span role="status" className="block font-semibold">Add some text before posting.</span>}
        {excess > 0 && <span role="status" className="block font-semibold">{excess.toLocaleString()} {excess === 1 ? 'character' : 'characters'} over the limit. Shorten your draft to post.</span>}
    </p>;
}
const EMPTY_READER_CHARACTERS: Character[] = [];
const readingDetailsTrail = (block: Element) => {
    const trail: HTMLDetailsElement[] = [];
    for (let detail = block.closest('details'); detail; detail = detail.parentElement?.closest('details') ?? null) {
        if (!detail.querySelector(':scope > summary')?.contains(block)) trail.unshift(detail);
    }
    return trail;
};
const readingDetailsFingerprint = (block: Element, trail: HTMLDetailsElement[]) => {
    // Keep chapter text out of browser history. Key the open chain to the
    // same authored heading and passage, not just a reusable paragraph ID.
    const material = JSON.stringify([
        normalizePassage(block.firstElementChild?.textContent ?? ''),
        trail.map(detail => [detail.id, normalizePassage(detail.querySelector(':scope > summary')?.textContent ?? '')]),
    ]);
    let hash = 2166136261;
    for (let index = 0; index < material.length; index += 1) hash = Math.imul(hash ^ material.charCodeAt(index), 16777619);
    return hash >>> 0;
};
const rangeIncludesHiddenSpoiler = (range: Range | undefined, manuscript: HTMLElement | null) => !!range && !range.collapsed && !!manuscript &&
    Array.from(manuscript.querySelectorAll('[data-revealed="false"].spoiler-text')).some(node => range.intersectsNode(node));
const readerQuoteRange = (selection: Selection | null, manuscript: HTMLElement | null) => {
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return undefined;
    const prose = manuscript?.querySelector('.reader-copy');
    const range = selection.getRangeAt(0);
    // Reader titles, controls, and release notices are not passages from the author.
    if (!prose?.contains(range.startContainer) || !prose.contains(range.endContainer)) return undefined;
    // Reader-generated controls and hints live inside the manuscript for
    // layout, but their wording must not become an author quote.
    return Array.from(prose.querySelectorAll('.reader-table-scroll-hint, button[aria-controls]:not(.spoiler-hide-control)'))
        .some(control => range.intersectsNode(control)) ? undefined : range;
};
const readerQuoteText = (selection: Selection | null, manuscript: HTMLElement | null, range = readerQuoteRange(selection, manuscript)) => {
    if (!range || !selection) return '';
    const displayed = selection.toString().trim();
    const opening = manuscript?.querySelector('.reader-copy > div:first-child > p:first-child, .reader-copy > p:first-child');
    if (!opening || !range.intersectsNode(opening)) return displayed;
    // Chromium may omit the space after a standalone floated drop cap.
    // Restore only that authored space; keep the rendered selection for the rest.
    const prefix = opening.textContent?.trimStart().match(/^(\p{Letter})[^\S\r\n]+([\p{Letter}\p{Number}]+)/u);
    if (!prefix || !range.toString().trimStart().startsWith(prefix[0]) || !displayed.startsWith(prefix[1] + prefix[2])) return displayed;
    return prefix[1] + ' ' + displayed.slice(prefix[1].length);
};
const lampPointerLimit = (fine: boolean, reducedMotion: boolean) => !fine ? 'mouse' : reducedMotion ? 'motion' : null;

interface ReaderPageProps {
    bookId: string;
    chapterIndex: number;
    chapterId?: string;
    currentUser: User | null;
    onUserUpdate: (user: User) => void;
    onFollowingChange: (targetId: string, following: boolean) => void;
}

const MAX_READER_THREAD_INDENT = 3;

function quoteActionPosition(selection: DOMRect, reader?: Element | null) {
    const viewportTop = window.visualViewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
    const visibleRect = (selector: string) => {
        const control = reader?.querySelector<HTMLElement>(selector);
        return control?.getClientRects().length && getComputedStyle(control).visibility === 'visible'
            ? control.getBoundingClientRect() : null;
    };
    const header = visibleRect('.reader-header-visible');
    const dock = visibleRect('.reader-dock-visible');
    const safeTop = Math.max(viewportTop, header?.bottom ?? viewportTop) + 6;
    const safeBottom = Math.min(viewportBottom, dock?.top ?? viewportBottom) - 6;
    const above = selection.top - 50;
    const below = selection.bottom + 6;
    const lastTop = Math.max(safeTop, safeBottom - 44);
    const top = above >= safeTop ? Math.min(above, lastTop) : below <= lastTop ? Math.max(safeTop, below) : safeTop;
    return { x: selection.left + selection.width / 2, y: top + window.scrollY };
}


function revealFocusedReaderAction(event: React.FocusEvent<HTMLElement>) {
    const action = event.target;
    if (!(action instanceof HTMLElement) || !action.matches('button:focus-visible, a[href]:focus-visible, details > summary:first-of-type:focus-visible, #reader-saved-place-status:focus-visible')) return;
    requestAnimationFrame(() => {
        if (document.activeElement !== action) return;
        const reader = action.closest('.reader-experience');
        if (!reader) return;
        const visibleBounds = (selector: string) => {
            const control = reader.querySelector<HTMLElement>(selector);
            return control?.getClientRects().length && getComputedStyle(control).visibility === 'visible'
                ? control.getBoundingClientRect() : null;
        };
        const header = visibleBounds('.reader-header-visible');
        const dock = visibleBounds('.reader-dock-visible');
        const viewportTop = window.visualViewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
        const box = action.getBoundingClientRect();
        const besideDock = dock && (box.right <= dock.left || box.left >= dock.right);
        const usableTop = Math.max(viewportTop, header?.bottom ?? viewportTop);
        const usableBottom = dock?.height && !besideDock ? Math.min(viewportBottom, dock.top) : viewportBottom;
        const inset = Math.max(0, Math.min(8, (usableBottom - usableTop - box.height) / 2));
        const safeTop = usableTop + inset;
        const safeBottom = usableBottom - inset;
        if (box.top >= safeTop && box.bottom <= safeBottom) return;
        const delta = box.top < safeTop || box.height > safeBottom - safeTop ? box.top - safeTop : box.bottom - safeBottom;
        if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
    });
}

const readerCommentTimestamp = (value: unknown) => {
    const source = typeof value === 'string' ? value.trim() : '';
    if (!source || /^\d+$/u.test(source)) return NaN;
    const day = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/u.exec(source)?.[0];
    if (day) {
        const calendar = new Date(`${day}T00:00:00Z`);
        if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return NaN;
    }
    return Date.parse(source);
};

function ReaderCommentDate({ value, className }: { value: unknown; className: string }) {
    const { floatingRelease, releaseCalendarDate, releaseDayKey } = storyReleasePresentation(value);
    if (floatingRelease && releaseCalendarDate && releaseDayKey) {
        return <span className={className}><time dateTime={releaseDayKey}>{releaseCalendarDate.toLocaleDateString(undefined, {
            year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
        })}</time> · Time zone unavailable</span>;
    }
    const timestamp = readerCommentTimestamp(value);
    if (!Number.isFinite(timestamp)) return <span className={className}>Date unavailable</span>;
    const date = new Date(timestamp);
    const calendarOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value.trim());
    return <time className={className} dateTime={calendarOnly ? date.toISOString().slice(0, 10) : date.toISOString()}>
        {date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', ...(calendarOnly ? { timeZone: 'UTC' } : {}) })}
    </time>;
}


const hasReaderPassageIndex = (value: unknown): value is number =>
    typeof value === 'number' && value >= 0 && Number.isSafeInteger(value) && Number.isSafeInteger(value + 1);

// A numbered location can outlive the passage after a chapter revision.
const hasReaderPassageDestination = (index: unknown, passageCount?: number): index is number =>
    hasReaderPassageIndex(index) && (passageCount === undefined || index < passageCount);

// Older comment records may omit a chapter-level index or store a passage index as text.
const normalizeReaderComment = (comment: Comment): Comment => {
    const rawIndex: unknown = comment.paragraphIndex;
    if (rawIndex == null) return { ...comment, paragraphIndex: null };
    if (typeof rawIndex === 'string' && /^\d+$/u.test(rawIndex.trim())) {
        const index = Number(rawIndex.trim());
        if (Number.isSafeInteger(index + 1)) return { ...comment, paragraphIndex: index };
    }
    return comment;
};

// A reply can only be displayed when its chain reaches a visible root.
function structurallyVisibleReaderComments(comments: Comment[]): Comment[] {
    const children = new Map<string, Comment[]>();
    const pending: Comment[] = [];
    for (const comment of comments) {
        if (!comment.parentId) pending.push(comment);
        else {
            const siblings = children.get(comment.parentId);
            if (siblings) siblings.push(comment);
            else children.set(comment.parentId, [comment]);
        }
    }
    const visible = new Set<string>();
    while (pending.length) {
        const comment = pending.pop()!;
        if (visible.has(comment.id)) continue;
        visible.add(comment.id);
        for (const child of children.get(comment.id) ?? []) pending.push(child);
    }
    return comments.every(comment => visible.has(comment.id)) ? comments : comments.filter(comment => visible.has(comment.id));
}

type ReaderCommentCheck = { body: string; knownIds: Set<string>; completeBefore: boolean; paragraphIndex: number | null; parentId: string | null };
class ReaderCommentNotConfirmed extends Error {}
const readerCommentRefused = (error: unknown) => error instanceof api.ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
type ReaderReplyResult = 'posted' | 'absent' | 'reload';
const incompleteDiscussionCheck = 'Look for your message after the discussion reloads. We couldn’t confirm whether it posted because the earlier list wasn’t complete. Your draft is still here.';
const readableReaderComment = (comment: Comment, bookId: string, chapterId: string) =>
    !!comment && typeof comment.id === 'string' && !!comment.id.trim() && comment.bookId === bookId && comment.chapterId === chapterId && typeof comment.content === 'string';

const readerCommentIdentity = (comment: Comment) => {
    const name = typeof comment.user?.name === 'string' ? decodeDisplayEntities(comment.user.name).trim() : '';
    const id = typeof comment.user?.id === 'string' && comment.user.id.trim() ? comment.user.id : null;
    return { name: name || 'Reader unavailable', href: name && id ? `/author/${encodeURIComponent(id)}` : null };
};

const CommentItem: React.FC<{
    comment: Comment;
    allComments: Comment[];
    onReply: (parentId: string, content: string, checking?: ReaderCommentCheck) => Promise<ReaderReplyResult>;
    getReplyCheck: (parentId: string) => ReaderCommentCheck | undefined;
    isReplyBusy: (parentId: string) => boolean;
    getReplyDraft: (parentId: string) => string;
    onReplyDraftChange: (parentId: string, content: string, submittedContent?: string) => void;
    onReport: (comment: Comment) => void;
    viewerId?: string;
    onSignInToReply?: (commentId: string) => void;
    depth: number;
    parentName?: string;
}> = ({ comment, allComments, onReply, getReplyCheck, isReplyBusy, getReplyDraft, onReplyDraftChange, onReport, viewerId, onSignInToReply, depth, parentName }) => {
    const [isReplying, setIsReplying] = useState(false);
    const replyContent = getReplyDraft(comment.id);
    const currentReply = useRef({ open: isReplying, text: replyContent });
    currentReply.current = { open: isReplying, text: replyContent };
    const replyCheck = getReplyCheck(comment.id);
    const isSubmitting = isReplyBusy(comment.id);
    const [replyStatus, setReplyStatus] = useState('');
    const [replyError, setReplyError] = useState('');
    const [confirmDiscardReply, setConfirmDiscardReply] = useState(false);
    const [discardedReply, setDiscardedReply] = useState(false);
    const keepReply = useRef<HTMLButtonElement>(null);
    const discardReplyTrigger = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const keep = confirmDiscardReply ? keepReply.current : null;
        if (!keep) return;
        keep.focus({ preventScroll: true });
        const bounds = keep.getBoundingClientRect();
        if (!keep.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2))) {
            keep.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        }
    }, [confirmDiscardReply]);
    const [replyPosted, setReplyPosted] = useState(false);
    const replyTriggerRef = useRef<HTMLButtonElement>(null);
    const returnToReplyButton = useCallback(() => {
        const button = replyTriggerRef.current;
        if (!button) return;
        button.focus({ preventScroll: true });
        requestAnimationFrame(() => {
            if (document.activeElement !== button) return;
            const bounds = button.getBoundingClientRect();
            const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
            if (!button.contains(hit)) button.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        });
    }, []);
    const submitReplyRef = useRef<HTMLButtonElement>(null);
    const keyboardReplySubmit = useRef(false);
    const restoreReplyFocus = useRef(false);
    useEffect(() => {
        if (!isReplying && restoreReplyFocus.current) {
            restoreReplyFocus.current = false;
            returnToReplyButton();
        }
    }, [isReplying, returnToReplyButton]);

    const identity = readerCommentIdentity(comment);
    const replies = allComments.filter(c => c.parentId === comment.id).sort((a, b) => {
        const left = readerCommentTimestamp(a.createdAt), right = readerCommentTimestamp(b.createdAt);
        if (Number.isFinite(left) && Number.isFinite(right)) return left - right;
        if (Number.isFinite(left)) return -1;
        return Number.isFinite(right) ? 1 : 0;
    });

    const handleSubmitReply = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmitting || (!replyCheck && (!replyContent.trim() || replyContent.length > MAX_READER_COMMENT_LENGTH))) return;
        setReplyError('');
        setReplyStatus('');
        setReplyPosted(false);
        const attemptedBody = replyCheck?.body ?? replyContent;
        try {
            const result = await onReply(comment.id, replyContent, replyCheck);
            if (result === 'reload') {
                setReplyStatus(incompleteDiscussionCheck);
                return;
            }
            if (result === 'absent') {
                setReplyStatus('No matching reply was found. Your draft is still here to post.');
                return;
            }
            onReplyDraftChange(comment.id, '', attemptedBody);
            const { open, text } = currentReply.current;
            setReplyPosted(true);
            if (open && (!text || text === attemptedBody)) {
                restoreReplyFocus.current = keyboardReplySubmit.current && (document.activeElement === document.body || document.activeElement === submitReplyRef.current);
                setIsReplying(false);
            }
        } catch (error) {
            setReplyError(replyCheck ? 'WordWeft still couldn’t confirm this reply. You can check again.'
                : readerCommentRefused(error) && error instanceof Error ? error.message || 'Your reply could not be posted. Please try again.'
                  : 'WordWeft couldn’t confirm this reply. Your draft is still here. Check before posting again.');
        }
    };

    return (
        <div className={`relative ${depth === 0 ? 'mt-4' : depth <= MAX_READER_THREAD_INDENT ? '[margin-inline-start:clamp(8px,3vw,24px)] mt-3' : 'mt-3'}`}>
            {depth > 0 && depth <= MAX_READER_THREAD_INDENT && (
                <div className="absolute [inset-inline-start:calc(-1*clamp(8px,3vw,24px))] top-4 [inline-size:clamp(8px,3vw,24px)] h-px bg-gray-300 dark:bg-dark-border" aria-hidden="true"></div>
            )}

            <div data-comment-id={comment.id} className={`bg-gray-50 dark:bg-dark-surface-alt p-[clamp(10px,3.2vw,12px)] rounded-xl border border-transparent ${isReplying ? 'border-accent/50' : ''}`}>
                <div className="relative flex items-start gap-2 mb-1">
                    <div className="reader-comment-avatar flex-shrink-0 size-[24px] max-[220px]:hidden" aria-hidden="true">
                        <ResilientImage
                            src={comment.user?.avatarUrl}
                            fallbackLabel={identity.name}
                            className="size-[24px] rounded-full"
                        />
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                            {identity.href ? <a
                                className="reader-comment-profile-link min-w-0 font-sans font-bold text-xs text-text-rich dark:text-dark-text-rich hover:text-accent"
                                href={identity.href}
                            ><bdi dir="auto" className="block [overflow-wrap:anywhere]">{identity.name}</bdi></a>
                                : <span className="reader-comment-profile-link min-w-0 font-sans font-bold text-xs text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]" dir="auto">{identity.name}</span>}
                            <ReaderCommentDate className="min-w-0 max-w-full text-[10px] text-gray-400 [overflow-wrap:anywhere]" value={comment.createdAt} />
                        </div>
                        {depth > MAX_READER_THREAD_INDENT && parentName && <p className="text-xs mt-1 break-words">Reply to <bdi dir="auto">{parentName}</bdi></p>}
                        <p dir="auto" className="text-sm text-text-body dark:text-dark-text-body mt-1 break-words text-start [unicode-bidi:plaintext]">{comment.content}</p>
                    </div>
                </div>

                <div className="flex flex-wrap justify-end gap-x-3 mt-2">
                    {(!viewerId || (comment.userId !== viewerId && comment.user?.id !== viewerId)) && <button onClick={() => onReport(comment)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-xs font-semibold text-gray-400 hover:text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{onSignInToReply ? 'Sign in to report' : 'Report'}</button>}
                    <button
                        ref={replyTriggerRef}
                        aria-describedby={`reader-reply-context-${encodeURIComponent(comment.id)}`}
                        aria-expanded={onSignInToReply ? undefined : isReplying}
                        aria-controls={!onSignInToReply && isReplying ? `reader-reply-form-${encodeURIComponent(comment.id)}` : undefined}
                        aria-disabled={isSubmitting || undefined}
                        onClick={onSignInToReply ? () => onSignInToReply(comment.id) : () => {
                            if (isSubmitting) return;
                            setReplyPosted(false);
                            setConfirmDiscardReply(false); setDiscardedReply(false);
                            setIsReplying(!isReplying);
                        }}
                        className="text-xs font-semibold text-gray-500 dark:text-gray-400 hover:text-accent dark:hover:text-accent flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                        <ArrowUturnLeftIcon className="w-3 h-3" /> {onSignInToReply ? 'Sign in to reply' : 'Reply'}
                    </button>
                </div>

                <span id={`reader-reply-context-${encodeURIComponent(comment.id)}`} className="sr-only">Reply to <bdi dir="auto">{identity.name}</bdi></span>
                {!isReplying && !onSignInToReply && replyCheck && <p className="mt-2 text-xs font-semibold">Earlier reply not confirmed. Open Reply to check.</p>}
                {!isReplying && !onSignInToReply && !replyCheck && replyContent.trim() && <p className="mt-2 text-xs font-semibold text-text-body dark:text-dark-text-body">Unsent reply draft kept.</p>}
                {!isReplying && !onSignInToReply && !replyCheck && replyContent.trim() && (!confirmDiscardReply ? <button ref={discardReplyTrigger} type="button" className="min-h-11 text-xs font-semibold underline" onClick={() => setConfirmDiscardReply(true)}>Discard reply draft</button>
                    : <div className="mt-2" onKeyDown={event => {
                        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        event.stopPropagation();
                        if (event.repeat) return;
                        setConfirmDiscardReply(false);
                        requestAnimationFrame(() => {
                            const trigger = discardReplyTrigger.current;
                            if (!trigger?.isConnected) return;
                            trigger.focus({ preventScroll: true });
                            const bounds = trigger.getBoundingClientRect();
                            if (!trigger.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2))) {
                                trigger.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                            }
                        });
                    }}><p className="text-xs" role="status">Discard this unsent reply?</p><div className="flex flex-wrap gap-2">
                        <button type="button" ref={keepReply} className="min-h-11 text-xs font-semibold underline" onClick={() => { setConfirmDiscardReply(false); returnToReplyButton(); }}>Keep reply draft</button>
                        <button type="button" className="min-h-11 text-xs font-semibold underline" onClick={() => { setConfirmDiscardReply(false); setDiscardedReply(true); setReplyError(""); onReplyDraftChange(comment.id, ''); returnToReplyButton(); }}>Discard unsent reply</button>
                    </div></div>)}
                {discardedReply && <p className="mt-2 text-xs font-semibold" role="status">Reply draft discarded.</p>}
                {replyPosted && <p className="mt-2 text-xs font-semibold text-text-body dark:text-dark-text-body" role="status">{isReplying && replyContent ? 'An earlier reply was posted. Your new draft is still here.' : 'Reply posted.'}</p>}
                {isReplying && !onSignInToReply && (
                    <form id={`reader-reply-form-${encodeURIComponent(comment.id)}`} onSubmit={handleSubmitReply} onKeyDown={event => {
                        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        event.preventDefault();
                        event.stopPropagation();
                        // While waiting, leave the reply and its eventual receipt visible.
                        if (isSubmitting) return;
                        restoreReplyFocus.current = true;
                        setIsReplying(false);
                    }} className="mt-3 animate-slide-in-bottom">
                        {(replyError || replyCheck) && <p id={`reader-reply-error-${encodeURIComponent(comment.id)}`} role="alert" className="reader-thread-error [overflow-wrap:anywhere]">{replyError || 'An earlier reply wasn’t confirmed. Check before posting again.'}</p>}
                        {replyStatus && <p className="mb-2 text-xs text-text-body dark:text-dark-text-body" role="status">{replyStatus}</p>}
                        <label className="mb-1 block text-xs font-semibold [overflow-wrap:anywhere]" htmlFor={`reply-${comment.id}`}>Replying to <bdi dir="auto">{identity.name}</bdi></label>
                        <textarea
                            id={`reply-${comment.id}`}
                            dir="auto"
                            aria-describedby={`reply-length-${comment.id}`}
                            value={replyContent}
                            onChange={e => { setReplyError(""); setReplyStatus(""); onReplyDraftChange(comment.id, e.target.value); }}
                            placeholder={`Replying to ${identity.name}...`}
                            className="w-full p-2 text-xs rounded-lg border-gray-300 dark:border-dark-border dark:bg-dark-surface dark:text-dark-text-body focus:ring-accent focus:border-accent resize-none mb-2"
                            rows={2}
                            autoFocus
                        />
                        <ReaderCommentCount id={`reply-length-${comment.id}`} value={replyContent} />
                        <div className="flex flex-wrap justify-end gap-2">
                            <button type="button" disabled={isSubmitting} onClick={event => {
                                restoreReplyFocus.current = event.detail === 0;
                                setIsReplying(false);
                            }} className="text-xs px-3 py-1 text-gray-500 hover:bg-gray-200 dark:hover:bg-dark-border rounded disabled:opacity-50 disabled:cursor-not-allowed">{replyContent.trim() ? 'Hide reply (keeps draft)' : 'Cancel'}</button>
                            <button
                                type="submit"
                                ref={submitReplyRef}
                                aria-describedby={replyError || replyCheck ? `reader-reply-error-${encodeURIComponent(comment.id)}` : undefined}
                                onClick={event => { keyboardReplySubmit.current = event.detail === 0; }}
                                disabled={!isSubmitting && !replyCheck && (!replyContent.trim() || replyContent.length > MAX_READER_COMMENT_LENGTH)}
                                aria-disabled={isSubmitting || undefined}
                                aria-busy={isSubmitting || undefined}
                                className="text-xs bg-accent text-white px-3 py-1 rounded font-semibold hover:bg-primary transition-colors disabled:opacity-50 aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                {isSubmitting ? replyCheck ? 'Checking reply…' : 'Posting reply…' : replyCheck ? replyCheck.completeBefore ? 'Check reply' : 'Reload discussion to check reply' : 'Reply'}
                            </button>
                        </div>
                    </form>
                )}
            </div>

            <div className={depth < MAX_READER_THREAD_INDENT ? 'border-s-2 border-gray-100 dark:border-dark-border/50 [margin-inline-start:6px]' : ''}>
                {replies.map(reply => (
                    <CommentItem
                        key={reply.id}
                        comment={reply}
                        allComments={allComments}
                        onReply={onReply}
                        getReplyCheck={getReplyCheck}
                        isReplyBusy={isReplyBusy}
                        getReplyDraft={getReplyDraft}
                        onReplyDraftChange={onReplyDraftChange}
                        onReport={onReport}
                        viewerId={viewerId}
                        onSignInToReply={onSignInToReply}
                        depth={depth + 1}
                        parentName={identity.name}
                    />
                ))}
            </div>
        </div>
    );
};

const CommentDrawer: React.FC<{
    isOpen: boolean;
    onClose: () => void;
    comments: Comment[];
    visibleComments: Comment[];
    commentsLoading: boolean;
    commentsConfirmed: boolean;
    commentsPartial: boolean;
    commentsSettled: number;
    commentsError: string;
    onRetryComments: () => void;
    chapterKey: string;
    chapterTitle: string;
    passageCount: number;
    chapterTextUnavailable: boolean;
    paragraphIndex: number | null;
    originParagraphIndex: number | null;
    paragraphText?: string;
    onAddComment: (content: string, parentId?: string | null) => Promise<void>;
    onCheckComment: (attempt: ReaderCommentCheck) => Promise<'posted' | 'absent'>;
    onReportComment: (comment: Comment) => void;
    viewerId?: string;
    onSignInToComment?: (commentId?: string) => void;
    scope: DiscussionScope;
    initialCommentId?: string | null;
    returnedAuthorHref?: string | null;
    onLeavingForAuthor?: (commentId: string, href: string, keyboard: boolean) => void;
    onScopeChange: (scope: DiscussionScope) => void;
    onReturnToPassage: (index: number) => boolean;
}> = ({ isOpen, onClose, comments, visibleComments, commentsLoading, commentsConfirmed, commentsPartial, commentsSettled, commentsError, onRetryComments, chapterKey, chapterTitle, passageCount, chapterTextUnavailable, paragraphIndex, originParagraphIndex, paragraphText, onAddComment, onCheckComment, onReportComment, viewerId, onSignInToComment, scope, onScopeChange, onReturnToPassage, initialCommentId, returnedAuthorHref, onLeavingForAuthor }) => {
    const [missingPassageCommentId, setMissingPassageCommentId] = useState<string | null>(null);
    useEffect(() => { setMissingPassageCommentId(null); }, [isOpen, scope, chapterKey]);
    const draftKey = `${chapterKey}:${paragraphIndex === null ? 'chapter' : `passage-${paragraphIndex}`}`;
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    // Reply items are intentionally unmounted by the discussion filters.
    const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
    const replyDraftKey = (parentId: string) => JSON.stringify([chapterKey, parentId]);
    const getReplyDraft = (parentId: string) => replyDrafts[replyDraftKey(parentId)] ?? '';
    const updateReplyDraft = (parentId: string, text: string, submittedContent?: string) => {
        const key = replyDraftKey(parentId);
        setReplyDrafts(previous => {
            if (submittedContent !== undefined && previous[key] !== submittedContent) return previous;
            if (text) return { ...previous, [key]: text };
            const next = { ...previous };
            delete next[key];
            return next;
        });
    };
    const [unconfirmedReplies, setUnconfirmedReplies] = useState<Record<string, ReaderCommentCheck>>({});
    const [busyReplies, setBusyReplies] = useState<Set<string>>(() => new Set());
    const busyReplyKeys = useRef(new Set<string>());
    const sendOrCheckReply = async (parentId: string, content: string, checking?: ReaderCommentCheck): Promise<ReaderReplyResult> => {
        const key = replyDraftKey(parentId);
        if (busyReplyKeys.current.has(key)) throw new ReaderCommentNotConfirmed();
        if (checking && !checking.completeBefore) {
            if (!commentsLoading) onRetryComments();
            return 'reload';
        }
        const attempt = checking ?? { body: content, knownIds: new Set(comments.map(comment => comment.id)), completeBefore: commentsConfirmed && !commentsPartial, paragraphIndex, parentId };
        busyReplyKeys.current.add(key);
        setBusyReplies(new Set(busyReplyKeys.current));
        try {
            if (!checking) { await onAddComment(content, parentId); return 'posted'; }
            const result = await onCheckComment(attempt);
            setUnconfirmedReplies(previous => { const next = { ...previous }; delete next[key]; return next; });
            return result;
        } catch (error) {
            if (checking || !readerCommentRefused(error)) setUnconfirmedReplies(previous => ({ ...previous, [key]: attempt }));
            throw error;
        } finally {
            busyReplyKeys.current.delete(key);
            setBusyReplies(new Set(busyReplyKeys.current));
        }
    };
    const newComment = drafts[draftKey] || '';
    const setNewComment = (text: string, submittedText?: string) => {
        setDrafts(previous => {
            // A response from an older submission must not erase newer typing.
            if (submittedText !== undefined && previous[draftKey] !== submittedText) return previous;
            if (text) return { ...previous, [draftKey]: text };
            const next = { ...previous };
            delete next[draftKey];
            return next;
        });
    };
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [failedSubmit, setFailedSubmit] = useState<{ draftKey: string; message: string } | null>(null);
    const [unconfirmedComments, setUnconfirmedComments] = useState<Record<string, ReaderCommentCheck>>({});
    const commentCheck = unconfirmedComments[draftKey];
    const [commentCheckNotice, setCommentCheckNotice] = useState<{ draftKey: string; text: string } | null>(null);
    const submitError = failedSubmit?.draftKey === draftKey ? failedSubmit.message : '';
    const [postedComment, setPostedComment] = useState<{ draftKey: string } | null>(null);
    const postingNotice = postedComment?.draftKey === draftKey
        ? newComment ? 'An earlier comment was posted. Your new draft is still here.' : 'Comment posted.'
        : '';
    const dialogRef = useDialog(isOpen, onClose);
    const chapterScopeButtonRef = useRef<HTMLButtonElement>(null);
    const allScopeButtonRef = useRef<HTMLButtonElement>(null);
    const discussionResultsRef = useRef<HTMLDivElement>(null);
    const [scrollWholeDiscussion, setScrollWholeDiscussion] = useState(false);
    useLayoutEffect(() => {
        const panel = dialogRef.current;
        const results = discussionResultsRef.current;
        if (!isOpen || !panel || !results) return;
        const fixedSections = Array.from(panel.children).filter(child => child !== results);
        // The headline, filters or composer can grow after opening (for
        // example when text settings change or a post error appears).
        const fit = () => {
            const chromeHeight = fixedSections.reduce((sum, section) => sum + section.getBoundingClientRect().height, 0);
            setScrollWholeDiscussion(panel.clientHeight - chromeHeight < 112);
        };
        fit();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
        observer?.observe(panel);
        fixedSections.forEach(section => observer?.observe(section));
        const onResize = () => fit();
        window.addEventListener('resize', onResize);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', onResize);
        };
    }, [isOpen, dialogRef]);
    const keyboardDiscussionRetry = useRef<number | null>(null);
    const retryComments = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (event.detail === 0) {
            keyboardDiscussionRetry.current = commentsSettled;
            discussionResultsRef.current?.focus({ preventScroll: true });
        } else keyboardDiscussionRetry.current = null;
        onRetryComments();
    };
    useLayoutEffect(() => {
        if (!isOpen) { keyboardDiscussionRetry.current = null; return; }
        const startedBefore = keyboardDiscussionRetry.current;
        if (startedBefore === null || commentsLoading || commentsSettled <= startedBefore) return;
        keyboardDiscussionRetry.current = null;
        const results = discussionResultsRef.current;
        if (!results || document.activeElement !== results) return;
        const target = commentsError ? results.querySelector<HTMLElement>('[data-discussion-retry]')
            : initialCommentId
                ? Array.from(results.querySelectorAll<HTMLElement>('[data-comment-id]')).find(comment => comment.dataset.commentId === initialCommentId)
                  ?? results.querySelector<HTMLElement>('[data-discussion-linked-missing]')
                : results.querySelector<HTMLElement>('[data-comment-id], [data-discussion-empty]');
        if (!target) return;
        const viewport = results.getBoundingClientRect();
        const row = target.getBoundingClientRect();
        if (scrollWholeDiscussion) target.scrollIntoView({ block: 'nearest' });
        else if (row.top < viewport.top || row.bottom > viewport.bottom) results.scrollTop += row.top - viewport.top;
        target.tabIndex = target.matches('button') ? 0 : -1;
        target.focus({ preventScroll: true });
    }, [isOpen, initialCommentId, commentsLoading, commentsSettled, commentsError, scrollWholeDiscussion]);
    useLayoutEffect(() => {
        if (discussionResultsRef.current) discussionResultsRef.current.scrollTop = 0;
        if (dialogRef.current?.dataset.discussionScroll === 'whole') dialogRef.current.scrollTop = 0;
    }, [scope, dialogRef]);
    const present = usePresence(isOpen);
    const submittingRef = useRef(false);
    const openedCommentFocus = useRef<string | null>(null);
    const missingLinkedComment = !!initialCommentId && commentsConfirmed && !commentsLoading && !commentsError
        && !visibleComments.some(comment => comment.id === initialCommentId);
    const missingLinkedCommentRef = useRef<HTMLParagraphElement>(null);
    const discussionCloseButton = useRef<HTMLButtonElement>(null);
    const discussionBackdrop = useRef<HTMLDivElement>(null);
    const discussionBackdropPress = useRef(false);
    useEffect(() => {
        if (!isOpen || !initialCommentId) {
            openedCommentFocus.current = null;
            return;
        }
        const focusScope = JSON.stringify([chapterKey, initialCommentId]);
        if (openedCommentFocus.current === focusScope || commentsLoading) return;
        const target = missingLinkedComment ? missingLinkedCommentRef.current
            : Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('[data-comment-id]') ?? []).find(element => element.dataset.commentId === initialCommentId);
        if (!target) return;
        // Run after the drawer's default focus on Close.
        const frame = requestAnimationFrame(() => {
            if (!target.isConnected) return;
            openedCommentFocus.current = focusScope;
            const active = document.activeElement;
            const dialog = dialogRef.current;
            // Default Close focus means the reader is still waiting. Leave a
            // deliberately focused scope, composer, or existing thread alone.
            if (active && dialog?.contains(active) && active !== dialog && active !== discussionCloseButton.current && active !== target) return;
            const returnedLink = returnedAuthorHref
                ? Array.from(target.querySelectorAll<HTMLAnchorElement>('a.reader-comment-profile-link[href]'))
                    .find(link => link.getAttribute('href') === returnedAuthorHref) : null;
            const destination = returnedLink ?? target;
            if (!returnedLink) target.tabIndex = -1;
            destination.scrollIntoView({ block: 'center' });
            destination.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [isOpen, chapterKey, initialCommentId, returnedAuthorHref, commentsLoading, missingLinkedComment, comments]);
    if (!present) return null;

    const scopedComments = discussionComments(visibleComments, scope, paragraphIndex);
    const hasUnavailableComments = visibleComments !== comments
        && discussionComments(comments, scope, paragraphIndex).length > scopedComments.length;
    const topLevelComments = scopedComments.filter(c => !c.parentId);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submittingRef.current || (!commentCheck && (!newComment.trim() || newComment.length > MAX_READER_COMMENT_LENGTH))) return;
        const checking = commentCheck;
        if (checking && !checking.completeBefore) {
            if (commentsLoading) return;
            onRetryComments();
            setFailedSubmit(null);
            setCommentCheckNotice({ draftKey, text: incompleteDiscussionCheck });
            return;
        }
        const attempt = checking ?? { body: newComment, knownIds: new Set(comments.map(comment => comment.id)), completeBefore: commentsConfirmed && !commentsPartial, paragraphIndex, parentId: null };
        const form = e.currentTarget;
        const submit = (e.nativeEvent as SubmitEvent).submitter;
        const keyboardSubmit = submit?.matches(':focus-visible');
        submittingRef.current = true;
        setIsSubmitting(true);
        setFailedSubmit(null);
        setCommentCheckNotice(null);
        setPostedComment(previous => previous?.draftKey === draftKey ? null : previous);
        try {
            if (checking) {
                const result = await onCheckComment(checking);
                setUnconfirmedComments(previous => { const next = { ...previous }; delete next[draftKey]; return next; });
                if (result === 'absent') {
                    setCommentCheckNotice({ draftKey, text: 'No matching comment was found. Your draft is still here to post.' });
                    return;
                }
            } else await onAddComment(newComment, null);
            setNewComment('', attempt.body);
            setPostedComment({ draftKey });
            if (keyboardSubmit && submit === document.activeElement && form.isConnected) {
                form.querySelector<HTMLTextAreaElement>('textarea')?.focus({ preventScroll: true });
            }
        } catch (error) {
            const refused = !checking && readerCommentRefused(error) && error instanceof Error;
            if (!refused) setUnconfirmedComments(previous => ({ ...previous, [draftKey]: attempt }));
            setFailedSubmit({ draftKey, message: checking ? 'WordWeft still couldn’t confirm this comment. You can check again.'
                : refused ? error.message || 'Your comment could not be posted. Please try again.'
                  : 'WordWeft couldn’t confirm this comment. Your draft is still here. Check before posting again.' });
        } finally { submittingRef.current = false; setIsSubmitting(false); }
    };

    return (
        <div className="reader-thread-overlay ww-presence fixed inset-0 z-50 flex justify-end" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined}
            onPointerDown={event => { discussionBackdropPress.current = event.target === discussionBackdrop.current; }}
            onPointerCancel={() => { discussionBackdropPress.current = false; }}
            onClick={event => {
                const fromBackdrop = discussionBackdropPress.current;
                discussionBackdropPress.current = false;
                // A drag crossing the panel's edge can click the common overlay.
                if (fromBackdrop && event.target === discussionBackdrop.current) onClose();
            }}>
            <div ref={discussionBackdrop} className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
            <div
                className="reader-thread-panel relative w-full max-w-md h-full flex flex-col"
                data-discussion-scroll={scrollWholeDiscussion ? 'whole' : undefined}
                ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="reader-thread-title" aria-describedby="reader-thread-chapter"
                onClick={e => e.stopPropagation()}
                onClickCapture={event => {
                    if (!onLeavingForAuthor || event.defaultPrevented || event.button !== 0
                        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
                    const link = event.target.closest<HTMLAnchorElement>('a.reader-comment-profile-link[href]');
                    const commentId = link?.closest<HTMLElement>('[data-comment-id]')?.dataset.commentId;
                    const href = link?.getAttribute('href');
                    if (commentId && href) { event.preventDefault(); onLeavingForAuthor(commentId, href, event.detail === 0); }
                }}
            >
                <div className="p-4 border-b border-gray-200 dark:border-dark-border flex justify-between items-center gap-3 bg-gray-50 dark:bg-dark-surface-alt">
                    <div className="min-w-0">
                        <h3 id="reader-thread-title" className="font-sans font-bold text-lg text-text-rich dark:text-dark-text-rich">
                            {paragraphIndex !== null ? `Passage ${(paragraphIndex + 1).toLocaleString()}` : 'Chapter discussion'}
                        </h3>
                        <p id="reader-thread-chapter" dir="auto" className="[overflow-wrap:anywhere] text-xs">{chapterTitle}</p>
                    </div>
                    <button ref={discussionCloseButton} className="shrink-0" onClick={onClose} aria-label="Close discussion"><XMarkIcon className="w-6 h-6" /></button>
                </div>

                <nav className="reader-discussion-scopes" aria-label="Discussion scope">{(['all','chapter','passage'] as const).map(item => {
                    const paragraph = item === 'passage' ? originParagraphIndex : null;
                    const count = commentsConfirmed ? discussionComments(visibleComments, item, paragraph).length : null;
                    const isPartial = count !== null && (commentsPartial || (visibleComments !== comments && discussionComments(comments, item, paragraph).length > count));
                    const label = count === null ? '' : isPartial ? count ? `${count.toLocaleString()} shown` : 'Count unavailable' : count.toLocaleString();
                    return <button type="button" key={item} ref={item === 'chapter' ? chapterScopeButtonRef : item === 'all' ? allScopeButtonRef : undefined} aria-pressed={scope === item} onClick={() => onScopeChange(item)}>{item === 'all' ? 'All' : item === 'chapter' ? 'Chapter' : 'Passage'}{label && ` (${label})`}</button>;
                })}</nav>
                <div ref={discussionResultsRef} tabIndex={topLevelComments.length ? 0 : -1} role="region" aria-label="Discussion comments" className="flex-1 overflow-y-auto p-4 custom-scrollbar focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
                    {paragraphText && (
                        <div dir="auto" className="reader-passage-context mb-6 rounded-lg border-s-4 p-3 text-start text-sm italic [overflow-wrap:anywhere]">
                            "{readerPassageExcerpt(paragraphText, 150)}"
                        </div>
                    )}

                    {commentsError && <div role="alert" className="reader-thread-error"><span id="reader-drawer-comment-error">{commentsError}</span><button type="button" data-discussion-retry aria-describedby="reader-drawer-comment-error" onClick={retryComments}>Retry comments</button></div>}
                    {missingLinkedComment && <p ref={missingLinkedCommentRef} data-discussion-linked-missing tabIndex={-1} role="status" className="reader-thread-error">This linked comment isn’t available. You can still read the chapter discussion.</p>}
                    {commentsLoading && <p role="status">Loading comments…</p>}
                    {hasUnavailableComments && !commentsError && !commentsLoading &&
                        <p role="status" data-discussion-empty={topLevelComments.length === 0 || undefined} className="my-3 text-sm focus-visible:outline focus-visible:outline-2">Some replies can’t be shown because their earlier comments are unavailable.</p>}
                    {topLevelComments.length === 0 && !commentsError && !commentsLoading && !hasUnavailableComments ? (
                        <div data-discussion-empty className="text-center py-8 text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                            {scope === 'passage' && paragraphIndex === null ? <>
                                <p>No passage comments yet.</p>
                                {visibleComments.some(comment => !comment.parentId && comment.paragraphIndex === null) && (
                                    <button type="button" className="reader-return-passage mt-3" onClick={() => {
                                        onScopeChange('chapter');
                                        chapterScopeButtonRef.current?.focus({ preventScroll: true });
                                    }}>View chapter comments</button>
                                )}
                            </> : scope === 'passage' ? (viewerId ? 'No comments on this passage yet. Be the first!' : 'No comments on this passage yet. Sign in to start the discussion.') : scope === 'chapter' ? <>
                                <p>No comments on the whole chapter yet.</p>
                                {visibleComments.some(comment => !comment.parentId && comment.paragraphIndex !== null) && <button type="button" className="reader-return-passage mt-3" onClick={() => {
                                    onScopeChange('all');
                                    allScopeButtonRef.current?.focus({ preventScroll: true });
                                }}>See all comments, including passages</button>}
                            </> : viewerId ? 'No comments yet. Be the first!' : 'No comments yet. Sign in to start the discussion.'}
                        </div>
                    ) : (
                        topLevelComments.map(c => (
                            <div key={c.id} className="reader-thread-comment ww-arrive-quiet">
                            {hasReaderPassageDestination(c.paragraphIndex, passageCount) ? <>
                                <button type="button" className="reader-return-passage" onClick={() => {
                                    const index = c.paragraphIndex!;
                                    if (!onReturnToPassage(index)) setMissingPassageCommentId(c.id);
                                }}>Return to passage {(c.paragraphIndex + 1).toLocaleString()}</button>
                                {missingPassageCommentId === c.id && <p role="alert" className="reader-thread-error">This passage is no longer available. You can still read its discussion.</p>}
                            </> : c.paragraphIndex !== null && <p className="text-sm">{chapterTextUnavailable ? 'Passage temporarily unavailable. Retry chapter content to try again.' : 'Passage location unavailable.'}</p>}
                            <CommentItem
                                comment={c}
                                allComments={scopedComments}
                                onReply={sendOrCheckReply}
                                getReplyCheck={parentId => unconfirmedReplies[replyDraftKey(parentId)]}
                                isReplyBusy={parentId => busyReplies.has(replyDraftKey(parentId))}
                                getReplyDraft={getReplyDraft}
                                onReplyDraftChange={updateReplyDraft}
                                onReport={onReportComment}
                                viewerId={viewerId}
                                onSignInToReply={onSignInToComment}
                                depth={0}
                            /></div>
                        ))
                    )}
                </div>

                <div className="p-4 border-t border-gray-200 dark:border-dark-border bg-gray-50 dark:bg-dark-surface-alt">
                    {onSignInToComment ? <div className="reader-thread-guest-prompt"><p>Join the discussion with a free account.</p><button type="button" onClick={() => onSignInToComment()}>Sign in to comment</button></div> : scope === 'passage' && paragraphIndex === null ? <p>{topLevelComments.length > 0 ? 'Select a passage thread above to reply, or open a passage in the chapter.' : 'Open a passage in the chapter to start a discussion.'}</p> : <form onSubmit={handleSubmit}>
                        {submitError && <p id="reader-new-comment-error" role="alert" className="reader-thread-error [overflow-wrap:anywhere]">{submitError}</p>}
                        {commentCheckNotice?.draftKey === draftKey && <p id="reader-comment-check-notice" role="status" className="mb-2 text-xs text-text-body dark:text-dark-text-body">{commentCheckNotice.text}</p>}
                        {postingNotice && <p role="status" className="mb-2 text-xs font-semibold text-text-body dark:text-dark-text-body">{postingNotice}</p>}
                        <label className="reader-thread-input-label" htmlFor="reader-new-comment">Your comment</label>
                        <p id="reader-new-comment-target" className="mb-2 text-xs text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">
                            {paragraphIndex === null ? 'Posts to the whole chapter.' : `Posts to Passage ${(paragraphIndex + 1).toLocaleString()}.`}
                        </p>
                        <textarea
                            id="reader-new-comment"
                            dir="auto"
                            aria-describedby="reader-new-comment-target reader-new-comment-length"
                            value={newComment}
                            onChange={e => { setNewComment(e.target.value); setPostedComment(previous => previous?.draftKey === draftKey ? null : previous); }}
                            placeholder="Start a new discussion..."
                            className="w-full p-3 rounded-lg border-gray-300 dark:border-dark-border dark:bg-dark-surface dark:text-dark-text-body text-sm focus:ring-accent focus:border-accent resize-none mb-2"
                            rows={3}
                        />
                        <ReaderCommentCount id="reader-new-comment-length" value={newComment} />
                        <button
                            type="submit"
                            aria-describedby={submitError ? 'reader-new-comment-error' : commentCheckNotice?.draftKey === draftKey ? 'reader-comment-check-notice' : undefined}
                            disabled={!isSubmitting && !commentCheck && (!newComment.trim() || newComment.length > MAX_READER_COMMENT_LENGTH)}
                            aria-disabled={isSubmitting || (commentCheck && !commentCheck.completeBefore && commentsLoading) || undefined}
                            aria-busy={isSubmitting || (commentCheck && !commentCheck.completeBefore && commentsLoading) || undefined}
                            className="w-full bg-accent text-white font-sans font-semibold py-2 rounded-lg hover:bg-primary transition-colors disabled:opacity-50 aria-disabled:cursor-wait aria-disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        >
                            {isSubmitting ? commentCheck ? 'Checking comment…' : 'Posting...' : commentCheck ? commentCheck.completeBefore ? 'Check comment' : commentsLoading ? 'Reloading discussion…' : 'Reload discussion to check comment' : 'Post Comment'}
                        </button>
                    </form>}
                </div>
            </div>
        </div>
    );
};

const compactPassageCommentCount = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

export const ReaderPage: React.FC<ReaderPageProps> = ({ bookId, chapterIndex, chapterId, currentUser, onUserUpdate, onFollowingChange }) => {
    const { theme: globalTheme } = useTheme();
    const [initialReaderPreferences] = useState(() => {
        try {
            const stored = localStorage.getItem('ww_reader_preferences');
            const preferences = readReaderPreferences(stored, globalTheme);
            if (!stored && window.matchMedia(READER_WIDE_TEXT_DEFAULT_QUERY).matches) preferences.fontSize = 19;
            const lampMode = readLampMode(stored ? JSON.parse(stored)?.lampMode : undefined);
            // A saved lamp setting always renders Night, even if an older preference omitted the theme.
            if (lampMode !== 'off') preferences.contentTheme = 'dark';
            return { ...preferences, lampMode };
        } catch {
            return { ...readReaderPreferences(null, globalTheme), lampMode: 'off' as const };
        }
    });
    const [book, setBook] = useState<(Book & { chapterRosterIncomplete?: boolean }) | null>(null);
    const { hasReleaseAnnouncement, floatingRelease, releaseDayKey, releaseCalendarDate, nextReleaseTime } = storyReleasePresentation(book?.nextScheduledReleaseAt);
    const releaseValue = typeof book?.nextScheduledReleaseAt === 'string' ? book.nextScheduledReleaseAt.trim() : '';
    const releaseMonth = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(releaseValue) ? releaseValue : '';
    const releaseMonthDate = releaseMonth ? new Date(`${releaseMonth}-01T00:00:00Z`) : null;
    const releaseMonthEnd = releaseMonthDate ? new Date(releaseMonthDate) : null;
    if (releaseMonthEnd) releaseMonthEnd.setUTCMonth(releaseMonthEnd.getUTCMonth() + 1);
    // Wait until the recorded month has ended even in UTC−12.
    const releaseMonthPassedAt = releaseMonthEnd ? releaseMonthEnd.getTime() + 12 * 3_600_000 : NaN;
    // Without a time zone, the whole announced day must have ended even in UTC−12.
    const partialAnnouncementCutoff = releaseCalendarDate ? releaseCalendarDate.getTime() + 36 * 3_600_000 : releaseMonthPassedAt;
    const releaseClock = useReleaseClock(Number.isFinite(nextReleaseTime) ? nextReleaseTime : partialAnnouncementCutoff);
    const [isLoading, setIsLoading] = useState(true);
    const [isChapterLoading, setIsChapterLoading] = useState(false);
    const [chapterContentAttempt, setChapterContentAttempt] = useState(0);
    const discoveryCoachVisit = useRef<ReaderCoachVisit>({ session: null, presented: new Set() });
    type PreviewAccessRequest = { bookId: string; chapterId: string; userId: string; attempt: number };
    const previewAccessRequest = useRef<PreviewAccessRequest | null>(null);
    const [previewAccessStatus, setPreviewAccessStatus] = useState<(PreviewAccessRequest & { phase: 'checking' | 'retry' }) | null>(null);
    const [bookEntryAttempt, setBookEntryAttempt] = useState(0);
    const [bookEntryFailure, setBookEntryFailure] = useState<{ bookId: string; retryable: boolean } | null>(null);
    const bookRetryFocus = useRef<string | null>(null);
    const bookRetryButton = useRef<HTMLButtonElement>(null);
    const missingChapterHeading = useRef<HTMLHeadingElement>(null);
    const [retryableChapter, setRetryableChapter] = useState<{ bookId: string; chapterId: string } | null>(null);
    const chapterRetryButton = useRef<HTMLButtonElement>(null);
    const retryBackFocus = useRef<string | null>(null);
    const readerHeaderBackLink = useRef<HTMLAnchorElement>(null);
    const chapterRetryHeading = useRef<HTMLHeadingElement>(null);
    const storyEntryErrorHeading = useRef<HTMLHeadingElement>(null);
    const [unavailableChapter, setUnavailableChapter] = useState<{ bookId: string; chapterId: string } | null>(null);
    const restrictedChapterHeading = useRef<HTMLHeadingElement>(null);
    const unavailableChapterHeading = useRef<HTMLHeadingElement>(null);
    const unclassifiedChapterHeading = useRef<HTMLHeadingElement>(null);
    const [restrictedChapterId, setRestrictedChapterId] = useState<string | null>(null);
    const savePlaceSignIn = useRef<HTMLButtonElement>(null);
    const [chapterContent, setChapterContent] = useState<ChapterContentResult | null>(null);
    const [currentChapterIndex, setCurrentChapterIndex] = useState(chapterIndex);
    const [resumedChapterId, setResumedChapterId] = useState<string | null>(null);
    type HistoryPassage = { path: string; chapterId: string; width: number; layout?: string; id: string; top: number; textOffset: number | null; textTop: number | null; nativeDetailsKey?: number; keyboardContentsReturn?: boolean };
    const keyboardContentsDeparture = useRef(false);
    const historyReadingPlace = useRef<{ x: number; y: number; path: string; handled: boolean; passage?: HistoryPassage } | null | undefined>(undefined);
    useLayoutEffect(() => {
        if (historyReadingPlace.current === undefined) {
            const position = isCurrentHistoryTraversal() ? consumeNavigationScroll() : null;
            historyReadingPlace.current = position ? { ...position, path: routePath(), handled: false, passage: readHistoryState().wordWeftReaderPassage } : null;
        }
        const preserveReaderMovement = () => {
            const place = historyReadingPlace.current;
            if (place) place.handled = true;
        };
        const interactions = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
        for (const event of interactions) window.addEventListener(event, preserveReaderMovement, { capture: true, passive: true });
        return () => {
            for (const event of interactions) window.removeEventListener(event, preserveReaderMovement, true);
        };
    }, []);
    const [resumeAnnouncement, setResumeAnnouncement] = useState('');
    const [usesWideTextDefault, setUsesWideTextDefault] = useState(
        () => typeof window !== 'undefined' && window.matchMedia(READER_WIDE_TEXT_DEFAULT_QUERY).matches,
    );
    useEffect(() => {
        const viewport = window.matchMedia(READER_WIDE_TEXT_DEFAULT_QUERY);
        const sync = () => setUsesWideTextDefault(viewport.matches);
        sync();
        viewport.addEventListener('change', sync);
        return () => viewport.removeEventListener('change', sync);
    }, []);
    const defaultReaderTextSize = usesWideTextDefault ? 19 : readReaderPreferences(null, globalTheme).fontSize;
    const [fontSize, setFontSize] = useState(initialReaderPreferences.fontSize);
    const [singleKeyShortcuts, setSingleKeyShortcuts] = useState(() => {
        try { return localStorage.getItem('ww_reader_single_key_shortcuts') !== 'off'; }
        catch { return true; }
    });
    const [canSaveSingleKeyShortcuts, setCanSaveSingleKeyShortcuts] = useState(true);
    const changeSingleKeyShortcuts = (enabled: boolean, field: HTMLInputElement) => {
        setSingleKeyShortcuts(enabled);
        try {
            localStorage.setItem('ww_reader_single_key_shortcuts', enabled ? 'on' : 'off');
            setCanSaveSingleKeyShortcuts(true);
        } catch {
            setCanSaveSingleKeyShortcuts(false);
            const panel = field.closest<HTMLElement>('.reader-settings-panel');
            if (panel) {
                const heading = panel.querySelector('.reader-settings-heading');
                revealPlanningFieldFeedback(field.closest('label') ?? field, 'reader-shortcut-save-warning', {
                    element: panel,
                    stickyStart: heading && getComputedStyle(heading).position === 'sticky' ? '.reader-settings-heading' : undefined,
                }, field);
            }
        }
    };
    const [atmosphereIntensity, setAtmosphereIntensity] = useState<AtmosphereIntensity>(() => { try { return readAtmosphereIntensity(localStorage.getItem('ww_reader_atmosphere')); } catch { return 'full'; } });
    const [canSaveAtmosphere, setCanSaveAtmosphere] = useState(true);
    useEffect(() => {
        try {
            localStorage.setItem('ww_reader_atmosphere', atmosphereIntensity);
            setCanSaveAtmosphere(true);
        } catch { setCanSaveAtmosphere(false); }
    }, [atmosphereIntensity]);
    const [contentTheme, setContentTheme] = useState<ContentTheme>(initialReaderPreferences.contentTheme);
    const [lampMode, setLampMode] = useState<LampReadingMode>(initialReaderPreferences.lampMode);
    const [pointerLimit, setPointerLimit] = useState(() => typeof window === 'undefined' ? null : lampPointerLimit(window.matchMedia(LAMP_FINE_POINTER_QUERY).matches, window.matchMedia(LAMP_REDUCED_MOTION_QUERY).matches));
    const activeLampMode = lampMode === 'pointer' && pointerLimit ? 'reading' : lampMode;
    const lampPointerButton = useRef<HTMLButtonElement>(null);
    const lampReadingPositionButton = useRef<HTMLButtonElement>(null);
    const handOffLampFocus = useRef(false);
    useLayoutEffect(() => {
        if (!pointerLimit || !handOffLampFocus.current) return;
        handOffLampFocus.current = false;
        const active = document.activeElement;
        if (active === document.body || active === lampPointerButton.current) {
            lampReadingPositionButton.current?.focus({ preventScroll: true });
        }
    }, [pointerLimit]);
    useEffect(() => {
        const fine = window.matchMedia(LAMP_FINE_POINTER_QUERY);
        const reduced = window.matchMedia(LAMP_REDUCED_MOTION_QUERY);
        const refresh = () => {
            const next = lampPointerLimit(fine.matches, reduced.matches);
            handOffLampFocus.current = Boolean(next && lampPointerButton.current === document.activeElement);
            setPointerLimit(next);
        };
        fine.addEventListener('change', refresh);
        reduced.addEventListener('change', refresh);
        refresh();
        return () => { fine.removeEventListener('change', refresh); reduced.removeEventListener('change', refresh); };
    }, []);
    const [readerFont, setReaderFont] = useState<ReaderFont>(initialReaderPreferences.readerFont);
    const [readerWidth, setReaderWidth] = useState<ReaderWidth>(initialReaderPreferences.readerWidth);
    const [readerWidthFitsViewport, setReaderWidthFitsViewport] = useState(
        () => typeof window !== 'undefined' && window.matchMedia(READER_WIDTH_FITS_VIEWPORT_QUERY).matches,
    );
    const readerWidthOptions = useRef<HTMLDivElement>(null);
    const restoreWidthFocus = useRef(false);
    useEffect(() => {
        const viewport = window.matchMedia(READER_WIDTH_FITS_VIEWPORT_QUERY);
        const update = () => {
            restoreWidthFocus.current = Boolean(readerWidthOptions.current?.contains(document.activeElement));
            setReaderWidthFitsViewport(viewport.matches);
        };
        setReaderWidthFitsViewport(viewport.matches);
        viewport.addEventListener('change', update);
        return () => viewport.removeEventListener('change', update);
    }, []);
    useLayoutEffect(() => {
        if (!restoreWidthFocus.current) return;
        restoreWidthFocus.current = false;
        const group = readerWidthOptions.current;
        const active = document.activeElement;
        if (!group || (active !== document.body && !group.contains(active))) return;
        const target = readerWidthFitsViewport ? group
            : group.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
        target?.focus();
    }, [readerWidthFitsViewport]);
    const [lineHeight, setLineHeight] = useState(initialReaderPreferences.lineHeight);
    const [scrollProgress, setScrollProgress] = useState(0);
    const displayScrollProgress = Math.min(scrollProgress < 100 ? 99 : 100, Math.round(scrollProgress));
    const scrollPercentFormat = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });
    const onePercent = scrollPercentFormat.format(.01);
    const underOnePercent = scrollProgress > 0 && scrollProgress < 1;
    const displayScrollPercent = underOnePercent ? `Less than ${onePercent}` : scrollPercentFormat.format(displayScrollProgress / 100);
    const [readingProgress, setReadingProgress] = useState<BookProgress | null>(null);
    const [isStoryBibleOpen, setIsStoryBibleOpen] = useState(false);
    const [confirmedBibleChapters, setConfirmedBibleChapters] = useState('');
    const knownBibleRevision = `${currentUser?.id || 'guest'}:${confirmedBibleChapters}`;
    useEffect(() => {
        // A local progress observation cannot unlock a server-gated reveal. Refresh
        // an open guide only after completion is confirmed, not on every scroll save.
        if (readingProgress?.pendingSync || readingProgress?.syncError) return;
        setConfirmedBibleChapters(Object.entries(readingProgress?.chapters ?? {}).filter(([, value]) => value.progress >= 90).map(([id]) => id).sort().join(','));
    }, [readingProgress]);
    const [progressSaveState, setProgressSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [progressLoadState, setProgressLoadState] = useState<'idle' | 'loading' | 'retrying' | 'error'>('idle');
    const currentProgressLoadState = useRef(progressLoadState);
    currentProgressLoadState.current = progressLoadState;
    const retryLoadProgress = useRef<((restoreScroll?: boolean) => Promise<void>) | null>(null);
    const contentsProgressLabel = useRef<HTMLSpanElement>(null);
    const keyboardProgressRetry = useRef<HTMLButtonElement | null>(null);
    const focusRecoveredProgress = useRef(false);
    const progressStatusLabel = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
        if (progressLoadState !== 'idle' || !focusRecoveredProgress.current) return;
        focusRecoveredProgress.current = false;
        if (document.activeElement === document.body) progressStatusLabel.current?.focus({ preventScroll: true });
    }, [progressLoadState]);
    const pauseProgressWrites = useRef(new Set<string>());
    const [isFocusMode, setIsFocusMode] = useState(() => {
        if (typeof window === 'undefined' || !isCurrentHistoryTraversal()) return false;
        const entry = readHistoryState();
        const saved = entry.wordWeftReaderFocus;
        return !!entry.wordWeftEntryId && saved?.entry === entry.wordWeftEntryId
            && saved.path === routePath() && saved.active === true;
    });
    const focusModeReturnRef = useRef<HTMLElement | null>(null);
    const exitFocusModeRef = useRef<HTMLButtonElement>(null);
    const moreActionsTriggerRef = useRef<HTMLButtonElement>(null);
    const appearanceTriggerRef = useRef<HTMLButtonElement>(null);
    const enterFocusMode = (event: React.MouseEvent<HTMLButtonElement>, returnTarget = event.currentTarget) => {
        if (event.detail === 0) focusModeReturnRef.current = returnTarget;
        changeFocusMode(true);
    };
    useLayoutEffect(() => {
        const returnTarget = focusModeReturnRef.current;
        if (!returnTarget) return;
        if (isFocusMode) {
            exitFocusModeRef.current?.focus({ preventScroll: true });
        } else {
            focusModeReturnRef.current = null;
            const visible = (element: HTMLElement | null) => !!element?.isConnected
                && !!element.getClientRects().length && getComputedStyle(element).visibility === 'visible';
            if (visible(returnTarget)) returnTarget.focus({ preventScroll: true });
            else if (document.activeElement === document.body && visible(appearanceTriggerRef.current)) {
                appearanceTriggerRef.current?.focus({ preventScroll: true });
            }
        }
    }, [isFocusMode]);
    const [isToolbarVisible, setIsToolbarVisible] = useState(true);
    const dockContentsRef = useRef<HTMLButtonElement>(null);
    const keyboardRevealControls = useRef(false);
    const focusedOutlineControl = useRef<HTMLElement | null>(null);
    useEffect(() => {
        const wideOutline = window.matchMedia('(min-width: 1500px)');
        let focusFrame = 0;
        const recoverOutlineFocus = () => {
            window.cancelAnimationFrame(focusFrame);
            if (wideOutline.matches || !focusedOutlineControl.current) return;
            focusFrame = window.requestAnimationFrame(() => {
                const former = focusedOutlineControl.current;
                focusedOutlineControl.current = null;
                const dockButton = dockContentsRef.current;
                if (!former?.isConnected || former.getClientRects().length || !dockButton?.isConnected
                    || dockButton.closest('[inert]') || (document.activeElement !== document.body && document.activeElement !== former)) return;
                if (dockButton.closest('.reader-dock-visible')) dockButton.focus({ preventScroll: true });
                else {
                    keyboardRevealControls.current = true;
                    setIsToolbarVisible(true);
                }
            });
        };
        wideOutline.addEventListener('change', recoverOutlineFocus);
        return () => {
            wideOutline.removeEventListener('change', recoverOutlineFocus);
            window.cancelAnimationFrame(focusFrame);
        };
    }, []);
    useLayoutEffect(() => {
        if (!isToolbarVisible || !keyboardRevealControls.current) return;
        keyboardRevealControls.current = false;
        if (document.activeElement === document.body) dockContentsRef.current?.focus({ preventScroll: true });
    }, [isToolbarVisible]);
    const [quietControls, setQuietControls] = useState(() => readOptionalValue('ww_reader_quiet_controls') === 'true');
    const [canSaveQuietControls, setCanSaveQuietControls] = useState(true);
    const [discussionCommentId, setDiscussionCommentId] = useState<string | null>(null);
    const [discussionReturnedAuthorHref, setDiscussionReturnedAuthorHref] = useState<string | null>(null);
    const [unavailableDiscussionPassage, setUnavailableDiscussionPassage] = useState<{ bookId: string; chapterId: string; commentId: string } | null>(null);
    const [discussionScope, setDiscussionScope] = useState<DiscussionScope>('all');
    const [isPassageToolsOpen, setIsPassageToolsOpen] = useState(false);
    const [preferPassageInputFocus, setPreferPassageInputFocus] = useState(false);
    const [passageIndex, setPassageIndex] = useState<number | null>(null);
    const pendingPassageRef = useRef<{ bookmark: PassageBookmark; userId?: string } | null>(null);
    const [failedCrossChapterPassage, setFailedCrossChapterPassage] = useState<string | null>(null);
    const readerEntryQueryRef = useRef<URLSearchParams | null>(null);
    const linkedDiscussionChapter = useRef<string | null>(null);
    const dockDiscussionRef = useRef<HTMLButtonElement>(null);
    const entrySection = useRef<{ chapterId: string; hash: string; initialY: number; handled: boolean; revealed: boolean } | null>(null);
    const pendingDiscussionResume = useRef<{ chapterId: string; commentId: string } | null>(null);
    const passageTexts = useMemo(() => authoredPassageTexts(chapterContent?.content ?? ''), [chapterContent?.content]);
    const getParagraphs = useCallback(() => passageTexts, [passageTexts]);
    useEffect(() => {
        setCanSaveQuietControls(writeOptionalValue('ww_reader_quiet_controls', String(quietControls)));
        setIsToolbarVisible(true);
    }, [quietControls]);

    const [readerAccountAction, setReaderAccountAction] = useState<'bookmark' | 'follow' | null>(null);
    const readerAccountActionPending = readerAccountAction !== null;
    const [readerLibraryRemoval, setReaderLibraryRemoval] = useState<{ bookId: string; userId: string } | null>(null);
    const [readerLibraryRemovalError, setReaderLibraryRemovalError] = useState('');
    const readerLibraryRemovalTrigger = useRef<{ button: HTMLButtonElement | null; scope: string; chapterId?: string } | null>(null);
    const readerLibraryHeaderTrigger = useRef<HTMLButtonElement>(null);
    const dismissReaderLibraryRemoval = () => {
        const origin = readerLibraryRemovalTrigger.current;
        readerLibraryRemovalTrigger.current = null;
        setReaderLibraryRemoval(null);
        setReaderLibraryRemovalError('');
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const active = document.activeElement;
            if (!origin || !readerMountedRef.current || readingProfileScopeRef.current !== origin.scope ||
                activeChapterRef.current !== origin.chapterId ||
                (active !== document.body && !active?.closest('[data-state="closed"][inert]'))) return;
            const target = [origin.button, readerLibraryHeaderTrigger.current, moreActionsTriggerRef.current]
                .find(button => button?.isConnected && button.getClientRects().length && getComputedStyle(button).visibility === 'visible');
            target?.focus({ preventScroll: true });
        }));
    };
    const [chapterLikeSaving, setChapterLikeSaving] = useState(false);
    const savingChapterLike = useRef(false);
    const readerLikeViewer = useRef(currentUser?.id);
    readerLikeViewer.current = currentUser?.id;
    const [uncertainReaderLikes, setUncertainReaderLikes] = useState<Set<string>>(() => new Set());
    const [readerActionIssue, setReaderActionError] = useState<{ message: string; chapterId?: string } | null>(null);
    const readerActionError = readerActionIssue && (!readerActionIssue.chapterId || readerActionIssue.chapterId === chapterContent?.chapterId)
        ? readerActionIssue.message : '';
    const [missingManuscriptFragment, setMissingManuscriptFragment] = useState<string | null>(null);
    const missingManuscriptOrigin = useRef<HTMLAnchorElement | null>(null);
    const missingManuscriptDismiss = useRef<HTMLButtonElement>(null);
    const [endingFollowError, setEndingFollowError] = useState<{ bookId: string; chapterId: string; userId: string; unconfirmed?: boolean } | null>(null);
    const endingFollowOrigin = useRef<HTMLButtonElement | null>(null);
    const endingFollowFeedback = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const origin = endingFollowOrigin.current;
        const feedback = endingFollowFeedback.current;
        if (!origin || !endingFollowError) return;
        endingFollowOrigin.current = null;
        if (!feedback || document.activeElement !== origin) return;
        feedback.focus({ preventScroll: true });
        const box = feedback.getBoundingClientRect();
        window.scrollBy({ top: (box.top + box.bottom - window.innerHeight) / 2, behavior: 'instant' });
    }, [endingFollowError]);
    const [chapterLikeError, setChapterLikeError] = useState('');
    const failedChapterLikeButton = useRef<HTMLButtonElement | null>(null);
    const [isTocVisible, setIsTocVisible] = useState(false);
    const [isSettingsPanelVisible, setIsSettingsPanelVisible] = useState(false);
    const [isShareModalOpen, setIsShareModalOpen] = useState(false);
    const [isReaderMoreOpen, setIsReaderMoreOpen] = useState(false);
    const [isDisclaimerOpen, setIsDisclaimerOpen] = useState(false);
    const [reportTarget, setReportTarget] = useState<{ type: 'CHAPTER' | 'COMMENT'; id: string; title: string } | null>(null);

    const [comments, setComments] = useState<Comment[]>([]);
    const [confirmedCommentsScope, setConfirmedCommentsScope] = useState<string | null>(null);
    const [partialCommentsScope, setPartialCommentsScope] = useState<string | null>(null);
    const [commentsLoading, setCommentsLoading] = useState(false);
    const [commentsError, setCommentsError] = useState('');
    const [commentsRefresh, setCommentsRefresh] = useState(0);
    const inlineDiscussionHeading = useRef<HTMLHeadingElement>(null);
    const inlineDiscussionResults = useRef<HTMLDivElement>(null);
    const inlineDiscussionRetry = useRef<HTMLButtonElement>(null);
    const pendingInlineRetry = useRef<{ scope: string; settled: number } | null>(null);
    const [commentsSettled, setCommentsSettled] = useState(0);
    const [activeParagraphIndex, setActiveParagraphIndex] = useState<number | null>(null);
    const [discussionOriginPassage, setDiscussionOriginPassage] = useState<number | null>(null);
    const [revealedCommentIndex, setRevealedCommentIndex] = useState<number | null>(null);
    const [isCommentDrawerOpen, setIsCommentDrawerOpen] = useState(false);
    const needsMaskedPassages = isPassageToolsOpen || (isCommentDrawerOpen && activeParagraphIndex !== null);
    const maskedPassages = useMemo(
        () => needsMaskedPassages ? authoredPassages(chapterContent?.content ?? '', true, isPassageToolsOpen, isPassageToolsOpen) : [],
        [chapterContent?.content, needsMaskedPassages, isPassageToolsOpen],
    );

    // Quote sharing state
    const [selectedQuote, setSelectedQuote] = useState('');
    const quoteSelectionAnchorRef = useRef<{ element: HTMLElement; range: Range } | null>(null);
    const quoteCardReturnRef = useRef<typeof quoteSelectionAnchorRef.current>(null);
    const [quoteLimitChapter, setQuoteLimitChapter] = useState<string | null>(null);
    const [quoteSpoilerChapter, setQuoteSpoilerChapter] = useState<string | null>(null);
    useEffect(() => {
        if (!quoteSpoilerChapter) return;
        const clearSpoilerWarning = () => {
            const selection = window.getSelection();
            const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
            if (!rangeIncludesHiddenSpoiler(range, contentRef.current)) setQuoteSpoilerChapter(null);
        };
        document.addEventListener('selectionchange', clearSpoilerWarning);
        return () => document.removeEventListener('selectionchange', clearSpoilerWarning);
    }, [quoteSpoilerChapter]);
    useEffect(() => {
        if (!quoteLimitChapter) return;
        const clearResolvedWarning = () => {
            if (readerQuoteText(window.getSelection(), contentRef.current).length <= MAX_READER_QUOTE_LENGTH) setQuoteLimitChapter(null);
        };
        document.addEventListener('selectionchange', clearResolvedWarning);
        return () => document.removeEventListener('selectionchange', clearResolvedWarning);
    }, [quoteLimitChapter]);
    const [quoteTooltipPos, setQuoteTooltipPos] = useState<{ x: number; y: number } | null>(null);
    const quoteActionOpen = quoteTooltipPos !== null;
    useEffect(() => {
        if (!quoteActionOpen) return;
        let positionFrame: number | undefined;
        const fixedQuoteAction = window.matchMedia('(max-width: 420px), (hover: none) and (pointer: coarse)');
        const dismissStaleQuote = () => {
            const selection = window.getSelection();
            if (selection && !selection.isCollapsed && readerQuoteText(selection, contentRef.current) === selectedQuote) return;
            quoteSelectionAnchorRef.current = null;
            setQuoteTooltipPos(null);
            setSelectedQuote('');
        };
        const repositionQuoteAction = (event: Event) => {
            const scrolling = event.type === 'scroll';
            if ((scrolling && fixedQuoteAction.matches) || positionFrame !== undefined) return;
            positionFrame = window.requestAnimationFrame(() => {
                positionFrame = undefined;
                const selection = window.getSelection();
                if (!selection?.rangeCount || selection.isCollapsed || readerQuoteText(selection, contentRef.current) !== selectedQuote) return;
                const rect = selection.getRangeAt(0).getBoundingClientRect();
                const top = window.visualViewport?.offsetTop ?? 0;
                const bottom = top + (window.visualViewport?.height ?? window.innerHeight);
                if (scrolling && (rect.bottom <= top || rect.top >= bottom)) return;
                const position = quoteActionPosition(rect, contentRef.current?.closest('.reader-experience'));
                setQuoteTooltipPos(previous => previous && (previous.x !== position.x || previous.y !== position.y) ? position : previous);
            });
        };
        document.addEventListener('selectionchange', dismissStaleQuote);
        window.addEventListener('resize', repositionQuoteAction);
        window.addEventListener('scroll', repositionQuoteAction, { passive: true });
        return () => {
            if (positionFrame !== undefined) window.cancelAnimationFrame(positionFrame);
            document.removeEventListener('selectionchange', dismissStaleQuote);
            window.removeEventListener('resize', repositionQuoteAction);
            window.removeEventListener('scroll', repositionQuoteAction);
        };
    }, [quoteActionOpen, selectedQuote]);
    const [shareInitialTab, setShareInitialTab] = useState<'quick' | 'story' | 'quote'>('quick');

    // Character Mention State
    const [characterSnapshot, setCharacterSnapshot] = useState<{ context: string; items: Character[]; incomplete?: boolean } | null>(null);
    const [characterLoadIssue, setCharacterLoadIssue] = useState<{ context: string; retrying: boolean } | null>(null);
    const [characterLoadAttempt, setCharacterLoadAttempt] = useState(0);
    const characterRetryTrigger = useRef<{ context: string; button: HTMLButtonElement } | null>(null);
    const recoveredCharacterFocus = useRef<string | null>(null);
    const [viewingCharacter, setViewingCharacter] = useState<Character | null>(null);

    const lastScrollY = useRef(0);
    const keyboardNavigationRef = useRef(false);
    const quietKeyboardReveal = useRef(false);
    const contentRef = useRef<HTMLDivElement>(null);
    const [wideWidthStillFitted, setWideWidthStillFitted] = useState(false);
    useLayoutEffect(() => {
        const page = contentRef.current;
        if (!isSettingsPanelVisible || !page || readerWidth !== 'wide' || readerWidthFitsViewport) {
            setWideWidthStillFitted(false);
            return;
        }
        // Standard is capped at 740px in reader-v2.css. When even Wide
        // renders no wider than that, the two settings cannot look different.
        const measure = () => setWideWidthStillFitted(page.getBoundingClientRect().width <= 740);
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(page);
        return () => observer.disconnect();
    }, [isSettingsPanelVisible, readerWidth, readerWidthFitsViewport, chapterContent?.chapterId, isChapterLoading]);
    const moodContentRef = useRef<HTMLDivElement>(null);
    const saveProgressTimeoutRef = useRef<number | null>(null);
    const hasRecordedView = useRef<string | null>(null);
    const observedProgressRef = useRef(new Map<string, { progress: number; scrollPosition: number; revision: number; dirty: boolean }>());
    const requestedChapterResume = useRef<{ chapterId: string; keyboard: boolean } | null>(null);
    const activeChapterRef = useRef<string | undefined>(undefined);
    const readerMountedRef = useRef(true);
    const commentsRequestRef = useRef<{ chapterId: string; additions: Comment[] } | null>(null);
    const refreshedReadingAccountRef = useRef(new Set<string>());
    const latestReaderAccountRevision = useRef(0);
    const readingProfileScope = JSON.stringify([currentUser?.id, bookId]);
    const readingProfileScopeRef = useRef(readingProfileScope);
    readingProfileScopeRef.current = readingProfileScope;
    const trackedAccessEventsRef = useRef(new Set<string>());
    type AppearanceAnchor = { element: HTMLElement; top: number; text: ReaderTextAnchor | null };
    const appearanceAnchorRef = useRef<AppearanceAnchor | null>(null);
    const readerHistoryLayout = JSON.stringify([fontSize, readerFont, readerWidth, lineHeight]);
    const captureAppearanceAnchor = useCallback((preferred?: HTMLElement): AppearanceAnchor | null => {
        const readingLine = 100;
        const bounds = preferred?.isConnected ? preferred.getBoundingClientRect() : null;
        const element = bounds && bounds.top <= readingLine && bounds.bottom > readingLine ? preferred :
            Array.from(moodContentRef.current?.querySelectorAll<HTMLElement>('.reader-comment-block') ?? [])
                .find(block => block.getBoundingClientRect().bottom > readingLine);
        if (!element) return null;
        const top = element.getBoundingClientRect().top;
        const passage = element.firstElementChild;
        const text = top < readingLine && passage instanceof HTMLElement && passage.matches('p, blockquote, ul, ol')
            ? captureReaderTextAnchor(passage, readingLine)
            : null;
        return { element, top, text };
    }, []);
    const restoreAppearanceAnchor = useCallback((anchor: AppearanceAnchor | null) => {
        if (!anchor?.element.isConnected) return;
        const currentTextTop = anchor.text ? currentReaderTextTop(anchor.text) : null;
        const offset = currentTextTop !== null && anchor.text
            ? currentTextTop - anchor.text.top
            : anchor.element.getBoundingClientRect().top - anchor.top;
        if (Math.abs(offset) > 1) window.scrollBy({ top: offset, behavior: 'instant' });
    }, []);
    useLayoutEffect(() => {
        if (!chapterContent?.chapterId || isChapterLoading) return;
        const savePassage = () => {
            const keyboardContentsReturn = keyboardContentsDeparture.current;
            keyboardContentsDeparture.current = false;
            const anchor = captureAppearanceAnchor();
            if (!anchor?.element.id || window.scrollY < 100) {
                updateHistoryState({ wordWeftReaderPassage: undefined });
                return;
            }
            const paragraph = anchor.element.firstElementChild;
            const trail = readingDetailsTrail(anchor.element);
            const nativeDetailsKey = trail.length && trail.every(detail => detail.open) ? readingDetailsFingerprint(anchor.element, trail) : undefined;
            const passage: HistoryPassage = {
                path: routePath(), chapterId: chapterContent.chapterId, width: window.innerWidth, layout: readerHistoryLayout,
                id: anchor.element.id, top: anchor.top,
                textOffset: anchor.text && paragraph instanceof HTMLParagraphElement ? readerTextOffset(paragraph, anchor.text) : null,
                textTop: anchor.text?.top ?? null, nativeDetailsKey, keyboardContentsReturn,
            };
            updateHistoryState({ wordWeftReaderPassage: passage });
        };
        window.addEventListener('wordweft:before-navigation', savePassage);
        return () => window.removeEventListener('wordweft:before-navigation', savePassage);
    }, [captureAppearanceAnchor, chapterContent?.chapterId, isChapterLoading, readerHistoryLayout]);
    const changeAppearance = useCallback((update: () => void) => {
        appearanceAnchorRef.current = captureAppearanceAnchor();
        update();
    }, [captureAppearanceAnchor]);
    const changeFocusMode = useCallback((next: boolean) => {
        if (next === isFocusMode) return;
        // Entering and leaving Focus changes the manuscript's top padding.
        // Preserve the line already on screen, but leave a fresh chapter at the top.
        appearanceAnchorRef.current = window.scrollY >= 100 ? captureAppearanceAnchor() : null;
        const entry = readHistoryState();
        if (entry.wordWeftEntryId) updateHistoryState({
            wordWeftReaderFocus: next ? { entry: entry.wordWeftEntryId, path: routePath(), active: true } : undefined,
        });
        setIsFocusMode(next);
    }, [captureAppearanceAnchor, isFocusMode]);
    useLayoutEffect(() => {
        const anchor = appearanceAnchorRef.current;
        appearanceAnchorRef.current = null;
        restoreAppearanceAnchor(anchor);
    }, [fontSize, readerFont, readerWidth, lineHeight, contentTheme, isFocusMode, restoreAppearanceAnchor]);
    useEffect(() => {
        if (isChapterLoading || !chapterContent || (chapterContent.access !== 'FULL' && chapterContent.access !== 'PREVIEW')) return;
        let width = window.innerWidth;
        let place = captureAppearanceAnchor();
        let readFrame: number | null = null;
        let resizeFrame: number | null = null;
        const onScroll = () => {
            if (window.innerWidth !== width || resizeFrame !== null || readFrame !== null) return;
            readFrame = requestAnimationFrame(() => {
                readFrame = null;
                if (window.innerWidth === width && resizeFrame === null) place = captureAppearanceAnchor(place?.element);
            });
        };
        const onResize = () => {
            if (window.innerWidth === width) return;
            width = window.innerWidth;
            if (readFrame !== null) { cancelAnimationFrame(readFrame); readFrame = null; }
            if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
            resizeFrame = requestAnimationFrame(() => {
                restoreAppearanceAnchor(place);
                place = captureAppearanceAnchor(place?.element);
                resizeFrame = null;
            });
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', onResize);
            if (readFrame !== null) cancelAnimationFrame(readFrame);
            if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
        };
    }, [bookId, chapterContent, isChapterLoading, captureAppearanceAnchor, restoreAppearanceAnchor]);
    const closeReaderActions = () => {
        setIsReaderMoreOpen(false);
        requestAnimationFrame(() => {
            // On desktop the compact trigger is still mounted, but hidden.
            // Don’t disturb a control that already received focus.
            if (moreActionsTriggerRef.current?.getClientRects().length) return;
            const active = document.activeElement;
            if (active !== document.body && !active?.closest('#reader-more-actions-dialog')) return;
            const appearance = appearanceTriggerRef.current;
            if (appearance?.getClientRects().length) appearance.focus({ preventScroll: true });
        });
    };
    const moreDialogRef = useDialog(isReaderMoreOpen, closeReaderActions);
    const shareHeaderTrigger = useRef<HTMLButtonElement>(null);
    const passagesHeaderTrigger = useRef<HTMLButtonElement>(null);
    const reportHeaderTrigger = useRef<HTMLButtonElement>(null);
    const readerHeaderChildAction = useRef<{ kind: 'share' | 'passages' | 'report'; origin: 'more' | 'header'; chapterId?: string } | null>(null);
    const restoreReaderHeaderActionFocus = (kind: 'share' | 'passages' | 'report') => {
        const origin = readerHeaderChildAction.current;
        if (origin?.kind !== kind) return;
        readerHeaderChildAction.current = null;
        requestAnimationFrame(() => {
            if (activeChapterRef.current !== origin.chapterId || document.activeElement !== document.body) return;
            const matchingTrigger = kind === 'share' ? shareHeaderTrigger.current
                : kind === 'passages' ? passagesHeaderTrigger.current : reportHeaderTrigger.current;
            // Wider and narrower layouts can hide different triggers while a
            // child panel is open. Prefer the original, then the matching one.
            const alternate = moreActionsTriggerRef.current;
            const triggers = origin.origin === 'more' ? [alternate, matchingTrigger] : [matchingTrigger, alternate];
            const target = [...triggers, appearanceTriggerRef.current]
                .find(button => button?.getClientRects().length && getComputedStyle(button).visibility === 'visible');
            target?.focus({ preventScroll: true });
        });
    };
    const contentsTriggerRef = useRef<HTMLElement | null>(null);
    const contentsBackdropPress = useRef(false);
    const contentsListPlace = useRef(0);
    const [shortContentsOverflows, setShortContentsOverflows] = useState(false);
    const unfilteredContentsPlace = useRef<{ chapterId?: string; offset: number; scrollTop: number } | null>(null);
    const restoringUnfilteredContents = useRef(false);
    const contentsSearchInput = useRef<HTMLInputElement>(null);
    const [contentsQuery, setContentsQuery] = useState('');
    const [pausedContentsQuery, setPausedContentsQuery] = useState<string | null>(null);
    const contentsQueryLimit = 200;
    const [contentsPasteTooLong, setContentsPasteTooLong] = useState(false);
    const [releasedContentsBook, setReleasedContentsBook] = useState<string | null>(null);
    const [revealedContentsChapter, setRevealedContentsChapter] = useState<{ bookId: string; chapterId: string } | null>(null);
    const composingContentsQuery = useRef(false);
    const [contentsQueryDraft, setContentsQueryDraft] = useState<string | null>(null);
    const [contentsReturnedFromBible, setContentsReturnedFromBible] = useState(false);
    const openContents = (event: React.MouseEvent<HTMLButtonElement>) => {
        contentsTriggerRef.current = event.currentTarget;
        contentsBackdropPress.current = false;
        setRevealedContentsChapter(null);
        unfilteredContentsPlace.current = null;
        restoringUnfilteredContents.current = false;
        composingContentsQuery.current = false;
        setContentsQueryDraft(null);
        setPausedContentsQuery(null);
        setContentsQuery('');
        setContentsPasteTooLong(false);
        setContentsReturnedFromBible(false);
        setIsTocVisible(true);
    };
    const closeContents = () => {
        setIsTocVisible(false);
        if (contentsReturnedFromBible) {
            setContentsReturnedFromBible(false);
            requestAnimationFrame(() => contentsTriggerRef.current?.focus({ preventScroll: true }));
        }
    };
    const contentsDialogRef = useDialog(isTocVisible, closeContents);
    const preferencesDialogRef = useDialog(isSettingsPanelVisible, () => setIsSettingsPanelVisible(false));
    useLayoutEffect(() => {
        if (!isSettingsPanelVisible || (fontSize > MIN_READER_TEXT_SIZE && fontSize < MAX_READER_TEXT_SIZE)) return;
        const dialog = preferencesDialogRef.current;
        const id = fontSize >= MAX_READER_TEXT_SIZE ? 'reader-max-text-size' : 'reader-min-text-size';
        const control = document.activeElement;
        if (!dialog || !control || !dialog.contains(control) || control.getAttribute('aria-describedby') !== id) return;
        const notice = dialog.querySelector<HTMLElement>(`#${id}`);
        if (!notice) return;
        const top = dialog.getBoundingClientRect().top + dialog.clientTop;
        const bottom = top + dialog.clientHeight;
        const noticeEnd = notice.getBoundingClientRect().bottom;
        if (noticeEnd > bottom - 4) dialog.scrollBy({ top: noticeEnd - bottom + 4, behavior: 'instant' });
    }, [fontSize, isSettingsPanelVisible, preferencesDialogRef]);
    const contentsPresent = usePresence(isTocVisible);
    const contentsChapterCount = book?.chapters.length ?? 0;
    useLayoutEffect(() => {
        const list = contentsDialogRef.current?.querySelector<HTMLElement>('.reader-toc-list');
        if (!isTocVisible || contentsChapterCount > 12 || !list) {
            setShortContentsOverflows(false);
            return;
        }
        const measure = () => setShortContentsOverflows(list.clientHeight > 0 && list.scrollHeight > list.clientHeight + 2);
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        resize?.observe(list);
        for (const row of list.children) resize?.observe(row);
        window.addEventListener('resize', measure);
        measure();
        return () => {
            resize?.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [isTocVisible, contentsChapterCount, releasedContentsBook, contentsDialogRef]);
    useLayoutEffect(() => {
        if (!isTocVisible) return;
        const list = contentsDialogRef.current?.querySelector<HTMLElement>('.reader-toc-list');
        if (!list) return;
        if (contentsReturnedFromBible) {
            list.scrollTop = contentsListPlace.current;
            return;
        }
        const current = list.querySelector<HTMLElement>('.reader-toc-item-active');
        if (!current) return;
        const listBounds = list.getBoundingClientRect();
        const currentBounds = current.getBoundingClientRect();
        list.scrollTop += currentBounds.top - listBounds.top - (list.clientHeight - currentBounds.height) / 2;
    }, [isTocVisible, currentChapterIndex, contentsDialogRef, contentsReturnedFromBible]);
    useLayoutEffect(() => {
        if (!isTocVisible || contentsQuery.trim() || !restoringUnfilteredContents.current) return;
        restoringUnfilteredContents.current = false;
        const place = unfilteredContentsPlace.current;
        unfilteredContentsPlace.current = null;
        const list = contentsDialogRef.current?.querySelector<HTMLElement>('.reader-toc-list');
        if (!list || !place) return;
        const anchor = Array.from(list.querySelectorAll<HTMLElement>('[data-contents-chapter-id]'))
            .find(row => row.dataset.contentsChapterId === place.chapterId);
        list.scrollTop = anchor
            ? list.scrollTop + anchor.getBoundingClientRect().top - list.getBoundingClientRect().top - place.offset
            : place.scrollTop;
    }, [contentsDialogRef, contentsQuery, isTocVisible]);
    const preferencesPresent = usePresence(isSettingsPanelVisible);
    const morePresent = usePresence(isReaderMoreOpen);

    const { triggerFeedback, startReadingTimer, checkReadingDuration } = useFeedback();
    const { trackEvent } = useAnalytics();

    const storyDisplayTitle = getStoryDisplayTitle(book);
    const chapter = book?.chapters[currentChapterIndex];
    const chapterProgressSyncAvailable = chapter?.status === 'published';
    const quoteChapterId = chapter?.id;
    const updateQuoteSelection = useCallback(() => {
        if (!quoteChapterId || !contentRef.current) return;
        const selection = window.getSelection();
        const range = readerQuoteRange(selection, contentRef.current);
        const text = readerQuoteText(selection, contentRef.current, range);
        const hiddenSpoiler = rangeIncludesHiddenSpoiler(range, contentRef.current);
        setQuoteSpoilerChapter(hiddenSpoiler ? quoteChapterId : null);
        setQuoteLimitChapter(!hiddenSpoiler && text.length > MAX_READER_QUOTE_LENGTH ? quoteChapterId : null);
        if (hiddenSpoiler) setSelectedQuote('');
        if (!hiddenSpoiler && range && text.length >= 10 && text.length <= MAX_READER_QUOTE_LENGTH) {
            const start = range.startContainer;
            const element = start instanceof Element ? start : start.parentElement;
            quoteSelectionAnchorRef.current = {
                element: element?.closest<HTMLElement>('.reader-comment-block') ?? contentRef.current,
                range: range.cloneRange(),
            };
            const rect = range.getBoundingClientRect();
            setSelectedQuote(text);
            setQuoteTooltipPos(quoteActionPosition(rect, contentRef.current?.closest('.reader-experience')));
        } else {
            quoteSelectionAnchorRef.current = null;
            setQuoteTooltipPos(null);
        }
    }, [quoteChapterId]);
    useEffect(() => {
        const onSelectionKeyUp = (event: KeyboardEvent) => {
            if (!event.shiftKey || event.altKey || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
                !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
            if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"],[role="alertdialog"]')) return;
            updateQuoteSelection();
        };
        document.addEventListener('keyup', onSelectionKeyUp);
        return () => document.removeEventListener('keyup', onSelectionKeyUp);
    }, [updateQuoteSelection]);
    useEffect(() => {
        const touchSelection = window.matchMedia('(pointer: coarse)');
        let settle: number | undefined;
        const onTouchSelectionChange = () => {
            window.clearTimeout(settle);
            if (!touchSelection.matches) return;
            const selection = window.getSelection();
            if (!readerQuoteRange(selection, contentRef.current)) return;
            // Native selection handles can move without a mouse or keyboard event.
            settle = window.setTimeout(() => {
                if (document.querySelector('[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]')) return;
                updateQuoteSelection();
            }, 140);
        };
        document.addEventListener('selectionchange', onTouchSelectionChange);
        return () => {
            document.removeEventListener('selectionchange', onTouchSelectionChange);
            window.clearTimeout(settle);
        };
    }, [updateQuoteSelection]);
    const readerChapterLikeKey = JSON.stringify([currentUser?.id, book?.id, chapter?.id]);
    const checkingChapterLike = uncertainReaderLikes.has(readerChapterLikeKey);
    const chapterHasVisibleContent = useMemo(() => {
        if (!chapterContent || chapterContent.access === 'AUTH_REQUIRED') return false;
        return visibleChapterNodes(htmlToDOM(chapterContent.content));
    }, [chapterContent]);
    const explicitFootnoteNumbers = useMemo(() => {
        const used = new Set<number>();
        const content = chapterContent?.content;
        if (!content || !/data-footnote/i.test(content)) return used;
        const visit = (nodes: DOMNode[]) => {
            for (const node of nodes) {
                if (!('children' in node)) continue;
                if (node.type === 'tag' && node.name === 'span' && Object.hasOwn(node.attribs, 'data-footnote')) {
                    const legacy = node.children.map(child => child.type === 'text' ? child.data : '').join('');
                    const explicit = readerFootnoteNumber(node.attribs['data-footnote-index'], legacy, 0);
                    if (explicit) used.add(explicit);
                }
                visit(node.children as DOMNode[]);
            }
        };
        visit(htmlToDOM(content));
        return used;
    }, [chapterContent?.content]);
    const isEmptyPreview = chapterContent?.access === 'PREVIEW' && !chapterHasVisibleContent;
    const [longPreviewScope, setLongPreviewScope] = useState<string | null>(null);
    const previewLayoutScope = chapterContent?.access === 'PREVIEW' && !isEmptyPreview
        ? JSON.stringify([chapterContent.bookId, chapterContent.chapterId, chapterContentAttempt]) : null;
    useLayoutEffect(() => {
        const manuscript = moodContentRef.current;
        if (!previewLayoutScope || !manuscript || longPreviewScope === previewLayoutScope) return;
        const checkHeight = () => {
            // Illustrations and other layout can take up a screen even when
            // the excerpt contains very few words. Once offered, keep this
            // shortcut for the current preview so resizing cannot steal focus.
            if (manuscript.offsetHeight > (window.visualViewport?.height ?? window.innerHeight)) {
                setLongPreviewScope(previewLayoutScope);
            }
        };
        checkHeight();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(checkHeight) : null;
        observer?.observe(manuscript);
        manuscript.addEventListener('load', checkHeight, true);
        window.addEventListener('resize', checkHeight);
        window.visualViewport?.addEventListener('resize', checkHeight);
        return () => {
            observer?.disconnect();
            manuscript.removeEventListener('load', checkHeight, true);
            window.removeEventListener('resize', checkHeight);
            window.visualViewport?.removeEventListener('resize', checkHeight);
        };
    }, [longPreviewScope, previewLayoutScope]);
    const isEmptyFullChapter = chapterContent?.access === 'FULL' && !chapterHasVisibleContent;
    const isWordCount = (value: unknown): value is number =>
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    const readWordCount = (raw: unknown): number | null => {
        const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
        return isWordCount(value) ? value : null;
    };
    const suppliedWordCount = readWordCount(chapterContent?.fullWordCount) ?? readWordCount(chapter?.wordCount);
    const suppliedPreviewWordCount = readWordCount(chapterContent?.previewWordCount);
    // Previews keep at least one word private. An explicitly empty preview
    // of a one-word chapter is intentional, not something Retry can repair.
    const previewTooShortToExcerpt = isEmptyPreview && suppliedPreviewWordCount === 0
        && readWordCount(chapterContent?.fullWordCount) === 1;
    const suppliedVisibleWordCount = chapterContent?.access === 'PREVIEW' ? suppliedPreviewWordCount : suppliedWordCount;
    // A reported zero might be a genuinely wordless chapter or an old missing count.
    const needsWordCountEstimate = (chapterContent?.access === 'PREVIEW' || chapterContent?.access === 'FULL')
        && (suppliedVisibleWordCount === null || suppliedVisibleWordCount === 0);
    const estimatedWordCount = useMemo(() => {
        if (!needsWordCountEstimate || !chapterContent || chapterContent.obfuscated || !chapterContent.content) return null;
        // Inline formatting can split a word across tags without creating
        // a word boundary in the prose the reader actually sees.
        const plainChapterText = manuscriptPlainText(chapterContent.content, false);
        if (!plainChapterText) return null;
        if (typeof Intl.Segmenter !== 'function') {
            return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(plainChapterText)
                ? null : plainChapterText.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length;
        }
        let count = 0;
        for (const segment of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(plainChapterText)) {
            if (segment.isWordLike) count++;
        }
        return count;
    }, [chapterContent, needsWordCountEstimate]);
    const fullCountEstimated = chapterContent?.access === 'FULL' && estimatedWordCount !== null &&
        (suppliedWordCount === null || (suppliedWordCount === 0 && estimatedWordCount > 0));
    const wordCount = fullCountEstimated ? estimatedWordCount : suppliedWordCount;
    const chapterDisplayTitle = knownChapterTitle(chapter?.title)
        || (chapter && chapterContent?.chapterId === chapter.id ? knownChapterTitle(chapterContent.chapterTitle) : '')
        || (chapter ? (book?.chapterRosterIncomplete ? 'Untitled chapter' : `Chapter ${(currentChapterIndex + 1).toLocaleString()}`) : '');
    const readerContentsTitle = (entry: Pick<Chapter, 'id' | 'title'>) => contentsChapterTitle(entry.title,
        chapterContent?.chapterId === entry.id ? chapterContent.chapterTitle : undefined);
    const outlineChapterList = useRef<HTMLElement>(null);
    const outlineJumpButton = useRef<HTMLButtonElement>(null);
    const [outlineOverflows, setOutlineOverflows] = useState(false);
    useLayoutEffect(() => {
        const list = outlineChapterList.current;
        if (!list || !book || book.chapters.length > 12 || isLoading || isChapterLoading) {
            setOutlineOverflows(false);
            return;
        }
        const measure = () => {
            // Don't count the space the button itself takes up as overflow.
            const extraHeight = outlineJumpButton.current?.offsetHeight ?? 0;
            setOutlineOverflows(list.clientHeight > 0 && list.scrollHeight > list.clientHeight + extraHeight + 2);
        };
        measure();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        observer?.observe(list);
        window.addEventListener('resize', measure);
        return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
    }, [book?.chapters, chapterContent?.chapterId, isFocusMode, isLoading, isChapterLoading]);
    useLayoutEffect(() => {
        const list = outlineChapterList.current;
        if (!list || !chapter || isLoading || isChapterLoading || chapterContent?.chapterId !== chapter.id) return;
        const revealCurrentChapter = () => {
            const current = list.querySelector<HTMLElement>('[aria-current="page"]');
            if (!list.clientHeight || !current) return false;
            const bounds = list.getBoundingClientRect();
            const row = current.getBoundingClientRect();
            if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
            else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
            return true;
        };
        if (revealCurrentChapter() || typeof ResizeObserver === 'undefined') return;
        // A narrow window can hide the rail while the chapter opens. Reveal it
        // once when the rail becomes visible, without overriding later scrolling.
        const observer = new ResizeObserver(() => { if (revealCurrentChapter()) observer.disconnect(); });
        observer.observe(list);
        return () => observer.disconnect();
    }, [chapter?.id, chapterContent?.chapterId, isLoading, isChapterLoading]);
    const commentsScope = JSON.stringify([bookId, chapter?.id]);
    const visibleComments = useMemo(() => structurallyVisibleReaderComments(comments), [comments]);
    const previewDiscussionRoots = useMemo(() => visibleComments.filter(comment => !comment.parentId), [visibleComments]);
    const discussionCount = visibleComments.length > 0 || confirmedCommentsScope === commentsScope ? visibleComments.length : null;
    const commentsPartial = partialCommentsScope === commentsScope;
    const discussionCountLabel = discussionCount === null ? null : commentsPartial || visibleComments !== comments
        ? discussionCount ? `${discussionCount.toLocaleString()} shown` : 'Count unavailable'
        : `${discussionCount.toLocaleString()} ${discussionCount === 1 ? 'comment' : 'comments'}`;
    const discussionHeadingCount = commentsPartial || visibleComments !== comments ? discussionCountLabel : discussionCount?.toLocaleString();
    const discussionLoading = commentsLoading || (!commentsError && confirmedCommentsScope !== commentsScope);
    const retryInlineDiscussion = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (event.detail === 0) {
            pendingInlineRetry.current = { scope: commentsScope, settled: commentsSettled };
            inlineDiscussionResults.current?.focus({ preventScroll: true });
        } else pendingInlineRetry.current = null;
        setCommentsRefresh(value => value + 1);
    };
    useLayoutEffect(() => {
        const pending = pendingInlineRetry.current;
        if (!pending) return;
        if (pending.scope !== commentsScope) { pendingInlineRetry.current = null; return; }
        if (discussionLoading || commentsSettled <= pending.settled) return;
        pendingInlineRetry.current = null;
        if (document.activeElement !== inlineDiscussionResults.current) return;
        const target = commentsError ? inlineDiscussionRetry.current : inlineDiscussionHeading.current;
        target?.focus();
    }, [commentsScope, commentsError, commentsSettled, discussionLoading]);
    activeChapterRef.current = chapter?.id;
    useEffect(() => {
        readerMountedRef.current = true;
        return () => { readerMountedRef.current = false; };
    }, []);
    useEffect(() => {
        if (book && chapter && window.location.pathname === chapterPath(book.id, chapter.id)) applyMetadata(metadataFor(parseRoute(chapterPath(book.id, chapter.id)), book));
    }, [book, chapter]);
    const [optimisticBookmarked, setOptimisticBookmarked] = useState<boolean | null>(null);
    const readerBookmarkInFlight = useRef(false);
    const bookmarkScope = JSON.stringify([currentUser?.id, bookId]);
    const activeBookmarkScope = useRef(bookmarkScope);
    activeBookmarkScope.current = bookmarkScope;
    const [bookmarkVerification, setBookmarkVerification] = useState<{ scope: string; shelfIds: Set<string>; removal?: boolean } | null>(null);
    const bookmarkNeedsCheck = bookmarkVerification?.scope === bookmarkScope;
    const [bookmarkReceipt, setBookmarkReceipt] = useState<{ scope: string; text: string; visible?: boolean } | null>(null);
    useEffect(() => {
        if (!bookmarkReceipt?.visible) return;
        const timer = window.setTimeout(() => setBookmarkReceipt(current => current === bookmarkReceipt ? null : current), 6000);
        return () => window.clearTimeout(timer);
    }, [bookmarkReceipt]);
    const isBookmarked = useMemo(
        () => (optimisticBookmarked !== null
            ? optimisticBookmarked
            : !!currentUser?.library.some(shelf => shelf.books.some(savedBook => savedBook.id === bookId))),
        [currentUser, bookId, optimisticBookmarked],
    );
    const bookmarkPendingLabel = readerAccountAction === 'bookmark'
        ? bookmarkNeedsCheck ? 'Checking library…' : isBookmarked ? 'Saving to library…' : 'Removing from library…'
        : undefined;
    const hasStoryNote = typeof book?.customDisclaimer === 'string' && book.customDisclaimer.trim();
    const hasChapterNote = typeof chapter?.disclaimerNote === 'string' && chapter.disclaimerNote.trim();
    const disclaimerRequired = !!(book && chapter && ((book.ageRating === 'MATURE_18' || book.ageRating === 'ADULT_21') || book.contentWarnings?.length || chapter.contentWarnings?.length || hasStoryNote || hasChapterNote));
    const disclaimerKey = useMemo(() => {
        if (!chapter) return '';
        const warnings = [...new Set([...(book?.contentWarnings || []), ...(chapter.contentWarnings || [])])].sort();
        const guidance = JSON.stringify([book?.ageRating ?? null, warnings, hasStoryNote || '', hasChapterNote || '']);
        // Keep only a version marker in session storage, not the author’s notes.
        let version = 2166136261;
        for (let index = 0; index < guidance.length; index++) {
            version = Math.imul(version ^ guidance.charCodeAt(index), 16777619);
        }
        return `ww_disclaimer_v2_${bookId}_${chapter.id}_${(version >>> 0).toString(36)}`;
    }, [bookId, book?.ageRating, book?.contentWarnings, chapter?.id, chapter?.contentWarnings, hasStoryNote, hasChapterNote]);

    const contentThemeClasses: Record<ContentTheme, string> = {
        light: 'reader-theme-light',
        dark: 'reader-theme-dark',
        sepia: 'reader-theme-sepia',
    };

    useEffect(() => {
        let active = true;
        setIsLoading(true);
        startReadingTimer();
        readerEntryQueryRef.current = new URLSearchParams(window.location.hash.includes('?') ? window.location.hash.split('?')[1] : window.location.search);
        if (readerEntryQueryRef.current.has('paragraph')) setResumedChapterId(chapterId ?? null);
        const hash = window.location.hash;
        const sectionHash = !!chapterId && window.location.pathname === readerChapterPath(bookId, chapterId)
            && hash.length > 1 && !hash.startsWith('#/') && hash.toLowerCase() !== '#top' && !hash.includes(':~:text=')
            && !readerEntryQueryRef.current.has('paragraph') && !readerEntryQueryRef.current.has('discussion');
        if (entrySection.current?.chapterId !== chapterId || entrySection.current?.hash !== hash) {
            entrySection.current = sectionHash && chapterId
                ? { chapterId, hash, initialY: window.scrollY, handled: false, revealed: false } : null;
        }
        const bookRequest = api.getBookById(bookId).then(fetchedBook => {
            if (!active) return;
            if (fetchedBook === null) {
                setBook(null);
                setBookEntryFailure({ bookId, retryable: false });
                bookRetryFocus.current = null;
                setIsLoading(false);
                return;
            }
            if (!fetchedBook || fetchedBook.id !== bookId) throw new Error('WordWeft could not confirm the requested story.');
            const seenChapterIds = new Set<string>();
            const chapters = fetchedBook.chapters.filter(ch => {
                if (!ch.id) return true;
                if (seenChapterIds.has(ch.id)) return false;
                seenChapterIds.add(ch.id);
                return true;
            });
            setBook({ ...fetchedBook, chapters });
            setBookEntryFailure(null);
            // Legacy numbered reader links use the released list, just like the public redirect.
            const originalChapter = chapterId ? undefined : publicChapters(fetchedBook)[chapterIndex];
            const targetId = chapterId ?? originalChapter?.id;
            const resolvedIndex = targetId ? chapters.findIndex(ch => ch.id === targetId) : chapters.indexOf(originalChapter);
            setCurrentChapterIndex(resolvedIndex);
            const selected = chapters[resolvedIndex];
            if (selected) {
                if (bookRetryFocus.current === bookId) {
                    keyboardChapterTarget.current = selected.id;
                    bookRetryFocus.current = null;
                }
                // A canonical chapter already has the correct path. Keep a
                // copied manuscript fragment until its target is rendered.
                if (!sectionHash || selected.id !== chapterId || window.location.hash !== hash
                    || window.location.pathname !== readerChapterPath(bookId, selected.id)) {
                    replaceReaderChapter(bookId, resolvedIndex, selected.id);
                }
            } else {
                bookRetryFocus.current = null;
            }
            setIsLoading(false);
        }).catch(error => {
            if (!active) return;
            setBook(null);
            const retryable = !(error instanceof api.ApiError) || error.status >= 500 || error.status === 408 || error.status === 429;
            setBookEntryFailure({ bookId, retryable });
            setIsLoading(false);
        });
        return () => { active = false; checkReadingDuration(); };
    }, [bookId, chapterId, chapterIndex, bookEntryAttempt]);

    const selectedChapterId = book?.chapters[currentChapterIndex]?.id;
    const characterContext = JSON.stringify([book?.id, selectedChapterId, currentUser?.id]);
    const characters = characterSnapshot?.context === characterContext ? characterSnapshot.items : EMPTY_READER_CHARACTERS;
    const activeViewingCharacter = characters.find(character => character.id === viewingCharacter?.id) ?? null;
    const partialCharacterGuide = characterSnapshot?.context === characterContext && characterSnapshot.incomplete;
    const currentCharacterLoadIssue = characterLoadIssue?.context === characterContext ? characterLoadIssue : null;
    useLayoutEffect(() => {
        if (recoveredCharacterFocus.current !== characterContext || characterLoadIssue) return;
        recoveredCharacterFocus.current = null;
        if (document.activeElement !== document.body) return;
        const mention = Array.from(contentRef.current?.querySelectorAll<HTMLButtonElement>('.reader-character-mention:not(:disabled)') ?? [])
            .find(button => button.getClientRects().length && !button.closest('[hidden],[inert],[aria-hidden="true"]'));
        if (mention) mention.focus();
        else focusCharacterRecoveryHeading();
    }, [characterContext, characterLoadIssue, characters]);
    function focusCharacterRecoveryHeading() {
        if (chapterHeadingRef.current?.dataset.readerSkipTarget) chapterHeadingRef.current.focus({ preventScroll: true });
    }
    useEffect(() => {
        if (!book || !selectedChapterId) return;
        let active = true;
        const emptyRetry = emptyContentRetry.current;
        if (emptyRetry && (emptyRetry.bookId !== book.id || emptyRetry.chapterId !== selectedChapterId
            || emptyRetry.attempt !== chapterContentAttempt || emptyRetry.readerId !== currentUser?.id)) {
            emptyContentRetry.current = null;
        }
        const request = previewAccessRequest.current;
        const preservingPreview = request?.bookId === book.id && request?.chapterId === selectedChapterId
            && request?.userId === currentUser?.id && request?.attempt === chapterContentAttempt ? request : null;
        if (!preservingPreview) {
            previewAccessRequest.current = null;
            setPreviewAccessStatus(null);
            setIsChapterLoading(true);
            setChapterContent(null);
        }
        setRestrictedChapterId(null);
        setRetryableChapter(issue => issue?.bookId === book.id && issue.chapterId === selectedChapterId ? issue : null);
        setUnavailableChapter(null);
        setComments([]);
        setPartialCommentsScope(null);

        api.getChapterContent(book.id, selectedChapterId)
            .then(result => {
                if (!active) return;
                if (!result || !['FULL', 'PREVIEW', 'AUTH_REQUIRED'].includes(result.access)) {
                    throw new Error('WordWeft could not confirm this chapter’s reading status.');
                }
                if ((typeof result.bookId === 'string' && result.bookId.trim() && result.bookId !== book.id)
                    || (typeof result.chapterId === 'string' && result.chapterId.trim() && result.chapterId !== selectedChapterId)) {
                    throw new Error('WordWeft could not confirm this chapter belongs to the story you opened.');
                }
                if (result.access !== 'AUTH_REQUIRED' && typeof result.content !== 'string') {
                    throw new Error('WordWeft could not read the text of this chapter.');
                }
                if (preservingPreview) {
                    previewAccessRequest.current = null;
                    setPreviewAccessStatus(null);
                }
                setRetryableChapter(null);
                setChapterContent(result);
                if (result.obfuscated && result.obfuscationSeed) {
                    preloadCipherFonts(result.obfuscationSeed);
                }
                setBook(current => current ? {
                    ...current,
                    chapters: current.chapters.map(chapterItem => chapterItem.id === selectedChapterId
                        ? { ...chapterItem, content: result.content }
                        : chapterItem),
                } : current);

                const accessEventKey = `${selectedChapterId}:${result.access}`;
                if (!trackedAccessEventsRef.current.has(accessEventKey)) {
                    const accessMetadata = {
                        bookId: book.id,
                        chapterId: selectedChapterId,
                        chapterIndex: result.chapterIndex,
                        accessState: result.access,
                    };
                    if (result.access === 'PREVIEW') {
                        trackEvent('reader_gate', 'reader_preview_started', undefined, undefined, accessMetadata);
                        trackEvent('reader_gate', 'reader_preview_gate_viewed', undefined, undefined, accessMetadata);
                    } else if (result.access === 'AUTH_REQUIRED') {
                        trackEvent('reader_gate', 'locked_chapter_viewed', undefined, undefined, accessMetadata);
                    } else if (result.chapterIndex > 0) {
                        trackEvent('reader_gate', 'reader_next_chapter_started', undefined, undefined, accessMetadata);
                    }
                    trackedAccessEventsRef.current.add(accessEventKey);
                }

                if (result.access === 'FULL') {
                    const resume = consumeReaderResumeIntent(book.id, selectedChapterId);
                    if (resume) {
                        trackEvent('reader_gate', 'reader_full_content_resumed', undefined, undefined, {
                            bookId: book.id,
                            chapterId: selectedChapterId,
                            chapterIndex: result.chapterIndex,
                            accessState: result.access,
                        });
                        setResumedChapterId(selectedChapterId);
                        if (resume.discussionCommentId) {
                            pendingDiscussionResume.current = { chapterId: selectedChapterId, commentId: resume.discussionCommentId };
                        }
                        const linkedPassage = resume.discussionCommentId ? undefined : resume.passageIndex;
                        if (linkedPassage !== undefined) {
                            const query = readerEntryQueryRef.current ?? new URLSearchParams();
                            if (!query.has('paragraph')) query.set('paragraph', String(linkedPassage));
                            readerEntryQueryRef.current = query;
                        } else {
                            window.setTimeout(() => window.scrollTo({ top: resume.scrollY, behavior: 'instant' }), 100);
                        }
                        setResumeAnnouncement("You're signed in — keep reading");
                    }
                }
            })
            .catch(error => {
                if (!active) return;
                if (preservingPreview) {
                    previewAccessRequest.current = null;
                    // Retain only the preview already on screen, and only on a temporary service failure.
                    if (error instanceof api.ApiError && [502, 503, 504].includes(error.status)) {
                        setPreviewAccessStatus({ ...preservingPreview, phase: 'retry' });
                        return;
                    }
                    setPreviewAccessStatus(null);
                }
                setChapterContent(null);
                if (error instanceof api.ApiError && error.status === 403 && error.code === 'MATURE_CONTENT_RESTRICTED') {
                    setRestrictedChapterId(selectedChapterId);
                } else if (error instanceof api.ApiError && (error.status === 404 || error.status === 410)) {
                    setUnavailableChapter({ bookId: book.id, chapterId: selectedChapterId });
                } else if (!(error instanceof api.ApiError) || error.status >= 500 || error.status === 429 || error.status === 408) {
                    setRetryableChapter({ bookId: book.id, chapterId: selectedChapterId });
                    return;
                }
                setRetryableChapter(null);
            })
            .finally(() => { if (active) setIsChapterLoading(false); });

        return () => { active = false; };
    }, [book?.id, selectedChapterId, currentUser?.id, chapterContentAttempt]);

    useEffect(() => {
        if (chapter) setIsDisclaimerOpen(disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted');
    }, [chapter?.id, disclaimerRequired, disclaimerKey]);

    useLayoutEffect(() => {
        const place = historyReadingPlace.current;
        if (!place || place.handled || place.path !== routePath() || isLoading || isChapterLoading
            || !chapterContent?.chapterId || chapterContent.access === 'AUTH_REQUIRED' || isDisclaimerOpen
            || (disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted')) return;
        const frame = requestAnimationFrame(() => {
            if (place.handled || place.path !== routePath()) return;
            place.handled = true;
            const passage = place.passage;
            const restoreKeyboardPassage = (block: HTMLElement) => {
                if (!passage?.keyboardContentsReturn || !block.firstElementChild?.matches('p')
                    || block.closest('details') || document.activeElement !== document.body) return;
                const box = block.getBoundingClientRect();
                if (box.top >= window.innerHeight || box.bottom <= 80) return;
                block.tabIndex = -1;
                block.focus({ preventScroll: true });
            };
            let keyboardPassage: HTMLElement | null = null;
            if (passage?.path === place.path && passage.chapterId === chapterContent.chapterId
                && /^paragraph-\d+$/.test(passage.id)) {
                const block = document.getElementById(passage.id);
                if (block && moodContentRef.current?.contains(block)) {
                    keyboardPassage = block;
                    const trail = readingDetailsTrail(block);
                    const closed = trail.filter(detail => !detail.open);
                    const matching = trail.length > 0 && passage.nativeDetailsKey !== undefined
                        && passage.nativeDetailsKey === readingDetailsFingerprint(block, trail);
                    const reopening = closed.length > 0 && matching;
                    if (reopening) closed.forEach(detail => { detail.open = true; });
                    const layoutChanged = passage.width !== window.innerWidth
                        || (typeof passage.layout === 'string' && passage.layout !== readerHistoryLayout);
                    if ((reopening || !closed.length) && (matching || layoutChanged)) {
                        const paragraph = block.firstElementChild;
                        const textTop = passage.textOffset !== null && paragraph instanceof HTMLParagraphElement
                            ? readerTextTopAtOffset(paragraph, passage.textOffset) : null;
                        const delta = textTop !== null && Number.isFinite(passage.textTop)
                            ? textTop - passage.textTop! : block.getBoundingClientRect().top - passage.top;
                        if (Number.isFinite(delta)) {
                            window.scrollBy({ top: delta, behavior: 'instant' });
                            restoreKeyboardPassage(block);
                            return;
                        }
                    }
                }
            }
            window.scrollTo({ left: place.x, top: place.y, behavior: 'instant' });
            if (keyboardPassage) restoreKeyboardPassage(keyboardPassage);
        });
        return () => cancelAnimationFrame(frame);
    }, [chapterContent?.chapterId, chapterContent?.access, isLoading, isChapterLoading, isDisclaimerOpen, disclaimerRequired, disclaimerKey, readerHistoryLayout]);

    useLayoutEffect(() => {
        const entry = entrySection.current;
        if (!entry || entry.handled || entry.chapterId !== chapterContent?.chapterId
            || window.location.hash !== entry.hash || window.location.pathname !== readerChapterPath(bookId, entry.chapterId)
            || historyReadingPlace.current?.path === routePath() || isLoading || isChapterLoading
            || chapterContent.access === 'AUTH_REQUIRED' || isDisclaimerOpen
            || (disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted')) return;
        if (readerEntryQueryRef.current?.has('paragraph') || pendingDiscussionResume.current?.chapterId === entry.chapterId) return;
        const stillWaiting = () => {
            const active = document.activeElement;
            return active === document.body || active === chapterHeadingRef.current || active?.id === 'main-content';
        };
        if (!stillWaiting()) { entry.handled = true; return; }
        let name: string;
        try { name = decodeURIComponent(entry.hash.slice(1)); }
        catch { name = entry.hash.slice(1); }
        const target = document.getElementById(name)
            || Array.from(document.getElementsByName(name)).find(element => element instanceof HTMLAnchorElement);
        if (!target || !moodContentRef.current?.contains(target)) {
            entry.handled = true;
            setMissingManuscriptFragment(readerChapterPath(bookId, entry.chapterId));
            return;
        }
        if (target.closest('[inert],[hidden]')) return;
        const closedTrail = readingDetailsTrail(target).filter(detail => !detail.open);
        if (!target.getClientRects().length && !closedTrail.length) return;
        const header = readerHeaderBackLink.current?.closest<HTMLElement>('.reader-header');
        const start = () => Math.max(16, (header?.getClientRects().length ? header.getBoundingClientRect().bottom : 0) + 16);
        const nearNativeTarget = () => {
            if (!target.getClientRects().length) return false;
            const y = target.getBoundingClientRect().top;
            return y >= -2 && y <= start() + 20;
        };
        const canPlace = () => Math.abs(window.scrollY - entry.initialY) < 3 || nearNativeTarget();
        if (!canPlace()) { entry.handled = true; return; }
        // The browser may perform its own delayed fragment jump as the
        // chapter hydrates. Align the result below the actual pinned header.
        entry.revealed = true;
        let interrupted = false;
        const interrupt = () => { interrupted = true; };
        const events = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
        events.forEach(event => window.addEventListener(event, interrupt, { capture: true, passive: true }));
        const timer = window.setTimeout(() => {
            entry.handled = true;
            if (interrupted || !target.isConnected || !stillWaiting() || !canPlace() || window.location.hash !== entry.hash
                || window.location.pathname !== readerChapterPath(bookId, entry.chapterId)) return;
            const opening = closedTrail.filter(detail => !detail.open);
            opening.forEach(detail => { detail.open = true; });
            if (!target.getClientRects().length || target.closest('[inert],[hidden]')) {
                opening.reverse().forEach(detail => { detail.open = false; });
                return;
            }
            window.scrollBy({ top: target.getBoundingClientRect().top - start(), behavior: 'instant' });
            if (target instanceof HTMLElement) {
                // A delayed fragment may only have scrolled, without establishing where Tab starts.
                if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1;
                target.focus({ preventScroll: true });
            }
        }, 100);
        return () => {
            window.clearTimeout(timer);
            events.forEach(event => window.removeEventListener(event, interrupt, true));
        };
    }, [bookId, chapterContent?.chapterId, chapterContent?.access, isLoading, isChapterLoading, isDisclaimerOpen, disclaimerRequired, disclaimerKey]);

    useEffect(() => {
        if (!chapter || chapterContent?.access !== 'FULL') return;
        let active = true;
        const request = { chapterId: chapter.id, additions: [] as Comment[] };
        commentsRequestRef.current = request;
        setCommentsLoading(true);
        setCommentsError('');
        api.getChapterComments(bookId, chapter.id)
            .then(result => {
                if (!active) return;
                // Keep comments posted while this older server snapshot was in flight.
                const readableRows = result.filter(item => item && typeof item.id === 'string' && !!item.id.trim()
                    && typeof item.content === 'string' && !!item.content.trim()
                    && (item.bookId == null || item.bookId === bookId)
                    && (item.chapterId == null || item.chapterId === chapter.id));
                const byId = new Map<string, Comment>();
                const ambiguous = new Set<string>();
                for (const raw of readableRows) {
                    const item = normalizeReaderComment(raw);
                    if (ambiguous.has(item.id)) continue;
                    const prior = byId.get(item.id);
                    // Repeated copies are harmless, but conflicting text or
                    // authorship for a single comment must not be guessed.
                    if (prior && (prior.content !== item.content || prior.userId !== item.userId
                        || (prior.parentId ?? null) !== (item.parentId ?? null) || prior.paragraphIndex !== item.paragraphIndex)) {
                        ambiguous.add(item.id);
                        byId.delete(item.id);
                    } else if (!prior) byId.set(item.id, item);
                }
                const partial = readableRows.length !== result.length || ambiguous.size > 0;
                setPartialCommentsScope(partial ? commentsScope : null);
                if (partial) setCommentsError('Some comments couldn’t be shown. You can retry to load the full discussion.');

                setComments([...new Map(request.additions.filter(item => !byId.has(item.id)).map(item => [item.id, item] as const)).values(), ...byId.values()]);
                setConfirmedCommentsScope(commentsScope);
                const pending = pendingDiscussionResume.current;
                if (pending?.chapterId === chapter.id) {
                    pendingDiscussionResume.current = null;
                    // The comment may have disappeared during sign-in. Open
                    // the discussion so the existing missing-link notice can explain.
                    setDiscussionScope('all');
                    setActiveParagraphIndex(null);
                    setDiscussionOriginPassage(null);
                    setDiscussionCommentId(pending.commentId);
                    setIsCommentDrawerOpen(true);
                }
            })
            .catch(error => { if (active) setCommentsError(error instanceof Error ? error.message : 'Comments could not load. Please try again.'); })
            .finally(() => {
                if (active) { setCommentsLoading(false); setCommentsSettled(value => value + 1); }
                if (commentsRequestRef.current === request) commentsRequestRef.current = null;
            });
        return () => {
            active = false;
            if (commentsRequestRef.current === request) commentsRequestRef.current = null;
        };
    }, [bookId, chapter?.id, chapterContent?.access, commentsRefresh, commentsScope]);

    useEffect(() => {
        if (book && chapter && chapterContent?.access === 'FULL') {
            if ((!disclaimerRequired || readOptionalSessionValue(disclaimerKey) === 'accepted') && hasRecordedView.current !== chapter.id) {
                api.recordChapterView(bookId, chapter.id);
                trackEvent('reading', 'chapter_read_start', chapter.title, undefined, { bookId, chapterId: chapter.id, chapterIndex: currentChapterIndex });
                hasRecordedView.current = chapter.id;
            }
        }
    }, [bookId, chapter, chapterContent?.access, isDisclaimerOpen, disclaimerRequired, disclaimerKey]);

    const [canSaveAppearance, setCanSaveAppearance] = useState(true);
    useEffect(() => {
        try {
            localStorage.setItem('ww_reader_preferences', JSON.stringify({ fontSize, contentTheme, readerFont, readerWidth, lineHeight, lampMode }));
            setCanSaveAppearance(true);
        } catch { setCanSaveAppearance(false); }
    }, [fontSize, contentTheme, readerFont, readerWidth, lineHeight, lampMode]);

    const calculateProgress = useCallback(() => {
        const manuscript = moodContentRef.current || contentRef.current;
        if (!manuscript) return 0;
        const rect = manuscript.getBoundingClientRect();
        return manuscriptProgress({
            contentTop: rect.top + window.scrollY,
            contentHeight: manuscript.offsetHeight,
            viewportHeight: window.innerHeight,
            scrollY: window.scrollY,
        });
    }, []);

    const observeProgress = useCallback(() => {
        if (!chapter || chapterContent?.access !== 'FULL' || isChapterLoading || !moodContentRef.current) return;
        const previous = observedProgressRef.current.get(chapter.id);
        const progress = Math.max(previous?.progress ?? 0, calculateProgress());
        const scrollPosition = Math.max(0, Math.round(window.scrollY));
        const changed = !previous || Math.abs(progress - previous.progress) > 0.01 || scrollPosition !== previous.scrollPosition;
        const observation = { progress, scrollPosition, revision: (previous?.revision ?? 0) + (changed ? 1 : 0), dirty: !!previous?.dirty || changed };
        observedProgressRef.current.set(chapter.id, observation);
        setScrollProgress(calculateProgress());
        return observation;
    }, [chapter?.id, chapterContent?.access, isChapterLoading, calculateProgress]);

    const saveProgress = useCallback((observe = true) => {
        if (!currentUser || !book || !chapter || chapterContent?.access !== 'FULL') return;
        if (observe && activeChapterRef.current === chapter.id) observeProgress();
        if (chapter.status !== 'published' || pauseProgressWrites.current.has(chapter.id)) return;
        const observation = observedProgressRef.current.get(chapter.id);
        if (!observation?.dirty) return;
        const { progress, scrollPosition, revision } = observation;
        observation.dirty = false;
        const snapshot = { chapterId: chapter.id, chapterIndex: currentChapterIndex, progress, scrollPosition, timestamp: Date.now() };
        const stillHere = () => readerMountedRef.current && activeChapterRef.current === chapter.id;
        if (stillHere()) {
            setProgressSaveState('saving');
            setReadingProgress(previous => mergeReadingSnapshots(previous, [snapshot], book.chapters));
        }
        // This immediately records an immutable pending snapshot before the request leaves the page.
        void api.saveReadingProgress(currentUser.id, book, currentChapterIndex, scrollPosition, progress).then(() => {
            if (stillHere()) {
                const latest = observedProgressRef.current.get(chapter.id);
                // API events reflect every chapter in the book, including older failed saves.
                // This observation must not mark the whole book saved or hide its Retry action.
                if (latest?.revision !== revision) setProgressSaveState(previous => previous === 'error' ? 'error' : 'saving');
            }
            if (!readerMountedRef.current || readingProfileScopeRef.current !== readingProfileScope) return;
            const refreshKey = progress >= 90 ? `${currentUser.id}:completed:${chapter.id}` : `${currentUser.id}:library:${book.id}`;
            if (!refreshedReadingAccountRef.current.has(refreshKey)) {
                refreshedReadingAccountRef.current.add(refreshKey);
                const accountRevision = latestReaderAccountRevision.current;
                void api.getMe().then(updated => {
                    if (!readerMountedRef.current || readingProfileScopeRef.current !== readingProfileScope || updated?.id !== currentUser.id) return;
                    if (accountRevision !== latestReaderAccountRevision.current) {
                        // Retry the full profile later rather than overwrite a separately confirmed Reader action.
                        refreshedReadingAccountRef.current.delete(refreshKey);
                        return;
                    }
                    onUserUpdate(updated);
                }).catch(() => { refreshedReadingAccountRef.current.delete(refreshKey); });
            }
        }).catch(() => {
            const latest = observedProgressRef.current.get(chapter.id);
            if (latest) latest.dirty = true;
            if (stillHere()) setProgressSaveState('error');
        });
    }, [currentUser?.id, book, chapter?.id, currentChapterIndex, chapterContent?.access, chapter?.status, observeProgress, onUserUpdate, readingProfileScope]);

    useEffect(() => {
        const updated = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (detail?.userId !== currentUser?.id || detail?.bookId !== bookId) return;
            setReadingProgress(detail.progress);
            setProgressSaveState(detail.status === 'error' || detail.progress?.syncError ? 'error' : detail.progress?.pendingSync ? 'saving' : 'saved');
            if (detail.status === 'error' && chapter) {
                const observation = observedProgressRef.current.get(chapter.id);
                if (observation) observation.dirty = true;
            }
        };
        window.addEventListener(api.READING_PROGRESS_UPDATED_EVENT, updated);
        return () => window.removeEventListener(api.READING_PROGRESS_UPDATED_EVENT, updated);
    }, [bookId, currentUser?.id, chapter?.id]);

    useEffect(() => {
        if (!chapter || chapterContent?.access !== 'FULL' || isChapterLoading) return;
        const id = chapter.id;
        if (!observedProgressRef.current.has(id)) observedProgressRef.current.set(id, { progress: 0, scrollPosition: 0, revision: 0, dirty: false });
        setProgressSaveState('idle');
        setProgressLoadState(currentUser ? 'loading' : 'idle');
        setScrollProgress(0);
        if (!currentUser) return;
        pauseProgressWrites.current.add(id);
        let cancelled = false;
        const entryRevision = observedProgressRef.current.get(id)!.revision;
        const restorePosition = async (restoreScroll = true) => {
            try {
                const saved = await api.getReadingProgressForBook(currentUser.id, bookId);
                if (cancelled) return;
                pauseProgressWrites.current.delete(id);
                focusRecoveredProgress.current = !!keyboardProgressRetry.current && document.activeElement === keyboardProgressRetry.current;
                keyboardProgressRetry.current = null;
                setProgressLoadState('idle');
                setReadingProgress(saved);
                const observation = observedProgressRef.current.get(id)!;
                const savedChapter = saved?.chapters?.[id];
                const request = requestedChapterResume.current?.chapterId === id ? requestedChapterResume.current : null;
                if (request) requestedChapterResume.current = null;
                // Movement on an earlier visit shouldn't defeat an explicit
                // Resume action, but don't override movement on this visit.
                const alreadyMoved = request ? observation.revision !== entryRevision : observation.revision > 0;
                observation.progress = Math.max(observation.progress, savedChapter?.progress ?? 0);
                const revealedSection = entrySection.current?.revealed && entrySection.current.chapterId === id
                    && entrySection.current.hash === window.location.hash;
                if (restoreScroll && !alreadyMoved && !revealedSection && resumedChapterId !== id && historyReadingPlace.current?.path !== routePath()) {
                    observation.scrollPosition = (savedChapter?.progress ?? 0) >= 90 ? 0 : savedChapter?.scrollPosition ?? 0;
                    window.scrollTo({ top: observation.scrollPosition, behavior: 'instant' });
                    if (request?.keyboard && observation.scrollPosition > 0) requestAnimationFrame(() => {
                        const active = document.activeElement;
                        if (activeChapterRef.current !== id || (active !== document.body && active !== chapterHeadingRef.current)) return;
                        const passage = Array.from(moodContentRef.current?.querySelectorAll<HTMLElement>('.reader-comment-block') ?? [])
                            .find(block => {
                                const bounds = block.getBoundingClientRect();
                                return bounds.top < 130 && bounds.bottom > 100;
                            });
                        if (passage) {
                            passage.tabIndex = -1;
                            passage.focus({ preventScroll: true });
                        }
                    });
                }
                setScrollProgress(calculateProgress());
            } catch {
                if (!cancelled) {
                    keyboardProgressRetry.current = null;
                    setProgressLoadState('error');
                }
            }
        };
        retryLoadProgress.current = restorePosition;
        const timer = window.setTimeout(() => { void restorePosition(); }, 100);
        return () => {
            cancelled = true;
            if (retryLoadProgress.current === restorePosition) {
                retryLoadProgress.current = null;
                keyboardProgressRetry.current = null;
            }
            window.clearTimeout(timer);
        };
    }, [bookId, chapter?.id, currentUser?.id, chapterContent?.access, isChapterLoading, resumedChapterId, calculateProgress]);

    useEffect(() => {
        const access = chapterContent?.access;
        if (!quietControls || !chapter || isChapterLoading || (access !== 'FULL' && access !== 'PREVIEW')) return;
        lastScrollY.current = window.scrollY;
        const updateQuietControls = () => {
            const scrollY = window.scrollY;
            const focusedControl = keyboardNavigationRef.current && document.activeElement?.closest('.reader-dock,.reader-header,.reader-tools-panel');
            setIsToolbarVisible(quietKeyboardReveal.current || !!focusedControl || !(scrollY > lastScrollY.current && scrollY > 100));
            lastScrollY.current = scrollY;
        };
        // A page-down key reveals the toolbar and then scrolls. Keep the
        // reveal until scrolling returns to the wheel or touch.
        const clearKeyboardReveal = () => { quietKeyboardReveal.current = false; };
        window.addEventListener('scroll', updateQuietControls, { passive: true });
        window.addEventListener('wheel', clearKeyboardReveal, { passive: true });
        window.addEventListener('touchstart', clearKeyboardReveal, { passive: true });
        return () => {
            window.removeEventListener('scroll', updateQuietControls);
            window.removeEventListener('wheel', clearKeyboardReveal);
            window.removeEventListener('touchstart', clearKeyboardReveal);
            clearKeyboardReveal();
        };
    }, [chapter?.id, chapterContent?.access, isChapterLoading, quietControls]);

    useEffect(() => {
        if (!chapter || chapterContent?.access !== 'FULL' || isChapterLoading) return;
        const handleScroll = () => {
            observeProgress();
            if (saveProgressTimeoutRef.current === null) {
                saveProgressTimeoutRef.current = window.setTimeout(() => {
                    saveProgressTimeoutRef.current = null;
                    saveProgress(false);
                }, 1000);
            }
        };
        // Resizing or opening an authored disclosure can change the reading
        // length without scrolling. Refresh only the visible progress.
        const refreshDisplayedProgress = () => setScrollProgress(calculateProgress());
        const manuscript = moodContentRef.current;
        const size = manuscript && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refreshDisplayedProgress) : null;
        if (manuscript) size?.observe(manuscript);
        const flush = () => saveProgress();
        const visibility = () => { if (document.visibilityState === 'hidden') flush(); };
        window.addEventListener('scroll', handleScroll, { passive: true });
        window.addEventListener('resize', refreshDisplayedProgress);
        window.addEventListener('pagehide', flush);
        window.addEventListener('online', flush);
        document.addEventListener('visibilitychange', visibility);
        return () => {
            window.removeEventListener('scroll', handleScroll);
            window.removeEventListener('resize', refreshDisplayedProgress);
            size?.disconnect();
            window.removeEventListener('pagehide', flush);
            window.removeEventListener('online', flush);
            document.removeEventListener('visibilitychange', visibility);
            if (saveProgressTimeoutRef.current !== null) window.clearTimeout(saveProgressTimeoutRef.current);
            saveProgressTimeoutRef.current = null;
            // The DOM may already show a different chapter; flush the observed chapter, never measure it here.
            saveProgress(false);
        };
    }, [chapter?.id, chapterContent?.access, currentUser?.id, isChapterLoading, saveProgress, observeProgress, calculateProgress]);

    useEffect(() => {
        const handleReaderShortcuts = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && (event.repeat || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)) return;
            keyboardNavigationRef.current = true;
            quietKeyboardReveal.current = true;
            const target = event.target as HTMLElement;
            if ((event.key === 'Enter' || event.key === ' ') && target.closest('.reader-reveal-controls')
                && !event.ctrlKey && !event.metaKey && !event.altKey) return;
            setIsToolbarVisible(true);
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.defaultPrevented || target.closest('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]')) return;
            const dialog = target.closest('[role="dialog"], [role="alertdialog"]');
            const isAppearanceSizeShortcut = dialog === preferencesDialogRef.current && (event.key === '[' || event.key === ']');
            if (dialog && !isAppearanceSizeShortcut) return;

            if ((!singleKeyShortcuts || event.isComposing || event.keyCode === 229) && ['f', '[', ']'].includes(event.key.toLowerCase())) return;

            if (event.key.toLowerCase() === 'f') {
                if (event.repeat) return;
                if (!isFocusMode && target instanceof HTMLElement &&
                    target.closest('.reader-experience.reader-v2 :is(.reader-header, .reader-dock, .reader-outline-rail, .reader-conversation-rail)')) {
                    focusModeReturnRef.current = target;
                }
                changeFocusMode(!isFocusMode);
            } else if (event.key === 'Escape') {
                const quoteAnchor = quoteSelectionAnchorRef.current?.element;
                const quoteWarning = chapter?.id != null && (quoteLimitChapter === chapter.id || quoteSpoilerChapter === chapter.id);
                if (quoteAnchor || quoteWarning) {
                    const focusedQuoteButton = document.activeElement?.classList.contains('ww-reader-quote-action');
                    quoteSelectionAnchorRef.current = null;
                    setQuoteTooltipPos(null);
                    setSelectedQuote('');
                    setQuoteLimitChapter(null);
                    setQuoteSpoilerChapter(null);
                    window.getSelection()?.removeAllRanges();
                    if (focusedQuoteButton && quoteAnchor?.isConnected) {
                        quoteAnchor.tabIndex = -1;
                        quoteAnchor.focus({ preventScroll: true });
                    }
                    event.preventDefault();
                    return;
                }
                changeFocusMode(false);
                setIsSettingsPanelVisible(false);
                setIsTocVisible(false);
                setIsPassageToolsOpen(false);
            } else if (event.key === '[') {
                changeAppearance(() => setFontSize(size => Math.max(MIN_READER_TEXT_SIZE, size - 1)));
            } else if (event.key === ']') {
                changeAppearance(() => setFontSize(size => Math.min(MAX_READER_TEXT_SIZE, size + 1)));
            }
        };

        window.addEventListener('keydown', handleReaderShortcuts);
        return () => window.removeEventListener('keydown', handleReaderShortcuts);
    }, [changeAppearance, changeFocusMode, chapter?.id, isFocusMode, quoteLimitChapter, quoteSpoilerChapter, singleKeyShortcuts]);

    useEffect(() => {
        if (!isTocVisible || !currentUser) return;
        const state = currentProgressLoadState.current;
        // If Contents recovers a failed initial read, reconcile the reader's save status too,
        // but do not move the reader away from their current place.
        if (retryLoadProgress.current && state === 'error') {
            setProgressLoadState('retrying');
            void retryLoadProgress.current(false);
            return;
        }
        if (retryLoadProgress.current && (state === 'loading' || state === 'retrying')) return;
        let active = true;
        api.getReadingProgressForBook(currentUser.id, bookId).then(progress => { if (active) setReadingProgress(progress); }).catch(() => {});
        return () => { active = false; };
    }, [isTocVisible, currentUser?.id, bookId]);


    const [contentsEntryChapter] = useState(() => {
        const target = readHistoryState().wordWeftContentsEntry;
        return !isCurrentHistoryTraversal() && target?.path === routePath() && target?.chapterId === chapterId ? chapterId ?? null : null;
    });
    const keyboardChapterTarget = useRef<string | null>(contentsEntryChapter);
    const emptyContentRetry = useRef<{ bookId: string; chapterId: string; attempt: number; readerId?: string } | null>(null);
    const emptyRetryNotice = useRef<HTMLParagraphElement>(null);
    const retriedContent = emptyContentRetry.current;
    const recheckedEmptyContent = Boolean(retriedContent && retriedContent.bookId === book?.id
        && retriedContent.chapterId === chapter?.id && retriedContent.attempt === chapterContentAttempt
        && retriedContent.readerId === currentUser?.id
        && (isEmptyFullChapter || isEmptyPreview));
    useLayoutEffect(() => {
        if (contentsEntryChapter) updateHistoryState({ wordWeftContentsEntry: undefined });
    }, [contentsEntryChapter]);
    const keyboardAccessCheckChapter = useRef<string | null>(null);
    const accessCheckButton = useRef<HTMLButtonElement>(null);
    const chapterHeadingRef = useRef<HTMLHeadingElement>(null);
    const focusChapterHeading = useCallback(() => {
        const heading = chapterHeadingRef.current;
        if (!heading) return;
        heading.dataset.keyboardEntry = 'true';
        heading.focus({ preventScroll: true });
        // A compact window can place the chapter title under the fixed dock even at the page top.
        revealReaderBlock(heading);
    }, []);
    const goToChapter = (index: number, focusHeading = false, resumeSavedPlace = false) => {
        if (!book || index === currentChapterIndex || index < 0 || index >= book.chapters.length) return;
        saveProgress();
        trackEvent('reading', 'chapter_navigate', index > currentChapterIndex ? 'next' : 'prev', undefined, { bookId: book.id, fromChapter: currentChapterIndex, toChapter: index });
        setChapterContent(null);
        setResumedChapterId(null);
        setResumeAnnouncement('');
        setChapterLikeError('');
        setEndingFollowError(null);
        setReaderActionError(current => current?.chapterId ? null : current);
        pendingDiscussionResume.current = null;
        // Preview links retain their passage for sign-in, but it belongs to the chapter being left.
        readerEntryQueryRef.current = null;
        keyboardChapterTarget.current = focusHeading ? book.chapters[index].id : null;
        requestedChapterResume.current = resumeSavedPlace ? { chapterId: book.chapters[index].id, keyboard: focusHeading } : null;
        setCurrentChapterIndex(index);
        replaceReaderChapter(book.id, index, book.chapters[index].id);
        if (isFocusMode) {
            // Next/Previous reuse this history entry, so carry Focus to its new chapter URL.
            const entry = readHistoryState().wordWeftEntryId;
            if (entry) updateHistoryState({ wordWeftReaderFocus: { entry, path: routePath(), active: true } });
        }
    };

    const openChapterFromContents = (index: number, keyboard: boolean) => {
        const destination = book?.chapters[index];
        if (!book || !destination || destination.status !== 'published' || index === currentChapterIndex) return;
        saveProgress();
        trackEvent('reading', 'chapter_navigate', index > currentChapterIndex ? 'next' : 'prev', undefined, { bookId: book.id, fromChapter: currentChapterIndex, toChapter: index });
        const path = readerChapterPath(book.id, destination.id);
        // An explicit Contents link behaves like a link; consecutive Next/Previous
        // reading still shares one history entry rather than filling the Back stack.
        keyboardContentsDeparture.current = keyboard;
        navigatePath(path, false, () => {
            if (keyboard) updateHistoryState({ wordWeftContentsEntry: { path, chapterId: destination.id } });
        });
        keyboardContentsDeparture.current = false;
    };

    const handleAuthenticate = (authView: ReaderAuthView, discussionCommentId?: string, discussionPassage?: number) => {
        if (!book || !chapter) return;
        trackEvent('reader_gate', 'reader_gate_auth_clicked', undefined, undefined, {
            bookId: book.id,
            chapterId: chapter.id,
            chapterIndex: currentChapterIndex,
            accessState: chapterContent?.access || 'AUTH_REQUIRED',
            authChoice: authView,
        });
        const linkedPassage = readerEntryQueryRef.current?.get('paragraph');
        const intent = saveReaderAuthIntent({
            returnPath: readerChapterPath(book.id, chapter.id),
            passageIndex: discussionPassage ?? (linkedPassage && /^\d+$/.test(linkedPassage) ? Number(linkedPassage) : undefined),
            bookId: book.id,
            chapterId: chapter.id,
            chapterIndex: currentChapterIndex,
            source: chapterContent?.access === 'AUTH_REQUIRED' ? 'locked_chapter' : 'preview',
            authView,
            discussionCommentId,
            scrollY: window.scrollY,
        });
        if (!intent) return;
        // The chapter in this auth URL scopes the in-session resume data to
        // this trip and also works when the browser blocks session storage.
        const auth = new URLSearchParams({ returnChapter: intent.returnPath });
        if (authView === 'signup') auth.set('view', 'signup');
        // An existing public passage number can be restored without storage.
        // Discussion references and private reading state still stay out of URLs.
        if (intent.passageIndex !== undefined && !intent.discussionCommentId) auth.set('returnParagraph', String(intent.passageIndex));
        navigatePath(`/auth?${auth.toString()}`);
    };

    const handleReportChapter = (origin: 'header' | 'more') => {
        if (!book || !chapter || (currentUser?.id && currentUser.id === book.author?.id)) return;
        if (!currentUser) { handleAuthenticate('login'); return; }
        readerHeaderChildAction.current = { kind: 'report', origin, chapterId: activeChapterRef.current };
        setReportTarget({ type: 'CHAPTER', id: `${book.id}:${chapter.id}`, title: `${storyDisplayTitle} — ${chapterDisplayTitle}` });
    };

    const handleReturnToStory = (keyboard = false) => {
        if (!book) return;
        saveProgress();
        returnToStory(book.id, keyboard);
    };

    const followStoryReturn = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (!book || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        returnToStory(book.id, event.detail === 0 && document.activeElement === event.currentTarget);
    };

    const openChapterShare = (origin?: 'more' | 'header') => {
        readerHeaderChildAction.current = origin ? { kind: 'share', origin, chapterId: activeChapterRef.current } : null;
        quoteCardReturnRef.current = null;
        setSelectedQuote('');
        quoteSelectionAnchorRef.current = null;
        setQuoteLimitChapter(null);
        setQuoteSpoilerChapter(null);
        setQuoteTooltipPos(null);
        setShareInitialTab('quick');
        setIsShareModalOpen(true);
    };

    const openPassageFind = (event: React.MouseEvent<HTMLButtonElement>, origin: 'more' | 'header' = 'header') => {
        readerHeaderChildAction.current = { kind: 'passages', origin, chapterId: activeChapterRef.current };
        setPreferPassageInputFocus(event.detail === 0);
        setPassageIndex(null);
        setIsPassageToolsOpen(true);
    };

    const openCommentDrawer = (index: number | null, scope: DiscussionScope = index === null ? 'all' : 'passage', targetCommentId: string | null = null) => {
        linkedDiscussionChapter.current = null;
        setDiscussionReturnedAuthorHref(null);
        setDiscussionCommentId(targetCommentId);
        setDiscussionScope(scope);
        setActiveParagraphIndex(index);
        setDiscussionOriginPassage(index);
        setIsCommentDrawerOpen(true);
    };

    const handleAddComment = async (content: string, parentId: string | null = null) => {
        if (!book || !chapter) return;
        const result = await api.addChapterComment(bookId, chapter.id, activeParagraphIndex, content, parentId);
        if (!readableReaderComment(result, bookId, chapter.id) || result.userId !== currentUser?.id || result.content.trim() !== content.trim()
            || (result.parentId ?? null) !== parentId || (result.paragraphIndex ?? null) !== activeParagraphIndex) {
            throw new ReaderCommentNotConfirmed();
        }
        const newComment = normalizeReaderComment(result);
        if (readerMountedRef.current && activeChapterRef.current === chapter.id) {
            if (commentsRequestRef.current?.chapterId === chapter.id) commentsRequestRef.current.additions.unshift(newComment);
            setComments(prev => [newComment, ...prev.filter(item => item.id !== newComment.id)]);
        }
        triggerFeedback('COMMENT_SYSTEM', 3000);
    };

    const checkReaderComment = async (attempt: ReaderCommentCheck): Promise<'posted' | 'absent'> => {
        if (!book || !chapter || !currentUser || !attempt.completeBefore) throw new ReaderCommentNotConfirmed();
        const viewerId = currentUser.id;
        const raw = await api.getChapterComments(bookId, chapter.id);
        if (!readerMountedRef.current || activeChapterRef.current !== chapter.id || readerLikeViewer.current !== viewerId
            || !Array.isArray(raw) || raw.some(comment => !readableReaderComment(comment, bookId, chapter.id))) throw new ReaderCommentNotConfirmed();
        const ids = new Set(raw.map(comment => comment.id));
        if (ids.size !== raw.length || [...attempt.knownIds].some(id => !ids.has(id))) throw new ReaderCommentNotConfirmed();
        const matches = raw.filter(comment => !attempt.knownIds.has(comment.id) && comment.userId === viewerId
            && (comment.parentId ?? null) === attempt.parentId && (comment.paragraphIndex ?? null) === attempt.paragraphIndex && comment.content.trim() === attempt.body.trim());
        if (matches.length > 1) throw new ReaderCommentNotConfirmed();
        if (matches.length) {
            const confirmed = normalizeReaderComment(matches[0]);
            if (commentsRequestRef.current?.chapterId === chapter.id) commentsRequestRef.current.additions.unshift(confirmed);
            setComments(previous => [confirmed, ...previous.filter(comment => comment.id !== confirmed.id)]);
        }
        return matches.length === 1 ? 'posted' : 'absent';
    };

    const findHighlightedParagraph = useRef<HTMLElement | null>(null);
    const scrollToParagraph = (index: number, match?: { text: string; offset: number; tableCaption?: number; figureCaption?: number }, options?: { openDisclosures?: boolean }) => {
        const el = match?.figureCaption !== undefined
            ? moodContentRef.current?.querySelectorAll<HTMLElement>('figure > figcaption').item(match.figureCaption)
            : match?.tableCaption !== undefined
                ? moodContentRef.current?.querySelectorAll<HTMLElement>('table > caption').item(match.tableCaption)
                : document.getElementById(`paragraph-${index}`);
        if (el) {
            if (match || options?.openDisclosures) {
                // Choosing a Find result or saved passage opens its authored
                // disclosure. A result in the summary is already visible.
                for (let disclosure = el.closest('details'); disclosure; disclosure = disclosure.parentElement?.closest('details') ?? null) {
                    if (!disclosure.open && !disclosure.querySelector(':scope > summary')?.contains(el)) disclosure.open = true;
                }
            }
            const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
            const bounds = el.getBoundingClientRect();
            const viewport = window.visualViewport;
            const height = viewport?.height ?? window.innerHeight;
            const headerBottom = document.querySelector('.reader-header-visible')?.getBoundingClientRect().bottom ?? 0;
            const start = Math.max(92, headerBottom + 18);
            const table = el.closest<HTMLTableElement>('table[data-reader-scroll-table]');
            if (table) {
                // The vertical jump for a tall passage cannot reveal a table column.
                const frame = table.getBoundingClientRect();
                const right = frame.left + table.clientLeft + table.clientWidth;
                const left = frame.left + table.clientLeft;
                const delta = bounds.right <= left ? bounds.right - right
                    : bounds.left >= right ? bounds.left - left : 0;
                if (delta) table.scrollBy({ left: delta, behavior: 'instant' });
            }
            let matchTop: number | null = null;
            const passage = el.firstElementChild;
            let rawText = passage?.textContent ?? '';
            const hardBreaks: number[] = [];
            const noteMarkers: { offset: number; length: number }[] = [];
            if (match && passage instanceof HTMLParagraphElement && passage.querySelector('br,.footnote-wrapper')) {
                // Find inserts spaces at breaks but skips interactive footnote
                // numbers. Track both edits to land on the original DOM text.
                const nodes = document.createTreeWalker(passage, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
                    acceptNode: node => {
                        if (node.parentElement?.closest('.footnote-wrapper')) return NodeFilter.FILTER_REJECT;
                        return node.nodeType === Node.TEXT_NODE || node instanceof HTMLBRElement
                            || (node instanceof HTMLElement && node.classList.contains('footnote-wrapper'))
                            ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
                    },
                });
                rawText = '';
                for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
                    if (node instanceof HTMLBRElement) {
                        hardBreaks.push(rawText.length);
                        rawText += ' ';
                    } else if (node instanceof HTMLElement && node.classList.contains('footnote-wrapper')) {
                        noteMarkers.push({ offset: rawText.length, length: node.textContent?.length ?? 0 });
                    } else rawText += node.textContent ?? '';
                }
            }
            // Keep the normal passage jump for hidden spoilers and other
            // transformations where the rendered text and index still differ.
            if (match && passage instanceof HTMLParagraphElement && normalizePassage(rawText) === match.text) {
                let normalizedStart = 0;
                for (const token of rawText.matchAll(/\S+/gu)) {
                    const local = match.offset - normalizedStart;
                    if (local >= 0 && local < token[0].length) {
                        const textOffset = (token.index ?? 0) + local;
                        const actualOffset = textOffset - hardBreaks.filter(breakAt => breakAt < textOffset).length
                            + noteMarkers.reduce((sum, marker) => sum + (marker.offset <= textOffset ? marker.length : 0), 0);
                        const matchRect = readerTextRectAtOffset(passage, actualOffset);
                        matchTop = matchRect?.top ?? null;
                        if (table && matchRect && (height <= 300 || bounds.height > Math.max(120, height - start - 80))) {
                            // A cell can overlap the table viewport while the
                            // exact matched line remains across its clipped edge.
                            const left = table.getBoundingClientRect().left + table.clientLeft;
                            const right = left + table.clientWidth;
                            const margin = Math.min(12, table.clientWidth / 4);
                            const delta = matchRect.left < left ? matchRect.left - left - margin
                                : matchRect.right > right ? matchRect.right - right + margin : 0;
                            if (delta) table.scrollBy({ left: delta, behavior: 'instant' });
                        }
                        break;
                    }
                    normalizedStart += token[0].length + 1;
                }
            }
            if (matchTop !== null && bounds.height > Math.max(120, height - start - 80)) {
                const viewportTop = viewport?.offsetTop ?? 0;
                const viewportBottom = viewportTop + height;
                const dockTop = document.querySelector('.reader-dock-visible')?.getBoundingClientRect().top ?? viewportBottom;
                const top = Math.max(viewportTop, headerBottom) + 8;
                const bottom = Math.min(dockTop, viewportBottom) - 8;
                const destination = top + Math.max(0, (bottom - top) / 3);
                window.scrollBy({ top: matchTop - destination, behavior });
            // In a short window, align within the reading area, not the full window.
            } else if (height <= 300) {
                const viewportTop = viewport?.offsetTop ?? 0;
                const viewportBottom = viewportTop + height;
                const dockTop = document.querySelector('.reader-dock-visible')?.getBoundingClientRect().top ?? viewportBottom;
                const opening = Math.max(viewportTop, headerBottom) + 8;
                const room = Math.min(viewportBottom, dockTop) - 8 - opening;
                const destination = opening + Math.max(0, (room - bounds.height) / 2);
                window.scrollBy({ top: bounds.top - destination, behavior });
            // Center compact passages, but begin at the first line of longer ones.
            } else if (bounds.height > Math.max(120, height - start - 80)) {
                window.scrollBy({ top: bounds.top - start, behavior });
            } else {
                el.scrollIntoView({ behavior, block: 'center' });
            }
            el.tabIndex = -1; window.requestAnimationFrame(() => { if (el.isConnected) el.focus({ preventScroll: true }); });
            findHighlightedParagraph.current?.classList.remove('highlight-animation');
            findHighlightedParagraph.current = el;
            void el.offsetWidth;
            el.classList.add('highlight-animation');
        }
    };

    const handleToggleLike = async (event: React.MouseEvent<HTMLButtonElement>) => {
        const likeButton = event.currentTarget;
        if (!currentUser || !book || !chapter) {
            if (!currentUser) handleAuthenticate('login');
            return;
        }
        if (savingChapterLike.current) return;
        const viewer = currentUser.id;
        const scope = readerChapterLikeKey;
        const checking = checkingChapterLike;
        const stillCurrent = () => readerMountedRef.current && readerLikeViewer.current === viewer;

        const prevIsLiked = chapterIsLiked;
        const prevLikes = chapter.likesCount;

        const likeDiff = prevIsLiked ? -1 : 1;
        const knownCount = (count: number) => Number.isSafeInteger(count) && count >= 0;
        const appliedBookLikeDiff = knownCount(book.likesCount) ? Math.max(0, book.likesCount + likeDiff) - book.likesCount : 0;


        setChapterLikeError('');
        savingChapterLike.current = true;
        setChapterLikeSaving(true);
        if (!checking) setBook(current => current?.id === book.id && stillCurrent() ? {
            ...current,
            chapters: current.chapters.map(item => item.id === chapter.id
                ? { ...item, isLiked: !prevIsLiked, likesCount: knownCount(prevLikes) ? Math.max(0, prevLikes + likeDiff) : prevLikes }
                : item),
            likesCount: knownCount(current.likesCount) ? Math.max(0, current.likesCount + appliedBookLikeDiff) : current.likesCount,
        } : current);

        try {
            const updated = checking ? await api.getBookById(book.id) : await api.toggleChapterLike(book.id, chapter.id);
            const confirmed = updated?.id === book.id && Array.isArray(updated.chapters) ? updated.chapters.find(item => item.id === chapter.id) : undefined;
            if (!updated || !confirmed || typeof confirmed.isLiked !== 'boolean' || (!checking && confirmed.isLiked !== !prevIsLiked)) {
                throw new Error('WordWeft didn’t confirm this chapter like. Check the current status before trying again.');
            }
            setBook(current => current?.id === book.id && stillCurrent() ? {
                ...current,
                likesCount: knownCount(updated.likesCount) ? updated.likesCount : current.likesCount,
                chapters: current.chapters.map(item => item.id === chapter.id
                    ? { ...item, isLiked: confirmed.isLiked, likesCount: knownCount(confirmed.likesCount) ? confirmed.likesCount : item.likesCount }
                    : item),
            } : current);
            if (checking && stillCurrent()) setUncertainReaderLikes(previous => {
                const next = new Set(previous);
                next.delete(scope);
                return next;
            });
        } catch (e) {
            console.error(e);
            // Revert only this reaction, preserving chapter bodies loaded while it was pending.
            if (!checking) setBook(current => current?.id === book.id && stillCurrent() ? {
                ...current,
                chapters: current.chapters.map(item => item.id === chapter.id
                    ? { ...item, isLiked: prevIsLiked, likesCount: prevLikes }
                    : item),
                likesCount: knownCount(current.likesCount) ? Math.max(0, current.likesCount - appliedBookLikeDiff) : current.likesCount,
            } : current);
            const rejected = !checking && e instanceof api.ApiError && e.status >= 400 && e.status < 500 && e.status !== 408;
            if (!rejected && stillCurrent()) setUncertainReaderLikes(previous => new Set(previous).add(scope));
            if (stillCurrent() && activeChapterRef.current === chapter.id) {
                failedChapterLikeButton.current = likeButton;
                setChapterLikeError(checking ? 'WordWeft still couldn’t confirm this chapter like. You can check again.'
                    : rejected ? e.message : 'WordWeft couldn’t confirm the update. Check the chapter like before trying again.');
            }
        } finally {
            savingChapterLike.current = false;
            setChapterLikeSaving(false);
        }
    };

    const handleToggleBookmark = async (opener?: HTMLButtonElement | null, removalConfirmed = false) => {
        if (!book) return;
        if (!currentUser) {
            handleAuthenticate('login');
            return;
        }
        if (readerAccountActionPending || readerBookmarkInFlight.current) return;
        const previous = bookmarkNeedsCheck ? bookmarkVerification : null;
        if (isBookmarked && !removalConfirmed && !previous) {
            readerLibraryRemovalTrigger.current = { button: opener ?? null, scope: readingProfileScopeRef.current, chapterId: activeChapterRef.current };
            setReaderLibraryRemovalError('');
            setReaderLibraryRemoval({ bookId: book.id, userId: currentUser.id });
            return;
        }
        if (removalConfirmed && (readerLibraryRemoval?.bookId !== book.id || readerLibraryRemoval.userId !== currentUser.id)) return;
        const recovery = previous ?? { scope: bookmarkScope, shelfIds: new Set(currentUser.library.map(shelf => shelf.id)), removal: removalConfirmed };
        setReaderActionError(null);
        setReaderLibraryRemovalError('');
        setBookmarkReceipt(null);
        if (!previous) setOptimisticBookmarked(!removalConfirmed);
        readerBookmarkInFlight.current = true;
        setReaderAccountAction('bookmark');
        try {
            const updatedUser = previous ? await api.getMe() : removalConfirmed
                ? await api.removeBookFromLibrary(currentUser.id, book.id)
                : await api.toggleBookInLibrary(currentUser.id, book);
            if (activeBookmarkScope.current !== bookmarkScope) return;
            if (!updatedUser || updatedUser.id !== currentUser.id || !Array.isArray(updatedUser.library)
                || updatedUser.library.some(shelf => !shelf?.id || !Array.isArray(shelf.books))) {
                throw new Error('Unknown library status');
            }
            const saved = updatedUser.library.some(shelf => shelf.books.some(item => item.id === book.id));
            if (removalConfirmed && !updatedUser.library.some(shelf => shelf.id === 'all')) {
                throw new Error('Unknown library status');
            }
            if (removalConfirmed && saved) {
                if (!previous) throw new Error('Removal was not confirmed');
                latestReaderAccountRevision.current += 1;
                onUserUpdate(updatedUser);
                setBookmarkVerification(null);
                setReaderLibraryRemovalError('This story is still in your Library. You can choose Remove from Library to try again.');
                return;
            }
            const plausibleAbsence = previous && updatedUser.library.length > 0 &&
                [...previous.shelfIds].every(id => updatedUser.library.some(shelf => shelf.id === id));
            if (!saved && (!removalConfirmed || previous) && !plausibleAbsence) throw new Error('Unknown library status');
            latestReaderAccountRevision.current += 1;
            onUserUpdate(updatedUser);
            setBookmarkVerification(null);
            if (previous) {
                setBookmarkReceipt({ scope: bookmarkScope, text: saved ? 'This story is in your library.'
                    : previous.removal ? 'This story is no longer in your library.' : 'This story isn’t in your library. You can save it now.' });
            }
            if (!previous && !removalConfirmed && saved) {
                setBookmarkReceipt({ scope: bookmarkScope, text: 'Saved to your Library.', visible: true });
            }
            if (removalConfirmed) dismissReaderLibraryRemoval();
        } catch (error) {
            if (activeBookmarkScope.current !== bookmarkScope) return;
            if (removalConfirmed) {
                const refused = !previous && error instanceof api.ApiError && error.status >= 400 && error.status < 500 && ![404, 408].includes(error.status);
                if (refused) {
                    setReaderLibraryRemovalError('The story could not be removed from your Library.');
                } else {
                    setBookmarkVerification(recovery);
                    setReaderLibraryRemovalError(previous
                        ? 'WordWeft still couldn’t check your Library. No new removal was sent.'
                        : 'WordWeft couldn’t confirm removal. Check your Library before sending another removal.');
                }
            } else if (!previous && error instanceof api.ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
                setReaderActionError({ message: 'This story couldn’t be saved to your library. Try again.' });
            } else {
                setBookmarkVerification(recovery);
                setReaderActionError({ message: previous ? 'WordWeft couldn’t confirm your bookmark yet. You can check again.' : 'WordWeft couldn’t confirm this save. Check your bookmark before trying again.' });
            }
        } finally {
            readerBookmarkInFlight.current = false;
            setOptimisticBookmarked(null);
            setReaderAccountAction(null);
        }
    };

    const renderTableOfContents = () => {
        if (!book || !chapter) return null;
        const savedProgressUnavailable = !!currentUser && progressLoadState === 'error';
        const savedProgressChecking = !!currentUser && (progressLoadState === 'loading' || progressLoadState === 'retrying') && !readingProgress;
        const overall = knownChapterProgress(readingProgress?.overallProgress);
        // A newly released chapter can leave the last saved overall total at 100%.
        const staleCompleteTotal = overall === 100 && !isReadingFinished(book.chapters, readingProgress);
        const knownOverall = overall !== null && !book.chapterRosterIncomplete && !staleCompleteTotal;
        const finishedReleasedChapters = book.chapters.filter(chapter =>
            chapter.status === 'published' && (knownChapterProgress(readingProgress?.chapters?.[chapter.id]?.progress) ?? 0) >= 90).length;
        const finishedCountIsPartial = book.chapterRosterIncomplete || book.chapters.some(chapter => {
            const progress = readingProgress?.chapters?.[chapter.id];
            return chapter.status === 'published' && progress != null && knownChapterProgress(progress.progress) === null;
        });
        const searchable = book.chapters.length > 12;
        const canFilterUnreleased = searchable && book.chapters.some(chapter => chapter.status !== "published");
        const onlyReleased = canFilterUnreleased && releasedContentsBook === book.id;
        const showCurrentException = Boolean(onlyReleased && chapter.status !== 'published'
            && revealedContentsChapter?.bookId === book.id && revealedContentsChapter?.chapterId === chapter.id);
        const chapterOrdinal = new Intl.NumberFormat(undefined, { minimumIntegerDigits: 2, useGrouping: false });
        const normalize = (value: string) => value.trim()
            .replace(/[\u3000\uFF01-\uFF9F]+/gu, part => part.normalize('NFKC'))
            .replace(/\s+/gu, ' ')
            .replace(/[\u2010-\u2013\u2212]/gu, '-')
            // The title keeps its authored vowels; readers can search without
            // typing those optional marks. Hamza and base letters stay distinct.
            .replace(/[\u064B-\u0652\u0670]/gu, '')
            .toLocaleLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
        const query = searchable ? normalize(contentsQuery) : '';
        const groupedChapterNumbers = new Intl.NumberFormat();
        const chapterNumber = chapterSearchNumber(query, groupedChapterNumbers);
        const explicitOrdinal = /^(?:chapter\s+|#\s*)/u.test(query);
        const exactOrdinal = !book.chapterRosterIncomplete && chapterNumber >= 1 && chapterNumber <= book.chapters.length;
        const missingExplicitOrdinal = explicitOrdinal && !book.chapterRosterIncomplete && !Number.isNaN(chapterNumber) && !exactOrdinal;
        const matches = book.chapters.map((chapter, index) => ({ chapter, index })).filter(({chapter, index}) => {
            if (!query) return true;
            const title = normalize(readerContentsTitle(chapter));
            const equivalentNumericTitle = !explicitOrdinal && Number.isFinite(chapterNumber) && !/^(?:chapter\s+|#\s*)/u.test(title)
                && chapterSearchNumber(title, groupedChapterNumbers) === chapterNumber;
            if (missingExplicitOrdinal) return title === query;
            if (!exactOrdinal) return title.includes(query) || equivalentNumericTitle;
            // An explicit chapter number must jump to that position, not to an
            // earlier chapter whose author happened to give it the same title.
            if (explicitOrdinal) return chapterNumber === index + 1;
            return chapterNumber === index + 1 || title === query || equivalentNumericTitle;
        });
        const entries = onlyReleased ? matches.filter(({ chapter, index }) =>
            chapter.status === 'published' || (showCurrentException && index === currentChapterIndex)) : matches;
        const hasAvailableChapter = entries.some(({ chapter }) => chapter.status === 'published');
        const hiddenMatchCount = query && onlyReleased ? matches.length - entries.length : 0;
        const hiddenUnreleasedMatches = hiddenMatchCount > 0 && !entries.length;
        const releaseStatusUnknown = (status: string) => !['published', 'draft', 'scheduled'].includes(status);
        const unreleasedMatches = query ? entries.filter(({ chapter }) => chapter.status === 'draft' || chapter.status === 'scheduled').length : 0;
        const unknownReleaseMatches = query ? entries.filter(({ chapter }) => releaseStatusUnknown(chapter.status)).length : 0;
        const hiddenUnknownReleases = hiddenUnreleasedMatches && matches.some(({ chapter }) => releaseStatusUnknown(chapter.status));
        const updateContentsQuery = (next: string) => {
            const list = contentsDialogRef.current?.querySelector<HTMLElement>('.reader-toc-list');
            if (list && !query && next.trim()) {
                const bounds = list.getBoundingClientRect();
                const firstVisible = Array.from(list.querySelectorAll<HTMLElement>('[data-contents-chapter-id]'))
                    .find(row => row.getBoundingClientRect().bottom > bounds.top);
                unfilteredContentsPlace.current = {
                    chapterId: firstVisible?.dataset.contentsChapterId,
                    offset: firstVisible ? firstVisible.getBoundingClientRect().top - bounds.top : 0,
                    scrollTop: list.scrollTop,
                };
            }
            restoringUnfilteredContents.current = Boolean(query && !next.trim() && unfilteredContentsPlace.current);
            setPausedContentsQuery(null);
            setContentsQuery(next);
            if (next.trim()) list?.scrollTo({ top: 0, behavior: 'instant' });
        };
        const jumpToCurrentContents = (event: React.MouseEvent<HTMLButtonElement>) => {
            const keyboard = event.detail === 0;
            const jump = () => {
                const list = contentsDialogRef.current?.querySelector<HTMLElement>('.reader-toc-list');
                const current = list?.querySelector<HTMLButtonElement>('.reader-toc-item-active');
                if (!list || !current) return;
                const top = list.scrollTop + current.getBoundingClientRect().top - list.getBoundingClientRect().top
                    - Math.max(0, (list.clientHeight - current.offsetHeight) / 2);
                list.scrollTo({ top, behavior: 'instant' });
                if (keyboard) {
                    const target = current.disabled ? current.closest<HTMLElement>('li[data-reader-current-row]') : current;
                    target?.focus({ preventScroll: true });
                }
            };
            const revealCurrent = onlyReleased && chapter.status !== 'published' && !showCurrentException;
            const pauseQuery = Boolean(contentsQuery && !matches.some(({ index }) => index === currentChapterIndex));
            if (revealCurrent) setRevealedContentsChapter({ bookId: book.id, chapterId: chapter.id });
            if (pauseQuery) {
                unfilteredContentsPlace.current = null;
                restoringUnfilteredContents.current = false;
                setPausedContentsQuery(contentsQuery);
                composingContentsQuery.current = false;
                setContentsQueryDraft(null);
                setContentsPasteTooLong(false);
                setContentsQuery('');
            }
            if (pauseQuery || revealCurrent) requestAnimationFrame(jump);
            else jump();
        };
        const dismissContentsPasteWarning = (event: React.KeyboardEvent) => {
            if (event.key !== 'Escape' || (!contentsPasteTooLong && !event.repeat) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                || event.defaultPrevented || composingContentsQuery.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
                setContentsPasteTooLong(false);
                if (event.currentTarget !== contentsSearchInput.current) contentsSearchInput.current?.focus({ preventScroll: true });
            }
            return true;
        };
        return (
            <div
                className="reader-toc-overlay reader-toc-overlay-open ww-presence fixed inset-0 z-40"
                data-state={isTocVisible ? 'open' : 'closed'} inert={!isTocVisible} aria-hidden={!isTocVisible || undefined}
                onPointerDown={event => { contentsBackdropPress.current = event.target === event.currentTarget; }}
                onPointerCancel={() => { contentsBackdropPress.current = false; }}
                onClick={event => {
                    const directBackdropPress = contentsBackdropPress.current;
                    contentsBackdropPress.current = false;
                    if (event.target === event.currentTarget && directBackdropPress) closeContents();
                }}
            >
                <div
                    className="reader-toc-panel"
                    id="reader-chapter-contents-dialog"
                    ref={contentsDialogRef}
                    tabIndex={-1}
                    onClick={e => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="reader-toc-title"
                >
                    <div className="reader-toc-header">
                        <div>
                            <span dir="auto" className="block text-start [overflow-wrap:anywhere]">{storyDisplayTitle}</span>
                            <h3 id="reader-toc-title">Chapters</h3>
                            <p><span ref={contentsProgressLabel} tabIndex={-1} role="status" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{!currentUser ? 'Sign in to track finished chapters' : savedProgressChecking ? 'Checking saved progress…' : savedProgressUnavailable ? (readingProgress ? 'Saved progress couldn’t refresh' : 'Saved progress unavailable') : `${finishedReleasedChapters.toLocaleString()} ${finishedCountIsPartial ? 'confirmed finished' : 'finished'}`}</span> · {book.chapters.length > 12 || shortContentsOverflows
                                ? <button type="button" className="reader-toc-jump-current" onClick={jumpToCurrentContents}>{book.chapterRosterIncomplete ? "Jump to current chapter" : `Jump to chapter ${(currentChapterIndex + 1).toLocaleString()}`}</button>
                                : book.chapterRosterIncomplete ? <>Current chapter</> : <>Chapter {(currentChapterIndex + 1).toLocaleString()} now</>}</p>
                            {(savedProgressUnavailable || (!!currentUser && progressLoadState === 'retrying')) && <button type="button" aria-disabled={progressLoadState === 'retrying' || undefined} aria-busy={progressLoadState === 'retrying' || undefined} className="reader-toc-retry-progress min-h-11 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2 aria-disabled:opacity-60" onClick={event => {
                                if (!retryLoadProgress.current || progressLoadState === 'retrying') return;
                                if (event.detail === 0 && document.activeElement === event.currentTarget) contentsProgressLabel.current?.focus({ preventScroll: true });
                                setProgressLoadState('retrying');
                                void retryLoadProgress.current(false);
                            }}>Retry saved progress</button>}

                        </div>
                        <button onClick={closeContents} aria-label="Close contents"><XMarkIcon className="w-5 h-5" /></button>
                    </div>
                    {(searchable || book.chapterRosterIncomplete || !!(currentUser && (knownOverall || readingProgress))) && <div className="reader-toc-options">
                    {book.chapterRosterIncomplete && <p className="px-6 pb-2 text-sm" role="status">Showing chapters WordWeft could load.</p>}
                    {searchable && <div className="reader-toc-finder">
                        <label htmlFor="reader-toc-chapter-search">Find a chapter</label>
                        <div><input aria-controls="reader-contents-chapter-list" aria-describedby={[hasAvailableChapter || query ? "reader-toc-search-shortcut" : "", contentsPasteTooLong ? "reader-toc-paste-limit" : ""].filter(Boolean).join(" ") || undefined} dir="auto" id="reader-toc-chapter-search" onKeyDown={event => {
                            if (dismissContentsPasteWarning(event)) return;
                            if ((event.key !== "ArrowDown" && (event.key !== "Enter" || !query)) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented || composingContentsQuery.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                            const dialog = contentsDialogRef.current;
                            const target = dialog?.querySelector<HTMLElement>(".reader-toc-list a[data-contents-chapter-id][href]")
                                ?? (query ? dialog?.querySelector<HTMLElement>("#reader-toc-search-result") : null);
                            if (!target) return;
                            event.preventDefault();
                            target.focus({ preventScroll: true });
                            target.scrollIntoView({ block: "nearest" });
                        }} ref={contentsSearchInput} type="search" className="[&::-webkit-search-cancel-button]:appearance-none" value={contentsQueryDraft ?? contentsQuery} maxLength={contentsQueryLimit}
                            onPaste={event => {
                                const field = event.currentTarget;
                                const raw = event.clipboardData.getData('text/plain');
                                const text = raw.replace(/[\r\n]+/g, ' ');
                                const begin = field.selectionStart ?? field.value.length;
                                const end = field.selectionEnd ?? begin;
                                if (field.value.length - (end - begin) + text.length > contentsQueryLimit) {
                                    event.preventDefault();
                                    setContentsPasteTooLong(true);
                                    requestAnimationFrame(() => {
                                        const panel = field.closest<HTMLElement>('.reader-toc-options');
                                        const notice = panel?.querySelector<HTMLElement>('#reader-toc-paste-limit');
                                        if (!panel || !notice || document.activeElement !== field
                                            || !['auto', 'scroll'].includes(getComputedStyle(panel).overflowY)) return;
                                        const top = panel.getBoundingClientRect().top + panel.clientTop;
                                        const bottom = top + panel.clientHeight;
                                        const fieldTop = field.getBoundingClientRect().top;
                                        const noticeEnd = notice.getBoundingClientRect().bottom;
                                        const shift = fieldTop < top || noticeEnd - fieldTop > panel.clientHeight
                                            ? fieldTop - top : Math.max(0, noticeEnd - bottom + 2);
                                        if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
                                    });
                                } else if (text !== raw) {
                                    event.preventDefault();
                                    field.setRangeText(text, begin, end, 'end');
                                    setContentsPasteTooLong(false);
                                    if (composingContentsQuery.current) setContentsQueryDraft(field.value);
                                    else updateContentsQuery(field.value);
                                }
                            }}
                            onCompositionStart={event => { composingContentsQuery.current = true; setContentsQueryDraft(event.currentTarget.value); }}
                            onCompositionEnd={event => {
                                if (!composingContentsQuery.current) { event.currentTarget.value = contentsQuery; return; }
                                composingContentsQuery.current = false;
                                setContentsQueryDraft(null);
                                updateContentsQuery(event.currentTarget.value);
                            }}
                            onChange={event => {
                                setContentsPasteTooLong(false);
                                if (composingContentsQuery.current) setContentsQueryDraft(event.currentTarget.value);
                                else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = contentsQuery;
                                else updateContentsQuery(event.currentTarget.value);
                            }} placeholder={book.chapterRosterIncomplete ? "Chapter title" : "Title or chapter number"} />
                            {(contentsQueryDraft ?? contentsQuery) && <button type="button" onKeyDown={dismissContentsPasteWarning} onClick={() => {
                                composingContentsQuery.current = false;
                                setContentsQueryDraft(null);
                                updateContentsQuery('');
                                setContentsPasteTooLong(false);
                                contentsSearchInput.current?.focus({ preventScroll: true });
                            }}>Clear search</button>}
                        </div>
                        {pausedContentsQuery && !(contentsQueryDraft ?? contentsQuery) && <button type="button"
                            className="min-h-11 w-fit max-w-full break-words px-2 text-start underline focus-visible:outline focus-visible:outline-2"
                            onClick={() => {
                                setContentsPasteTooLong(false);
                                updateContentsQuery(pausedContentsQuery);
                                contentsSearchInput.current?.focus({ preventScroll: true });
                            }}>Restore chapter search: <bdi dir="auto">“{pausedContentsQuery}”</bdi></button>}
                        {contentsPasteTooLong && <p id="reader-toc-paste-limit" role="status">Nothing was pasted. Chapter search supports up to {contentsQueryLimit.toLocaleString()} characters.</p>}
                        {canFilterUnreleased && <button type="button" aria-pressed={onlyReleased} className="mt-1 rounded-md border border-[var(--reader-line)] px-3 aria-pressed:border-[var(--reader-accent)] aria-pressed:font-bold" onClick={() => { setRevealedContentsChapter(null); setReleasedContentsBook(onlyReleased ? null : book.id); }}>{onlyReleased && <span aria-hidden="true">✓ </span>}Released only</button>}
                        {showCurrentException && entries.some(({ index }) => index === currentChapterIndex) && <p role="status">Showing your current chapter. Other unreleased chapters are still hidden.</p>}
                        <span id="reader-toc-search-shortcut" className="sr-only">{!query ? 'Press Down Arrow to focus the first available chapter.'
                            : hasAvailableChapter ? 'Press Enter or Down Arrow to focus the first available chapter in these results.'
                            : 'Press Enter or Down Arrow to go to the search result message.'}</span>
                        {query && <p id="reader-toc-search-result" tabIndex={-1} role="status" className="rounded-sm [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{entries.length === 0 ? hiddenUnknownReleases ? <>No confirmed released chapters match <bdi dir="auto">“{contentsQuery.trim()}”</bdi>.</> : hiddenUnreleasedMatches ? <>Only unreleased chapters match <bdi dir="auto">“{contentsQuery.trim()}”</bdi>.</> : missingExplicitOrdinal && Number.isSafeInteger(chapterNumber) ? `Chapter ${chapterNumber.toLocaleString()} isn’t in this list. Try searching by title.` : <>{book.chapterRosterIncomplete ? 'No matches in the chapters shown for' : 'No chapters match'} <bdi dir="auto">“{contentsQuery.trim()}”</bdi>.</> : `${entries.length.toLocaleString()} ${entries.length === 1 ? 'matching chapter' : 'matching chapters'}${hiddenMatchCount > 0 ? ' shown' : ''}`}
                            {entries.length > 0 && hiddenMatchCount > 0 && ` · ${hiddenMatchCount.toLocaleString()} hidden by Released only`}
                            {unreleasedMatches > 0 && (entries.length === 1 ? ' · Not released yet' : ` · ${unreleasedMatches.toLocaleString()} not released yet`)}
                            {unknownReleaseMatches > 0 && (entries.length === 1 ? ' · Release status unavailable' : ` · ${unknownReleaseMatches.toLocaleString()} with release status unavailable`)}</p>}
                        {hiddenMatchCount > 0 && <button type="button" onClick={event => {
                            setReleasedContentsBook(null);
                            if (event.detail === 0) {
                                const search = contentsSearchInput.current;
                                search?.focus({ preventScroll: true });
                                requestAnimationFrame(() => {
                                    if (search && document.activeElement === search) search.scrollIntoView({ block: 'center', behavior: 'instant' });
                                });
                            }
                        }}>{!hiddenUnreleasedMatches || hiddenUnknownReleases ? 'Show all matching chapters' : 'Show unreleased matches'}</button>}
                        {query && !hasAvailableChapter && hiddenMatchCount === 0 && <button type="button" onClick={() => {
                            contentsSearchInput.current?.focus();
                        }}>Edit chapter search</button>}
                    </div>}
                    {currentUser && knownOverall && <>
                        <p className="px-6 pb-2 text-sm text-[var(--reader-copy)]">Overall reading progress: {new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(overall / 100)}</p>
                        <div className="reader-toc-overall" role="progressbar" aria-label="Overall reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={overall}><span style={{ width: `${overall}%` }} /></div>
                    </>}
                    {currentUser && (book.chapterRosterIncomplete || (readingProgress && !knownOverall)) && <p className="px-6 pb-2 text-sm text-[var(--reader-copy)]">{book.chapterRosterIncomplete ? 'Overall reading progress can’t be confirmed from this chapter list.'
                        : staleCompleteTotal ? 'Overall progress unconfirmed. Some released chapters aren’t marked finished.' : 'Overall progress unavailable'}</p>}
                    </div>}
                    <span id="reader-contents-keyboard-hint" className="sr-only">On a chapter link, Up and Down move between available chapters. Home and End move to the first or last.</span>
                    <ul id="reader-contents-chapter-list" aria-describedby="reader-contents-keyboard-hint" className="reader-toc-list" onKeyDown={handleChapterListKeys}>
                        {entries.map(({chapter: chap, index}) => {
                            const recordedProgress = readingProgress?.chapters?.[chap.id]?.progress;
                            const validatedProgress = knownChapterProgress(recordedProgress);
                            const chapterProgress = validatedProgress ?? 0;
                            const chapterOffset = readingProgress?.chapters?.[chap.id]?.scrollPosition;
                            const hasSavedPlace = (validatedProgress === 0 || recordedProgress == null) && typeof chapterOffset === 'number'
                                && Number.isFinite(chapterOffset) && chapterOffset > 0;
                            const invalidProgress = readingProgress?.chapters?.[chap.id] != null && validatedProgress === null;
                            const completed = chap.status === 'published' && chapterProgress >= 90;
                            const released = chap.status === 'published';
                            const needsSignIn = index === currentChapterIndex ? chapterContent?.access === "AUTH_REQUIRED" : !currentUser && chap.accessLabel === "SIGN_IN";
                            const previewOnly = index === currentChapterIndex ? chapterContent?.access === "PREVIEW" : chap.accessLabel === "PREVIEW";
                            const accessUnconfirmed = index !== currentChapterIndex && readerAccessUnconfirmed(chap.accessLabel);
                            const hasInconsistentTally = Boolean(currentUser && (chap.isLiked === true || (chap.isLiked as unknown) === 'true') && chap.likesCount === 0);
                            const likesLabel = !released ? '' : hasInconsistentTally ? ' · Like count unavailable'
                                : Number.isSafeInteger(chap.likesCount) && chap.likesCount >= 0
                                    ? ` · ${chap.likesCount.toLocaleString()} ${chap.likesCount === 1 ? 'like' : 'likes'}` : '';
                            const chapterWords = readWordCount(chap.wordCount);
                            const currentPreview = previewOnly && index === currentChapterIndex && chapterContent?.chapterId === chap.id;
                            const timeLabel = !released ? '' : currentPreview
                                ? ` · ${displayedMinutes === null ? 'Preview time unavailable' : readingEstimateLabel}`
                                : chapterWords !== null && chapterWords > 0
                                    ? ` · ${readerMinuteLabel(chapterWords)}${previewOnly || needsSignIn ? ' for full chapter' : ''}`
                                    : '';

                            const item = {
                                className: `reader-toc-item ${index === currentChapterIndex ? 'reader-toc-item-active' : ''} ${completed ? 'reader-toc-item-completed' : ''} ${!released || needsSignIn ? 'reader-toc-item-locked' : ''}`,
                                'data-contents-chapter-id': chap.id,
                                'aria-current': index === currentChapterIndex ? 'page' as const : undefined,
                                'data-dialog-focus': !contentsReturnedFromBible && index === currentChapterIndex && released ? true : undefined,
                            };
                            const ordinal = book.chapterRosterIncomplete ? null : chapterOrdinal.format(index + 1);
                            const label = <>
                                    <span className="reader-toc-number" aria-hidden="true">{completed ? '✓' : index === currentChapterIndex ? '•' : ordinal === null ? '—' : (index + 1).toLocaleString()}</span>
                                    <span className="reader-toc-title"><span className="reader-toc-kicker">{ordinal === null ? "Chapter number unavailable" : `Chapter ${ordinal}`}</span><strong dir="auto">{readerContentsTitle(chap)}</strong><small>{chap.status === 'published' && accessUnconfirmed && 'Access unconfirmed · '}{chap.status !== 'published' ? releaseStatusUnknown(chap.status) ? 'Release status unavailable' : 'Not released' : needsSignIn ? index === currentChapterIndex ? 'Sign in to read · You’re here' : 'Sign in to read' : previewOnly ? index === currentChapterIndex ? 'Preview · You’re here' : 'Preview' : index === currentChapterIndex ? (isEmptyFullChapter ? "You’re here · Chapter text unavailable" : `Continue here · ${displayScrollPercent} read`) : completed ? 'Finished' : chapterProgress > 0 ? chapterProgress < 1 ? `Less than ${onePercent} read` : chapterProgress >= 89.5 ? `More than ${scrollPercentFormat.format(.89)} read` : `${scrollPercentFormat.format(chapterProgress / 100)} read` : !currentUser ? 'Progress not tracked' : savedProgressChecking ? 'Checking saved progress…' : savedProgressUnavailable ? 'Saved progress unknown' : hasSavedPlace ? 'Saved place in this chapter' : invalidProgress ? 'Saved progress unknown' : 'Unread'}{likesLabel}{timeLabel}</small></span>
                                    <ChevronRightIcon className="w-4 h-4" />
                            </>;
                            const isCurrentUnreleased = !released && index === currentChapterIndex;
                            const unavailableStatus = releaseStatusUnknown(chap.status) ? 'Release status unavailable' : 'Not released';
                            return <li key={chap.id} data-reader-current-row={isCurrentUnreleased || undefined}
                                tabIndex={isCurrentUnreleased ? -1 : undefined}
                                aria-label={isCurrentUnreleased ? `Current chapter${ordinal === null ? '' : ` ${ordinal}`}: ${readerContentsTitle(chap)}. ${unavailableStatus}.` : undefined}
                                className={isCurrentUnreleased ? 'rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]' : undefined}>{released ? (
                                <a {...item} href={readerChapterPath(book.id, chap.id)} onClick={event => {
                                    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
                                    event.preventDefault();
                                    openChapterFromContents(index, event.detail === 0);
                                    setIsTocVisible(false);
                                }}>{label}</a>
                            ) : <button {...item} type="button" disabled>{label}</button>}</li>;
                        })}
                    </ul>
                    <div className="reader-toc-actions">
                    <button className="ww-bible-guide-action" data-dialog-focus={contentsReturnedFromBible || undefined} onClick={() => {
                        contentsListPlace.current = contentsDialogRef.current?.querySelector<HTMLElement>('.reader-toc-list')?.scrollTop ?? 0;
                        setIsTocVisible(false);
                        requestAnimationFrame(() => setIsStoryBibleOpen(true));
                    }}>Open Story Bible</button>
                    <button className="reader-toc-return" onClick={closeContents}>{book.chapterRosterIncomplete ? "Return to current chapter" : `Return to chapter ${(currentChapterIndex + 1).toLocaleString()}`}</button>
                    </div>
                </div>
            </div>
        );
    }

    useEffect(() => {
        setIsPassageToolsOpen(false); setPassageIndex(null); setFailedCrossChapterPassage(null); setViewingCharacter(null); setIsStoryBibleOpen(false);
        setIsCommentDrawerOpen(false); setActiveParagraphIndex(null); setDiscussionOriginPassage(null);
        setRevealedCommentIndex(null);
        missingManuscriptOrigin.current = null;
        setMissingManuscriptFragment(null);
    }, [book?.id, selectedChapterId, currentUser?.id]);
    useEffect(() => {
        if (!book || !selectedChapterId) return;
        let active = true;
        api.getCharactersByBookId(book.id, selectedChapterId).then(items => {
            if (active) {
                if (!Array.isArray(items)) throw new Error('The character guide was unreadable.');
                const retry = characterRetryTrigger.current;
                if (retry?.context === characterContext) {
                    characterRetryTrigger.current = null;
                    if (document.activeElement === retry.button) recoveredCharacterFocus.current = characterContext;
                }
                const readable = items.filter(item => item && typeof item.id === 'string' && item.id.trim() && typeof item.name === 'string' && item.name.trim()
                    && (!item.bookId || item.bookId === book.id));
                if (items.length && !readable.length) throw new Error('The character guide was unreadable.');
                const knownNames = new Map<string, string>();
                const conflictingIds = new Set<string>();
                for (const character of readable) {
                    const previousName = knownNames.get(character.id);
                    if (previousName && previousName !== character.name.trim()) conflictingIds.add(character.id);
                    knownNames.set(character.id, character.name.trim());
                }
                const scoped = readable.filter(character => !conflictingIds.has(character.id)).map(character => character.bookId ? character : { ...character, bookId: book.id });
                setCharacterSnapshot({ context: characterContext, items: scoped, incomplete: scoped.length < items.length });
                setCharacterLoadIssue(null);
            }
        }).catch(() => {
            if (active) {
                if (characterRetryTrigger.current?.context === characterContext) characterRetryTrigger.current = null;
                setCharacterSnapshot(current => current?.context === characterContext ? null : current);
                setCharacterLoadIssue({ context: characterContext, retrying: false });
            }
        });
        return () => { active = false; };
    }, [book?.id, selectedChapterId, characterContext, characterLoadAttempt]);
    useEffect(() => {
        if (chapterContent?.access !== 'FULL' || !isCurrentHistoryTraversal() || isDisclaimerOpen || currentUser
            || (disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted')) return;
        const state = readHistoryState();
        const saved = state.wordWeftReaderSavePlaceSignInReturn;
        if (!saved || saved.entry !== state.wordWeftEntryId || saved.path !== routePath()
            || saved.bookId !== bookId || saved.chapterId !== chapterContent.chapterId) return;
        const target = savePlaceSignIn.current;
        if (!target) return;
        const frame = requestAnimationFrame(() => {
            if (!target.isConnected) return;
            updateHistoryState({ wordWeftReaderSavePlaceSignInReturn: undefined });
            const active = document.activeElement;
            if (active && active !== document.body && active !== chapterHeadingRef.current && active.id !== 'main-content') return;
            if (historyReadingPlace.current) historyReadingPlace.current.handled = true;
            target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            if (bounds.top < 70 || bounds.bottom > (window.visualViewport?.height ?? window.innerHeight) - 76)
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [bookId, chapterContent?.chapterId, chapterContent?.access, currentUser, isDisclaimerOpen, disclaimerRequired, disclaimerKey]);
    useEffect(() => {
        if (chapterContent?.access !== 'FULL' || !isCurrentHistoryTraversal() || isDisclaimerOpen
            || (disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted')) return;
        const state = readHistoryState();
        const saved = state.wordWeftReaderDiscussionAuthorReturn;
        if (!saved || saved.entry !== state.wordWeftEntryId || saved.path !== routePath()
            || saved.bookId !== bookId || saved.chapterId !== chapterContent.chapterId) return;
        updateHistoryState({ wordWeftReaderDiscussionAuthorReturn: undefined });
        if (typeof saved.commentId !== 'string' || typeof saved.href !== 'string'
            || (saved.scope !== 'all' && saved.scope !== 'chapter' && saved.scope !== 'passage')) return;
        const active = document.activeElement;
        if (active && active !== document.body && active !== chapterHeadingRef.current && active.id !== 'main-content') return;
        const origin = Number.isSafeInteger(saved.origin) && saved.origin >= 0 ? saved.origin : null;
        readerEntryQueryRef.current = null;
        setDiscussionReturnedAuthorHref(saved.keyboard === false ? null : saved.href);
        setDiscussionCommentId(saved.commentId);
        setDiscussionScope(saved.scope);
        setActiveParagraphIndex(saved.scope === 'passage' ? origin : null);
        setDiscussionOriginPassage(origin);
        setIsCommentDrawerOpen(true);
    }, [bookId, chapterContent?.chapterId, chapterContent?.access, isDisclaimerOpen, disclaimerRequired, disclaimerKey]);
    useEffect(() => {
        if (!chapterContent || chapterContent.access === 'AUTH_REQUIRED' || isDisclaimerOpen
            || (disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted')) return;
        const query = readerEntryQueryRef.current;
        if (!query) return;
        if (chapterContent.access === 'PREVIEW') {
            // A guest can follow a public passage only when it exists in the
            // delivered preview. Keep the link reference for sign-in to resume.
            const value = query.get('paragraph');
            const index = Number(value);
            if (query.get('discussion') === 'all' || value === null) return;
            if (!/^\d+$/.test(value) || !Number.isSafeInteger(index)) {
                setReaderActionError({ message: 'This passage link is incomplete or invalid.', chapterId: chapterContent.chapterId });
                return;
            }
            const timer = window.setTimeout(() => {
                if (index >= getParagraphs().length) {
                    setReaderActionError({ message: 'This linked passage isn’t in the available preview.', chapterId: chapterContent.chapterId });
                    return;
                }
                const active = document.activeElement;
                if (active === document.body || active === chapterHeadingRef.current) scrollToParagraph(index, undefined, { openDisclosures: true });
            }, 180);
            return () => window.clearTimeout(timer);
        }
        if (query.get('discussion') === 'all') {
            linkedDiscussionChapter.current = chapterContent.chapterId;
            const comment = query.get('comment');
            setDiscussionCommentId(comment);
            setDiscussionScope('all');
            setActiveParagraphIndex(null);
            setDiscussionOriginPassage(null);
            setIsCommentDrawerOpen(true);
            // The targeted thread owns focus; don't redirect it behind the drawer to the passage.
            if (comment) { readerEntryQueryRef.current = null; return; }
        }
        const requested = query.get('paragraph');
        if (requested !== null) {
            const index = Number(requested);
            if (!/^\d+$/.test(requested) || !Number.isSafeInteger(index)) {
                setReaderActionError({ message: 'This passage link is incomplete or invalid.', chapterId: chapterContent.chapterId });
                // An unusable link should not block the normal saved reading position.
                setResumedChapterId(current => current === chapterContent.chapterId ? null : current);
                readerEntryQueryRef.current = null;
                return;
            }
            const timer = window.setTimeout(() => {
                if (index >= getParagraphs().length) {
                    setReaderActionError({ message: 'This passage is no longer available.', chapterId: chapterContent.chapterId });
                    setResumedChapterId(current => current === chapterContent.chapterId ? null : current);
                    return;
                }
                // A slow chapter can arrive after the reader has already chosen a control.
                // Leave both focus and scroll in their hands in that case.
                const active = document.activeElement;
                if (active !== document.body && active !== chapterHeadingRef.current) return;
                scrollToParagraph(index, undefined, { openDisclosures: true });
            }, 180);
            readerEntryQueryRef.current = null;
            return () => window.clearTimeout(timer);
        }
        readerEntryQueryRef.current = null;
    }, [chapterContent?.chapterId, chapterContent?.access, isDisclaimerOpen, disclaimerRequired, disclaimerKey]);
    useEffect(() => {
        const jump = pendingPassageRef.current;
        if (!jump) return;
        const pending = jump.bookmark;
        if (jump.userId !== currentUser?.id || pending.bookId !== bookId
            || (chapterContent?.chapterId && pending.chapterId !== chapterContent.chapterId)) {
            pendingPassageRef.current = null;
            return;
        }
        if (!chapterContent || isChapterLoading || chapterContent.access !== 'FULL'
            || isDisclaimerOpen || (disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted')) return;
        const timer = window.setTimeout(() => {
            pendingPassageRef.current = null;
            // If the reader has moved to another control, leave their focus and scroll alone.
            const active = document.activeElement;
            if (active !== document.body && active !== chapterHeadingRef.current) return;
            const index = resolvePassageIndex(getParagraphs(), pending.paragraphIndex, pending.quote);
            if (index === null) {
                setFailedCrossChapterPassage(pending.id);
                setIsPassageToolsOpen(true);
                return;
            }
            scrollToParagraph(index, undefined, { openDisclosures: true }); setResumeAnnouncement(`Returned to saved passage ${index + 1}.`);
        }, 180);
        return () => window.clearTimeout(timer);
    }, [bookId, currentUser?.id, chapterContent?.chapterId, chapterContent?.access, isChapterLoading, isDisclaimerOpen, disclaimerRequired, disclaimerKey]);

    useEffect(() => {
        if (!keyboardChapterTarget.current || isChapterLoading || isLoading || keyboardChapterTarget.current !== chapterContent?.chapterId) return;
        keyboardChapterTarget.current = null;
        const keepBackFocus = retryBackFocus.current === chapterContent?.chapterId;
        retryBackFocus.current = null;
        if (keyboardAccessCheckChapter.current === chapterContent?.chapterId) {
            keyboardAccessCheckChapter.current = null;
            const target = accessCheckButton.current;
            if (chapterContent?.access !== 'FULL' && target) {
                const active = document.activeElement;
                if (active === document.body || active?.id === 'main-content' || active === target) {
                    target.focus({ preventScroll: true });
                    const bounds = target.getBoundingClientRect();
                    if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
                        target.scrollIntoView({ block: 'center', behavior: 'instant' });
                    }
                }
                return;
            }
        }
        if (!disclaimerRequired || readOptionalSessionValue(disclaimerKey) === 'accepted') {
            const receipt = recheckedEmptyContent ? emptyRetryNotice.current : null;
            if (receipt) {
                if (document.activeElement === document.body || document.activeElement === chapterHeadingRef.current) {
                    receipt.focus({ preventScroll: true });
                    revealReaderBlock(receipt);
                }
                return;
            }
            const back = keepBackFocus ? readerHeaderBackLink.current : null;
            if (back?.getClientRects().length && getComputedStyle(back).visibility === 'visible') back.focus({ preventScroll: true });
            else focusChapterHeading();
        }
    }, [chapterContent?.chapterId, chapterContent?.access, isChapterLoading, isLoading, disclaimerRequired, disclaimerKey, focusChapterHeading, recheckedEmptyContent]);

    useLayoutEffect(() => {
        if (!isLoading && !isChapterLoading && retryableChapter?.bookId === book?.id && retryableChapter?.chapterId === keyboardChapterTarget.current
            && document.activeElement === document.body) {
            chapterRetryButton.current?.focus();
        }
    }, [book?.id, isLoading, isChapterLoading, retryableChapter]);

    useLayoutEffect(() => {
        if (!isLoading && !isChapterLoading && unavailableChapter?.bookId === book?.id
            && unavailableChapter?.chapterId === keyboardChapterTarget.current) {
            keyboardChapterTarget.current = null;
            if (document.activeElement === document.body) unavailableChapterHeading.current?.focus();
        }
    }, [book?.id, isLoading, isChapterLoading, unavailableChapter]);

    useLayoutEffect(() => {
        if (isLoading || isChapterLoading || !restrictedChapterId || restrictedChapterId !== keyboardChapterTarget.current) return;
        keyboardChapterTarget.current = null;
        if (document.activeElement === document.body) restrictedChapterHeading.current?.focus();
    }, [isLoading, isChapterLoading, restrictedChapterId]);

    useLayoutEffect(() => {
        if (!isLoading && !book && bookEntryFailure?.bookId === bookId && bookEntryFailure.retryable
            && bookRetryFocus.current === bookId && document.activeElement === document.body) {
            bookRetryButton.current?.focus();
        }
    }, [book, bookId, bookEntryFailure, isLoading]);

    const rawChapterLike: unknown = chapter?.isLiked;
    const chapterIsLiked = rawChapterLike === true || rawChapterLike === 'true';
    const chapterLikeTallyUnconfirmed = Boolean(currentUser && chapterIsLiked && chapter?.likesCount === 0);
    const showChapterRetry = !chapterContent && !!book && !!chapter && retryableChapter?.bookId === book.id && retryableChapter?.chapterId === chapter.id;
    const showBookRetry = !book && bookEntryFailure?.bookId === bookId && bookEntryFailure.retryable;
    useLayoutEffect(() => {
        if (document.activeElement !== document.body) return;
        const heading = missingChapterHeading.current ?? unavailableChapterHeading.current ?? restrictedChapterHeading.current
            ?? unclassifiedChapterHeading.current ?? chapterRetryHeading.current
            ?? (!isLoading ? storyEntryErrorHeading.current : null);
        heading?.focus();
    }, [book?.id, chapter?.id, isLoading, isChapterLoading, chapterContent, showChapterRetry, restrictedChapterId, unavailableChapter, bookEntryFailure]);
    const restoringMissingRoster = !!book?.chapterRosterIncomplete && book.id === bookId && !!chapterId && !chapter;
    if ((isLoading && !showBookRetry && !restoringMissingRoster) || (isChapterLoading && !showChapterRetry)) return <ReaderPlaceholder theme={contentTheme} width={readerWidth} fontSize={fontSize} lineHeight={lineHeight} focusMode={isFocusMode} title={chapterDisplayTitle || undefined} loadingStory={!book} />;
    if (book && !chapter && chapterId) return (
        <div className={`reader-surface-content reader-experience reader-v2 min-h-screen flex items-center justify-center px-6 ${contentThemeClasses[contentTheme]}`}>
            <section className="reader-sign-in-gate w-full max-w-xl" aria-labelledby="missing-chapter-heading" aria-describedby="missing-chapter-explanation">
                <p className="reader-sign-in-gate-kicker [overflow-wrap:anywhere]">{storyDisplayTitle}</p>
                <h1 id="missing-chapter-heading" ref={missingChapterHeading} tabIndex={-1} className="focus:outline focus:outline-2 focus:outline-offset-4 focus:outline-[var(--reader-accent)]">{book.chapterRosterIncomplete ? 'Couldn’t find this chapter yet' : 'This chapter isn’t available'}</h1>
                <p id="missing-chapter-explanation" role="status">{isLoading && restoringMissingRoster
                    ? 'Loading the chapter list again. You can still go back to the story.'
                    : book.chapterRosterIncomplete
                    ? 'The full chapter list didn’t load. Try loading it again to look for this chapter.'
                    : 'This chapter isn’t listed for this story. The story page shows the chapters you can open.'}</p>
                <div className="reader-sign-in-gate-actions">
                    {book.chapterRosterIncomplete && <button type="button" aria-busy={isLoading || undefined} aria-disabled={isLoading || undefined} aria-describedby="missing-chapter-explanation" className="reader-sign-in-primary inline-flex min-h-11 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:opacity-60" onClick={event => {
                        if (isLoading) return;
                        bookRetryFocus.current = event.detail === 0 ? bookId : null;
                        retryBackFocus.current = null;
                        setIsLoading(true);
                        setBookEntryAttempt(value => value + 1);
                    }}>{isLoading ? 'Retrying chapter list…' : 'Retry chapter list'}</button>}
                    <a href={`/book/${encodeURIComponent(book.id)}`} className="reader-sign-in-primary inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 font-semibold"
                        onFocus={() => { if (isLoading && restoringMissingRoster && chapterId) retryBackFocus.current = chapterId; }}
                        onBlur={event => {
                            if (retryBackFocus.current === chapterId && event.relatedTarget instanceof HTMLElement && event.relatedTarget !== document.body) retryBackFocus.current = null;
                        }}
                        onClick={followStoryReturn}>Back to story</a>
                </div>
            </section>
        </div>
    );
    if (!book) {
        const canRetry = bookEntryFailure?.bookId === bookId && bookEntryFailure.retryable;
        return <div className={`reader-surface-content reader-experience reader-v2 min-h-screen flex items-center justify-center px-6 ${contentThemeClasses[contentTheme]}`}>
            <section className="reader-sign-in-gate w-full max-w-xl" aria-labelledby="reader-book-entry-status">
                <h1 id="reader-book-entry-status" ref={storyEntryErrorHeading} tabIndex={-1}>{canRetry ? 'This story couldn’t load' : 'This story isn’t available'}</h1>
                <p id="reader-story-retry-state" role="status">{canRetry && isLoading ? 'Loading this story again. You can still browse other stories.' : canRetry ? 'Try loading the story again without losing this chapter’s address.' : 'Check the link, or browse for another story.'}</p>
                <div className="reader-sign-in-gate-actions">
                    {canRetry && <button type="button" ref={bookRetryButton} aria-busy={isLoading || undefined} aria-disabled={isLoading || undefined} aria-describedby="reader-story-retry-state" className="reader-sign-in-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                        if (isLoading) return;
                        setIsLoading(true);
                        bookRetryFocus.current = event.detail === 0 ? bookId : null;
                        setBookEntryAttempt(value => value + 1);
                    }}>{isLoading ? 'Retrying story…' : 'Retry story'}</button>}
                    <a href="/category" className="reader-sign-in-preview-link inline-flex min-h-11 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Browse stories</a>
                </div>
            </section>
        </div>;
    }
    if (!chapter) return (
        <div className={`reader-surface-content reader-experience reader-v2 min-h-screen flex items-center justify-center px-6 ${contentThemeClasses[contentTheme]}`}>
            <section className="reader-sign-in-gate w-full max-w-xl" aria-labelledby="missing-chapter-heading">
                <p className="reader-sign-in-gate-kicker [overflow-wrap:anywhere]" dir="auto">{storyDisplayTitle}</p>
                <h1 id="missing-chapter-heading" ref={missingChapterHeading} tabIndex={-1}>There’s no chapter to open here</h1>
                <p>Visit the story page to see any chapters that are available.</p>
                <div className="reader-sign-in-gate-actions">
                    <a className="reader-sign-in-primary inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" href={`/book/${encodeURIComponent(book.id)}`}>Back to story</a>
                </div>
            </section>
        </div>
    );
    if (!chapterContent && restrictedChapterId === chapter.id) return (
        <div className={`reader-surface-content reader-experience reader-v2 min-h-screen flex items-center justify-center px-6 ${contentThemeClasses[contentTheme]}`}>
            <section className="reader-sign-in-gate w-full max-w-xl" aria-labelledby="restricted-chapter-title" aria-describedby="restricted-chapter-explanation" key="restricted-chapter">
                <p className="reader-sign-in-gate-kicker [overflow-wrap:anywhere]"><bdi dir="auto">{storyDisplayTitle}</bdi> · <bdi dir="auto">{chapterDisplayTitle}</bdi></p>
                <h1 id="restricted-chapter-title" ref={restrictedChapterHeading} tabIndex={-1} className="rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">This chapter isn’t available to you</h1>
                <p id="restricted-chapter-explanation" role="alert">This chapter has a content restriction. Access depends on your age eligibility and reading preferences.</p>
                <div className="reader-sign-in-gate-actions">
                    <a href={`/book/${encodeURIComponent(book.id)}`} className="reader-sign-in-primary inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                        event.preventDefault();
                        handleReturnToStory(event.detail === 0 && document.activeElement === event.currentTarget);
                    }}>Back to story</a>
                </div>
            </section>
        </div>
    );
    if (showChapterRetry) return (
        <div className={`reader-surface-content reader-experience reader-v2 min-h-screen flex items-center justify-center px-6 ${contentThemeClasses[contentTheme]}`}>
            <section className="reader-sign-in-gate w-full max-w-xl" aria-labelledby="retry-chapter-title">
                <p id="reader-retry-chapter-context" className="reader-sign-in-gate-kicker [overflow-wrap:anywhere]"><bdi dir="auto">{storyDisplayTitle}</bdi> · <bdi dir="auto">{chapterDisplayTitle}</bdi></p>
                <h1 id="retry-chapter-title" ref={chapterRetryHeading} tabIndex={-1}>This chapter couldn’t load</h1>
                <p id="reader-retry-state" role="status">{isChapterLoading ? 'Loading this chapter again. You can still go back to the story.' : 'Try loading this chapter again, or go back to the story.'}</p>
                <div className="reader-sign-in-gate-actions">
                    <button type="button" ref={chapterRetryButton} aria-describedby="reader-retry-chapter-context reader-retry-state" aria-busy={isChapterLoading || undefined} aria-disabled={isChapterLoading || undefined} className="reader-sign-in-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                        if (isChapterLoading) return;
                        keyboardChapterTarget.current = event.detail === 0 ? chapter.id : null;
                        retryBackFocus.current = null;
                        setIsChapterLoading(true);
                        setChapterContentAttempt(value => value + 1);
                    }}>{isChapterLoading ? 'Retrying chapter…' : 'Retry chapter'}</button>
                    <a href={`/book/${encodeURIComponent(book.id)}`} className="reader-sign-in-preview-link inline-flex items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        onFocus={() => { if (isChapterLoading) retryBackFocus.current = chapter.id; }}
                        onBlur={event => { if (event.relatedTarget instanceof HTMLElement && event.relatedTarget !== document.body) retryBackFocus.current = null; }}
                        onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                        event.preventDefault();
                        returnToStory(book.id);
                    }}>Back to story</a>
                </div>
            </section>
        </div>
    );
    if (!chapterContent && unavailableChapter?.bookId === book.id && unavailableChapter.chapterId === chapter.id) return (
        <div className={`reader-surface-content reader-experience reader-v2 min-h-screen flex items-center justify-center px-6 ${contentThemeClasses[contentTheme]}`}>
            <section className="reader-sign-in-gate w-full max-w-xl" aria-labelledby="unavailable-chapter-title">
                <p className="reader-sign-in-gate-kicker [overflow-wrap:anywhere]"><bdi dir="auto">{storyDisplayTitle}</bdi> · <bdi dir="auto">{chapterDisplayTitle}</bdi></p>
                <h1 id="unavailable-chapter-title" ref={unavailableChapterHeading} tabIndex={-1} className="rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">This chapter is no longer available</h1>
                <p>It may have moved or been unpublished. You can still open the story and check its released chapters.</p>
                <div className="reader-sign-in-gate-actions">
                    <a className="reader-sign-in-primary inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" href={`/book/${encodeURIComponent(book.id)}`} onClick={followStoryReturn}>Back to story</a>
                </div>
            </section>
        </div>
    );
    if (!chapterContent) return (
        <div className={`reader-surface-content reader-experience reader-v2 min-h-screen flex items-center justify-center px-6 ${contentThemeClasses[contentTheme]}`}>
            <section className="reader-sign-in-gate w-full max-w-xl" aria-labelledby="reader-unclassified-chapter-title" aria-describedby="reader-unclassified-chapter-help">
                <p className="reader-sign-in-gate-kicker [overflow-wrap:anywhere]"><bdi dir="auto">{storyDisplayTitle}</bdi> · <bdi dir="auto">{chapterDisplayTitle}</bdi></p>
                <h1 id="reader-unclassified-chapter-title" ref={unclassifiedChapterHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">This chapter couldn’t open</h1>
                <p id="reader-unclassified-chapter-help">You can return to the story and choose another chapter.</p>
                <a href={`/book/${encodeURIComponent(book.id)}`} className="reader-sign-in-primary inline-flex min-h-11 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Back to story</a>
            </section>
        </div>
    );

    const releasedChapters = book.chapters.filter(item => item.status === 'published');
    const canShareChapterLink = chapter.status === 'published';
    const readerShareLabel = canShareChapterLink ? 'Share chapter' : 'Share story';
    const releasedPosition = releasedChapters.findIndex(item => item.id === chapter.id);
    const labeledPreview = releasedChapters.find(item => item.id !== chapter.id && item.accessLabel === 'PREVIEW');
    const openChapter = releasedChapters.find(item => item.id !== chapter.id && item.accessLabel === 'FULL');
    // Prefer known access. With legacy labels, offer to check a different
    // released chapter without promising that it can be read.
    const unverifiedChapter = releasedChapters.find(item => item.id !== chapter.id && item.accessLabel == null);
    const alternateChapter = openChapter ?? labeledPreview ?? unverifiedChapter;
    const alternateChapterIndex = alternateChapter && alternateChapter.id !== chapter.id
        ? book.chapters.findIndex(item => item.id === alternateChapter.id) : -1;
    const dockChapterPosition = releasedPosition < 0 ? currentChapterIndex + 1 : releasedPosition + 1;
    const dockChapterTotal = releasedPosition < 0 ? book.chapters.length : releasedChapters.length;
    const dockChapterPositionLabel = dockChapterPosition.toLocaleString(undefined, { useGrouping: false });
    const dockChapterTotalLabel = dockChapterTotal.toLocaleString(undefined, { useGrouping: false });
    // The story page and the contents use the manuscript number, even when earlier chapters are not public.
    const dockNumberDiffers = releasedPosition >= 0 && releasedPosition !== currentChapterIndex;
    const dockManuscriptNumber = (currentChapterIndex + 1).toLocaleString(undefined, { useGrouping: false });
    const currentReleaseUnconfirmed = releasedPosition < 0 && chapter.status !== 'draft' && chapter.status !== 'scheduled';
    const dockChapterLabel = currentReleaseUnconfirmed ? 'Outline chapter' : releasedPosition < 0 ? 'Manuscript chapter' : 'Released chapter';
    const isChapterReleaseUnknown = (item: Chapter) => item.status !== 'draft' && item.status !== 'scheduled' && item.status !== 'published';
    const releaseTallyUnconfirmed = book.chapters.some(isChapterReleaseUnknown);
    const dockReleaseTotalUnconfirmed = releasedPosition >= 0 && releaseTallyUnconfirmed;
    const dockHidesTotal = dockNumberDiffers || book.chapterRosterIncomplete || dockReleaseTotalUnconfirmed;
    const dockVisiblePosition = book.chapterRosterIncomplete ? 'Reading' : dockNumberDiffers || dockReleaseTotalUnconfirmed ? `Ch. ${dockManuscriptNumber}` : dockChapterPositionLabel;
    const dockReadingLabel = book.chapterRosterIncomplete ? 'Chapter progress; full chapter list unavailable'
        : dockReleaseTotalUnconfirmed ? `Chapter ${dockManuscriptNumber}; released chapter total unavailable`
        : `${dockNumberDiffers ? `Chapter ${dockManuscriptNumber}; released chapter` : dockChapterLabel} ${dockChapterPositionLabel} of ${dockChapterTotalLabel}`;
    const dockPreviewLabel = book.chapterRosterIncomplete ? 'Chapter preview; full chapter list unavailable'
        : dockReleaseTotalUnconfirmed ? `Preview of chapter ${dockManuscriptNumber}; released chapter total unavailable`
        : dockNumberDiffers ? `Preview of chapter ${dockManuscriptNumber}; released chapter ${dockChapterPositionLabel} of ${dockChapterTotalLabel}`
        : `Preview of chapter ${dockChapterPositionLabel} of ${dockChapterTotalLabel}`;
    let previousReleasedIndex = currentChapterIndex - 1;
    while (previousReleasedIndex >= 0 && book.chapters[previousReleasedIndex].status !== 'published') previousReleasedIndex--;
    const nextReleasedIndex = book.chapters.findIndex((item, index) => index > currentChapterIndex && item.status === 'published');
    const writerId = book.author?.id;
    const writerName = typeof book.author?.name === "string" ? decodeDisplayEntities(book.author.name).trim() : "";
    const followStatusAvailable = !currentUser || Array.isArray(currentUser.following);
    const activePreviewAccessStatus = previewAccessStatus?.bookId === book.id && previewAccessStatus?.chapterId === chapter.id
        && previewAccessStatus?.userId === currentUser?.id && previewAccessStatus?.attempt === chapterContentAttempt ? previewAccessStatus.phase : undefined;
    const retrySignedInChapterAccess = currentUser ? (keyboard: boolean) => {
        if (previewAccessRequest.current) return;
        if (chapterContent.access === 'PREVIEW' && !isEmptyPreview && chapterContent.bookId === book.id && chapterContent.chapterId === chapter.id) {
            const request = { bookId: book.id, chapterId: chapter.id, userId: currentUser.id, attempt: chapterContentAttempt + 1 };
            previewAccessRequest.current = request;
            setPreviewAccessStatus({ ...request, phase: 'checking' });
        }
        keyboardAccessCheckChapter.current = keyboard ? chapter.id : null;
        if (keyboard) keyboardChapterTarget.current = chapter.id;
        setChapterContentAttempt(attempt => attempt + 1);
    } : undefined;
    const nextAccess = book.chapters[nextReleasedIndex]?.accessLabel;
    const nextChapterRequiresSignIn = !currentUser && nextAccess === 'SIGN_IN';
    const nextChapterIsPreview = nextAccess === 'PREVIEW';
    const nextChapterAccessUnknown = readerAccessUnconfirmed(nextAccess);
    const nextSequenceUnconfirmed = nextReleasedIndex >= 0 && (book.chapterRosterIncomplete ||
        book.chapters.slice(currentChapterIndex + 1, nextReleasedIndex).some(isChapterReleaseUnknown));
    const previousSequenceUnconfirmed = previousReleasedIndex >= 0 && (book.chapterRosterIncomplete ||
        book.chapters.slice(previousReleasedIndex + 1, currentChapterIndex).some(isChapterReleaseUnknown));
    const chapterDestinationTitle = (index: number, unconfirmed: boolean) => knownChapterTitle(book.chapters[index]?.title)
        || (unconfirmed ? 'Untitled chapter' : `Chapter ${(index + 1).toLocaleString()}`);
    const nextChapterKind = nextSequenceUnconfirmed ? 'next listed chapter' : 'next chapter';
    const previousAccess = book.chapters[previousReleasedIndex]?.accessLabel;
    const previousChapterIsPreview = previousAccess === 'PREVIEW';
    const previousChapterRequiresSignIn = !currentUser && previousAccess === 'SIGN_IN';
    const previousChapterAccessUnknown = readerAccessUnconfirmed(previousAccess);
    const previousDockLabel = previousReleasedIndex < 0 ? 'Previous chapter' :
        `Previous ${previousSequenceUnconfirmed ? 'listed ' : ''}chapter${previousChapterIsPreview ? ' preview' : ''}: ${chapterDestinationTitle(previousReleasedIndex, previousSequenceUnconfirmed)}${previousChapterRequiresSignIn ? ' (sign-in required)' : previousChapterAccessUnknown ? ' (access unconfirmed)' : ''}`;
    const nextDockLabel = nextReleasedIndex < 0 ? 'Next chapter' : `Next ${nextSequenceUnconfirmed ? 'listed ' : ''}chapter${nextChapterIsPreview ? ' preview' : ''}: ${chapterDestinationTitle(nextReleasedIndex, nextSequenceUnconfirmed)}${nextChapterRequiresSignIn ? ' (sign-in required)' : nextChapterAccessUnknown ? ' (access unconfirmed)' : ''}`;
    const upcomingReleaseLabel = Number.isFinite(nextReleaseTime) && nextReleaseTime > releaseClock
        ? { iso: new Date(nextReleaseTime).toISOString(), display: new Date(nextReleaseTime).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset' }) }
        : null;
    const allReleasedRead = isReadingFinished(book.chapters, mergeReadingSnapshots(readingProgress, [{ chapterId: chapter.id, chapterIndex: currentChapterIndex, progress: Math.max(scrollProgress, observedProgressRef.current.get(chapter.id)?.progress ?? 0), scrollPosition: window.scrollY, timestamp: Date.now() }], book.chapters));
    const laterReleaseUnknown = nextReleasedIndex < 0 && (book.chapterRosterIncomplete || book.chapters.some((item, index) =>
        index > currentChapterIndex && item.status !== 'draft' && item.status !== 'scheduled' && item.status !== 'published'));
    const laterChapterScheduled = nextReleasedIndex < 0 && book.chapters.some((item, index) =>
        index > currentChapterIndex && item.status === 'scheduled');
    const earlierReleaseUnconfirmed = nextReleasedIndex < 0 && allReleasedRead &&
        book.chapters.slice(0, currentChapterIndex).some(isChapterReleaseUnknown);
    const listedReleaseNotice = 'A later chapter is listed as scheduled. Check the story for release details.';
    const endingStatus = typeof book.readingStatus === 'string' ? book.readingStatus.trim().toLowerCase() : '';
    const pastCalendarRelease = Number.isFinite(partialAnnouncementCutoff) && releaseClock >= partialAnnouncementCutoff;
    const calendarReleaseAnnouncement = releaseCalendarDate
        ? <>{pastCalendarRelease ? 'Past release announcement: ' : 'Next chapter announced for '}<time dateTime={releaseDayKey}>{releaseCalendarDate.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })}</time>. {floatingRelease ? 'Release time zone unavailable.' : 'No release time was provided.'}{pastCalendarRelease && ' Check the story for the latest release.'}</>
        : releaseMonthDate ? <>{pastCalendarRelease ? 'Past release announcement: ' : 'Next chapter announced for '}<time dateTime={releaseMonth}>{releaseMonthDate.toLocaleDateString(undefined, { year: 'numeric', month: 'long', timeZone: 'UTC' })}</time>. Release day and time unavailable.{pastCalendarRelease && ' Check the story for the latest release.'}</>
        : null;
    const releaseTimePassed = Number.isFinite(nextReleaseTime) && nextReleaseTime <= releaseClock;
    const completedReleaseUnconfirmed = endingStatus === 'completed' && hasReleaseAnnouncement
        && !Number.isFinite(nextReleaseTime) && !calendarReleaseAnnouncement && !laterChapterScheduled;
    const storyComplete = allReleasedRead && endingStatus === 'completed' && !earlierReleaseUnconfirmed && !laterReleaseUnknown && !laterChapterScheduled && !completedReleaseUnconfirmed && !releaseTimePassed && !upcomingReleaseLabel && !calendarReleaseAnnouncement;
    const earlierUnfinishedIndex = currentUser && nextReleasedIndex < 0 && !allReleasedRead
        ? book.chapters.reduce((nearest, candidate, index) => {
            const place = readingProgress?.chapters?.[candidate.id];
            const saved = knownChapterProgress(place?.progress);
            const offset = place?.scrollPosition;
            // The saved position can still be used when the percentage is unavailable.
            const hasSavedOffset = typeof offset === 'number' && Number.isFinite(offset) && offset > 0;
            const hasResumablePlace = saved === null ? hasSavedOffset : saved < 90 && (saved > 0 || hasSavedOffset);
            return index < currentChapterIndex && candidate.status === 'published'
                && hasResumablePlace ? index : nearest;
        }, -1) : -1;
    const earlierUnfinished = book.chapters[earlierUnfinishedIndex];
    const earlierUnfinishedTitle = knownChapterTitle(earlierUnfinished?.title);
    const earlierResumeDescription = earlierUnfinished && knownChapterProgress(readingProgress?.chapters?.[earlierUnfinished.id]?.progress) === null
        ? 'You have a saved place in an earlier chapter.' : 'You have an earlier chapter in progress.';

    const paragraphCommentCount = (index: number) => discussionComments(visibleComments, 'passage', index).length;

    let blockIndex = 0;
    let footnoteOrdinal = 0;
    const fallbackFootnoteNumbers = new Set<number>();
    let tableOrdinal = 0;
    let listDirectionProbe: HTMLElement | null = null;

    // Take direction from the list's visible prose, not a nested list or a
    // concealed spoiler. The browser handles digits, punctuation and mixed scripts.
    const listDirectionText = (nodes: DOMNode[]): string => nodes.map(node => {
        if (node.type === 'text') return node.data;
        if (node.type !== 'tag' || ['ol', 'ul', 'bdi', 'pre', 'code', 'script', 'style'].includes(node.name)) return '';
        const attrs = node.attribs;
        if (Object.hasOwn(attrs, 'hidden') || attrs['aria-hidden'] === 'true' || Object.hasOwn(attrs, 'data-spoiler')
            || (attrs.class || '').split(/\s+/u).includes('spoiler-text')) return '';
        return listDirectionText(node.children as DOMNode[]);
    }).join(' ');

    const passageBlockTags = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'pre'];
    const hasTablePassage = (node: { type: string; name?: string; children?: { type: string }[] }): boolean =>
        node.type === 'tag' && node.name !== 'table'
            && (!!node.name && passageBlockTags.includes(node.name) || !!node.children?.some(hasTablePassage));

    const visibleMentionText = (nodes: DOMNode[]): string => nodes.map(node => {
        if (node.type === 'text') return node.data;
        if (node.type !== 'tag' || !['b', 'strong', 'i', 'em', 'u', 'bdi', 'span'].includes(node.name)) return '';
        const attrs = node.attribs;
        if (Object.hasOwn(attrs, 'data-spoiler') || Object.hasOwn(attrs, 'hidden')
            || attrs['aria-hidden'] === 'true' || attrs.style || attrs['data-type']) return '';
        return visibleMentionText(node.children as DOMNode[]);
    }).join('');

    const characterGuideName = (character?: Character) =>
        (typeof character?.name === 'string' && decodeDisplayEntities(character.name).trim()) || 'Unknown character';
    const parseOptions = {
        replace: (domNode: any) => {
            if (domNode.type === 'tag' && domNode.name === 'img' && domNode.attribs) {
                // The writer serializes a standalone image without a figure wrapper.
                // Keep retry controls out of authored sentences and links.
                const parent = domNode.parent;
                const standaloneWriterImage = Object.hasOwn(domNode.attribs, 'data-width')
                    && (parent?.type === 'root' || parent == null || (parent?.name === 'div'
                        && (Object.hasOwn(parent.attribs, 'data-mood') || Object.hasOwn(parent.attribs, 'data-details-content'))));
                return <ChapterIllustration {...attributesToProps(domNode.attribs)} allowRetry={parent?.name === 'figure' || standaloneWriterImage} />;
            }
            if (domNode.type === 'tag' && (domNode.name === 'th' || domNode.name === 'td')) {
                let directed = domNode;
                while (directed && !directed.attribs?.dir && !/(?:^|;)\s*direction\s*:/i.test(directed.attribs?.style ?? '')) {
                    directed = directed.parent;
                }
                if (!directed) {
                    const Cell = domNode.name === 'th' ? 'th' : 'td';
                    return <Cell {...attributesToProps(domNode.attribs)} dir="auto">{domToReact(domNode.children, parseOptions)}</Cell>;
                }
            }
            if (domNode.type === 'tag' && domNode.name === 'figcaption') {
                let directed = domNode;
                while (directed && !directed.attribs?.dir && !/(?:^|;)\s*direction\s*:/i.test(directed.attribs?.style ?? '')) {
                    directed = directed.parent;
                }
                if (!directed) return <figcaption {...attributesToProps(domNode.attribs)} dir="auto">{domToReact(domNode.children, parseOptions)}</figcaption>;
            }
            // Handle Mentions
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs && domNode.attribs['data-type'] === 'mention') {
                const id = domNode.attribs['data-id'];
                const label = domNode.attribs['data-label'];
                const character = characters.find(c => c.id === id);
                const mentionLabel = typeof label === 'string' && label.trim() ? label : visibleMentionText(domNode.children as DOMNode[]).trim() || characterGuideName(character);
                if (!character && characterSnapshot?.context === characterContext) return <span dir="auto"><bdi>{mentionLabel}</bdi> <small className="opacity-80">(guide entry unavailable)</small></span>;
                return (
                    <button type="button"
                        onClick={() => character && setViewingCharacter(character)}
                        disabled={!character}
                        className="reader-character-mention focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        aria-label={character ? `View ${mentionLabel}` : undefined}
                    >
                        <bdi>{mentionLabel}</bdi>
                    </button>
                );
            }
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs && (domNode.attribs.class || '').split(/\s+/).includes('mention')) {
                const id = domNode.attribs['data-id'];
                const character = characters.find(c => c.id === id);
                if (!character && characterSnapshot?.context === characterContext) {
                    return <span dir="auto"><bdi>{domToReact(domNode.children, parseOptions)}</bdi> <small className="opacity-80">(guide entry unavailable)</small></span>;
                }
                return (
                    <button type="button"
                        onClick={() => character && setViewingCharacter(character)}
                        disabled={!character}
                        className="reader-character-mention focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        aria-label={character ? `View ${characterGuideName(character)}` : undefined}
                    >
                        {domToReact(domNode.children, parseOptions)}
                    </button>
                )
            }

            const newTabLink = domNode.type === 'tag' && domNode.name === 'a' && domNode.attribs.href?.trim()
                && domNode.attribs.target?.toLowerCase() === '_blank' && !Object.hasOwn(domNode.attribs, 'download')
                ? { ...attributesToProps(domNode.attribs), 'aria-describedby': [domNode.attribs['aria-describedby'], 'reader-authored-new-tab'].filter(Boolean).join(' ') }
                : null;
            const linkedSpoiler = soleSpoilerInLink(domNode);
            if (linkedSpoiler && domNode.type === 'tag') {
                return <SpoilerReveal><a {...(newTabLink ?? attributesToProps(domNode.attribs))}>
                    {domToReact(domNode.children.flatMap((child: DOMNode) => child === linkedSpoiler ? linkedSpoiler.children : [child]) as DOMNode[], parseOptions)}
                </a></SpoilerReveal>;
            }
            if (newTabLink) return <a {...newTabLink}>{domToReact(domNode.children, parseOptions)}</a>;

            // Handle Spoiler / Hidden Text
            if (
                domNode.type === 'tag' &&
                domNode.name === 'span' &&
                domNode.attribs &&
                (Object.prototype.hasOwnProperty.call(domNode.attribs, 'data-spoiler') ||
                    (domNode.attribs.class || '').split(/\s+/).includes('spoiler-text'))
            ) {
                return (
                    <SpoilerReveal>{domToReact(domNode.children, parseOptions)}</SpoilerReveal>
                );
            }

            if (domNode.type === 'tag' && domNode.name === 'table') {
                return <ReaderTable {...attributesToProps(domNode.attribs)} key={`${chapter.id}:table:${++tableOrdinal}`} hasPassageActions={chapterContent.access === 'FULL' && domNode.children.some(hasTablePassage)}>{domToReact(domNode.children, parseOptions)}</ReaderTable>;
            }

            // Handle Footnotes
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs && Object.prototype.hasOwnProperty.call(domNode.attribs, 'data-footnote')) {
                footnoteOrdinal += 1;
                const storedMarker = domNode.attribs['data-footnote-index'];
                const legacyMarker = domNode.children.map(child => child.type === 'text' ? child.data : '').join('');
                const explicit = readerFootnoteNumber(storedMarker, legacyMarker, 0);
                let index = explicit || footnoteOrdinal;
                // Leave authored numbers untouched, including later notes.
                if (!explicit) {
                    while (explicitFootnoteNumbers.has(index) || fallbackFootnoteNumbers.has(index)) index++;
                    fallbackFootnoteNumbers.add(index);
                }
                return (
                    <FootnoteTooltip
                        index={index}
                        note={domNode.attribs['data-footnote']}
                        markerId={domNode.attribs.id}
                    />
                );
            }

            // Handle Block Elements for Comments
            if (domNode.type === 'tag' && passageBlockTags.includes(domNode.name)) {
                const index = blockIndex++;
                const count = paragraphCommentCount(index);
                const discussionLabel = count > 0 ? `Open ${count.toLocaleString()} paragraph ${count === 1 ? 'comment' : 'comments'}` : 'Comment on this paragraph';
                const blockProps = attributesToProps(domNode.attribs);
                // Manuscript defaults otherwise override HTML's case-sensitive list types.
                if (domNode.name === 'ol' && !blockProps.style?.listStyle && !blockProps.style?.listStyleType) {
                    const authoredType = domNode.attribs.type;
                    const marker = authoredType === 'A' ? 'upper-alpha' : authoredType === 'a' ? 'lower-alpha'
                        : authoredType === 'I' ? 'upper-roman' : authoredType === 'i' ? 'lower-roman' : null;
                    if (marker) blockProps.style = { ...blockProps.style, listStyleType: marker };
                }
                // Preserved verse and letters can use HTML's natural text direction.
                // Code keeps its existing left-to-right default unless the author set one.
                const preformattedProse = domNode.name === 'pre'
                    && !domNode.attribs['data-language']
                    && !/(?:^|\s)(?:language-|lang-|code-block(?:\s|$)|hljs(?:\s|$)|shiki(?:\s|$))/.test(domNode.attribs.class ?? '')
                    && !domNode.children.some((child: DOMNode) => child.type === 'tag' && child.name === 'code');
                if (preformattedProse && !blockProps.dir && !blockProps.style?.direction) {
                    let ancestor = domNode.parent;
                    while (ancestor && !ancestor.attribs?.dir && !/(?:^|;)\s*direction\s*:/i.test(ancestor.attribs?.style ?? '')) {
                        ancestor = ancestor.parent;
                    }
                    if (!ancestor) blockProps.dir = 'auto';
                }
                // Set directions on prose, not the surrounding controls. An
                // unmarked quote can use its first paragraph to place its accent.
                if (/^(p|h[1-6]|blockquote|ol|ul)$/.test(domNode.name) && !blockProps.dir && !blockProps.style?.direction) {
                    let ancestor = domNode.parent;
                    while (ancestor && !ancestor.attribs?.dir && !/(?:^|;)\s*direction\s*:/i.test(ancestor.attribs?.style ?? '')) {
                        ancestor = ancestor.parent;
                    }
                    if (!ancestor) {
                        if (domNode.name === 'blockquote') blockProps['data-reader-auto-quote-accent'] = 'true';
                        else if (domNode.name === 'ol' || domNode.name === 'ul') {
                            if (typeof document !== 'undefined' && typeof CSS !== 'undefined' && CSS.supports('selector(:dir(rtl))')) {
                                if (!listDirectionProbe) {
                                    listDirectionProbe = document.createElement('bdi');
                                    listDirectionProbe.dir = 'auto';
                                }
                                listDirectionProbe.textContent = listDirectionText(domNode.children as DOMNode[]);
                                if (listDirectionProbe.matches(':dir(rtl)')) blockProps.dir = 'rtl';
                            }
                        } else blockProps.dir = 'auto';
                    }
                }

                return (
                    <div
                        key={index}
                        id={`paragraph-${index}`}
                        onFocusCapture={event => {
                            if (!(event.target instanceof HTMLElement) || !event.target.matches('.reader-comment-button, .reader-passage-bookmark')
                                || event.target.closest('.reader-comment-block') !== event.currentTarget) return;
                            revealFocusedReaderAction(event);
                        }}
                        className={`reader-comment-block group relative mb-6 rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${revealedCommentIndex === index ? 'is-comment-revealed' : ''} ${isCommentDrawerOpen && activeParagraphIndex === index ? 'is-thread-active' : ''}`}
                        onClick={event => {
                            // Nested authored blocks own their tap; don't let the enclosing passage overwrite it.
                            if (event.target instanceof Element
                                && (event.target.closest('.reader-comment-block') !== event.currentTarget
                                    || event.target.closest('.reader-character-mention')
                                    || event.target.closest('a[href]'))) return;
                            const selection = window.getSelection();
                            if (selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true)) return;
                            setRevealedCommentIndex(current => current === index ? null : index);
                        }}
                    >
                        {React.createElement(
                            domNode.name === 'pre' ? ReaderCodeBlock : domNode.name,
                            { ...blockProps, ...(preformattedProse ? { lineKind: 'text' } : {}),
                                className: `${blockProps.className || ''} relative z-10` },
                            domToReact(domNode.children, parseOptions)
                        )}
                        {chapterContent.access === 'FULL' ? (
                            <ReaderTablePassageActions><button type="button" className="reader-passage-bookmark" aria-label={`Save passage ${(index + 1).toLocaleString()} or add a private note`} onClick={event => { event.stopPropagation(); setPreferPassageInputFocus(event.detail === 0); setPassageIndex(index); setIsPassageToolsOpen(true); }}><BookmarkIcon className="w-4 h-4" /></button><button
                                onClick={(event) => { event.stopPropagation(); setRevealedCommentIndex(null); openCommentDrawer(index); }}
                                className={`reader-comment-button absolute top-0 p-2 rounded-full transition-all duration-200 z-20 ${count > 0 ? 'has-comments text-accent bg-accent/10' : 'text-gray-400 hover:text-accent hover:bg-gray-100 dark:hover:bg-dark-surface-alt'}`}
                                title={discussionLabel}
                                aria-label={discussionLabel}
                            >
                                <div className="relative">
                                    <ChatBubbleLeftIcon className="w-4 h-4" />
                                    {count > 0 && <span className="absolute -top-2 -right-2 bg-accent text-white text-[10px] font-bold px-1.5 rounded-full min-w-[16px] text-center" aria-hidden="true">{count >= 1000 ? compactPassageCommentCount.format(count) : count.toLocaleString()}</span>}
                                </div>
                            </button></ReaderTablePassageActions>
                        ) : null}
                    </div>
                );
            }
        }
    };

    const pendingSavedPassage = pendingPassageRef.current;
    const savedPassageWaitingForAccess = !isChapterLoading && chapterContent.access !== 'FULL'
        && !!pendingSavedPassage && pendingSavedPassage.userId === currentUser?.id && pendingSavedPassage.bookmark.bookId === bookId
        && pendingSavedPassage.bookmark.chapterId === chapterContent.chapterId;
    const readerStoryCast = {
        loading: currentCharacterLoadIssue?.retrying ?? characterSnapshot?.context !== characterContext,
        failed: !!currentCharacterLoadIssue && !currentCharacterLoadIssue.retrying,
        partial: !!partialCharacterGuide,
        retry: () => {
            if (currentCharacterLoadIssue?.retrying) return;
            setCharacterLoadIssue({ context: characterContext, retrying: true });
            setCharacterLoadAttempt(value => value + 1);
        },
    };
    const isPreview = chapterContent.access === 'PREVIEW';
    const previewCountEstimated = isPreview && estimatedWordCount !== null &&
        (suppliedPreviewWordCount === null || (suppliedPreviewWordCount === 0 && estimatedWordCount > 0));
    const previewWords = isEmptyPreview
        ? (previewTooShortToExcerpt ? 0 : null)
        : previewCountEstimated ? estimatedWordCount : suppliedPreviewWordCount;
    const canJumpToPreviewAction = isPreview && !isEmptyPreview
        && ((previewWords !== null && previewWords >= 120) || (previewLayoutScope !== null && longPreviewScope === previewLayoutScope));
    const estimateMinutes = (count: number | null) => count === null || count === 0 ? null : Math.ceil(count / READER_WORDS_PER_MINUTE);
    const readingMinutes = estimateMinutes(wordCount);
    const displayedWords = isPreview ? previewWords : wordCount;
    const displayedMinutes = estimateMinutes(displayedWords);
    const readingEstimateLabel = displayedWords === null || displayedMinutes === null ? 'Reading time unavailable'
        : `${previewCountEstimated && displayedWords >= READER_WORDS_PER_MINUTE ? 'About ' : ''}${readerMinuteLabel(displayedWords)} ${isPreview ? 'preview' : 'read'}`;
    const wordsLabel = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'word' : 'words'}`;
    const wordCountLabel = isPreview
        ? previewWords === null ? 'Preview word count unavailable'
            : previewCountEstimated ? `About ${wordsLabel(previewWords)} in preview`
            : wordCount !== null && wordCount >= previewWords ? `${previewWords.toLocaleString()} of ${wordsLabel(wordCount)}`
                : `${wordsLabel(previewWords)} in preview`
        : wordCount === null ? 'Word count unavailable' : fullCountEstimated ? `About ${wordsLabel(wordCount)}` : wordsLabel(wordCount);
    const cipherFontFamily = chapterContent?.obfuscated && chapterContent.obfuscationSeed
        ? ensureCipherFontLoaded(chapterContent.obfuscationSeed, readerFont)
        : '';

    // Reset manuscript marker positions before parsing the visible chapter.
    blockIndex = 0;
    footnoteOrdinal = 0;

    return (
        <div onPointerDownCapture={() => { keyboardNavigationRef.current = false; quietKeyboardReveal.current = false; }} className={`reader-experience reader-v2 transition-colors duration-300 min-h-screen flex flex-col ${contentThemeClasses[lampMode === 'off' ? contentTheme : 'dark']} ${lampMode !== 'off' ? 'reader-lamp' : ''} ${isFocusMode ? 'reader-focus-mode' : ''} ${quietControls && !isToolbarVisible ? 'reader-quiet-hidden' : ''}`}>
            <div className="sr-only" role="status" aria-live="polite">{resumeAnnouncement}</div>
            <span id="reader-authored-new-tab" hidden>Opens in a new tab.</span>
            {/* Contextual Reader Onboarding */}
            {chapterContent.access !== 'AUTH_REQUIRED' ? (
                <ReaderDiscoveryCoach
                    visit={discoveryCoachVisit.current}
                    signedIn={!!currentUser}
                    hasFullChapterActions={chapterContent.access === "FULL"}
                    paused={isFocusMode || preferencesPresent || contentsPresent || morePresent || isPassageToolsOpen
                        || isCommentDrawerOpen || isShareModalOpen || isStoryBibleOpen || isDisclaimerOpen
                        || !!reportTarget || !!activeViewingCharacter
                        || !!(readerLibraryRemoval?.bookId === book.id && readerLibraryRemoval.userId === currentUser?.id)}
                    getMentionAvailability={() => {
                        const enabledMentions = moodContentRef.current?.querySelectorAll('button.reader-character-mention:enabled');
                        if (enabledMentions && Array.from(enabledMentions).some(button => !button.closest('[inert], [hidden], [aria-hidden="true"]'))) return true;
                        return characterSnapshot?.context === characterContext || characterLoadIssue?.context === characterContext ? false : null;
                    }}
                    hasSpoilers={/<span\b[^>]*(?:\bdata-spoiler(?:\s|=|>)|\bclass\s*=\s*["'][^"']*\bspoiler-text\b)/i.test(chapterContent.content || '')}
                />
            ) : null}

            <ReaderLamp mode={activeLampMode} contentRef={moodContentRef} />

            {/* Mood Atmosphere — page-level immersive overlay */}
            <MoodAtmosphere contentRef={moodContentRef} intensity={atmosphereIntensity} active={chapterContent.access !== 'AUTH_REQUIRED'} />

            {contentsPresent && renderTableOfContents()}
            {bookmarkReceipt?.scope === bookmarkScope && <p role="status" className={bookmarkReceipt.visible ? 'reader-bookmark-receipt' : 'sr-only'}>{bookmarkReceipt.text}</p>}

            {(chapterLikeError || readerActionError || missingManuscriptFragment === readerChapterPath(book.id, chapter.id)) && <div className="reader-action-error" role="alert"><span id="reader-action-error-message">{chapterLikeError || readerActionError || 'This linked passage couldn’t be found.'}</span><button type="button" ref={!chapterLikeError && !readerActionError ? missingManuscriptDismiss : undefined} aria-describedby="reader-action-error-message" onClick={event => {
                if (chapterLikeError) {
                    const trigger = failedChapterLikeButton.current;
                    failedChapterLikeButton.current = null;
                    setChapterLikeError('');
                    if (event.detail === 0 && document.activeElement === event.currentTarget) {
                        const target = trigger?.isConnected && trigger.getClientRects().length ? trigger : chapterHeadingRef.current;
                        target?.focus();
                    }
                } else {
                    const failedLink = !readerActionError ? missingManuscriptOrigin.current : null;
                    if (readerActionError) setReaderActionError(null);
                    else {
                        missingManuscriptOrigin.current = null;
                        setMissingManuscriptFragment(null);
                    }
                    if (event.detail === 0 && document.activeElement === event.currentTarget) {
                        if (failedLink?.isConnected && failedLink.getClientRects().length) {
                            failedLink.focus({ preventScroll: true });
                            return;
                        }
                        if (readerActionError && !readerActionIssue?.chapterId) {
                            const bookmarkControl = [readerLibraryHeaderTrigger.current, moreActionsTriggerRef.current]
                                .find(control => control?.getClientRects().length && getComputedStyle(control).visibility === 'visible');
                            if (bookmarkControl) {
                                bookmarkControl.focus({ preventScroll: true });
                                return;
                            }
                        }
                        const heading = chapterHeadingRef.current;
                        const height = window.visualViewport?.height ?? window.innerHeight;
                        const headingBounds = heading?.getBoundingClientRect();
                        const headingIsVisible = headingBounds && headingBounds.top >= 72 && headingBounds.bottom <= height - 72;
                        const visiblePassage = headingIsVisible ? null : Array.from(
                            moodContentRef.current?.querySelectorAll<HTMLElement>('.reader-comment-block') ?? [],
                        ).find(passage => {
                            const bounds = passage.getBoundingClientRect();
                            const visibleHeight = Math.min(bounds.bottom, height - 72) - Math.max(bounds.top, 100);
                            return bounds.height > 0 && visibleHeight >= Math.min(32, bounds.height);
                        });
                        const returnTarget = visiblePassage ?? heading;
                        if (visiblePassage) visiblePassage.tabIndex = -1;
                        returnTarget?.focus({ preventScroll: true });
                    }
                }
            }} aria-label="Dismiss message"><XMarkIcon className="w-4 h-4" /></button></div>}

            {!isEmptyFullChapter && <div className="reader-progress-track" aria-hidden="true"><span style={{ width: `${scrollProgress}%` }} /></div>}

            {quietControls && !isToolbarVisible && !isFocusMode && <button type="button" className="reader-reveal-controls" onClick={event => {
                keyboardRevealControls.current = event.detail === 0 && document.activeElement === event.currentTarget;
                setIsToolbarVisible(true);
            }}>Show reading controls</button>}
            {/* Header */}
            <header className="reader-header reader-header-visible fixed top-0 left-0 right-0 z-20">
                <div className="reader-header-inner">
                    <div className="reader-context-left"><a className="reader-brand-v2" href="/"><WordWeftLogo className="reader-brand-symbol" />WordWeft</a><a ref={readerHeaderBackLink} href={`/book/${encodeURIComponent(book.id)}`} onClick={event => {
                        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                        event.preventDefault();
                        handleReturnToStory(event.detail === 0 && document.activeElement === event.currentTarget);
                    }} className="reader-back-button" aria-label={`Back to ${storyDisplayTitle}`}>
                        <ChevronLeftIcon className="w-5 h-5" />
                        <span><small>Back to story</small><strong dir="auto" title={storyDisplayTitle}>{storyDisplayTitle}</strong></span>
                    </a></div>
                    <div className="reader-header-chapter">
                        <span>{book.chapterRosterIncomplete ? 'Chapter list incomplete' : <>Chapter {(currentChapterIndex + 1).toLocaleString()}{releasedChapters.length === book.chapters.length ? ` of ${book.chapters.length.toLocaleString()}` : ` · ${releaseTallyUnconfirmed ? 'at least ' : ''}${releasedChapters.length.toLocaleString()} released`}</>}</span>
                        <strong dir="auto" title={chapterDisplayTitle}>{chapterDisplayTitle}</strong>
                    </div>
                    <div className="reader-header-actions">
                        <button ref={readerLibraryHeaderTrigger} onClick={event => void handleToggleBookmark(event.currentTarget)} aria-disabled={readerAccountActionPending || undefined} className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:opacity-70 ${isBookmarked ? 'reader-action-active' : ''}`} aria-busy={!!bookmarkPendingLabel} aria-label={bookmarkPendingLabel ?? (!currentUser ? 'Sign in to save story to library' : bookmarkNeedsCheck ? 'Check library bookmark' : isBookmarked ? 'Remove story from library' : 'Save story to library')}>
                            {isBookmarked ? <BookmarkIconSolid className="w-5 h-5 text-accent" /> : <BookmarkIcon className="w-5 h-5" />}
                        </button>
                        <button ref={appearanceTriggerRef} onClick={() => setIsSettingsPanelVisible(true)} className={isSettingsPanelVisible ? 'reader-action-active reader-appearance-button' : 'reader-appearance-button'} aria-label="Reading appearance and themes" aria-haspopup="dialog" aria-expanded={isSettingsPanelVisible} aria-controls={preferencesPresent ? "reader-appearance-sheet" : undefined}><span className="reader-aa">Aa</span></button>
                        <button onClick={enterFocusMode} aria-label="Enter focus mode"><EyeIcon className="w-5 h-5" /></button>
                        <button ref={shareHeaderTrigger} onClick={() => openChapterShare('header')} aria-label={readerShareLabel} aria-haspopup="dialog" aria-controls={isShareModalOpen ? "reader-share-dialog" : undefined}><ShareIcon className="w-5 h-5" /></button>
                        {(!currentUser?.id || currentUser.id !== writerId) && <button ref={reportHeaderTrigger} onClick={() => handleReportChapter('header')} aria-label={currentUser ? 'Report chapter' : 'Sign in to report chapter'} className="reader-report-button"><Flag className="w-4 h-4" /></button>}
                        <button onClick={openContents} aria-label="Open table of contents" aria-haspopup="dialog" aria-expanded={isTocVisible} aria-controls={contentsPresent ? "reader-chapter-contents-dialog" : undefined}><Bars3Icon className="w-5 h-5" /></button>
                        <button ref={passagesHeaderTrigger} aria-label={isPreview ? "Find in preview" : "Open saved passages and find in chapter"} aria-haspopup="dialog" aria-expanded={isPassageToolsOpen} aria-controls={isPassageToolsOpen ? "reader-passage-tools-dialog" : undefined} onClick={openPassageFind}><Search className="w-5 h-5" aria-hidden="true" /></button><button ref={moreActionsTriggerRef} className="reader-more-button" onClick={() => setIsReaderMoreOpen(true)} aria-label="More reader actions" aria-haspopup="dialog" aria-expanded={isReaderMoreOpen} aria-controls={morePresent ? "reader-more-actions-dialog" : undefined}><MoreHorizontal className="w-5 h-5" /></button>
                    </div>
                </div>
            </header>

            {morePresent && <div className="reader-more-overlay ww-presence" data-state={isReaderMoreOpen ? 'open' : 'closed'} inert={!isReaderMoreOpen} aria-hidden={!isReaderMoreOpen || undefined} onClick={event => { if (event.target === event.currentTarget) closeReaderActions(); }}><div className="reader-more-panel" id="reader-more-actions-dialog" ref={moreDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="reader-more-title"><div><h2 id="reader-more-title">Reader actions</h2><button aria-label="Close reader actions" onClick={closeReaderActions}><XMarkIcon className="w-5 h-5" /></button></div><button onClick={() => { setIsReaderMoreOpen(false); void handleToggleBookmark(moreActionsTriggerRef.current); }} disabled={readerAccountActionPending} aria-busy={!!bookmarkPendingLabel}><BookmarkIcon className="w-5 h-5" />{bookmarkPendingLabel ?? (!currentUser ? 'Sign in to save to library' : bookmarkNeedsCheck ? 'Check library bookmark' : isBookmarked ? 'Remove from library' : 'Save to library')}</button><button aria-haspopup="dialog" onClick={event => { setIsReaderMoreOpen(false); openPassageFind(event, 'more'); }}><Search className="w-5 h-5" aria-hidden="true" />{isPreview ? "Find in preview" : "Passages & find"}</button><button aria-haspopup="dialog" onClick={() => { setIsReaderMoreOpen(false); openChapterShare('more'); }}><ShareIcon className="w-5 h-5" />{readerShareLabel}</button><button onClick={event => { setIsReaderMoreOpen(false); enterFocusMode(event, moreActionsTriggerRef.current ?? event.currentTarget); }}><EyeIcon className="w-5 h-5" />Focus mode</button>{(!currentUser?.id || currentUser.id !== writerId) && <button onClick={() => { setIsReaderMoreOpen(false); handleReportChapter('more'); }}><Flag className="w-5 h-5" />{currentUser ? 'Report chapter' : 'Sign in to report chapter'}</button>}</div></div>}

            {isFocusMode && (
                <button ref={exitFocusModeRef} className="reader-focus-exit" aria-keyshortcuts={singleKeyShortcuts ? 'F' : undefined} onClick={() => changeFocusMode(false)}>
                    Exit focus {singleKeyShortcuts && <kbd aria-hidden="true">F</kbd>}
                </button>
            )}

            {/* Content */}
            <div 
                ref={contentRef} 
                className={`reader-surface-content reader-manuscript reader-width-${readerWidth} mx-auto flex-1 relative z-10`}
                onCopy={(e) => e.preventDefault()}
                onCut={(e) => e.preventDefault()}
                onContextMenu={(e) => e.preventDefault()}
                onMouseUp={updateQuoteSelection}
            >
                <div className="reader-chapter-intro">
                    <span>{book.genres[0] && <><bdi dir="auto">{book.genres[0]}</bdi> · </>}{book.chapterRosterIncomplete ? 'Chapter number unconfirmed' : `Chapter ${(currentChapterIndex + 1).toLocaleString()}`}</span>
                    <h1 dir="auto" ref={chapterHeadingRef} data-reader-skip-target={chapterContent.access !== 'AUTH_REQUIRED' || undefined} tabIndex={-1} onBlur={event => { delete event.currentTarget.dataset.keyboardEntry; }}>{chapterDisplayTitle}</h1>
                    {chapterContent.access === 'AUTH_REQUIRED' ? (
                        <div className="reader-chapter-meta"><span>Sign in to read</span></div>
                    ) : (
                        <div className="reader-chapter-meta"><span>{readingEstimateLabel}</span><i /><span>{wordCountLabel}</span><i /><span>{isEmptyFullChapter ? 'Progress unavailable' : isPreview ? 'Preview' : `${displayScrollPercent} complete`}</span></div>
                    )}
                    {canJumpToPreviewAction && <a href="#reader-preview-sign-in-heading" className="reader-sign-in-preview-link mt-2 inline-flex min-h-11 items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{currentUser ? 'Jump to chapter access check' : 'Jump to sign in for this chapter'}</a>}
                </div>
                {chapterContent.access !== 'AUTH_REQUIRED' && (partialCharacterGuide || (currentCharacterLoadIssue &&
                    (/\bdata-type\s*=\s*["']mention["']/i.test(chapterContent.content)
                        || Array.from(chapterContent.content.matchAll(/\bclass\s*=\s*(["'])(.*?)\1/gi)).some(([, , classes]) => classes.split(/\s+/).includes('mention'))))) && (
                    <div role="status" className="reader-thread-error">
                        <span>{currentCharacterLoadIssue?.retrying ? 'Loading character guide…' : partialCharacterGuide ? 'Some character guide entries couldn’t be shown. Available mentions still work.' : 'The character guide couldn’t load. You can keep reading.'}</span>
                        <button type="button" aria-disabled={currentCharacterLoadIssue?.retrying || undefined} aria-busy={currentCharacterLoadIssue?.retrying || undefined} onClick={event => {
                            if (currentCharacterLoadIssue?.retrying) return;
                            characterRetryTrigger.current = event.detail === 0 ? { context: characterContext, button: event.currentTarget } : null;
                            setCharacterLoadIssue({ context: characterContext, retrying: true });
                            setCharacterLoadAttempt(value => value + 1);
                        }}>Retry character guide</button>
                    </div>
                )}
                {isEmptyPreview || isEmptyFullChapter ? (
                    <div className="mx-auto my-6 max-w-prose text-sm">
                        <p id="reader-preview-unavailable" ref={emptyRetryNotice} role={recheckedEmptyContent ? 'status' : undefined}
                            tabIndex={recheckedEmptyContent ? -1 : undefined} className="focus-visible:outline focus-visible:outline-2">{recheckedEmptyContent
                            ? isEmptyFullChapter ? 'Checked again. The chapter still has no readable content.'
                                : previewTooShortToExcerpt ? 'Checked again. This chapter is too short to excerpt.'
                                : 'Checked again. The preview still has no readable content.'
                            : isEmptyFullChapter ? 'No chapter content loaded. Try loading it again.'
                            : previewTooShortToExcerpt ? 'This chapter is too short to excerpt.' : 'No preview content is available for this chapter.'}</p>
                        {(isEmptyFullChapter || (!currentUser && !previewTooShortToExcerpt)) && <button type="button" aria-describedby="reader-preview-unavailable"
                            className="reader-sign-in-preview-link inline-flex min-h-11 items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            onClick={event => {
                                if (isChapterLoading) return;
                                keyboardChapterTarget.current = event.detail === 0 ? chapter.id : null;
                                emptyContentRetry.current = { bookId: book.id, chapterId: chapter.id, attempt: chapterContentAttempt + 1, readerId: currentUser?.id };
                                setIsChapterLoading(true);
                                setChapterContentAttempt(value => value + 1);
                            }}>{isEmptyFullChapter ? 'Retry chapter content' : 'Retry preview'}</button>}
                    </div>
                ) : chapterContent.access !== 'AUTH_REQUIRED' ? (
                    <div
                        ref={moodContentRef}
                        onFocusCapture={event => {
                            if (event.target instanceof HTMLElement && event.target.matches('a[href], button.footnote-marker, details > summary:first-of-type')) {
                                revealFocusedReaderAction(event);
                            }
                        }}
                        onKeyDown={event => {
                            if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
                                || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                                || !(event.target instanceof Element)) return;
                            const disclosure = event.target.closest<HTMLDetailsElement>('details[open]');
                            const summary = disclosure?.querySelector<HTMLElement>(':scope > summary');
                            if (!disclosure || !summary || !event.currentTarget.contains(disclosure)) return;
                            event.preventDefault();
                            event.stopPropagation();
                            disclosure.open = false;
                            summary.focus({ preventScroll: true });
                            revealReaderBlock(summary);
                        }}
                        onClickCapture={event => {
                            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
                                || !(event.target instanceof Element)) return;
                            const summary = event.target.closest<HTMLElement>('summary');
                            const disclosure = summary?.parentElement;
                            if (summary && disclosure instanceof HTMLDetailsElement && !disclosure.open
                                && disclosure.querySelector(':scope > summary') === summary
                                && !event.target.closest('a[href], button, input, select, textarea')) {
                                const opening = summary.nextElementSibling;
                                if (opening instanceof HTMLElement) window.requestAnimationFrame(() => {
                                    if (summary.isConnected && disclosure.open && opening.getClientRects().length) revealReaderBlock(opening, summary, { align: 'nearest' });
                                });
                            }
                            const link = event.target.closest<HTMLAnchorElement>('a[href]');
                            const href = link?.getAttribute('href');
                            if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')
                                || !href?.startsWith('#') || href === '#' || href.toLowerCase() === '#top'
                                || href.startsWith('#/') || href.includes(':~:text=')) return;
                            let fragment: string;
                            try { fragment = decodeURIComponent(href.slice(1)); }
                            catch { fragment = href.slice(1); }
                            const target = document.getElementById(fragment)
                                || Array.from(document.getElementsByName(fragment)).find(element => element instanceof HTMLAnchorElement);
                            if (target && event.currentTarget.contains(target)) {
                                missingManuscriptOrigin.current = null;
                                setMissingManuscriptFragment(null);
                                const revealControl = target.closest<HTMLElement>('.spoiler-text[data-revealed="false"]');
                                if (revealControl?.getClientRects().length && target.closest('[inert]')) {
                                    // A jump to concealed text should land on its opt-in control, not the inert text.
                                    event.preventDefault();
                                    event.stopPropagation();
                                    revealReaderBlock(revealControl);
                                    revealControl.focus({ preventScroll: true });
                                }
                                return;
                            }
                            event.preventDefault();
                            event.stopPropagation();
                            const keyboard = event.detail === 0 && document.activeElement === link;
                            missingManuscriptOrigin.current = keyboard ? link : null;
                            setMissingManuscriptFragment(readerChapterPath(book.id, chapter.id));
                            if (keyboard) requestAnimationFrame(() => {
                                if (missingManuscriptOrigin.current === link && document.activeElement === link) {
                                    missingManuscriptDismiss.current?.focus({ preventScroll: true });
                                }
                            });
                        }}
                        className={`ww-prose reader-copy reader-font-${readerFont} ${cipherFontFamily ? 'has-cipher-font' : ''}`}
                        style={{
                            fontSize: `${fontSize}px`,
                            lineHeight,
                            ...(cipherFontFamily ? { '--reader-cipher-font': `'${cipherFontFamily}', sans-serif` } as React.CSSProperties : {})
                        }}
                    >
                        {parse(chapter.content, parseOptions)}
                    </div>
                ) : null}

                {chapterContent.access === 'PREVIEW' ? (
                    <ReaderSignInGate locked={false} savedPassageWaitingForAccess={savedPassageWaitingForAccess} headingId={canJumpToPreviewAction ? 'reader-preview-sign-in-heading' : undefined} previewUnavailable={isEmptyPreview} onRetryAccess={retrySignedInChapterAccess} retryButtonRef={accessCheckButton} previewAccessStatus={activePreviewAccessStatus}
                        storyHref={`/book/${encodeURIComponent(book.id)}`}
                        onReturnToStory={handleReturnToStory}
                        bookTitle={storyDisplayTitle} chapterTitle={chapterDisplayTitle} onAuthenticate={handleAuthenticate} />
                ) : chapterContent.access === 'AUTH_REQUIRED' ? (
                    <ReaderSignInGate
                        locked
                        savedPassageWaitingForAccess={savedPassageWaitingForAccess}
                        onRetryAccess={retrySignedInChapterAccess} retryButtonRef={accessCheckButton}
                        storyHref={`/book/${encodeURIComponent(book.id)}`}
                        onReturnToStory={handleReturnToStory}
                        bookTitle={storyDisplayTitle}
                        chapterTitle={chapterDisplayTitle}
                        onAuthenticate={handleAuthenticate}
                        alternative={alternateChapter && alternateChapterIndex >= 0 ? {
                            href: readerChapterPath(book.id, alternateChapter.id),
                            access: alternateChapter.accessLabel === 'FULL' ? 'FULL' : alternateChapter.accessLabel === 'PREVIEW' ? 'PREVIEW' : 'UNKNOWN',
                            title: chapterDestinationTitle(alternateChapterIndex, Boolean(book.chapterRosterIncomplete)),
                            onOpen: keyboard => goToChapter(alternateChapterIndex, keyboard),
                        } : undefined}
                    />
                ) : null}

                {/* A calm chapter ending: react, continue, or return to the story. */}
                {chapterContent.access === 'FULL' && !isEmptyFullChapter ? <section className="reader-chapter-end" onFocusCapture={revealFocusedReaderAction}>
                    <span className="reader-end-kicker">{nextReleasedIndex >= 0 ? 'End of chapter' : (earlierReleaseUnconfirmed || laterReleaseUnknown || currentReleaseUnconfirmed || releaseTimePassed || pastCalendarRelease || completedReleaseUnconfirmed) ? 'Release status unavailable' : storyComplete ? 'Story complete' : allReleasedRead ? 'Up to date' : 'End of chapter'}</span>
                    <h2 id="reader-chapter-end-heading" dir={nextReleasedIndex >= 0 ? 'auto' : undefined}>{nextReleasedIndex >= 0 ? chapterDestinationTitle(nextReleasedIndex, nextSequenceUnconfirmed) : currentReleaseUnconfirmed ? 'End of this chapter' : laterReleaseUnknown || releaseTimePassed || pastCalendarRelease || completedReleaseUnconfirmed ? 'The latest confirmed chapter' : earlierReleaseUnconfirmed ? 'You caught up with the confirmed chapters' : storyComplete ? <>You finished <bdi dir="auto" className="[overflow-wrap:anywhere]">{storyDisplayTitle}</bdi></> : allReleasedRead ? <>You’re caught up with <bdi dir="auto" className="[overflow-wrap:anywhere]">{storyDisplayTitle}</bdi></> : 'The final released chapter'}</h2>
                    <p>{nextReleasedIndex >= 0 ? (nextSequenceUnconfirmed ? 'This is the next chapter WordWeft could confirm. There may be chapters in between.' : nextChapterRequiresSignIn ? 'You’ll need to sign in to read the next chapter.' : nextChapterIsPreview ? 'A preview of the next chapter is available.' : nextChapterAccessUnknown ? 'WordWeft couldn’t confirm access to the next chapter.' : 'The next chapter is ready when you are.') : currentReleaseUnconfirmed ? 'WordWeft couldn’t confirm the release status of this chapter. Return to the story for the latest chapter list.' : laterReleaseUnknown || releaseTimePassed || pastCalendarRelease || completedReleaseUnconfirmed ? 'WordWeft couldn’t confirm whether later chapters are available. Check the story for updates.' : earlierReleaseUnconfirmed ? 'WordWeft couldn’t confirm whether some earlier chapters were released. Check the story for its latest chapter list.' : storyComplete ? (writerName ? <>You reached the final page of <bdi dir="auto">{writerName}</bdi>'s story.</> : 'You reached the final page of this story.') : allReleasedRead ? (currentUser ? 'You’ve reached the latest chapter.' : 'You’ve reached the latest chapter. Sign in to save your reading place.') : earlierUnfinished ? earlierResumeDescription : 'Return to the story to explore any chapters you have yet to read.'}</p>
                    <div className="reader-end-primary-actions">
                        {nextReleasedIndex >= 0 ? (
                            <a className="reader-next-chapter-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" href={readerChapterPath(book.id, book.chapters[nextReleasedIndex].id)} aria-describedby="reader-chapter-end-heading" onClick={event => {
                                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
                                event.preventDefault();
                                goToChapter(nextReleasedIndex, event.detail === 0);
                            }}><span className="min-w-0 [overflow-wrap:anywhere]">{nextChapterRequiresSignIn ? `Open ${nextChapterKind} (sign-in required)` : nextChapterIsPreview ? `Preview ${nextChapterKind}` : nextChapterAccessUnknown ? `Check access to ${nextChapterKind}` : `Read ${nextChapterKind}`}</span> <ChevronRightIcon className="w-5 h-5 shrink-0" aria-hidden="true" /></a>
                        ) : (
                            <a className="reader-next-chapter-link reader-return-story-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" href={`/book/${encodeURIComponent(book.id)}`} onClick={event => {
                                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
                                event.preventDefault();
                                handleReturnToStory(event.detail === 0 && document.activeElement === event.currentTarget);
                            }}>Return to story <ChevronRightIcon className="w-5 h-5" aria-hidden="true" /></a>
                        )}
                    </div>
                    {earlierUnfinished && <a className="mt-2 inline-flex min-h-11 max-w-full items-center font-semibold underline underline-offset-4 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" href={readerChapterPath(book.id, earlierUnfinished.id)} onClick={event => {
                        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
                        event.preventDefault();
                        goToChapter(earlierUnfinishedIndex, event.detail === 0, true);
                    }}><span>{book.chapterRosterIncomplete ? 'Resume earlier chapter' : `Resume Chapter ${(earlierUnfinishedIndex + 1).toLocaleString()}`}{earlierUnfinishedTitle && <>: <bdi dir="auto">{earlierUnfinishedTitle}</bdi></>}</span></a>}
                    {nextReleasedIndex < 0 && <div className="reader-ending-context">{endingStatus === 'completed' ? <>{upcomingReleaseLabel && <p>Another chapter is scheduled for <time dateTime={upcomingReleaseLabel.iso}>{upcomingReleaseLabel.display}</time>.</p>}{calendarReleaseAnnouncement && <p>{calendarReleaseAnnouncement}</p>}{releaseTimePassed && <p>The scheduled time has passed. Check the story for the latest release.</p>}{laterChapterScheduled && !upcomingReleaseLabel && !calendarReleaseAnnouncement && !releaseTimePassed && <p>{listedReleaseNotice}</p>}{completedReleaseUnconfirmed && <p>The next release announcement has no confirmed date. Check the story for updates.</p>}<a href={`/book/${encodeURIComponent(book.id)}?tab=reviews`}>Rate or review this story</a><a href="/category">Find your next story</a></> : <><p>{calendarReleaseAnnouncement ?? (Number.isFinite(nextReleaseTime)
                        ? upcomingReleaseLabel ? <>Next chapter scheduled for <time dateTime={upcomingReleaseLabel.iso}>{upcomingReleaseLabel.display}</time>.</> : 'The scheduled time has passed. Check the story for the latest release.'
                        : laterChapterScheduled ? listedReleaseNotice : hasReleaseAnnouncement ? 'The next release date is unavailable. Check the story for the latest information.' : laterReleaseUnknown ? null : endingStatus === 'hiatus' ? 'This story is on hiatus. No next release has been announced.' : 'The writer has not announced the next release yet.')}</p>{writerId && currentUser?.id !== writerId && (!followStatusAvailable ? <p>Follow status unavailable. <a href={`/author/${encodeURIComponent(writerId)}`}>View writer profile</a></p> : <button type="button" aria-disabled={readerAccountActionPending || currentUser?.following.includes(writerId) || undefined} aria-busy={readerAccountAction === 'follow' || undefined} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-describedby={endingFollowError?.bookId === book.id && endingFollowError.chapterId === chapter.id && endingFollowError.userId === currentUser?.id ? "reader-ending-follow-error" : undefined} onClick={async event => { if (readerAccountActionPending || currentUser?.following.includes(writerId)) return; if (!currentUser) { handleAuthenticate('login'); return; } endingFollowOrigin.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null; setEndingFollowError(null); setReaderAccountAction('follow'); try { const confirmed = await api.followUser(writerId); if (confirmed?.id !== writerId || confirmed.isFollowing !== true) { setEndingFollowError({ bookId: book.id, chapterId: chapter.id, userId: currentUser.id, unconfirmed: true }); return; } endingFollowOrigin.current = null; latestReaderAccountRevision.current += 1; onFollowingChange(writerId, true); } catch { setEndingFollowError({ bookId: book.id, chapterId: chapter.id, userId: currentUser.id }); } finally { setReaderAccountAction(null); } }}>{currentUser?.following.includes(writerId) ? 'Following writer' : readerAccountAction === 'follow' ? 'Following…' : !currentUser ? 'Sign in to follow writer' : 'Follow writer for new releases'}</button>)}
                    {writerId && endingFollowError?.bookId === book.id && endingFollowError.chapterId === chapter.id && endingFollowError.userId === currentUser?.id && followStatusAvailable && !currentUser?.following.includes(writerId) && <p id="reader-ending-follow-error" ref={endingFollowFeedback} tabIndex={-1} role="alert" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{endingFollowError.unconfirmed ? <>WordWeft didn’t confirm this follow. <a href={`/author/${encodeURIComponent(writerId)}`} className="max-[720px]:inline-flex max-[720px]:min-h-11 max-w-full items-center [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Check the writer’s profile</a> before trying again.</> : "Could not follow this writer. Please try again."}</p>}
                    </>}</div>}
                    <div className="reader-end-secondary-actions">
                        <button onClick={handleToggleLike} aria-describedby={[chapterLikeError ? "reader-action-error-message" : null, chapterLikeTallyUnconfirmed && !checkingChapterLike ? "reader-ending-like-count-unavailable" : null].filter(Boolean).join(' ') || undefined} aria-label={currentUser ? checkingChapterLike ? "Check chapter like" : "Like chapter" : undefined} aria-pressed={currentUser && !checkingChapterLike ? chapterIsLiked : undefined} aria-disabled={chapterLikeSaving || undefined} aria-busy={chapterLikeSaving} className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${chapterIsLiked ? 'active' : ''}`}>
                            {chapterIsLiked ? <HeartIconSolid className="w-5 h-5" /> : <HeartIcon className="w-5 h-5" />}
                            <span>{!currentUser ? 'Sign in to like chapter' : checkingChapterLike ? chapterLikeSaving ? 'Checking like…' : 'Check chapter like' : chapterIsLiked ? 'Liked' : 'Like chapter'}</span>{!checkingChapterLike && (chapterLikeTallyUnconfirmed ? <small id="reader-ending-like-count-unavailable">Like count unavailable</small> : typeof chapter.likesCount === "number" && Number.isSafeInteger(chapter.likesCount) && chapter.likesCount >= 0 && <small>{chapter.likesCount.toLocaleString()}</small>)}
                        </button>
                        <button onClick={() => openChapterShare()} aria-haspopup="dialog" aria-controls={isShareModalOpen ? "reader-share-dialog" : undefined}><ShareIcon className="w-5 h-5" /><span>{canShareChapterLink ? 'Share' : readerShareLabel}</span></button>
                        <button onClick={() => openCommentDrawer(null)}><ChatBubbleLeftIcon className="w-5 h-5" aria-hidden="true" /><span>Discuss</span>{discussionCountLabel && <small>{discussionCountLabel}</small>}</button>
                    </div>
                    <p className="reader-copyright">{writerName ? <>Story by <bdi dir="auto" className="[overflow-wrap:anywhere]">{writerName}</bdi>.</> : 'Author unavailable.'}</p>
                    <a href={discussLink(book.id, chapter.id, Boolean(writerId && currentUser?.id === writerId))} className="inline-flex items-center gap-2 text-sm font-semibold text-accent mt-4 hover:underline max-[720px]:min-h-11 max-[720px]:underline max-[720px]:underline-offset-4"><ChatBubbleLeftIcon className="w-4 h-4" />Discuss in Community</a>
                </section> : null}
                {chapterContent.access === 'FULL' && !isEmptyFullChapter && <div className="reader-save-status" onFocusCapture={revealFocusedReaderAction}>{!currentUser ? <button ref={savePlaceSignIn} type="button" className="min-h-11 font-semibold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                    const entry = readHistoryState().wordWeftEntryId;
                    updateHistoryState({ wordWeftReaderSavePlaceSignInReturn: entry && event.detail === 0 && document.activeElement === event.currentTarget
                        ? { entry, path: routePath(), bookId: book.id, chapterId: chapter.id } : undefined });
                    handleAuthenticate('login');
                }}>Sign in to save your reading place</button> : <span id="reader-saved-place-status" role="status" aria-atomic="true" ref={progressStatusLabel} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{(progressLoadState === 'loading' || progressLoadState === 'retrying') ? 'Checking your saved reading place…' : progressLoadState !== 'idle' ? 'Your saved place couldn’t load. Reading stays available here.' : !chapterProgressSyncAvailable ? 'Your reading place won’t sync until this chapter’s release is confirmed.' : progressSaveState === 'saving' ? 'Saving your place…' : progressSaveState === 'saved' ? 'Saved online' : progressSaveState === 'error' ? 'Your place hasn’t synced yet.' : 'Your reading place syncs as you read'}</span>}{(progressLoadState === 'error' || progressLoadState === 'retrying') ? <button type="button" aria-describedby="reader-saved-place-status" aria-busy={progressLoadState === 'retrying' || undefined} aria-disabled={progressLoadState === 'retrying' || undefined} onClick={event => {
                    if (!retryLoadProgress.current || progressLoadState === 'retrying') return;
                    keyboardProgressRetry.current = event.detail === 0 ? event.currentTarget : null;
                    setProgressLoadState('retrying');
                    void retryLoadProgress.current();
                }}>{progressLoadState === 'retrying' ? 'Loading saved place…' : 'Retry loading saved place'}</button> : chapterProgressSyncAvailable && progressSaveState === 'error' && <button type="button" aria-describedby="reader-saved-place-status" onClick={event => {
                    const observation = observedProgressRef.current.get(chapter.id);
                    if (observation) observation.dirty = true;
                    if (event.detail === 0 && document.activeElement === event.currentTarget) progressStatusLabel.current?.focus({ preventScroll: true });
                    saveProgress();
                }}>Retry saving your place</button>}{readingMinutes !== null && <span>{wordCount !== null && wordCount < READER_WORDS_PER_MINUTE && scrollProgress < 100 ? readerMinuteLabel(wordCount) : `${Math.max(0, Math.ceil(readingMinutes * (1 - scrollProgress / 100))).toLocaleString()} min`} left in this chapter</span>}</div>}
            </div>
            {chapterContent.access === 'FULL' && <aside className="reader-conversation-rail"><span className="ww-page-eyebrow">Chapter conversation</span><h2>A thought to share?</h2><p>{isEmptyFullChapter ? 'Chapter text isn’t available. Use All discussions to see the chapter conversation.' : 'Open a paragraph thread, or join the conversation at the end.'}</p><button onClick={handleToggleLike} aria-describedby={chapterLikeError ? "reader-action-error-message" : undefined} aria-disabled={chapterLikeSaving || undefined} aria-busy={chapterLikeSaving} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-pressed={currentUser && !checkingChapterLike ? chapterIsLiked : undefined}>{!currentUser ? 'Sign in to like chapter' : checkingChapterLike ? chapterLikeSaving ? 'Checking like…' : 'Check chapter like' : chapterIsLiked ? 'Liked' : 'Like chapter'}{chapterIsLiked ? <HeartIconSolid className="w-5 h-5" /> : <HeartIcon className="w-5 h-5" />}</button><button className="reader-conversation-count" onClick={() => openCommentDrawer(null)}>{discussionCountLabel && `${discussionCountLabel} · `}All discussions</button></aside>}
            <aside className="reader-outline-rail" aria-label="Story chapters"
                onFocusCapture={event => {
                    if (event.target instanceof HTMLElement) focusedOutlineControl.current = event.target;
                }}
                onBlurCapture={event => {
                    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                    if (event.relatedTarget || event.currentTarget.getClientRects().length) focusedOutlineControl.current = null;
                }}>
                <div><span>YOUR CURRENT READ</span><h2 dir="auto" className="[overflow-wrap:anywhere]">{storyDisplayTitle}</h2>
                    {book.chapterRosterIncomplete && <p id="reader-outline-incomplete" className="mt-2 text-xs [overflow-wrap:anywhere]">Some chapters couldn’t be loaded. Numbers are unconfirmed.</p>}
                    {(book.chapters.length > 12 || outlineOverflows) && <button ref={outlineJumpButton} type="button" className="min-h-11 text-xs font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                        const list = outlineChapterList.current;
                        const current = list?.querySelector<HTMLElement>('[aria-current="page"]');
                        if (!list || !current) return;
                        const target = current.getBoundingClientRect();
                        const bounds = list.getBoundingClientRect();
                        list.scrollTo({ top: list.scrollTop + target.top - bounds.top - (list.clientHeight - target.height) / 2, behavior: 'instant' });
                        const railBounds = list.closest('.reader-outline-rail')?.getBoundingClientRect();
                        const currentBounds = current.getBoundingClientRect();
                        if (railBounds && (currentBounds.top < railBounds.top || currentBounds.bottom > railBounds.bottom)) {
                            current.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
                        }
                        if (event.detail === 0) {
                            const target = current instanceof HTMLAnchorElement ? current : current.closest<HTMLElement>('[data-reader-current-row]');
                            target?.focus({ preventScroll: true });
                        }
                    }}>Jump to current chapter</button>}
                </div>
                <nav ref={outlineChapterList} aria-label="Chapter outline" aria-describedby={book.chapterRosterIncomplete ? "reader-outline-incomplete" : undefined} onKeyDown={handleChapterListKeys}>{book.chapters.map((item, index) => {
                    const released = item.status === 'published';
                    const current = index === currentChapterIndex ? 'page' : undefined;
                    const needsSignIn = index === currentChapterIndex ? chapterContent.access === 'AUTH_REQUIRED' : !currentUser && item.accessLabel === 'SIGN_IN';
                    const previewOnly = index === currentChapterIndex ? chapterContent.access === 'PREVIEW' : item.accessLabel === 'PREVIEW';
                    const accessUnconfirmed = index !== currentChapterIndex && readerAccessUnconfirmed(item.accessLabel);
                    const row = <><span>{book.chapterRosterIncomplete ? 'LISTED CHAPTER' : `CHAPTER ${(index + 1).toLocaleString()}`}{!released ? (item.status === 'draft' || item.status === 'scheduled' ? ' · NOT RELEASED' : ' · RELEASE STATUS UNAVAILABLE') : needsSignIn ? ' · SIGN IN TO READ' : previewOnly ? ' · PREVIEW' : accessUnconfirmed ? ' · ACCESS UNCONFIRMED' : ''}</span><strong dir="auto">{readerContentsTitle(item)}</strong></>;
                    const unavailable = <button key={item.id} type="button" disabled aria-current={current}>{row}</button>;
                    if (!released && current) {
                        const status = item.status === 'draft' || item.status === 'scheduled' ? 'Not released' : 'Release status unavailable';
                        return <div key={item.id} role="group" data-reader-current-row tabIndex={-1}
                            aria-label={`Current chapter${book.chapterRosterIncomplete ? '' : ' ' + (index + 1).toLocaleString()}: ${readerContentsTitle(item)}. ${status}.`}
                            className="rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--reader-accent)]">{unavailable}</div>;
                    }
                    return released ? <a key={item.id} data-contents-chapter-id={item.id} href={readerChapterPath(book.id, item.id)} aria-current={current} onClick={event => {
                        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return;
                        event.preventDefault();
                        openChapterFromContents(index, event.detail === 0);
                    }}>{row}</a> : unavailable;
                })}</nav>
                <footer>{isEmptyFullChapter ? <span>Reading progress unavailable</span> : chapterContent.access === 'FULL' ? <><span>{displayScrollPercent} of this chapter · {readingEstimateLabel}</span><progress value={scrollProgress} max={100} aria-label="Reading progress" aria-valuetext={`${displayScrollPercent} of this chapter`} /></> : <span>{isPreview ? readingEstimateLabel : 'Sign in to read this chapter'}</span>}</footer>
            </aside>
            {chapterContent.access !== 'AUTH_REQUIRED' && !isEmptyFullChapter && <aside className="reader-margin-progress" aria-label={isPreview ? 'Chapter preview' : 'Chapter progress'}>{isPreview ? <small>{readingEstimateLabel}</small> : <><span aria-label={displayScrollPercent}>{underOnePercent ? `<${onePercent}` : displayScrollPercent}</span><i><span style={{ height: `${scrollProgress}%` }} /></i>{readingMinutes !== null && wordCount !== null && <small>{readerMinuteLabel(wordCount)}</small>}</>}</aside>}

            {/* Discussion Section (Bottom) */}
            {chapterContent.access === 'FULL' ? <section className="reader-discussion max-w-4xl mx-auto w-full px-6 py-12 border-t border-gray-200 dark:border-dark-border bg-black/5 dark:bg-white/5 rounded-t-3xl" onFocusCapture={revealFocusedReaderAction}>
                <div className="reader-discussion-head flex items-center justify-between mb-8">
                    <h2 ref={inlineDiscussionHeading} tabIndex={-1} className="font-sans text-2xl font-bold dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                        Chapter Discussion {discussionHeadingCount && <span className="text-base font-normal text-gray-500">({discussionHeadingCount})</span>}
                    </h2>
                    <button
                        onClick={() => currentUser ? openCommentDrawer(null, 'chapter') : handleAuthenticate('login')}
                        className="bg-accent text-white font-sans font-semibold px-4 py-2 rounded-lg hover:bg-primary transition-colors text-sm"
                    >
                        {currentUser ? 'Add General Comment' : 'Sign in to comment'}
                    </button>
                </div>

                <div ref={inlineDiscussionResults} tabIndex={-1} className="space-y-6">
                    {commentsError && <div role="alert" className="reader-thread-error"><span id="reader-inline-comment-error">{commentsError}</span><button ref={inlineDiscussionRetry} type="button" aria-describedby="reader-inline-comment-error" onClick={retryInlineDiscussion}>Retry comments</button></div>}
                    {discussionLoading && <p role="status">Loading comments…</p>}
                    {visibleComments !== comments && !commentsError && !discussionLoading &&
                        <p role="status" className="text-sm">Some replies can’t be shown because their earlier comments are unavailable.</p>}
                    {previewDiscussionRoots.length === 0 && visibleComments === comments && !commentsError && !discussionLoading ? (
                        <p className="text-center text-gray-500 py-8">No discussions yet.</p>
                    ) : (
                        previewDiscussionRoots.slice(0, 3).map(comment => {
                            const identity = readerCommentIdentity(comment);
                            const passageIndex = hasReaderPassageDestination(comment.paragraphIndex, isEmptyFullChapter ? undefined : passageTexts.length) ? comment.paragraphIndex : null;
                            const openLabel = comment.paragraphIndex === null ? 'Open chapter discussion' : passageIndex === null
                                ? 'Open discussion'
                                : `Open paragraph ${(passageIndex + 1).toLocaleString()} discussion`;
                            const portrait = <ResilientImage src={comment.user?.avatarUrl} alt="" fallbackLabel={identity.name} className="w-10 h-10 rounded-full flex-shrink-0" />;
                            return (
                                <div
                                    key={comment.id}
                                    className="reader-discussion-card cursor-pointer transition-colors"
                                    onClick={event => {
                                        if (event.target instanceof Element && event.target.closest('a[href], button')) return;
                                        const selection = window.getSelection();
                                        if (selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true)) return;
                                        openCommentDrawer(passageIndex, undefined, comment.id);
                                    }}
                                >
                                    <div className="flex items-start gap-4">
                                        {identity.href ? <a href={identity.href} tabIndex={-1} aria-hidden="true" className="shrink-0">{portrait}</a>
                                            : <span className="shrink-0" aria-hidden="true">{portrait}</span>}
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                                                <h3 className="reader-discussion-author min-w-0 flex-[1_1_9rem] [overflow-wrap:anywhere] font-sans font-bold">
                                                    {identity.href ? <a href={identity.href} className="hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><bdi dir="auto">{identity.name}</bdi></a> : <bdi dir="auto">{identity.name}</bdi>}
                                                </h3>
                                                <ReaderCommentDate className="reader-discussion-date min-w-0 max-w-full shrink-0 text-xs [overflow-wrap:anywhere]" value={comment.createdAt} />
                                            </div>

                                            {passageIndex !== null ? (
                                                <button
                                                    onClick={event => {
                                                        event.stopPropagation();
                                                        const index = passageIndex;
                                                        if (!document.getElementById(`paragraph-${index}`)) {
                                                            setUnavailableDiscussionPassage({ bookId: book.id, chapterId: chapter.id, commentId: comment.id });
                                                            return;
                                                        }
                                                        setUnavailableDiscussionPassage(null);
                                                        scrollToParagraph(index, undefined, { openDisclosures: true });
                                                    }}
                                                    className="reader-passage-context w-full text-left mt-2 mb-3 border-l-4 p-3 rounded-r-lg transition-colors group"
                                                >
                                                    <p className="reader-passage-context-label text-xs font-bold uppercase mb-1 flex items-center gap-2">
                                                        In response to paragraph #{(passageIndex + 1).toLocaleString()}
                                                        <span className="opacity-0 group-hover:opacity-100 transition-opacity text-accent">Jump to paragraph ↗</span>
                                                    </p>
                                                </button>
                                            ) : comment.paragraphIndex !== null && <p className="reader-passage-context mt-2 mb-3 p-3 text-sm">Passage location unavailable.</p>}

                                            {unavailableDiscussionPassage?.bookId === book.id && unavailableDiscussionPassage.chapterId === chapter.id && unavailableDiscussionPassage.commentId === comment.id && (
                                                <p role="alert" className="reader-thread-error">This passage is no longer available. You can still open its discussion below.</p>
                                            )}
                                            <p dir="auto" className="reader-discussion-copy mt-2 [overflow-wrap:anywhere] leading-relaxed text-start whitespace-pre-line [unicode-bidi:plaintext]">{comment.content}</p>

                                            {comments.filter(r => r.parentId === comment.id).length > 0 && (
                                                <div className="reader-discussion-replies mt-3 text-xs font-semibold flex items-center gap-1">
                                                    <ArrowUturnLeftIcon className="w-3 h-3" />
                                                    {comments.filter(r => r.parentId === comment.id).length.toLocaleString()} {comments.filter(r => r.parentId === comment.id).length === 1 ? 'Reply' : 'Replies'}
                                                </div>
                                            )}

                                            <button
                                                type="button"
                                                className="reader-discussion-open mt-3 inline-flex items-center rounded-sm text-xs font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[640px]:min-h-11 [@media(pointer:coarse)]:min-h-11"
                                                aria-label={`${openLabel} from ${identity.name}`}
                                                onClick={(event) => { event.stopPropagation(); openCommentDrawer(passageIndex, undefined, comment.id); }}
                                            >
                                                {openLabel}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })
                    )}
                    {previewDiscussionRoots.length > 3 && (
                        <button onClick={() => openCommentDrawer(null)} className="w-full py-3 text-center text-accent font-sans font-semibold hover:underline">View All Discussions</button>
                    )}
                </div>
            </section> : null}

            {/* Reader Settings Sheet */}
            {preferencesPresent && <div className="ww-presence fixed inset-0 z-[36]" data-state={isSettingsPanelVisible ? 'open' : 'closed'} inert={!isSettingsPanelVisible} aria-hidden={!isSettingsPanelVisible || undefined}><div className="reader-settings-backdrop reader-settings-backdrop-open" onClick={() => setIsSettingsPanelVisible(false)} />
            <div ref={preferencesDialogRef} tabIndex={-1} id="reader-appearance-sheet" className="reader-settings-panel reader-settings-panel-open" role="dialog" aria-modal="true" aria-label="Reading preferences">
                <div className="reader-settings-heading">
                    <div><span role="heading" aria-level={2} tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Reading preferences</span><p role="status">{canSaveAppearance
                        ? canSaveAtmosphere && canSaveQuietControls && canSaveSingleKeyShortcuts ? 'Saved automatically on this device' : 'Some settings apply now but couldn’t be saved on this device.'
                        : 'Appearance changes apply here, but this browser couldn’t save them.'}</p></div>
                    <button onClick={() => setIsSettingsPanelVisible(false)} aria-label="Close preferences"><XMarkIcon className="w-5 h-5" /></button>
                </div>
                <div className="reader-setting-grid">
                    <div className="reader-setting-group reader-setting-group-wide"><label><input type="checkbox" checked={quietControls} aria-describedby="reader-quiet-controls-help" onChange={event => setQuietControls(event.target.checked)} /> Quiet controls</label><p id="reader-quiet-controls-help">Hide controls as you scroll down. Show reading controls or press any key to bring them back.</p>{!canSaveQuietControls && <p role="status">Quiet controls work while you read, but this browser couldn’t save that setting.</p>}</div>
                    <div className="reader-setting-group">
                        <label>Theme</label>
                        <div className="reader-theme-options" role="group" aria-label="Reading theme">
                            <button onClick={() => changeAppearance(() => { setLampMode('off'); setContentTheme('light'); })} aria-pressed={contentTheme === 'light'} className={contentTheme === 'light' ? 'active' : ''}><i className="reader-swatch-light" /><span>{contentTheme === "light" && <span className="reader-theme-check mr-1" aria-hidden="true">✓</span>}Paper</span></button>
                            <button onClick={() => changeAppearance(() => { setLampMode('off'); setContentTheme('sepia'); })} aria-pressed={contentTheme === 'sepia'} className={contentTheme === 'sepia' ? 'active' : ''}><i className="reader-swatch-sepia" /><span>{contentTheme === "sepia" && <span className="reader-theme-check mr-1" aria-hidden="true">✓</span>}Sepia</span></button>
                            <button onClick={() => changeAppearance(() => setContentTheme('dark'))} aria-pressed={contentTheme === 'dark'} className={contentTheme === 'dark' ? 'active' : ''}><i className="reader-swatch-dark" /><span>{contentTheme === "dark" && <span className="reader-theme-check mr-1" aria-hidden="true">✓</span>}Night</span></button>
                        </div>
                    </div>
                    <div className="reader-setting-group reader-setting-group-wide">
                        <label>Lamp Reading</label>
                        <div className="reader-segmented" role="group" aria-label="Lamp Reading" aria-describedby={pointerLimit ? "reader-lamp-theme-help reader-lamp-pointer-help" : "reader-lamp-theme-help"}>{(['off', 'reading', 'pointer'] as const).map(value => <button key={value} ref={value === 'pointer' ? lampPointerButton : value === 'reading' ? lampReadingPositionButton : undefined} type="button" aria-pressed={activeLampMode === value} disabled={value === 'pointer' && !!pointerLimit} className={`${activeLampMode === value ? 'active ' : ''}disabled:cursor-not-allowed disabled:opacity-40`} onClick={() => {
                            setLampMode(value);
                            if (value !== 'off' && contentTheme !== 'dark') changeAppearance(() => setContentTheme('dark'));
                        }}>{activeLampMode === value && <span className="reader-option-check mr-1" data-selected-mark aria-hidden="true">✓</span>}{value === 'off' ? 'Off' : value === 'reading' ? 'Reading position' : 'Pointer'}</button>)}</div>
                        <p id="reader-lamp-theme-help">Turning on Lamp Reading switches the page to Night. Choosing Paper or Sepia turns the lamp off. Turning only the lamp off leaves Night selected. Text stays readable everywhere.</p>
                        {pointerLimit && <div id="reader-lamp-pointer-help">
                            <p>{pointerLimit === 'mouse' ? 'Pointer needs a mouse. The light can use your reading position instead.' : 'Pointer is off with reduced motion. The light can use your reading position instead.'}</p>
                            {lampMode === 'pointer' && <p>Your saved Pointer mode is temporarily using Reading position here.</p>}
                        </div>}
                    </div>
                    <div className="reader-setting-group reader-setting-group-wide">
                        <label>Passage atmospheres</label>
                        <div className="reader-segmented" role="group" aria-label="Atmosphere intensity" aria-describedby="reader-atmosphere-help">{(['full', 'subtle', 'off'] as const).map(value => <button key={value} type="button" aria-pressed={atmosphereIntensity === value} className={atmosphereIntensity === value ? 'active' : ''} onClick={() => setAtmosphereIntensity(value)}>{atmosphereIntensity === value && <span className="reader-option-check mr-1" data-selected-mark aria-hidden="true">✓</span>}{value === 'full' ? 'Full' : value === 'subtle' ? 'Subtle' : 'Off'}</button>)}</div>
                        <p id="reader-atmosphere-help">Follows the writer’s passage moods. Reduced motion keeps the atmosphere still.</p>
                        {!canSaveAtmosphere && <p role="status">Atmosphere changes apply here, but this browser couldn’t save that setting.</p>}
                    </div>
                    <div className="reader-setting-group">
                        <label>Type size</label>
                        <div className="reader-stepper" role="group" aria-label="Type size" aria-describedby="reader-text-size-range">
                            <button type="button" aria-label="Decrease text size" aria-describedby={fontSize <= MIN_READER_TEXT_SIZE ? "reader-min-text-size" : undefined} aria-disabled={fontSize <= MIN_READER_TEXT_SIZE || undefined} tabIndex={fontSize <= MIN_READER_TEXT_SIZE ? -1 : 0} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => { if (!(fontSize <= MIN_READER_TEXT_SIZE)) changeAppearance(() => setFontSize(size => Math.max(MIN_READER_TEXT_SIZE, size - 1))); }}>A−</button>
                            <strong aria-live="polite">{fontSize.toLocaleString()}px</strong>
                            <button type="button" aria-label="Increase text size" aria-describedby={fontSize >= MAX_READER_TEXT_SIZE ? "reader-max-text-size" : undefined} aria-disabled={fontSize >= MAX_READER_TEXT_SIZE || undefined} tabIndex={fontSize >= MAX_READER_TEXT_SIZE ? -1 : 0} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => { if (!(fontSize >= MAX_READER_TEXT_SIZE)) changeAppearance(() => setFontSize(size => Math.min(MAX_READER_TEXT_SIZE, size + 1))); }}>A+</button>
                        </div>
                        {fontSize <= MIN_READER_TEXT_SIZE && <p id="reader-min-text-size">Minimum text size</p>}
                        {fontSize >= MAX_READER_TEXT_SIZE && <p id="reader-max-text-size">Maximum text size</p>}
                        <button type="button" className="min-h-11 px-2 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2 aria-disabled:opacity-60" aria-disabled={fontSize === defaultReaderTextSize || undefined} onClick={() => { if (fontSize !== defaultReaderTextSize) changeAppearance(() => setFontSize(defaultReaderTextSize)); }}>Reset text size</button>
                        <p id="reader-text-size-range">Text size ranges from {MIN_READER_TEXT_SIZE.toLocaleString()} to {MAX_READER_TEXT_SIZE.toLocaleString()} pixels.</p>
                    </div>
                    <div className="reader-setting-group">
                        <label>Typeface</label>
                        <div className="reader-segmented" role="group" aria-label="Typeface"><button onClick={() => changeAppearance(() => setReaderFont('literary'))} aria-pressed={readerFont === 'literary'} className={readerFont === 'literary' ? 'active' : ''}>{readerFont === 'literary' && <span className="reader-option-check mr-1" aria-hidden="true">✓</span>}Literary</button><button onClick={() => changeAppearance(() => setReaderFont('modern'))} aria-pressed={readerFont === 'modern'} className={readerFont === 'modern' ? 'active' : ''}>{readerFont === 'modern' && <span className="reader-option-check mr-1" aria-hidden="true">✓</span>}Modern</button></div>
                    </div>
                    <div className="reader-setting-group">
                        <label>Page width</label>
                        <div ref={readerWidthOptions} className="reader-segmented reader-width-options focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="group" aria-label="Page width" tabIndex={readerWidthFitsViewport ? 0 : undefined}
                            aria-describedby={readerWidthFitsViewport ? 'reader-width-fitted' : wideWidthStillFitted ? 'reader-width-wide-fitted' : undefined}>
                            {(['narrow', 'standard', 'wide'] as const).map(width => <button key={width} type="button"
                                onClick={() => changeAppearance(() => setReaderWidth(width))} disabled={readerWidthFitsViewport}
                                aria-pressed={readerWidth === width} className={`${readerWidth === width ? 'active' : ''} disabled:cursor-not-allowed disabled:opacity-50`}>
                                {readerWidth === width && <span className="reader-option-check" data-selected-mark aria-hidden="true">✓</span>}{width.charAt(0).toUpperCase() + width.slice(1)}
                            </button>)}
                        </div>
                        {readerWidthFitsViewport && <p id="reader-width-fitted">This page fits your screen. Saved width: {readerWidth.charAt(0).toUpperCase() + readerWidth.slice(1)}. It applies on wider screens.</p>}
                        {!readerWidthFitsViewport && wideWidthStillFitted && <p id="reader-width-wide-fitted" role="status">Wide is selected. This page fits your screen, so it looks the same as Standard here.</p>}
                    </div>
                    <div className="reader-setting-group reader-setting-group-wide">
                        <label>Line spacing</label>
                        <div className="reader-segmented" role="group" aria-label="Line spacing"><button onClick={() => changeAppearance(() => setLineHeight(1.65))} aria-pressed={lineHeight === 1.65} className={lineHeight === 1.65 ? 'active' : ''}>{lineHeight === 1.65 && <span className="reader-option-check mr-1" aria-hidden="true">✓</span>}Compact</button><button onClick={() => changeAppearance(() => setLineHeight(1.85))} aria-pressed={lineHeight === 1.85} className={lineHeight === 1.85 ? 'active' : ''}>{lineHeight === 1.85 && <span className="reader-option-check mr-1" aria-hidden="true">✓</span>}Comfortable</button><button onClick={() => changeAppearance(() => setLineHeight(2.05))} aria-pressed={lineHeight === 2.05} className={lineHeight === 2.05 ? 'active' : ''}>{lineHeight === 2.05 && <span className="reader-option-check mr-1" aria-hidden="true">✓</span>}Airy</button></div>
                    </div>
                </div>
                <div className="reader-setting-group mt-5">
                    <label><input type="checkbox" checked={singleKeyShortcuts} aria-describedby={canSaveSingleKeyShortcuts ? "reader-shortcut-help" : "reader-shortcut-help reader-shortcut-save-warning"} onChange={event => changeSingleKeyShortcuts(event.currentTarget.checked, event.currentTarget)} /> Single-key shortcuts</label>
                    <p id="reader-shortcut-help">Turn off shortcuts for focus mode and text size. Escape still closes panels.</p>
                    {!canSaveSingleKeyShortcuts && <p id="reader-shortcut-save-warning" role="status">This change works here, but the browser couldn’t save it.</p>}
                </div>
                <div className="reader-shortcuts">{singleKeyShortcuts && <><span><kbd>F</kbd> Focus</span><span><kbd>[</kbd> Smaller text</span><span><kbd>]</kbd> Larger text</span></>}<span><kbd>Esc</kbd> Close panels</span></div>
            </div></div>}

            {/* Keep the primary authentication actions unobstructed on a locked chapter. */}
            {chapterContent.access !== 'AUTH_REQUIRED' ? <nav className={`reader-dock ${isToolbarVisible ? 'reader-dock-visible' : 'reader-dock-hidden'}`} aria-label="Reader controls">
                <button ref={dockContentsRef} aria-label="Open contents" aria-haspopup="dialog" aria-expanded={isTocVisible} aria-controls={contentsPresent ? "reader-chapter-contents-dialog" : undefined} onClick={openContents} data-label="Contents"><Bars3Icon className="w-5 h-5" /></button>
                <span className="reader-dock-divider" />
                {previousReleasedIndex >= 0 ? <a href={readerChapterPath(book.id, book.chapters[previousReleasedIndex].id)}
                    aria-label={previousDockLabel} data-chapter-destination data-label={previousDockLabel} onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        goToChapter(previousReleasedIndex, event.detail === 0);
                    }}><ChevronLeftIcon className="w-5 h-5" aria-hidden="true" /></a>
                    : <button aria-label={previousDockLabel} data-chapter-destination data-label={previousDockLabel} type="button" disabled><ChevronLeftIcon className="w-5 h-5" /></button>}
                {isEmptyFullChapter ? <span className="reader-dock-progress" aria-label="Reading progress unavailable" role="img"><strong className="col-span-3">No content</strong></span>
                    : isPreview ? <span className="reader-dock-progress" aria-label={dockPreviewLabel} role="img"><strong className="col-span-3">Preview</strong></span>
                    : <span className="reader-dock-progress" role="img" aria-label={`${dockReadingLabel}${currentReleaseUnconfirmed ? '; release status unavailable' : ''}; ${displayScrollPercent} read in this chapter`}>
                        <strong>{dockVisiblePosition}</strong>
                        <i className={dockHidesTotal ? 'col-span-2' : undefined}><span style={{ width: `${scrollProgress}%` }} /></i>
                        {!dockHidesTotal && <small>{dockChapterTotalLabel}</small>}
                    </span>}
                {nextReleasedIndex >= 0 ? <a href={readerChapterPath(book.id, book.chapters[nextReleasedIndex].id)}
                    aria-label={nextDockLabel} data-chapter-destination data-label={nextDockLabel} onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        goToChapter(nextReleasedIndex, event.detail === 0);
                    }}><ChevronRightIcon className="w-5 h-5" aria-hidden="true" /></a>
                    : <button aria-label={nextDockLabel} data-chapter-destination data-label={nextDockLabel} type="button" disabled><ChevronRightIcon className="w-5 h-5" /></button>}
                <span className="reader-dock-divider" />
                <button aria-label="Open reading appearance settings" aria-haspopup="dialog" aria-expanded={isSettingsPanelVisible} aria-controls={preferencesPresent ? "reader-appearance-sheet" : undefined} onClick={() => setIsSettingsPanelVisible(true)} className={isSettingsPanelVisible ? 'active' : ''} data-label="Appearance"><span className="reader-aa">Aa</span></button>
                <button ref={dockDiscussionRef} aria-label="Open chapter discussion" onClick={() => openCommentDrawer(null)} disabled={chapterContent.access !== 'FULL'} data-label="Discuss"><ChatBubbleLeftIcon className="w-5 h-5" /></button>
                <button aria-label="Enter focus mode" onClick={enterFocusMode} data-label="Focus"><EyeIcon className="w-5 h-5" /></button>
            </nav> : null}

            {chapterContent.access === 'FULL' ? <CommentDrawer
                isOpen={isCommentDrawerOpen}
                onClose={() => {
                    const linkedChapter = linkedDiscussionChapter.current;
                    linkedDiscussionChapter.current = null;
                    setIsCommentDrawerOpen(false);
                    setDiscussionReturnedAuthorHref(null);
                    setActiveParagraphIndex(null);
                    setDiscussionOriginPassage(null);
                    if (linkedChapter !== chapter.id) return;
                    setIsToolbarVisible(true);
                    requestAnimationFrame(() => {
                        if (activeChapterRef.current !== linkedChapter || document.activeElement !== document.body) return;
                        const discussion = dockDiscussionRef.current;
                        if (discussion?.getClientRects().length && getComputedStyle(discussion).visibility === 'visible') {
                            discussion.focus({ preventScroll: true });
                        }
                    });
                }}
                comments={comments}
                visibleComments={visibleComments}
                passageCount={isEmptyFullChapter ? 0 : passageTexts.length}
                chapterTextUnavailable={isEmptyFullChapter}
                viewerId={currentUser?.id}
                scope={discussionScope}
                initialCommentId={discussionCommentId}
                returnedAuthorHref={discussionReturnedAuthorHref}
                onLeavingForAuthor={(commentId, href, keyboard) => {
                    const entry = readHistoryState().wordWeftEntryId;
                    if (entry) updateHistoryState({ wordWeftReaderDiscussionAuthorReturn: {
                        entry, path: routePath(), bookId: book.id, chapterId: chapter.id,
                        scope: discussionScope, origin: discussionOriginPassage, commentId, href, keyboard,
                    } });
                    navigatePath(href);
                }}
                onScopeChange={scope => { setDiscussionScope(scope); setActiveParagraphIndex(scope === 'passage' ? discussionOriginPassage : null); }}
                onReturnToPassage={index => {
                    if (!document.getElementById(`paragraph-${index}`)) return false;
                    setIsCommentDrawerOpen(false);
                    setActiveParagraphIndex(null);
                    setDiscussionOriginPassage(null);
                    scrollToParagraph(index, undefined, { openDisclosures: true });
                    return true;
                }}
                commentsLoading={discussionLoading}
                commentsConfirmed={confirmedCommentsScope === commentsScope}
                commentsPartial={commentsPartial}
                commentsSettled={commentsSettled}
                commentsError={commentsError}
                onRetryComments={() => setCommentsRefresh(value => value + 1)}
                chapterKey={JSON.stringify([currentUser?.id, book.id, chapter.id])}
                chapterTitle={chapterDisplayTitle}
                paragraphIndex={activeParagraphIndex}
                originParagraphIndex={discussionOriginPassage}
                paragraphText={activeParagraphIndex !== null ? maskedPassages[activeParagraphIndex]?.text.replaceAll(HIDDEN_SPOILER_MARKER, '[spoiler hidden]') : undefined}
                onAddComment={handleAddComment}
                onCheckComment={checkReaderComment}
                onSignInToComment={currentUser ? undefined : commentId => handleAuthenticate('login', commentId, commentId ? undefined : activeParagraphIndex ?? undefined)}
                onReportComment={(comment) => currentUser ? setReportTarget({ type: 'COMMENT', id: comment.id, title: `Comment by ${readerCommentIdentity(comment).name}` }) : handleAuthenticate('login', comment.id)}
            /> : null}

            {chapterContent.access !== 'AUTH_REQUIRED' && <ReaderPassageTools open={isPassageToolsOpen} preferFindFocus={preferPassageInputFocus && passageIndex === null} preferNoteFocus={preferPassageInputFocus && passageIndex !== null} onClose={() => { setIsPassageToolsOpen(false); setFailedCrossChapterPassage(null); restoreReaderHeaderActionFocus('passages'); }} recoveredBookmarkId={failedCrossChapterPassage} isPreview={chapterContent.access === 'PREVIEW'} bookId={book.id} chapterId={chapter.id} chapters={book.chapters} chapterRosterIncomplete={book.chapterRosterIncomplete} userId={currentUser?.id} paragraphIndex={passageIndex} draftPassageText={passageIndex === null ? '' : passageTexts[passageIndex] ?? ''} findPassages={maskedPassages} matchesSavedPassage={bookmark =>
                typeof bookmark.quote === 'string' && !!normalizePassage(bookmark.quote)
                && normalizePassage(passageTexts[bookmark.paragraphIndex] ?? '') === normalizePassage(bookmark.quote)
            } onFind={scrollToParagraph} onSignIn={() => handleAuthenticate('login')} onNavigate={(bookmark, finish) => {
                const index = book.chapters.findIndex(item => item.id === bookmark.chapterId);
                const destination = book.chapters[index];
                if (!destination || destination.status !== 'published') {
                    const releaseUnconfirmed = destination ? isChapterReleaseUnknown(destination) : book.chapterRosterIncomplete;
                    finish(releaseUnconfirmed
                        ? 'WordWeft couldn’t confirm this saved chapter. Your saved excerpt stays here.'
                        : 'This saved chapter is no longer released. Your saved excerpt stays here.');
                    return;
                }
                if (index === currentChapterIndex) {
                    const resolved = resolvePassageIndex(getParagraphs(), bookmark.paragraphIndex, bookmark.quote);
                    if (resolved === null) { finish('This passage has changed. Your saved excerpt stays here.'); return; }
                    pendingPassageRef.current = null;
                    finish(null);
                    scrollToParagraph(resolved, undefined, { openDisclosures: true });
                } else {
                    pendingPassageRef.current = { bookmark, userId: currentUser?.id };
                    finish(null);
                    goToChapter(index);
                    setResumedChapterId(bookmark.chapterId);
                }
            }} />}
            <ReaderStoryBibleDialog storyTitle={storyDisplayTitle} isOpen={isStoryBibleOpen} bookId={book.id} chapterId={chapter.id} characters={characters} chapters={book.chapters} chapterRosterIncomplete={book.chapterRosterIncomplete} refreshKey={knownBibleRevision} parentCast={readerStoryCast} onClose={() => {
                setIsStoryBibleOpen(false);
                setContentsReturnedFromBible(true);
                requestAnimationFrame(() => setIsTocVisible(true));
            }} />
            <CharacterPreview
                character={activeViewingCharacter}
                isOpen={!!activeViewingCharacter}
                onClose={() => setViewingCharacter(null)}
                chapters={book.chapters}
                chapterRosterIncomplete={book.chapterRosterIncomplete}
                previewChapterId={chapter.id}
                characters={characters}
                parentCast={readerStoryCast}
                knownRevision={knownBibleRevision}
            />

            <ConfirmDialog isOpen={readerLibraryRemoval?.bookId === book.id && readerLibraryRemoval.userId === currentUser?.id}
                title={bookmarkNeedsCheck ? "Check whether this story is still in your Library" : "Remove this story from your Library?"}
                message={bookmarkNeedsCheck ? "Check your saved shelves for this story. This check will not remove anything."
                    : `“${storyDisplayTitle}” will be removed from your Library and every shelf where you saved it.`}
                confirmLabel={bookmarkNeedsCheck ? "Check library" : "Remove from Library"}
                processingLabel={bookmarkNeedsCheck ? "Checking…" : "Removing…"}
                isProcessing={readerAccountAction === 'bookmark'} error={readerLibraryRemovalError}
                tone={bookmarkNeedsCheck ? "primary" : undefined}
                onCancel={dismissReaderLibraryRemoval} onConfirm={() => void handleToggleBookmark(null, true)}
            />

            <ShareModal 
                dialogId="reader-share-dialog"
                isOpen={isShareModalOpen} 
                onClose={() => {
                    setIsShareModalOpen(false);
                    const quoteReturn = quoteCardReturnRef.current;
                    quoteCardReturnRef.current = null;
                    if (!quoteReturn) restoreReaderHeaderActionFocus('share');
                    if (quoteReturn) requestAnimationFrame(() => {
                        const { element: target, range } = quoteReturn;
                        if (!target.isConnected) return;
                        target.tabIndex = -1;
                        target.dataset.quoteReturnFocus = 'true';
                        target.addEventListener('blur', () => { delete target.dataset.quoteReturnFocus; }, { once: true });
                        target.focus({ preventScroll: true });
                        const reader = target.closest('.reader-experience');
                        const header = reader?.querySelector<HTMLElement>('.reader-header-visible');
                        const dock = reader?.querySelector<HTMLElement>('.reader-dock-visible');
                        const headerBottom = header?.getClientRects().length && getComputedStyle(header).visibility === 'visible'
                            ? header.getBoundingClientRect().bottom : 0;
                        const dockTop = dock?.getClientRects().length && getComputedStyle(dock).visibility === 'visible'
                            ? dock.getBoundingClientRect().top : window.innerHeight;
                        const selectedLine = target.contains(range.startContainer) && !range.collapsed
                            ? Array.from(range.getClientRects()).find(rect => rect.width > 0 && rect.height > 0) : null;
                        const bounds = selectedLine ?? target.getBoundingClientRect();
                        const safeTop = Math.max(8, headerBottom + 8);
                        const safeBottom = Math.min(window.innerHeight, dockTop) - 8;
                        if (safeBottom > safeTop && (bounds.top < safeTop || bounds.top + Math.min(24, bounds.height) > safeBottom)) {
                            window.scrollBy({ top: bounds.top - safeTop, behavior: 'instant' });
                        }
                    });
                }}
                book={book} 
                chapter={canShareChapterLink || selectedQuote ? chapter : undefined}
                initialTab={shareInitialTab}
                quoteText={selectedQuote || undefined}
            />
            <ChapterDisclaimerModal
                isOpen={isDisclaimerOpen}
                storyTitle={storyDisplayTitle}
                chapterTitle={chapterDisplayTitle}
                rating={book.ageRatingUnavailable ? null : book.ageRating}
                warnings={[...(book.contentWarnings || []), ...(chapter.contentWarnings || [])].filter((warning, index, all) => all.indexOf(warning) === index)}
                storyWarnings={book.contentWarnings || []}
                chapterWarnings={chapter.contentWarnings || []}
                storyNote={book.customDisclaimer}
                chapterNote={chapter.disclaimerNote}
                onContinue={withKeyboard => {
                    writeOptionalSessionValue(disclaimerKey, 'accepted');
                    setIsDisclaimerOpen(false);
                    if (withKeyboard) requestAnimationFrame(focusChapterHeading);
                }}
                onLeave={handleReturnToStory}
            />
            {reportTarget && <ReportModal isOpen onClose={() => {
                setReportTarget(null);
                if (reportTarget.type === 'CHAPTER') restoreReaderHeaderActionFocus('report');
            }} targetType={reportTarget.type} targetId={reportTarget.id} targetTitle={reportTarget.title} />}

            {/* Floating Quote Share Tooltip */}
            {quoteSpoilerChapter === chapter.id && (
                <p className="reader-quote-limit-notice" role="status">Reveal spoilers before creating a quote from this selection.</p>
            )}
            {quoteLimitChapter === chapter.id && (
                <p className="reader-quote-limit-notice" role="status">Select {MAX_READER_QUOTE_LENGTH} characters or fewer to share a quote.</p>
            )}
            {quoteTooltipPos && selectedQuote && (
                <button
                    style={{ position: 'absolute', left: `clamp(64px, ${quoteTooltipPos.x}px, calc(100vw - 64px))`, top: quoteTooltipPos.y, transform: 'translateX(-50%)' }}
                    className="ww-reader-quote-action min-h-11 z-50 bg-accent text-white text-xs font-bold px-3 py-1.5 rounded-full shadow-lg hover:bg-primary transition-colors whitespace-nowrap"
                    onMouseDown={e => e.preventDefault()}
                    onClick={event => {
                        quoteCardReturnRef.current = event.detail === 0 ? quoteSelectionAnchorRef.current : null;
                        setShareInitialTab('quote');
                        setIsShareModalOpen(true);
                        quoteSelectionAnchorRef.current = null;
                        setQuoteTooltipPos(null);
                    }}
                >
                    Share as Quote
                </button>
            )}
        </div>
    );
};
