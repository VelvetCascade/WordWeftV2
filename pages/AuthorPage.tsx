import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { CalendarDays as CalendarIcon, MapPin as MapPinIcon, Link as LinkIcon, Feather as QuillIcon, Search } from 'lucide-react';
import '../styles/account-v2.css';

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { Author, Book, User } from '../types';
import { knownCommunityBadges } from '../utils/community';
import { CommunityFeed } from '../components/community/CommunityFeed';
import { CommunitySession } from '../components/community/CommunityShared';
import { BookCard } from '../components/BookCard';
import { Footer } from '../components/Footer';
import { UserGroupIcon, PlusIcon, CheckCircleIcon, BookOpenIcon, StarIcon, EyeIcon, HeartIcon, TwitterIcon, InstagramIcon, ThreadsIcon, ClockIcon, TrophyIcon, DocumentPlusIcon, ChatBubbleLeftIcon, ShareIcon } from '../components/icons/Icons';
import { ConnectionsModal } from '../components/ConnectionsModal';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { ShareModal } from '../components/ShareModal';
import { AuthorShareModal } from '../components/AuthorShareModal';
import { ReportModal } from '../components/ReportModal';
import { ReturnNavigation } from '../components/ReturnNavigation';
import { applyAuthorMetadata } from '../utils/entityMetadata';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';
import { authorPath, isPublicBook, parseRoute, plainText, publicChapters } from '../seo/metadata.mjs';
import { authorRating, countLabel, profileSocialLink, profileWebsiteLink, summarizeStoryCount } from '../utils/profilePresentation';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { formatAuthorBio } from '../utils/authorBio';
import { ResilientImage } from '../components/ResilientImage';

// ── Helper Components ──

const StatPill: React.FC<{ icon: React.ReactNode; value: string | number; label: string }> = ({ icon, value, label }) => (
    <div className="flex flex-col items-center px-5 py-4 bg-white/60 dark:bg-dark-surface-alt/60 backdrop-blur-sm rounded-2xl border border-gray-100 dark:border-dark-border">
        <div className="text-accent mb-1.5">{icon}</div>
        <span className="font-sans font-extrabold text-xl text-text-rich dark:text-dark-text-rich tracking-tight">{value}</span>
        <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider mt-0.5">{label}</span>
    </div>
);

const isReadingMetric = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;
const publicReadingNumber = (value: unknown, whole = true) => {
    const n = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    return isReadingMetric(n) && n <= Number.MAX_SAFE_INTEGER && (!whole || Number.isSafeInteger(n)) ? n : undefined;
};
const formatReadingCount = (value: unknown) =>
    isReadingMetric(value) && Number.isSafeInteger(value) ? value.toLocaleString() : 'Unavailable';

const formatReadingTime = (rawMinutes: unknown, wordsRead?: number) => {
    if (!isReadingMetric(rawMinutes) || rawMinutes > Number.MAX_SAFE_INTEGER) return 'Unavailable';
    // Public stats round down to whole minutes at 250 words per minute.
    const roundedBelowOne = rawMinutes === 0 && wordsRead !== undefined && wordsRead > 0 && wordsRead < 250;
    if (roundedBelowOne || (rawMinutes > 0 && rawMinutes < 1)) return 'Less than 1 min';
    const minutes = Math.floor(rawMinutes);
    if (!minutes) return "0m";
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return hours > 0 ? `${hours.toLocaleString()}h ${mins.toLocaleString()}m` : `${mins.toLocaleString()}m`;
};

