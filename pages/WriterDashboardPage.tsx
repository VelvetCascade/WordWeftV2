import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { useReleaseClock } from '../hooks/useReleaseClock';
import { storyReleasePresentation } from '../utils/storyReleasePresentation';
import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { storyUnpublishScheduleNotice } from '../utils/publishing';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, Cloud, Heart, MessageCircle, NotebookPen, Plus, Search, Share2, Users } from 'lucide-react';
import type { User, Book, Chapter } from '../types';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { WriterQuickStart } from '../components/WriterQuickStart';
import { ShareModal } from '../components/ShareModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ResilientImage } from '../components/ResilientImage';
import { DisclosureMenu } from '../components/DisclosureMenu';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';
import { loadWriterComments, writerCommentTimestamp, writerCommentDayWithoutTimeZone, writerCommentMonthWithoutDay, writerCommentActivityTimestamp, writerCommentTargets, filterWriterComments, writerThreadReplies, writerCommentPath, isWriterCommentPassage, type WriterInboxFilter, type ReaderComment } from '../utils/writerComments';

import { WriterReplyForm } from '../components/WriterReplyForm';
import { readOptionalValue, writeOptionalValue } from '../utils/optionalStorage';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import '../styles/planning.css';
import '../styles/writer-experience.css';
import { readerConversationStats } from '../utils/writerExperience';

interface WriterDashboardProps { currentUser: User; onUserUpdate: (user: User) => void; }
import { readerPassageExcerpt } from '../utils/readingTools';

type StudioView = 'overview' | 'stories' | 'comments';
const storyStatusFilters = ['all', 'published', 'draft', 'unknown'] as const;
type StoryStatusFilter = typeof storyStatusFilters[number];
function InboxReaderMessage({ text, context }: { text: string; context: string }) {
    const [expanded, setExpanded] = useState(false);
    const messageId = React.useId();
    const messageRef = useRef<HTMLParagraphElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const keyboardToggle = useRef<HTMLElement | null>(null);
    const closeFromKeyboard = (event: React.KeyboardEvent<HTMLElement>) => {
        if (!expanded || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing
            || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const toggle = toggleRef.current;
        if (!toggle) return;
        event.preventDefault();
        event.stopPropagation();
        toggle.focus({ preventScroll: true });
        keyboardToggle.current = toggle;
        setExpanded(false);
    };
    const lines = text.split(/\r\n?|[\n\u2028\u2029]/u);
    const manyLines = lines.length > 8;
    const shortened = text.length > 1200 || manyLines;
    const linePreview = manyLines ? lines.slice(0, 6).join('\n').trimEnd() : '';
    const displayText = shortened && !expanded
        ? manyLines && linePreview.length < 1200 ? linePreview + '…' : readerPassageExcerpt(text, 1199)
        : text;
    useLayoutEffect(() => {
        const trigger = keyboardToggle.current;
        keyboardToggle.current = null;
        if (!trigger || document.activeElement !== trigger) return;
        const target = expanded ? messageRef.current : toggleRef.current;
        if (!target) return;
        target.focus({ preventScroll: true });
        if (expanded) {
            const safeTop = Math.max(window.visualViewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
            window.scrollBy({ top: target.getBoundingClientRect().top - safeTop, behavior: 'instant' });
        } else target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [expanded]);
    return <>
        <p ref={messageRef} id={messageId} dir="auto" onKeyDown={closeFromKeyboard} tabIndex={shortened && expanded ? -1 : undefined}
            className={`ww-studio-comment-content scroll-mt-[96px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${shortened && !expanded ? 'line-clamp-6' : ''}`}>{displayText}</p>
        {shortened && <button ref={toggleRef} type="button" aria-expanded={expanded} aria-controls={messageId} aria-describedby={context} onKeyDown={closeFromKeyboard} onClick={event => {
            keyboardToggle.current = event.detail === 0 ? event.currentTarget : null;
            setExpanded(value => !value);
        }} className="min-h-11 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">{expanded ? 'Show less of this comment' : 'Read full comment'}</button>}
    </>;
}

function InboxCommentDate({ value }: { value: string | null | undefined }) {
    const month = writerCommentMonthWithoutDay(value);
    if (month) return <time dateTime={month}>{new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, {
        year: 'numeric', month: 'short', timeZone: 'UTC',
    })} · Day unavailable</time>;
    const timestamp = writerCommentTimestamp(value);
    if (!Number.isFinite(timestamp) || typeof value !== 'string') return <span className="ww-studio-comment-date">Date unavailable</span>;
    const source = value.trim();
    const dayWithoutTimeZone = writerCommentDayWithoutTimeZone(source);
    if (dayWithoutTimeZone) {
        const calendarDay = new Date(`${dayWithoutTimeZone}T00:00:00Z`);
        return <time dateTime={dayWithoutTimeZone}>{calendarDay.toLocaleDateString(undefined, {
            year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
        })} · Time zone not specified</time>;
    }
    const date = new Date(timestamp);
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(source);
    const displayed = date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', ...(dateOnly ? { timeZone: 'UTC' } : {}) });
    const exact = dateOnly ? undefined : date.toLocaleString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    });
    return <time dateTime={value} title={exact}>{exact ? <><span aria-hidden="true">{displayed}</span><span className="sr-only">{exact}</span></> : displayed}</time>;
}
const inboxLabels: Record<WriterInboxFilter, string> = { all: 'All comments', new: 'New', unanswered: 'Unanswered', replied: 'Replied' };
const readView = (): StudioView => {
    const value = new URLSearchParams(window.location.search).get('view');
    return value === 'stories' || value === 'comments' ? value : 'overview';
};
const readInboxThread = () => window.location.pathname === '/write' && readView() === 'comments'
    ? new URLSearchParams(window.location.search).get('thread') || ''
    : '';
type InboxControls = { ownerId: string; filter: WriterInboxFilter; bookId: string };
const inboxControlsState = (ownerId: string): InboxControls => {
    const defaults: InboxControls = { ownerId, filter: 'all', bookId: '' };
    const saved = readHistoryState().wordWeftWriterInbox;
    if (window.location.pathname !== '/write' || readView() !== 'comments' || readInboxThread() || saved?.ownerId !== ownerId) return defaults;
    return {
        ownerId,
        filter: typeof saved.filter === 'string' && Object.hasOwn(inboxLabels, saved.filter) ? saved.filter as WriterInboxFilter : 'all',
        bookId: typeof saved.bookId === 'string' ? saved.bookId.slice(0, 200) : '',
    };
};
const storyShelfState = (ownerId: string): { filter: StoryStatusFilter; search: string } => {
    const saved = readHistoryState().wordWeftStudioStories;
    if (window.location.pathname !== '/write' || readView() !== 'stories' || saved?.ownerId !== ownerId) {
        return { filter: 'all', search: '' };
    }
    return {
        filter: storyStatusFilters.includes(saved.filter) ? saved.filter : 'all',
        search: typeof saved.search === 'string' ? saved.search : '',
    };
};
const inboxReplyGroupIsLong = (replies: readonly { comment: { content: string } }[] | undefined) => {
    if (!replies?.length) return false;
    const lines = replies.reduce((sum, { comment }) => sum + comment.content.split(/\r\n?|[\n\u2028\u2029]/u).length, 0);
    return replies.length >= 4 || lines > 8
        || replies.reduce((sum, { comment }) => sum + comment.content.length, 0) >= 700;
};
const inboxCommentContextId = (comment: Pick<ReaderComment, 'bookId' | 'chapterId' | 'id'>) => encodeURIComponent(JSON.stringify([comment.bookId, comment.chapterId, comment.id]));
const studioReaderName = (comment: ReaderComment): string =>
    studioReadableLabel(comment.user?.name) || 'Reader unavailable';

const studioInitialSegments = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const studioReaderInitials = (comment: ReaderComment): string => {
    const label = studioReaderName(comment).normalize('NFC');
    return label === 'Reader unavailable' ? 'R' : label.split(/\s+/).slice(0, 2)
        .map(word => studioInitialSegments?.segment(word).containing(0)?.segment ?? Array.from(word)[0]).join('');
};

const studioReadableLabel = (value: unknown) => typeof value === 'string'
    ? (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(value) ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : value.trim())
    : '';
const studioStoryTitle = (title: unknown) => studioReadableLabel(title) || 'Untitled story';
// Ignore Latin accents without collapsing distinct spellings in other scripts.
const normalizeStorySearch = (text: string) => text.trim()
    .replace(/[\u3000\uFF01-\uFF9F]+/gu, chunk => chunk.normalize('NFKC'))
    .replace(/[\u2010\u2011]/gu, '-').toLocaleLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/ς/gu, 'σ');
const studioOverviewCount = (value: unknown) => {
    const count = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
};
const studioPath = (book: Book) => `/write/book/${encodeURIComponent(book.id)}/manage`;
const hasChapterDestination = (chapter: Chapter) => typeof chapter.id === 'string' && Boolean(chapter.id.trim()) && chapter.id !== 'new';
const isDraftToResume = (chapter: Chapter) => chapter.status === 'draft' || chapter.hasUnpublishedChanges === true;
const editPath = (book: Book, chapter?: Chapter) => `/write/book/${encodeURIComponent(book.id)}/chapter/${encodeURIComponent(chapter?.id || 'new')}/edit`;

