import { applyMetadata } from '../utils/pageMetadata';
import { metadataFor, parseRoute, chapterPath, chapterDisplayTitle } from '../seo/metadata.mjs';
import React, { useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from 'react';
import { Flag, MoreHorizontal, Search } from 'lucide-react';
import type { User, Book, BookProgress, ChapterContentResult, Comment, Character, PassageBookmark  } from '../types';
import { ChevronLeftIcon, ChevronRightIcon, Bars3Icon, BookmarkIcon, BookmarkIconSolid, XMarkIcon, PlusIcon, ArrowUturnLeftIcon, HeartIcon, HeartIconSolid, ShareIcon, EyeIcon, ChatBubbleLeftIcon } from '../components/icons/Icons';
import { useTheme } from '../contexts/ThemeContext';
import * as api from '../api/client';
import { discussLink } from '../utils/community';
import { ResilientImage } from '../components/ResilientImage';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { useFeedback } from '../contexts/FeedbackContext';
import { CharacterPreview } from '../components/CharacterPreview';
import { SpoilerReveal } from '../components/SpoilerReveal';
import { MoodAtmosphere } from '../components/MoodAtmosphere';
import { readAtmosphereIntensity, type AtmosphereIntensity } from '../utils/atmosphere';
import { ReaderDiscoveryCoach } from '../components/ReaderDiscoveryCoach';
import { FootnoteTooltip } from '../components/FootnoteTooltip';
import { ShareModal } from '../components/ShareModal';
import { ChapterDisclaimerModal } from '../components/ChapterDisclaimerModal';
import { ReportModal } from '../components/ReportModal';
import parse, { attributesToProps, domToReact } from 'html-react-parser';
import { navigatePath, replaceReaderChapter, returnToStory } from '../utils/navigation';
import { manuscriptChapterMatcher } from '../utils/manuscriptChapterSearch';
import { readReaderPreferences } from '../utils/runtimeLifecycle';
import { readLampMode, type LampReadingMode } from '../utils/lampReading';
import { ReaderLamp } from '../components/ReaderLamp';
import { ReaderStoryBibleDialog } from '../components/ReaderStoryBible';
import { manuscriptProgress } from '../utils/readerProgress';
import { isReadingParagraphIndex, isReadingFinished, mergeReadingSnapshots } from '../utils/readingJourney';
import { WordWeftLogo } from '../components/icons/WordWeftLogo';
import { ReaderSignInGate } from '../components/ReaderSignInGate';
import { consumeReaderResumeIntent, readerChapterPath, saveReaderAuthIntent, type ReaderAuthView } from '../utils/readerAuthIntent';
import { ensureCipherFontLoaded, preloadCipherFonts } from '../utils/cipherFont';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import { ReaderPlaceholder } from '../components/ContentPlaceholder';
import '../styles/reader-v2.css';
import { ReaderPassageTools } from '../components/ReaderPassageTools';
import { authoredPassageTexts, countDiscussionCommentsByPassage, discussionComments, resolvePassageIndex, type DiscussionScope } from '../utils/readingTools';
import { readOptionalValue, writeOptionalValue, readOptionalSessionValue, writeOptionalSessionValue } from '../utils/optionalStorage';

type ContentTheme = 'light' | 'dark' | 'sepia';
type ReaderFont = 'literary' | 'modern';
type ReaderWidth = 'narrow' | 'standard' | 'wide';

interface ReaderPageProps {
    bookId: string;
    chapterIndex: number;
    chapterId?: string;
    currentUser: User | null;
    onUserUpdate: (user: User) => void;
}

const CommentItem: React.FC<{
    comment: Comment;
    allComments: Comment[];
    onReply: (parentId: string, content: string) => Promise<void>;
    onReport: (comment: Comment) => void;
    guestSignIn?: () => void;
    depth: number
}> = ({ comment, allComments, onReply, onReport, guestSignIn, depth }) => {
    const [isReplying, setIsReplying] = useState(false);
    const [replyContent, setReplyContent] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [replyError, setReplyError] = useState('');

    // Keep threading clear without using up the entire mobile reading column.
    const indent = depth > 0 && depth <= 2;
    const replies = allComments.filter(c => c.parentId === comment.id).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const handleSubmitReply = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!replyContent.trim()) return;
        setIsSubmitting(true);
        setReplyError('');
        try {
            await onReply(comment.id, replyContent);
            setReplyContent('');
            setIsReplying(false);
        } catch (error) {
            setReplyError(error instanceof Error ? error.message : 'Your reply could not be posted. Please try again.');
        } finally { setIsSubmitting(false); }
    };

    return (
        <div data-comment-id={comment.id} className={`relative ${indent ? 'ms-4 ' : ''}${depth > 0 ? 'mt-3' : 'mt-4'}`}>
            {indent && (
                <div aria-hidden="true" className="absolute -start-4 top-4 w-4 h-px bg-gray-300 dark:bg-dark-border"></div>
            )}

            <div className={`bg-gray-50 dark:bg-dark-surface-alt p-3 rounded-xl border border-transparent ${isReplying ? 'border-accent/50' : ''}`}>
                <div className="flex items-start gap-2 mb-1">
                    <ResilientImage
                        src={comment.user.avatarUrl}
                        alt={comment.user.name}
                        fallbackLabel={comment.user.name}
                        className="w-6 h-6 rounded-full flex-shrink-0 cursor-pointer"
                        onClick={() => window.location.hash = `/author/${comment.user.id}`}
                    />
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                            <span
                                className="font-sans font-bold text-xs text-text-rich dark:text-dark-text-rich truncate cursor-pointer hover:text-accent"
                                onClick={() => window.location.hash = `/author/${comment.user.id}`}
                            >
                                {comment.user.name}
                            </span>
                            <span className="text-[10px] text-gray-400">{new Date(comment.createdAt).toLocaleDateString()}</span>
                        </div>
                        <p className="text-sm text-text-body dark:text-dark-text-body mt-1 break-words">{comment.content}</p>
                    </div>
                </div>

                <div className="flex justify-end gap-3 mt-2">
                    <button onClick={() => onReport(comment)} className="text-xs font-semibold text-gray-400 hover:text-danger">Report</button>
                    <button
                        onClick={guestSignIn ?? (() => setIsReplying(!isReplying))}
                        className="text-xs font-semibold text-gray-500 dark:text-gray-400 hover:text-accent dark:hover:text-accent flex items-center gap-1"
                    >
                        <ArrowUturnLeftIcon className="w-3 h-3" /> {guestSignIn ? 'Sign in to reply' : 'Reply'}
                    </button>
                </div>

                {isReplying && (
                    <form onSubmit={handleSubmitReply} className="mt-3 animate-slide-in-bottom">
                        {replyError && <p role="alert" className="reader-thread-error">{replyError}</p>}
                        <label className="sr-only" htmlFor={`reply-${comment.id}`}>Reply to {comment.user.name}</label>
                        <textarea
                            id={`reply-${comment.id}`}
                            value={replyContent}
                            onChange={e => setReplyContent(e.target.value)}
                            placeholder={`Replying to ${comment.user.name}...`}
                            className="w-full p-2 text-xs rounded-lg border-gray-300 dark:border-dark-border dark:bg-dark-surface dark:text-dark-text-body focus:ring-accent focus:border-accent resize-none mb-2"
                            rows={2}
                            autoFocus
                        />
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setIsReplying(false)} className="text-xs px-3 py-1 text-gray-500 hover:bg-gray-200 dark:hover:bg-dark-border rounded">Cancel</button>
                            <button
                                type="submit"
                                disabled={isSubmitting || !replyContent.trim()}
                                className="text-xs bg-accent text-white px-3 py-1 rounded font-semibold hover:bg-primary transition-colors disabled:opacity-50"
                            >
                                Reply
                            </button>
                        </div>
                    </form>
                )}
            </div>

            <div className={depth < 2 ? "ms-2 border-s-2 border-gray-100 dark:border-dark-border/50" : undefined}>
                {replies.map(reply => (
                    <CommentItem
                        key={reply.id}
                        comment={reply}
                        allComments={allComments}
                        onReply={onReply}
                        onReport={onReport}
                        guestSignIn={guestSignIn}
                        depth={depth + 1}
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
    commentsLoading: boolean;
    commentsLoaded: boolean;
    commentsError: string;
    onRetryComments: () => void;
    paragraphIndex: number | null;
    paragraphText?: string;
    onAddComment: (content: string, parentId?: string | null) => Promise<void>;
    onReportComment: (comment: Comment) => void;
    guestSignIn?: () => void;
    scope: DiscussionScope;
    initialCommentId?: string | null;
    onScopeChange: (scope: DiscussionScope) => void;
    onReturnToPassage: (index: number) => void;
}> = ({ isOpen, onClose, comments, commentsLoading, commentsLoaded, commentsError, onRetryComments, paragraphIndex, paragraphText, onAddComment, onReportComment, guestSignIn, scope, onScopeChange, onReturnToPassage, initialCommentId }) => {
    const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
    // All and Chapter both post at chapter level; passage composers have distinct drafts.
    const draftKey = paragraphIndex === null ? 'chapter' : `passage:${paragraphIndex}`;
    const newComment = commentDrafts[draftKey] ?? '';
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<{ key: string; message: string } | null>(null);
    const dialogRef = useDialog(isOpen, onClose);
    const present = usePresence(isOpen);
    const submittingRef = useRef(false);
    const focusedLinkedComment = useRef<string | null>(null);
    const linkedCommentReady = !!initialCommentId && scope === 'all' && commentsLoaded && !commentsLoading && !commentsError;
    const missingLinkedComment = linkedCommentReady && !comments.some(comment => comment.id === initialCommentId);
    useEffect(() => {
        if (!initialCommentId) focusedLinkedComment.current = null;
        if (!isOpen || !linkedCommentReady || missingLinkedComment || focusedLinkedComment.current === initialCommentId) return;
        const target = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('[data-comment-id]') ?? []).find(element => element.dataset.commentId === initialCommentId);
        if (!target) return;
        const frame = requestAnimationFrame(() => {
            if (!target.isConnected) return;
            focusedLinkedComment.current = initialCommentId;
            target.tabIndex = -1;
            target.scrollIntoView({ block: 'center' });
            target.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [isOpen, initialCommentId, linkedCommentReady, missingLinkedComment, comments]);
    if (!present) return null;

    const scopedComments = discussionComments(comments, scope, paragraphIndex);
    const topLevelComments = scopedComments.filter(c => !c.parentId);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newComment.trim() || submittingRef.current) return;
        submittingRef.current = true;
        setIsSubmitting(true);
        setSubmitError(null);
        try {
            await onAddComment(newComment, null);
            setCommentDrafts(current => {
                if (current[draftKey] !== newComment) return current;
                const remaining = { ...current };
                delete remaining[draftKey];
                return remaining;
            });
        } catch (error) {
            setSubmitError({ key: draftKey, message: error instanceof Error ? error.message : 'Your comment could not be posted. Please try again.' });
        } finally { submittingRef.current = false; setIsSubmitting(false); }
    };

    return (
        <div className="reader-thread-overlay ww-presence fixed inset-0 z-50 flex justify-end" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined} onClick={onClose}>
            <div className="absolute inset-0 bg-black/20 backdrop-blur-sm"></div>
            <div
                className="reader-thread-panel relative w-full max-w-md h-full flex flex-col"
                ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="reader-thread-title"
                onClick={e => e.stopPropagation()}
            >
                <div className="p-4 border-b border-gray-200 dark:border-dark-border flex justify-between items-center bg-gray-50 dark:bg-dark-surface-alt">
                    <h3 id="reader-thread-title" className="font-sans font-bold text-lg text-text-rich dark:text-dark-text-rich">
                        {paragraphIndex !== null ? `Passage ${paragraphIndex + 1}` : 'Story discussions'}
                    </h3>
                    <button onClick={onClose} aria-label="Close discussion"><XMarkIcon className="w-6 h-6" /></button>
                </div>

                <nav className="reader-discussion-scopes" aria-label="Discussion scope">{(['all','chapter','passage'] as const).map(item => <button type="button" key={item} aria-pressed={scope === item} onClick={() => onScopeChange(item)}>{item === 'all' ? 'All' : item === 'chapter' ? 'Chapter' : 'Passage'} ({discussionComments(comments, item, item === 'passage' ? paragraphIndex : null).length})</button>)}</nav>
                <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
                    {paragraphText && (
                        <div className="reader-passage-context p-3 rounded-lg border-l-4 text-sm italic mb-6">
                            "{paragraphText.substring(0, 150)}{paragraphText.length > 150 ? '...' : ''}"
                        </div>
                    )}

                    {commentsError && <div role="alert" className="reader-thread-error">{commentsError}<button type="button" onClick={onRetryComments}>Retry comments</button></div>}
                    {commentsLoading && <p role="status">Loading comments…</p>}
                    {missingLinkedComment && <p role="status">The linked comment is no longer available. You can still read the chapter discussion.</p>}
                    {topLevelComments.length === 0 && !commentsError && !commentsLoading ? (
                        <div className="text-center py-8 text-gray-500">No comments yet. Be the first!</div>
                    ) : (
                        topLevelComments.map(c => (
                            <div key={c.id} className="reader-thread-comment ww-arrive-quiet">
                            {c.paragraphIndex !== null && <button type="button" className="reader-return-passage" onClick={() => onReturnToPassage(c.paragraphIndex!)}>Return to passage {c.paragraphIndex + 1}</button>}
                            <CommentItem
                                comment={c}
                                allComments={scopedComments}
                                onReply={async (parentId, content) => await onAddComment(content, parentId)}
                                onReport={onReportComment}
                                guestSignIn={guestSignIn}
                                depth={0}
                            /></div>
                        ))
                    )}
                </div>

                <div className="p-4 border-t border-gray-200 dark:border-dark-border bg-gray-50 dark:bg-dark-surface-alt">
                    {guestSignIn ? <button type="button" onClick={guestSignIn} className="w-full bg-accent text-white px-4 py-3 rounded-lg font-semibold">Sign in to join the discussion</button>
                        : scope === 'passage' && paragraphIndex === null ? <p>Select a passage thread above to reply, or open a passage in the chapter.</p> : <form onSubmit={handleSubmit}>
                        {submitError?.key === draftKey && <p role="alert" className="reader-thread-error">{submitError.message}</p>}
                        <label className="reader-thread-input-label" htmlFor="reader-new-comment">Your comment</label>
                        <textarea
                            id="reader-new-comment"
                            value={newComment}
                            onChange={event => {
                                const value = event.target.value;
                                setCommentDrafts(current => ({ ...current, [draftKey]: value }));
                            }}
                            placeholder="Start a new discussion..."
                            className="w-full p-3 rounded-lg border-gray-300 dark:border-dark-border dark:bg-dark-surface dark:text-dark-text-body text-sm focus:ring-accent focus:border-accent resize-none mb-2"
                            rows={3}
                        />
                        <button
                            type="submit"
                            disabled={isSubmitting || !newComment.trim()}
                            aria-busy={isSubmitting}
                            className="w-full bg-accent text-white font-sans font-semibold py-2 rounded-lg hover:bg-primary transition-colors disabled:opacity-50"
                        >
                            {isSubmitting ? 'Posting...' : 'Post Comment'}
                        </button>
                    </form>}
                </div>
            </div>
        </div>
    );
};

const readingAnchorTop = () => Math.min(145, Math.round(window.innerHeight / 3));

function visibleReadingParagraph(manuscript: HTMLElement): number | undefined {
    const { left, right } = manuscript.getBoundingClientRect();
    const x = (Math.max(0, left) + Math.min(window.innerWidth - 1, right)) / 2;
    const y = readingAnchorTop();
    for (const offset of [0, 24, 48]) {
        const block = document.elementFromPoint(x, y + offset)?.closest('.reader-comment-block');
        if (!block || !manuscript.contains(block)) continue;
        const index = Number(block.id.replace(/^paragraph-/, ''));
        if (block.id.startsWith('paragraph-') && isReadingParagraphIndex(index)) return index;
    }
}

const NO_CHAPTER_CHARACTERS: Character[] = [];

export const ReaderPage: React.FC<ReaderPageProps> = ({ bookId, chapterIndex, chapterId, currentUser, onUserUpdate }) => {
    const { theme: globalTheme } = useTheme();
    const [initialReaderPreferences] = useState(() => {
        try {
            const stored = localStorage.getItem('ww_reader_preferences');
            const preferences = readReaderPreferences(stored, globalTheme);
            if (!stored && window.matchMedia('(min-width: 721px)').matches) preferences.fontSize = 19;
            return preferences;
        } catch {
            return readReaderPreferences(null, globalTheme);
        }
    });
    const [book, setBook] = useState<Book | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isChapterLoading, setIsChapterLoading] = useState(false);
    const [chapterLoadAttempt, setChapterLoadAttempt] = useState(0);
    const [failedChapterId, setFailedChapterId] = useState<string | null>(null);
    const [chapterContent, setChapterContent] = useState<ChapterContentResult | null>(null);
    const [currentChapterIndex, setCurrentChapterIndex] = useState(chapterIndex);
    const [resumedChapterId, setResumedChapterId] = useState<string | null>(null);
    const [resumeAnnouncement, setResumeAnnouncement] = useState('');
    const [fontSize, setFontSize] = useState(initialReaderPreferences.fontSize);
    const [atmosphereIntensity, setAtmosphereIntensity] = useState<AtmosphereIntensity>(() => { try { return readAtmosphereIntensity(localStorage.getItem('ww_reader_atmosphere')); } catch { return 'full'; } });
    useEffect(() => { try { localStorage.setItem('ww_reader_atmosphere', atmosphereIntensity); } catch { /* Reading remains available without storage. */ } }, [atmosphereIntensity]);
    const [contentTheme, setContentTheme] = useState<ContentTheme>(initialReaderPreferences.contentTheme);
    const [lampMode, setLampMode] = useState<LampReadingMode>(() => { try { return readLampMode(JSON.parse(localStorage.getItem('ww_reader_preferences') || '{}').lampMode); } catch { return 'off'; } });
    const [readerFont, setReaderFont] = useState<ReaderFont>(initialReaderPreferences.readerFont);
    const [readerWidth, setReaderWidth] = useState<ReaderWidth>(initialReaderPreferences.readerWidth);
    const [lineHeight, setLineHeight] = useState(initialReaderPreferences.lineHeight);
    const [scrollProgress, setScrollProgress] = useState(0);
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
    const [savedPlaceAttempt, setSavedPlaceAttempt] = useState(0);
    const [savedPlaceIssue, setSavedPlaceIssue] = useState<{ scope: string; cached: boolean } | null>(null);
    const manualSavedPlaceRetry = useRef<string | null>(null);
    const [isFocusMode, setIsFocusMode] = useState(false);
    const [isToolbarVisible, setIsToolbarVisible] = useState(true);
    const [quietControls, setQuietControls] = useState(() => readOptionalValue('ww_reader_quiet_controls') === 'true');
    const [discussionCommentId, setDiscussionCommentId] = useState<string | null>(null);
    const [discussionScope, setDiscussionScope] = useState<DiscussionScope>('all');
    const [isPassageToolsOpen, setIsPassageToolsOpen] = useState(false);
    const [passageIndex, setPassageIndex] = useState<number | null>(null);
    const pendingPassageRef = useRef<PassageBookmark | null>(null);
    const readerEntryQueryRef = useRef<URLSearchParams | null>(null);
    const passageTexts = useMemo(() => authoredPassageTexts(chapterContent?.content ?? ''), [chapterContent?.content]);
    const getParagraphs = useCallback(() => passageTexts, [passageTexts]);
    useEffect(() => { writeOptionalValue('ww_reader_quiet_controls', String(quietControls)); setIsToolbarVisible(true); }, [quietControls]);

    const [bookmarkSaving, setBookmarkSaving] = useState(false);
    const [chapterLikeSaving, setChapterLikeSaving] = useState(false);
    const [readerActionError, setReaderActionError] = useState('');
    const [isTocVisible, setIsTocVisible] = useState(false);
    const [tocQuery, setTocQuery] = useState('');
    const [isSettingsPanelVisible, setIsSettingsPanelVisible] = useState(false);
    const [isShareModalOpen, setIsShareModalOpen] = useState(false);
    const [isReaderMoreOpen, setIsReaderMoreOpen] = useState(false);
    const [isDisclaimerOpen, setIsDisclaimerOpen] = useState(false);
    const [reportTarget, setReportTarget] = useState<{ type: 'CHAPTER' | 'COMMENT'; id: string; title: string } | null>(null);

    const [comments, setComments] = useState<Comment[]>([]);
    const passageDiscussionCounts = useMemo(() => countDiscussionCommentsByPassage(comments), [comments]);
    const [commentsLoading, setCommentsLoading] = useState(false);
    const [commentsLoadedFor, setCommentsLoadedFor] = useState<string | null>(null);
    const [commentsError, setCommentsError] = useState('');
    const [commentsRefresh, setCommentsRefresh] = useState(0);
    const [activeParagraphIndex, setActiveParagraphIndex] = useState<number | null>(null);
    const [revealedCommentIndex, setRevealedCommentIndex] = useState<number | null>(null);
    const [isCommentDrawerOpen, setIsCommentDrawerOpen] = useState(false);

    // Quote sharing state
    const [selectedQuote, setSelectedQuote] = useState('');
    const [quoteTooltipPos, setQuoteTooltipPos] = useState<{ x: number; y: number } | null>(null);
    const [shareInitialTab, setShareInitialTab] = useState<'quick' | 'story' | 'quote'>('quick');

    // Character Mention State
    const [characterAttempt, setCharacterAttempt] = useState(0);
    const [characterResult, setCharacterResult] = useState<{ key: string; items: Character[]; failed: boolean } | null>(null);
    const [viewingCharacter, setViewingCharacter] = useState<Character | null>(null);

    const lastScrollY = useRef(0);
    const keyboardNavigationRef = useRef(false);
    const contentRef = useRef<HTMLDivElement>(null);
    const moodContentRef = useRef<HTMLDivElement>(null);
    const saveProgressTimeoutRef = useRef<number | null>(null);
    const hasRecordedView = useRef<string | null>(null);
    const observedProgressRef = useRef(new Map<string, { progress: number; scrollPosition: number; paragraphIndex?: number; revision: number; dirty: boolean }>());
    const progressRestoreRef = useRef<{ chapterId: string; pending: boolean; readerMoved: boolean; viewportWidth: number } | null>(null);
    const activeChapterRef = useRef<string | undefined>(undefined);
    const readerMountedRef = useRef(true);
    const commentsRequestRef = useRef<{ chapterId: string; additions: Comment[] } | null>(null);
    const refreshedReadingAccountRef = useRef(new Set<string>());
    const trackedAccessEventsRef = useRef(new Set<string>());
    const appearanceAnchorRef = useRef<{ element: HTMLElement; top: number } | null>(null);
    const changeAppearance = useCallback((update: () => void) => {
        const blocks = Array.from(moodContentRef.current?.querySelectorAll<HTMLElement>('.reader-comment-block') ?? []);
        const element = blocks.find(block => block.getBoundingClientRect().bottom > 100);
        appearanceAnchorRef.current = element ? { element, top: element.getBoundingClientRect().top } : null;
        update();
    }, []);
    useLayoutEffect(() => {
        const anchor = appearanceAnchorRef.current;
        if (!anchor?.element.isConnected) return;
        window.scrollBy({ top: anchor.element.getBoundingClientRect().top - anchor.top, behavior: 'instant' });
        appearanceAnchorRef.current = null;
    }, [fontSize, readerFont, readerWidth, lineHeight, contentTheme]);
    const moreDialogRef = useDialog(isReaderMoreOpen, () => setIsReaderMoreOpen(false));
    const contentsDialogRef = useDialog(isTocVisible, () => setIsTocVisible(false));
    useEffect(() => {
        if (!isTocVisible) {
            setTocQuery('');
            return;
        }
        const frame = requestAnimationFrame(() => {
            const list = contentsDialogRef.current?.querySelector<HTMLElement>('.reader-toc-list');
            if (list && tocQuery.trim()) {
                list.scrollTop = 0;
                return;
            }
            const current = list?.querySelector<HTMLElement>('[aria-current="location"]');
            if (!list || !current) return;
            const listBounds = list.getBoundingClientRect();
            const chapterBounds = current.getBoundingClientRect();
            if (chapterBounds.top >= listBounds.top && chapterBounds.bottom <= listBounds.bottom) return;
            const relativeTop = chapterBounds.top - listBounds.top;
            // Scroll only the chapter list, never the manuscript behind it.
            list.scrollTop += relativeTop - (list.clientHeight - chapterBounds.height) / 2;
        });
        return () => cancelAnimationFrame(frame);
    }, [contentsDialogRef, isTocVisible, currentChapterIndex, tocQuery]);
    const preferencesDialogRef = useDialog(isSettingsPanelVisible, () => setIsSettingsPanelVisible(false));
    const contentsPresent = usePresence(isTocVisible);
    const preferencesPresent = usePresence(isSettingsPanelVisible);
    const morePresent = usePresence(isReaderMoreOpen);

    const { triggerFeedback, startReadingTimer, checkReadingDuration } = useFeedback();
    const { trackEvent } = useAnalytics();

    const chapter = book?.chapters[currentChapterIndex];
    const savedPlaceScope = JSON.stringify([bookId, chapter?.id, currentUser?.id]);
    const visibleChapterTitle = chapter ? chapterDisplayTitle(chapter.title, currentChapterIndex) : undefined;
    activeChapterRef.current = chapter?.id;
    useEffect(() => {
        readerMountedRef.current = true;
        return () => { readerMountedRef.current = false; };
    }, []);
    useEffect(() => {
        if (book && chapter && window.location.pathname === chapterPath(book.id, chapter.id)) applyMetadata(metadataFor(parseRoute(chapterPath(book.id, chapter.id)), book));
    }, [book, chapter]);
    const [optimisticBookmarked, setOptimisticBookmarked] = useState<boolean | null>(null);
    const isBookmarked = useMemo(
        () => (optimisticBookmarked !== null
            ? optimisticBookmarked
            : !!currentUser?.library.some(shelf => shelf.books.some(savedBook => savedBook.id === bookId))),
        [currentUser, bookId, optimisticBookmarked],
    );
    const disclaimerRequired = !!(book && chapter && ((book.ageRating === 'MATURE_18' || book.ageRating === 'ADULT_21') || book.contentWarnings?.length || chapter.contentWarnings?.length || book.customDisclaimer || chapter.disclaimerNote));
    const disclaimerKey = chapter ? `ww_disclaimer_${bookId}_${chapter.id}` : '';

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
        const bookRequest = api.getBookById(bookId).then(fetchedBook => {
            if (!active) return;
            setBook(fetchedBook);
            const resolvedIndex = chapterId ? fetchedBook?.chapters.findIndex(ch => ch.id === chapterId) ?? -1 : chapterIndex;
            setCurrentChapterIndex(resolvedIndex);
            const selected = fetchedBook?.chapters[resolvedIndex];
            if (selected) replaceReaderChapter(bookId, resolvedIndex, selected.id);
            setIsLoading(false);
        }).catch(() => { if (active) { setBook(null); setIsLoading(false); } });
        return () => { active = false; checkReadingDuration(); };
    }, [bookId, chapterId, chapterIndex]);

    const selectedChapterId = book?.chapters[currentChapterIndex]?.id;
    const characterKey = JSON.stringify([book?.id, selectedChapterId, currentUser?.id, characterAttempt]);
    const currentCharacters = characterResult?.key === characterKey ? characterResult : null;
    const characters = currentCharacters?.items ?? NO_CHAPTER_CHARACTERS;
    useEffect(() => {
        if (!book || !selectedChapterId) return;
        let active = true;
        setIsChapterLoading(true);
        setFailedChapterId(null);
        setChapterContent(null);
        setComments([]);
        setCommentsLoadedFor(null);

        api.getChapterContent(book.id, selectedChapterId)
            .then(result => {
                if (!active) return;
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
                        setResumeAnnouncement("You're signed in — keep reading");
                        window.setTimeout(() => window.scrollTo({ top: resume.scrollY, behavior: 'instant' }), 100);
                    }
                }
            })
            .catch(() => { if (active) setFailedChapterId(selectedChapterId); })
            .finally(() => { if (active) setIsChapterLoading(false); });

        return () => { active = false; };
    }, [book?.id, selectedChapterId, currentUser?.id, chapterLoadAttempt]);

    useEffect(() => {
        if (chapter) setIsDisclaimerOpen(disclaimerRequired && readOptionalSessionValue(disclaimerKey) !== 'accepted');
    }, [chapter?.id, disclaimerRequired, disclaimerKey]);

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
                const returnedIds = new Set(result.map(item => item.id));
                setComments([...request.additions.filter(item => !returnedIds.has(item.id)), ...result]);
                setCommentsLoadedFor(chapter.id);
            })
            .catch(error => { if (active) setCommentsError(error instanceof Error ? error.message : 'Comments could not load. Please try again.'); })
            .finally(() => {
                if (active) setCommentsLoading(false);
                if (commentsRequestRef.current === request) commentsRequestRef.current = null;
            });
        return () => {
            active = false;
            if (commentsRequestRef.current === request) commentsRequestRef.current = null;
        };
    }, [bookId, chapter?.id, chapterContent?.access, commentsRefresh]);

    useEffect(() => {
        if (book && chapter && chapterContent?.access === 'FULL') {
            if ((!disclaimerRequired || readOptionalSessionValue(disclaimerKey) === 'accepted') && hasRecordedView.current !== chapter.id) {
                api.recordChapterView(bookId, chapter.id);
                trackEvent('reading', 'chapter_read_start', chapter.title, undefined, { bookId, chapterId: chapter.id, chapterIndex: currentChapterIndex });
                hasRecordedView.current = chapter.id;
            }
        }
    }, [bookId, chapter, chapterContent?.access, isDisclaimerOpen, disclaimerRequired, disclaimerKey]);

    useEffect(() => {
        try {
            localStorage.setItem('ww_reader_preferences', JSON.stringify({ fontSize, contentTheme, readerFont, readerWidth, lineHeight, lampMode }));
        } catch {
            // Reader preferences are optional when storage is unavailable.
        }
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
        // Reflow can emit scroll before a new position loads or after a viewport resize.
        // In either case, wait for real reader input before replacing a saved position.
        const restoration = progressRestoreRef.current;
        if (restoration?.chapterId === chapter.id && (restoration.viewportWidth !== window.innerWidth
                || restoration.pending && !restoration.readerMoved)) return;
        const previous = observedProgressRef.current.get(chapter.id);
        const progress = Math.max(previous?.progress ?? 0, calculateProgress());
        const scrollPosition = Math.max(0, Math.round(window.scrollY));
        const paragraphIndex = visibleReadingParagraph(moodContentRef.current);
        const changed = !previous || Math.abs(progress - previous.progress) > 0.01
            || scrollPosition !== previous.scrollPosition || paragraphIndex !== previous.paragraphIndex;
        const observation = { progress, scrollPosition, paragraphIndex, revision: (previous?.revision ?? 0) + (changed ? 1 : 0), dirty: !!previous?.dirty || changed };
        observedProgressRef.current.set(chapter.id, observation);
        setScrollProgress(calculateProgress());
        return observation;
    }, [chapter?.id, chapterContent?.access, isChapterLoading, calculateProgress]);

    const saveProgress = useCallback((observe = true) => {
        if (!currentUser || !book || !chapter || chapterContent?.access !== 'FULL') return;
        if (observe && activeChapterRef.current === chapter.id) observeProgress();
        const observation = observedProgressRef.current.get(chapter.id);
        if (!observation?.dirty) return;
        const { progress, scrollPosition, paragraphIndex, revision } = observation;
        observation.dirty = false;
        const snapshot = { chapterId: chapter.id, chapterIndex: currentChapterIndex, progress, scrollPosition, paragraphIndex, timestamp: Date.now() };
        const stillHere = () => readerMountedRef.current && activeChapterRef.current === chapter.id;
        if (stillHere()) {
            setProgressSaveState('saving');
            setReadingProgress(previous => mergeReadingSnapshots(previous, [snapshot], book.chapters));
        }
        // This immediately records an immutable pending snapshot before the request leaves the page.
        void api.saveReadingProgress(currentUser.id, book, currentChapterIndex, scrollPosition, progress, paragraphIndex).then(() => {
            if (stillHere()) {
                const latest = observedProgressRef.current.get(chapter.id);
                // API events reflect every chapter in the book, including older failed saves.
                // This observation must not mark the whole book saved or hide its Retry action.
                if (latest?.revision !== revision) setProgressSaveState(previous => previous === 'error' ? 'error' : 'saving');
            }
            const refreshKey = progress >= 90 ? `${currentUser.id}:completed:${chapter.id}` : `${currentUser.id}:library:${book.id}`;
            if (!refreshedReadingAccountRef.current.has(refreshKey)) {
                refreshedReadingAccountRef.current.add(refreshKey);
                void api.getMe().then(updated => { if (updated?.id === currentUser.id) onUserUpdate(updated); }).catch(() => { refreshedReadingAccountRef.current.delete(refreshKey); });
            }
        }).catch(() => {
            const latest = observedProgressRef.current.get(chapter.id);
            if (latest) latest.dirty = true;
            if (stillHere()) setProgressSaveState('error');
        });
    }, [currentUser?.id, book, chapter?.id, currentChapterIndex, chapterContent?.access, observeProgress, onUserUpdate]);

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
        const retryingInPlace = manualSavedPlaceRetry.current === savedPlaceScope;
        if (!retryingInPlace) {
            manualSavedPlaceRetry.current = null;
            setProgressSaveState('idle');
            setScrollProgress(0);
        }
        setSavedPlaceIssue(null);
        if (!currentUser) return;
        let cancelled = false;
        const controller = new AbortController();
        // A retry from an already-open chapter must not pull the reader away.
        const restoration = { chapterId: id, pending: true, readerMoved: retryingInPlace, viewportWidth: window.innerWidth };
        progressRestoreRef.current = restoration;
        const markReaderMovement = () => {
            restoration.readerMoved = true;
            restoration.viewportWidth = window.innerWidth;
        };
        const markScrollKey = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.target instanceof Element
                    && event.target.closest('input, textarea, select, button, a, [contenteditable]')) return;
            if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) markReaderMovement();
        };
        const markScrollbarDrag = (event: PointerEvent) => {
            if (event.pointerType === 'mouse' && event.clientX >= document.documentElement.clientWidth) markReaderMovement();
        };
        window.addEventListener('wheel', markReaderMovement, { passive: true });
        window.addEventListener('touchmove', markReaderMovement, { passive: true });
        window.addEventListener('keydown', markScrollKey);
        window.addEventListener('pointerdown', markScrollbarDrag);
        const applyPosition = (saved: BookProgress | null) => {
            setReadingProgress(saved);
            const observation = observedProgressRef.current.get(id)!;
            const savedChapter = saved?.chapters?.[id];
            const alreadyMoved = restoration.readerMoved || observation.revision > 0;
            observation.progress = Math.max(observation.progress, savedChapter?.progress ?? 0);
            if (!alreadyMoved && resumedChapterId !== id) {
                const finished = (savedChapter?.progress ?? 0) >= 90;
                const index = savedChapter?.paragraphIndex;
                const block = !finished && isReadingParagraphIndex(index) ? document.getElementById(`paragraph-${index}`) : null;
                if (block && moodContentRef.current?.contains(block)) {
                    observation.paragraphIndex = index ?? undefined;
                    observation.scrollPosition = Math.max(0, window.scrollY + block.getBoundingClientRect().top - readingAnchorTop());
                } else {
                    observation.scrollPosition = finished ? 0 : savedChapter?.scrollPosition ?? 0;
                }
                window.scrollTo({ top: observation.scrollPosition, behavior: 'instant' });
            }
            setScrollProgress(calculateProgress());
        };
        const restorePosition = async () => {
            try {
                const saved = await api.getReadingProgressForBook(currentUser.id, bookId, controller.signal);
                if (!cancelled) {
                    applyPosition(saved);
                    if (manualSavedPlaceRetry.current === savedPlaceScope) manualSavedPlaceRetry.current = null;
                }
            } catch (error) {
                if (cancelled) return;
                const temporary = !(error instanceof api.ApiError) || error.status >= 500 || error.status === 408 || error.status === 429;
                const cached = temporary ? api.getCachedReadingProgressForBook(currentUser.id, bookId) : null;
                // The story page may already have loaded the saved position before opening the chapter.
                const haveCachedPosition = Boolean(cached?.chapters?.[id]);
                if (haveCachedPosition) applyPosition(cached);
                setSavedPlaceIssue({ scope: savedPlaceScope, cached: haveCachedPosition });
            } finally {
                restoration.pending = false;
                window.clearTimeout(timeout);
            }
        };
        const timer = window.setTimeout(() => { void restorePosition(); }, 100);
        const timeout = window.setTimeout(() => controller.abort(), 8000);
        return () => {
            cancelled = true;
            if (progressRestoreRef.current === restoration) progressRestoreRef.current = null;
            window.removeEventListener('wheel', markReaderMovement);
            window.removeEventListener('touchmove', markReaderMovement);
            window.removeEventListener('keydown', markScrollKey);
            window.removeEventListener('pointerdown', markScrollbarDrag);
            window.clearTimeout(timer);
            window.clearTimeout(timeout);
            controller.abort();
        };
    }, [bookId, chapter?.id, currentUser?.id, chapterContent?.access, isChapterLoading, resumedChapterId, calculateProgress, savedPlaceScope, savedPlaceAttempt]);

    useEffect(() => {
        if (!chapter || chapterContent?.access !== 'FULL' || isChapterLoading) return;
        const handleScroll = () => {
            observeProgress();
            const scrollY = window.scrollY;
            const focusedControl = keyboardNavigationRef.current && document.activeElement?.closest('.reader-dock,.reader-header,.reader-tools-panel');
            setIsToolbarVisible(!quietControls || !!focusedControl || !(scrollY > lastScrollY.current && scrollY > 100));
            lastScrollY.current = scrollY;
            if (saveProgressTimeoutRef.current === null) {
                saveProgressTimeoutRef.current = window.setTimeout(() => {
                    saveProgressTimeoutRef.current = null;
                    saveProgress(false);
                }, 1000);
            }
        };
        const flush = () => saveProgress();
        const visibility = () => { if (document.visibilityState === 'hidden') flush(); };
        window.addEventListener('scroll', handleScroll, { passive: true });
        window.addEventListener('pagehide', flush);
        window.addEventListener('online', flush);
        document.addEventListener('visibilitychange', visibility);
        return () => {
            window.removeEventListener('scroll', handleScroll);
            window.removeEventListener('pagehide', flush);
            window.removeEventListener('online', flush);
            document.removeEventListener('visibilitychange', visibility);
            if (saveProgressTimeoutRef.current !== null) window.clearTimeout(saveProgressTimeoutRef.current);
            saveProgressTimeoutRef.current = null;
            // The DOM may already show a different chapter; flush the observed chapter, never measure it here.
            saveProgress(false);
        };
    }, [chapter?.id, chapterContent?.access, currentUser?.id, isChapterLoading, saveProgress, observeProgress, quietControls]);

    useEffect(() => {
        const handleReaderShortcuts = (event: KeyboardEvent) => {
            keyboardNavigationRef.current = true;
            setIsToolbarVisible(true);
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const target = event.target as HTMLElement;
            if (event.defaultPrevented || target.closest('[role="dialog"]')) return;
            if (target.closest('input, textarea, select, [contenteditable="true"]')) return;

            if (event.key.toLowerCase() === 'f') {
                setIsFocusMode(mode => !mode);
            } else if (event.key === 'Escape') {
                setIsFocusMode(false);
                setIsSettingsPanelVisible(false);
                setIsTocVisible(false);
                setIsPassageToolsOpen(false);
            } else if (event.key === '[') {
                changeAppearance(() => setFontSize(size => Math.max(12, size - 1)));
            } else if (event.key === ']') {
                changeAppearance(() => setFontSize(size => Math.min(32, size + 1)));
            }
        };

        window.addEventListener('keydown', handleReaderShortcuts);
        return () => window.removeEventListener('keydown', handleReaderShortcuts);
    }, [changeAppearance]);

    useEffect(() => {
        if (!isTocVisible || !currentUser) return;
        let active = true;
        api.getReadingProgressForBook(currentUser.id, bookId).then(progress => { if (active) setReadingProgress(progress); }).catch(() => {});
        return () => { active = false; };
    }, [isTocVisible, currentUser?.id, bookId]);


    const goToChapter = (index: number) => {
        if (!book || index === currentChapterIndex || index < 0 || index >= book.chapters.length) return;
        saveProgress();
        trackEvent('reading', 'chapter_navigate', index > currentChapterIndex ? 'next' : 'prev', undefined, { bookId: book.id, fromChapter: currentChapterIndex, toChapter: index });
        setChapterContent(null);
        setResumedChapterId(null);
        setResumeAnnouncement('');
        setCurrentChapterIndex(index);
        replaceReaderChapter(book.id, index, book.chapters[index].id);
    };

    const handleAuthenticate = (authView: ReaderAuthView, reopenDiscussion = false) => {
        if (!book || !chapter) return;
        trackEvent('reader_gate', 'reader_gate_auth_clicked', undefined, undefined, {
            bookId: book.id,
            chapterId: chapter.id,
            chapterIndex: currentChapterIndex,
            accessState: chapterContent?.access || 'AUTH_REQUIRED',
            authChoice: authView,
        });
        saveReaderAuthIntent({
            returnPath: readerChapterPath(book.id, chapter.id),
            bookId: book.id,
            chapterId: chapter.id,
            chapterIndex: currentChapterIndex,
            source: chapterContent?.access === 'AUTH_REQUIRED' ? 'locked_chapter' : 'preview',
            authView,
            reopenDiscussion,
            scrollY: window.scrollY,
        });
        navigatePath(`/auth?view=${authView}`);
    };

    const handleReturnToStory = () => {
        if (!book) return;
        saveProgress();
        returnToStory(book.id);
    };

    const openCommentDrawer = (index: number | null, scope: DiscussionScope = index === null ? 'all' : 'passage') => {
        setDiscussionScope(scope);
        setDiscussionCommentId(null);
        setActiveParagraphIndex(index);
        setIsCommentDrawerOpen(true);
    };

    const handleAddComment = async (content: string, parentId: string | null = null) => {
        if (!currentUser) throw new Error('Sign in to join the discussion.');
        if (!book || !chapter) return;
        const newComment = await api.addChapterComment(bookId, chapter.id, activeParagraphIndex, content, parentId);
        if (readerMountedRef.current && activeChapterRef.current === chapter.id) {
            if (commentsRequestRef.current?.chapterId === chapter.id) commentsRequestRef.current.additions.unshift(newComment);
            setComments(prev => [newComment, ...prev]);
        }
        triggerFeedback('COMMENT_SYSTEM', 3000);
    };

    const scrollToParagraph = (index: number) => {
        if (progressRestoreRef.current) {
            progressRestoreRef.current.readerMoved = true;
            progressRestoreRef.current.viewportWidth = window.innerWidth;
        }
        const el = document.getElementById(`paragraph-${index}`);
        if (el) {
            el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
            el.tabIndex = -1; window.requestAnimationFrame(() => { if (el.isConnected) el.focus({ preventScroll: true }); });
            el.classList.remove('highlight-animation');
            void el.offsetWidth;
            el.classList.add('highlight-animation');
        }
    };

    const handleToggleLike = async () => {
        if (!currentUser || !book || !chapter) {
            if (!currentUser) window.location.hash = '/auth';
            return;
        }
        if (chapterLikeSaving) return;

        const prevIsLiked = chapter.isLiked;
        const prevLikes = chapter.likesCount;

        const likeDiff = prevIsLiked ? -1 : 1;

        setReaderActionError('');
        setChapterLikeSaving(true);
        setBook(current => current ? {
            ...current,
            chapters: current.chapters.map(item => item.id === chapter.id
                ? { ...item, isLiked: !prevIsLiked, likesCount: prevLikes + likeDiff }
                : item),
            likesCount: current.likesCount + likeDiff,
        } : current);

        try {
            await api.toggleChapterLike(book.id, chapter.id);
        } catch (e) {
            console.error(e);
            // Revert only this reaction, preserving chapter bodies loaded while it was pending.
            setBook(current => current ? {
                ...current,
                chapters: current.chapters.map(item => item.id === chapter.id
                    ? { ...item, isLiked: prevIsLiked, likesCount: prevLikes }
                    : item),
                likesCount: current.likesCount - likeDiff,
            } : current);
            if (readerMountedRef.current && activeChapterRef.current === chapter.id) {
                setReaderActionError(e instanceof Error ? e.message : 'Your chapter like could not be updated.');
            }
        } finally {
            setChapterLikeSaving(false);
        }
    };

    const handleToggleBookmark = async () => {
        if (!currentUser || !book) {
            window.location.hash = '/auth';
            return;
        }
        if (bookmarkSaving) return;
        const nextState = !isBookmarked;
        setReaderActionError('');
        setOptimisticBookmarked(nextState);
        setBookmarkSaving(true);
        try {
            const updatedUser = await api.toggleBookInLibrary(currentUser.id, book);
            onUserUpdate(updatedUser);
            setOptimisticBookmarked(null);
        } catch (error) {
            console.error('Unable to update bookmark', error);
            setOptimisticBookmarked(null);
            setReaderActionError(error instanceof Error ? error.message : 'Your library could not be updated.');
        } finally {
            setBookmarkSaving(false);
        }
    };

    const renderTableOfContents = () => {
        if (!book) return null;
        const matches = manuscriptChapterMatcher(tocQuery);
        const listedChapters = book.chapters.map((chap, index) => ({ chap, index }))
            .filter(({ chap, index }) => matches(chapterDisplayTitle(chap.title, index), index + 1));
        return (
            <div
                className="reader-toc-overlay reader-toc-overlay-open ww-presence fixed inset-0 z-40"
                data-state={isTocVisible ? 'open' : 'closed'} inert={!isTocVisible} aria-hidden={!isTocVisible || undefined}
                onClick={() => setIsTocVisible(false)}
            >
                <div
                    className="reader-toc-panel"
                    ref={contentsDialogRef}
                    tabIndex={-1}
                    onClick={e => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="reader-toc-title"
                >
                    <div className="reader-toc-header">
                        <div>
                            <span>{book.title}</span>
                            <h3 id="reader-toc-title">Chapters</h3>
                            <p>{Object.values(readingProgress?.chapters ?? {}).filter(chapter => chapter.progress >= 90).length} finished · Chapter {currentChapterIndex + 1} now</p>
                        </div>
                        <button onClick={() => setIsTocVisible(false)} aria-label="Close contents"><XMarkIcon className="w-5 h-5" /></button>
                    </div>
                    <div className="reader-toc-overall"><span style={{ width: `${readingProgress?.overallProgress ?? 0}%` }} /></div>
                    <label className="reader-toc-search">
                        <Search size={16} aria-hidden="true" />
                        <input type="search" aria-label="Find a chapter" placeholder="Find by title or number"
                            value={tocQuery} onChange={event => setTocQuery(event.target.value)} />
                    </label>
                    <ul className="reader-toc-list">
                        {listedChapters.map(({ chap, index }) => {
                            const completed = (readingProgress?.chapters?.[chap.id]?.progress ?? 0) >= 90;
                            return <li key={chap.id}>
                                <button
                                    onClick={() => {
                                        goToChapter(index);
                                        setIsTocVisible(false);
                                    }}
                                    className={`reader-toc-item ${index === currentChapterIndex ? 'reader-toc-item-active' : ''} ${completed ? 'reader-toc-item-completed' : ''} ${chap.status !== 'published' || chap.accessLabel === 'SIGN_IN' ? 'reader-toc-item-locked' : ''}`}
                                    disabled={chap.status !== 'published'}
                                    aria-current={index === currentChapterIndex ? 'location' : undefined}
                                    data-dialog-focus={index === currentChapterIndex && chap.status === 'published' ? '' : undefined}
                                >
                                    <span className="reader-toc-number" aria-hidden="true">{completed ? '✓' : index === currentChapterIndex ? '•' : index + 1}</span>
                                    <span className="reader-toc-title"><span className="reader-toc-kicker">Chapter {String(index + 1).padStart(2, '0')}</span><strong>{chapterDisplayTitle(chap.title, index)}</strong><small>{chap.status !== 'published' ? 'Not released' : chap.accessLabel === 'SIGN_IN' ? 'Sign in to read' : chap.accessLabel === 'PREVIEW' ? 'Preview' : index === currentChapterIndex ? `Continue here · ${Math.round(scrollProgress)}% read` : completed ? 'Finished' : 'Unread'} · {chap.likesCount} likes{chap.wordCount ? ` · ${Math.max(1, Math.ceil(chap.wordCount / 230))} min` : ''}</small></span>
                                    <ChevronRightIcon className="w-4 h-4" />
                                </button>
                            </li>;
                        })}
                    </ul>
                    {listedChapters.length === 0 && <p className="reader-toc-search-empty" role="status">No chapters match.</p>}
                    <button className="ww-bible-guide-action" onClick={() => { setIsTocVisible(false); requestAnimationFrame(() => setIsStoryBibleOpen(true)); }}>Open Story Bible</button>
                    <button className="reader-toc-return" onClick={() => setIsTocVisible(false)}>Return to chapter {currentChapterIndex + 1}</button>
                </div>
            </div>
        );
    }

    useEffect(() => {
        setIsPassageToolsOpen(false); setPassageIndex(null); setViewingCharacter(null); setIsStoryBibleOpen(false);
    }, [book?.id, selectedChapterId, currentUser?.id]);

    const characterBookId = book?.id;
    useEffect(() => {
        if (!characterBookId || !selectedChapterId) return;
        let active = true;
        api.getCharactersByBookId(characterBookId, selectedChapterId)
            .then(items => { if (active) setCharacterResult({ key: characterKey, items, failed: false }); })
            .catch(() => { if (active) setCharacterResult({ key: characterKey, items: NO_CHAPTER_CHARACTERS, failed: true }); });
        return () => { active = false; };
    }, [characterBookId, selectedChapterId, characterKey]);
    useEffect(() => {
        if (chapterContent?.access !== 'FULL') return;
        const query = readerEntryQueryRef.current;
        if (!query) return;
        if (query.get('discussion') === 'all') { setDiscussionCommentId(query.get('comment')); setDiscussionScope('all'); setActiveParagraphIndex(null); setIsCommentDrawerOpen(true); }
        const requested = query.get('paragraph');
        if (requested !== null && /^\d+$/.test(requested)) {
            const timer = window.setTimeout(() => { const index = Number(requested); if (index < getParagraphs().length) scrollToParagraph(index); else setReaderActionError('This passage is no longer available.'); }, 180);
            readerEntryQueryRef.current = null;
            return () => window.clearTimeout(timer);
        }
        readerEntryQueryRef.current = null;
    }, [chapterContent?.chapterId, chapterContent?.access]);
    useEffect(() => {
        const pending = pendingPassageRef.current;
        if (!pending || pending.chapterId !== chapterContent?.chapterId || isChapterLoading || chapterContent.access !== 'FULL') return;
        const timer = window.setTimeout(() => {
            const index = resolvePassageIndex(getParagraphs(), pending.paragraphIndex, pending.quote);
            pendingPassageRef.current = null;
            if (index === null) { setReaderActionError('The writer has revised this passage. Your saved quote and private note are still in Passages & find.'); return; }
            scrollToParagraph(index); setResumeAnnouncement(`Returned to saved passage ${index + 1}.`);
        }, 180);
        return () => window.clearTimeout(timer);
    }, [chapterContent?.chapterId, chapterContent?.access, isChapterLoading]);

    if (isLoading || isChapterLoading || (chapter && !chapterContent && failedChapterId !== chapter.id)) return <ReaderPlaceholder theme={contentTheme} width={readerWidth} fontSize={fontSize} lineHeight={lineHeight} focusMode={isFocusMode} title={visibleChapterTitle} />;
    if (!book || !chapter || !chapterContent) {
        const canRetry = !!(book && chapter && failedChapterId === chapter.id);
        return (
            <main className="min-h-screen flex items-center justify-center px-6 py-12 text-center bg-background dark:bg-dark-background text-text-rich dark:text-dark-text-rich">
                <div className="max-w-md space-y-4">
                    <div role="alert">
                        <h1 className="font-serif text-2xl font-bold">{canRetry ? 'This chapter could not be loaded' : 'This chapter is unavailable'}</h1>
                        <p className="mt-2 text-sm text-text-body dark:text-dark-text-body">{canRetry ? 'Try loading this chapter again, or return to the story.' : 'Return to the story to find its available chapters.'}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-4">
                        {canRetry && <button type="button" className="rounded-full border border-accent px-4 py-2 text-sm font-semibold hover:underline" onClick={() => { setIsChapterLoading(true); setChapterLoadAttempt(attempt => attempt + 1); }}>Try again</button>}
                        <a
                            className="rounded-full px-4 py-2 text-sm font-semibold underline underline-offset-4"
                            href={`/book/${encodeURIComponent(bookId)}`}
                            onClick={event => {
                                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                                event.preventDefault();
                                returnToStory(bookId);
                            }}
                        >Return to story</a>
                    </div>
                </div>
            </main>
        );
    }

    const nextReleasedIndex = book.chapters.findIndex((item, index) => index > currentChapterIndex && item.status === 'published');
    let previousReleasedIndex = currentChapterIndex - 1;
    while (previousReleasedIndex >= 0 && book.chapters[previousReleasedIndex].status !== 'published') {
        previousReleasedIndex--;
    }
    const allReleasedRead = isReadingFinished(book.chapters, mergeReadingSnapshots(readingProgress, [{ chapterId: chapter.id, chapterIndex: currentChapterIndex, progress: Math.max(scrollProgress, observedProgressRef.current.get(chapter.id)?.progress ?? 0), scrollPosition: window.scrollY, timestamp: Date.now() }], book.chapters));
    const storyComplete = allReleasedRead && book.readingStatus === 'Completed';

    const paragraphCommentCount = (index: number) => passageDiscussionCounts.get(index) ?? 0;

    let blockIndex = 0;

    const parseOptions = {
        replace: (domNode: any) => {
            // Character data belongs to this chapter and this viewer. A failed
            // lookup can be retried from the mention without reloading the text.
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs
                && (domNode.attribs['data-type'] === 'mention' || (domNode.attribs.class || '').split(/\s+/).includes('mention'))) {
                const id = domNode.attribs['data-id'];
                const label = domNode.attribs['data-label'];
                const character = characters.find(c => c.id === id);
                const canRetry = Boolean(id && currentCharacters?.failed);
                const name = label || character?.name || domNode.children?.find((child: { data?: string }) => child.data)?.data?.trim() || 'this character';
                return (
                    <button type="button"
                        onClick={() => {
                            if (character) setViewingCharacter(character);
                            else if (canRetry) setCharacterAttempt(attempt => attempt + 1);
                        }}
                        disabled={!character && !canRetry}
                        className="reader-character-mention"
                        title={canRetry ? 'Character details could not load. Select to retry.' : undefined}
                        aria-label={character ? `View ${name}` : canRetry ? `Retry character details for ${name}` : undefined}
                    >
                        {label || (domNode.children?.length ? domToReact(domNode.children, parseOptions) : character?.name || 'Unknown')}
                    </button>
                );
            }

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

            // Handle Footnotes
            if (domNode.type === 'tag' && domNode.name === 'span' && domNode.attribs && domNode.attribs['data-footnote']) {
                return (
                    <FootnoteTooltip
                        index={parseInt(domNode.attribs['data-footnote-index'] || '1')}
                        note={domNode.attribs['data-footnote']}
                    />
                );
            }

            // Handle Block Elements for Comments
            if (domNode.type === 'tag' && ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'pre'].includes(domNode.name)) {
                const index = blockIndex++;
                const count = paragraphCommentCount(index);
                const blockProps = attributesToProps(domNode.attribs);

                return (
                    <div
                        key={index}
                        id={`paragraph-${index}`}
                        className={`reader-comment-block group relative mb-6 rounded-lg transition-colors ${revealedCommentIndex === index ? 'is-comment-revealed' : ''} ${isCommentDrawerOpen && activeParagraphIndex === index ? 'is-thread-active' : ''}`}
                        onClick={() => setRevealedCommentIndex(current => current === index ? null : index)}
                    >
                        {React.createElement(
                            domNode.name,
                            { ...blockProps, className: `${blockProps.className || ''} relative z-10` },
                            domToReact(domNode.children, parseOptions)
                        )}
                        {chapterContent.access === 'FULL' ? (
                            <><button type="button" className="reader-passage-bookmark" aria-label={`Save passage ${index + 1} or add a private note`} onClick={event => { event.stopPropagation(); setPassageIndex(index); setIsPassageToolsOpen(true); }}><BookmarkIcon className="w-4 h-4" /></button><button
                                onClick={(event) => { event.stopPropagation(); setRevealedCommentIndex(null); openCommentDrawer(index); }}
                                className={`reader-comment-button absolute top-0 p-2 rounded-full transition-all duration-200 z-20 ${count > 0 ? 'has-comments text-accent bg-accent/10' : 'text-gray-400 hover:text-accent hover:bg-gray-100 dark:hover:bg-dark-surface-alt'}`}
                                title="Add comment"
                                aria-label={count > 0 ? `Open ${count} paragraph comments` : 'Comment on this paragraph'}
                            >
                                <div className="relative">
                                    <ChatBubbleLeftIcon className="w-4 h-4" />
                                    {count > 0 && <span className="absolute -top-2 -right-2 bg-accent text-white text-[10px] font-bold px-1.5 rounded-full min-w-[16px] text-center">{count}</span>}
                                </div>
                            </button></>
                        ) : null}
                    </div>
                );
            }
        }
    };

    const plainChapterText = chapter.content.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim();
    const wordCount = chapterContent.fullWordCount || (plainChapterText ? plainChapterText.split(/\s+/).length : chapter.wordCount);
    const readingMinutes = Math.max(1, Math.ceil(wordCount / 230));
    const cipherFontFamily = chapterContent?.obfuscated && chapterContent.obfuscationSeed
        ? ensureCipherFontLoaded(chapterContent.obfuscationSeed, readerFont)
        : '';

    // Reset block index
    blockIndex = 0;

    return (
        <div onPointerDownCapture={() => { keyboardNavigationRef.current = false; }} className={`reader-experience reader-v2 transition-colors duration-300 min-h-screen flex flex-col ${contentThemeClasses[lampMode === 'off' ? contentTheme : 'dark']} ${lampMode !== 'off' ? 'reader-lamp' : ''} ${isFocusMode ? 'reader-focus-mode' : ''} ${quietControls && !isToolbarVisible ? 'reader-quiet-hidden' : ''}`}>
            <div className="sr-only" role="status" aria-live="polite">{resumeAnnouncement}</div>
            {/* Contextual Reader Onboarding */}
            {chapterContent.access !== 'AUTH_REQUIRED' ? (
                <ReaderDiscoveryCoach
                    hasMentions={chapter?.content?.includes('href="/author/') || chapter?.content?.includes('mention')}
                    hasSpoilers={chapter?.content?.includes('data-spoiler') || chapter?.content?.includes('spoiler-text')}
                />
            ) : null}

            <ReaderLamp mode={lampMode} contentRef={moodContentRef} />

            {/* Mood Atmosphere — page-level immersive overlay */}
            <MoodAtmosphere contentRef={moodContentRef} intensity={atmosphereIntensity} active={chapterContent.access !== 'AUTH_REQUIRED'} />

            {contentsPresent && renderTableOfContents()}

            {readerActionError && <div className="reader-action-error" role="alert">{readerActionError}<button type="button" onClick={() => setReaderActionError('')} aria-label="Dismiss message"><XMarkIcon className="w-4 h-4" /></button></div>}

            <div className="reader-progress-track" aria-hidden="true"><span style={{ width: `${scrollProgress}%` }} /></div>

            {quietControls && !isToolbarVisible && !isFocusMode && <button type="button" className="reader-reveal-controls" onClick={() => setIsToolbarVisible(true)}>Show reading controls</button>}
            {/* Header */}
            <header className="reader-header reader-header-visible fixed top-0 left-0 right-0 z-20">
                <div className="reader-header-inner">
                    <div className="reader-context-left"><a className="reader-brand-v2" href="/"><WordWeftLogo className="reader-brand-symbol" />WordWeft</a><button onClick={handleReturnToStory} className="reader-back-button" aria-label={`Back to ${book.title}`}>
                        <ChevronLeftIcon className="w-5 h-5" />
                        <span><small>Back to story</small><strong>{book.title}</strong></span>
                    </button></div>
                    <div className="reader-header-chapter">
                        <span>Chapter {currentChapterIndex + 1} of {book.chapters.length}</span>
                        <strong>{visibleChapterTitle}</strong>
                    </div>
                    <div className="reader-header-actions">
                        <button onClick={handleToggleBookmark} disabled={bookmarkSaving} className={isBookmarked ? 'reader-action-active' : ''} aria-label={isBookmarked ? 'Remove story from library' : 'Save story to library'}>
                            {isBookmarked ? <BookmarkIconSolid className="w-5 h-5 text-accent" /> : <BookmarkIcon className="w-5 h-5" />}
                        </button>
                        <button onClick={() => setIsSettingsPanelVisible(true)} className={isSettingsPanelVisible ? 'reader-action-active reader-appearance-button' : 'reader-appearance-button'} aria-label="Reading appearance and themes"><span className="reader-aa">Aa</span></button>
                        <button onClick={() => setIsFocusMode(true)} aria-label="Enter focus mode"><EyeIcon className="w-5 h-5" /></button>
                        <button onClick={() => setIsShareModalOpen(true)} aria-label="Share chapter"><ShareIcon className="w-5 h-5" /></button>
                        <button onClick={() => currentUser ? setReportTarget({ type: 'CHAPTER', id: `${book.id}:${chapter.id}`, title: `${book.title} — ${visibleChapterTitle}` }) : window.location.hash = '/auth'} aria-label="Report chapter" className="reader-report-button"><Flag className="w-4 h-4" /></button>
                        <button onClick={() => setIsTocVisible(true)} aria-label="Open table of contents"><Bars3Icon className="w-5 h-5" /></button>
                        <button aria-label="Open saved passages and find in chapter" onClick={() => { setPassageIndex(null); setIsPassageToolsOpen(true); }}><BookmarkIcon className="w-5 h-5" /></button><button className="reader-more-button" onClick={() => setIsReaderMoreOpen(true)} aria-label="More reader actions"><MoreHorizontal className="w-5 h-5" /></button>
                    </div>
                </div>
            </header>

            {morePresent && <div className="reader-more-overlay ww-presence" data-state={isReaderMoreOpen ? 'open' : 'closed'} inert={!isReaderMoreOpen} aria-hidden={!isReaderMoreOpen || undefined} onClick={event => { if (event.target === event.currentTarget) setIsReaderMoreOpen(false); }}><div className="reader-more-panel" ref={moreDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="reader-more-title"><div><h2 id="reader-more-title">Reader actions</h2><button aria-label="Close reader actions" onClick={() => setIsReaderMoreOpen(false)}><XMarkIcon className="w-5 h-5" /></button></div><button onClick={() => { setIsReaderMoreOpen(false); void handleToggleBookmark(); }} disabled={bookmarkSaving}><BookmarkIcon className="w-5 h-5" />{isBookmarked ? 'Remove from library' : 'Save to library'}</button><button onClick={() => { setIsReaderMoreOpen(false); setPassageIndex(null); setIsPassageToolsOpen(true); }}><BookmarkIcon className="w-5 h-5" />Passages & find</button><button onClick={() => { setIsReaderMoreOpen(false); setIsShareModalOpen(true); }}><ShareIcon className="w-5 h-5" />Share chapter</button><button onClick={() => { setIsReaderMoreOpen(false); setIsFocusMode(true); }}><EyeIcon className="w-5 h-5" />Focus mode</button><button onClick={() => { setIsReaderMoreOpen(false); if (currentUser) setReportTarget({ type: 'CHAPTER', id: `${book.id}:${chapter.id}`, title: `${book.title} — ${visibleChapterTitle}` }); else window.location.hash = '/auth'; }}><Flag className="w-5 h-5" />Report chapter</button></div></div>}

            {isFocusMode && (
                <button className="reader-focus-exit" onClick={() => setIsFocusMode(false)}>
                    Exit focus <kbd>F</kbd>
                </button>
            )}

            {/* Content */}
            <main 
                ref={contentRef} 
                className={`reader-manuscript reader-width-${readerWidth} mx-auto flex-1 relative z-10`}
                onCopy={(e) => e.preventDefault()}
                onCut={(e) => e.preventDefault()}
                onContextMenu={(e) => e.preventDefault()}
                onMouseUp={() => {
                    const selection = window.getSelection();
                    const text = selection?.toString().trim() || '';
                    if (text.length >= 10 && text.length <= 280) {
                        const range = selection!.getRangeAt(0);
                        const rect = range.getBoundingClientRect();
                        setSelectedQuote(text);
                        setQuoteTooltipPos({ x: rect.left + rect.width / 2, y: rect.top + window.scrollY - 44 });
                    } else {
                        setQuoteTooltipPos(null);
                    }
                }}
            >
                <div className="reader-chapter-intro">
                    <span>{book.genres[0] && `${book.genres[0]} · `}Chapter {currentChapterIndex + 1}{chapterContent.access !== 'AUTH_REQUIRED' && ` · ${readingMinutes} min read`}</span>
                    <h1>{visibleChapterTitle}</h1>
                    {chapterContent.access === 'AUTH_REQUIRED' ? (
                        <div className="reader-chapter-meta"><span>Sign in to read</span></div>
                    ) : (
                        <div className="reader-chapter-meta"><span>{readingMinutes} min read</span><i /><span>{wordCount.toLocaleString()} words</span><i /><span>{chapterContent.access === 'PREVIEW' ? 'Preview' : `${Math.round(scrollProgress)}% complete`}</span></div>
                    )}
                </div>
                {chapterContent.access !== 'AUTH_REQUIRED' ? (
                    <div
                        ref={moodContentRef}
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
                    <ReaderSignInGate locked={false} bookTitle={book.title} onAuthenticate={handleAuthenticate} />
                ) : chapterContent.access === 'AUTH_REQUIRED' ? (
                    <ReaderSignInGate
                        locked
                        bookTitle={book.title}
                        onAuthenticate={handleAuthenticate}
                        onReadPreview={book.chapters[0] ? () => goToChapter(0) : undefined}
                    />
                ) : null}

                {/* A calm chapter ending: react, continue, or return to the story. */}
                {chapterContent.access === 'FULL' ? <section className="reader-chapter-end">
                    <span className="reader-end-kicker">{nextReleasedIndex >= 0 ? 'End of chapter' : storyComplete ? 'Story complete' : allReleasedRead ? 'Up to date' : 'End of chapter'}</span>
                    <h2>{nextReleasedIndex >= 0 ? chapterDisplayTitle(book.chapters[nextReleasedIndex].title, nextReleasedIndex) : storyComplete ? `You finished ${book.title}` : allReleasedRead ? `You're caught up with ${book.title}` : 'The final released chapter'}</h2>
                    <p>{nextReleasedIndex >= 0 ? 'The next chapter is ready when you are.' : storyComplete ? `You reached the final page of ${book.author.name}'s story.` : allReleasedRead ? 'Your place is here when the next chapter arrives.' : 'Return to the story to explore any chapters you have yet to read.'}</p>
                    <div className="reader-end-primary-actions">
                        {nextReleasedIndex >= 0 ? (
                            <button onClick={() => goToChapter(nextReleasedIndex)}>Read next chapter <ChevronRightIcon className="w-5 h-5" /></button>
                        ) : (
                            <button onClick={handleReturnToStory}>Return to story <ChevronRightIcon className="w-5 h-5" /></button>
                        )}
                    </div>
                    {nextReleasedIndex < 0 && <div className="reader-ending-context">{book.readingStatus === 'Completed' ? <><a href={`/book/${encodeURIComponent(book.id)}?tab=reviews`}>Rate or review this story</a><a href="/category">Find your next story</a></> : <><p>{book.nextScheduledReleaseAt ? `Next chapter scheduled for ${new Date(book.nextScheduledReleaseAt).toLocaleString()}.` : 'The writer has not announced the next release yet.'}</p><button type="button" disabled={bookmarkSaving || currentUser?.following.includes(book.author.id)} onClick={async () => { if (!currentUser) { handleAuthenticate('login'); return; } setBookmarkSaving(true); try { await api.followUser(book.author.id); onUserUpdate({ ...currentUser, following: [...currentUser.following, book.author.id] }); } catch { setReaderActionError('The writer could not be followed. Please try again.'); } finally { setBookmarkSaving(false); } }}>{currentUser?.following.includes(book.author.id) ? 'Following writer' : bookmarkSaving ? 'Following…' : 'Follow writer for new releases'}</button></>}</div>}
                    <div className="reader-end-secondary-actions">
                        <button onClick={handleToggleLike} disabled={chapterLikeSaving} aria-busy={chapterLikeSaving} className={chapter.isLiked ? 'active' : ''}>
                            {chapter.isLiked ? <HeartIconSolid className="w-5 h-5" /> : <HeartIcon className="w-5 h-5" />}
                            <span>{chapter.isLiked ? 'Liked' : 'Like chapter'}</span><small>{chapter.likesCount}</small>
                        </button>
                        <button onClick={() => { setShareInitialTab('quick'); setIsShareModalOpen(true); }}><ShareIcon className="w-5 h-5" /><span>Share</span></button>
                        <button onClick={() => openCommentDrawer(null)}><ChatBubbleLeftIcon className="w-5 h-5" /><span>Discuss</span><small>{comments.length}</small></button>
                    </div>
                    <p className="reader-copyright">&copy; {new Date().getFullYear()} {book.author.name}. All rights reserved. Protected from unauthorized distribution and model training.</p>
                    <a href={discussLink(book.id, chapter.id, currentUser?.id === book.author.id)} className="inline-flex items-center gap-2 text-sm font-semibold text-accent mt-4 hover:underline"><ChatBubbleLeftIcon className="w-4 h-4" />Discuss in Community</a>
                </section> : null}
                {chapterContent.access === 'FULL' && <div className="reader-save-status" role="status"><span>{!currentUser ? 'Sign in to save your reading place' : progressSaveState === 'saving' ? 'Saving your place…' : progressSaveState === 'saved' ? 'Saved online' : progressSaveState === 'error' ? 'Kept on this device. Sync could not finish.' : 'Your reading place syncs as you read'}</span>{progressSaveState === 'error' && <button type="button" onClick={() => { const observation = observedProgressRef.current.get(chapter.id); if (observation) observation.dirty = true; saveProgress(); }}>Retry saving your place</button>}{savedPlaceIssue?.scope === savedPlaceScope && <>
                    <span>{savedPlaceIssue.cached ? 'Couldn’t load your online reading place. Showing the place saved on this device.' : 'Your saved reading place couldn’t be loaded.'}</span>
                    <button type="button" onClick={() => {
                        manualSavedPlaceRetry.current = savedPlaceScope;
                        setSavedPlaceAttempt(attempt => attempt + 1);
                    }}>Retry loading your saved place</button>
                </>}<span>{Math.max(0, Math.ceil(readingMinutes * (1 - scrollProgress / 100)))} min left in this chapter</span></div>}
            </main>
            {chapterContent.access === 'FULL' && <aside className="reader-conversation-rail"><span className="ww-page-eyebrow">Chapter conversation</span><h2>A thought to share?</h2><p>Open a paragraph thread, or join the conversation at the end.</p><button onClick={handleToggleLike} disabled={chapterLikeSaving} aria-pressed={chapter.isLiked}>{chapter.isLiked ? 'Liked' : 'Like chapter'}{chapter.isLiked ? <HeartIconSolid className="w-5 h-5" /> : <HeartIcon className="w-5 h-5" />}</button><button className="reader-conversation-count" onClick={() => openCommentDrawer(null)}>{comments.length} {comments.length === 1 ? 'comment' : 'comments'} · All discussions</button></aside>}
            <aside className="reader-outline-rail" aria-label="Story chapters">
                <div><span>YOUR CURRENT READ</span><h2>{book.title}</h2></div>
                <nav aria-label="Chapter outline">{book.chapters.map((item, index) => <button key={item.id} disabled={item.status !== 'published'} aria-current={index === currentChapterIndex ? 'page' : undefined} onClick={() => goToChapter(index)}><span>CHAPTER {index + 1}{item.status !== 'published' ? ' · NOT RELEASED' : item.accessLabel === 'SIGN_IN' ? ' · SIGN IN TO READ' : ''}</span><strong>{chapterDisplayTitle(item.title, index)}</strong></button>)}</nav>
                <footer><span>{Math.round(scrollProgress)}% of this chapter · {readingMinutes} min read</span><progress value={scrollProgress} max={100} aria-label="Reading progress" /></footer>
            </aside>
            <aside className="reader-margin-progress" aria-label="Chapter progress"><span>{Math.round(scrollProgress)}%</span><i><span style={{ height: `${scrollProgress}%` }} /></i><small>{readingMinutes} min</small></aside>

            {/* Discussion Section (Bottom) */}
            {chapterContent.access === 'FULL' ? <section className="reader-discussion max-w-4xl mx-auto w-full px-6 py-12 border-t border-gray-200 dark:border-dark-border bg-black/5 dark:bg-white/5 rounded-t-3xl">
                <div className="reader-discussion-head flex items-center justify-between mb-8">
                    <h2 className="font-sans text-2xl font-bold dark:text-dark-text-rich">
                        Chapter Discussion <span className="text-base font-normal text-gray-500">({comments.length})</span>
                    </h2>
                    <button
                        onClick={() => openCommentDrawer(null, 'chapter')}
                        className="bg-accent text-white font-sans font-semibold px-4 py-2 rounded-lg hover:bg-primary transition-colors text-sm"
                    >
                        Add General Comment
                    </button>
                </div>

                <div className="space-y-6">
                    {commentsError && <div role="alert" className="reader-thread-error">{commentsError}<button type="button" onClick={() => setCommentsRefresh(value => value + 1)}>Retry comments</button></div>}
                    {commentsLoading && <p role="status">Loading comments…</p>}
                    {comments.filter(c => !c.parentId).length === 0 && !commentsError && !commentsLoading ? (
                        <p className="text-center text-gray-500 py-8">No discussions yet.</p>
                    ) : (
                        comments.filter(c => !c.parentId).slice(0, 3).map(comment => {
                            return (
                                <div
                                    key={comment.id}
                                    className="reader-discussion-card cursor-pointer transition-colors"
                                    onClick={() => openCommentDrawer(comment.paragraphIndex)}
                                >
                                    <div className="flex items-start gap-4">
                                        <ResilientImage
                                            src={comment.user.avatarUrl}
                                            alt={comment.user.name}
                                            fallbackLabel={comment.user.name}
                                            className="w-10 h-10 rounded-full flex-shrink-0 cursor-pointer"
                                            onClick={(e) => { e.stopPropagation(); window.location.hash = `/author/${comment.user.id}`; }}
                                        />
                                        <div className="flex-1">
                                            <div className="flex items-baseline justify-between">
                                                <h4
                                                    className="reader-discussion-author font-sans font-bold cursor-pointer"
                                                    onClick={(e) => { e.stopPropagation(); window.location.hash = `/author/${comment.user.id}`; }}
                                                >
                                                    {comment.user.name}
                                                </h4>
                                                <span className="reader-discussion-date text-xs">{new Date(comment.createdAt).toLocaleDateString()}</span>
                                            </div>

                                            {comment.paragraphIndex !== null && (
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); scrollToParagraph(comment.paragraphIndex!); }}
                                                    className="reader-passage-context w-full text-left mt-2 mb-3 border-l-4 p-3 rounded-r-lg transition-colors group"
                                                >
                                                    <p className="reader-passage-context-label text-xs font-bold uppercase mb-1 flex items-center gap-2">
                                                        In response to paragraph #{comment.paragraphIndex + 1}
                                                        <span className="opacity-0 group-hover:opacity-100 transition-opacity text-accent">Jump to paragraph ↗</span>
                                                    </p>
                                                </button>
                                            )}

                                            <p className="reader-discussion-copy mt-2 leading-relaxed">{comment.content}</p>

                                            {comments.filter(r => r.parentId === comment.id).length > 0 && (
                                                <div className="reader-discussion-replies mt-3 text-xs font-semibold flex items-center gap-1">
                                                    <ArrowUturnLeftIcon className="w-3 h-3" />
                                                    {comments.filter(r => r.parentId === comment.id).length} {comments.filter(r => r.parentId === comment.id).length === 1 ? 'Reply' : 'Replies'}
                                                </div>
                                            )}

                                            <button
                                                type="button"
                                                className="reader-discussion-open mt-3 text-xs font-semibold hover:underline"
                                                onClick={(event) => { event.stopPropagation(); openCommentDrawer(comment.paragraphIndex); }}
                                            >
                                                Open discussion
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })
                    )}
                    {comments.filter(c => !c.parentId).length > 3 && (
                        <button onClick={() => openCommentDrawer(null)} className="w-full py-3 text-center text-accent font-sans font-semibold hover:underline">View All Discussions</button>
                    )}
                </div>
            </section> : null}

            {/* Reader Settings Sheet */}
            {preferencesPresent && <div className="ww-presence fixed inset-0 z-[36]" data-state={isSettingsPanelVisible ? 'open' : 'closed'} inert={!isSettingsPanelVisible} aria-hidden={!isSettingsPanelVisible || undefined}><div className="reader-settings-backdrop reader-settings-backdrop-open" onClick={() => setIsSettingsPanelVisible(false)} />
            <div ref={preferencesDialogRef} tabIndex={-1} className="reader-settings-panel reader-settings-panel-open" role="dialog" aria-modal="true" aria-label="Reading preferences">
                <div className="reader-settings-heading">
                    <div><span>Reading preferences</span><p>Saved automatically on this device</p></div>
                    <button onClick={() => setIsSettingsPanelVisible(false)} aria-label="Close preferences"><XMarkIcon className="w-5 h-5" /></button>
                </div>
                <div className="reader-setting-grid">
                    <div className="reader-setting-group reader-setting-group-wide"><label><input type="checkbox" checked={quietControls} onChange={event => setQuietControls(event.target.checked)} /> Quiet controls</label><p>Hide controls as you scroll down. Show reading controls or press any key to bring them back.</p></div>
                    <div className="reader-setting-group">
                        <label>Theme</label>
                        <div className="reader-theme-options">
                            <button onClick={() => changeAppearance(() => { setLampMode('off'); setContentTheme('light'); })} aria-pressed={contentTheme === 'light'} className={contentTheme === 'light' ? 'active' : ''}><i className="reader-swatch-light" /><span>Paper</span></button>
                            <button onClick={() => changeAppearance(() => { setLampMode('off'); setContentTheme('sepia'); })} aria-pressed={contentTheme === 'sepia'} className={contentTheme === 'sepia' ? 'active' : ''}><i className="reader-swatch-sepia" /><span>Sepia</span></button>
                            <button onClick={() => changeAppearance(() => setContentTheme('dark'))} aria-pressed={contentTheme === 'dark'} className={contentTheme === 'dark' ? 'active' : ''}><i className="reader-swatch-dark" /><span>Night</span></button>
                        </div>
                    </div>
                    <div className="reader-setting-group reader-setting-group-wide">
                        <label>Lamp Reading</label>
                        <div className="reader-segmented" role="group" aria-label="Lamp Reading">{(['off', 'reading', 'pointer'] as const).map(value => <button key={value} type="button" aria-pressed={lampMode === value} className={lampMode === value ? 'active' : ''} onClick={() => { setLampMode(value); if (value !== 'off') setContentTheme('dark'); }}>{value === 'off' ? 'Off' : value === 'reading' ? 'Reading position' : 'Pointer'}</button>)}</div>
                        <p>A quiet pool of light on Night paper. Text stays readable everywhere. On touch screens, the light stays with your reading position; reduced motion keeps it steady.</p>
                    </div>
                    <div className="reader-setting-group reader-setting-group-wide">
                        <label>Passage atmospheres</label>
                        <div className="reader-segmented" role="group" aria-label="Atmosphere intensity">{(['full', 'subtle', 'off'] as const).map(value => <button key={value} type="button" aria-pressed={atmosphereIntensity === value} className={atmosphereIntensity === value ? 'active' : ''} onClick={() => setAtmosphereIntensity(value)}>{value === 'full' ? 'Full' : value === 'subtle' ? 'Subtle' : 'Off'}</button>)}</div>
                        <p>Follows the writer’s passage moods. Reduced motion keeps the atmosphere still.</p>
                    </div>
                    <div className="reader-setting-group">
                        <label>Type size</label>
                        <div className="reader-stepper"><button onClick={() => changeAppearance(() => setFontSize(size => Math.max(12, size - 1)))}>A−</button><strong>{fontSize}px</strong><button onClick={() => changeAppearance(() => setFontSize(size => Math.min(32, size + 1)))}>A+</button></div>
                    </div>
                    <div className="reader-setting-group">
                        <label>Typeface</label>
                        <div className="reader-segmented"><button onClick={() => changeAppearance(() => setReaderFont('literary'))} aria-pressed={readerFont === 'literary'} className={readerFont === 'literary' ? 'active' : ''}>Literary</button><button onClick={() => changeAppearance(() => setReaderFont('modern'))} aria-pressed={readerFont === 'modern'} className={readerFont === 'modern' ? 'active' : ''}>Modern</button></div>
                    </div>
                    <div className="reader-setting-group">
                        <label>Page width</label>
                        <div className="reader-segmented reader-width-options"><button onClick={() => changeAppearance(() => setReaderWidth('narrow'))} aria-pressed={readerWidth === 'narrow'} className={readerWidth === 'narrow' ? 'active' : ''}>Narrow</button><button onClick={() => changeAppearance(() => setReaderWidth('standard'))} aria-pressed={readerWidth === 'standard'} className={readerWidth === 'standard' ? 'active' : ''}>Standard</button><button onClick={() => changeAppearance(() => setReaderWidth('wide'))} aria-pressed={readerWidth === 'wide'} className={readerWidth === 'wide' ? 'active' : ''}>Wide</button></div>
                    </div>
                    <div className="reader-setting-group reader-setting-group-wide">
                        <label>Line spacing</label>
                        <div className="reader-segmented"><button onClick={() => changeAppearance(() => setLineHeight(1.65))} aria-pressed={lineHeight === 1.65} className={lineHeight === 1.65 ? 'active' : ''}>Compact</button><button onClick={() => changeAppearance(() => setLineHeight(1.85))} aria-pressed={lineHeight === 1.85} className={lineHeight === 1.85 ? 'active' : ''}>Comfortable</button><button onClick={() => changeAppearance(() => setLineHeight(2.05))} aria-pressed={lineHeight === 2.05} className={lineHeight === 2.05 ? 'active' : ''}>Airy</button></div>
                    </div>
                </div>
                <div className="reader-shortcuts"><span><kbd>F</kbd> Focus</span><span><kbd>[</kbd><kbd>]</kbd> Text size</span><span><kbd>Esc</kbd> Close panels</span></div>
            </div></div>}

            {/* Guests keep the header tools; the fixed dock must not cover the preview's account actions. */}
            {chapterContent.access === 'FULL' ? <nav className={`reader-dock ${isToolbarVisible ? 'reader-dock-visible' : 'reader-dock-hidden'}`} aria-label="Reader controls">
                <button aria-label="Open contents" onClick={() => setIsTocVisible(true)} data-label="Contents"><Bars3Icon className="w-5 h-5" /></button>
                <span className="reader-dock-divider" />
                <button aria-label="Previous chapter" onClick={() => goToChapter(previousReleasedIndex)} disabled={previousReleasedIndex < 0} data-label="Previous"><ChevronLeftIcon className="w-5 h-5" /></button>
                <span className="reader-dock-progress"><strong>{currentChapterIndex + 1}</strong><i><span style={{ width: `${scrollProgress}%` }} /></i><small>{book.chapters.length}</small></span>
                <button aria-label="Next chapter" onClick={() => goToChapter(nextReleasedIndex)} disabled={nextReleasedIndex < 0} data-label="Next"><ChevronRightIcon className="w-5 h-5" /></button>
                <span className="reader-dock-divider" />
                <button aria-label="Open reading appearance settings" onClick={() => setIsSettingsPanelVisible(true)} className={isSettingsPanelVisible ? 'active' : ''} data-label="Appearance"><span className="reader-aa">Aa</span></button>
                <button aria-label="Open chapter discussion" onClick={() => openCommentDrawer(null)} disabled={chapterContent.access !== 'FULL'} data-label="Discuss"><ChatBubbleLeftIcon className="w-5 h-5" /></button>
                <button aria-label="Enter focus mode" onClick={() => setIsFocusMode(true)} data-label="Focus"><EyeIcon className="w-5 h-5" /></button>
            </nav> : null}

            {chapterContent.access === 'FULL' ? <CommentDrawer
                key={JSON.stringify([currentUser?.id, book.id, chapter.id])}
                isOpen={isCommentDrawerOpen}
                onClose={() => setIsCommentDrawerOpen(false)}
                comments={comments}
                scope={discussionScope}
                initialCommentId={discussionCommentId}
                onScopeChange={scope => { setDiscussionScope(scope); if (scope !== 'passage') setActiveParagraphIndex(null); }}
                onReturnToPassage={index => { setIsCommentDrawerOpen(false); scrollToParagraph(index); }}
                commentsLoading={commentsLoading}
                commentsLoaded={commentsLoadedFor === chapter.id}
                commentsError={commentsError}
                onRetryComments={() => setCommentsRefresh(value => value + 1)}
                paragraphIndex={activeParagraphIndex}
                paragraphText={activeParagraphIndex !== null ? document.getElementById(`paragraph-${activeParagraphIndex}`)?.querySelector('p,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,pre')?.textContent ?? undefined : undefined}
                onAddComment={handleAddComment}
                guestSignIn={!currentUser ? () => handleAuthenticate('login', true) : undefined}
                onReportComment={(comment) => currentUser ? setReportTarget({ type: 'COMMENT', id: comment.id, title: `Comment by ${comment.user.name}` }) : handleAuthenticate('login', true)}
            /> : null}

            {chapterContent.access !== 'AUTH_REQUIRED' && <ReaderPassageTools key={JSON.stringify([currentUser?.id, book.id])} open={isPassageToolsOpen} onClose={() => setIsPassageToolsOpen(false)} bookId={book.id} chapterId={chapter.id} chapters={book.chapters} userId={currentUser?.id} paragraphIndex={passageIndex} getParagraphs={getParagraphs} onFind={scrollToParagraph} onSignIn={() => handleAuthenticate('login')} onNavigate={bookmark => { const index = book.chapters.findIndex(item => item.id === bookmark.chapterId && item.status === 'published'); if (index < 0) { setReaderActionError('This saved chapter is no longer released.'); return; } pendingPassageRef.current = bookmark; if (index === currentChapterIndex) { const resolved = resolvePassageIndex(getParagraphs(), bookmark.paragraphIndex, bookmark.quote); pendingPassageRef.current = null; if (resolved !== null) scrollToParagraph(resolved); else setReaderActionError('This passage has changed. Your saved quote and note remain available.'); } else { goToChapter(index); setResumedChapterId(bookmark.chapterId); } }} />}
            <ReaderStoryBibleDialog isOpen={isStoryBibleOpen} bookId={book.id} chapterId={chapter.id} characters={characters} chapters={book.chapters} refreshKey={knownBibleRevision} onClose={() => setIsStoryBibleOpen(false)} />
            <CharacterPreview
                character={viewingCharacter}
                isOpen={!!viewingCharacter}
                onClose={() => setViewingCharacter(null)}
                chapters={book.chapters}
                previewChapterId={chapter.id}
                characters={characters}
                knownRevision={knownBibleRevision}
            />

            <ShareModal 
                isOpen={isShareModalOpen} 
                onClose={() => setIsShareModalOpen(false)} 
                book={book} 
                chapter={chapter}
                initialTab={shareInitialTab}
                quoteText={selectedQuote || undefined}
            />
            <ChapterDisclaimerModal
                isOpen={isDisclaimerOpen}
                storyTitle={book.title}
                chapterTitle={visibleChapterTitle}
                rating={book.ageRating}
                warnings={[...(book.contentWarnings || []), ...(chapter.contentWarnings || [])].filter((warning, index, all) => all.indexOf(warning) === index)}
                note={chapter.disclaimerNote || book.customDisclaimer}
                onContinue={() => { writeOptionalSessionValue(disclaimerKey, 'accepted'); setIsDisclaimerOpen(false); }}
                onLeave={handleReturnToStory}
            />
            {reportTarget && <ReportModal isOpen onClose={() => setReportTarget(null)} targetType={reportTarget.type} targetId={reportTarget.id} targetTitle={reportTarget.title} />}

            {/* Floating Quote Share Tooltip */}
            {quoteTooltipPos && selectedQuote && (
                <button
                    style={{ position: 'absolute', left: quoteTooltipPos.x, top: quoteTooltipPos.y, transform: 'translateX(-50%)' }}
                    className="z-50 bg-accent text-white text-xs font-bold px-3 py-1.5 rounded-full shadow-lg hover:bg-primary transition-colors whitespace-nowrap"
                    onMouseDown={(e) => {
                        e.preventDefault();
                        setShareInitialTab('quote');
                        setIsShareModalOpen(true);
                        setQuoteTooltipPos(null);
                    }}
                >
                    Share as Quote
                </button>
            )}
        </div>
    );
};