const formatJoinDate = (dateStr?: string) => {
    if (typeof dateStr !== 'string' || !dateStr.trim()) return null;
    const normalized = dateStr.trim();
    if (/^\d+$/u.test(normalized)) return null;
    let date = new Date(normalized);
    let calendarValue = /^\d{4}-\d{2}$/u.test(normalized);
    const calendarDay = normalized.match(/^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/u)?.[0];
    if (calendarDay) {
        const parsedDay = new Date(`${calendarDay}T00:00:00.000Z`);
        if (!Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== calendarDay) return null;
        // Without a time zone, keep the recorded calendar day instead of converting the visitor's local midnight.
        calendarValue = /^\d{4}-\d{2}-\d{2}(?:[Tt ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)?$/u.test(normalized);
        if (calendarValue) date = parsedDay;
    }
    const now = new Date();
    const latest = calendarValue
        ? Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
        : now.getTime() + 60_000;
    if (!Number.isFinite(date.getTime()) || date.getTime() > latest) return null;
    return { label: date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', timeZone: 'UTC' }), month: date.toISOString().slice(0, 7) };
};

const explicitlyPrivateShelf = (visibility: unknown) =>
    typeof visibility === 'string' && visibility.trim().toUpperCase() === 'PRIVATE';

// ── Main Component ──

export const AuthorPage: React.FC<{ authorId: string; currentUser?: User | null; onFollowingChange?: (targetId: string, following: boolean, priorConfirmed?: boolean) => void; onSignIn?: () => void }> = ({ authorId, currentUser = null, onFollowingChange, onSignIn = () => { window.location.hash = '/auth'; } }) => {
    const { trackEvent } = useAnalytics();
    const [author, setAuthor] = useState<Author | null>(null);
    const [shelfRefresh, setShelfRefresh] = useState<{ authorId: string; shelfId: string; failed: boolean } | null>(null);
    const shelfRefreshRequest = useRef<symbol | null>(null);
    const [removedShelfNotice, setRemovedShelfNotice] = useState<{ authorId: string; name: string } | null>(null);
    const removedShelfReceipt = useRef<HTMLParagraphElement>(null);
    const missingSharedShelfHeading = useRef<HTMLHeadingElement>(null);
    const [sharedShelfFragment, setSharedShelfFragment] = useState(() => typeof window === 'undefined' ? '' : window.location.hash.slice(1));
    useEffect(() => {
        const updateFragment = () => setSharedShelfFragment(window.location.hash.slice(1));
        updateFragment();
        window.addEventListener('hashchange', updateFragment);
        return () => window.removeEventListener('hashchange', updateFragment);
    }, [authorId]);
    const focusRemovedShelfFor = useRef<string | null>(null);
    const recoverShelfFocus = useRef<{ authorId: string; headingId: string; trigger: HTMLButtonElement } | null>(null);
    useLayoutEffect(() => {
        const requested = recoverShelfFocus.current;
        if (!requested || shelfRefresh) return;
        recoverShelfFocus.current = null;
        if (requested.authorId !== authorId || (document.activeElement !== document.body && document.activeElement !== requested.trigger)) return;
        const heading = document.getElementById(requested.headingId);
        if (!heading) return;
        heading.focus({ preventScroll: true });
        const bounds = heading.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (bounds.top < 96 || bounds.bottom > height - 68) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [author, authorId, shelfRefresh]);
    useLayoutEffect(() => {
        if (removedShelfNotice?.authorId !== authorId || focusRemovedShelfFor.current !== authorId) return;
        focusRemovedShelfFor.current = null;
        if (document.activeElement !== document.body) return;
        const receipt = removedShelfReceipt.current;
        if (!receipt) return;
        receipt.focus({ preventScroll: true });
        receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [authorId, removedShelfNotice]);
    const [missingShelfStory, setMissingShelfStory] = useState<{ authorId: string; headingId: string; href: string } | null>(null);
    useEffect(() => () => { shelfRefreshRequest.current = null; }, [authorId]);
    const refreshPublicShelf = async (shelfId: string, trigger: HTMLButtonElement) => {
        if (shelfRefreshRequest.current) return;
        const request = Symbol();
        shelfRefreshRequest.current = request;
        setRemovedShelfNotice(null);
        focusRemovedShelfFor.current = null;
        setShelfRefresh({ authorId, shelfId, failed: false });
        try {
            const refreshed = await api.getAuthorById(authorId);
            if (shelfRefreshRequest.current !== request) return;
            if (!refreshed || refreshed.id !== authorId || !Array.isArray(refreshed.publicShelves)) throw new Error('Shelf list unavailable');
            const matchingShelves = refreshed.publicShelves.filter(shelf => shelf.id === shelfId);
            const noLongerPublic = matchingShelves.some(shelf => explicitlyPrivateShelf(shelf.visibility));
            const replacement = noLongerPublic ? undefined : matchingShelves[0];
            if (!replacement) {
                if (!noLongerPublic && !refreshed.publicShelfListComplete) throw new Error('Shelf list incomplete');
                const removed = author?.publicShelves?.find(shelf => shelf.id === shelfId);
                if (document.activeElement === trigger) focusRemovedShelfFor.current = authorId;
                setRemovedShelfNotice({ authorId, name: publicShelfLabel(removed?.name) });
            }
            const readable = (book: Book) => book && typeof book.id === 'string' && book.id.trim()
                && (book.publicationStatus === 'published' || book.publicationStatus === 'draft');
            const incomplete = replacement?.books.some(book => !readable(book));
            if (replacement?.booksUnavailable || (incomplete && !replacement?.books.some(readable))) {
                throw new Error('Shelf still unavailable');
            }
            if (replacement && !incomplete && document.activeElement === trigger) {
                recoverShelfFocus.current = { authorId, headingId: publicShelfHeadingId(shelfId), trigger };
            }
            setAuthor(previous => previous?.id === authorId ? { ...previous, publicShelves: previous.publicShelves
                ?.flatMap(shelf => {
                    if (shelf.id !== shelfId) return [shelf];
                    if (!replacement) return [];
                    if (!incomplete) return [replacement];
                    const refreshedIds = new Set(replacement.books.map(book => book?.id));
                    // Partial results can recover stories without proving that other stories are gone.
                    // Any returned record still wins, including an explicit change to draft.
                    return [{ ...replacement, books: [...replacement.books,
                        ...shelf.books.filter(book => readable(book) && !refreshedIds.has(book.id))] }];
                }) } : previous);
            setShelfRefresh(null);
        } catch {
            if (shelfRefreshRequest.current === request) setShelfRefresh({ authorId, shelfId, failed: true });
        } finally {
            if (shelfRefreshRequest.current === request) shelfRefreshRequest.current = null;
        }
    };
    const [authorBooks, setAuthorBooks] = useState<Book[]>([]);
    const [booksLoading, setBooksLoading] = useState(true);
    const [booksLoadError, setBooksLoadError] = useState(false);
    const [bookListIncomplete, setBookListIncomplete] = useState(false);
    const [partialBooksLoading, setPartialBooksLoading] = useState(false);
    const [partialBooksFailed, setPartialBooksFailed] = useState(false);
    const [partialBooksStillIncomplete, setPartialBooksStillIncomplete] = useState(false);
    const partialBooksRetry = useRef<{ authorId: string; trigger?: HTMLButtonElement } | null>(null);
    const partialBooksRetryButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const button = partialBooksRetryButton.current;
        if (button && (partialBooksLoading || partialBooksStillIncomplete || partialBooksFailed)) {
            revealPlanningFieldFeedback(button, 'author-incomplete-stories');
        }
    }, [partialBooksLoading, partialBooksStillIncomplete, partialBooksFailed]);
    const [booksLoadAttempt, setBooksLoadAttempt] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const retryProfileFocus = useRef<{ authorId: string; trigger: HTMLButtonElement } | null>(null);
    const retryProfileButton = useRef<HTMLButtonElement>(null);
    const authorResultHeading = useRef<HTMLHeadingElement>(null);
    const [isFollowLoading, setIsFollowLoading] = useState(false);
    const followScope = JSON.stringify([authorId, currentUser?.id ?? null]);
    const [isFollowStatusChecking, setIsFollowStatusChecking] = useState(false);
    const [followNeedsCheck, setFollowNeedsCheck] = useState(false);
    const authorFollowButton = useRef<HTMLButtonElement>(null);
    const followStatusRequest = useRef<string | null>(null);
    const followMutation = useRef<string | null>(null);
    const currentFollowScope = useRef(followScope);
    currentFollowScope.current = followScope;
    const [followError, setFollowError] = useState('');
    const [followReceipt, setFollowReceipt] = useState<'followed' | 'unfollowed' | 'confirmed-following' | 'confirmed-not-following' | null>(null);
    useLayoutEffect(() => {
        const button = authorFollowButton.current;
        if (!isFollowLoading && button && (followReceipt === 'followed' || followReceipt === 'unfollowed')) {
            revealPlanningFieldFeedback(button, 'author-follow-receipt');
        }
    }, [followReceipt, isFollowLoading]);
    const followRecoveryButton = useRef<HTMLButtonElement>(null);
    const pendingFollowRecovery = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (isFollowLoading || pendingFollowRecovery.current !== followScope) return;
        pendingFollowRecovery.current = null;
        const check = followRecoveryButton.current;
        if (!followNeedsCheck || !check || document.activeElement !== authorFollowButton.current) return;
        check.focus({ preventScroll: true });
        revealPlanningFieldFeedback(check, 'author-follow-error');
    }, [followNeedsCheck, followScope, isFollowLoading]);
    const resumedPublicConnectionVisit = useRef<{ targetId: string; query: string; keyboard: boolean } | undefined>(undefined);
    const [connectionModalType, setConnectionModalType] = useState<'followers' | 'following' | null>(() => {
        if (!isCurrentHistoryTraversal()) return null;
        const saved = readHistoryState().wordWeftPublicAuthorConnections;
        if (saved?.authorId !== authorId || saved.viewerId !== (currentUser?.id ?? null)
            || (saved.list !== 'followers' && saved.list !== 'following')) return null;
        const visit = saved.visit;
        if (visit && typeof visit.targetId === 'string' && typeof visit.query === 'string' && typeof visit.keyboard === 'boolean') {
            resumedPublicConnectionVisit.current = visit;
        }
        return saved.list;
    });
    const [activeTab, setActiveTab] = useState<'published' | 'about' | 'posts'>(() => {
        const saved = readHistoryState()?.wordWeftAuthor;
        return saved?.authorId === authorId && ['published', 'about', 'posts'].includes(saved.tab) ? saved.tab : 'published';
    });
    const favoriteGenreList = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (isLoading || author?.id !== authorId || activeTab !== 'about' || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftAuthorGenreReturn;
        if (!saved || saved.authorId !== authorId || saved.viewerId !== (currentUser?.id ?? null)
            || !state.wordWeftEntryId || saved.entryId !== state.wordWeftEntryId || typeof saved.href !== 'string') return;
        const frame = requestAnimationFrame(() => {
            if (!isCurrentHistoryTraversal() || readHistoryState().wordWeftEntryId !== saved.entryId) return;
            updateHistoryState({ wordWeftAuthorGenreReturn: undefined });
            if (document.activeElement !== document.body) return;
            const target = Array.from(favoriteGenreList.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
                .find(link => link.getAttribute('href') === saved.href);
            if (!target) return;
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, author, authorId, currentUser?.id, isLoading]);
    const [focusedTab, setFocusedTab] = useState<typeof activeTab | null>(null);
    const [stackAuthorTabs, setStackAuthorTabs] = useState(false);
    const authorTablist = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const list = authorTablist.current;
        const tab = document.activeElement;
        if (!list || !(tab instanceof HTMLButtonElement) || !list.contains(tab) || !tab.matches('[role="tab"]:focus-visible')) return;
        const frame = requestAnimationFrame(() => {
            if (document.activeElement !== tab || !tab.isConnected) return;
            const viewport = window.visualViewport;
            const viewportTop = viewport?.offsetTop ?? 0;
            const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
            const header = document.querySelector('.v2-nav-wrap');
            const dock = document.querySelector('.v2-bottom-nav');
            const top = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? viewportTop) + 8;
            const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 8;
            const bounds = tab.getBoundingClientRect();
            const y = bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
            if (y) window.scrollBy({ top: y, behavior: 'instant' });
            if (list.scrollWidth > list.clientWidth) {
                const frame = list.getBoundingClientRect();
                const x = bounds.left < frame.left ? bounds.left - frame.left : Math.max(0, bounds.right - frame.right);
                if (x) list.scrollBy({ left: x, behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, focusedTab, stackAuthorTabs, authorBooks, booksLoading]);
    useEffect(() => {
        const layout = window.matchMedia('(max-width: 210px)');
        const syncLayout = () => setStackAuthorTabs(layout.matches);
        syncLayout();
        layout.addEventListener('change', syncLayout);
        return () => layout.removeEventListener('change', syncLayout);
    }, []);
    const retryStoriesFocus = useRef<{ authorId: string; trigger: HTMLButtonElement } | null>(null);
    const retryStoriesButton = useRef<HTMLButtonElement>(null);
    const publishedPanel = useRef<HTMLDivElement>(null);
    const storiesLoadingStatus = useRef<HTMLParagraphElement>(null);
    useEffect(() => {
        const retry = retryStoriesFocus.current;
        if (!retry) return;
        if (booksLoading) {
            if (retry.authorId === authorId && (document.activeElement === retry.trigger || document.activeElement === document.body)) {
                storiesLoadingStatus.current?.focus({ preventScroll: true });
                storiesLoadingStatus.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
            return;
        }
        retryStoriesFocus.current = null;
        if (retry.authorId !== authorId || !publishedPanel.current) return;
        if (document.activeElement !== retry.trigger && document.activeElement !== document.body) return;
        (booksLoadError ? retryStoriesButton.current : publishedPanel.current)?.focus();
    }, [authorId, booksLoadError, booksLoading]);

    const [isShareOpen, setIsShareOpen] = useState(false);
    const [isReportOpen, setIsReportOpen] = useState(false);
    const page = parseRoute(window.location.pathname + window.location.search).page || 1;
    const pageSize = 24;
    // Keep anonymous portfolios aligned with the public renderer's visibility and ordering.
    // Authenticated readers retain stories allowed by their existing account preferences.
    const listedBooks = useMemo(() => {
        const seen = new Set<string>();
        return authorBooks.filter(book => {
            if (book?.publicationStatus !== 'published' || typeof book.id !== 'string' || !book.id.trim() || seen.has(book.id)
                || (!currentUser && (!isPublicBook(book) || publicChapters(book).length === 0))) return false;
            seen.add(book.id);
            return true;
        }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    }, [authorBooks, currentUser]);
    const pageBooks = useMemo(() => listedBooks.slice((page - 1) * pageSize, page * pageSize), [listedBooks, page]);
    const hasNextPage = listedBooks.length > page * pageSize;

    const publishedPageHeading = useRef<HTMLHeadingElement>(null);
    const communityPostsHeading = useRef<HTMLHeadingElement>(null);
    const communityJump = useRef<{ keyboard: boolean } | null>(null);
    useLayoutEffect(() => {
        const jump = communityJump.current;
        const heading = communityPostsHeading.current;
        if (!jump || activeTab !== 'posts' || !heading) return;
        communityJump.current = null;
        if (jump.keyboard) heading.focus({ preventScroll: true });
        const rect = heading.getBoundingClientRect();
        window.scrollBy({ top: (rect.top + rect.bottom - window.innerHeight) / 2, behavior: 'instant' });
    }, [activeTab]);
    const paginationTrigger = useRef<HTMLAnchorElement | null>(null);
    const publishedStoryGrid = useRef<HTMLDivElement>(null);
    const [missingReturnedStory, setMissingReturnedStory] = useState<{ authorId: string; page: number; href: string } | null>(null);
    const showMissingPublishedStory = missingReturnedStory?.authorId === authorId && missingReturnedStory.page === page
        && !booksLoading && !booksLoadError
        && !pageBooks.some(book => `/book/${encodeURIComponent(book.id)}` === missingReturnedStory.href);
    const rememberPublishedStory = (event: React.MouseEvent<HTMLDivElement>, shelfHeadingId?: string) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
            event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('a[href^="/book/"]');
        const href = link?.getAttribute('href');
        const entryId = readHistoryState().wordWeftEntryId;
        if (!link || !href || !entryId) return;
        const keyboard = event.detail === 0 && document.activeElement === link;
        updateHistoryState({ wordWeftAuthorStoryReturn: { authorId, entryId, page, href, titleLink: !!link.closest('h3'), shelfHeadingId, keyboard } });
        flushHistoryState();
    };
    useEffect(() => {
        if (isLoading || activeTab !== 'published' || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftAuthorStoryReturn;
        if (!saved || saved.authorId !== authorId || saved.entryId !== state.wordWeftEntryId || saved.page !== page) return;
        const fromShelf = typeof saved.shelfHeadingId === 'string' && saved.shelfHeadingId.startsWith('author-shelf-');
        if (!fromShelf && (booksLoading || booksLoadError)) return;
        const candidate = fromShelf ? document.getElementById(saved.shelfHeadingId) : null;
        const shelfHeading = candidate?.closest('section[aria-label="Public shelves"]') ? candidate : null;
        const storyScope = fromShelf ? shelfHeading?.parentElement : publishedStoryGrid.current;
        const links = Array.from(storyScope?.querySelectorAll<HTMLAnchorElement>('a[href^="/book/"]') ?? []);
        const target = links.find(link => link.getAttribute('href') === saved.href && !!link.closest('h3') === saved.titleLink);
        const destination = target ?? shelfHeading ?? publishedPageHeading.current ?? authorResultHeading.current;
        if (!destination) return;
        const frame = requestAnimationFrame(() => {
            if (!destination.isConnected) return;
            updateHistoryState({ wordWeftAuthorStoryReturn: undefined });
            const keyboard = saved.keyboard !== false;
            if (!keyboard && !target) return;
            if (!target && !fromShelf && typeof saved.href === 'string') setMissingReturnedStory({ authorId, page, href: saved.href });
            if (!target && fromShelf && shelfHeading && typeof saved.href === 'string') {
                setMissingShelfStory({ authorId, headingId: shelfHeading.id, href: saved.href });
            }
            const active = document.activeElement;
            if (active !== document.body && active?.id !== 'main-content' && active !== authorResultHeading.current) return;
            if (keyboard) destination.focus({ preventScroll: true });
            const bounds = destination.getBoundingClientRect();
            if (bounds.top < 70 || bounds.bottom > window.innerHeight - 80) destination.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, authorId, booksLoadError, booksLoading, isLoading, page, pageBooks]);

    const onStoryPage = (event: React.MouseEvent<HTMLAnchorElement>, destinationPage: number) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
            event.metaKey || event.shiftKey) return;
        const destination = event.currentTarget.getAttribute('href');
        if (!destination) return;
        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
        event.preventDefault();
        paginationTrigger.current = event.currentTarget;
        navigatePath(destination, false, () => {
            const entryId = readHistoryState().wordWeftEntryId;
            if (entryId) updateHistoryState({ wordWeftAuthorPageFocus: { authorId, entryId, page: destinationPage, keyboard } });
        });
    };
    useEffect(() => {
        if (isLoading || booksLoading || activeTab !== 'published') return;
        const state = readHistoryState();
        const destination = state.wordWeftAuthorPageFocus;
        if (!destination || destination.authorId !== authorId || destination.page !== page ||
            destination.entryId !== state.wordWeftEntryId) return;
        const target = publishedPageHeading.current ?? publishedPanel.current;
        if (!target) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftAuthorPageFocus: null });
            if (!target.isConnected || (document.activeElement !== document.body &&
                document.activeElement !== authorResultHeading.current && document.activeElement !== paginationTrigger.current)) return;
            if (destination.keyboard !== false) target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, authorId, booksLoading, isLoading, page]);

    useEffect(() => {
        let active = true;
        setIsLoading(true);
        setLoadError(null);
        api.getAuthorById(authorId).then(fetchedAuthor => {
            if (!active) return;
            if (fetchedAuthor && fetchedAuthor.id !== authorId) throw new Error('The wrong profile was returned. Please try again.');
            setAuthor(fetchedAuthor);
        }).catch((error) => {
            if (!active) return;
            setAuthor(null);
            setLoadError(error instanceof Error ? error.message : 'This author profile could not be loaded.');
        }).finally(() => { if (active) setIsLoading(false); });
        return () => { active = false; };
    }, [authorId, loadAttempt]);

    useEffect(() => {
        const retry = retryProfileFocus.current;
        if (isLoading || !retry) return;
        retryProfileFocus.current = null;
        if (retry.authorId !== authorId || (document.activeElement !== retry.trigger && document.activeElement !== document.body)) return;
        const target = loadError ? retryProfileButton.current : authorResultHeading.current;
        if (!loadError) target?.setAttribute('data-profile-retry-focus', 'true');
        target?.focus();
    }, [authorId, isLoading, loadError]);

    useEffect(() => {
        let active = true;
        const retry = partialBooksRetry.current;
        partialBooksRetry.current = null;
        const preserveStories = retry?.authorId === authorId;
        setPartialBooksFailed(false);
        setPartialBooksStillIncomplete(false);
        if (preserveStories) setPartialBooksLoading(true);
        else {
            setPartialBooksLoading(false);
            setBooksLoading(true);
            setBooksLoadError(false);
            setBookListIncomplete(false);
            setAuthorBooks([]);
        }
        api.getBooksByAuthor(authorId).then(items => {
            if (!active) return;
            const readable = items.filter(book => book && typeof book.id === 'string' && book.id.trim());
            if (items.length && !readable.length) throw new Error('No published story records could be read.');
            const incomplete = readable.length < items.length
                || readable.some(book => book.publicationStatus !== 'published' && book.publicationStatus !== 'draft');
            setBookListIncomplete(incomplete);
            setPartialBooksStillIncomplete(preserveStories && incomplete);
            setAuthorBooks(previous => {
                if (!preserveStories || !incomplete) return readable;
                // A partial response cannot establish that omitted stories are gone.
                // Updated records still override old ones, including visibility changes.
                const combined = new Map(previous.map(book => [book.id, book]));
                for (const book of readable) combined.set(book.id, book);
                return [...combined.values()];
            });
            if (preserveStories && !incomplete && document.activeElement === retry?.trigger) {
                const heading = publishedPageHeading.current;
                heading?.focus({ preventScroll: true });
                requestAnimationFrame(() => {
                    if (!heading?.isConnected || document.activeElement !== heading) return;
                    const bounds = heading.getBoundingClientRect();
                    const height = window.visualViewport?.height ?? window.innerHeight;
                    if (bounds.top < 96 || bounds.bottom > height - 68) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
                });
            }
        }).catch(() => {
            if (!active) return;
            if (preserveStories) setPartialBooksFailed(true);
            else setBooksLoadError(true);
        }).finally(() => {
            if (!active) return;
            if (preserveStories) setPartialBooksLoading(false);
            else setBooksLoading(false);
        });
        return () => { active = false; };
    }, [authorId, booksLoadAttempt]);

    useEffect(() => {
        if (author) applyAuthorMetadata(author, pageBooks);
    }, [author, pageBooks, page]);

    useEffect(() => {
        const saved = readHistoryState()?.wordWeftAuthor;
        setActiveTab(saved?.authorId === authorId && ['published', 'about', 'posts'].includes(saved.tab) ? saved.tab : 'published');
    }, [authorId, page]);
    useEffect(() => {
        if (!window.location.pathname.startsWith(`/author/${encodeURIComponent(authorId)}`)) return;
        updateHistoryState({ wordWeftAuthor: { authorId, tab: activeTab } });
    }, [authorId, activeTab]);

    useEffect(() => {
        setIsFollowLoading(false);
        setIsFollowStatusChecking(false);
        followStatusRequest.current = null;
        followMutation.current = null;
        setIsFollowStatusChecking(false);
        setFollowNeedsCheck(false);
        setFollowError('');
        setFollowReceipt(null);
    }, [followScope]);

    const checkFollowStatus = async (trigger: HTMLButtonElement, keyboard: boolean) => {
        if (!author || !currentUser || isFollowLoading || followStatusRequest.current) return;
        followStatusRequest.current = followScope;
        setIsFollowStatusChecking(true);
        try {
            const [following, profile] = await Promise.all([
                api.getUserFollowing(currentUser.id),
                api.getAuthorById(author.id, true).catch(() => null),
            ]);
            if (currentFollowScope.current !== followScope) return;
            if (!Array.isArray(following) || following.some(profile => !profile || typeof profile.id !== 'string' || !profile.id.trim())) {
                throw new Error('Could not confirm the Following list.');
            }
            const confirmed = following.some(profile => profile.id.trim() === author.id);
            // The list confirms this reader's choice, not how many other
            // people currently follow the author.
            const followersCount = profile?.id === author.id && profile.isFollowing === confirmed ? profile.followersCount : undefined;
            setAuthor(current => current?.id === author.id ? { ...current, isFollowing: confirmed, followersCount } : current);
            setFollowReceipt(confirmed ? 'confirmed-following' : 'confirmed-not-following');
            setFollowNeedsCheck(false);
            setFollowError('');
            onFollowingChange?.(author.id, confirmed, author.isFollowing);
            if (keyboard && document.activeElement === trigger) requestAnimationFrame(() => {
                if (currentFollowScope.current === followScope && document.activeElement === document.body) authorFollowButton.current?.focus();
            });
        } catch {
            if (currentFollowScope.current === followScope) setFollowError('WordWeft still couldn’t check this author’s follow status. No new follow request was sent.');
        } finally {
            if (followStatusRequest.current === followScope) {
                followStatusRequest.current = null;
                setIsFollowStatusChecking(false);
            }
        }
    };

    const handleFollowToggle = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!author || isFollowLoading || isFollowStatusChecking || followNeedsCheck || followMutation.current === followScope) return;
        if (!currentUser) { onSignIn(); return; }
        
        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
        followMutation.current = followScope;
        // Optimistic UI update
        const prevAuthor = { ...author };
        const isNowFollowing = !author.isFollowing;
        setAuthor({
            ...author,
            isFollowing: isNowFollowing,
            followersCount: author.followersCount === undefined ? undefined : Math.max(0, author.followersCount + (isNowFollowing ? 1 : -1))
        });
        
        setFollowError('');
        setFollowReceipt(null);
        setIsFollowLoading(true);
        try {
            const confirmed = prevAuthor.isFollowing ? await api.unfollowUser(author.id) : await api.followUser(author.id);
            if (currentFollowScope.current !== followScope) return;
            const followStatus: unknown = confirmed?.isFollowing;
            const confirmedFollowing = followStatus === 'true' ? true : followStatus === 'false' ? false : followStatus;
            if (confirmed?.id !== author.id || confirmedFollowing !== isNowFollowing) {
                throw new Error('WordWeft didn’t confirm the change. Check this author’s follow status before trying again.');
            }
            const rawCount: unknown = confirmed.followersCount;
            const count = typeof rawCount === 'string' && /^\d+$/.test(rawCount.trim()) ? Number(rawCount) : rawCount;
            // Acknowledging this reader’s choice doesn’t confirm the author’s new total.
            const confirmedCount = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
            setAuthor(current => current?.id === author.id ? { ...current, followersCount: confirmedCount } : current);
            setFollowReceipt(isNowFollowing ? 'followed' : 'unfollowed');
            onFollowingChange?.(author.id, isNowFollowing, prevAuthor.isFollowing);
        } catch (error) {
            if (currentFollowScope.current !== followScope) return;
            // Revert on failure
            setAuthor(current => current?.id === prevAuthor.id ? prevAuthor : current);
            // An unreadable successful HTTP reply can follow a committed
            // change. Only an explicit rejection should let the reader retry.
            const unconfirmed = !(error instanceof api.ApiError) || error.status < 400 || error.status >= 500 || error.status === 408;
            if (unconfirmed && keyboard) pendingFollowRecovery.current = followScope;
            setFollowNeedsCheck(unconfirmed);
            setFollowError(unconfirmed
                ? 'WordWeft couldn’t confirm whether you’re following this author. The button shows the last known state.'
                : error instanceof Error ? error.message : 'This follow could not be updated.');
        } finally {
            if (followMutation.current === followScope) followMutation.current = null;
            if (currentFollowScope.current === followScope) setIsFollowLoading(false);
        }
    };

    // Aggregate stats from the stories this portfolio actually lists
    const bookStats = useMemo(() => {
        const normalizedMetrics = listedBooks.map(book => ({
            viewCount: publicReadingNumber(book.viewCount),
            likesCount: publicReadingNumber(book.likesCount),
        }));
        const totalViews = summarizeStoryCount(normalizedMetrics, 'viewCount');
        const totalLikes = summarizeStoryCount(normalizedMetrics, 'likesCount');
        let chapterCountIncomplete = false;
        const totalChapters = listedBooks.reduce((sum, book) => {
            if (!Array.isArray(book.chapters)) { chapterCountIncomplete = true; return sum; }
            const chapterIds = new Set<string>();
            return sum + book.chapters.filter(chapter => {
                const status = typeof chapter?.status === 'string' ? chapter.status.trim().toLowerCase() : '';
                if (!chapter || !['published', 'draft', 'scheduled'].includes(status)) {
                    chapterCountIncomplete = true;
                    return false;
                }
                if (status !== 'published') return false;
                const id = typeof chapter.id === 'string' ? chapter.id.trim() : '';
                if (!id) { chapterCountIncomplete = true; return false; }
                if (chapterIds.has(id)) return false;
                chapterIds.add(id);
                return true;
            }).length;
        }, 0);
        const totalWords = listedBooks.reduce((sum, b) => sum + (b.chapters?.reduce((ws, c) => ws + (c.wordCount || 0), 0) || 0), 0);
        const ratingInputs = listedBooks.map(book => ({
            rating: publicReadingNumber(book.rating, false) ?? undefined,
            reviewsCount: publicReadingNumber(book.reviewsCount) ?? undefined,
        }));
        const { average: avgRating, reviews: totalReviews } = authorRating(ratingInputs);
        const reviewCountIncomplete = ratingInputs.some(book => book.reviewsCount === undefined);
        const partialRating = reviewCountIncomplete || ratingInputs.some(book => (book.reviewsCount ?? 0) > 0
            && (book.rating === undefined || book.rating < 1 || book.rating > 5));
        const genresByLabel = new Map<string, { value: string; label: string }>();
        for (const rawGenre of listedBooks.flatMap(book => Array.isArray(book.genres) ? book.genres : [])) {
            const value = typeof rawGenre === 'string' ? rawGenre.trim() : '';
            const label = decodeDisplayEntities(value).trim().normalize('NFC');
            if (!label) continue;
            const key = label.toLowerCase();
            const previous = genresByLabel.get(key);
            // Use the literal catalogue spelling if both it and a legacy encoded spelling occur.
            if (!previous || (previous.value !== previous.label && value === label)) genresByLabel.set(key, { value, label });
        }
        const genres = Array.from(genresByLabel.values());
        return { totalViews, totalLikes, totalChapters, chapterCountIncomplete, totalWords, avgRating, totalReviews, reviewCountIncomplete, partialRating, genres };
    }, [listedBooks]);

    const explicitlyPrivateShelfIds = new Set((author?.publicShelves ?? [])
        .filter(shelf => explicitlyPrivateShelf(shelf.visibility)).map(shelf => shelf.id));
    const isSharedShelfLink = /^author-shelf-.+$/u.test(sharedShelfFragment) && sharedShelfFragment !== 'author-shelf-shortcuts';
    const sharedShelfMissing = Boolean(author && author.id === authorId && !isLoading && isSharedShelfLink
        && !author.publicShelves?.some(shelf => !explicitlyPrivateShelfIds.has(shelf.id)
            && `author-shelf-${encodeURIComponent(shelf.id)}` === sharedShelfFragment));
    const lastShelfLocation = useRef({ authorId, fragment: sharedShelfFragment });
    const shelfTabReturn = useRef<{ authorId: string; fragment: string } | null>(null);
    useLayoutEffect(() => {
        const previous = lastShelfLocation.current;
        if (previous.authorId === authorId && previous.fragment === sharedShelfFragment) return;
        lastShelfLocation.current = { authorId, fragment: sharedShelfFragment };
        shelfTabReturn.current = null;
        // A same-profile Back to a shelf should reopen the panel containing it.
        // Changing tabs while already at a shelf URL is still allowed.
        if (previous.authorId !== authorId || !isCurrentHistoryTraversal() || activeTab === 'published'
            || !isSharedShelfLink || sharedShelfMissing || isLoading || author?.id !== authorId) return;
        shelfTabReturn.current = { authorId, fragment: sharedShelfFragment };
        setActiveTab('published');
    }, [author?.id, authorId, isLoading, activeTab, isSharedShelfLink, sharedShelfFragment, sharedShelfMissing]);
    useEffect(() => {
        if (!author || author.id !== authorId || isLoading || activeTab !== 'published' || !isSharedShelfLink) return;
        const frame = requestAnimationFrame(() => {
            if (window.location.hash.slice(1) !== sharedShelfFragment) return;
            const reopen = shelfTabReturn.current;
            const reopeningShelf = reopen?.authorId === authorId && reopen.fragment === sharedShelfFragment;
            if (reopeningShelf) shelfTabReturn.current = null;
            const active = document.activeElement;
            const authorTabFocused = active?.matches('[role="tab"][id^="author-tab-"]');
            if ((!reopeningShelf && isCurrentHistoryTraversal())
                || (active !== document.body && active !== authorResultHeading.current && !(reopeningShelf && authorTabFocused))) return;
            const shelf = document.getElementById(sharedShelfFragment);
            if (shelf?.closest('section[aria-label="Public shelves"]')) {
                shelf.scrollIntoView({ block: reopeningShelf ? 'center' : 'start', behavior: 'instant' });
                shelf.focus({ preventScroll: true });
                return;
            }
            const notice = missingSharedShelfHeading.current;
            if (sharedShelfMissing && notice) {
                const reveal = () => {
                    if (!notice.isConnected || document.activeElement !== notice) return;
                    const view = window.visualViewport;
                    const offset = view?.offsetTop ?? 0;
                    const top = Math.max(offset, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 4;
                    const dock = document.querySelector('.v2-bottom-nav');
                    const edge = offset + (view?.height ?? window.innerHeight);
                    const bottom = Math.min(edge, dock?.getClientRects().length ? dock.getBoundingClientRect().top : edge) - 4;
                    const box = notice.getBoundingClientRect();
                    if (bottom > top && (box.top < top || box.bottom > bottom)) {
                        const desired = top + Math.max(0, (bottom - top - box.height) / 2);
                        window.scrollBy({ top: box.top - desired, behavior: 'instant' });
                    }
                };
                notice.focus({ preventScroll: true });
                reveal();
                requestAnimationFrame(() => { reveal(); requestAnimationFrame(reveal); });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [author?.id, authorId, isLoading, activeTab, isSharedShelfLink, sharedShelfFragment, sharedShelfMissing]);

    // --- Loading skeleton ---
    if (isLoading) {
        return (
            <div className="min-h-screen">
                <p role="status" className="container mx-auto px-6 pt-6 text-sm font-semibold text-text-body dark:text-dark-text-body">Loading author profile…</p>
                <div aria-hidden="true" className="bg-white dark:bg-dark-surface border-b border-gray-200/80 dark:border-dark-border">
                    <div className="container mx-auto px-6 py-12">
                        <div className="flex flex-col md:flex-row items-center gap-8 animate-pulse">
                            <div className="w-32 h-32 rounded-full bg-gray-200 dark:bg-dark-surface-alt" />
                            <div className="flex-1 space-y-4 w-full">
                                <div className="h-8 bg-gray-200 dark:bg-dark-surface-alt rounded-xl w-48" />
                                <div className="h-4 bg-gray-200 dark:bg-dark-surface-alt rounded-lg w-full max-w-md" />
                                <div className="h-4 bg-gray-200 dark:bg-dark-surface-alt rounded-lg w-32" />
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (loadError) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-6 text-center">
                <ReturnNavigation fallbackPath="/category" fallbackLabel="Back to stories" />
                <h1 ref={authorResultHeading} tabIndex={-1} className="font-sans text-2xl font-bold text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">This profile couldn’t be loaded.</h1>
                <p id="author-profile-load-error" className="max-w-md [overflow-wrap:anywhere] text-text-body dark:text-dark-text-body" role="alert">{loadError}</p>
                <div className="flex flex-wrap justify-center gap-3">
                    <button type="button" aria-describedby="author-profile-load-error" ref={retryProfileButton} onClick={event => {
                        retryProfileFocus.current = event.detail === 0 ? { authorId, trigger: event.currentTarget } : null;
                        setLoadAttempt(value => value + 1);
                    }} className="min-h-11 bg-accent text-white px-6 py-2.5 rounded-xl font-sans font-bold hover:bg-primary transition-colors">Try again</button>
                    <a href="/search" className="inline-flex min-h-11 items-center font-semibold text-text-rich dark:text-dark-text-rich underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Find another author</a>
                </div>
            </div>
        );
    }

    if (!author) {
        return (
            <div className="min-h-screen flex flex-col items-center justify-center gap-4">
                <Search className="h-12 w-12 text-accent" aria-hidden="true" />
                <h1 ref={authorResultHeading} tabIndex={-1} className="font-sans text-2xl font-bold text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Author Not Found</h1>
                <p className="text-text-body dark:text-dark-text-body">This profile doesn't exist or may have been removed.</p>
                <a href="/search" className="inline-flex min-h-11 items-center font-semibold text-accent dark:text-dark-text-rich underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Find another author</a>
                <ReturnNavigation fallbackPath="/" fallbackLabel="Go Home" />
            </div>
        );
    }

    const authorName = (typeof author.name === "string" && decodeDisplayEntities(author.name).trim()) || "Unnamed author";
    const joinDate = formatJoinDate(author.joinDate);
    const favoriteGenres = Array.isArray(author.favoriteGenres) ? author.favoriteGenres
        .flatMap(value => {
            if (typeof value !== 'string') return [];
            const label = decodeDisplayEntities(value).trim().normalize('NFC');
            return label ? [{ value, label }] : [];
        })
        .filter((genre, index, genres) => genres.findIndex(other => other.label.toLocaleLowerCase() === genre.label.toLocaleLowerCase()) === index)
        : [];
    const hasFavoriteGenres = favoriteGenres.length > 0;
    const website = profileWebsiteLink(author.website);
    const websiteLabel = website && (website.label.length > 64 ? new URL(website.href).host : website.label);
    const profileLocation = typeof author.location === 'string' ? decodeDisplayEntities(author.location).trim() : '';
    const twitterLink = profileSocialLink('twitter', author.socials?.twitter);
    const instagramLink = profileSocialLink('instagram', author.socials?.instagram);
    const threadsLink = profileSocialLink('threads', author.socials?.threads);
    const hasSocials = Boolean(twitterLink || instagramLink || threadsLink);
    const publicShelfLabel = (name: unknown) => (typeof name === "string" ? decodeDisplayEntities(name).trim().normalize('NFC') : "") || "Untitled public shelf";
    const publicShelfHeadingId = (id: string) => "author-shelf-" + encodeURIComponent(id);
    const publicStats = author.publicReadingStats === true ? author.stats : undefined;
    const readerLevel = typeof publicStats?.readerLevel === 'string' ? publicStats.readerLevel.trim() : '';
    const publicBooksRead = publicReadingNumber(publicStats?.booksRead);
    const publicChaptersRead = publicReadingNumber(publicStats?.chaptersRead);
    const publicWordsRead = publicReadingNumber(publicStats?.totalWordsRead);
    const publicMinutesRead = publicReadingNumber(publicStats?.readingTimeMinutes, false);
    const showReadingActivity = !!publicStats && [publicBooksRead, publicChaptersRead, publicWordsRead, publicMinutesRead].some(value => (value ?? 0) > 0);
    const authorBioText = formatAuthorBio(author.bio);
    const hasAuthorBio = Boolean(authorBioText.trim());
    const interestLabels: Record<string, string> = { READING: 'Reader', WEBNOVEL_WRITING: 'Web-novel writer', EBOOK_PUBLISHING: 'E-book writer', WRITING_CRAFT: 'Writing craft', CRITIQUE: 'Critique' };
    const visibleCommunityInterests = Array.isArray(author.communityInterests)
        ? [...new Set(author.communityInterests)].filter(interest => Object.hasOwn(interestLabels, interest))
        : [];
    const signedOutShelfPreview = currentUser?.id === author.id
        && new URLSearchParams(window.location.search).get('preview') === 'shelves';
    const authorPortfolioPagePath = (destination: number, preview = signedOutShelfPreview) => {
        const params = new URLSearchParams();
        if (destination > 1) params.set('page', String(destination));
        if (preview) params.set('preview', 'shelves');
        const search = params.toString();
        return authorPath(author.id) + (search ? `?${search}` : '');
    };
    const publicShelfGuestView = !currentUser || signedOutShelfPreview;
    const shelvesById = new Map<string, NonNullable<Author['publicShelves']>[number]>();
    for (const shelf of author.publicShelves ?? []) {
        if (!shelf?.id || !shelf.id.trim() || explicitlyPrivateShelfIds.has(shelf.id)) continue;
        const existing = shelvesById.get(shelf.id);
        if (!existing || (existing.booksUnavailable && !shelf.booksUnavailable)) shelvesById.set(shelf.id, shelf);
    }
    const publicShelves = [...shelvesById.values()].map(shelf => ({
        ...shelf,
        incompleteBooks: shelf.books.some(book => !book || typeof book.id !== 'string' || !book.id.trim()
            || book.publicationStatus !== 'published' && book.publicationStatus !== 'draft'),
        hasStoriesOutsideGuestView: publicShelfGuestView && shelf.books.some(book => book?.publicationStatus === 'published' && !isPublicBook(book)),
        books: [...new Map(shelf.books
            .filter(book => book && typeof book.id === 'string' && book.id.trim() && book.publicationStatus === 'published'
                && (!publicShelfGuestView || isPublicBook(book)))
            .map(book => [book.id, book] as const)).values()],
    }));
    const shelfRequestPending = shelfRefresh?.authorId === authorId && !shelfRefresh.failed;
    const publicShelfNames = publicShelves.map(shelf => publicShelfLabel(shelf.name));
    const publicShelfCopies = (name: string) => publicShelfNames.filter(label => label === name).length;
    const hasAboutContent = hasAuthorBio || joinDate || profileLocation || website || hasSocials || hasFavoriteGenres || showReadingActivity;
    const selectedTab = activeTab === 'about' && !hasAboutContent ? 'published' : activeTab;
    const authorTabs: Array<{ key: typeof activeTab; label: string }> = [
        { key: 'published', label: 'Stories' }, { key: 'posts', label: 'Activity' },
    ];
    if (hasAboutContent) authorTabs.push({ key: 'about', label: 'About' });
    // A manually focused tab is the one sequential stop while focus remains in the tablist.
    const tabStop = focusedTab && authorTabs.some(({ key }) => key === focusedTab) ? focusedTab : selectedTab;
    const navigateAuthorTabs = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        const verticalArrow = stackAuthorTabs && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
        if (!verticalArrow && !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
        const focused = tabs.findIndex(tab => tab === document.activeElement);
        if (focused < 0) return;
        event.preventDefault();
        const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
        const direction = verticalArrow
            ? (event.key === 'ArrowDown' ? 1 : -1)
            : (event.key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : (focused + direction + tabs.length) % tabs.length;
        tabs[next].focus({ preventScroll: true });
    };
    const isOwnProfile = currentUser?.id === author.id;

    return (
        <div className="account-v2-author ww-author-page">
            <div className="container mx-auto px-6 empty:hidden">
                <ReturnNavigation onlyFromChapter />
            </div>
            {signedOutShelfPreview && <section className="container mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-3 text-sm text-text-body dark:text-dark-text-body" aria-label="Signed-out shelf preview">
                <div><strong>Signed-out shelf preview</strong><p>{publicShelves.length
                    ? 'These shelves show the stories visible to signed-out visitors. Your account is still signed in.'
                    : 'You don’t currently have any public shelves to preview.'}</p></div>
                <button type="button" onClick={() => navigatePath(authorPortfolioPagePath(page, false), true)} className="min-h-11 rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">
                    Exit shelf preview
                </button>
            </section>}
            {/* ═══════════  Hero Header  ═══════════ */}
            <div className="ww-author-hero relative overflow-hidden">
                <div className="ww-account-profile-banner"><img src="/design-v2/assets/met-45294.jpg" alt="" /></div>

                <div className="ww-author-hero-inner relative container mx-auto px-6 pt-12 pb-8">
                    <div className="ww-author-identity flex flex-col md:flex-row items-center md:items-start gap-8">
                        {/* Avatar */}
                        <div className="ww-author-avatar relative group flex-shrink-0">
                            <ResilientImage
                                src={author.avatarUrl}
                                alt=""
                                aria-hidden="true"
                                fallbackLabel={authorName}
                                className="w-36 h-36 rounded-full object-cover ring-4 ring-white dark:ring-dark-surface shadow-lifted transition-transform duration-300 group-hover:scale-105"
                            />
                            {/* Reader level badge */}
                            {readerLevel && (
                                <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-max max-w-[min(10rem,calc(100vw-2rem))] text-center bg-white dark:bg-dark-surface px-3 py-1 rounded-xl shadow-md border border-gray-100 dark:border-dark-border">
                                    <span className="block text-[10px] font-extrabold text-accent uppercase tracking-widest [overflow-wrap:anywhere]">
                                        <bdi dir="auto">{readerLevel}</bdi>
                                    </span>
                                </div>
                            )}
                        </div>

                        {/* Profile Info */}
                        <div className="ww-author-info flex-1 text-center md:text-left min-w-0">
                            <p className="ww-author-eyebrow">{listedBooks.length ? 'Writer profile' : 'Public profile'}</p>
                            {(knownCommunityBadges(author.communityBadges).length || visibleCommunityInterests.length) ? <div className="community-author-identity">{knownCommunityBadges(author.communityBadges).map(badge => <span key={badge}>{badge === 'VERIFIED_CREATOR' ? 'Verified creator' : badge === 'EDITORIAL_STAFF' ? 'Editorial staff' : 'Community moderator'}</span>)}{visibleCommunityInterests.map(interest => <span key={interest}>{interestLabels[interest]}</span>)}</div> : null}
                            <div className="ww-author-title-row flex flex-col md:flex-row items-center md:items-start gap-4 mb-3">
                                <h1 id="author-profile-name" dir="auto" ref={authorResultHeading} tabIndex={-1} className="font-sans text-4xl md:text-5xl font-extrabold text-text-rich dark:text-dark-text-rich tracking-tight leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                                    {authorName}
                                </h1>
                                {isOwnProfile ? <a href="/edit-profile" className="ww-author-action px-7 py-2.5 rounded-full text-sm font-bold flex items-center gap-2 bg-accent text-white hover:bg-primary shadow-lg hover:shadow-xl transition-all">Edit profile</a> : <button
                                    ref={authorFollowButton}
                                    onClick={handleFollowToggle}
                                    aria-label={currentUser ? "Follow author" : undefined}
                                    aria-pressed={currentUser ? (isFollowLoading ? author.isFollowing !== true : author.isFollowing === true) : undefined}
                                    aria-describedby={followError ? "author-profile-name author-follow-error" : "author-profile-name"}
                                    aria-disabled={isFollowLoading || followNeedsCheck || isFollowStatusChecking || undefined}
                                    aria-busy={isFollowLoading}
                                    className={`ww-author-action px-7 py-2.5 rounded-full text-sm font-bold flex items-center gap-2 transition-all transform active:scale-95 flex-shrink-0 aria-disabled:cursor-wait aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
                                        author.isFollowing 
                                        ? 'bg-gray-100 dark:bg-dark-border text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-dark-border hover:bg-red-50 hover:text-red-600 hover:border-red-200 dark:hover:bg-red-950 dark:hover:text-red-400'
                                        : 'bg-accent text-white hover:bg-primary shadow-lg hover:shadow-xl'
                                    }`}
                                >
                                    {isFollowLoading ? (author.isFollowing ? 'Following…' : 'Unfollowing…') : author.isFollowing ? (
                                        <>
                                            <CheckCircleIcon className="w-4 h-4" /> Following
                                        </>
                                    ) : (
                                        <>
                                            <PlusIcon className="w-4 h-4" aria-hidden="true" /> {currentUser ? 'Follow' : 'Sign in to follow'}
                                        </>
                                    )}
                                </button>}
                                <button
                                    onClick={() => setIsShareOpen(true)}
                                    className="ww-author-share-action p-2.5 rounded-full border border-gray-200 dark:border-dark-border hover:border-accent hover:text-accent text-gray-500 dark:text-gray-400 transition-colors flex-shrink-0"
                                    title="Share portfolio"
                                    aria-label="Share author portfolio" aria-describedby="author-profile-name" aria-haspopup="dialog" aria-controls={isShareOpen ? "author-portfolio-share-dialog" : undefined}
                                >
                                    <ShareIcon className="w-5 h-5" />
                                    <span>Share</span>
                                </button>
                                {!isOwnProfile && <button onClick={() => currentUser ? setIsReportOpen(true) : onSignIn()} className="min-h-11 rounded-full px-3 py-2.5 text-xs font-semibold text-gray-500 hover:text-danger focus-visible:outline focus-visible:outline-2" title={currentUser ? "Report profile" : undefined}>{currentUser ? "Report" : "Sign in to report"}</button>}
                            </div>
                            {followReceipt && <p id="author-follow-receipt" role="status" className="mb-3 text-sm font-semibold [overflow-wrap:anywhere]">{followReceipt === 'confirmed-following' ? 'You’re following ' : followReceipt === 'confirmed-not-following' ? 'You’re not following ' : `You ${followReceipt} `}<bdi dir="auto">{authorName}</bdi>.</p>}
                            {followError && <div className="mb-3">
                                <p id="author-follow-error" role="alert" dir="auto" className="text-sm font-semibold text-danger dark:text-red-300 [overflow-wrap:anywhere]">{followError}</p>
                                <button ref={followRecoveryButton} type="button" className="min-h-11 text-sm font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" aria-describedby="author-follow-error" aria-disabled={isFollowStatusChecking || undefined} aria-busy={isFollowStatusChecking || undefined} onClick={event => void checkFollowStatus(event.currentTarget, event.detail === 0)}>{isFollowStatusChecking ? 'Checking follow status…' : 'Check follow status'}</button>
                            </div>}

                            {/* Bio */}
                            {hasAuthorBio && (
                                <p dir="auto" className="text-text-body dark:text-dark-text-body max-w-2xl text-lg leading-relaxed mb-4 whitespace-pre-line [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
                                    {authorBioText}
                                </p>
                            )}

                            {/* Meta info row */}
                            <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-5 gap-y-2 text-sm text-gray-500 dark:text-gray-400">
                                {joinDate && (
                                    <span className="flex items-center gap-1.5">
                                        <CalendarIcon className="w-4 h-4" /> Joined <time dateTime={joinDate.month}>{joinDate.label}</time>
                                    </span>
                                )}
                                {profileLocation && (
                                    <span className="flex min-w-0 max-w-full items-start gap-1.5">
                                        <MapPinIcon className="w-4 h-4 shrink-0" />
                                        <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{profileLocation}</span>
                                    </span>
                                )}
                                {website && (
                                    <a
                                        href={website.href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="flex min-w-0 max-w-full items-start gap-1.5 rounded-md text-accent hover:text-primary hover:underline transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[640px]:min-h-11 max-[640px]:min-w-11 max-[640px]:items-center"
                                    >
                                        <LinkIcon className="w-4 h-4 shrink-0" aria-hidden="true" /> <span className="min-w-0 [overflow-wrap:anywhere]"><bdi dir="ltr" title={website.href}>{websiteLabel}</bdi> <small className="whitespace-nowrap">(new tab)</small></span>
                                    </a>
                                )}
                                {listedBooks.length > 0 && (
                                    <span className="flex items-center gap-1.5">
                                        <QuillIcon className="w-4 h-4" aria-hidden="true" /> {countLabel(listedBooks.length, 'story', 'stories')} {bookListIncomplete ? 'shown' : 'published'}
                                    </span>
                                )}
                            </div>

                            {/* Social links */}
                            {hasSocials && (
                                <div role="group" aria-label="Author social profiles" className="flex flex-wrap items-center justify-center md:justify-start gap-3 mt-4 max-[240px]:gap-2">
                                    {twitterLink && (
                                        <a href={twitterLink} target="_blank" rel="noreferrer" className="inline-flex min-h-11 min-w-11 items-center justify-center p-2.5 bg-white/80 dark:bg-dark-surface-alt rounded-xl hover:bg-[#1DA1F2] hover:text-white transition-all shadow-sm hover:shadow-md group" title="Twitter / X" aria-label="X profile (opens in a new tab)">
                                            <TwitterIcon className="w-5 h-5" />
                                        </a>
                                    )}
                                    {instagramLink && (
                                        <a href={instagramLink} target="_blank" rel="noreferrer" className="inline-flex min-h-11 min-w-11 items-center justify-center p-2.5 bg-white/80 dark:bg-dark-surface-alt rounded-xl hover:bg-accent/10 transition-all shadow-sm hover:shadow-md" title="Instagram" aria-label="Instagram profile (opens in a new tab)">
                                            <InstagramIcon className="w-5 h-5" />
                                        </a>
                                    )}
                                    {threadsLink && (
                                        <a href={threadsLink} target="_blank" rel="noreferrer" className="inline-flex min-h-11 min-w-11 items-center justify-center p-2.5 bg-white/80 dark:bg-dark-surface-alt rounded-xl hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition-all shadow-sm hover:shadow-md" title="Threads" aria-label="Threads profile (opens in a new tab)">
                                            <ThreadsIcon className="w-5 h-5" />
                                        </a>
                                    )}
                                </div>
                            )}

                            {/* Followers / Following section */}
                            <div className="flex items-center justify-center md:justify-start gap-6 mt-6 max-[480px]:w-full max-[480px]:max-w-full max-[480px]:flex-wrap max-[480px]:gap-3">
                                <button 
                                    onClick={() => setConnectionModalType('followers')}
                                    aria-haspopup="dialog" aria-controls={connectionModalType === 'followers' ? "author-connections-dialog" : undefined} aria-describedby="author-profile-name"
                                    className="flex min-h-11 max-w-full items-center justify-center gap-2 group [overflow-wrap:anywhere] max-[480px]:min-w-11 max-[480px]:flex-col max-[480px]:gap-0"
                                >
                                    <span className={`font-extrabold ${author.followersCount === undefined ? 'text-sm' : 'text-2xl'} text-text-rich dark:text-dark-text-rich group-hover:text-accent transition-colors`}>{author.followersCount?.toLocaleString() ?? 'Unavailable'}</span>
                                    <span className="text-sm text-gray-500 group-hover:text-accent transition-colors">{author.followersCount === 1 ? 'Follower' : 'Followers'}</span>
                                </button>
                                <div className="w-px h-6 bg-gray-200 dark:bg-dark-border max-[480px]:hidden" />
                                <button 
                                    onClick={() => setConnectionModalType('following')}
                                    aria-haspopup="dialog" aria-controls={connectionModalType === 'following' ? "author-connections-dialog" : undefined} aria-describedby="author-profile-name"
                                    className="flex min-h-11 max-w-full items-center justify-center gap-2 group [overflow-wrap:anywhere] max-[480px]:min-w-11 max-[480px]:flex-col max-[480px]:gap-0"
                                >
                                    <span className={`font-extrabold ${author.followingCount === undefined ? 'text-sm' : 'text-2xl'} text-text-rich dark:text-dark-text-rich group-hover:text-accent transition-colors`}>{author.followingCount?.toLocaleString() ?? 'Unavailable'}</span>
                                    <span className="text-sm text-gray-500 group-hover:text-accent transition-colors">Following</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* ── Stats Row ── */}
                    {listedBooks.length > 0 && (
                        <div className="ww-author-stats grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 mt-10">
                            <StatPill icon={<BookOpenIcon className="w-5 h-5" />} value={listedBooks.length} label={bookListIncomplete ? (listedBooks.length === 1 ? 'Story shown' : 'Stories shown') : listedBooks.length === 1 ? 'Story' : 'Stories'} />
                            <StatPill icon={<DocumentPlusIcon className="w-5 h-5" />} value={bookStats.totalChapters} label={bookListIncomplete || bookStats.chapterCountIncomplete ? (bookStats.totalChapters === 1 ? 'Known chapter' : 'Known chapters') : bookStats.totalChapters === 1 ? 'Chapter' : 'Chapters'} />
                            <StatPill icon={<EyeIcon className="w-5 h-5" />} value={bookStats.totalViews.value} label={bookListIncomplete || bookStats.totalViews.partial ? 'Known views' : 'Total Views'} />
                            <StatPill icon={<HeartIcon className="w-5 h-5" />} value={bookStats.totalLikes.value} label={bookListIncomplete || bookStats.totalLikes.partial ? 'Known likes' : 'Total Likes'} />
                            <StatPill icon={<StarIcon className="w-5 h-5 fill-amber-400 text-amber-400" />} value={bookStats.avgRating !== null ? `${bookStats.avgRating < 5 && bookStats.avgRating >= 4.995 ? `Almost ${(5).toLocaleString()}` : bookStats.avgRating.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 })} / ${(5).toLocaleString()}` : bookListIncomplete || bookStats.totalReviews > 0 || bookStats.reviewCountIncomplete ? 'Rating unavailable' : 'No reviews'} label={(bookListIncomplete || bookStats.partialRating) && bookStats.avgRating !== null ? 'Rating from available scores' : 'Review-weighted rating'} />
                            <StatPill icon={<ChatBubbleLeftIcon className="w-5 h-5" />} value={bookStats.reviewCountIncomplete && bookStats.totalReviews === 0 ? 'Unavailable' : bookStats.totalReviews} label={bookListIncomplete || bookStats.reviewCountIncomplete ? (bookStats.totalReviews === 1 ? 'Known review' : 'Known reviews') : bookStats.totalReviews === 1 ? 'Review' : 'Reviews'} />
                        </div>
                    )}
                </div>


            </div>

            {/* Author portfolio tabs */}
            <div className="ww-author-tabs sticky top-[72px] z-30 bg-white/90 dark:bg-dark-surface/90 backdrop-blur-md border-b border-gray-100 dark:border-dark-border">
                <div className="container mx-auto px-6">
                    <div ref={authorTablist} className="flex items-center gap-1" role="tablist" aria-label="Author profile" aria-orientation={stackAuthorTabs ? "vertical" : undefined} onKeyDown={navigateAuthorTabs}
                        onBlur={event => {
                            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocusedTab(null);
                        }}>
                        {authorTabs.map(({ key, label }) => (
                            <button key={key} type="button" role="tab" id={`author-tab-${key}`} aria-controls={`author-panel-${key}`}
                                aria-selected={selectedTab === key} tabIndex={tabStop === key ? 0 : -1} onFocus={() => setFocusedTab(key)} onClick={() => setActiveTab(key)}
                                className={`relative px-6 py-4 font-sans font-semibold text-sm transition-colors ${selectedTab === key ? 'text-accent' : 'text-gray-500 dark:text-gray-400 hover:text-text-rich dark:hover:text-dark-text-rich'}`}>
                                {label}
                                {selectedTab === key && <span aria-hidden="true" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[var(--account-umber)] rounded-full" />}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {authorTabs.filter(({ key }) => key !== selectedTab).map(({ key }) => <div key={key} role="tabpanel" hidden id={`author-panel-${key}`} aria-labelledby={`author-tab-${key}`} />)}
            <div ref={selectedTab === 'published' ? publishedPanel : undefined} className="focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2" role="tabpanel" id={`author-panel-${selectedTab}`} aria-labelledby={`author-tab-${selectedTab}`} tabIndex={selectedTab === 'posts' ? undefined : 0} onFocus={event => {
                if (selectedTab === 'posts' || event.target !== event.currentTarget || !event.currentTarget.matches(':focus-visible')) return;
                const heading = event.currentTarget.querySelector<HTMLElement>(selectedTab === 'published'
                    ? '#author-public-shelves, #author-published-stories' : 'h2[tabindex="-1"]');
                if (!heading) return;
                heading.focus({ preventScroll: true });
                const box = heading.getBoundingClientRect();
                if (box.top < 75 || box.bottom > window.innerHeight - 66) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
            }}>
            {selectedTab === 'published' && removedShelfNotice?.authorId === authorId && <p ref={removedShelfReceipt} tabIndex={-1} role="status" className="container mx-auto rounded-sm px-6 text-sm text-text-body dark:text-dark-text-body focus-visible:outline focus-visible:outline-2">The shelf <bdi dir="auto">{removedShelfNotice.name}</bdi> is no longer listed on this public profile.</p>}
            {selectedTab === 'published' && sharedShelfMissing && <div className="container mx-auto px-6 py-4">
                <p className="text-sm text-text-body dark:text-dark-text-body">Public shelf link</p>
                <h3 ref={missingSharedShelfHeading} tabIndex={-1} className="text-lg font-semibold focus-visible:outline focus-visible:outline-2">
                    {author.publicShelfListComplete ? 'This shelf isn’t listed on this profile.' : 'This public shelf couldn’t be confirmed.'}
                </h3>
                {publicShelves.length > 0 && <a href="#author-public-shelves" className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                    requestAnimationFrame(() => {
                        const target = document.getElementById('author-public-shelves');
                        target?.focus({ preventScroll: true });
                        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
                    });
                }}>Browse available shelves</a>}
            </div>}
            {selectedTab === 'published' && publicShelves.length > 0 && <section className="container mx-auto px-6 py-8 max-[480px]:px-[16px]" aria-label="Public shelves"><h2 id="author-public-shelves" tabIndex={-1} className="font-sans text-2xl mb-4 scroll-mt-[136px] max-[480px]:text-[1.125rem] max-[480px]:leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Chosen public shelves</h2>{(listedBooks.length > 0 || booksLoadError || bookListIncomplete) && <a href="#author-published-stories" className="mb-4 inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                    if (event.button === 0 && event.detail === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) requestAnimationFrame(() => publishedPageHeading.current?.focus({ preventScroll: true }));
                }}>Skip to published stories</a>}{publicShelves.length > 1 && <nav id="author-shelf-shortcuts" aria-label="Jump to a public shelf" className="mb-4 flex flex-wrap gap-2">
                    {publicShelves.map((shelf, index) => <a key={shelf.id} href={`#${publicShelfHeadingId(shelf.id)}`} className="inline-flex min-h-11 min-w-0 max-w-full flex-wrap items-center rounded px-2.5 text-sm font-semibold text-accent underline underline-offset-4 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2" onClick={event => {
                        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                        const heading = document.getElementById(publicShelfHeadingId(shelf.id));
                        if (!heading) return;
                        event.preventDefault();
                        const fragment = `#${heading.id}`;
                        if (window.location.hash !== fragment) window.location.hash = fragment;
                        heading.focus({ preventScroll: true });
                        heading.scrollIntoView({ block: 'start', behavior: 'instant' });
                    }}><bdi dir="auto">{publicShelfLabel(shelf.name)}</bdi>{publicShelfCopies(publicShelfNames[index]) > 1 && <span> · shelf {(index + 1).toLocaleString()}</span>}{shelf.booksUnavailable ? <small className="block font-normal">Shelf unavailable</small>
                        : shelf.incompleteBooks && <small className="block font-normal">Some stories unavailable</small>}</a>)}
                </nav>}{publicShelves.map((shelf, index) => {
                const headingId = publicShelfHeadingId(shelf.id);
                const showMissingStory = missingShelfStory?.authorId === authorId && missingShelfStory.headingId === headingId &&
                    !shelf.books.some(book => `/book/${encodeURIComponent(book.id)}` === missingShelfStory.href);
                const missingStoryId = `${headingId}-missing-story`;
                return <div key={shelf.id} className="mb-8"><h3 id={headingId} aria-describedby={showMissingStory ? missingStoryId : undefined} tabIndex={-1} className="text-lg mb-3 break-words scroll-mt-[136px] focus-visible:outline focus-visible:outline-2"><bdi>{publicShelfLabel(shelf.name)}</bdi>{publicShelfCopies(publicShelfNames[index]) > 1 && <> · shelf {(index + 1).toLocaleString()}</>}{!shelf.booksUnavailable && <> · {countLabel(shelf.books.length, 'story', 'stories')}{shelf.incompleteBooks && ' shown'}</>}</h3>
                {showMissingStory && <p id={missingStoryId} role="status" className="mb-2 text-sm text-text-body dark:text-dark-text-body">{shelf.booksUnavailable || shelf.incompleteBooks ? 'Your previous story couldn’t be confirmed on this shelf.' : 'That story is no longer listed on this shelf.'}</p>}
                {shelf.booksUnavailable || shelf.incompleteBooks ? <div className="mb-2 text-sm text-text-body dark:text-dark-text-body">
                <p role="status" id={`${publicShelfHeadingId(shelf.id)}-refresh`}>{shelfRefresh?.authorId === authorId && shelfRefresh.shelfId === shelf.id
                    ? shelfRefresh.failed ? 'This shelf still couldn’t load. The rest of the portfolio remains available.' : 'Reloading stories on this shelf…'
                    : shelfRequestPending ? 'Wait for the other shelf to finish loading.'
                    : shelf.incompleteBooks && shelf.books.length ? 'Some stories on this shelf couldn’t be shown. The available stories are still here.' : 'Stories on this shelf could not be loaded.'}</p>
                <button type="button" aria-describedby={`${publicShelfHeadingId(shelf.id)}-refresh`} aria-disabled={shelfRequestPending || undefined} aria-busy={shelfRequestPending && shelfRefresh.shelfId === shelf.id || undefined} className="min-h-11 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 aria-disabled:cursor-wait" onClick={event => void refreshPublicShelf(shelf.id, event.currentTarget)}>Retry loading <bdi dir="auto">{publicShelfLabel(shelf.name)}</bdi>{publicShelfCopies(publicShelfNames[index]) > 1 && <span> · shelf {(index + 1).toLocaleString()}</span>}</button>
            </div> : shelf.books.length === 0 && <p className="mb-2 text-sm text-text-body dark:text-dark-text-body">{shelf.hasStoriesOutsideGuestView ? 'No stories are available on this shelf in this view.' : 'No stories on this shelf yet.'}</p>}<div onClickCapture={event => rememberPublishedStory(event, publicShelfHeadingId(shelf.id))} className="ww-account-story-grid grid grid-cols-2 md:grid-cols-5 gap-6">{shelf.books.map(book => <BookCard key={book.id} book={book} coverTabStop={false} mobileGenreBelowCover onClick={() => { window.location.hash = `/book/${book.id}`; }} />)}</div>{publicShelves.length > 1 && <a href="#author-shelf-shortcuts" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={event => {
                    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                    const link = document.querySelector<HTMLAnchorElement>(`#author-shelf-shortcuts a[href="#${publicShelfHeadingId(shelf.id)}"]`);
                    if (!link) return;
                    event.preventDefault();
                    if (window.location.hash !== '#author-shelf-shortcuts') window.location.hash = '#author-shelf-shortcuts';
                    link.focus({ preventScroll: true });
                    link.scrollIntoView({ block: 'center' });
                }}>Back to shelf shortcuts</a>}</div>;
            })}</section>}
            {/* ═══════════  Content  ═══════════ */}
            <div className="ww-author-content container mx-auto px-6 py-10">
                {selectedTab === 'posts' && <CommunitySession user={currentUser} onSignIn={onSignIn}><div className="community-author-feed"><div className="ww-author-tab-intro"><h2 ref={communityPostsHeading} tabIndex={0} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" onFocus={event => {
                    const heading = event.currentTarget;
                    if (!heading.matches(':focus-visible')) return;
                    const top = (document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 6;
                    const dock = document.querySelector('.v2-bottom-nav');
                    const bottom = (dock?.getClientRects().length ? dock.getBoundingClientRect().top : window.innerHeight) - 6;
                    const box = heading.getBoundingClientRect();
                    if (box.top < top || box.bottom > bottom) window.scrollBy({ top: (box.top + box.bottom - top - bottom) / 2, behavior: 'instant' });
                }}>Community posts</h2><p className="[overflow-wrap:anywhere]">Updates, releases, questions, and discussions shared by <bdi dir="auto">{authorName}</bdi>.</p></div><CommunityFeed query={{ mode: 'discover', authorId }} /></div></CommunitySession>}
                {selectedTab === 'published' && (
                    <>
                        <h2 id="author-published-stories" aria-describedby={showMissingPublishedStory ? "author-returned-story-status" : undefined} ref={publishedPageHeading} tabIndex={-1} className="mb-4 scroll-mt-[136px] text-sm font-semibold text-text-body dark:text-dark-text-body focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Published stories{(page > 1 || hasNextPage) && <> · Page {page.toLocaleString()}</>}</h2>
                        {showMissingPublishedStory && <p id="author-returned-story-status" role="status" className="mb-4 text-sm text-text-body dark:text-dark-text-body">{bookListIncomplete ? 'Your previous story couldn’t be confirmed on this portfolio page.' : 'That story is no longer listed on this portfolio page.'}</p>}
                        {/* Genre tags for the author's works */}
                        {bookStats.genres.length > 0 && (
                            <div className="flex flex-wrap gap-2 mb-8">
                                <span className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider self-center mr-2">Writes in:</span>
                                {bookStats.genres.map(genre => (
                                    <a
                                        key={genre.label} dir="auto"
                                        href={`/genre/${encodeURIComponent(genre.value)}`}
                                        onClick={event => {
                                            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                                            event.preventDefault();
                                            navigatePath(event.currentTarget.getAttribute('href')!);
                                        }}
                                        className="inline-flex min-h-11 items-center min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere] text-xs font-bold text-accent bg-accent/8 dark:bg-accent/15 px-3 py-1.5 rounded-lg hover:bg-accent/15 dark:hover:bg-accent/25 transition-colors cursor-pointer"
                                    >
                                        {genre.label}
                                    </a>
                                ))}
                            </div>
                        )}

                        {!booksLoading && !booksLoadError && bookListIncomplete && <div className="mb-4 text-sm">
                            <p id="author-incomplete-stories" role="status">{listedBooks.length === 0
                                ? partialBooksLoading ? 'Checking for published stories…'
                                    : partialBooksFailed || partialBooksStillIncomplete ? 'WordWeft still couldn’t confirm which stories are published.'
                                    : 'WordWeft couldn’t confirm which stories are published.'
                                : partialBooksLoading ? 'Checking for missing stories. Stories already loaded are still below.'
                                    : partialBooksFailed ? 'Couldn’t load the missing stories. The available stories are still below.'
                                    : partialBooksStillIncomplete ? 'Some published stories are still unavailable. Stories already loaded are shown below.'
                                    : 'Some published stories couldn’t be shown. The available stories are below.'}</p>
                            <button type="button" ref={partialBooksRetryButton} className="min-h-11 rounded-sm px-2 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 aria-disabled:cursor-wait" aria-describedby="author-incomplete-stories" aria-disabled={partialBooksLoading || undefined} aria-busy={partialBooksLoading || undefined} onClick={event => {
                                if (partialBooksLoading || partialBooksRetry.current) return;
                                partialBooksRetry.current = { authorId, trigger: event.currentTarget };
                                setBooksLoadAttempt(value => value + 1);
                            }}>{partialBooksLoading ? 'Retrying missing stories…' : 'Retry missing stories'}</button>
                        </div>}
                        {booksLoading ? (
                            <p ref={storiesLoadingStatus} tabIndex={-1} role="status" className="py-8 text-center text-text-body dark:text-dark-text-body focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2">Loading published stories…</p>
                        ) : booksLoadError ? (
                            <div className="ww-author-stories-error rounded-2xl border border-border px-6 py-8 text-center dark:border-dark-border">
                                <p id="author-published-stories-error" role="alert" className="[overflow-wrap:anywhere]">Couldn’t load published stories by <bdi dir="auto">{authorName}</bdi>{page > 1 ? <> on page {page.toLocaleString()}</> : null}.</p>
                                <button type="button" ref={retryStoriesButton} aria-describedby="author-published-stories-error" onClick={event => {
                                    if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                        retryStoriesFocus.current = { authorId, trigger: event.currentTarget };
                                    }
                                    setBooksLoadAttempt(value => value + 1);
                                }} className="mt-3 min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-white">Retry stories</button>
                            </div>
                        ) : pageBooks.length > 0 ? (
                            <div ref={publishedStoryGrid} onClickCapture={event => rememberPublishedStory(event)} className="ww-account-story-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-6 gap-y-10">
                                {pageBooks.map(book => (
                                    <BookCard key={book.id} book={book} coverTabStop={false} mobileGenreBelowCover onClick={() => window.location.hash = `/book/${book.id}`}/>
                                ))}
                            </div>
                        ) : (
                            <div className="ww-author-empty-portfolio flex flex-col items-center justify-center py-20 bg-gray-50 dark:bg-dark-surface rounded-3xl border-2 border-dashed border-gray-200 dark:border-dark-border">
                                <QuillIcon className="w-12 h-12 text-gray-300 dark:text-dark-border mb-4" />
                                <p className="font-sans font-semibold text-text-body dark:text-dark-text-body text-lg mb-1">{page > 1 ? (bookListIncomplete ? 'No readable stories on this page' : 'No stories on this page') : (bookListIncomplete ? 'No readable published stories' : currentUser ? 'No published works yet' : 'No published stories are visible here')}</p>
                                {page > 1 ? <p className="text-sm text-text-body dark:text-dark-text-body"><a href={authorPortfolioPagePath(1)} onClick={event => onStoryPage(event, 1)} className="inline-flex min-h-11 items-center justify-center break-words rounded-sm px-2 text-center font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Back to first page</a>{listedBooks.length > 0 && <span className="block">{bookListIncomplete ? 'The available stories fit on' : 'This portfolio has'} {countLabel(Math.ceil(listedBooks.length / pageSize), "page", "pages")}.</span>}</p> : <>
                                    {!currentUser && !bookListIncomplete && <p className="mb-2 max-w-md px-4 text-center text-sm text-text-body dark:text-dark-text-body">This view only shows stories with chapters available to guest readers.</p>}
                                    {currentUser?.id === author.id && <a href="/write?view=stories" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Open your stories in Studio</a>}
                                    {publicShelves.some(shelf => !shelf.booksUnavailable && shelf.books.length > 0) && <a href="#author-public-shelves" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                                        if (event.button === 0 && event.detail === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) requestAnimationFrame(() => document.getElementById("author-public-shelves")?.focus({ preventScroll: true }));
                                    }}>Browse this member’s public shelves</a>}
                                    <button type="button" className="mt-2 min-h-11 rounded-sm px-3 text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                                        communityJump.current = { keyboard: event.detail === 0 && document.activeElement === event.currentTarget };
                                        setFocusedTab('posts');
                                        setActiveTab('posts');
                                    }}>View community activity</button>
                                </>}
                            </div>
                        )}
                        {(page > 1 || (!booksLoading && !booksLoadError && hasNextPage)) && <nav className="seo-pagination" aria-label="Published stories pagination">
                            {page > 1 && <a rel="prev" onClick={event => onStoryPage(event, page - 1)} href={authorPortfolioPagePath(page - 1)}>Previous page {(page - 1).toLocaleString()}</a>}
                            <span aria-current="page">Page {page.toLocaleString()}</span>{page > 2 && pageBooks.length > 0 && <a onClick={event => onStoryPage(event, 1)} href={authorPortfolioPagePath(1)}>First page</a>}
                            {!booksLoading && !booksLoadError && hasNextPage && <a rel="next" onClick={event => onStoryPage(event, page + 1)} href={authorPortfolioPagePath(page + 1)}>Next page {(page + 1).toLocaleString()}</a>}
                        </nav>}
                    </>
                )}

                {selectedTab === 'about' && (
                    <div className="max-w-3xl mx-auto space-y-8">
                        {/* Bio Section */}
                        {hasAuthorBio && (
                            <div className="bg-white dark:bg-dark-surface rounded-2xl p-8 border border-gray-100 dark:border-dark-border shadow-sm">
                                <h2 tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 font-sans tracking-[-0.015em] text-lg font-bold text-text-rich dark:text-dark-text-rich mb-4 flex items-center gap-2">
                                    <QuillIcon className="w-5 h-5 shrink-0 text-accent" aria-hidden="true" /> <span className="min-w-0 [overflow-wrap:anywhere]">About <bdi dir="auto">{authorName}</bdi></span>
                                </h2>
                                <p dir="auto" className="text-text-body dark:text-dark-text-body leading-relaxed text-lg whitespace-pre-line [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
                                    {authorBioText}
                                </p>
                            </div>
                        )}

                        {/* Favorite Genres */}
                        {hasFavoriteGenres && (
                            <div className="ww-author-favorite-genres bg-white dark:bg-dark-surface rounded-2xl p-8 border border-gray-100 dark:border-dark-border shadow-sm">
                                <h2 tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 font-sans tracking-[-0.015em] text-lg font-bold text-text-rich dark:text-dark-text-rich mb-4 flex items-center gap-2">
                                    <BookOpenIcon className="w-5 h-5 text-accent" /> Favorite Genres
                                </h2>
                                <div ref={favoriteGenreList} className="flex flex-wrap gap-2.5">
                                    {favoriteGenres.map(genre => (
                                        <a
                                            key={genre.label} dir="auto"
                                            href={`/genre/${encodeURIComponent(genre.value)}`}
                                            onClick={event => {
                                                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                                                const link = event.currentTarget;
                                                const href = link.getAttribute('href');
                                                if (event.defaultPrevented || !href) return;
                                                event.preventDefault();
                                                const entryId = readHistoryState().wordWeftEntryId;
                                                updateHistoryState({ wordWeftAuthorGenreReturn: entryId && event.detail === 0 && document.activeElement === link
                                                    ? { authorId, viewerId: currentUser?.id ?? null, entryId, href } : undefined });
                                                flushHistoryState();
                                                navigatePath(href);
                                            }}
                                            className="inline-flex min-h-11 items-center min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere] px-4 py-2 bg-accent/8 dark:bg-accent/15 text-accent font-sans font-semibold text-sm rounded-xl border border-accent/15 dark:border-accent/25"
                                        >
                                            {genre.label}
                                        </a>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Reading Stats (public) */}
                        {publicStats && showReadingActivity && (
                            <div className="bg-white dark:bg-dark-surface rounded-2xl p-8 border border-gray-100 dark:border-dark-border shadow-sm">
                                <h2 tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 font-sans tracking-[-0.015em] text-lg font-bold text-text-rich dark:text-dark-text-rich mb-6 flex items-center gap-2">
                                    <TrophyIcon className="w-5 h-5 text-accent" /> Reading Activity
                                </h2>
                                <div className={`grid grid-cols-2 max-[320px]:grid-cols-1 gap-4 ${publicChaptersRead === undefined ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
                                    <div className="text-center p-4 bg-background dark:bg-dark-background rounded-xl">
                                        <p className="font-sans font-extrabold text-2xl text-text-rich dark:text-dark-text-rich">{readerLevel ? <bdi dir="auto">{readerLevel}</bdi> : 'Unavailable'}</p>
                                        <p className="text-xs text-gray-500 mt-1 font-medium">Reader Level</p>
                                    </div>
                                    <div className="text-center p-4 bg-background dark:bg-dark-background rounded-xl">
                                        <p className="font-sans font-extrabold text-2xl text-text-rich dark:text-dark-text-rich">{formatReadingCount(publicWordsRead)}</p>
                                        <p className="text-xs text-gray-500 mt-1 font-medium">{publicWordsRead === 1 ? "Word Read" : "Words Read"}</p>
                                    </div>
                                    <div className="text-center p-4 bg-background dark:bg-dark-background rounded-xl">
                                        <p className="font-sans font-extrabold text-2xl text-text-rich dark:text-dark-text-rich">{formatReadingTime(publicMinutesRead, publicWordsRead)}</p>
                                        <p className="text-xs text-gray-500 mt-1 font-medium">Time Reading</p>
                                    </div>
                                    <div className="text-center p-4 bg-background dark:bg-dark-background rounded-xl">
                                        <p className="font-sans font-extrabold text-2xl text-text-rich dark:text-dark-text-rich">{formatReadingCount(publicBooksRead)}</p>
                                        <p className="text-xs text-gray-500 mt-1 font-medium">{publicBooksRead === 1 ? "Book Read" : "Books Read"}</p>
                                    </div>
                                    {publicChaptersRead !== undefined && <div className="min-w-0 text-center p-4 bg-background dark:bg-dark-background rounded-xl">
                                        <p className="font-sans font-extrabold text-2xl text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">{formatReadingCount(publicChaptersRead)}</p>
                                        <p className="text-xs text-gray-500 mt-1 font-medium">{publicChaptersRead === 1 ? "Chapter Read" : "Chapters Read"}</p>
                                    </div>}
                                </div>
                            </div>
                        )}

                        {/* Details Card */}
                        {(joinDate || profileLocation || website) && (
                            <div className="ww-author-details-card bg-white dark:bg-dark-surface rounded-2xl p-8 border border-gray-100 dark:border-dark-border shadow-sm">
                                <h2 tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 font-sans tracking-[-0.015em] text-lg font-bold text-text-rich dark:text-dark-text-rich mb-4 flex items-center gap-2">
                                    <UserGroupIcon className="w-5 h-5 text-accent" /> Details
                                </h2>
                                <div className="space-y-3">
                                    {joinDate && (
                                        <div className="flex items-center gap-3 text-text-body dark:text-dark-text-body">
                                            <CalendarIcon className="w-5 h-5 text-gray-400 flex-shrink-0" />
                                            <span>Member since <strong className="text-text-rich dark:text-dark-text-rich"><time dateTime={joinDate.month}>{joinDate.label}</time></strong></span>
                                        </div>
                                    )}
                                    {profileLocation && (
                                        <div className="flex items-center gap-3 text-text-body dark:text-dark-text-body">
                                            <MapPinIcon className="w-5 h-5 text-gray-400 flex-shrink-0" />
                                            <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{profileLocation}</span>
                                        </div>
                                    )}
                                    {website && (
                                        <div className="flex items-center gap-3 text-text-body dark:text-dark-text-body">
                                            <LinkIcon className="w-5 h-5 text-gray-400 flex-shrink-0" />
                                            <a
                                                href={website.href}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="min-w-0 [overflow-wrap:anywhere] rounded-md text-accent hover:underline hover:text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[640px]:block max-[640px]:min-h-11 max-[640px]:min-w-11 max-[640px]:content-center"
                                            >
                                                <bdi dir="ltr" title={website.href}>{websiteLabel}</bdi> <small className="whitespace-nowrap">(new tab)</small>
                                            </a>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
            
            </div>

            <ConnectionsModal
                dialogId="author-connections-dialog"
                isOpen={!!connectionModalType}
                onClose={() => { resumedPublicConnectionVisit.current = undefined; setConnectionModalType(null); }}
                resumeVisit={resumedPublicConnectionVisit.current}
                title={connectionModalType === 'followers' ? 'Followers' : 'Following'}
                subjectName={authorName}
                userId={author.id}
                viewerId={currentUser?.id}
                onSignIn={onSignIn}
                type={connectionModalType || 'followers'}
                reportedTotal={connectionModalType === 'following' ? author.followingCount : author.followersCount}
                onOwnUnfollow={currentUser?.id === author.id ? targetId => {
                    onFollowingChange?.(targetId, false, true);
                    setAuthor(current => current?.id === author.id && typeof current.followingCount === 'number'
                        && Number.isSafeInteger(current.followingCount) && current.followingCount > 0
                        ? { ...current, followingCount: current.followingCount - 1 }
                        : current);
                } : undefined}
                onOpenProfile={visit => {
                    if (connectionModalType && window.location.pathname === authorPath(authorId)) {
                        updateHistoryState({ wordWeftPublicAuthorConnections: { authorId, viewerId: currentUser?.id ?? null, list: connectionModalType, visit } });
                    }
                }}
            />
            
            <ReportModal isOpen={isReportOpen} onClose={() => setIsReportOpen(false)} targetType="USER" targetId={author.id} targetLabel="Profile" targetTitle={authorName} />
            <Footer />

            {/* Author profile share modal */}
            {author && (
                <AuthorShareModal
                    dialogId="author-portfolio-share-dialog"
                    isOpen={isShareOpen}
                    onClose={() => setIsShareOpen(false)}
                    author={authorName === author.name ? author : { ...author, name: authorName }}
                    authorBooks={listedBooks}
                    authorBooksIncomplete={bookListIncomplete}
                    authorBooksPartialRetry={partialBooksLoading ? 'checking' : partialBooksFailed ? 'failed' : partialBooksStillIncomplete ? 'incomplete' : undefined}
                    onRetryAuthorBooks={() => {
                        if (booksLoading || partialBooksLoading || partialBooksRetry.current) return;
                        if (bookListIncomplete) partialBooksRetry.current = { authorId };
                        setBooksLoadAttempt(value => value + 1);
                    }}
                    authorBooksStatus={booksLoading ? "loading" : booksLoadError ? "error" : "ready"}
                />
            )}
        </div>
    );
};