export const WriterDashboardPage: React.FC<WriterDashboardProps> = ({ currentUser, onUserUpdate }) => {
    const [view, setView] = useState<StudioView>(readView);
    const [inboxThread, setInboxThread] = useState(readInboxThread);
    const [returnedThreadUnavailable, setReturnedThreadUnavailable] = useState(false);
    const positionedThread = useRef('');
    const [filter, setFilter] = useState<StoryStatusFilter>(() => storyShelfState(currentUser.id).filter);
    const [search, setSearch] = useState(() => storyShelfState(currentUser.id).search);
    const [storySearchPasteWarning, setStorySearchPasteWarning] = useState(false);
    const storySearchLimit = 200;
    const [storySearchComposition, setStorySearchComposition] = useState<string | null>(null);
    const composingStorySearch = useRef(false);
    const resetStorySearchComposition = () => {
        composingStorySearch.current = false;
        setStorySearchPasteWarning(false);
        setStorySearchComposition(null);
    };
    useEffect(() => { resetStorySearchComposition(); }, [view, currentUser.id]);
    const [shareBook, setShareBook] = useState<Book | null>(null);
    const [unpublishTarget, setUnpublishTarget] = useState<Book | null>(null);
    const [pendingBookId, setPendingBookId] = useState<string | null>(null);
    const [unpublishError, setUnpublishError] = useState('');
    const [unpublishNeedsCheck, setUnpublishNeedsCheck] = useState<Set<string>>(() => new Set());
    const unpublishOwner = useRef<string | null>(currentUser.id);
    useLayoutEffect(() => {
        unpublishOwner.current = currentUser.id;
        return () => { unpublishOwner.current = null; };
    }, [currentUser.id]);
    const [unpublishReceipt, setUnpublishReceipt] = useState<Book | null>(null);
    const unpublishReceiptStatus = useRef<HTMLParagraphElement>(null);
    const unpublishReceiptTitleId = React.useId();
    const storiesSection = useRef<HTMLElement>(null);
    const overviewStoriesSection = useRef<HTMLElement>(null);
    const overviewConversationSection = useRef<HTMLElement>(null);
    const noStorySearchResults = useRef<HTMLHeadingElement>(null);
    const unpublishFocus = useRef<{ owner: string; storyId: string; index: number; view: StudioView; query: string; filter: StoryStatusFilter; button: HTMLButtonElement } | null>(null);
    const [comments, setComments] = useState<ReaderComment[]>([]);
    const [commentsLoading, setCommentsLoading] = useState(false);
    const [resolvedConversationSource, setResolvedConversationSource] = useState<string | null>(null);
    const [commentsError, setCommentsError] = useState('');
    const [commentsRefresh, setCommentsRefresh] = useState(0);
    const [checkReportedEmptyFor, setCheckReportedEmptyFor] = useState<string | null>(null);
    // Each opening owns its own composer, even when reopening the same thread.
    const [replyTarget, setReplyTarget] = useState<{ id: string } | null>(null);
    const [keptReplyDrafts, setKeptReplyDrafts] = useState<Map<string, 'draft' | 'unconfirmed'>>(() => new Map());
    const keptReplyKey = (threadId: string) => JSON.stringify([currentUser.id, threadId]);
    const markKeptReply = (threadId: string, kept: 'draft' | 'unconfirmed' | null) => {
        const key = keptReplyKey(threadId);
        setKeptReplyDrafts(previous => {
            if ((previous.get(key) ?? null) === kept) return previous;
            const next = new Map(previous);
            if (kept) next.set(key, kept);
            else next.delete(key);
            return next;
        });
    };
    const inboxSection = useRef<HTMLElement>(null);
    const replyReturnThread = useRef<string | null>(null);
    useLayoutEffect(() => {
        const threadId = replyReturnThread.current;
        replyReturnThread.current = null;
        if (threadId === null || replyTarget || view !== 'comments') return;
        const buttons = inboxSection.current?.querySelectorAll<HTMLButtonElement>('button[data-writer-reply-thread]') || [];
        Array.from(buttons).find(button => button.dataset.writerReplyThread === threadId)?.focus();
    }, [replyTarget, view]);
    const [inboxControls, setInboxControls] = useState(() => inboxControlsState(currentUser.id));
    const inboxFilter = inboxControls.ownerId === currentUser.id ? inboxControls.filter : 'all';
    const inboxBookId = inboxControls.ownerId === currentUser.id && currentUser.writtenBooks?.some(book =>
        book?.id === inboxControls.bookId && book.publicationStatus === 'published') ? inboxControls.bookId : '';
    const setInboxFilter = (next: WriterInboxFilter) => setInboxControls(previous => ({
        ownerId: currentUser.id,
        filter: next,
        bookId: previous.ownerId === currentUser.id ? previous.bookId : '',
    }));
    const setInboxBookId = (next: string) => setInboxControls(previous => ({
        ownerId: currentUser.id,
        filter: previous.ownerId === currentUser.id ? previous.filter : 'all',
        bookId: next,
    }));
    const [movedReply, setMovedReply] = useState<{ scope: string; threadId: string } | null>(null);
    const pendingRepliedFocus = useRef<{ threadId: string; trigger: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        const pending = pendingRepliedFocus.current;
        pendingRepliedFocus.current = null;
        if (!pending || view !== 'comments' || inboxFilter !== 'replied') return;
        if (document.activeElement !== document.body && document.activeElement !== pending.trigger) return;
        const section = inboxSection.current;
        const replies = section?.querySelectorAll<HTMLButtonElement>('button[data-writer-reply-thread]') || [];
        const target = Array.from(replies).find(button => button.dataset.writerReplyThread === pending.threadId)
            ?? section?.querySelector<HTMLButtonElement>('button[data-writer-inbox-filter="replied"]');
        target?.focus();
    }, [inboxFilter, view]);
    const replyScope = JSON.stringify([currentUser.id, view, inboxBookId, inboxFilter]);
    const activeReplyScope = useRef(replyScope);
    useLayoutEffect(() => { activeReplyScope.current = replyScope; }, [replyScope]);
    const successfulInboxRead = useRef<{ source: string; checkedAt: string } | null>(null);
    const [lastInboxVisit, setLastInboxVisit] = useState<string|null>(()=>readOptionalValue(`ww:writer-inbox:${currentUser.id}`));
    const { trackEvent } = useAnalytics();
    const allBooks = useMemo(() => {
        const ids = new Set<string>();
        return (currentUser.writtenBooks || []).filter(book => {
            if (!book || typeof book.id !== 'string' || !book.id.trim() || ids.has(book.id)) return false;
            ids.add(book.id);
            return true;
        });
    }, [currentUser.writtenBooks]);
    const storyRecordsIncomplete = Array.isArray(currentUser.writtenBooks) && currentUser.writtenBooks.some(book =>
        !book || typeof book.id !== 'string' || !book.id.trim(),
    );
    const [storyRosterRetry, setStoryRosterRetry] = useState<'idle' | 'pending' | 'failed' | 'complete'>('idle');
    const storyRosterInFlight = useRef(false);
    const storyRosterReceipt = useRef<HTMLParagraphElement>(null);
    const storyRosterKeyboardRetry = useRef(false);
    const liveStudioUser = useRef(currentUser);
    useLayoutEffect(() => { liveStudioUser.current = currentUser; }, [currentUser]);
    useLayoutEffect(() => {
        if (storyRosterRetry !== 'complete' || !storyRosterKeyboardRetry.current) return;
        storyRosterKeyboardRetry.current = false;
        if (document.activeElement === document.body) storyRosterReceipt.current?.focus();
    }, [storyRosterRetry]);
    const retryMissingStories = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (storyRosterInFlight.current) return;
        storyRosterInFlight.current = true;
        storyRosterKeyboardRetry.current = event.detail === 0 && event.currentTarget === document.activeElement;
        const prior = currentUser;
        setStoryRosterRetry('pending');
        try {
            const fresh = await api.getMe();
            if (liveStudioUser.current !== prior || fresh?.id !== prior.id || !Array.isArray(fresh.writtenBooks)
                || !fresh.writtenBooks.length || fresh.writtenBooks.some(book => !book || typeof book.id !== 'string' || !book.id.trim())) {
                setStoryRosterRetry('failed');
                return;
            }
            onUserUpdate?.(fresh);
            setStoryRosterRetry('complete');
        } catch {
            setStoryRosterRetry('failed');
        } finally {
            storyRosterInFlight.current = false;
        }
    };
    const published = allBooks.filter(book => book.publicationStatus === 'published');
    const inboxStory = published.find(book => book.id === inboxBookId);
    const inboxStoryLabels = new Map(published.map(book => [book.id, studioStoryTitle(book.title)]));
    if (view === 'comments') {
        const titleKey = (title: string) => title.normalize('NFC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
        const groups = new Map<string, Book[]>();
        for (const book of published) {
            const key = titleKey(inboxStoryLabels.get(book.id)!);
            groups.set(key, [...(groups.get(key) ?? []), book]);
        }
        for (const group of groups.values()) {
            if (group.length < 2) continue;
            const contextual = group.map(book => ({
                id: book.id,
                opening: studioReadableLabel(book.chapters.find(chapter => chapter.status === 'published')?.title),
            })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
            const openingCounts = new Map<string, number>();
            for (const item of contextual) {
                const key = titleKey(item.opening);
                openingCounts.set(key, (openingCounts.get(key) ?? 0) + 1);
            }
            contextual.forEach(({ id, opening }, index) => {
                const needsNumber = !opening || (openingCounts.get(titleKey(opening)) ?? 0) > 1;
                inboxStoryLabels.set(id, `${inboxStoryLabels.get(id)}${opening ? ` · Opens with “${opening}”` : ''}${needsNumber ? ` · Story ${(index + 1).toLocaleString()}` : ''}`);
            });
        }
    }
    const inboxStoryTitle = inboxStory ? inboxStoryLabels.get(inboxStory.id) : null;
    const threadScope = new URLSearchParams(window.location.search);
    const threadBook = threadScope.get('threadBook');
    const threadChapter = threadScope.get('threadChapter');
    const allCommentTargets = useMemo(() => writerCommentTargets(allBooks, true), [allBooks]);
    // A scoped inbox link should check its own published chapter, even if the summary says zero.
    const checkLinkedChapter = view === 'comments' && !!inboxThread && !!threadBook && !!threadChapter;
    const initialCommentTargets = useMemo(() => allCommentTargets.filter(target => target.commentCount !== 0
        || (checkLinkedChapter && target.bookId === threadBook && target.chapterId === threadChapter)),
    [allCommentTargets, checkLinkedChapter, threadBook, threadChapter]);
    const includeReportedEmpty = checkReportedEmptyFor === currentUser.id;
    const uncheckedChapterCount = includeReportedEmpty ? 0 : allCommentTargets.length - initialCommentTargets.length;
    const displayedUncheckedChapterCount = !inboxBookId || !uncheckedChapterCount ? uncheckedChapterCount
        : allCommentTargets.filter(target => target.bookId === inboxBookId).length
            - initialCommentTargets.filter(target => target.bookId === inboxBookId).length;
    const commentTargets = includeReportedEmpty ? allCommentTargets : initialCommentTargets;
    const commentsSourceKey = JSON.stringify([currentUser.id, commentTargets]);
    const initialCommentsSourceKey = JSON.stringify([currentUser.id, initialCommentTargets]);
    const drafts = allBooks.filter(book => book.publicationStatus === 'draft');
    const unknownPublication = allBooks.length - drafts.length - published.length;
    const incompleteConversationRoster = storyRecordsIncomplete || unknownPublication > 0
        || published.some(book => book.studioChapterRosterIncomplete);
    const incompleteInboxRoster = inboxStory ? Boolean(inboxStory.studioChapterRosterIncomplete) : incompleteConversationRoster;
    const loadedManuscriptCounts = [
        drafts.length ? `${drafts.length.toLocaleString()} private ${drafts.length === 1 ? 'story' : 'stories'}` : '',
        published.length ? `${published.length.toLocaleString()} published ${published.length === 1 ? 'story' : 'stories'}` : '',
    ].filter(Boolean).join(' and ');
    const manuscriptSummary = storyRecordsIncomplete
        ? loadedManuscriptCounts
            ? `${loadedManuscriptCounts} loaded. The full counts are unavailable.`
            : 'Draft and published story counts are unavailable.'
        : `${drafts.length.toLocaleString()} private ${drafts.length === 1 ? 'story' : 'stories'} · ${published.length.toLocaleString()} published`;
    const reportedViews = published.map(book => studioOverviewCount(book.viewCount)).filter((count): count is number => count !== null);
    const totalViews = reportedViews.reduce((total, count) => total + count, 0);
    const followerCount = studioOverviewCount(currentUser.followersCount);
    const followerCountLabel = followerCount?.toLocaleString() ?? 'Unavailable';
    const incompleteViews = reportedViews.length !== published.length || unknownPublication > 0 || storyRecordsIncomplete;
    const canShowTotalViews = ((!published.length && !incompleteViews) || reportedViews.length > 0) && Number.isSafeInteger(totalViews);
    const repliesByThread = useMemo(() => writerThreadReplies(comments), [comments]);
    const conversationStats = readerConversationStats(comments, currentUser.id, repliesByThread);
    const totalComments = conversationStats.conversations;
    const overviewConversationsLoading = commentsLoading || (commentTargets.length > 0 && resolvedConversationSource !== commentsSourceKey);
    const overviewHasUncheckedChapters = uncheckedChapterCount > 0;
    const incompleteOverviewConversations = Boolean(commentsError) || incompleteConversationRoster || overviewHasUncheckedChapters;
    const overviewConversationCount = overviewConversationsLoading ? '…'
        : incompleteOverviewConversations && !totalComments ? '—'
        : `${totalComments.toLocaleString()}${incompleteOverviewConversations ? '+' : ''}`;
    const overviewConversationHeading = overviewConversationsLoading ? 'Checking reader conversations…'
        : incompleteOverviewConversations && !totalComments ? overviewHasUncheckedChapters && !commentsError && !incompleteConversationRoster ? 'No reader conversations confirmed yet.' : 'Reader conversations are unavailable.'
        : totalComments ? incompleteOverviewConversations && !conversationStats.unanswered
            ? 'No unanswered conversations found in the chapters checked.'
            : `${incompleteOverviewConversations ? 'At least ' : ''}${conversationStats.unanswered.toLocaleString()} unanswered ${conversationStats.unanswered === 1 ? 'conversation' : 'conversations'}`
        : 'Stories start conversations.';
    const overviewConversationHeadingRef = useRef<HTMLHeadingElement>(null);
    const overviewRetryButton = useRef<HTMLButtonElement>(null);
    const overviewRetryFocus = useRef<string | null>(null);
    useLayoutEffect(() => {
        const requested = overviewRetryFocus.current;
        if (!requested) return;
        if (view !== 'overview' || requested !== commentsSourceKey) {
            overviewRetryFocus.current = null;
            return;
        }
        if (overviewConversationsLoading) return;
        overviewRetryFocus.current = null;
        if (document.activeElement !== overviewConversationHeadingRef.current) return;
        if (commentsError && overviewRetryButton.current) {
            overviewRetryButton.current.focus({ preventScroll: true });
            revealPlanningFieldFeedback(overviewRetryButton.current, 'studio-overview-comments-error');
        } else if (overviewConversationHeadingRef.current) {
            revealPlanningFieldFeedback(overviewConversationHeadingRef.current, 'studio-overview-conversations-heading');
        }
    }, [view, commentsSourceKey, overviewConversationsLoading, commentsError]);

    const incompleteChapterCount = storyRecordsIncomplete || unknownPublication > 0 || published.some(book =>
        book.studioChapterRosterIncomplete || book.chapters.some(chapter => !chapter || (chapter.status !== 'draft' && chapter.status !== 'published' && chapter.status !== 'scheduled')
            || chapter.status === 'published' && (typeof chapter.id !== 'string' || !chapter.id.trim())));
    const publishedChapterCount = published.reduce((total, book) => {
        const ids = new Set(book.chapters.flatMap(chapter =>
            chapter?.status === 'published' && typeof chapter.id === 'string' && chapter.id.trim() ? [chapter.id.trim()] : [],
        ));
        return total + ids.size;
    }, 0);
    const publishedChapterCountLabel = incompleteChapterCount && publishedChapterCount === 0
        ? 'Published chapter count unavailable'
        : `${incompleteChapterCount ? 'At least ' : ''}${publishedChapterCount.toLocaleString()} published ${publishedChapterCount === 1 ? 'chapter' : 'chapters'}`;
    const recentWriting = useMemo(() => {
        try {
            const recent = JSON.parse(localStorage.getItem(`ww:last-writing:${currentUser.id}`) || 'null');
            if (typeof recent?.bookId === 'string' && typeof recent?.chapterId === 'string') {
                return { bookId: recent.bookId, chapterId: recent.chapterId };
            }
        } catch { /* The studio can still resume a server draft when browser storage is unavailable. */ }
        return null;
    }, [allBooks, currentUser.id, view]);
    const latestPublishedDeviceDraft = useMemo(() => {
        const book = allBooks.find(item => item.id === recentWriting?.bookId);
        const chapter = book?.chapters.find(item => item.id === recentWriting?.chapterId && item.status === 'published' && hasChapterDestination(item));
        if (!book || !chapter) return undefined;
        const prefix = `ww:writer-draft:${currentUser.id}:${book.id}:${chapter.id}`;
        try {
            for (let index = 0; index < localStorage.length; index++) {
                const key = localStorage.key(index);
                if (!key || (key !== prefix && !key.startsWith(prefix + ':')) || key.startsWith(prefix + ':kept:')) continue;
                try {
                    const draft = JSON.parse(localStorage.getItem(key) || 'null');
                    if (typeof draft?.title === 'string' && typeof draft.content === 'string') return { book, chapter };
                } catch { /* An unreadable browser record does not prevent checking other copies. */ }
            }
        } catch { /* Browser storage may be unavailable. Keep the existing server-draft fallback. */ }
        return undefined;
    }, [allBooks, currentUser.id, recentWriting]);
    const unopenableDraftBook = allBooks.find(book => book.chapters.some(chapter => isDraftToResume(chapter) && !hasChapterDestination(chapter)));
    const recentDraft = useMemo(() => {
        const available = allBooks.flatMap(book => book.chapters.filter(chapter => isDraftToResume(chapter) && hasChapterDestination(chapter)).map(chapter => ({ book, chapter })));
        const matched = available.find(item => item.book.id === recentWriting?.bookId && item.chapter.id === recentWriting?.chapterId);
        const scheduledBook = allBooks.find(book => book.id === recentWriting?.bookId && book.publicationStatus === 'published');
        const scheduledChapter = scheduledBook?.chapters.find(chapter => chapter.id === recentWriting?.chapterId && chapter.status === 'scheduled' && hasChapterDestination(chapter));
        const scheduledMatch = scheduledBook && scheduledChapter ? { book: scheduledBook, chapter: scheduledChapter } : undefined;
        return latestPublishedDeviceDraft || matched || scheduledMatch || available[available.length - 1] || (!unopenableDraftBook && drafts.length ? { book: drafts[drafts.length - 1], chapter: undefined } : undefined);
    }, [allBooks, drafts, latestPublishedDeviceDraft, recentWriting, unopenableDraftBook]);
    const resumeChapterListUnconfirmed = Boolean(recentDraft && !recentDraft.chapter && recentDraft.book.studioChapterRosterIncomplete);
    const resumeShowsChapterList = !!recentDraft && !recentDraft.chapter && (resumeChapterListUnconfirmed || recentDraft.book.chapters.length > 0);
    const resumeHref = recentDraft ? (resumeShowsChapterList ? studioPath(recentDraft.book) : editPath(recentDraft.book, recentDraft.chapter)) : undefined;
    const studioOverviewHeading = useRef<HTMLHeadingElement>(null);
    const studioResumeLink = useRef<HTMLAnchorElement>(null);
    const overviewStoriesLink = useRef<HTMLAnchorElement>(null);
    const newStoryHeaderLink = useRef<HTMLAnchorElement>(null);
    const startStoryHeroLink = useRef<HTMLAnchorElement>(null);
    const firstStoryCardLink = useRef<HTMLAnchorElement>(null);
    const rememberOverviewReturn = (event: React.MouseEvent<HTMLAnchorElement>) => {
        const href = event.currentTarget.getAttribute('href');
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
            || event.detail !== 0 || document.activeElement !== event.currentTarget || !href) return;
        const entryId = readHistoryState().wordWeftEntryId;
        if (!entryId) return;
        updateHistoryState({ wordWeftStudioResumeReturn: { entryId, ownerId: currentUser.id, href, createShortcut: event.currentTarget.dataset.studioCreateShortcut } });
        flushHistoryState();
    };
    useLayoutEffect(() => {
        if (view !== 'overview' || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftStudioResumeReturn;
        if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.ownerId !== currentUser.id) return;
        // The Studio can render before the draft list has returned. Keep the
        // pending return until the original shortcut is actually available.
        const conversationLink = Array.from(overviewConversationSection.current?.querySelectorAll<HTMLAnchorElement>('a[data-studio-overview-thread]') ?? [])
            .find(link => link.getAttribute('href') === saved.href);
        const target = saved.href === '/write?view=stories' ? overviewStoriesLink.current
            : conversationLink ?? (saved.href === resumeHref ? studioResumeLink.current
            : saved.href === '/write/book/create'
                ? saved.createShortcut === 'header' ? newStoryHeaderLink.current
                    : saved.createShortcut === 'hero' ? startStoryHeroLink.current
                    : saved.createShortcut === 'card' ? firstStoryCardLink.current : null
                : null);
        if (!target) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftStudioResumeReturn: undefined });
            const active = document.activeElement;
            if (!target.isConnected || (active !== document.body && active?.id !== 'main-content' && active !== studioOverviewHeading.current)) return;
            target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            if (bounds.top < 90 || bounds.bottom > (window.visualViewport?.height ?? window.innerHeight) - 68) {
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [currentUser.id, view, resumeHref, comments]);
    const rawResumeSchedule = recentDraft?.chapter?.status === 'scheduled' ? recentDraft.chapter.scheduledAt : undefined;
    const rawResumeMonth = typeof rawResumeSchedule === 'string' ? rawResumeSchedule.trim() : '';
    const resumeMonth = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(rawResumeMonth) ? rawResumeMonth : null;
    const resumeMonthLabel = resumeMonth ? new Date(`${resumeMonth}-01T00:00:00Z`).toLocaleDateString(undefined, {
        year: 'numeric', month: 'long', timeZone: 'UTC',
    }) : null;
    const { nextReleaseTime: resumedSchedule, releaseDayKey: resumeCalendarDay, releaseCalendarDate, floatingRelease: resumeFloatingTime } = storyReleasePresentation(rawResumeSchedule);
    const nextCalendarMonth = resumeMonth ? new Date(`${resumeMonth}-01T00:00:00Z`) : null;
    if (nextCalendarMonth) nextCalendarMonth.setUTCMonth(nextCalendarMonth.getUTCMonth() + 1);
    // Wait until the whole date or month has passed, including in UTC−12.
    const resumeCalendarEnd = nextCalendarMonth ? nextCalendarMonth.getTime() + 12 * 3_600_000
        : releaseCalendarDate ? releaseCalendarDate.getTime() + 36 * 3_600_000 : NaN;
    const resumeCutoff = Number.isFinite(resumedSchedule) ? resumedSchedule : resumeCalendarEnd;
    const resumeClock = useReleaseClock(resumeCutoff);
    const resumeSchedulePassed = Number.isFinite(resumeCutoff) && resumeCutoff <= resumeClock;
    const resumeCalendarDate = releaseCalendarDate?.toLocaleDateString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
    });
    const resumeExactSchedule = Number.isFinite(resumedSchedule) ? new Date(resumedSchedule) : null;
    const resumeExactScheduleLabel = resumeExactSchedule?.toLocaleString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset',
    });
    const resumedWordCount = studioOverviewCount(recentDraft?.chapter?.wordCount);
    const resumedWordLabel = typeof resumedWordCount === 'number' && Number.isSafeInteger(resumedWordCount) && resumedWordCount >= 0
        ? `${resumedWordCount.toLocaleString()} ${resumedWordCount === 1 ? 'word' : 'words'}`
        : 'Word count unavailable';
    const rawResumedTitle = recentDraft?.chapter?.title;
    const resumedChapterTitle = studioReadableLabel(rawResumedTitle);
    const resumedChapterNumberUnconfirmed = Boolean(recentDraft?.chapter && recentDraft.book.studioChapterRosterIncomplete);
    const resumedChapterNumber = recentDraft?.chapter && !resumedChapterNumberUnconfirmed
        ? recentDraft.book.chapters.indexOf(recentDraft.chapter) + 1 : null;
    const resumedChapterNumberLabel = resumedChapterNumber?.toLocaleString();
    const storySearchInput = useRef<HTMLInputElement>(null);
    const storyPasteNotice = useRef<HTMLParagraphElement>(null);
    const storySearchQuery = normalizeStorySearch(search);
    const matchingStoryTitles = allBooks.filter(book => normalizeStorySearch(studioStoryTitle(book.title)).includes(storySearchQuery));
    const visibleStatusFilters: readonly StoryStatusFilter[] = unknownPublication > 0 || filter === 'unknown' ? storyStatusFilters : storyStatusFilters.filter(value => value !== 'unknown');
    const hasStoryStatus = (book: Book, value: StoryStatusFilter) => value === 'unknown'
        ? book.publicationStatus !== 'published' && book.publicationStatus !== 'draft'
        : book.publicationStatus === value;
    const visibleBooks = filter === 'all' ? matchingStoryTitles : matchingStoryTitles.filter(book => hasStoryStatus(book, filter));
    const matchesUnderOtherStatus = storySearchQuery && filter !== 'all' && visibleBooks.length === 0 ? matchingStoryTitles.length : 0;
    const emptyStorySearchHeading = matchesUnderOtherStatus > 0 ? 'No matches in this status.'
        : storyRecordsIncomplete ? 'No matches in the stories loaded.' : 'No matching stories.';
    const focusStorySearchResult = (target: HTMLElement) => {
        target.focus({ preventScroll: true });
        const viewport = window.visualViewport;
        const viewportTop = viewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
        const header = document.querySelector('.v2-nav-wrap');
        const dock = document.querySelector('.v2-bottom-nav');
        const top = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop) + 8;
        const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 8;
        const bounds = target.getBoundingClientRect();
        const shift = bounds.top < top || bounds.height > bottom - top
            ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    };
    const showAllStoryStatuses = (event: React.MouseEvent<HTMLButtonElement>) => {
        const keyboard = event.detail === 0;
        setFilter('all');
        if (keyboard) requestAnimationFrame(() => {
            if (document.activeElement !== document.body) return;
            const result = storiesSection.current?.querySelector<HTMLAnchorElement>('a[data-studio-story-title]');
            if (result) focusStorySearchResult(result);
        });
    };
    const emptyStatusFilter = !storySearchQuery && filter !== 'all' && allBooks.length > 0;
    const emptyStatusHeading = storyRecordsIncomplete
        ? filter === 'published' ? 'No published stories in the records loaded.'
            : filter === 'unknown' ? 'No stories with unavailable status in the records loaded.'
                : 'No private drafts in the records loaded.'
        : filter === 'published' ? 'No published stories yet.'
            : filter === 'unknown' ? 'No stories with unavailable status.' : 'No private drafts yet.';
    const rememberStoryReturn = (event: React.MouseEvent<HTMLElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-studio-story-link], details a[href]') : null;
        const actionLink = !!link?.closest('details');
        const storyId = link?.dataset.studioStoryLink ?? (actionLink ? link?.closest<HTMLElement>('[data-studio-story-row]')?.dataset.studioStoryRow : undefined);
        const entryId = readHistoryState().wordWeftEntryId;
        if (!link || !storyId || !entryId) return;
        updateHistoryState({ wordWeftStudioStoryReturn: { ownerId: currentUser.id, entryId, storyId, actionLink,
            keyboard: event.detail === 0 && document.activeElement === link } });
        flushHistoryState();
    };
    useEffect(() => {
        if (view !== 'stories' || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const returned = state.wordWeftStudioStoryReturn;
        if (returned?.ownerId !== currentUser.id || !returned.entryId || returned.entryId !== state.wordWeftEntryId ||
            typeof returned.storyId !== 'string') return;
        const storyId = CSS.escape(returned.storyId);
        const target = storiesSection.current?.querySelector<HTMLElement>(
            returned.actionLink ? `[data-studio-story-row="${storyId}"] summary`
                : `a[data-studio-story-title][data-studio-story-link="${storyId}"]`,
        );
        if (!target) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftStudioStoryReturn: undefined });
            const active = document.activeElement;
            if (!target.isConnected || (active !== document.body && active?.id !== 'main-content')) return;
            if (returned.keyboard) target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [view, currentUser.id, visibleBooks]);


    const handleStoryStatusKey = (event: React.KeyboardEvent<HTMLButtonElement>, current: StoryStatusFilter) => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        const index = visibleStatusFilters.indexOf(current);
        const length = visibleStatusFilters.length;
        const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
        const inlineStep = rtl ? -1 : 1;
        const nextIndex = event.key === 'ArrowRight' ? (index + inlineStep + length) % length
            : event.key === 'ArrowLeft' ? (index - inlineStep + length) % length
            : event.key === 'Home' ? 0
            : event.key === 'End' ? length - 1
            : -1;
        if (nextIndex < 0) return;
        event.preventDefault();
        const next = visibleStatusFilters[nextIndex];
        setFilter(next);
        event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-story-status="${next}"]`)?.focus();
    };

    useEffect(() => { trackEvent('writing', 'writer_dashboard_view'); }, []);
    useEffect(() => {
        const sync = () => {
            setReturnedThreadUnavailable(false);
            const nextView = readView();
            setView(nextView);
            positionedThread.current = '';
            setInboxThread(readInboxThread());
            if (window.location.pathname === '/write' && nextView === 'comments') setInboxControls(inboxControlsState(currentUser.id));
            if (window.location.pathname === '/write' && nextView === 'stories') {
                resetStorySearchComposition();
                const saved = storyShelfState(currentUser.id);
                setFilter(saved.filter);
                setSearch(saved.search);
            }
        };
        window.addEventListener('wordweft:navigate', sync);
        window.addEventListener('popstate', sync);
        window.addEventListener('hashchange', sync);
        return () => { window.removeEventListener('wordweft:navigate', sync); window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); };
    }, [currentUser.id]);
    useEffect(() => {
        if (view !== 'stories' || window.location.pathname !== '/write' || readView() !== 'stories') return;
        updateHistoryState({ wordWeftStudioStories: { ownerId: currentUser.id, filter, search } });
    }, [view, currentUser.id, filter, search]);
    useLayoutEffect(() => {
        if (view !== 'comments' || window.location.pathname !== '/write' || readView() !== 'comments' || readInboxThread() || inboxControls.ownerId !== currentUser.id) return;
        updateHistoryState({ wordWeftWriterInbox: { ownerId: currentUser.id, filter: inboxFilter, bookId: inboxBookId } });
    }, [view, currentUser.id, inboxControls.ownerId, inboxFilter, inboxBookId]);
    useEffect(() => {
        if (view === 'stories') return;
        if (view === 'comments' && (uncheckedChapterCount > 0 || successfulInboxRead.current?.source !== commentsSourceKey)) {
            successfulInboxRead.current = null;
        }
        let active = true;
        const requestedAt = new Date().toISOString();
        setCommentsLoading(true);
        setCommentsError('');
        const incompleteChapters = new Set<string>();
        const keepEarlier = resolvedConversationSource === commentsSourceKey
            || (includeReportedEmpty && resolvedConversationSource === initialCommentsSourceKey);
        loadWriterComments(commentTargets, api.getChapterComments, () => active, (bookId, chapterId) => {
            incompleteChapters.add(JSON.stringify([bookId, chapterId]));
        }).then(result => {
            if (!active) return;
            setComments(previous => {
                if (!keepEarlier || !result.partialFailure) return result.comments;
                const refreshed = new Set(result.comments.map(inboxCommentContextId));
                const kept = previous.filter(comment => incompleteChapters.has(JSON.stringify([comment.bookId, comment.chapterId]))
                    && !refreshed.has(inboxCommentContextId(comment)));
                return [...result.comments, ...kept].sort((left, right) => {
                    const a = writerCommentTimestamp(left.createdAt), b = writerCommentTimestamp(right.createdAt);
                    if (Number.isFinite(a) && Number.isFinite(b)) return b - a;
                    return Number(Number.isFinite(b)) - Number(Number.isFinite(a));
                });
            });
            setResolvedConversationSource(commentsSourceKey);
            // An unchecked zero-count chapter can still contain comments.
            // Don't mark that activity as seen until the whole inbox was checked.
            if (view === 'comments' && !result.partialFailure && uncheckedChapterCount === 0) {
                successfulInboxRead.current = { source: commentsSourceKey, checkedAt: requestedAt };
            }
            if (result.partialFailure) setCommentsError('Some chapter comments could not load. Try again to fetch the rest.');
            setCommentsLoading(false);
        });
        return () => { active = false; };
    }, [view, currentUser.id, commentsSourceKey, commentsRefresh, includeReportedEmpty, initialCommentsSourceKey, uncheckedChapterCount]);

    useEffect(()=>{
        setReplyTarget(null); setInboxControls(inboxControlsState(currentUser.id)); setComments([]); setCommentsError('');
        setLastInboxVisit(readOptionalValue(`ww:writer-inbox:${currentUser.id}`));
    },[currentUser.id]);
    useEffect(()=>{
        if(view!=='comments')return;
        const key = `ww:writer-inbox:${currentUser.id}`;
        successfulInboxRead.current = null;
        setLastInboxVisit(readOptionalValue(key));
        return () => {
            if (successfulInboxRead.current) writeOptionalValue(key, successfulInboxRead.current.checkedAt);
            successfulInboxRead.current = null;
        };
    },[view,currentUser.id]);
    const inboxComments = filterWriterComments(comments,currentUser.id,inboxFilter,inboxBookId,lastInboxVisit,repliesByThread);
    const previousVisitTimestamp = writerCommentTimestamp(lastInboxVisit);
    const newFilterOmitsUndatedActivity = inboxFilter === 'new' && !commentsLoading &&
        Number.isFinite(previousVisitTimestamp) && (() => {
            const visible = new Set(inboxComments);
            return filterWriterComments(comments,currentUser.id,'all',inboxBookId,lastInboxVisit,repliesByThread).some(thread =>
                !visible.has(thread) && [thread, ...(repliesByThread.get(thread) ?? []).map(({ comment }) => comment)].some(activity => {
                    if (activity.userId === currentUser.id) return false;
                    const time = writerCommentActivityTimestamp(activity.createdAt);
                    if (!Number.isFinite(time)) return true;
                    // The calendar date can be displayed, but it cannot place
                    // activity before or after a visit within that same day.
                    return typeof activity.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(activity.createdAt.trim())
                        && previousVisitTimestamp >= time && previousVisitTimestamp < time + 86_400_000;
                }));
        })();
    useLayoutEffect(() => {
        if (view !== 'comments' || readView() !== 'comments' || readInboxThread() || commentsLoading || resolvedConversationSource !== commentsSourceKey) return;
        const saved = readHistoryState().wordWeftWriterInboxReturn;
        if (saved?.ownerId !== currentUser.id || typeof saved.path !== 'string') return;
        const section = inboxSection.current;
        const links = Array.from(section?.querySelectorAll<HTMLAnchorElement>('[data-writer-inbox-thread-link]') || []);
        const target = links.find(link => link.getAttribute('href') === saved.path);
        if (!target && commentsError) return;
        updateHistoryState({ wordWeftWriterInboxReturn: undefined });
        const heading = section?.closest('.ww-writer-dashboard')?.querySelector('.ww-studio-pagehead h1');
        if (!target) setReturnedThreadUnavailable(true);
        if (document.activeElement === document.body || document.activeElement === heading) (target ?? heading as HTMLElement | null)?.focus();
    }, [view, commentsLoading, resolvedConversationSource, commentsSourceKey, commentsError, inboxComments, currentUser.id]);
    const inboxThreadKey = inboxThread ? JSON.stringify([currentUser.id, inboxThread, threadBook, threadChapter]) : '';
    const linkedThread = inboxThread && resolvedConversationSource === commentsSourceKey
        ? filterWriterComments(comments, currentUser.id, 'all', '', null, repliesByThread).find(comment => comment.id === inboxThread && (!threadBook || comment.bookId === threadBook) && (!threadChapter || comment.chapterId === threadChapter))
        : undefined;
    useLayoutEffect(() => {
        if (view !== 'comments' || commentsLoading || !linkedThread || positionedThread.current === inboxThreadKey) return;
        if (inboxBookId && inboxBookId !== linkedThread.bookId) { setInboxBookId(''); return; }
        if (!inboxComments.some(comment => inboxCommentContextId(comment) === inboxCommentContextId(linkedThread))) { setInboxFilter('all'); return; }
        positionedThread.current = inboxThreadKey;
        const routeHeading = inboxSection.current?.closest('.ww-writer-dashboard')?.querySelector('.ww-studio-pagehead h1');
        if (document.activeElement !== document.body && document.activeElement !== routeHeading) return;
        const links = inboxSection.current?.querySelectorAll<HTMLButtonElement>('button[data-writer-reply-thread]') || [];
        const reply = Array.from(links).find(button => button.closest('article')?.id === `inbox-thread-${inboxCommentContextId(linkedThread)}`);
        // A long conversation may be taller than the screen. Reveal the control receiving focus.
        reply?.scrollIntoView({ block: 'center', behavior: 'instant' });
        reply?.focus({ preventScroll: true });
    }, [view, commentsLoading, linkedThread, inboxThreadKey, inboxBookId, inboxComments]);
    const inboxHeading = useRef<HTMLHeadingElement>(null);
    const missingInboxThreadNotice = useRef<HTMLParagraphElement>(null);
    const handledMissingThread = useRef('');
    useLayoutEffect(() => {
        if (view !== 'comments' || !inboxThreadKey || commentsLoading || commentsError ||
            resolvedConversationSource !== commentsSourceKey || linkedThread || handledMissingThread.current === inboxThreadKey) return;
        const notice = missingInboxThreadNotice.current;
        if (!notice) return;
        handledMissingThread.current = inboxThreadKey;
        if (document.activeElement !== document.body && document.activeElement !== inboxHeading.current) return;
        notice.scrollIntoView({ block: 'center', behavior: 'instant' });
        notice.focus({ preventScroll: true });
    }, [view, inboxThreadKey, commentsLoading, commentsError, resolvedConversationSource, commentsSourceKey, linkedThread]);
    const [inboxRetrySource, setInboxRetrySource] = useState<string | null>(null);
    const retryingInbox = commentsLoading && inboxRetrySource === commentsSourceKey;
    const inboxRetryButton = useRef<HTMLButtonElement>(null);
    const [reportedEmptyCheckSource, setReportedEmptyCheckSource] = useState<string | null>(null);
    const inboxCheckReceipt = useRef<HTMLParagraphElement>(null);
    const showInboxCheckReceipt = !commentsLoading && !commentsError && reportedEmptyCheckSource === commentsSourceKey
        && resolvedConversationSource === commentsSourceKey;
    const inboxRetryFocus = useRef<{ scope: string; trigger: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        if (retryingInbox && inboxRetryButton.current) {
            revealPlanningFieldFeedback(inboxRetryButton.current, 'writer-inbox-request-error');
        } else if (inboxRetrySource !== null) {
            setInboxRetrySource(null);
        }
    }, [retryingInbox, inboxRetrySource]);
    useLayoutEffect(() => {
        const request = inboxRetryFocus.current;
        if (!request || commentsLoading) return;
        inboxRetryFocus.current = null;
        if (view !== 'comments' || request.scope !== replyScope
            || (document.activeElement !== request.trigger && document.activeElement !== document.body)) return;
        const destination = commentsError ? inboxRetryButton.current
            : inboxCheckReceipt.current ?? inboxSection.current?.querySelector<HTMLElement>('[data-writer-inbox-thread-link]')
                ?? inboxSection.current?.querySelector<HTMLButtonElement>('[data-writer-inbox-filter][aria-pressed="true"]');
        if (destination === request.trigger) revealPlanningFieldFeedback(destination, 'writer-inbox-request-error');
        else if (destination && destination === inboxCheckReceipt.current) {
            destination.scrollIntoView({ block: 'center', behavior: 'instant' });
            destination.focus({ preventScroll: true });
        } else destination?.focus();
    }, [commentsLoading, commentsError, replyScope, view]);
    const checkReportedEmptyChapters = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (commentsLoading || !uncheckedChapterCount) return;
        const trigger = event.currentTarget;
        inboxRetryFocus.current = event.detail === 0 && document.activeElement === trigger ? { scope: replyScope, trigger } : null;
        const checkSource = JSON.stringify([currentUser.id, allCommentTargets]);
        setReportedEmptyCheckSource(checkSource);
        setInboxRetrySource(checkSource);
        setCommentsLoading(true);
        setCheckReportedEmptyFor(currentUser.id);
    };
    const keepChosenInboxFocus = () => { positionedThread.current = inboxThreadKey; setReturnedThreadUnavailable(false); };
    useEffect(() => { setMovedReply(null); }, [replyScope]);

    useEffect(() => {
        const request = unpublishFocus.current;
        if (!request || unpublishTarget) return;
        unpublishFocus.current = null;
        if (view !== request.view || readView() !== request.view || currentUser.id !== request.owner
            || (view === 'stories' && (filter !== request.filter || request.query !== storySearchQuery))) return;
        const list = view === 'overview' ? overviewStoriesSection.current : storiesSection.current;
        const originalMenu = list?.querySelector(`[data-studio-story-row="${CSS.escape(request.storyId)}"] summary`);
        const active = document.activeElement;
        if (active !== document.body && active !== request.button && active !== originalMenu) return;
        const titles = list?.querySelectorAll<HTMLAnchorElement>('.ww-studio-story-copy > a');
        const storyRemainsVisible = view === 'overview' || visibleBooks.some(book => book.id === request.storyId);
        const target = !storyRemainsVisible && titles?.length ? titles[Math.min(request.index, titles.length - 1)]
            : unpublishReceiptStatus.current ?? list?.querySelector<HTMLButtonElement>(`[data-story-status="${request.filter}"]`);
        if (target) focusStorySearchResult(target);
    }, [unpublishTarget, view, filter, visibleBooks, storySearchQuery, currentUser.id]);

    const unpublishRequests = useRef(new Set<string>());
    const unpublishTargetNeedsCheck = !!unpublishTarget && unpublishNeedsCheck.has(JSON.stringify([currentUser.id, unpublishTarget.id]));
    const handleUnpublish = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!unpublishTarget || pendingBookId) return;
        const requestOwner = currentUser.id;
        const storyId = unpublishTarget.id;
        const targetKey = JSON.stringify([requestOwner, storyId]);
        if (unpublishRequests.current.has(targetKey)) return;
        const checking = unpublishNeedsCheck.has(targetKey);
        const requireCheck = () => {
            setUnpublishNeedsCheck(previous => new Set(previous).add(targetKey));
            setUnpublishError(checking
                ? 'WordWeft still couldn’t confirm this story’s status. Check again before retrying.'
                : 'WordWeft didn’t confirm that this story returned to draft. Check its status before retrying.');
        };
        const clearCheck = () => setUnpublishNeedsCheck(previous => {
            if (!previous.has(targetKey)) return previous;
            const next = new Set(previous);
            next.delete(targetKey);
            return next;
        });
        unpublishRequests.current.add(targetKey);
        setPendingBookId(storyId);
        setUnpublishError('');
        setUnpublishReceipt(null);
        const index = view !== 'comments' && event.detail === 0 && document.activeElement === event.currentTarget
            ? (view === 'overview' ? allBooks : visibleBooks).findIndex(book => book.id === storyId) : -1;
        const focus = index < 0 ? null : { owner: requestOwner, storyId, index, view, query: storySearchQuery, filter, button: event.currentTarget };
        try {
            const updatedUser = checking ? await api.getMe() : await api.unpublishBook(requestOwner, storyId);
            if (unpublishOwner.current !== requestOwner) return;
            const matching = updatedUser?.id === requestOwner && Array.isArray(updatedUser.writtenBooks)
                ? updatedUser.writtenBooks.filter(item => item.id === storyId) : [];
            const changedStory = matching.length === 1 ? matching[0] : null;
            if (checking && changedStory?.publicationStatus === 'published') {
                clearCheck();
                setUnpublishError('This story is still listed as published. You can choose Unpublish story again.');
                return;
            }
            if (!updatedUser || !changedStory || changedStory.publicationStatus !== 'draft') {
                requireCheck();
                return;
            }
            clearCheck();
            unpublishFocus.current = focus;
            setUnpublishReceipt(changedStory);
            onUserUpdate(updatedUser);
            setUnpublishTarget(null);
        } catch (failure) {
            if (unpublishOwner.current !== requestOwner) return;
            if (checking || !(failure instanceof api.ApiError) || failure.status < 400
                || failure.status >= 500 || failure.status === 408 || failure.status === 409) requireCheck();
            else setUnpublishError(failure.message || 'The story could not be unpublished.');
        } finally {
            unpublishRequests.current.delete(targetKey);
            if (unpublishOwner.current === requestOwner) setPendingBookId(null);
        }
    };
    const renderStory = (book: Book) => {
        const storyTitle = studioStoryTitle(book.title);
        const StoryTitleHeading = view === 'stories' ? 'h2' : 'h3';
        const shownChapters = new Set(book.chapters.filter(hasChapterDestination).map(chapter => chapter.id.trim())).size;
        const chapterCountLabel = book.studioChapterRosterIncomplete && shownChapters === 0
            ? 'Chapter count unavailable'
            : `${shownChapters.toLocaleString()} ${shownChapters === 1 ? 'chapter' : 'chapters'}${book.studioChapterRosterIncomplete ? ' shown' : ''}`;

        const latestFirst = [...book.chapters].reverse();
        const lastEditedDraft = recentWriting?.bookId === book.id
            ? book.chapters.find(chapter => chapter.id === recentWriting.chapterId && chapter.status === 'draft' && hasChapterDestination(chapter))
            : undefined;
        const hasDraft = latestFirst.some(chapter => chapter.status === 'draft');
        const draft = lastEditedDraft || latestFirst.find(chapter => chapter.status === 'draft' && hasChapterDestination(chapter));
        const checkChapterList = Boolean(book.studioChapterRosterIncomplete && !hasDraft);
        const chapterListNoticeId = `studio-story-action-chapter-list-${encodeURIComponent(book.id)}`;
        const lastEditedPublishedUpdate = recentWriting?.bookId === book.id
            ? book.chapters.find(chapter => chapter.id === recentWriting.chapterId && chapter.status === 'published' && chapter.hasUnpublishedChanges === true && hasChapterDestination(chapter))
            : undefined;
        const unpublishedEdits = lastEditedPublishedUpdate || latestFirst.find(chapter => chapter.status === 'published' && chapter.hasUnpublishedChanges === true && hasChapterDestination(chapter));
        return <article key={book.id} data-studio-story-row={book.id} className="ww-studio-story-row ww-arrive">
        <a className="ww-studio-story-cover" data-studio-story-link={book.id} href={studioPath(book)} tabIndex={-1} aria-hidden="true"><ResilientImage src={book.coverUrl} alt="" fallbackLabel={storyTitle} variant="cover" className="ww-studio-row-cover" /></a>
        <div className="ww-studio-story-copy"><a data-studio-story-title data-studio-story-link={book.id} href={studioPath(book)} className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><StoryTitleHeading dir="auto" className="font-sans tracking-[-0.015em]">{storyTitle}</StoryTitleHeading></a><p><bdi dir="auto">{studioReadableLabel(book.genres[0]) || studioReadableLabel(book.category) || 'Story'}</bdi> · {chapterCountLabel}</p></div>
        <span className={`ww-studio-status ${book.publicationStatus === 'published' || book.publicationStatus === 'draft' ? book.publicationStatus : 'unknown'}`}>{book.publicationStatus === 'published' ? 'Published' : book.publicationStatus === 'draft' ? 'Private draft' : 'Publication status unavailable'}</span>
        <DisclosureMenu label={`Actions for ${storyTitle}`}><a href={studioPath(book)} aria-describedby={checkChapterList ? chapterListNoticeId : undefined}><NotebookPen size={16} />Manage chapters</a>{unpublishedEdits && <a href={editPath(book, unpublishedEdits)}><NotebookPen size={16} className="shrink-0" aria-hidden="true" /><span className="min-w-0">Continue unpublished edits <bdi dir="auto" className="block text-xs [overflow-wrap:anywhere]">{studioReadableLabel(unpublishedEdits.title) || 'Untitled chapter'}</bdi></span></a>}{draft ? <a href={editPath(book, draft)}><Plus size={16} className="shrink-0" aria-hidden="true" /><span className="min-w-0">Continue draft <bdi dir="auto" className="block text-xs [overflow-wrap:anywhere]">{studioReadableLabel(draft.title) || 'Untitled chapter'}</bdi></span></a>
            : hasDraft ? <p className="px-3 py-2 text-xs text-[var(--studio-muted)] [overflow-wrap:anywhere]">Draft link unavailable</p>
            : checkChapterList ? <p id={chapterListNoticeId} className="px-3 py-2 text-xs text-[var(--studio-muted)] [overflow-wrap:anywhere]">The chapter list is incomplete. Check existing chapters before creating one.</p>
            : <a href={editPath(book)}><Plus size={16} />New chapter</a>}{book.publicationStatus === 'published' && <><button onClick={() => setShareBook(book)}><Share2 size={16} />Share story</button><a href={`/write/analytics?book=${encodeURIComponent(book.id)}`}><BookOpen size={16} />Statistics</a><button onClick={() => { setUnpublishError(''); setUnpublishTarget(book); }} disabled={pendingBookId === book.id}>Return to draft</button></>}</DisclosureMenu>
        </article>;
    };

    const firstName = typeof currentUser.name === 'string' ? currentUser.name.trim().split(/\s+/u)[0] : '';
    return (
        <div className="ww-writer-dashboard" data-view={view} onFocusCapture={event => {
            const target = event.target;
            if (!(target instanceof HTMLElement)
                || !target.matches(':is(a[href], button, input[type="search"], select):focus-visible')
                || target.closest('[role="dialog"], [role="alertdialog"]')) return;
            requestAnimationFrame(() => {
                if (document.activeElement !== target || !target.isConnected) return;
                const viewportTop = window.visualViewport?.offsetTop ?? 0;
                const viewportBottom = viewportTop + (window.visualViewport?.height ?? window.innerHeight);
                const nav = document.querySelector('.v2-nav-wrap');
                const dock = document.querySelector('.v2-bottom-nav');
                const top = Math.max(viewportTop, nav?.getBoundingClientRect().bottom ?? viewportTop);
                const bottom = dock?.getClientRects().length ? Math.min(viewportBottom, dock.getBoundingClientRect().top) : viewportBottom;
                const box = target.getBoundingClientRect();
                const inset = Math.max(0, Math.min(6, (bottom - top - box.height) / 2));
                const space = bottom - top - inset * 2;
                if (space <= 0) return;
                const targetTop = box.height <= space
                    ? Math.min(Math.max(box.top, top + inset), bottom - inset - box.height) : top + inset;
                const shift = box.top - targetTop;
                if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
            });
        }}>
            <header className="ww-studio-pagehead">
                <span className="ww-studio-eyebrow">{view === 'comments' ? 'Reader conversation' : 'Your writing'}</span>
                <div><div><h1 ref={view === 'comments' ? inboxHeading : view === 'overview' ? studioOverviewHeading : undefined} tabIndex={view === 'comments' ? -1 : undefined} className="focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-offset-4">{view === 'stories' ? 'My stories' : view === 'comments' ? 'Reader comments' : 'Writer studio'}</h1><p className="[overflow-wrap:anywhere]">{view === 'overview' ? <>Welcome back{firstName ? <>, <bdi dir="auto">{firstName}</bdi></> : null}. Pick up your draft, or start something new.</> : view === 'stories' ? 'Every world you’re building, in one place.' : 'Read what stayed with your readers, and keep the conversation going.'}</p></div>{view !== 'comments' && <a href="/write/book/create" ref={newStoryHeaderLink} data-studio-create-shortcut="header" onClick={view === 'overview' ? rememberOverviewReturn : undefined} className="ww-studio-primary">New story <Plus size={18} /></a>}</div>
            </header>

            {view !== 'comments' && unpublishReceipt && drafts.some(book => book.id === unpublishReceipt.id) && <div className="mb-5 rounded-lg border p-3 [overflow-wrap:anywhere]">
                <p ref={unpublishReceiptStatus} role="status" tabIndex={-1} aria-describedby={unpublishReceiptTitleId} className="rounded-sm font-semibold focus-visible:outline focus-visible:outline-2">Story is now a private draft.</p>
                <p id={unpublishReceiptTitleId}><bdi dir="auto">{studioStoryTitle(unpublishReceipt.title)}</bdi></p>
                <a href={studioPath(unpublishReceipt)} className="ww-studio-text-link">View private draft <ArrowRight size={16} aria-hidden="true" /></a>
            </div>}
            {view === 'overview' && <>
                {recentDraft ? <section className="ww-studio-resume" aria-label="Continue your draft"><ResilientImage src={recentDraft.book.coverUrl} alt="" fallbackLabel={studioStoryTitle(recentDraft.book.title)} variant="cover" className="ww-studio-resume-cover" loading="eager" /><div><span className="ww-studio-eyebrow">Continue your draft</span><h2 id="studio-resume-destination" dir="auto" className="text-start">{recentDraft.chapter ? resumedChapterTitle || (resumedChapterNumberUnconfirmed ? 'Untitled chapter' : `Chapter ${resumedChapterNumberLabel}`) : studioStoryTitle(recentDraft.book.title)}</h2><p id="studio-resume-story-context">{recentDraft.chapter ? <><bdi dir="auto">{studioStoryTitle(recentDraft.book.title)}</bdi>{`${resumedChapterNumberUnconfirmed ? ' · Chapter number unavailable' : resumedChapterTitle ? ` · Chapter ${resumedChapterNumberLabel}` : ''} · ${resumedWordLabel}`}</> : resumeChapterListUnconfirmed ? 'WordWeft couldn’t confirm the chapter list.' : resumeShowsChapterList ? 'This story already has chapters.' : 'Ready for its first chapter'}</p><span className="ww-studio-private"><Cloud size={16} />{latestPublishedDeviceDraft ? 'A draft copy is available on this device. Open this chapter to review and recover it.' : recentDraft.chapter?.status === 'published' ? 'New edits stay private until published' : recentDraft.chapter?.status === 'scheduled' ? resumeMonthLabel && resumeMonth ? <span className="min-w-0">{resumeSchedulePassed ? 'Scheduled month has passed:' : 'Scheduled month:'} <time dateTime={resumeMonth}>{resumeMonthLabel}</time> · {resumeSchedulePassed ? 'Publication hasn’t been confirmed.' : 'Release day and time unavailable'}</span> : resumeCalendarDate ? <span className="min-w-0">{resumeSchedulePassed ? 'Scheduled date has passed:' : 'Scheduled date:'} <time dateTime={resumeCalendarDay}>{resumeCalendarDate}</time> · {resumeSchedulePassed ? 'Publication hasn’t been confirmed.' : resumeFloatingTime ? 'Release time zone unavailable' : 'Release time unavailable'}</span> : !resumeExactSchedule ? 'Release time unavailable. Publication hasn’t been confirmed.' : <span className="min-w-0">Scheduled for <time dateTime={resumeExactSchedule.toISOString()}>{resumeExactScheduleLabel}</time> · {resumeSchedulePassed ? 'Publication hasn’t been confirmed.' : 'Private until released'}</span> : recentDraft.chapter && recentDraft.chapter.status !== 'draft' ? 'Chapter release status unavailable. Check before publishing.' : 'Private until you publish'}</span></div><a ref={studioResumeLink} data-studio-resume-link href={resumeHref} onClick={rememberOverviewReturn} aria-describedby="studio-resume-destination studio-resume-story-context" className="ww-studio-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{resumeShowsChapterList ? 'Open story studio' : 'Continue writing'} <ArrowRight size={19} /></a></section> : unopenableDraftBook ? <section className="ww-studio-resume" aria-label="Draft link unavailable"><ResilientImage src={unopenableDraftBook.coverUrl} alt="" fallbackLabel={studioStoryTitle(unopenableDraftBook.title)} variant="cover" className="ww-studio-resume-cover" /><div><span className="ww-studio-eyebrow">Draft link unavailable</span><h2 dir="auto" className="text-start">{studioStoryTitle(unopenableDraftBook.title)}</h2><p>WordWeft couldn’t confirm a link to this draft.</p></div><a href={studioPath(unopenableDraftBook)} className="ww-studio-primary">Open story studio <ArrowRight size={19} aria-hidden="true" /></a></section> : storyRecordsIncomplete ? (
                    <section className="ww-studio-resume ww-studio-resume-empty" aria-labelledby="studio-draft-unavailable">
                        <div className="ww-studio-empty-icon"><NotebookPen size={30} strokeWidth={1.5} aria-hidden="true" /></div>
                        <div><span className="ww-studio-eyebrow">Draft availability unconfirmed</span><h2 id="studio-draft-unavailable">Some writing couldn’t be loaded</h2><p>WordWeft couldn’t check every story for a draft. This doesn’t mean your drafts are gone.</p></div>
                        {allBooks.length ? <a href="/write?view=stories" className="ww-studio-primary">Check My stories <ArrowRight size={19} aria-hidden="true" /></a>
                            : <button type="button" className="ww-studio-primary" onClick={() => window.location.reload()}>Reload Writer Studio</button>}
                    </section>
                ) : <section className="ww-studio-resume ww-studio-resume-empty"><div className="ww-studio-empty-icon"><NotebookPen size={30} strokeWidth={1.5} /></div><div><span className="ww-studio-eyebrow">Your next story starts here</span><h2>A place for your unfinished ideas.</h2><p>Create a private draft. Take it one chapter at a time.</p></div><a href="/write/book/create" ref={startStoryHeroLink} data-studio-create-shortcut="hero" onClick={rememberOverviewReturn} className="ww-studio-primary">Start a story <ArrowRight size={19} /></a></section>}
                <section className="ww-studio-metrics" aria-label="Writing overview"><article><BookOpen size={20} /><span>{incompleteViews && canShowTotalViews ? 'Known story views' : 'Story views'}</span><strong data-metric-unavailable={!canShowTotalViews || undefined}>{canShowTotalViews ? totalViews.toLocaleString() : 'Unavailable'}</strong><small>{incompleteViews ? 'Some story totals unavailable' : 'All-time story opens'} · {publishedChapterCountLabel}</small></article><article><Users size={20} /><span>Followers</span><strong data-metric-unavailable={followerCount === null || undefined}>{followerCountLabel}</strong><small>Your writing community</small></article><article><MessageCircle size={20} /><span>Reader conversations</span><strong>{overviewConversationCount}</strong>{!overviewConversationsLoading && incompleteOverviewConversations && !totalComments && <small>{overviewHasUncheckedChapters && !commentsError && !incompleteConversationRoster ? "Some chapters haven’t been checked" : "Count unavailable"}</small>}<a className="max-[760px]:min-h-[44px] focus-visible:outline focus-visible:outline-2" href="/write?view=comments">Open reader conversations <ArrowRight size={14} aria-hidden="true" /></a></article></section>
                <div className="ww-studio-overview-grid"><section ref={overviewStoriesSection} className="ww-studio-stories"><header><h2>Your stories</h2><a ref={overviewStoriesLink} onClick={rememberOverviewReturn} className="inline-flex items-center max-[760px]:min-h-[44px] focus-visible:outline focus-visible:outline-2" href="/write?view=stories">View all stories <ArrowRight size={18} aria-hidden="true" /></a></header>{allBooks.length && storyRecordsIncomplete ? <p role="status" className="mb-3 text-sm text-[var(--studio-muted)]">Some stories couldn’t be shown. The stories that loaded are still here.</p> : null}{allBooks.length ? allBooks.slice(0, 4).map(renderStory) : storyRecordsIncomplete ? <div className="ww-studio-empty"><BookOpen size={30} aria-hidden="true" /><h3>Story list unavailable</h3><p>Reload Writer Studio to check for your existing stories.</p></div> : <div className="ww-studio-empty"><BookOpen size={30} /><h3>Your first story is waiting.</h3><p>Add a title, a little context, and the opening chapter.</p><a href="/write/book/create" ref={firstStoryCardLink} data-studio-create-shortcut="card" onClick={rememberOverviewReturn} className="ww-studio-text-link">Create your first story <ArrowRight size={17} /></a></div>}</section><aside ref={overviewConversationSection} className="ww-studio-conversation min-w-0"><span className="ww-studio-eyebrow">Reader conversation</span><h3 id="studio-overview-conversations-heading" ref={overviewConversationHeadingRef} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" aria-live="polite">{overviewConversationHeading}</h3>{!overviewConversationsLoading && incompleteConversationRoster && <p>Some story chapters couldn’t be checked. The full conversation count is unavailable.</p>}{!overviewConversationsLoading && overviewHasUncheckedChapters && <p>Open comments to check chapters that report zero comments.</p>}{!overviewConversationsLoading && (totalComments > 0 || !incompleteOverviewConversations) && <p>{totalComments ? `${conversationStats.conversations.toLocaleString()} reader ${conversationStats.conversations === 1 ? 'thread' : 'threads'} · ${conversationStats.readerMessages.toLocaleString()} reader ${conversationStats.readerMessages === 1 ? 'message' : 'messages'}${incompleteOverviewConversations ? ' loaded so far' : ''}. Your own replies are excluded.` : 'When readers respond to a published chapter, their comments will be here.'}</p>}<a href="/write?view=comments" className="ww-studio-text-link" data-studio-overview-thread onClick={rememberOverviewReturn}>Open comments <ArrowRight size={18} /></a>{commentsError && <p role="alert"><span id="studio-overview-comments-error" dir="auto" className="[overflow-wrap:anywhere]">{commentsError}</span><button type="button" ref={overviewRetryButton} aria-describedby="studio-overview-comments-error" className="ww-studio-text-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                    if (event.detail === 0 && event.currentTarget === document.activeElement) {
                        overviewRetryFocus.current = commentsSourceKey;
                        const heading = overviewConversationHeadingRef.current;
                        if (heading) {
                            heading.focus({ preventScroll: true });
                            revealPlanningFieldFeedback(heading, 'studio-overview-conversations-heading');
                        }
                    }
                    setCommentsRefresh(value => value + 1);
                }}>Try again</button></p>}{filterWriterComments(comments, currentUser.id, 'unanswered', '', null, repliesByThread).slice(0, 2).map(comment => <div className="ww-studio-recent-thought" key={inboxCommentContextId(comment)}><small id={`studio-preview-${inboxCommentContextId(comment)}`} className="[overflow-wrap:anywhere]"><bdi dir="auto">{studioReaderName(comment)}</bdi> · <bdi dir="auto">{studioStoryTitle(comment.bookTitle)}</bdi> · <bdi dir="auto">{studioReadableLabel(comment.chapterTitle) || 'Chapter title unavailable'}</bdi></small><small><InboxCommentDate value={comment.createdAt} /></small><p dir="auto" className="text-start whitespace-pre-line">{readerPassageExcerpt(comment.content, 140)}</p><a href={`/write?view=comments&thread=${encodeURIComponent(comment.id)}&threadBook=${encodeURIComponent(comment.bookId)}&threadChapter=${encodeURIComponent(comment.chapterId)}`} className="ww-studio-text-link" data-studio-overview-thread onClick={rememberOverviewReturn} aria-describedby={`studio-preview-${inboxCommentContextId(comment)}`}>Read and reply <ArrowRight size={14} /></a></div>)}<div className="ww-studio-conversation-rule" /><span className="ww-studio-eyebrow">Your manuscript</span><p>{manuscriptSummary}{unknownPublication > 0 && <>{storyRecordsIncomplete ? ' ' : ' · '}{unknownPublication.toLocaleString()} with publication status unavailable{storyRecordsIncomplete && '.'}</>}</p><a href="/write/analytics" className="ww-studio-text-link">View statistics <ArrowRight size={18} /></a></aside></div>
                {(!storyRecordsIncomplete || allBooks.length > 0) && <div className="ww-studio-quickstart"><WriterQuickStart currentUser={{ ...currentUser, writtenBooks: allBooks }} /></div>}
            </>}

            {view === 'stories' && <section ref={storiesSection} onClickCapture={rememberStoryReturn}>{storyRecordsIncomplete ? <div className="mb-3 text-sm text-[var(--studio-muted)]"><p id="studio-story-roster-status" role="status">{storyRosterRetry === 'pending' ? 'Checking for missing stories. Any stories already loaded are still here.' : storyRosterRetry === 'failed' ? 'Couldn’t confirm the full story list. Any stories already loaded are still here.' : allBooks.length ? 'Some story records couldn’t be shown. Counts include only the stories that loaded.' : 'The story records couldn’t be read. Story counts are unavailable.'}</p><button type="button" className="ww-studio-text-link min-h-11 focus-visible:outline focus-visible:outline-2" aria-describedby="studio-story-roster-status" aria-disabled={storyRosterRetry === 'pending' || undefined} aria-busy={storyRosterRetry === 'pending' || undefined} onClick={event => void retryMissingStories(event)}>{storyRosterRetry === 'pending' ? 'Checking stories…' : 'Retry missing stories'}</button></div> : storyRosterRetry === 'complete' && <p ref={storyRosterReceipt} tabIndex={-1} role="status" className="mb-3 text-sm text-[var(--studio-muted)] focus-visible:outline focus-visible:outline-2">Story list updated.</p>}<div className="ww-studio-story-filters"><div role="tablist" aria-label="Story status" className="flex-wrap">{visibleStatusFilters.map(value => {
                    const label = value === 'all' ? 'All stories' : value === 'draft' ? 'Drafts' : value === 'unknown' ? 'Status unavailable' : 'Published';
                    const count = value === 'all' ? matchingStoryTitles.length : matchingStoryTitles.filter(book => hasStoryStatus(book, value)).length;
                    const descriptionId = `studio-story-status-count-${value}`;
                    const countLabel = `${count.toLocaleString()} ${count === 1 ? 'story' : 'stories'}`;
                    const shownCount = storyRecordsIncomplete ? (count ? `${count.toLocaleString()} loaded` : '—') : count.toLocaleString();
                    const countDescription = storyRecordsIncomplete
                        ? (count ? `${countLabel} loaded; total unavailable` : 'Story count unavailable')
                        : countLabel;
                    return <button type="button" role="tab" aria-label={label} aria-describedby={descriptionId} id={`studio-story-status-${value}`} aria-controls="studio-stories-panel" aria-selected={filter === value} tabIndex={filter === value ? 0 : -1} data-story-status={value} className={filter === value ? 'active' : ''} key={value} onKeyDown={event => handleStoryStatusKey(event, value)} onClick={() => setFilter(value)}>{label}<small id={descriptionId}><span aria-hidden="true">{shownCount}</span><span className="sr-only">{countDescription}</span></small></button>;
                })}</div><div className="flex min-w-0 items-center gap-2.5 text-[var(--studio-blue)] max-[760px]:min-h-[49px] max-[760px]:border-t max-[760px]:border-[var(--studio-line)]"><Search size={17} aria-hidden="true" className="shrink-0 max-[200px]:hidden" /><input ref={storySearchInput} className="min-w-0 [&::-webkit-search-cancel-button]:appearance-none" type="search" dir="auto" value={storySearchComposition ?? search} maxLength={storySearchLimit}
                aria-describedby={[storySearchPasteWarning && 'studio-story-search-paste-warning', storySearchQuery && 'studio-story-search-enter-hint'].filter(Boolean).join(' ') || undefined}
                onKeyDown={event => {
                    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                        || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composingStorySearch.current) return;
                    if (event.repeat) {
                        if (event.key === 'Escape' && (storySearchPasteWarning || search)) {
                            event.preventDefault();
                            event.stopPropagation();
                        }
                        return;
                    }
                    if (event.key === 'Escape' && storySearchPasteWarning) {
                        // Dismiss the paste warning without clearing the searchbox's existing query.
                        event.preventDefault();
                        event.stopPropagation();
                        setStorySearchPasteWarning(false);
                        return;
                    }
                    if (event.key !== 'Enter' || !storySearchQuery) return;
                    const target = visibleBooks.length
                        ? storiesSection.current?.querySelector<HTMLAnchorElement>('.ww-studio-story-copy a[href]')
                        : noStorySearchResults.current;
                    if (!target) return;
                    event.preventDefault();
                    focusStorySearchResult(target);
                }}
                onPaste={event => {
                    const field = event.currentTarget;
                    const raw = event.clipboardData.getData('text/plain');
                    const paste = raw.replace(/[\r\n]+/g, ' ');
                    const start = field.selectionStart ?? field.value.length;
                    const end = field.selectionEnd ?? start;
                    const oversized = field.value.length - (end - start) + paste.length > storySearchLimit;
                    if (oversized || raw !== paste) event.preventDefault();
                    setStorySearchPasteWarning(oversized);
                    if (oversized) {
                        requestAnimationFrame(() => {
                            const notice = storyPasteNotice.current;
                            if (!notice || document.activeElement !== field) return;
                            const viewport = window.visualViewport;
                            const offset = viewport?.offsetTop ?? 0;
                            const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
                            const dock = document.querySelector('.v2-bottom-nav');
                            const header = document.querySelector('.v2-nav-wrap');
                            const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
                            const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
                            const fieldTop = field.getBoundingClientRect().top;
                            const noticeEnd = notice.getBoundingClientRect().bottom;
                            const shift = fieldTop < top || noticeEnd - fieldTop > bottom - top
                                ? fieldTop - top : Math.max(0, noticeEnd - bottom);
                            if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                        });
                    } else if (paste !== raw) {
                        field.setRangeText(paste, start, end, 'end');
                        if (composingStorySearch.current) setStorySearchComposition(field.value);
                        else setSearch(field.value);
                    }
                }} onCompositionStart={event => {
                composingStorySearch.current = true;
                setStorySearchComposition(event.currentTarget.value);
            }} onChange={event => {
                setStorySearchPasteWarning(false);
                if (composingStorySearch.current) setStorySearchComposition(event.currentTarget.value);
                else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = search;
                else setSearch(event.currentTarget.value);
            }} onCompositionEnd={event => {
                if (!composingStorySearch.current) { event.currentTarget.value = search; return; }
                resetStorySearchComposition();
                setSearch(event.currentTarget.value);
            }} placeholder="Search your stories" aria-label="Search your stories" />{(storySearchComposition ?? search).length > 0 && <button type="button" aria-label="Clear story search" className="min-h-11 min-w-11 shrink-0 rounded-sm px-2 text-xs font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => { resetStorySearchComposition(); setStorySearchPasteWarning(false); setSearch(''); storySearchInput.current?.focus(); }}>Clear</button>}</div></div>{storySearchPasteWarning && <p ref={storyPasteNotice} id="studio-story-search-paste-warning" role="status" className="mb-3 text-sm text-[var(--studio-muted)]">Nothing was pasted. Story search supports up to {storySearchLimit.toLocaleString()} characters.</p>}<p role="status" className="mb-4 text-sm text-[var(--studio-muted)] empty:mb-0">{storySearchQuery ? visibleBooks.length > 0 ? `${visibleBooks.length.toLocaleString()} matching ${visibleBooks.length === 1 ? 'story' : 'stories'}`  : emptyStorySearchHeading : ''}</p>{storySearchQuery && <p id="studio-story-search-enter-hint" className="mb-4 text-xs text-[var(--studio-muted)]">{visibleBooks.length ? 'Press Enter in the search box to focus the first matching story.' : 'Press Enter in the search box to jump to the no-results message.'}</p>}<div id="studio-stories-panel" role="tabpanel" aria-labelledby={`studio-story-status-${filter}`} tabIndex={visibleBooks.length ? undefined : 0} className="ww-studio-stories is-story-library rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{visibleBooks.length ? visibleBooks.map(renderStory) : <div className="ww-studio-empty"><NotebookPen size={32} /><h2 ref={storySearchQuery ? noStorySearchResults : undefined} tabIndex={storySearchQuery ? -1 : undefined} className="font-sans tracking-[-0.015em] rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{storySearchQuery ? emptyStorySearchHeading : emptyStatusFilter ? emptyStatusHeading : storyRecordsIncomplete ? 'Your story list couldn’t be read.' : 'A blank page is a beginning.'}</h2><p>{matchesUnderOtherStatus > 0 ? `${matchesUnderOtherStatus.toLocaleString()} matching ${matchesUnderOtherStatus === 1 ? 'story is' : 'stories are'} outside this status filter.` : storySearchQuery ? <>{storyRecordsIncomplete ? 'None of the stories loaded match ' : 'No titles match '}<bdi dir="auto" className="[overflow-wrap:anywhere]">“{search.trim()}”</bdi>. {storyRecordsIncomplete ? 'Some story records couldn’t be shown, so there may be more matches.' : 'Try another title or change the status filter.'}</> : emptyStatusFilter ? (storyRecordsIncomplete ? 'Some story records couldn’t be shown. You can still see the stories that loaded.' : 'Your other stories are still in Studio.') : storyRecordsIncomplete ? 'Reload Writer Studio to check your existing stories. This does not mean they are gone.' : 'Your stories stay private until you choose to publish.'}</p>{matchesUnderOtherStatus > 0 ? <button type="button" className="ww-studio-primary" onClick={showAllStoryStatuses}>Search all story statuses <ArrowRight size={18} aria-hidden="true" /></button> : emptyStatusFilter ? <button type="button" className="ww-studio-primary" onClick={showAllStoryStatuses}>Show all stories <ArrowRight size={18} /></button> : storySearchQuery ? <div className="flex flex-wrap justify-center gap-2"><button type="button" className="ww-studio-primary" onClick={() => {
                    storySearchInput.current?.focus(); storySearchInput.current?.select();
                }}>Edit search</button><button type="button" className="ww-studio-text-link min-h-11" onClick={() => { resetStorySearchComposition(); setSearch(''); storySearchInput.current?.focus(); }}>Clear search</button></div> : storyRecordsIncomplete ? <button type="button" className="ww-studio-primary min-h-11 focus-visible:outline focus-visible:outline-2" onClick={() => window.location.reload()}>Reload Writer Studio</button> : <a className="ww-studio-primary" href="/write/book/create">Create a story <Plus size={18} /></a>}</div>}</div></section>}

            {view === 'comments' && <section ref={inboxSection} className="ww-studio-comments">
                <div className="ww-inbox-controls"><label htmlFor="writer-inbox-story">Story<select id="writer-inbox-story" value={inboxBookId} onChange={event=>{keepChosenInboxFocus();setInboxBookId(event.target.value);}}><option value="">All stories</option>{published.map(book=><option key={book.id} value={book.id} dir="auto">{inboxStoryLabels.get(book.id)}</option>)}</select></label><nav aria-label="Reader inbox filters" onKeyDown={event => {
                    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing ||
                        event.nativeEvent.keyCode === 229 || !(event.target instanceof HTMLButtonElement)) return;
                    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-writer-inbox-filter]')];
                    const index = buttons.indexOf(event.target);
                    if (index < 0 || buttons.length < 2) return;
                    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
                    const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : step ? (index + buttons.length + step) % buttons.length : -1;
                    if (next < 0) return;
                    event.preventDefault();
                    buttons[next].focus();
                }}>{(['all','new','unanswered','replied'] as WriterInboxFilter[]).map(value=>{
                    const count = filterWriterComments(comments,currentUser.id,value,inboxBookId,lastInboxVisit,repliesByThread).length;
                    const formattedInboxCount = count.toLocaleString();
                    const incompleteCount = Boolean(commentsError) || incompleteInboxRoster || displayedUncheckedChapterCount > 0;
                    const badge = commentsLoading ? '…' : incompleteCount ? count ? `${formattedInboxCount}+` : '—' : formattedInboxCount;
                    const description = commentsLoading ? 'Loading conversations' : incompleteCount
                        ? count ? `At least ${formattedInboxCount} ${count === 1 ? 'conversation' : 'conversations'} loaded`
                            : commentsError || incompleteInboxRoster ? 'Count unavailable' : 'Some chapters haven’t been checked'
                        : `${formattedInboxCount} ${count === 1 ? 'conversation' : 'conversations'}`;
                    return <button key={value} className="focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-offset-2" data-writer-inbox-filter={value} aria-label={inboxLabels[value]} aria-describedby={`writer-inbox-count-${value}${value === "new" || value === "replied" ? " writer-inbox-filter-help" : ""}`} aria-pressed={inboxFilter===value} onClick={()=>{keepChosenInboxFocus();setInboxFilter(value);}}>{inboxLabels[value]} <small id={`writer-inbox-count-${value}`}><span aria-hidden="true">{badge}</span><span className="sr-only">{description}</span></small></button>;
                })}</nav></div>
                {returnedThreadUnavailable && <p role="status" className="mb-2 text-sm">That discussion is no longer shown here. Your inbox filters are still applied.</p>}
                {inboxStoryTitle && <p role="status" className="mb-2 text-sm font-medium text-[var(--studio-ink)] [overflow-wrap:anywhere]">Showing comments for: <bdi>{inboxStoryTitle}</bdi></p>}
                <p id="writer-inbox-filter-help" className="text-sm mb-6">New means reader activity since your previous inbox visit. Replied means you have answered the thread.</p>
                {newFilterOmitsUndatedActivity && <p role="status" className="mb-4 text-sm text-text-body dark:text-dark-text-body">Some reader activity has no confirmed time. Check All comments to review those conversations.</p>}
                {(commentsError || retryingInbox) && <div className="ww-studio-alert"><span id="writer-inbox-request-error" dir="auto" role="status" className="[overflow-wrap:anywhere]">
                    {retryingInbox ? comments.length ? 'Checking for missing conversations. The comments already loaded are still here.' : 'Trying to load reader conversations again.' : comments.length ? commentsError : 'Reader comments couldn’t load. Try again.'}
                </span><button type="button" ref={inboxRetryButton} aria-disabled={retryingInbox || undefined} aria-describedby="writer-inbox-request-error" className="aria-disabled:cursor-wait" onClick={event => {
                    if (commentsLoading) return;
                    const trigger = event.currentTarget;
                    inboxRetryFocus.current = event.detail === 0 && document.activeElement === trigger ? { scope: replyScope, trigger } : null;
                    setInboxRetrySource(commentsSourceKey);
                    setCommentsLoading(true);
                    setCommentsRefresh(value => value + 1);
                }}>{retryingInbox ? 'Retrying conversations…' : 'Try again'}</button></div>}
                {commentsLoading&&!retryingInbox&&<p role="status">Loading reader conversations…</p>}
                {showInboxCheckReceipt && <p role="status" ref={inboxCheckReceipt} tabIndex={-1} className="mb-4 rounded-sm text-sm font-medium text-[var(--studio-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                    Finished checking chapters that reported zero comments. See the results below.
                </p>}
                {!commentsLoading && incompleteInboxRoster && <p role="status" className="mb-4 text-sm">Some story chapters couldn’t be checked. Conversations shown here may be incomplete.</p>}
                {!commentsLoading && !commentsError && displayedUncheckedChapterCount > 0 && <div className="ww-studio-alert mb-4">
                    <p id="writer-inbox-unchecked-chapters">{displayedUncheckedChapterCount.toLocaleString()} published {displayedUncheckedChapterCount === 1 ? 'chapter reports' : 'chapters report'} zero comments and {displayedUncheckedChapterCount === 1 ? 'hasn’t' : 'haven’t'} been checked.</p>
                    <button type="button" aria-describedby="writer-inbox-unchecked-chapters" onClick={checkReportedEmptyChapters}>Check for reader comments</button>
                </div>}
                {inboxThread && !commentsLoading && resolvedConversationSource === commentsSourceKey && !linkedThread && <p ref={missingInboxThreadNotice} tabIndex={-1} className="mb-3 rounded-sm focus-visible:outline focus-visible:outline-2" role="status">{commentsError || incompleteInboxRoster || (uncheckedChapterCount > 0 && !initialCommentTargets.some(target =>
                    checkLinkedChapter && target.bookId === threadBook && target.chapterId === threadChapter)) ? 'This conversation isn’t in the results loaded so far.' : 'This conversation is no longer available in your inbox. You can still browse your other conversations.'}</p>}
                {movedReply?.scope === replyScope && inboxFilter === 'unanswered' && <div className="mb-4 rounded-lg border p-4">
                    <p role="status">Reply posted. This conversation moved to Replied.</p>
                    <button type="button" className="ww-studio-text-link" onClick={event => {
                        keepChosenInboxFocus();
                        if (event.detail === 0) pendingRepliedFocus.current = { threadId: movedReply.threadId, trigger: event.currentTarget };
                        setInboxFilter('replied');
                    }}>View replied <ArrowRight size={16} /></button>
                </div>}
                {inboxComments.map(comment=><article className="ww-studio-comment ww-arrive-quiet" id={`inbox-thread-${inboxCommentContextId(comment)}`} key={inboxCommentContextId(comment)}><header><span aria-hidden="true" className="ww-studio-avatar">{studioReaderInitials(comment)}</span><div><strong id={`inbox-reader-${inboxCommentContextId(comment)}`}><bdi dir="auto">{studioReaderName(comment)}</bdi></strong>{comment.userId === currentUser.id && <p className="text-xs font-semibold text-[var(--studio-muted)]">Your original comment</p>}<p id={`inbox-thread-destination-${inboxCommentContextId(comment)}`}><bdi>{studioStoryTitle(comment.bookTitle)}</bdi> · <bdi>{studioReadableLabel(comment.chapterTitle) || 'Chapter title unavailable'}</bdi></p><a aria-describedby={`inbox-thread-destination-${inboxCommentContextId(comment)}`} href={writerCommentPath(comment)} className="ww-studio-text-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" data-writer-inbox-thread-link onClick={event => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    if (event.detail === 0 && document.activeElement === event.currentTarget && !readInboxThread()) {
                        updateHistoryState({ wordWeftWriterInboxReturn: { ownerId: currentUser.id, path: writerCommentPath(comment) } });
                    }
                    flushHistoryState();
                }}>{isWriterCommentPassage(comment.paragraphIndex)?`Open passage ${(comment.paragraphIndex + 1).toLocaleString()} thread`:'Open chapter thread'}</a></div><InboxCommentDate value={comment.createdAt} /></header><InboxReaderMessage text={comment.content} context={`inbox-reader-${inboxCommentContextId(comment)} inbox-thread-destination-${inboxCommentContextId(comment)}`} />{Boolean(repliesByThread.get(comment)?.length) && <details open={!inboxReplyGroupIsLong(repliesByThread.get(comment))} className="ww-inbox-replies" onKeyDown={event => {
                    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
                    event.preventDefault();
                    closeDisclosureAndRevealSummary(event.currentTarget);
                }}><summary className="min-h-11 cursor-pointer py-2 font-semibold underline decoration-dotted underline-offset-4 focus-visible:outline focus-visible:outline-2">{(repliesByThread.get(comment)?.length || 0).toLocaleString()} {repliesByThread.get(comment)?.length === 1 ? "reply" : "replies"}</summary>{repliesByThread.get(comment)?.map(({ comment: reply, parentName })=><div className="ww-studio-comment-reply" key={reply.id}><div className="mb-1 flex flex-wrap items-center gap-x-3"><strong className="[overflow-wrap:anywhere]"><bdi dir="auto">{studioReaderName(reply)}</bdi></strong><span className="text-xs text-[var(--studio-muted)]"><InboxCommentDate value={reply.createdAt} /></span></div>{studioReadableLabel(parentName) && <small className="block text-text-body dark:text-dark-text-body">Reply to <bdi dir="auto">{studioReadableLabel(parentName)}</bdi></small>}<p dir="auto" className="whitespace-pre-wrap">{reply.content}</p></div>)}
                {inboxReplyGroupIsLong(repliesByThread.get(comment)) && <button type="button" className="ww-studio-text-link mt-2 min-h-11 focus-visible:outline focus-visible:outline-2" onClick={event => {
                    const details = event.currentTarget.closest('details');
                    if (details) closeDisclosureAndRevealSummary(details);
                }}>Hide replies</button>}</details>}{replyTarget?.id===inboxCommentContextId(comment)?<WriterReplyForm key={inboxCommentContextId(comment)} ownerId={currentUser.id}
                    thread={{ ...comment, bookTitle: studioStoryTitle(comment.bookTitle), chapterTitle: studioReadableLabel(comment.chapterTitle) || 'this chapter' }}
                    onDraftStateChange={kept=>markKeptReply(inboxCommentContextId(comment),kept)} onCancel={(event,keptDraft)=>{ const threadId=inboxCommentContextId(comment); if (event.detail === 0) replyReturnThread.current=threadId; markKeptReply(threadId,keptDraft); setReplyTarget(null); }} onSent={(reply, restoreFocus)=>{markKeptReply(inboxCommentContextId(comment),null);if (restoreFocus && activeReplyScope.current === replyScope && inboxFilter !== 'unanswered') replyReturnThread.current = inboxCommentContextId(comment); setComments(current=>current.some(item=>inboxCommentContextId(item)===inboxCommentContextId(reply)) ? current : [...current,{...reply,bookTitle:comment.bookTitle,chapterTitle:comment.chapterTitle}]);setReplyTarget(current=>current===replyTarget?null:current);if(inboxFilter==='unanswered' && activeReplyScope.current===replyScope)setMovedReply({ scope: replyScope, threadId: inboxCommentContextId(comment) });}}/>:<button className="ww-studio-text-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current" data-writer-reply-thread={inboxCommentContextId(comment)} aria-describedby={`inbox-reader-${inboxCommentContextId(comment)}`} onClick={()=>{const id=inboxCommentContextId(comment);setReplyTarget({id});}}><MessageCircle size={16}/>{keptReplyDrafts.get(keptReplyKey(inboxCommentContextId(comment))) === "unconfirmed" ? "Check reply status" : keptReplyDrafts.has(keptReplyKey(inboxCommentContextId(comment))) ? "Resume reply draft" : "Reply"}</button>}</article>)}
                {inboxComments.length > 0 && <button type="button" className="ww-studio-text-link min-h-11" onClick={event => {
                    const section = event.currentTarget.closest('section');
                    const activeFilter = section?.querySelector<HTMLButtonElement>('[data-writer-inbox-filter][aria-pressed="true"]');
                    activeFilter?.focus({ preventScroll: true });
                    activeFilter?.scrollIntoView({ block: 'center' });
                }}>Back to inbox filters <ArrowRight size={16} aria-hidden="true" /></button>}
                {!commentsLoading && !commentsError && !inboxComments.length && <div className="ww-studio-empty"><MessageCircle size={34}/><h2 className="font-sans tracking-[-0.015em]">{comments.length ? 'No comments match these filters.' : incompleteInboxRoster || displayedUncheckedChapterCount ? 'No reader comments found in the chapters checked.' : 'No reader comments yet.'}</h2><p>{comments.length ? 'Try All comments or choose another story.' : incompleteInboxRoster ? 'WordWeft couldn’t check every story chapter.' : displayedUncheckedChapterCount ? 'Check the remaining chapters before ruling out new comments.' : 'Publish and share a chapter to invite a conversation.'}</p>{comments.length?<button type="button" className="ww-studio-text-link" onClick={event => {
                    keepChosenInboxFocus();
                    if (event.detail === 0 && document.activeElement === event.currentTarget) inboxSection.current?.querySelector<HTMLButtonElement>('[data-writer-inbox-filter="all"]')?.focus();
                    const hasCommentsInStory = !!inboxBookId && filterWriterComments(comments, currentUser.id, 'all', inboxBookId, lastInboxVisit, repliesByThread).length > 0;
                    setInboxFilter('all'); if (!hasCommentsInStory) setInboxBookId('');
                }}>{inboxBookId && filterWriterComments(comments, currentUser.id, 'all', inboxBookId, lastInboxVisit, repliesByThread).length > 0 ? 'Show all comments for this story' : inboxBookId ? 'Show comments from all stories' : 'Show all comments'}</button>:<a href="/write?view=stories" className="ww-studio-text-link">Go to your stories <ArrowRight size={18}/></a>}</div>}
            </section>}
            {shareBook && <ShareModal isOpen onClose={() => setShareBook(null)} book={shareBook} shareTextOverride={`Read my story '${studioStoryTitle(shareBook.title)}' on WordWeft.`} />}
            <ConfirmDialog isOpen={!!unpublishTarget} title="Unpublish story?" message={unpublishTargetNeedsCheck
                ? <>Check whether “<bdi dir="auto">{unpublishTarget ? studioStoryTitle(unpublishTarget.title) : 'this story'}</bdi>” is already back in drafts. Checking won’t resend the unpublish request.</>
                : <>“<bdi dir="auto">{unpublishTarget ? studioStoryTitle(unpublishTarget.title) : 'This story'}</bdi>” will be removed from public reading and return to your drafts. The manuscript stays saved, and you can publish it again. {storyUnpublishScheduleNotice(unpublishTarget?.chapters)}</>}
                confirmLabel={unpublishTargetNeedsCheck ? 'Check story status' : 'Unpublish story'}
                processingLabel={unpublishTargetNeedsCheck ? 'Checking story status…' : 'Unpublishing…'} isProcessing={!!pendingBookId}
                tone={unpublishTargetNeedsCheck ? 'primary' : 'warning'} error={unpublishError} onCancel={() => { setUnpublishTarget(null); setUnpublishError(''); }} onConfirm={handleUnpublish} />
        </div>
    );
};
