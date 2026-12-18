import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Heart, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { HookCard, User } from '../types';
import * as api from '../api/client';
import { appendSeenStory, hookGenreKey, toggleTasteGenre } from '../utils/hookFeed';
import { MAX_FAVORITE_GENRES } from '../utils/onboarding';
import { clearHookFeedJourney, readHookFeedJourney, writeHookFeedJourney as persistHookFeedJourney, type HookFeedJourney } from '../utils/hookFeedJourney';
import { Footer } from '../components/Footer';
import { ResilientImage } from '../components/ResilientImage';
import '../styles/support-v2.css';
import '../styles/discovery-controls.css';
import { searchGenreCatalog } from '../utils/discoveryFilters';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

const SEEN_KEY = 'ww_hook_feed_seen';
const HOOK_GENRE_QUERY_LIMIT = 200;
const hookDisplayText = (value: unknown) => typeof value === 'string' ? decodeDisplayEntities(value).trim() : '';

interface HookFeedPageProps {
    currentUser: User | null;
    onUserUpdate: (user: User) => void;
    onSignIn: () => void;
}

function readSeenStories(key: string): string[] {
    if (typeof window === 'undefined') return [];
    try {
        const parsed = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(parsed) ? parsed.filter(value => typeof value === 'string').slice(-60) : [];
    } catch {
        return [];
    }
}

const isHookLikeCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const hookLikeCount = (value: unknown) => {
    const count = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
    return isHookLikeCount(count) ? count : null;
};
const shortGenreList = ['Fantasy', 'Romance', 'Mystery', 'Thriller', 'Science Fiction', 'Horror', 'Adventure', 'Literary Fiction'];

const openingGenres = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((genre): genre is string => typeof genre === 'string' && genre.trim().length > 0) : [];

const displayOpeningGenres = (value: unknown): string[] => {
    const seen = new Set<string>();
    return openingGenres(value).map(genre => genre.trim()).filter(genre => {
        // Catalogue labels can be in a different language from the browser.
        // For example, Turkish casing should not split English fiction labels.
        const key = hookGenreKey(genre);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
};

const hookOpeningKey = (opening: Pick<HookCard, 'bookId' | 'chapterId'>) => JSON.stringify([opening.bookId, opening.chapterId]);

const sameTaste = (left: string[], right: string[]) => left.length === right.length && left.every(genre => right.includes(genre));

const hookReactionUnconfirmed = (error: unknown) =>
    !(error instanceof api.ApiError) || error.status === 408 || error.status >= 500 || error.status < 400;
const hookReactionCheckMessage = 'WordWeft couldn’t confirm your reaction. Check it before trying again.';

type HookReactionIssue = { message: string; needsCheck?: boolean };
const hookReactionScope = (viewer: string | null, openingKey: string) => JSON.stringify([viewer, openingKey]);

type OpeningExpansion = { entryId: string; viewerId: string | null; bookId: string; chapterId: string };

const HookExcerpt: React.FC<{ text: string; restoredExpansion: boolean; rememberExpansion: (value: boolean) => void }> = ({ text, restoredExpansion, rememberExpansion }) => {
    // A dialogue opening already carries the writer’s own quotation marks.
    // Don’t surround it with a second pair or add a closing mark to a clipped line.
    const openingText = /^["'“‘„‚«‹「『〝]/u.test(text) ? text : `“${text}”`;
    const [expanded, setExpanded] = useState(restoredExpansion);
    const [hasMore, setHasMore] = useState(false);
    const excerptRef = useRef<HTMLQuoteElement>(null);
    const expandControl = useRef<HTMLButtonElement>(null);
    const restoreCollapsedControl = useRef(false);
    const keyboardCollapse = useRef<HTMLButtonElement | null>(null);
    const keyboardExpand = useRef<HTMLButtonElement | null>(null);
    useLayoutEffect(() => {
        const trigger = keyboardExpand.current;
        if (!expanded || !trigger) return;
        keyboardExpand.current = null;
        if (document.activeElement === trigger || document.activeElement === document.body) {
            excerptRef.current?.focus({ preventScroll: true });
            excerptRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }, [expanded]);
    useLayoutEffect(() => {
        if (expanded || !restoreCollapsedControl.current) return;
        restoreCollapsedControl.current = false;
        const control = expandControl.current;
        if (!control) return;
        const rect = control.getBoundingClientRect();
        if (rect.top < 80 || rect.bottom > window.innerHeight - 70) {
            control.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [expanded]);
    useEffect(() => {
        const element = excerptRef.current;
        if (!element) return;
        if (expanded) return;
        const measure = () => {
            const clipped = element.scrollHeight > element.clientHeight + 1;
            const trigger = keyboardCollapse.current;
            keyboardCollapse.current = null;
            const focusedControl = expandControl.current && document.activeElement === expandControl.current;
            if (!clipped && (focusedControl || (trigger && (document.activeElement === trigger || document.activeElement === document.body)))) {
                element.focus({ preventScroll: true });
                const bounds = element.getBoundingClientRect();
                if (bounds.top < 112 || bounds.bottom > window.innerHeight) {
                    element.scrollIntoView({ block: 'center', behavior: 'instant' });
                }
            }
            setHasMore(clipped);
        };
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        measure();
        return () => observer.disconnect();
    }, [text, expanded]);
    return <div className="wv-hook-excerpt-wrap" onKeyDown={event => {
        const control = expandControl.current;
        if (!expanded || !control || event.key !== 'Escape' || event.defaultPrevented
            || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        control.focus({ preventScroll: true });
        restoreCollapsedControl.current = true;
        keyboardCollapse.current = control;
        setExpanded(false);
        rememberExpansion(false);
    }}>
        <blockquote id="hook-opening" dir="auto" tabIndex={-1} ref={excerptRef} className={`hook-feed-excerpt scroll-mt-[112px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${expanded ? 'is-expanded' : ''}`}>{openingText}</blockquote>
        {(expanded || hasMore) && <button type="button" className="wv-hook-expand" ref={expandControl} onClick={event => { restoreCollapsedControl.current = expanded; keyboardCollapse.current = expanded && event.detail === 0 ? event.currentTarget : null; keyboardExpand.current = !expanded && event.detail === 0 ? event.currentTarget : null; setExpanded(!expanded); rememberExpansion(!expanded); }} aria-expanded={expanded} aria-controls="hook-opening">{expanded ? 'Show a shorter preview' : 'Read more of this preview'}</button>}
    </div>;
};

export const HookFeedPage: React.FC<HookFeedPageProps> = ({ currentUser, onUserUpdate, onSignIn }) => {
    const viewerId = currentUser?.id ?? null;
    const seenKey = viewerId === null ? SEEN_KEY : `${SEEN_KEY}:viewer:${encodeURIComponent(viewerId)}`;
    const [guestEntryTaste] = useState(() => {
        const saved = viewerId === null ? readHistoryState().wordWeftHookGuestTaste : undefined;
        return Array.isArray(saved) ? displayOpeningGenres(saved).slice(0, MAX_FAVORITE_GENRES) : undefined;
    });
    const [initialJourney] = useState(() => {
        const journey = readHookFeedJourney(viewerId);
        if (!journey) return null;
        if (guestEntryTaste && !sameTaste(guestEntryTaste, journey.taste)) return null;
        // A fresh visit follows updated profile preferences. Browser Back and a
        // guest's explicit sign-in handoff still keep their opening context.
        if (viewerId !== null && journey.viewerId === viewerId && !isCurrentHistoryTraversal()
            && Array.isArray(currentUser?.favoriteGenres)
            && !sameTaste(displayOpeningGenres(currentUser.favoriteGenres).slice(0, MAX_FAVORITE_GENRES), journey.taste)) return null;
        return journey;
    });
    const writeHookFeedJourney = useCallback((journey: Omit<HookFeedJourney, 'updatedAt' | 'viewerId'>) =>
        persistHookFeedJourney({ ...journey, viewerId }), [viewerId]);
    const [initialExpansion] = useState<OpeningExpansion | null>(() =>
        isCurrentHistoryTraversal() ? readHistoryState().wordWeftOpeningExpansion ?? null : null);
    const entryExpansion = useRef(initialExpansion);
    const [cards, setCards] = useState<HookCard[]>([]);
    const [index, setIndex] = useState(0);
    const [seen, setSeen] = useState<string[]>(() => readSeenStories(seenKey));
    const [genres, setGenres] = useState<string[]>([]);
    const [genresPending, setGenresPending] = useState(true);
    const [genresFailed, setGenresFailed] = useState(false);
    const [genresAttempt, setGenresAttempt] = useState(0);
    const [appliedTaste, setAppliedTaste] = useState<string[]>(guestEntryTaste ?? displayOpeningGenres(initialJourney?.taste ?? currentUser?.favoriteGenres).slice(0, MAX_FAVORITE_GENRES));
    const [taste, setTaste] = useState<string[]>(appliedTaste);
    const [genreQuery, setGenreQuery] = useState('');
    const [genrePasteTooLong, setGenrePasteTooLong] = useState(false);
    const [genreComposition, setGenreComposition] = useState<string | null>(null);
    const composingGenre = useRef(false);
    const [editingTaste, setEditingTaste] = useState(false);
    const [loading, setLoading] = useState(true);
    const [savingTaste, setSavingTaste] = useState(false);
    const [error, setError] = useState('');
    const [alternativeAfterBack, setAlternativeAfterBack] = useState<{ keyboard: boolean } | null>(null);
    const alternativeNotice = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const notice = alternativeNotice.current;
        if (loading || !alternativeAfterBack?.keyboard || !notice
            || (document.activeElement !== document.body && document.activeElement?.id !== 'main-content')) return;
        notice.focus({ preventScroll: true });
        notice.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [loading, alternativeAfterBack]);
    const [feedIncomplete, setFeedIncomplete] = useState(false);
    const [partialRetry, setPartialRetry] = useState<'idle' | 'pending' | 'failed' | 'no-additional-openings'>('idle');
    const partialRequest = useRef<symbol | null>(null);
    const [tasteFailure, setTasteFailure] = useState<{ message: string; rejectedFor?: string[] } | null>(null);
    // A confirmed rejection belongs to the submitted draft, not later edits.
    const tasteError = tasteFailure && (!tasteFailure.rejectedFor || sameTaste(tasteFailure.rejectedFor, taste)) ? tasteFailure.message : '';
    const [liked, setLiked] = useState<Set<string>>(new Set());
    const [likingOpeningKey, setLikingOpeningKey] = useState<string | null>(null);
    const pendingOpeningLikesRef = useRef(new Set<string>());
    const [pendingOpeningLikes, setPendingOpeningLikes] = useState<Set<string>>(new Set());
    // Late replies for skipped openings must not replace the visible opening’s
    // recovery state or let an unconfirmed reaction be toggled a second time.
    const [reactionErrors, setReactionErrors] = useState<Map<string, HookReactionIssue>>(() => new Map());
    const updateReactionError = useCallback((scope: string, update: (issue?: HookReactionIssue) => HookReactionIssue | undefined) => {
        setReactionErrors(previous => {
            const current = previous.get(scope);
            const issue = update(current);
            if (current === issue) return previous;
            const next = new Map(previous);
            if (issue) next.set(scope, issue);
            else next.delete(scope);
            return next;
        });
    }, []);
    const [reactionReceipt, setReactionReceipt] = useState<{ openingKey: string; liked: boolean; removed?: boolean } | null>(null);

    const tasteDialog = useRef<HTMLDialogElement>(null);
    const tasteSearch = useRef<HTMLInputElement>(null);
    const tasteGenreResults = useRef<HTMLDivElement>(null);
    const emptyTasteGenreResults = useRef<HTMLParagraphElement>(null);
    const focusTasteSearchOnOpen = useRef(false);
    const removedTasteChip = useRef<{ index: number; trigger: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        const removed = removedTasteChip.current;
        if (!removed) return;
        removedTasteChip.current = null;
        if (!editingTaste || (document.activeElement !== document.body && document.activeElement !== removed.trigger)) return;
        const chips = tasteDialog.current?.querySelectorAll<HTMLButtonElement>('.wv-taste-selected button');
        const neighbor = chips?.length ? chips[Math.min(removed.index, chips.length - 1)] : null;
        (neighbor || tasteSearch.current)?.focus();
    }, [editingTaste, taste]);
    const tasteTrigger = useRef<HTMLButtonElement>(null);
    const tasteReturnFocus = useRef<HTMLButtonElement | null>(null);
    const cardRef = useRef<HTMLElement>(null);
    const emptyPartialRetryReceipt = useRef<HTMLParagraphElement>(null);
    const openStoryLink = useRef<HTMLAnchorElement>(null);
    const openingReactionButton = useRef<HTMLButtonElement>(null);
    const openAuthorLink = useRef<HTMLAnchorElement>(null);
    const restoreOpeningFocus = useRef<HTMLElement | null>(null);
    const openingHeading = useRef<HTMLHeadingElement>(null);
    const feedRecoveryTrigger = useRef<HTMLButtonElement | null>(null);
    const retryOpeningButton = useRef<HTMLButtonElement>(null);
    const emptyOpeningsHeading = useRef<HTMLHeadingElement>(null);
    const previousOpening = useRef<string | undefined>(undefined);
    const journeyRef = useRef<HookFeedJourney | null>(initialJourney);
    const feedGenerationRef = useRef(0);

    const current = cards[index];
    const currentOpeningKey = current ? hookOpeningKey(current) : '';
    const activeOpeningReactionKey = useRef(currentOpeningKey);
    activeOpeningReactionKey.current = currentOpeningKey;
    const openingAuthorId = typeof current?.authorId === 'string' && current.authorId.trim() ? current.authorId.trim() : null;
    const currentReactionScope = hookReactionScope(viewerId, currentOpeningKey);
    const currentReactionError = current ? reactionErrors.get(currentReactionScope) : undefined;
    const checkingReaction = currentReactionError?.needsCheck === true;
    const currentReactionReceipt = reactionReceipt?.openingKey === currentOpeningKey ? reactionReceipt : null;
    useLayoutEffect(() => {
        const trigger = openingReactionButton.current;
        if (trigger && currentReactionError) revealPlanningFieldFeedback(trigger, 'hook-opening-reaction-error');
        else if (trigger && currentReactionReceipt) revealPlanningFieldFeedback(trigger, 'hook-opening-reaction-receipt');
    }, [currentReactionError, currentReactionReceipt]);
    const saveOpeningReturn = useCallback((target?: 'card' | 'link' | 'author') => {
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftHookReturn: target && current && entryId
            ? { entryId, viewerId, bookId: current.bookId, chapterId: current.chapterId, target, ...(target === 'author' ? { authorId: openingAuthorId } : {}) }
            : undefined });
    }, [current, openingAuthorId, viewerId]);
    useEffect(() => {
        if (loading || !current || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const destination = state.wordWeftHookReturn;
        if (!destination || destination.entryId !== state.wordWeftEntryId || destination.viewerId !== viewerId ||
            destination.bookId !== current.bookId || destination.chapterId !== current.chapterId) return;
        const control = destination.target === 'link' ? openStoryLink.current
            : destination.target === 'author' && destination.authorId === openingAuthorId ? openAuthorLink.current ?? cardRef.current
                : cardRef.current;
        if (!control) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftHookReturn: undefined });
            if (!control.isConnected || document.activeElement !== document.body) return;
            control.focus({ preventScroll: true });
            const rect = control.getBoundingClientRect();
            if (rect.top < 80 || rect.bottom > window.innerHeight - 70) control.scrollIntoView({ block: 'center' });
        });
        return () => cancelAnimationFrame(frame);
    }, [current, loading, openingAuthorId, viewerId]);
    // Decode only the card labels; the saved tastes and request values still use catalogue identities.
    const matchedOpeningGenres = displayOpeningGenres(current?.matchedGenres);
    const previewOpeningGenres = displayOpeningGenres(openingGenres(current?.genres).map(hookDisplayText)).slice(0, 3);
    const openingAuthor = hookDisplayText(current?.authorName) || null;
    const openingTitle = hookDisplayText(current?.title) || 'Untitled story';
    const openingChapterTitle = hookDisplayText(current?.chapterTitle) || 'Untitled chapter';
    // The feed already returns plain text; angle brackets can be part of the prose.
    const openingExcerpt = hookDisplayText(current?.excerpt);
    const reportedOpeningLikeCount = hookLikeCount(current?.likesCount);
    // A confirmed viewer like means a reported zero cannot be reliable.
    const numericOpeningLikeCount = reportedOpeningLikeCount === 0 && currentUser && liked.has(currentOpeningKey)
        ? null : reportedOpeningLikeCount;
    const openingLikeCount = numericOpeningLikeCount?.toLocaleString() ?? null;
    const rawMinutes: unknown = current?.readingMinutes;
    const minutes = typeof rawMinutes === 'string' && /^\d+(?:\.\d+)?$/.test(rawMinutes.trim()) ? Number(rawMinutes) : rawMinutes;
    const rawChapterWords: unknown = current?.wordCount;
    const chapterWords = typeof rawChapterWords === 'string' && /^\d+$/u.test(rawChapterWords.trim()) ? Number(rawChapterWords) : rawChapterWords;
    const knownChapterWords = typeof chapterWords === 'number' && Number.isSafeInteger(chapterWords) && chapterWords > 0 ? chapterWords : null;
    const knownMinutes = typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0 ? minutes : null;
    // The Hook Feed API estimates at 250 words a minute. A materially
    // different saved estimate can belong to an older version of the chapter.
    const wordEstimate = knownChapterWords === null ? null : Math.ceil(knownChapterWords / 250);
    const estimateConflicts = knownMinutes !== null && wordEstimate !== null
        && (knownMinutes < 1 || Math.abs(Math.round(knownMinutes) - wordEstimate) > 1);
    const openingReadingTime = knownChapterWords !== null && knownChapterWords < 230 ? 'Chapter takes under 1 min'
        : wordEstimate !== null && (knownMinutes === null || estimateConflicts) ? `About ${wordEstimate.toLocaleString()} min chapter`
        : knownMinutes !== null && knownMinutes >= 1 ? `${Math.round(knownMinutes).toLocaleString()} min chapter`
        : knownMinutes !== null ? 'Chapter takes under 1 min'
        : 'Reading time unavailable';
    const currentLikePending = !!current && (likingOpeningKey === currentOpeningKey || pendingOpeningLikes.has(currentOpeningKey));
    const restoreExpanded = !!current && !!entryExpansion.current
        && entryExpansion.current.entryId === readHistoryState().wordWeftEntryId
        && entryExpansion.current.viewerId === viewerId
        && entryExpansion.current.bookId === current.bookId
        && entryExpansion.current.chapterId === current.chapterId;
    const rememberExpansion = (expanded: boolean) => {
        const entryId = readHistoryState().wordWeftEntryId;
        if (!current || !entryId || window.location.pathname !== '/hooks') return;
        updateHistoryState({ wordWeftOpeningExpansion: expanded
            ? { entryId, viewerId, bookId: current.bookId, chapterId: current.chapterId } : undefined });
    };
    useEffect(() => {
        if (current && !loading) entryExpansion.current = null;
    }, [current, loading]);
    const remaining = cards.length - index;
    const selectedTaste = appliedTaste;
    const clearingTaste = taste.length === 0 && appliedTaste.length > 0;
    const tasteChanged = !sameTaste(taste, appliedTaste);
    useEffect(() => {
        if (!currentOpeningKey) return;
        if (previousOpening.current && previousOpening.current !== currentOpeningKey && !restoreOpeningFocus.current && !feedRecoveryTrigger.current) {
            cardRef.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        }
        previousOpening.current = currentOpeningKey;
    }, [currentOpeningKey]);

    const focusOpeningTitle = useCallback(() => {
        cardRef.current?.focus({ preventScroll: true });
        openingHeading.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, []);

    useEffect(() => {
        const origin = restoreOpeningFocus.current;
        if (loading || !origin) return;
        restoreOpeningFocus.current = null;
        if (document.activeElement !== document.body && document.activeElement !== origin) return;
        if (error) retryOpeningButton.current?.focus();
        else if (current) focusOpeningTitle();
        else emptyOpeningsHeading.current?.focus();
    }, [loading, current, error, focusOpeningTitle]);

    useEffect(() => {
        const trigger = feedRecoveryTrigger.current;
        if (loading || !trigger) return;
        feedRecoveryTrigger.current = null;
        if (document.activeElement !== trigger && document.activeElement !== document.body) return;
        if (error) retryOpeningButton.current?.focus();
        else if (current) focusOpeningTitle();
        else emptyOpeningsHeading.current?.focus();
    }, [loading, current, error, focusOpeningTitle]);

    const loadFeed = useCallback(async (excluded = seen, requestedTaste = selectedTaste, resume = journeyRef.current) => {
        const generation = ++feedGenerationRef.current;
        partialRequest.current = null;
        setPartialRetry('idle');
        setLoading(true);
        setError('');
        setAlternativeAfterBack(null);
        setFeedIncomplete(false);
        try {
            const result = await api.getHookFeed(resume ? excluded.filter(id => id !== resume.card.bookId) : excluded, requestedTaste, 10);
            if (generation !== feedGenerationRef.current) return;
            if (!Array.isArray(result?.items)) throw new Error('Openings couldn’t be loaded. Try again to refresh the feed.');
            const readable = result.items.filter(card => card && typeof card.bookId === 'string' && card.bookId.trim()
                && typeof card.chapterId === 'string' && card.chapterId.trim());
            const seenOpeningKeys = new Set<string>();
            const available = readable.filter(card => {
                const key = hookOpeningKey(card);
                if (seenOpeningKeys.has(key)) return false;
                seenOpeningKeys.add(key);
                return true;
            });
            if (result.items.length > 0 && available.length === 0) {
                throw new Error('Openings couldn’t be loaded. Try again to refresh the feed.');
            }
            let opening = resume && available.find(card => card.bookId === resume.card.bookId && card.chapterId === resume.card.chapterId);
            if (resume && !opening) {
                // The ranking can change after sign-in. Verify the original story
                // and chapter before retaining its already public excerpt.
                const book = await api.getBookById(resume.card.bookId);
                if (generation !== feedGenerationRef.current) return;
                const chapter = book?.chapters.find(item => item.id === resume.card.chapterId && item.status === 'published');
                if (!book || book.publicationStatus !== 'published' || !chapter) {
                    journeyRef.current = null;
                    clearHookFeedJourney();
                    const state = readHistoryState();
                    const saved = state.wordWeftHookReturn;
                    const exactKeyboardReturn = !!saved?.entryId && saved.entryId === state.wordWeftEntryId
                        && saved.viewerId === viewerId && saved.bookId === resume.card.bookId && saved.chapterId === resume.card.chapterId;
                    if (!isCurrentHistoryTraversal()
                        || !available.some(card => card.bookId !== resume.card.bookId && !excluded.includes(card.bookId))) {
                        setCards([]);
                        throw new Error('The opening you selected is no longer available. Try again to discover other stories.');
                    }
                    // An unavailable Back target cannot invalidate newly loaded, readable openings.
                    if (exactKeyboardReturn) updateHistoryState({ wordWeftHookReturn: undefined });
                    setAlternativeAfterBack({ keyboard: exactKeyboardReturn });
                } else {
                    opening = { ...resume.card, title: book.title, chapterTitle: chapter.title, authorId: typeof book.author?.id === 'string' ? book.author.id : '', authorName: typeof book.author?.name === 'string' ? book.author.name : '', coverUrl: book.coverUrl, genres: book.genres, matchedGenres: book.genres.filter(genre => requestedTaste.some(tasteGenre => hookGenreKey(tasteGenre) === hookGenreKey(genre))), likesCount: chapter.likesCount, liked: chapter.isLiked };
                }
            }
            const storiesInBatch = new Set<string>();
            const excludedStories = new Set(excluded);
            const items = (opening ? [opening, ...available] : available).filter(card => {
                if (storiesInBatch.has(card.bookId) || (excludedStories.has(card.bookId) && card !== opening)) return false;
                storiesInBatch.add(card.bookId);
                return true;
            });
            setFeedIncomplete(readable.length < result.items.length);
            setCards(items);
            setLiked(new Set(available.filter(card => card.liked === true).map(hookOpeningKey)));
            if (opening?.liked === true) setLiked(previous => new Set(previous).add(hookOpeningKey(opening!)));
            setIndex(0);
            if (resume?.pendingLike && currentUser && opening) {
                if (opening.liked === true) {
                    journeyRef.current = writeHookFeedJourney({ card: opening, taste: requestedTaste, pendingLike: false });
                } else {
                    setLikingOpeningKey(hookOpeningKey(opening));
                    try {
                        const updated = await api.toggleChapterLike(opening.bookId, opening.chapterId);
                        if (generation !== feedGenerationRef.current) return;
                        const chapter = updated.chapters.find(item => item.id === opening!.chapterId);
                        if (!chapter?.isLiked) throw new Error('The server could not confirm your like. Please retry.');
                        const confirmed = { ...opening, likesCount: chapter.likesCount, liked: true };
                        setCards(previous => previous.map(card => hookOpeningKey(card) === hookOpeningKey(confirmed) ? confirmed : card));
                        setLiked(previous => new Set(previous).add(hookOpeningKey(confirmed)));
                        journeyRef.current = writeHookFeedJourney({ card: confirmed, taste: requestedTaste, pendingLike: false });
                    } catch (likeError) {
                        if (generation === feedGenerationRef.current) {
                            journeyRef.current = writeHookFeedJourney({ card: opening, taste: requestedTaste, pendingLike: false });
                            updateReactionError(hookReactionScope(viewerId, hookOpeningKey(opening)), () => ({
                                message: hookReactionUnconfirmed(likeError) ? hookReactionCheckMessage : (likeError as Error).message,
                                needsCheck: hookReactionUnconfirmed(likeError),
                            }));
                        }
                    } finally {
                        if (generation === feedGenerationRef.current) setLikingOpeningKey(null);
                    }
                }
            }
        } catch (feedError) {
            if (generation === feedGenerationRef.current) setError(feedError instanceof Error ? feedError.message : 'The Hook Feed could not be loaded.');
        } finally {
            if (generation === feedGenerationRef.current) setLoading(false);
        }
    }, [seen, selectedTaste, currentUser?.id, viewerId, writeHookFeedJourney, updateReactionError]);

    useEffect(() => {
        let active = true;
        setGenresPending(true);
        setGenresFailed(false);
        api.getGenres().then(items => {
            if (!active) return;
            const readable = openingGenres(items);
            const incomplete = readable.length !== items.length;
            setGenresFailed(incomplete);
            setGenres(previous => incomplete
                ? displayOpeningGenres([...readable, ...previous])
                : displayOpeningGenres(readable));
        }).catch(() => {
            if (!active) return;
            setGenresFailed(true);
            setGenres(previous => previous.length ? previous : shortGenreList);
        }).finally(() => { if (active) setGenresPending(false); });
        return () => { active = false; };
    }, [genresAttempt]);

    useEffect(() => {
        void loadFeed();
        return () => { feedGenerationRef.current++; };
        // Taste saves reload explicitly; sign-in verifies the stored opening.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentUser?.id]);

    useEffect(() => {
        if (!current || loading) return;
        const pendingLike = journeyRef.current?.pendingLike === true && hookOpeningKey(journeyRef.current.card) === currentOpeningKey;
        journeyRef.current = writeHookFeedJourney({ card: { ...current, liked: liked.has(currentOpeningKey) }, taste: appliedTaste, pendingLike });
    }, [current, currentOpeningKey, loading, liked, appliedTaste, writeHookFeedJourney]);

    const retryMissingOpenings = async (keyboardTrigger?: HTMLButtonElement) => {
        if (partialRequest.current || loading || !current) return;
        const token = Symbol();
        const generation = feedGenerationRef.current;
        partialRequest.current = token;
        setPartialRetry('pending');
        if (keyboardTrigger) revealPlanningFieldFeedback(keyboardTrigger, 'hook-missing-openings-status');
        const excluded = [...new Set([...seen, ...cards.map(card => card.bookId)])];
        const excludedIds = new Set(excluded);
        try {
            const result = await api.getHookFeed(excluded, selectedTaste, 10);
            if (feedGenerationRef.current !== generation || partialRequest.current !== token) return;
            if (!Array.isArray(result?.items)) throw new Error('Openings unavailable');
            const readable = result.items.filter(card => card && typeof card.bookId === 'string' && card.bookId.trim()
                && typeof card.chapterId === 'string' && card.chapterId.trim());
            if (result.items.length && !readable.length) throw new Error('Openings unavailable');
            const newCards = readable.filter(card => {
                if (excludedIds.has(card.bookId)) return false;
                excludedIds.add(card.bookId);
                return true;
            });
            setCards(previous => [...previous, ...newCards]);
            if (newCards.some(card => card.liked === true)) {
                setLiked(previous => new Set([...previous, ...newCards.filter(card => card.liked === true).map(hookOpeningKey)]));
            }
            const stillIncomplete = readable.length < result.items.length;
            const shouldRestoreFocus = !stillIncomplete && keyboardTrigger && document.activeElement === keyboardTrigger;
            setFeedIncomplete(stillIncomplete);
            setPartialRetry(!stillIncomplete && !newCards.length ? 'no-additional-openings' : 'idle');
            if (shouldRestoreFocus) requestAnimationFrame(() => {
                if (feedGenerationRef.current === generation && (document.activeElement === document.body || document.activeElement === keyboardTrigger)) {
                    const receipt = newCards.length === 0 ? emptyPartialRetryReceipt.current : null;
                    if (receipt) {
                        receipt.focus({ preventScroll: true });
                        receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
                    } else {
                        const card = cardRef.current;
                        const heading = openingHeading.current;
                        if (!card || !heading) return;
                        card.focus({ preventScroll: true });
                        // Let the app's generic focus adjustment finish before revealing the title.
                        requestAnimationFrame(() => {
                            if (feedGenerationRef.current !== generation || document.activeElement !== card || openingHeading.current !== heading) return;
                            const viewport = window.visualViewport;
                            const viewportTop = viewport?.offsetTop ?? 0;
                            const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
                            const header = document.querySelector('.v2-nav-wrap');
                            const dock = document.querySelector('.v2-bottom-nav');
                            const top = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop) + 8;
                            const bottom = (dock?.getClientRects().length ? Math.min(viewportBottom, dock.getBoundingClientRect().top) : viewportBottom) - 8;
                            if (bottom <= top) return;
                            const bounds = heading.getBoundingClientRect();
                            const shift = bounds.top < top || bounds.height > bottom - top
                                ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
                            if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                        });
                    }
                }
            });
        } catch {
            if (feedGenerationRef.current === generation && partialRequest.current === token) setPartialRetry('failed');
        } finally {
            if (partialRequest.current === token) partialRequest.current = null;
        }
    };

    const rememberSeen = useCallback((bookId: string) => {
        setSeen(previous => {
            const next = appendSeenStory(previous, bookId);
            try { localStorage.setItem(seenKey, JSON.stringify(next)); } catch { /* Continue without persistent history when browser storage is unavailable. */ }
            return next;
        });
    }, [seenKey]);

    const advance = useCallback(() => {
        if (!current) return;
        setError('');
        setAlternativeAfterBack(null);
        journeyRef.current = null;
        clearHookFeedJourney();
        rememberSeen(current.bookId);
        updateHistoryState({ wordWeftOpeningExpansion: undefined });
        if (remaining > 1) {
            setIndex(value => value + 1);
        } else {
            const nextSeen = appendSeenStory(seen, current.bookId);
            // The reader explicitly dismissed this opening. Don't reveal it again
            // or persist it as a resume target if fetching the next batch fails.
            setCards([]);
            setIndex(0);
            void loadFeed(nextSeen);
        }
    }, [current, loadFeed, rememberSeen, remaining, seen]);

    const openStory = useCallback(() => {
        if (!current) return;
        saveOpeningReturn('card');
        rememberSeen(current.bookId);
        navigatePath(`/book/${encodeURIComponent(current.bookId)}`);
    }, [current, rememberSeen, saveOpeningReturn]);

    const handleOpeningKey = (event: React.KeyboardEvent<HTMLElement>) => {
        if (event.target !== event.currentTarget || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || editingTaste ||
            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.repeat && ['ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) {
            event.preventDefault();
            return;
        }
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            restoreOpeningFocus.current = event.currentTarget;
            advance();
        }
        if (event.key === 'ArrowRight' || event.key === 'Enter') { event.preventDefault(); openStory(); }
    };

    const clearPreviewsForTaste = (nextTaste: string[]) => {
        if (sameTaste(nextTaste, appliedTaste)) return;
        updateHistoryState({ wordWeftOpeningExpansion: undefined });
        setCards([]);
        setIndex(0);
    };

    const saveTaste = async () => {
        if (savingTaste || !tasteChanged) return;
        if (!currentUser) {
            // Preferences belong to the guest's current feed, even when it has no opening to resume.
            updateHistoryState({ wordWeftHookGuestTaste: taste });
            flushHistoryState();
            setEditingTaste(false);
            clearPreviewsForTaste(taste);
            setAppliedTaste(taste);
            journeyRef.current = null;
            clearHookFeedJourney();
            await loadFeed(seen, taste, null);
            return;
        }
        setSavingTaste(true);
        setTasteFailure(null);
        try {
            const result = await api.saveReaderTaste(taste);
            const saved = displayOpeningGenres(result);
            const requested = new Set(taste.map(genre => hookGenreKey(genre)));
            if (!Array.isArray(result) || saved.length !== requested.size ||
                saved.some(genre => !requested.has(hookGenreKey(genre)))) {
                throw new Error('WordWeft couldn’t confirm those genres. Your choices are still here so you can retry.');
            }
            onUserUpdate({ ...currentUser, favoriteGenres: saved });
            clearPreviewsForTaste(saved);
            setAppliedTaste(saved);
            setEditingTaste(false);
            journeyRef.current = null;
            clearHookFeedJourney();
            await loadFeed(seen, saved, null);
        } catch (saveError) {
            const rejected = saveError instanceof api.ApiError && saveError.status >= 400 && saveError.status < 500 && saveError.status !== 408;
            setTasteFailure({
                message: saveError instanceof Error ? saveError.message : 'Could not save your genres.',
                ...(rejected ? { rejectedFor: taste } : {}),
            });
        } finally {
            setSavingTaste(false);
        }
    };

    const checkOpeningReaction = async () => {
        if (!current || !currentUser || !checkingReaction || pendingOpeningLikesRef.current.has(currentOpeningKey)) return;
        const opening = current;
        const key = currentOpeningKey;
        const scope = currentReactionScope;
        pendingOpeningLikesRef.current.add(key);
        setPendingOpeningLikes(new Set(pendingOpeningLikesRef.current));
        try {
            const book = await api.getBookById(opening.bookId);
            const chapter = book?.id === opening.bookId ? book.chapters.find(item => item.id === opening.chapterId) : undefined;
            if (!chapter || typeof chapter.isLiked !== 'boolean') throw new Error('Unknown reaction');
            setCards(previous => previous.map(card => hookOpeningKey(card) === key ? { ...card, likesCount: chapter.likesCount, liked: chapter.isLiked } : card));
            setLiked(previous => {
                const next = new Set(previous);
                chapter.isLiked ? next.add(key) : next.delete(key);
                return next;
            });
            updateReactionError(scope, () => undefined);
            if (activeOpeningReactionKey.current === key) setReactionReceipt({ openingKey: key, liked: chapter.isLiked });
            const journey = readHookFeedJourney(viewerId);
            if (journey && hookOpeningKey(journey.card) === key) {
                journeyRef.current = writeHookFeedJourney({
                    card: { ...journey.card, likesCount: chapter.likesCount, liked: chapter.isLiked },
                    taste: journey.taste, pendingLike: false,
                });
            }
        } catch {
            updateReactionError(scope, previous => previous
                ? { ...previous, message: 'WordWeft still couldn’t confirm your reaction. You can check again.' }
                : undefined);
        } finally {
            pendingOpeningLikesRef.current.delete(key);
            setPendingOpeningLikes(new Set(pendingOpeningLikesRef.current));
        }
    };

    const toggleLike = async () => {
        if (!current || likingOpeningKey === currentOpeningKey || pendingOpeningLikesRef.current.has(currentOpeningKey)) return;
        if (!currentUser) {
            journeyRef.current = writeHookFeedJourney({ card: current, taste: appliedTaste, pendingLike: true });
            onSignIn();
            return;
        }
        if (checkingReaction) { await checkOpeningReaction(); return; }
        const wasLiked = liked.has(currentOpeningKey);
        const previousCount = current.likesCount;
        updateReactionError(currentReactionScope, () => undefined);
        setReactionReceipt(null);
        pendingOpeningLikesRef.current.add(currentOpeningKey);
        setPendingOpeningLikes(new Set(pendingOpeningLikesRef.current));
        setLiked(previous => {
            const next = new Set(previous);
            wasLiked ? next.delete(currentOpeningKey) : next.add(currentOpeningKey);
            return next;
        });
        setCards(previous => previous.map(card => {
            if (hookOpeningKey(card) !== currentOpeningKey) return card;
            const count = hookLikeCount(card.likesCount);
            return { ...card, likesCount: count === null ? card.likesCount : Math.max(0, count + (wasLiked ? -1 : 1)) };
        }));
        try {
            const updated = await api.toggleChapterLike(current.bookId, current.chapterId);
            const chapter = updated.chapters.find(item => item.id === current.chapterId);
            if (updated.id !== current.bookId || !chapter || typeof chapter.isLiked !== 'boolean' || chapter.isLiked === wasLiked) {
                throw new Error('The server could not confirm your reaction. Please retry.');
            }
            setCards(previous => previous.map(card => hookOpeningKey(card) === currentOpeningKey ? { ...card, likesCount: chapter.likesCount, liked: chapter.isLiked } : card));
            setLiked(previous => { const next = new Set(previous); chapter.isLiked ? next.add(currentOpeningKey) : next.delete(currentOpeningKey); return next; });
            if (activeOpeningReactionKey.current === currentOpeningKey) {
                setReactionReceipt({ openingKey: currentOpeningKey, liked: chapter.isLiked, removed: !chapter.isLiked });
            }
            const currentJourney = readHookFeedJourney(viewerId);
            if (currentJourney && hookOpeningKey(currentJourney.card) === currentOpeningKey) {
                journeyRef.current = writeHookFeedJourney({
                    card: { ...currentJourney.card, likesCount: chapter.likesCount, liked: chapter.isLiked },
                    taste: currentJourney.taste,
                    pendingLike: false,
                });
            }
        } catch (likeError) {
            setLiked(previous => {
                const next = new Set(previous);
                wasLiked ? next.add(currentOpeningKey) : next.delete(currentOpeningKey);
                return next;
            });
            setCards(previous => previous.map(card => hookOpeningKey(card) === currentOpeningKey
                ? { ...card, likesCount: previousCount }
                : card));
            updateReactionError(currentReactionScope, () => ({
                message: hookReactionUnconfirmed(likeError) ? hookReactionCheckMessage : (likeError as Error).message,
                needsCheck: hookReactionUnconfirmed(likeError),
            }));
        } finally {
            pendingOpeningLikesRef.current.delete(currentOpeningKey);
            setPendingOpeningLikes(new Set(pendingOpeningLikesRef.current));
        }
    };

    const catalog = useMemo(() => searchGenreCatalog(genres, taste, genreQuery, { foldLatinAccents: true, matchWordsInAnyOrder: true, identityKey: hookGenreKey, displayLabel: hookDisplayText }), [genres, taste, genreQuery]);
    const tasteLimitReached = taste.length >= MAX_FAVORITE_GENRES;
    const allGenreMatchesAtLimit = !!genreQuery.trim() && tasteLimitReached && catalog.length > 0 &&
        catalog.every(genre => !taste.some(value => hookGenreKey(value) === hookGenreKey(genre)));

    useEffect(() => {
        if (!editingTaste || !tasteDialog.current) return;
        const dialog = tasteDialog.current;
        dialog.showModal();
        if (focusTasteSearchOnOpen.current) tasteSearch.current?.focus({ preventScroll: true });
        const viewport = window.visualViewport;
        const fitVisibleViewport = () => {
            if (!viewport) return;
            dialog.style.setProperty('--wv-taste-viewport-height', `${Math.round(viewport.height)}px`);
            dialog.style.setProperty('--wv-taste-viewport-top', `${Math.max(0, Math.round(viewport.offsetTop))}px`);
        };
        fitVisibleViewport();
        viewport?.addEventListener('resize', fitVisibleViewport);
        viewport?.addEventListener('scroll', fitVisibleViewport);
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            viewport?.removeEventListener('resize', fitVisibleViewport);
            viewport?.removeEventListener('scroll', fitVisibleViewport);
            dialog.close();
            document.body.style.overflow = previousOverflow;
            const trigger = tasteReturnFocus.current;
            (trigger?.isConnected ? trigger : tasteTrigger.current)?.focus();
            tasteReturnFocus.current = null;
        };
    }, [editingTaste]);

    const beginTasteSettings = useCallback((trigger: HTMLButtonElement | null, keyboard: boolean) => {
        tasteReturnFocus.current = trigger;
        focusTasteSearchOnOpen.current = keyboard;
        setTaste(appliedTaste);
        setGenreQuery('');
        setGenrePasteTooLong(false);
        setGenreComposition(null);
        composingGenre.current = false;
        setTasteFailure(null);
        setEditingTaste(true);
    }, [appliedTaste]);
    const openTasteSettings = (event: React.MouseEvent<HTMLButtonElement>) =>
        beginTasteSettings(event.currentTarget, event.detail === 0);

    useEffect(() => {
        const tuneFromNavigation = () => beginTasteSettings(tasteTrigger.current, true);
        if (readHistoryState().wordWeftTuneHookFeed === true) {
            updateHistoryState({ wordWeftTuneHookFeed: undefined });
            flushHistoryState();
            tuneFromNavigation();
        }
        window.addEventListener('wordweft:tune-hook-feed', tuneFromNavigation);
        return () => window.removeEventListener('wordweft:tune-hook-feed', tuneFromNavigation);
    }, [beginTasteSettings]);

    const reshuffle = (event: React.MouseEvent<HTMLButtonElement>) => {
        feedRecoveryTrigger.current = event.detail === 0 ? event.currentTarget : null;
        try { localStorage.removeItem(seenKey); } catch { /* History still resets in this session. */ }
        setSeen([]);
        updateHistoryState({ wordWeftOpeningExpansion: undefined });
        journeyRef.current = null;
        clearHookFeedJourney();
        void loadFeed([], selectedTaste, null);
    };

    return (
        <div className="wv-support wv-hooks">
            <div className="wv-support-shell">
                <header className="wv-hook-header wv-pagehead">
                    <div><p className="wv-eyebrow">Hook Feed</p><h1>Find your next read.</h1><p className="wv-lead">Read a short opening, then open the story or move to the next one.</p></div>
                    <button type="button" ref={tasteTrigger} onClick={openTasteSettings} className="wv-button"><SlidersHorizontal size={17} /> Tune my feed</button>
                </header>
                {appliedTaste.length > 0 && <p role="status" className="wv-hint mb-3 [overflow-wrap:anywhere]">
                    <span className="font-semibold">Preferred genres:</span>{' '}
                    {appliedTaste.map((genre, position) => <React.Fragment key={genre}>{position > 0 && ', '}<bdi dir="auto">{hookDisplayText(genre) || genre}</bdi></React.Fragment>)}
                </p>}
                {editingTaste && <dialog ref={tasteDialog} className="wv-taste-dialog" aria-labelledby="taste-heading" role="dialog" aria-modal="true" onFocusCapture={event => {
                    const dialog = event.currentTarget;
                    const target = event.target;
                    const header = dialog.querySelector('.wv-taste-header');
                    if (!(target instanceof HTMLElement) || !header || header.contains(target) || getComputedStyle(header).position !== 'sticky') return;
                    requestAnimationFrame(() => {
                        if (!dialog.open || !target.isConnected || document.activeElement !== target) return;
                        const top = header.getBoundingClientRect().bottom + 4;
                        const bottom = dialog.getBoundingClientRect().bottom - 4;
                        const bounds = target.getBoundingClientRect();
                        if (top >= bottom) return;
                        const offset = bounds.top < top ? bounds.top - top
                            : bounds.bottom > bottom && bounds.height <= bottom - top ? bounds.bottom - bottom : 0;
                        if (offset) dialog.scrollBy({ top: offset, behavior: 'instant' });
                    });
                }} onCancel={event => { event.preventDefault(); if (!savingTaste) setEditingTaste(false); }} onClick={event => { if (!savingTaste && event.target === event.currentTarget) setEditingTaste(false); }}>
                    <section className="wv-taste-panel">
                        <div className="wv-taste-header"><div><p className="wv-eyebrow">Your reading taste</p><h2 id="taste-heading">Choose genres</h2><p>Pick up to eight. You can change these any time.</p></div><button type="button" disabled={savingTaste} onClick={() => setEditingTaste(false)} aria-label="Close taste settings" className="wv-icon-button"><X size={21} /></button></div>
                        <input ref={tasteSearch} type="search" dir="auto" disabled={savingTaste} className="ww-genre-search [&::-webkit-search-cancel-button]:appearance-none" aria-label="Search genres" placeholder="Find a genre" value={genreComposition ?? genreQuery} maxLength={HOOK_GENRE_QUERY_LIMIT}
                            aria-describedby={genrePasteTooLong ? "hook-genre-paste-limit" : undefined}
                            aria-keyshortcuts={genreQuery.trim() ? "Enter" : undefined}
                            onKeyDown={event => {
                                if (event.key === 'Escape' && (event.repeat || genrePasteTooLong || genreQuery) && !event.defaultPrevented
                                    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
                                    && !composingGenre.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                                    event.preventDefault();
                                    if (event.repeat) return;
                                    if (genrePasteTooLong) setGenrePasteTooLong(false);
                                    else setGenreQuery('');
                                    return;
                                }
                                if (event.key !== 'Enter' || !genreQuery.trim() || event.repeat || event.defaultPrevented
                                    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || composingGenre.current
                                    || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                                const result = tasteGenreResults.current?.querySelector<HTMLButtonElement>('button:not([disabled])')
                                    ?? emptyTasteGenreResults.current;
                                if (!result) return;
                                event.preventDefault();
                                result.focus({ preventScroll: true });
                                result.scrollIntoView({ block: 'center' });
                            }}
                            onPaste={event => {
                                const input = event.currentTarget;
                                const raw = event.clipboardData.getData('text/plain');
                                const text = raw.replace(/[\r\n]+/g, ' ');
                                const start = input.selectionStart ?? 0;
                                const end = input.selectionEnd ?? start;
                                if (input.value.length - (end - start) + text.length > HOOK_GENRE_QUERY_LIMIT) {
                                    event.preventDefault();
                                    setGenrePasteTooLong(true);
                                    requestAnimationFrame(() => {
                                        const dialog = tasteDialog.current;
                                        const warning = document.getElementById('hook-genre-paste-limit');
                                        if (!dialog?.open || !warning || document.activeElement !== input) return;
                                        const top = dialog.getBoundingClientRect().top + dialog.clientTop;
                                        const inputTop = input.getBoundingClientRect().top;
                                        const warningBottom = warning.getBoundingClientRect().bottom;
                                        const bottom = top + dialog.clientHeight;
                                        const shift = inputTop < top || warningBottom - inputTop > dialog.clientHeight - 8
                                            ? inputTop - top - 4 : Math.max(0, warningBottom - bottom + 4);
                                        if (shift) dialog.scrollBy({ top: shift, behavior: 'instant' });
                                    });
                                } else if (text !== raw) {
                                    event.preventDefault();
                                    input.setRangeText(text, start, end, 'end');
                                    setGenrePasteTooLong(false);
                                    if (composingGenre.current) setGenreComposition(input.value);
                                    else setGenreQuery(input.value);
                                }
                            }}
                            onCompositionStart={event => { composingGenre.current = true; setGenreComposition(event.currentTarget.value); }}
                            onCompositionEnd={event => { if (!composingGenre.current) { event.currentTarget.value = genreQuery; return; } composingGenre.current = false; setGenreQuery(event.currentTarget.value); setGenreComposition(null); }}
                            onChange={event => { setGenrePasteTooLong(false); if (composingGenre.current) setGenreComposition(event.currentTarget.value); else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = genreQuery; else setGenreQuery(event.currentTarget.value); }} />{genrePasteTooLong && <p id="hook-genre-paste-limit" role="status" className="wv-hint">Nothing was pasted. Genre search supports up to {HOOK_GENRE_QUERY_LIMIT.toLocaleString()} characters.</p>}{(genreComposition ?? genreQuery) && <button type="button" disabled={savingTaste} className="wv-button mt-2 min-h-11" onClick={event => {
                            composingGenre.current = false;
                            setGenreComposition(null);
                            setGenreQuery('');
                            setGenrePasteTooLong(false);
                            if (event.detail === 0) tasteSearch.current?.focus({ preventScroll: true });
                        }}>Clear genre search</button>}<div className="wv-taste-selected" role="group" aria-label="Selected genres">{taste.map((genre, index) => <button type="button" key={genre} disabled={savingTaste} onClick={event => {
                            if (event.detail === 0 && document.activeElement === event.currentTarget) removedTasteChip.current = { index, trigger: event.currentTarget };
                            setTaste(previous => toggleTasteGenre(previous, genre));
                        }} aria-label={`Remove ${hookDisplayText(genre) || genre}`}><bdi dir="auto">{hookDisplayText(genre) || genre}</bdi> <X size={13} /></button>)}</div><div className="wv-taste-genres" ref={tasteGenreResults}>{catalog.map(genre => { const selected = taste.some(value => hookGenreKey(value) === hookGenreKey(genre)); return <button type="button" key={genre} onClick={() => setTaste(previous => toggleTasteGenre(previous, genre))} aria-pressed={selected} disabled={savingTaste || (tasteLimitReached && !selected)} className="disabled:cursor-not-allowed disabled:opacity-60"><bdi dir="auto">{hookDisplayText(genre) || genre}</bdi></button>; })}</div>{genresPending && <p role="status">Loading the genre list…</p>}
                        {genresFailed && <div role="status" className="wv-error">
                            <p>The full genre list couldn’t be loaded. You can still use the genres shown here.</p>
                            {!genresPending && !!genreQuery.trim() && catalog.length === 0 && <p ref={emptyTasteGenreResults} role="status" tabIndex={-1} className="wv-hint shrink-0 rounded-sm focus-visible:outline focus-visible:outline-2">No matches in the genres loaded so far.</p>}
                            <button type="button" className="wv-button" disabled={savingTaste} onClick={event => {
                                if (event.detail === 0 && document.activeElement === event.currentTarget) tasteSearch.current?.focus();
                                setGenresAttempt(value => value + 1);
                            }}>Retry full genre list</button>
                        </div>}
                        {!genresPending && !genresFailed && genreQuery.trim() && catalog.length > 0 && <p role="status" className="wv-hint shrink-0">
                            {catalog.length.toLocaleString()} matching {catalog.length === 1 ? 'genre' : 'genres'}
                        </p>}
                        {allGenreMatchesAtLimit && <p ref={emptyTasteGenreResults} role="status" tabIndex={-1} className="wv-hint shrink-0 rounded-sm focus-visible:outline focus-visible:outline-2">Remove a selected genre to add a matching result.</p>}
                        {!genresPending && !genresFailed && catalog.length === 0 && <p ref={emptyTasteGenreResults} role="status" tabIndex={-1} className="rounded-sm [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2">{genres.length === 0 && taste.length === 0 ? "No genres are available to choose right now." : genreQuery.trim() ? <>No genres match <bdi dir="auto">“{genreQuery.trim()}”</bdi>. Try another name.</> : "No genres match. Try another name."}</p>}
                        {tasteError && <p id="hook-taste-save-error" className="wv-error !mt-2 shrink-0 [overflow-wrap:anywhere]" role="alert">{tasteError}</p>}
                        <div className="wv-taste-footer"><span role="status">{savingTaste && <span className="mb-1 block">Wait for your genres to save before making more changes.</span>}{taste.length.toLocaleString()} of {MAX_FAVORITE_GENRES.toLocaleString()} genres selected{tasteLimitReached && !allGenreMatchesAtLimit && <span className="mt-1 block">Remove a genre to add another.</span>}{clearingTaste && <span className="mt-1 block">Show openings without a genre preference.</span>}{!tasteChanged && !savingTaste && <span className="mt-1 block">No genre changes to save.</span>}</span><button type="button" disabled={!tasteChanged} aria-describedby={tasteError ? "hook-taste-save-error" : undefined} aria-disabled={savingTaste || undefined} aria-busy={savingTaste || undefined} onClick={() => void saveTaste()} className="wv-button wv-button-primary aria-disabled:cursor-wait aria-disabled:opacity-70">{savingTaste ? 'Saving…' : clearingTaste ? (currentUser ? 'Clear saved genres' : 'Use all genres') : currentUser ? 'Save my taste' : 'Use these genres'}</button></div>
                    </section>
                </dialog>}
                {alternativeAfterBack && !loading && !error && current && <p ref={alternativeNotice} tabIndex={-1} role="status" className="wv-hint mb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Your previous opening couldn’t be restored. Another opening is ready below.</p>}
                {error && <div role="alert" className="wv-error wv-hook-error"><span id="hook-load-error" dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{error}</span><div className="flex min-w-0 max-w-full flex-wrap gap-2 max-[185px]:w-full">
                    <button aria-describedby="hook-load-error" ref={retryOpeningButton} type="button" className="wv-button max-w-full max-[185px]:w-full max-[185px]:px-1" onClick={event => {
                        feedRecoveryTrigger.current = event.detail === 0 ? event.currentTarget : null;
                        void loadFeed();
                    }}>Try again</button>
                    <a href="/category" className="wv-button max-w-full [overflow-wrap:anywhere] max-[185px]:w-full max-[185px]:px-1">Browse stories instead</a>
                </div></div>}
                {partialRetry === 'no-additional-openings' && !loading && !error && current && <p ref={emptyPartialRetryReceipt} role="status" tabIndex={-1} className="wv-hint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">No additional openings loaded. You can keep reading this one.</p>}
                {feedIncomplete && !loading && !error && current && <div className="wv-hint">
                    <p role="status" id="hook-missing-openings-status">{partialRetry === 'pending' ? 'Retrying missing openings. You can keep reading this one.'
                        : partialRetry === 'failed' ? 'The missing openings still couldn’t load. Your current opening is still here.'
                        : 'Some openings couldn’t load. You can still read these.'}</p>
                    <button type="button" className="wv-button wv-button-plain" aria-disabled={partialRetry === 'pending' || undefined}
                        aria-busy={partialRetry === 'pending' || undefined} aria-describedby="hook-missing-openings-status"
                        onClick={event => void retryMissingOpenings(event.detail === 0 ? event.currentTarget : undefined)}>
                        {partialRetry === 'pending' ? 'Retrying missing openings…' : 'Retry missing openings'}
                    </button>
                </div>}
                <p role="status" aria-atomic="true" className="wv-hint mb-2">{!loading && !error && current ? `Opening ${(index + 1).toLocaleString()} of ${cards.length.toLocaleString()} loaded` : ''}</p>
                {loading ? <section className="wv-hook-loading" role="status"><p>{likingOpeningKey ? 'Saving your like on the selected opening…' : 'Loading openings…'}</p><div className="wv-hook-loading-lines" aria-hidden="true"><span /><span /><span /></div></section> : current ? <article className="wv-hook-card" ref={cardRef} tabIndex={0} onKeyDown={handleOpeningKey} aria-label={`${openingTitle}: opening preview`} aria-describedby="hook-keys" aria-keyshortcuts="ArrowLeft ArrowRight Enter">
                    <div className="wv-hook-art">{current.coverUrl ? <ResilientImage src={current.coverUrl} alt={`Cover of ${openingTitle}`} fallbackLabel={openingTitle} fallbackMessage="Cover unavailable" variant="cover" className="wv-hook-cover" loading="eager" /> : <div className="wv-hook-art-empty"><BookOpen size={44} aria-hidden="true" /><span>Cover unavailable</span></div>}</div>
                    <div className="wv-hook-reading">
                        <div className="wv-hook-identity"><div className="wv-hook-meta"><span dir="auto">{openingChapterTitle}</span><span>{openingReadingTime}</span></div>
                        <h2 ref={openingHeading} dir="auto">{openingTitle}</h2>{openingAuthor && openingAuthorId
                            ? <a className="wv-hook-author" ref={openAuthorLink} href={`/author/${encodeURIComponent(openingAuthorId)}`} onClick={event => {
                                if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                saveOpeningReturn(event.detail === 0 && document.activeElement === event.currentTarget ? 'author' : undefined);
                            }}>by <bdi dir="auto">{openingAuthor}</bdi></a>
                            : <span className="wv-hook-author">{openingAuthor ? <>by <bdi dir="auto">{openingAuthor}</bdi></> : 'Author unavailable'}</span>}</div>
                        {matchedOpeningGenres.length > 0 && <p className="wv-hook-match">Matched to {matchedOpeningGenres.map((genre, index) => <React.Fragment key={genre}>{index > 0 && ' + '}<bdi dir="auto">{genre}</bdi></React.Fragment>)}</p>}
                        {openingExcerpt
                            ? <HookExcerpt key={currentOpeningKey} text={openingExcerpt} restoredExpansion={restoreExpanded} rememberExpansion={rememberExpansion} />
                            : <div className="wv-hook-excerpt-wrap"><p className="wv-hint">Opening preview unavailable</p></div>}
                        <div className="wv-hook-bottom"><div className="wv-hook-tags"><div>{previewOpeningGenres.map(genre => <span key={genre}><bdi dir="auto">{genre}</bdi></span>)}</div><button ref={openingReactionButton} type="button" aria-disabled={currentLikePending || undefined} aria-busy={currentLikePending} aria-describedby={currentReactionError ? "hook-opening-reaction-error" : undefined} onClick={() => void toggleLike()} className={`wv-hook-like ${liked.has(currentOpeningKey) ? 'is-liked' : ''}`} aria-pressed={currentUser && !checkingReaction ? liked.has(currentOpeningKey) : undefined} aria-label={!currentUser ? 'Sign in to like this opening' : checkingReaction ? 'Check this opening’s reaction' : liked.has(currentOpeningKey) ? 'Unlike this opening' : 'Like this opening'} aria-description={checkingReaction ? undefined : openingLikeCount === null ? 'Like total unavailable' : `${openingLikeCount} ${numericOpeningLikeCount === 1 ? 'like' : 'likes'}`}><Heart size={17} fill={liked.has(currentOpeningKey) ? 'currentColor' : 'none'} /> {currentUser ? checkingReaction ? currentLikePending ? 'Checking…' : 'Check reaction' : openingLikeCount ?? (liked.has(currentOpeningKey) ? 'Liked' : 'Like') : 'Sign in to like'}{currentLikePending && !checkingReaction && <span>Saving…</span>}</button></div>
                            {currentReactionError && <p id="hook-opening-reaction-error" className="wv-error wv-hook-reaction-error [overflow-wrap:anywhere]" role="alert" dir="auto">{currentReactionError.message}</p>}
                            <p id="hook-opening-reaction-receipt" role="status" aria-atomic="true" className={currentReactionReceipt ? 'wv-hint' : 'm-0'}>{currentReactionReceipt ? currentReactionReceipt.liked ? 'Your like is saved.' : currentReactionReceipt.removed ? 'Your like was removed.' : 'This opening isn’t liked.' : null}</p>
                            <div className="wv-hook-actions"><button type="button" onClick={event => {
                                if (event.detail === 0 && document.activeElement === event.currentTarget) restoreOpeningFocus.current = event.currentTarget;
                                advance();
                            }} className="wv-button"><X size={16} /> Not for me</button><a ref={openStoryLink} href={`/book/${encodeURIComponent(current.bookId)}`} aria-label={`Open story: ${openingTitle}`} onClick={event => {
                                if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                                    saveOpeningReturn(event.detail === 0 && document.activeElement === event.currentTarget ? 'link' : undefined);
                                    rememberSeen(current.bookId);
                                }
                            }} className="wv-button wv-button-primary">Open story <ArrowRight size={18} /></a></div><p id="hook-keys" className="wv-hook-keyboard">When the opening is focused: ← skip · → or Enter opens the story</p>
                        </div>
                    </div>
                </article> : !error ? <section className="wv-empty wv-hook-empty">
                    {seen.length > 0 && !feedIncomplete && !selectedTaste.length ? <RotateCcw size={30} aria-hidden="true" /> : <BookOpen size={30} aria-hidden="true" />}
                    <h2 ref={emptyOpeningsHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{feedIncomplete ? 'New openings couldn’t be loaded.' : seen.length > 0 ? 'No more openings for now.' : 'No openings are available right now.'}</h2>
                    <p id={feedIncomplete ? 'hook-empty-incomplete-notice' : undefined}>{feedIncomplete ? 'Some openings couldn’t be shown. Try again without clearing your recent history.'
                        : seen.length > 0 && selectedTaste.length > 0 ? 'Reshuffle to revisit openings. Your genre preferences affect their order, not which openings are available.'
                        : seen.length > 0 ? 'Reshuffle to revisit openings you’ve already seen. Choosing genres changes their order, not which openings are available.' : 'You can still explore the story catalogue.'}</p>
                    <div className="wv-actions">
                        {feedIncomplete && <button type="button" className="wv-button wv-button-primary" aria-describedby="hook-empty-incomplete-notice" onClick={event => {
                            feedRecoveryTrigger.current = event.detail === 0 ? event.currentTarget : null;
                            void loadFeed();
                        }}>Retry missing openings</button>}
                        {!feedIncomplete && seen.length > 0 && <button type="button" onClick={reshuffle} className="wv-button wv-button-primary">Reshuffle openings <RotateCcw size={16} aria-hidden="true" /></button>}
                        {(selectedTaste.length > 0 || (!feedIncomplete && seen.length > 0)) && <button type="button" onClick={openTasteSettings} className="wv-button">Change genres <SlidersHorizontal size={16} aria-hidden="true" /></button>}
                        <a href="/category" className="wv-button">Browse stories</a>
                    </div>
                </section> : null}
            </div><Footer />
        </div>
    );
};
