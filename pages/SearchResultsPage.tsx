import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal, navigatePath, revealNavigationResultLabel } from '../utils/navigation';

import '../styles/discovery-controls.css';
import { canRunSearch, meetsMinimumSearchLength, SEARCH_QUERY_LIMIT, searchRecovery, type AvailableGenre } from '../utils/discoveryFilters';
import React, { useState, useEffect, useLayoutEffect, useCallback } from 'react';
import type { SearchBookResult, SearchAuthorResult, SearchPaginatedResult } from '../types';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { StarIcon } from '../components/icons/Icons';
import AdUnit from '../components/AdUnit';
import { Footer } from '../components/Footer';
import { Search, ArrowRight, X } from 'lucide-react';
import { ResilientImage } from '../components/ResilientImage';
import { hasConflictingStoryRating } from '../components/BookCard';
import { createLatestRequestGate } from '../utils/runtimeLifecycle';
import { countLabel } from '../utils/profilePresentation';
import { readerPassageExcerpt } from '../utils/readingTools';
import { formatAuthorBio } from '../utils/authorBio';
import { hasManuscriptMarkup, manuscriptPlainText } from '../utils/manuscriptText';

type SearchTab = 'all' | 'books' | 'authors';
type SearchSection<T> = SearchPaginatedResult<T> & { earlierReportedTotal?: number };
type SearchPageResult = {
    books?: SearchSection<SearchBookResult>;
    authors?: SearchSection<SearchAuthorResult>;
    unavailable?: Exclude<SearchTab, 'all'>;
};
function previewWithReturnedResult<T extends { id: string }>(items: T[], limit: number, returnedId?: string) {
    const preview = items.slice(0, limit);
    if (!returnedId || preview.some(item => item.id === returnedId)) return preview;
    const returned = items.find(item => item.id === returnedId);
    return returned ? [...preview, returned] : preview;
}

const BOOK_PREVIEW_LIMIT = 6;
const USER_PREVIEW_LIMIT = 4;
const unconfirmedSearchPage = 'WordWeft couldn’t confirm which results page it received.';
const unconfirmedEmptySearchPage = 'WordWeft couldn’t confirm whether this page has results. Try loading it again.';

function uniqueSearchSection<T extends { id: string }>(section: { items: T[]; page: number; totalPages: number; total: number; incompleteItems?: boolean }) {
    const items = mergeSearchPage([], section.items);
    const completeSinglePage = section.page === 0 && section.totalPages === 1 && section.total === section.items.length && !section.incompleteItems;
    return { ...section, items, total: completeSinglePage ? items.length : section.total };
}

async function loadSearchPage(query: string, scope: SearchTab, page: number): Promise<SearchPageResult> {
    const raw = await api.searchFull(query, scope, page, 12);
    const numberFromSearch = (value: unknown) => {
        if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return undefined;
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) ? parsed : undefined;
    };
    const normalizePage = <T extends { page: number; total: number; totalPages: number }>(section?: T): T | undefined =>
        section && { ...section, page: numberFromSearch(section.page) ?? section.page, total: numberFromSearch(section.total) ?? section.total, totalPages: numberFromSearch(section.totalPages) ?? section.totalPages };
    const data = raw && { ...raw, books: normalizePage(raw.books), authors: normalizePage(raw.authors) };
    const usable = (section: unknown): section is { items: unknown[] } =>
        !!section && typeof section === 'object' && 'items' in section && Array.isArray(section.items);
    const matchesAllPage = (section: { page: number }) => scope !== 'all' || !Number.isSafeInteger(section.page) || section.page === page;
    const books = usable(data?.books) && matchesAllPage(data.books) && !(data.books?.incompleteItems && !data.books.items.length) ? data.books : undefined;
    const authors = usable(data?.authors) && matchesAllPage(data.authors) && !(data.authors?.incompleteItems && !data.authors.items.length) ? data.authors : undefined;
    if (scope === 'books' ? !books : scope === 'authors' ? !authors : (!books && !authors)) {
        throw new Error('The search response couldn’t be read. Please try again.');
    }
    const scopedPage = scope === 'books' ? books : scope === 'authors' ? authors : undefined;
    if (scopedPage && page > 0 && !Number.isSafeInteger(scopedPage.page)) {
        throw new Error(unconfirmedSearchPage);
    }
    if (scopedPage && Number.isSafeInteger(scopedPage.page) && scopedPage.page !== page) {
        if (page === 0) throw new Error('WordWeft received a different search page. Try loading the first results again.');
        throw new Error(scopedPage.page < page
            ? 'WordWeft received an older search page instead of the next one.'
            : 'WordWeft received a later search page instead of the next one. Try loading more results again.');
    }
    if (scopedPage && page > 0 && !scopedPage.items.length && !Number.isSafeInteger(scopedPage.totalPages)) {
        throw new Error(unconfirmedEmptySearchPage);
    }
    const unavailable = scope === 'all' && !books ? 'books'
        : scope === 'all' && !authors ? 'authors' : undefined;
    return { books: books && scope !== 'authors' ? uniqueSearchSection(books) : undefined, authors: authors && scope !== 'books' ? uniqueSearchSection(authors) : undefined, unavailable };
}

function mergeSearchPage<T extends { id: string }>(previous: T[], incoming: T[]): T[] {
    const seen = new Set(previous.map(item => item.id));
    return [...previous, ...incoming.filter(item => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
    })];
}

function canCheckUnconfirmedSearchPage(section: SearchSection<unknown> | undefined, page: number) {
    const reported = Number.isSafeInteger(section?.total) ? section?.total : section?.earlierReportedTotal;
    return Boolean(section?.items.length && (!Number.isSafeInteger(section.totalPages) || section.totalPages <= page)
        && typeof reported === 'number' && Number.isSafeInteger(reported) && reported > section.items.length);
}

function appendSearchSection<T extends { id: string }>(previous: SearchSection<T> | undefined, incoming: SearchSection<T>): SearchSection<T> {
    // If the latest page omits pagination details, keep just enough earlier
    // evidence for a manual check. Do not display it as the current total.
    const earlierReportedTotal = Number.isSafeInteger(incoming.total) || Number.isSafeInteger(incoming.totalPages)
        ? undefined : Number.isSafeInteger(previous?.total) ? previous?.total : previous?.earlierReportedTotal;
    return {
        ...incoming,
        items: mergeSearchPage(previous?.items ?? [], incoming.items),
        incompleteItems: previous?.incompleteItems || incoming.incompleteItems,
        earlierReportedTotal,
    };
}

export const SearchResultsPage: React.FC<{ searchQuery?: string; viewerId?: string | null }> = ({ searchQuery = '', viewerId = null }) => {
    const { trackEvent } = useAnalytics();
    const [query, setQuery] = useState(searchQuery);
    const [journey] = useState(() => readHistoryState()?.wordWeftSearch?.path === window.location.href && readHistoryState().wordWeftSearch?.viewerId === viewerId ? readHistoryState().wordWeftSearch : null);
    const [activeTab, setActiveTab] = useState<SearchTab>(['all', 'books', 'authors'].includes(journey?.tab) ? journey.tab : 'all');
    const [genres, setGenres] = useState<AvailableGenre[]>([]);
    const restorePageRef = React.useRef(Math.min(50, Math.max(0, Number(journey?.page) || 0)));
    const journeyPathRef = React.useRef(window.location.href);
    const loadedScopes = React.useRef<{ viewerId: string | null; query: string; pages: Partial<Record<'books' | 'authors', number>> }>({ viewerId, query: searchQuery.trim(), pages: {} });
    const [results, setResults] = useState<SearchPageResult>({});
    const [returnedPreviewResult, setReturnedPreviewResult] = useState<{ kind: 'story' | 'profile'; id: string } | null>(null);
    const displayedResults = React.useRef(results);
    displayedResults.current = results;
    const [resultCounts, setResultCounts] = useState<{ query: string; books?: number; authors?: number }>({ query: '' });
    const [isLoading, setIsLoading] = useState(false);
    const [loadingPage, setLoadingPage] = useState(0);
    const [currentPage, setCurrentPage] = useState(0);
    const [inputValue, setInputValue] = useState(typeof journey?.input === 'string' ? journey.input : searchQuery);
    const [searchError, setSearchError] = useState('');
    const [retainScopeDuringRetry, setRetainScopeDuringRetry] = useState<{ query: string; tab: SearchTab; viewer: string | null } | null>(null);
    const [inlineRetry, setInlineRetry] = useState(false);
    const [inlineRetryHasNewResults, setInlineRetryHasNewResults] = useState(false);
    const inlineRetryButton = React.useRef<HTMLButtonElement>(null);
    const inlineRetryReceipt = React.useRef<HTMLParagraphElement>(null);
    const [searchPasteWarning, setSearchPasteWarning] = useState(false);
    const resultsSearchInput = React.useRef<HTMLInputElement>(null);
    const searchRetryButton = React.useRef<HTMLButtonElement>(null);
    const searchRetryLoading = React.useRef<HTMLDivElement>(null);
    const searchRetryFocus = React.useRef<{ query: string; tab: SearchTab; viewer: string | null; trigger: HTMLButtonElement } | null>(null);
    const requestGateRef = React.useRef(createLatestRequestGate());
    const loadingRef = React.useRef(false);
    const resultsContainerRef = React.useRef<HTMLDivElement>(null);
    const loadMoreButtonRef = React.useRef<HTMLButtonElement>(null);
    const [emptyFinalPage, setEmptyFinalPage] = useState(false);
    const [newPageCount, setNewPageCount] = useState<{ tab: 'books' | 'authors'; count: number } | null>(null);
    const searchEndNotice = React.useRef<HTMLParagraphElement>(null);
    const loadMoreFocusRef = React.useRef<{ tab: 'books' | 'authors'; nextIndex: number } | null>(null);

    useEffect(() => { journeyPathRef.current = window.location.href; if (query !== searchQuery) { setQuery(searchQuery); setInputValue(searchQuery); setSearchPasteWarning(false); } }, [searchQuery]);
    useEffect(() => {
        let active = true;
        api.getGenresRanked().then(value => {
            if (!active || !Array.isArray(value)) return;
            const available = new Map<string, AvailableGenre>();
            for (const item of value) {
                if (!item || typeof item.name !== 'string' || !item.name.trim()) continue;
                const rawCount: unknown = item.bookCount;
                const bookCount = typeof rawCount === 'string' && /^\d+$/.test(rawCount.trim()) ? Number(rawCount) : rawCount;
                if (typeof bookCount !== 'number' || !Number.isSafeInteger(bookCount) || bookCount <= 0) continue;
                const name = item.name.trim();
                const display = name.normalize('NFC');
                const key = display.toLocaleLowerCase();
                const readCount = Number.isSafeInteger(item.readCount) && item.readCount >= 0 ? item.readCount : 0;
                const prior = available.get(key);
                if (!prior || bookCount > prior.bookCount || (bookCount === prior.bookCount && readCount > prior.readCount)) {
                    available.set(key, { name, displayName: decodeDisplayEntities(display).trim() || display, bookCount, readCount });
                }
            }
            setGenres([...available.values()]);
        }).catch(() => {});
        return () => { active = false; };
    }, []);

    const fetchResults = useCallback(async (q: string, tab: SearchTab, page: number, keepReadable = false, retainScopeOnRetry = false) => {
        setRetainScopeDuringRetry(retainScopeOnRetry ? { query: q, tab, viewer: viewerId } : null);
        setInlineRetry(keepReadable);
        setInlineRetryHasNewResults(false);
        setNewPageCount(null);
        if (!canRunSearch(q)) { requestGateRef.current.invalidate(); setResults({}); setSearchError(''); setIsLoading(false); loadingRef.current = false; return; }
        if (loadingRef.current && page > 0) return;
        if (page === 0) {
            loadMoreFocusRef.current = null;
            setEmptyFinalPage(false);
        }
        const requestId = requestGateRef.current.begin();
        loadingRef.current = true;
        setLoadingPage(page);
        setIsLoading(true);
        setSearchError('');
        try {
            const data = await loadSearchPage(q, tab, page);
            // Only the active request can consume the saved browser Back target.
            if (!requestGateRef.current.isLatest(requestId)) return;
            let loadedPage = page;
            if (page === 0) {
                const restore = restorePageRef.current;
                restorePageRef.current = 0;
                const mayReplayVisitedPage = () => (data.books?.totalPages || 0) > loadedPage + 1
                    || (data.authors?.totalPages || 0) > loadedPage + 1
                    || (tab !== 'all' && canCheckUnconfirmedSearchPage(tab === 'books' ? data.books : data.authors, loadedPage));
                while (loadedPage < restore && requestGateRef.current.isLatest(requestId) && mayReplayVisitedPage()) {
                    try {
                        const next = await loadSearchPage(q, tab, loadedPage + 1);
                        if (data.books && next.books) data.books = appendSearchSection(data.books, next.books);
                        if (data.authors && next.authors) data.authors = appendSearchSection(data.authors, next.authors);
                        loadedPage++;
                    } catch (restoreError) {
                        if (!requestGateRef.current.isLatest(requestId)) return;
                        if (keepReadable) throw restoreError;
                        setLoadingPage(loadedPage + 1);
                        setSearchError(restoreError instanceof Error ? restoreError.message : 'More results are unavailable. Please try again.');
                        break;
                    }
                }
            }
            if (!requestGateRef.current.isLatest(requestId)) return;
            if (page === 0 && keepReadable && loadedScopes.current.viewerId === viewerId && loadedScopes.current.query === q.trim()) {
                // An incomplete retry cannot establish that a previously readable result is gone.
                // Prefer fresh details for results that appear in both replies.
                const earlier = displayedResults.current;
                if (data.books?.incompleteItems && earlier.books) {
                    data.books = { ...data.books, items: mergeSearchPage(data.books.items, earlier.books.items) };
                }
                if (data.authors?.incompleteItems && earlier.authors) {
                    data.authors = { ...data.authors, items: mergeSearchPage(data.authors.items, earlier.authors.items) };
                }
            }
            const visibleBookCount = page > 0 && data.books ? mergeSearchPage(displayedResults.current.books?.items ?? [], data.books.items).length : data.books?.items.length;
            const visibleAuthorCount = page > 0 && data.authors ? mergeSearchPage(displayedResults.current.authors?.items ?? [], data.authors.items).length : data.authors?.items.length;
            const verifiedTotal = (section: { total: number; page: number; totalPages: number }, visible: number | undefined) => {
                const { total, page: sectionPage, totalPages } = section;
                if (!Number.isSafeInteger(total) || total < (visible ?? 0)) return undefined;
                const confirmedFinalPage = Number.isSafeInteger(sectionPage) && Number.isSafeInteger(totalPages)
                    && (sectionPage > 0 || tab !== 'all' && sectionPage === 0) && sectionPage === totalPages - 1;
                return confirmedFinalPage && visible !== undefined && total !== visible ? undefined : total;
            };
            setResultCounts(previous => ({
                ...(previous.query === q.trim() ? previous : {}),
                query: q.trim(),
                ...(data.books ? { books: verifiedTotal(data.books, visibleBookCount) } : data.unavailable === 'books' ? { books: undefined } : {}),
                ...(data.authors ? { authors: verifiedTotal(data.authors, visibleAuthorCount) } : data.unavailable === 'authors' ? { authors: undefined } : {}),
            }));
            if (page === 0) {
                if (keepReadable) {
                    const earlier = displayedResults.current;
                    const isNew = (fresh?: { id: string }[], previous?: { id: string }[]) => {
                        const seen = new Set(previous?.map(item => item.id));
                        return fresh?.some(item => !seen.has(item.id)) ?? false;
                    };
                    setInlineRetryHasNewResults(isNew(data.books?.items, earlier.books?.items)
                        || isNew(data.authors?.items, earlier.authors?.items));
                }
                if (keepReadable && data.unavailable) {
                    const earlier = displayedResults.current;
                    setResults({
                        ...data,
                        ...(data.unavailable === 'books' && earlier.books ? { books: { ...earlier.books, incompleteItems: true } } : {}),
                        ...(data.unavailable === 'authors' && earlier.authors ? { authors: { ...earlier.authors, incompleteItems: true } } : {}),
                    });
                } else setResults(data);
            } else {
                const nextPage = tab === 'books' ? data.books : tab === 'authors' ? data.authors : undefined;
                const priorItems = tab === 'books' ? displayedResults.current.books?.items : displayedResults.current.authors?.items;
                const priorIds = new Set(priorItems?.map(item => item.id) ?? []);
                const additions = nextPage ? new Set(nextPage.items.filter(item => !priorIds.has(item.id)).map(item => item.id)).size : 0;
                const newItems = additions > 0;
                const hasAnotherConfirmedPage = !!nextPage && Number.isSafeInteger(nextPage.page)
                    && Number.isSafeInteger(nextPage.totalPages) && nextPage.page < nextPage.totalPages - 1;
                if (tab !== 'all' && (newItems || (hasAnotherConfirmedPage && !nextPage?.incompleteItems))) {
                    setNewPageCount({ tab, count: additions });
                }
                setEmptyFinalPage(!!nextPage && !newItems
                    && Number.isSafeInteger(nextPage.page) && Number.isSafeInteger(nextPage.totalPages)
                    && nextPage.page >= nextPage.totalPages - 1);
                // Append results for "load more"
                setResults(prev => ({
                    books: data.books ? appendSearchSection(prev.books, data.books) : prev.books,
                    authors: data.authors ? appendSearchSection(prev.authors, data.authors) : prev.authors,
                }));
            }
            if (loadedScopes.current.viewerId !== viewerId || loadedScopes.current.query !== q.trim()) loadedScopes.current = { viewerId, query: q.trim(), pages: {} };
            if (tab !== 'all') loadedScopes.current.pages[tab] = loadedPage;
            setCurrentPage(loadedPage);
        } catch (e) {
            if (requestGateRef.current.isLatest(requestId)) {
                console.error('Search error:', e);
                setSearchError(e instanceof Error ? e.message : 'Search is unavailable. Please try again.');
            }
        } finally {
            if (requestGateRef.current.isLatest(requestId)) {
                loadingRef.current = false;
                setIsLoading(false);
            }
        }
    }, [viewerId]);

    useEffect(() => () => requestGateRef.current.invalidate(), [viewerId]);

    useEffect(() => {
        setCurrentPage(0);
        fetchResults(query, activeTab, 0);
    }, [query, activeTab, fetchResults]);

    useEffect(() => {
        if (window.location.href !== journeyPathRef.current) return;
        // A pending or failed first page cannot disprove an unconsumed Back target.
        // Loading more still preserves the pages the reader can already open.
        const preserveBackTarget = loadingPage === 0 && (isLoading || (Boolean(searchError) && restorePageRef.current > 0));
        const page = preserveBackTarget ? restorePageRef.current : currentPage;
        updateHistoryState({ wordWeftSearch: { path: window.location.href, viewerId, tab: activeTab, page, input: inputValue } });
    }, [activeTab, currentPage, inputValue, isLoading, loadingPage, searchError, viewerId]);

    const composingSearch = React.useRef(false);
    const composingSearchEnter = React.useRef(false);
    const composingSearchTimer = React.useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(composingSearchTimer.current), []);

    const handleSearch = (e: React.FormEvent) => {
        e.preventDefault();
        if (composingSearch.current || composingSearchEnter.current) return;
        const nextQuery = inputValue.trim();
        if (nextQuery && !canRunSearch(nextQuery)) {
            resultsSearchInput.current?.focus({ preventScroll: true });
            return;
        }
        if (nextQuery && nextQuery === query.trim() && loadingPage === 0 && (searchError || unconfirmedEmpty)) {
            if (!loadingRef.current) void fetchResults(nextQuery, activeTab, 0);
            return;
        }
        // Equivalent URLs can encode spaces as "+" or "%20". Re-submitting
        // the same term should not create a second entry or reload its results.
        if (nextQuery && nextQuery === query.trim()) return;
        restorePageRef.current = 0;
        setQuery(nextQuery);
        const destination = `/search${nextQuery ? `?q=${encodeURIComponent(nextQuery)}` : ''}`;
        const previousEntry = readHistoryState().wordWeftEntryId;
        navigatePath(destination);
        const nextEntry = readHistoryState().wordWeftEntryId;
        // Only this form's new history entry inherits the scope, never its old results or page count.
        if (meetsMinimumSearchLength(nextQuery) && activeTab !== 'all' && nextEntry && nextEntry !== previousEntry
            && window.location.pathname + window.location.search === destination) {
            updateHistoryState({ wordWeftSearch: { path: window.location.href, viewerId, tab: activeTab, page: 0, input: nextQuery } });
        }
    };

    const handleLoadMore = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (loadingRef.current) return;
        const nextPage = currentPage + 1;
        if (activeTab !== 'all' && event.currentTarget.matches(':focus-visible')) {
            loadMoreFocusRef.current = { tab: activeTab, nextIndex: activeTab === 'books' ? (results.books?.items.length ?? 0) : (results.authors?.items.length ?? 0) };
        }
        fetchResults(query, activeTab, nextPage);
    };

    const bookResults = results.books?.items || [];
    const authorResults = results.authors?.items || [];
    const countsForQuery = resultCounts.query === query.trim() ? resultCounts : undefined;
    const totalBooks = countsForQuery?.books ?? 0;
    const totalAuthors = countsForQuery?.authors ?? 0;
    const totalResults = countsForQuery?.books !== undefined && countsForQuery?.authors !== undefined
        ? totalBooks + totalAuthors
        : 0;
    const hasMoreBooks = (results.books?.page ?? 0) < (results.books?.totalPages ?? 0) - 1;
    const hasMoreAuthors = (results.authors?.page ?? 0) < (results.authors?.totalPages ?? 0) - 1;
    const hasMore = activeTab === 'books' ? hasMoreBooks : activeTab === 'authors' ? hasMoreAuthors : (hasMoreBooks || hasMoreAuthors);
    const currentSection = activeTab === 'books' ? results.books : activeTab === 'authors' ? results.authors : undefined;
    // A failed first scoped page does not invalidate already readable results for this search.
    const retryingEarlierScope = isLoading && retainScopeDuringRetry?.query === query
        && retainScopeDuringRetry.tab === activeTab && retainScopeDuringRetry.viewer === viewerId;
    const showEarlierScopeResults = Boolean((searchError || retryingEarlierScope) && loadingPage === 0 && !inlineRetry && currentSection?.items.length &&
        loadedScopes.current.viewerId === viewerId && loadedScopes.current.query === query.trim());
    const isResultEndUnconfirmed = !!currentSection?.items.length && (
        !Number.isSafeInteger(currentSection.totalPages) || currentSection.totalPages <= currentPage);
    const canCheckForMore = canCheckUnconfirmedSearchPage(currentSection, currentPage);
    const finalCountMismatch = !!currentSection && !hasMore && !isResultEndUnconfirmed && currentSection.page === currentPage
        && Number.isSafeInteger(currentSection.total) && currentSection.total > currentSection.items.length;
    const bookPreview = previewWithReturnedResult(bookResults, BOOK_PREVIEW_LIMIT, returnedPreviewResult?.kind === 'story' ? returnedPreviewResult.id : undefined);
    const authorPreview = previewWithReturnedResult(authorResults, USER_PREVIEW_LIMIT, returnedPreviewResult?.kind === 'profile' ? returnedPreviewResult.id : undefined);
    const bookPreviewHasMore = hasMoreBooks || bookResults.length > bookPreview.length || totalBooks > bookResults.length;
    const authorPreviewHasMore = hasMoreAuthors || authorResults.length > authorPreview.length || totalAuthors > authorResults.length;
    const bookPreviewTotal = Number.isSafeInteger(totalBooks) && totalBooks >= Math.max(bookResults.length, bookPreview.length + 1)
        ? ` ${totalBooks.toLocaleString()}` : '';
    const authorPreviewTotal = Number.isSafeInteger(totalAuthors) && totalAuthors >= Math.max(authorResults.length, authorPreview.length + 1)
        ? ` ${totalAuthors.toLocaleString()}` : '';

    useEffect(() => {
        const pending = loadMoreFocusRef.current;
        if (isLoading || !pending) return;
        loadMoreFocusRef.current = null;
        const button = loadMoreButtonRef.current;
        if (document.activeElement !== document.body && document.activeElement !== button) return;
        const selector = pending.tab === 'books' ? '.search-book-card' : '.search-author-card';
        const cards = resultsContainerRef.current?.querySelectorAll<HTMLElement>(selector);
        const firstNewCard = cards?.[pending.nextIndex];
        if (firstNewCard) {
            firstNewCard.focus({ preventScroll: true });
            revealNavigationResultLabel(firstNewCard, firstNewCard.querySelector('h3') ?? firstNewCard, true);
            return;
        }
        const endNotice = searchEndNotice.current;
        if (endNotice && (emptyFinalPage || !button)) {
            endNotice.focus({ preventScroll: true });
            endNotice.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        if (button) {
            button.focus({ preventScroll: true });
            const recovery = searchError && loadingPage > 0 ? button.parentElement : null;
            if (!recovery && newPageCount?.tab === pending.tab && newPageCount.count === 0) {
                revealPlanningFieldFeedback(button, 'search-page-result-count');
            }
            if (recovery) requestAnimationFrame(() => {
                if (!recovery.isConnected || document.activeElement !== button) return;
                const box = recovery.getBoundingClientRect();
                window.scrollBy({ top: (box.top + box.bottom - window.innerHeight) / 2, behavior: 'instant' });
            });
            return;
        }
        resultsContainerRef.current?.querySelector<HTMLButtonElement>(`[data-search-tab="${pending.tab}"]`)?.focus();
    }, [isLoading, emptyFinalPage, loadingPage, newPageCount, searchError]);

    React.useLayoutEffect(() => {
        const retry = searchRetryFocus.current;
        if (!retry) return;
        if (retry.query !== query || retry.tab !== activeTab || retry.viewer !== viewerId) {
            searchRetryFocus.current = null;
            return;
        }
        const focused = document.activeElement;
        const mayMove = focused === document.body || focused === retry.trigger || focused === searchRetryLoading.current;
        if (isLoading) {
            const currentInlineButton = inlineRetryButton.current;
            if (inlineRetry && currentInlineButton === focused && currentInlineButton === retry.trigger) {
                revealPlanningFieldFeedback(currentInlineButton, 'search-incomplete-results');
            }
            const loading = searchRetryLoading.current;
            if (mayMove && !inlineRetry && loading && loading !== focused) {
                loading.focus({ preventScroll: true });
                loading.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
            return;
        }
        searchRetryFocus.current = null;
        if (!mayMove) return;
        const target = (inlineRetry ? inlineRetryButton.current ?? inlineRetryReceipt.current : null) ?? (searchError && loadingPage === 0 ? searchRetryButton.current
            : resultsContainerRef.current?.querySelector<HTMLElement>('a[data-search-book-result], a.search-author-card, [data-search-empty-heading]'));
        if (target?.hasAttribute('data-search-empty-heading')) {
            target.focus({ preventScroll: true });
            const { top, bottom } = target.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            if (top < 96 || bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
        } else target?.focus();
    }, [isLoading, searchError, loadingPage, query, activeTab, viewerId, inlineRetry]);

    const submittedQueryTooLong = query.trim().length > SEARCH_QUERY_LIMIT;
    const recovery = searchRecovery(submittedQueryTooLong ? '' : query, genres);
    const emptyResults = activeTab === 'books' ? bookResults.length === 0
        : activeTab === 'authors' ? authorResults.length === 0
            : bookResults.length === 0 && authorResults.length === 0;
    const reportedEmptyMatches = (activeTab !== 'authors' && totalBooks > 0) || (activeTab !== 'books' && totalAuthors > 0);
    const emptyScopeUnconfirmed = (section: SearchPageResult['books'] | SearchPageResult['authors']) =>
        !!section && section.items.length === 0 && ((section.total !== 0 && section.totalPages !== 0) || section.totalPages > 1);
    // An empty payload with no confirmed total or end is not a confirmed no-match result.
    const unconfirmedEmpty = emptyResults && (reportedEmptyMatches
        || (activeTab !== 'authors' && emptyScopeUnconfirmed(results.books))
        || (activeTab !== 'books' && emptyScopeUnconfirmed(results.authors)));
    const emptySearchHeading = unconfirmedEmpty
        ? reportedEmptyMatches ? 'Search matches couldn’t be loaded' : 'Search results couldn’t be confirmed'
        : null;
    const submittedTerm = query.trim();
    const draftTerm = inputValue.trim();
    const draftIsTooLong = draftTerm.length > SEARCH_QUERY_LIMIT;
    const draftIsTooShort = Boolean(draftTerm) && !meetsMinimumSearchLength(draftTerm);
    const draftDiffers = meetsMinimumSearchLength(submittedTerm) && draftTerm !== submittedTerm;
    const clearedDraft = draftDiffers && !draftTerm;
    const showingSubmittedResults = !emptyResults && (loadingPage > 0 || (!isLoading && !searchError));
    const otherMatches = activeTab === 'books' ? totalAuthors : activeTab === 'authors' ? totalBooks : 0;
    const emptyLabel = activeTab === 'books' || (activeTab === 'all' && results.unavailable === 'authors') ? 'books'
        : activeTab === 'authors' || (activeTab === 'all' && results.unavailable === 'books') ? 'users' : 'results';
    const activateScope = (scope: SearchTab) => {
        if (activeTab === scope) return;
        restorePageRef.current = scope !== 'all' && loadedScopes.current.viewerId === viewerId && loadedScopes.current.query === query.trim()
            ? Math.min(50, loadedScopes.current.pages[scope] ?? 0) : 0;
        setActiveTab(scope);
        setCurrentPage(0);
    };
    const openPreviewScope = (scope: 'books' | 'authors', event: React.MouseEvent<HTMLButtonElement>) => {
        activateScope(scope);
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
            resultsContainerRef.current?.querySelector<HTMLButtonElement>(`[data-search-tab="${scope}"]`)?.focus();
        }
    };
    const [returnedResultUnavailable, setReturnedResultUnavailable] = useState<{ id: string; kind: 'story' | 'profile'; keyboard: boolean; unconfirmed: boolean } | null>(null);
    const missingSearchResultNotice = React.useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const notice = missingSearchResultNotice.current;
        if (!notice || !returnedResultUnavailable || returnedResultUnavailable.keyboard || document.activeElement !== document.body) return;
        const bounds = notice.getBoundingClientRect();
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) notice.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [returnedResultUnavailable]);
    useEffect(() => { setReturnedResultUnavailable(null); }, [query, inputValue, activeTab, viewerId]);
    useEffect(() => {
        const notice = returnedResultUnavailable;
        const section = notice?.kind === 'story' ? results.books : results.authors;
        if (!notice || !section) return;
        const index = section.items.findIndex(item => item.id === notice.id);
        if (index < 0) return;
        if (activeTab === 'all' && index >= (notice.kind === 'story' ? BOOK_PREVIEW_LIMIT : USER_PREVIEW_LIMIT)) {
            setReturnedPreviewResult({ kind: notice.kind, id: notice.id });
        }
        setReturnedResultUnavailable(null);
    }, [returnedResultUnavailable, results, activeTab]);
    useEffect(() => { setReturnedPreviewResult(null); }, [query, activeTab, viewerId]);
    const rememberVisitedResult = (event: React.MouseEvent<HTMLDivElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-search-book-result], a[data-search-author-result], .ww-search-recovery a') : null;
        const bookId = link?.dataset.searchBookResult;
        const authorId = link?.dataset.searchAuthorResult;
        const keyboard = event.detail === 0 && document.activeElement === link;
        const recoveryHref = link?.closest('.ww-search-recovery') ? link.getAttribute('href') : null;
        if (!bookId && !authorId && !recoveryHref) return;
        const entryId = readHistoryState().wordWeftEntryId;
        updateHistoryState({ wordWeftSearchReturn: entryId && (!recoveryHref || keyboard)
            ? { entryId, path: window.location.href, viewerId, keyboard, ...(bookId ? { bookId } : authorId ? { authorId } : { recoveryHref }) } : null });
    };
    useEffect(() => {
        if (!isCurrentHistoryTraversal() || isLoading || searchError) return;
        const state = readHistoryState();
        const destination = state.wordWeftSearchReturn;
        if (!destination || destination.entryId !== state.wordWeftEntryId || destination.path !== window.location.href ||
            destination.viewerId !== viewerId) return;
        if (typeof destination.recoveryHref === 'string') {
            if (!results.books && !results.authors) return;
            const target = resultsContainerRef.current?.querySelector<HTMLAnchorElement>(`.ww-search-recovery a[href="${CSS.escape(destination.recoveryHref)}"]`);
            if (!target) return;
            const frame = requestAnimationFrame(() => {
                updateHistoryState({ wordWeftSearchReturn: null });
                if (!target.isConnected || document.activeElement !== document.body) return;
                target.focus({ preventScroll: true });
                revealNavigationResultLabel(target, target, true);
            });
            return () => cancelAnimationFrame(frame);
        }
        const isStory = typeof destination.bookId === 'string';
        // On Back, wait for this result group before deciding that a card is gone.
        const section = isStory ? results.books : results.authors;
        if (!section) return;
        const id = isStory ? destination.bookId : destination.authorId;
        if (typeof id !== 'string' || !id) return;
        const attribute = isStory ? 'data-search-book-result' : 'data-search-author-result';
        const target = resultsContainerRef.current?.querySelector<HTMLAnchorElement>(`a[${attribute}="${CSS.escape(id)}"]`);
        const kind = isStory ? 'story' : 'profile';
        if (!target && activeTab === 'all' && section.items.some(item => item.id === id)
            && (returnedPreviewResult?.id !== id || returnedPreviewResult.kind !== kind)) {
            // The returned result may have shifted below the limited All preview.
            setReturnedPreviewResult({ kind, id });
            return;
        }
        const nextFocus = target ?? resultsContainerRef.current?.querySelector<HTMLInputElement>('.search-results-bar input');
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftSearchReturn: null });
            const keyboard = destination.keyboard !== false;
            if (!target) {
                setReturnedResultUnavailable({
                    id, kind, keyboard,
                    unconfirmed: Boolean(section.incompleteItems) || !Number.isSafeInteger(section.totalPages)
                        || section.page + 1 < section.totalPages || section.total > section.items.length,
                });
                if (!keyboard) return;
            }
            if (!nextFocus?.isConnected || document.activeElement !== document.body) return;
            if (keyboard) nextFocus.focus({ preventScroll: true });
            revealNavigationResultLabel(nextFocus, target?.querySelector('h3') ?? nextFocus, keyboard);
        });
        return () => cancelAnimationFrame(frame);
    }, [results, activeTab, isLoading, searchError, viewerId, returnedPreviewResult, genres]);

    const otherLabel = activeTab === 'books' ? (otherMatches === 1 ? 'user' : 'users') : (otherMatches === 1 ? 'book' : 'books');
    const tabs: { key: SearchTab; label: string; count?: number }[] = [
        { key: 'all', label: 'All', count: countsForQuery?.books !== undefined && countsForQuery?.authors !== undefined ? totalResults : undefined },
        { key: 'books', label: 'Books', count: countsForQuery?.books },
        { key: 'authors', label: 'Users', count: countsForQuery?.authors },
    ];

    const showLoadMore = !showEarlierScopeResults && activeTab !== 'all' && (hasMore || canCheckForMore);
    const pageResultNotice = newPageCount?.tab === activeTab ? <p id="search-page-result-count" role="status" className="wv-hint mt-3">{newPageCount.count === 0 ? `No new ${activeTab === 'books' ? 'books' : 'users'} appeared on that page. You can load the next page.`
                            : <>{newPageCount.count.toLocaleString()} more {activeTab === 'books' ? newPageCount.count === 1 ? 'book' : 'books' : newPageCount.count === 1 ? 'user' : 'users'} loaded.</>}</p> : null;

    return (
        <div className="search-results-page">
            <div ref={resultsContainerRef} onClickCapture={rememberVisitedResult} className="container mx-auto px-4 md:px-6 py-8">
                <div className="v2-search-heading"><p className="ww-page-eyebrow">Follow your curiosity</p><h1>Find your next story.</h1><p>Search story titles, genres, tags, summaries and descriptions, or people’s usernames and bios.</p></div>
                {/* Search Bar */}
                <form onSubmit={handleSearch} className={`search-results-bar${clearedDraft ? " flex-wrap" : ""}`} role="search" aria-label="Search WordWeft">
                    <svg className="search-results-bar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="11" cy="11" r="8" />
                        <path d="m21 21-4.35-4.35" />
                    </svg>
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                        <input
                            type="search"
                            dir="auto"
                            enterKeyHint="search"
                            maxLength={SEARCH_QUERY_LIMIT}
                            ref={resultsSearchInput}
                            aria-label="Search books and users"
                            aria-describedby={[(draftDiffers || draftIsTooShort) && "search-draft-hint", draftIsTooLong && "search-length-warning", searchPasteWarning && "search-paste-warning"].filter(Boolean).join(" ") || undefined}
                            onCompositionStart={() => { composingSearch.current = true; }}
                            onCompositionEnd={event => {
                                if (!composingSearch.current) { event.currentTarget.value = inputValue; return; }
                                composingSearch.current = false;
                                setInputValue(event.currentTarget.value);
                            }}
                            onKeyDown={event => {
                                // Chromium clears a nonempty search field on Escape, even when it
                                // already matches the results. Keep that query until the user edits it.
                                if (event.key === 'Escape' && (event.currentTarget.value || draftDiffers || searchPasteWarning) && !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
                                    !composingSearch.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                                    event.preventDefault();
                                    if (event.repeat) return;
                                    if (searchPasteWarning) setSearchPasteWarning(false);
                                    // A first unsubmitted draft has no prior results to protect.
                                    else if (draftDiffers || !query.trim()) setInputValue(query);
                                    return;
                                }
                                if (event.key !== 'Enter') return;
                                window.clearTimeout(composingSearchTimer.current);
                                // Ignore the implicit form submit without canceling the IME's own Enter.
                                composingSearchEnter.current = composingSearch.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
                                if (composingSearchEnter.current) composingSearchTimer.current = window.setTimeout(() => { composingSearchEnter.current = false; }, 0);
                            }}
                            value={inputValue}
                            onChange={event => {
                                if ((event.nativeEvent as InputEvent).isComposing && !composingSearch.current) {
                                    event.currentTarget.value = inputValue;
                                    return;
                                }
                                setSearchPasteWarning(false);
                                setInputValue(event.currentTarget.value);
                            }}
                            onPaste={event => {
                                const field = event.currentTarget;
                                const raw = event.clipboardData.getData('text/plain');
                                const pasted = raw.replace(/[\t\p{Zs}]*[\r\n]+(?:[\t\p{Zs}]+[\r\n]+)*[\t\p{Zs}]*/gu, ' ');
                                const start = field.selectionStart ?? field.value.length;
                                const end = field.selectionEnd ?? start;
                                const tooLong = field.value.length - (end - start) + pasted.length > SEARCH_QUERY_LIMIT;
                                if (tooLong || pasted !== raw) event.preventDefault();
                                setSearchPasteWarning(tooLong);
                                if (tooLong) {
                                    requestAnimationFrame(() => {
                                        const feedback = document.getElementById('search-paste-warning');
                                        if (!feedback || document.activeElement !== field) return;
                                        const bar = field.closest('form');
                                        if (!bar) return;
                                        const viewport = window.visualViewport;
                                        const offset = viewport?.offsetTop ?? 0;
                                        const viewportBottom = offset + (viewport?.height ?? window.innerHeight);
                                        const header = document.querySelector('.v2-nav-wrap');
                                        const dock = document.querySelector('.v2-bottom-nav');
                                        const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
                                        const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 8;
                                        const formTop = bar.getBoundingClientRect().top;
                                        const feedbackBottom = feedback.getBoundingClientRect().bottom;
                                        const shift = formTop < top || feedbackBottom - formTop > bottom - top
                                            ? formTop - top : Math.max(0, feedbackBottom - bottom);
                                        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                                    });
                                } else if (pasted !== raw) {
                                    field.setRangeText(pasted, start, end, 'end');
                                    setInputValue(field.value);
                                }
                            }}
                            placeholder="Search titles, genres, tags or people…"
                            className="search-results-bar-input min-w-0 [&::-webkit-search-cancel-button]:hidden"
                        />
                        {inputValue && <button type="button" aria-label="Clear search field" className="inline-grid min-h-11 min-w-11 shrink-0 place-items-center rounded-md hover:bg-black/5 focus-visible:outline focus-visible:outline-2 dark:hover:bg-white/10" onClick={() => {
                            composingSearch.current = false;
                            composingSearchEnter.current = false;
                            window.clearTimeout(composingSearchTimer.current);
                            setInputValue('');
                            setSearchPasteWarning(false);
                            const field = resultsSearchInput.current;
                            if (field) {
                                field.focus();
                                revealPlanningFieldFeedback(field, 'search-draft-hint');
                            }
                        }}><X size={18} aria-hidden="true" /></button>}
                    </div>
                    <button type="submit" className="search-results-bar-btn">Search</button>
                    {clearedDraft && <p id="search-draft-hint" className="wv-hint col-span-full basis-full !text-sm !leading-4 [overflow-wrap:anywhere]" role="status">
                        {showingSubmittedResults ? 'Still showing' : 'Last search:'} <strong><bdi dir="auto" className="inline-block max-w-[18ch] truncate align-bottom">“{submittedTerm}”</bdi></strong>. {showingSubmittedResults ? 'Choose Search to clear results.' : 'Choose Search to reset.'}{' '}
                        <button type="button" className="inline-flex min-h-11 items-center rounded px-2 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={() => {
                            setInputValue(query);
                            setSearchPasteWarning(false);
                            resultsSearchInput.current?.focus();
                        }}>Restore last search</button>
                    </p>}
                </form>

                {draftIsTooLong && <p id="search-length-warning" className="wv-hint mb-4 [overflow-wrap:anywhere]" role="status">This search is too long. Shorten it to {SEARCH_QUERY_LIMIT.toLocaleString()} characters or fewer before searching.</p>}
                {searchPasteWarning && <p id="search-paste-warning" className="wv-hint mb-4" role="status">Nothing was pasted. Search text can be up to {SEARCH_QUERY_LIMIT.toLocaleString()} characters.</p>}
                {!clearedDraft && (draftDiffers || draftIsTooShort) && <p id="search-draft-hint" className="wv-hint mb-4 [overflow-wrap:anywhere]" role="status">
                    {draftDiffers && <>{showingSubmittedResults ? 'Showing results for' : 'Last submitted search:'} <strong><bdi dir="auto">“{submittedTerm}”</bdi></strong>.{' '}</>}
                    {draftIsTooShort ? 'Enter at least two characters to run a new search.'
                        : 'Choose Search to run the text you’ve entered, or press Escape to restore your last search.'}
                </p>}
                {!submittedQueryTooLong && !canRunSearch(query) && <section className="v2-search-start" role="status"><Search size={28} /><h2>Every good story starts somewhere.</h2><p>Enter at least two characters to find stories and people. Or explore a shelf to see where it takes you.</p><a className="v2-button secondary" href="/category">Browse stories <ArrowRight size={16} /></a></section>}
                {returnedResultUnavailable && <p ref={missingSearchResultNotice} className="mt-3 text-sm text-text-body dark:text-dark-text-body" role="status">{returnedResultUnavailable.unconfirmed
                    ? <>WordWeft couldn’t confirm that {returnedResultUnavailable.kind} in the results it loaded.</>
                    : <>That {returnedResultUnavailable.kind} is no longer in these results.</>} Your search is still here.</p>}
                {/* Result types apply only to a valid submitted search. */}
                {canRunSearch(query) && <div className="search-results-tabs" role="group" aria-label="Search result types" onKeyDown={event => {
                    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
                        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !(event.target instanceof HTMLButtonElement)) return;
                    const controls = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-search-tab]')];
                    const index = controls.indexOf(event.target);
                    if (index < 0 || controls.length < 2) return;
                    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
                    const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 : step ? (index + controls.length + step) % controls.length : -1;
                    if (next < 0) return;
                    event.preventDefault();
                    controls[next].focus();
                }}>
                    {tabs.map((tab) => (
                        <button
                            key={tab.key}
                            type="button"
                            data-search-tab={tab.key}
                            aria-pressed={activeTab === tab.key}
                            aria-label={tab.label}
                            aria-describedby={tab.count !== undefined ? `search-scope-count-${tab.key}` : undefined}
                            className={`search-results-tab ${activeTab === tab.key ? 'search-results-tab-active' : ''}`}
                            onClick={() => activateScope(tab.key)}
                        >
                            {tab.label}
                            {tab.count !== undefined && <span id={`search-scope-count-${tab.key}`} className="search-results-tab-count"><span aria-hidden="true">{tab.count.toLocaleString()}</span><span className="sr-only">{tab.count.toLocaleString()} {tab.count === 1 ? "result" : "results"}</span></span>}
                        </button>
                    ))}
                </div>}

                <p className="sr-only" role="status" aria-atomic="true">
                    {!isLoading && !searchError && emptyResults && canRunSearch(query)
                        && (activeTab === 'books' ? results.books : activeTab === 'authors' ? results.authors : results.books || results.authors)
                        ? unconfirmedEmpty ? <>{emptySearchHeading} for <bdi dir="auto">{query}</bdi>.</>
                            : <>No {emptyLabel} found for <bdi dir="auto">{query}</bdi>.</> : null}
                </p>
                {/* Results */}
                {(searchError || retryingEarlierScope) && loadingPage === 0 && !inlineRetry && (
                    <div className={showEarlierScopeResults ? 'wv-hint mb-4' : 'search-results-empty'} role={retryingEarlierScope ? undefined : 'alert'}>
                        <h2 className="font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich mb-2">{retryingEarlierScope ? 'Checking search again' : 'Search could not be loaded'}</h2>
                        <p id="search-first-page-error" role={retryingEarlierScope ? "status" : undefined} dir="auto" className="text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">{searchError}{showEarlierScopeResults && <> The {activeTab === 'books' ? 'books' : 'users'} already found for this search are still below.</>}</p>
                        <button type="button" ref={searchRetryButton} aria-describedby="search-first-page-error" aria-disabled={retryingEarlierScope || undefined} aria-busy={retryingEarlierScope || undefined} className="search-results-load-more-btn mt-5" onClick={event => {
                            if (loadingRef.current) return;
                            if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                searchRetryFocus.current = { query, tab: activeTab, viewer: viewerId, trigger: event.currentTarget };
                            }
                            void fetchResults(query, activeTab, 0, false, showEarlierScopeResults);
                        }}>{retryingEarlierScope ? 'Trying again…' : 'Try again'}</button>
                        <button type="button" className="ww-recovery-action mt-2 min-h-11 focus-visible:outline focus-visible:outline-2" onClick={() => {
                            const search = resultsSearchInput.current;
                            search?.focus({ preventScroll: true });
                            search?.select();
                            search?.scrollIntoView({ block: 'center', behavior: 'instant' });
                        }}>Edit search</button>
                    </div>
                )}
                {searchError && loadingPage === 0 && !inlineRetry && !showEarlierScopeResults ? null : isLoading && loadingPage === 0 && !inlineRetry && !showEarlierScopeResults ? (
                    <div ref={searchRetryLoading} tabIndex={-1} className="search-results-loading focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status">
                        <div className="search-overlay-spinner" aria-hidden="true" />
                        <p className="max-w-full [overflow-wrap:anywhere]">Searching for <bdi dir="auto">“{query}”</bdi>…</p>
                    </div>
                ) : (
                    <>
                        {activeTab === 'all' && results.unavailable && <div className="wv-hint mb-4">
                            <p role="status">{results.unavailable === 'books'
                                ? results.books ? 'Latest book results couldn’t load. Earlier book results are still here.' : 'Book results are temporarily unavailable.'
                                : results.authors ? 'Latest user results couldn’t load. Earlier user results are still here.' : 'User results are temporarily unavailable.'}</p>
                            <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={event => {
                                if (results.unavailable) openPreviewScope(results.unavailable, event);
                            }}>{results.unavailable === 'books' ? 'Try Books search' : 'Try Users search'}</button>
                        </div>}
                        {((activeTab !== 'authors' && results.books?.incompleteItems)
                            || (activeTab !== 'books' && results.authors?.incompleteItems))
                            && <div className="wv-hint mb-4"><p id="search-incomplete-results" role="status">{inlineRetry && isLoading
                                    ? 'Retrying missing results. You can still open the results below.'
                                    : inlineRetry && searchError
                                        ? 'Missing results still couldn’t be loaded. Your earlier results are still here.'
                                        : 'Some search results couldn’t be shown.'}</p>
                                <button ref={inlineRetryButton} type="button" className="min-h-11 font-semibold underline underline-offset-4" aria-describedby="search-incomplete-results" aria-disabled={isLoading || undefined} aria-busy={inlineRetry && isLoading || undefined} onClick={event => {
                                    if (loadingRef.current) return;
                                    if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                        searchRetryFocus.current = { query, tab: activeTab, viewer: viewerId, trigger: event.currentTarget };
                                    }
                                    if (activeTab !== 'all') restorePageRef.current = currentPage;
                                    void fetchResults(query, activeTab, 0, true);
                                }}>Retry missing results</button></div>}
                        {inlineRetry && !isLoading && !searchError && !emptyResults && !results.unavailable && !results.books?.incompleteItems && !results.authors?.incompleteItems &&
                            <p ref={inlineRetryReceipt} role="status" tabIndex={-1} className="wv-hint mb-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{inlineRetryHasNewResults ? "The missing search results are now available." : "Search results updated. No additional results were found."}</p>}
                        {/* Book Results */}
                        {(activeTab === 'all' || activeTab === 'books') && bookResults.length > 0 && (
                            <div className="search-results-section">
                                <div className="search-results-section-header">
                                        <h2>Books</h2>
                                        {activeTab === 'all' && bookPreviewHasMore && (
                                            <button type="button" onClick={event => openPreviewScope('books', event)} className="search-results-see-all">
                                                See all{bookPreviewTotal} books →
                                            </button>
                                        )}
                                </div>
                                <div className="search-results-book-grid">
                                    {(activeTab === 'all' ? bookPreview : bookResults).map((book, i) => (
                                        <BookResultCard key={book.id} book={book} index={i} query={query} />
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Author Results */}
                        {(activeTab === 'all' || activeTab === 'authors') && authorResults.length > 0 && (
                            <div className="search-results-section">
                                <div className="search-results-section-header">
                                        <h2>Users</h2>
                                        {activeTab === 'all' && authorPreviewHasMore && (
                                            <button type="button" onClick={event => openPreviewScope('authors', event)} className="search-results-see-all">
                                                See all{authorPreviewTotal} users →
                                            </button>
                                        )}
                                </div>
                                <div className="search-results-author-grid">
                                    {(activeTab === 'all' ? authorPreview : authorResults).map((author, i) => (
                                        <AuthorResultCard key={author.id} author={author} index={i} query={query} />
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Empty State */}
                        {!isLoading && canRunSearch(query) && emptyResults && (
                            <div className="search-results-empty">
                                <svg className="w-20 h-20 text-gray-200 dark:text-gray-700 mb-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1">
                                    <circle cx="11" cy="11" r="8" />
                                    <path d="m21 21-4.35-4.35" />
                                    <path d="M8 11h6" />
                                </svg>
                                <h2 tabIndex={-1} data-search-empty-heading className="font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich mb-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{emptySearchHeading ?? `No ${emptyLabel} found`}</h2>
                                <p className="text-text-body dark:text-dark-text-body max-w-md mx-auto">
                                    {unconfirmedEmpty ? reportedEmptyMatches
                                        ? <>WordWeft reported matches for <strong><bdi dir="auto">“{query}”</bdi></strong> but didn’t receive the results. Try loading them again.</>
                                        : <>WordWeft couldn’t check whether there are matches for <strong><bdi dir="auto">“{query}”</bdi></strong>. Try loading the results again.</>
                                        : <>{emptyLabel === 'results' ? "We couldn't find anything matching" : `We couldn't find any ${emptyLabel} matching`} <strong><bdi dir="auto">“{query}”</bdi></strong>. Try different keywords, check your spelling, or broaden your search.</>}
                                </p>
                                <div className="ww-search-recovery">{unconfirmedEmpty && <button type="button" className="ww-recovery-action ww-search-retry-matches" onClick={event => {
                                    if (event.detail === 0 && document.activeElement === event.currentTarget) {
                                        searchRetryFocus.current = { query, tab: activeTab, viewer: viewerId, trigger: event.currentTarget };
                                    }
                                    void fetchResults(query, activeTab, 0);
                                }}>Retry search results</button>}<button type="button" className="ww-recovery-action" onClick={() => {
                                    resultsSearchInput.current?.focus();
                                    resultsSearchInput.current?.select();
                                }}>Edit search</button>{otherMatches > 0 && <button type="button" className="ww-recovery-action" onClick={event => openPreviewScope(activeTab === 'books' ? 'authors' : 'books', event)}>See {otherMatches.toLocaleString()} matching {otherLabel}</button>}{recovery.queries.map(word => <a key={word} className="ww-recovery-action ww-search-recovery-query" href={`/search?q=${encodeURIComponent(word)}`}><span>Search <bdi dir="auto">“{word}”</bdi></span></a>)}{recovery.genres.map(genre => <a key={genre.name} className="ww-recovery-action" href={`/genre/${encodeURIComponent(genre.name)}`}><span className="min-w-0 [overflow-wrap:anywhere]"><bdi dir="auto">{genre.displayName ?? genre.name}</bdi> · {genre.bookCount.toLocaleString()} {genre.bookCount === 1 ? 'story' : 'stories'}</span></a>)}<a className="ww-recovery-action" href="/category">Browse all stories</a></div>
                            </div>
                        )}

                        {(activeTab === 'all'
                            ? bookPreview.length > 0 && authorPreview.length > 0 && bookPreview.length + authorPreview.length >= 8
                            : (activeTab === 'books' ? bookResults.length : authorResults.length) > 12) && <button type="button" className="min-h-11 mt-3 rounded-md text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => {
                            const search = resultsSearchInput.current;
                            search?.focus({ preventScroll: true });
                            search?.scrollIntoView({ block: 'center', behavior: 'instant' });
                        }}>Back to search field</button>}
                        {activeTab !== 'all' && (emptyFinalPage || !hasMore && !isLoading && !searchError && (currentPage > 0 || isResultEndUnconfirmed || finalCountMismatch)) && !emptyResults && canRunSearch(query)
                            && <p ref={searchEndNotice} role="status" tabIndex={-1} className="wv-hint mt-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{isResultEndUnconfirmed ? 'The end of these search results hasn’t been confirmed.'
                                : finalCountMismatch ? 'WordWeft reported more matches than it could show. No more result pages are available.'
                                : currentSection?.incompleteItems ? 'Some results couldn’t be shown. There are no more result pages to load.'
                                : 'You’ve reached the end of these search results.'}</p>}
                        {!showLoadMore && pageResultNotice}
                        {/* Load More */}
                        {showLoadMore && (
                            <div className="search-results-load-more flex-col items-center gap-2">
                                {pageResultNotice}
                                {searchError && loadingPage > 0 && <p id="search-more-results-error" role="alert" className="m-0 max-w-full text-center text-sm leading-tight text-text-body dark:text-dark-text-body">{(searchError === unconfirmedSearchPage || searchError === unconfirmedEmptySearchPage) ? searchError : 'Couldn’t load more results.'}</p>}
                                <button ref={loadMoreButtonRef} onClick={handleLoadMore} aria-describedby={searchError && loadingPage > 0 ? "search-more-results-error" : newPageCount?.tab === activeTab && !isLoading && newPageCount.count === 0 ? "search-page-result-count" : undefined} aria-label={!isLoading && searchError ? `Retry loading more ${activeTab === 'books' ? 'books' : 'users'}` : undefined} aria-disabled={isLoading || undefined} aria-busy={isLoading} className="search-results-load-more-btn min-h-11 aria-disabled:cursor-wait aria-disabled:opacity-70">
                                    {isLoading ? `Loading more ${activeTab === 'books' ? 'books' : 'users'}…` : searchError
                                        ? 'Retry'
                                        : `${canCheckForMore ? 'Check for more' : 'Load more'} ${activeTab === 'books' ? 'books' : 'users'}`}
                                </button>
                            </div>
                        )}
                    </>
                )}

                <AdUnit format="horizontal" />
            </div>
            <Footer />
        </div>
    );
};

// ─── Book Result Card ─────────────────────────────────────────

function decodeSearchText(raw: string): string {
    const decoder = document.createElement('textarea');
    decoder.innerHTML = raw.replace(/</g, '&lt;');
    return decoder.value;
}

function searchExcerptText(raw: string): string {
    const text = hasManuscriptMarkup(raw) ? manuscriptPlainText(raw, false) : decodeSearchText(raw);
    return text.replace(/\s+/g, ' ').trim();
}

function bookSearchExcerpt(book: SearchBookResult, query: string): string {
    const summary = [book.summary, book.description].find(value => typeof value === 'string' && searchExcerptText(value)) || '';
    const fallback = readerPassageExcerpt(searchExcerptText(summary), 120);
    const term = query.trim();
    if (term.length < 2 || term.length > SEARCH_QUERY_LIMIT) return fallback;
    // Prefer a regular excerpt when the visible card already explains the match.
    if ([book.title, ...(book.genres ?? []).slice(0, 3), fallback].some(text => searchMatchRanges(text, term, SEARCH_QUERY_LIMIT).length)) return fallback;
    for (const value of [book.summary, book.description]) {
        if (typeof value !== 'string') continue;
        const text = searchExcerptText(value);
        const [match] = searchMatchRanges(text, term, SEARCH_QUERY_LIMIT);
        if (!match) continue;
        const start = Math.max(0, match.start - 26);
        const safeStart = highlightSegments?.segment(text).containing(start)?.index
            ?? (/[\uDC00-\uDFFF]/.test(text.charAt(start)) ? start - 1 : start);
        const limit = term.length <= 90 ? 120 : Math.max(120, match.end - safeStart + 12);
        return `${safeStart ? '…' : ''}${readerPassageExcerpt(text.slice(safeStart).trimStart(), limit)}`;
    }
    return fallback;
}

const highlightSegments = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

function searchMatchRanges(value: string, query: string, limit = 90): Array<{ start: number; end: number }> {
    const term = query.trim();
    if (term.length < 2 || term.length > limit) return [];
    // Case first so Turkish dotted İ is not turned into dotless ı by accent folding.
    const fold = (text: string) => text.normalize('NFKC').toLocaleLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
        .normalize('NFC').replace(/ς/gu, 'σ').replace(/[‘’]/gu, "'").replace(/[‐‑]/gu, '-');
    const needle = fold(term);
    if (!needle) return [];
    const offsets: Array<{ start: number; end: number }> = [];
    let matchingText: string;
    if (/^[\x00-\x7f]+$/.test(value)) {
        // Apply the same casing to both sides, including dotted/dotless I.
        matchingText = fold(value);
    } else {
        const chunks: string[] = [];
        const append = (part: string, start: number) => {
            const transformed = fold(part);
            chunks.push(transformed);
            for (let index = 0; index < transformed.length; index++) offsets.push({ start, end: start + part.length });
        };
        if (highlightSegments) {
            for (const part of highlightSegments.segment(value)) append(part.segment, part.index);
        } else {
            for (const part of value.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) append(part[0], part.index ?? 0);
        }
        matchingText = chunks.join('');
    }
    const matches: Array<{ start: number; end: number }> = [];
    for (let match = matchingText.indexOf(needle); match >= 0; match = matchingText.indexOf(needle, match + needle.length)) {
        const start = offsets[match]?.start ?? match;
        const end = offsets[match + needle.length - 1]?.end ?? match + needle.length;
        if (start >= (matches.at(-1)?.end ?? 0)) matches.push({ start, end });
    }
    return matches;
}

function highlightBookSearchMatch(value: string, query: string, matchTitleWords = false, matchLimit = 90) {
    let matches = searchMatchRanges(value, query, matchLimit);
    const term = query.trim();
    // The catalogue can match individual words in any order. If the full
    // phrase is absent, mark only whole, literal query words in story titles.
    if (matchTitleWords && !matches.length && term.length <= 90) {
        const words = term.split(/\s+/u);
        if (words.length > 1 && words.every(word => /^[\p{L}\p{M}\p{N}]+(?:['’‐‑-][\p{L}\p{M}\p{N}]+)*$/u.test(word))) {
            const candidates = [...new Set(words)].filter(word => word.length >= 2)
                .flatMap(word => searchMatchRanges(value, word))
                .filter(({ start, end }) => !/[\p{L}\p{M}\p{N}]$/u.test(value.slice(0, start))
                    && !/^[\p{L}\p{M}\p{N}]/u.test(value.slice(end)))
                .sort((a, b) => a.start - b.start || b.end - a.end);
            matches = candidates.filter(({ start }, index) => !candidates
                .slice(0, index).some(previous => previous.end > start));
        }
    }
    if (!matches.length) return value;
    const pieces: React.ReactNode[] = [];
    let after = 0;
    for (const { start, end } of matches) {
        if (start > after) pieces.push(value.slice(after, start));
        pieces.push(<mark key={start} className="rounded-sm bg-accent/15 text-[color:var(--ww-ink)]">{value.slice(start, end)}</mark>);
        after = end;
    }
    if (after < value.length) pieces.push(value.slice(after));
    return pieces;
}

const BookResultCard: React.FC<{ book: SearchBookResult; index: number; query: string }> = ({ book, index, query }) => {
    const excerpt = bookSearchExcerpt(book, query);
    const title = (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(book.title) ? decodeSearchText(book.title) : book.title).trim() || 'Untitled story';
    const rawAuthorName = typeof book.author?.name === 'string' ? book.author.name : '';
    const authorName = (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(rawAuthorName) ? decodeSearchText(rawAuthorName) : rawAuthorName).trim();
    const seenGenres = new Set<string>();
    const allDisplayGenres = (book.genres ?? []).flatMap(genre => {
        const label = (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(genre) ? decodeSearchText(genre) : genre).trim().normalize('NFC');
        const key = label.toLocaleLowerCase();
        if (!label || seenGenres.has(key)) return [];
        seenGenres.add(key);
        return [label];
    });
    const displayGenres = allDisplayGenres.slice(0, 3);
    const matchingGenre = [title, authorName, excerpt].some(label => searchMatchRanges(label, query).length)
        ? undefined : allDisplayGenres.find(label => searchMatchRanges(label, query).length);
    if (matchingGenre && !displayGenres.includes(matchingGenre)) displayGenres[2] = matchingGenre;
    // The query may use the same optional hashtag prefix as the stored tag.
    // Other fields still match and highlight the exact original search text.
    const tagQuery = query.trim().replace(/^#\s*/u, '');
    const matchingTags: string[] = [];
    if (![title, authorName, excerpt, ...displayGenres].some(label => searchMatchRanges(label, query).length)) {
        const seen = new Set<string>();
        for (const tag of Array.isArray(book.tags) ? book.tags : []) {
            if (typeof tag !== 'string') continue;
            const label = decodeSearchText(tag).trim().replace(/^#\s*/u, '').normalize('NFC');
            const key = label.toLowerCase();
            if (seen.has(key) || !searchMatchRanges(label, tagQuery).length) continue;
            seen.add(key);
            matchingTags.push(label);
            if (matchingTags.length === 2) break;
        }
    }
    const storyStatus = typeof book.readingStatus === "string" ? book.readingStatus.trim().toLowerCase() : "";
    const statusLabel = storyStatus === "completed" ? "Completed" : storyStatus === "hiatus" ? "Hiatus" : storyStatus === "ongoing" ? "Ongoing" : "";
    const metadataId = React.useId();
    const hasRating = Number.isFinite(book.rating) && book.rating >= 1 && book.rating <= 5;
    const ratingUnavailable = book.reviewsCount !== undefined
        && hasConflictingStoryRating({ rating: book.rating, reviewsCount: book.reviewsCount });
    const descriptionIds = [hasRating ? `${metadataId}-rating` : '', statusLabel ? `${metadataId}-status` : '',
        matchingTags.length ? `${metadataId}-matching-tags` : '', matchingGenre ? `${metadataId}-matching-genre` : ''].filter(Boolean).join(' ');
    return <a
        href={`/book/${encodeURIComponent(book.id)}`}
        className="search-book-card"
        data-search-book-result={book.id}
        style={{ animationDelay: `${Math.min(index * 60, 180)}ms` }}
        aria-label={`Open ${title}${authorName ? ` by ${authorName}` : ''}`}
        aria-describedby={descriptionIds || undefined}
    >
        <div className="search-book-card-cover-wrapper">
            <ResilientImage
                src={book.coverUrl}
                alt=""
                aria-hidden="true"
                fallbackLabel={title}
                variant="cover"
                className="search-book-card-cover"
            />
            <div className="search-book-card-cover-overlay">
                <span>View Book</span>
            </div>
        </div>
        <div className="search-book-card-info">
            <h3 dir="auto" className="search-book-card-title text-start">{highlightBookSearchMatch(title, query, true, SEARCH_QUERY_LIMIT)}</h3>
            <p className="search-book-card-author [overflow-wrap:anywhere]">
                {authorName ? <>by <bdi dir="auto">{authorName}</bdi></> : 'Author unavailable'}
            </p>
            <div className="search-book-card-meta">
                {hasRating && (
                    <span className="search-book-card-rating" id={`${metadataId}-rating`}>
                        {ratingUnavailable ? 'Rating unavailable' : <>
                        <StarIcon aria-hidden="true" className="w-4 h-4 text-amber-500" />
                        <span className="sr-only">Rated </span>
                        {book.rating < 5 && book.rating >= 4.995 ? "Almost " + (5).toLocaleString() : book.rating.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                        <span className="sr-only"> out of {(5).toLocaleString()}</span>
                        </>}
                    </span>
                )}
                {statusLabel && (
                    <span id={`${metadataId}-status`} className={`search-book-card-status ${statusLabel === 'Completed' ? 'search-status-completed' : 'search-status-ongoing'}`}>
                        <span className="sr-only">Reading status: </span>{statusLabel}
                    </span>
                )}
            </div>
            {displayGenres.length > 0 && (
                <div className="search-book-card-genres">
                    {displayGenres.map((g) => (
                        <span key={g} dir="auto" id={g === matchingGenre ? `${metadataId}-matching-genre` : undefined} className="search-genre-pill text-start min-w-0 max-w-full [overflow-wrap:anywhere]">{g === matchingGenre ? <><span className="sr-only">Matching genre: </span>{highlightBookSearchMatch(g, query)}</> : g}</span>
                    ))}
                </div>
            )}
            {matchingTags.length > 0 && <p id={`${metadataId}-matching-tags`} className="search-book-card-summary [overflow-wrap:anywhere]" style={{ WebkitLineClamp: "unset" }}>{matchingTags.length === 1 ? 'Matching tag: ' : 'Matching tags: '}{matchingTags.map((tag, index) => <React.Fragment key={tag}>{index > 0 && ', '}<bdi dir="auto">{highlightBookSearchMatch(tag, tagQuery)}</bdi></React.Fragment>)}</p>}
            {excerpt && <p dir="auto" className="search-book-card-summary text-start" style={searchMatchRanges(excerpt, query, SEARCH_QUERY_LIMIT).length ? { WebkitLineClamp: "unset", overflowWrap: "anywhere" } : undefined}>{highlightBookSearchMatch(excerpt, query, false, SEARCH_QUERY_LIMIT)}</p>}
        </div>
    </a>;
};

// ─── Author Result Card ───────────────────────────────────────

function authorSearchExcerpt(author: SearchAuthorResult, query: string, displayName: string): string {
    const bio = formatAuthorBio(author.bio);
    const fallback = readerPassageExcerpt(bio, 100);
    const term = query.trim();
    if (term.length < 2 || term.length > SEARCH_QUERY_LIMIT) return fallback;
    if (searchMatchRanges(displayName, term, SEARCH_QUERY_LIMIT).length || searchMatchRanges(fallback, term, SEARCH_QUERY_LIMIT).length) return fallback;
    const [match] = searchMatchRanges(bio, term, SEARCH_QUERY_LIMIT);
    if (!match) return fallback;
    const start = Math.max(0, match.start - Math.max(0, Math.min(24, 100 - (match.end - match.start))));
    const safeStart = highlightSegments?.segment(bio).containing(start)?.index
        ?? (/[\uDC00-\uDFFF]/.test(bio.charAt(start)) ? start - 1 : start);
    // A pasted phrase can be longer than the normal preview. Keep the full match.
    const excerptLimit = term.length <= 90 ? 100 : Math.max(100, match.end - Math.max(0, safeStart) + 12);
    return `${safeStart ? '…' : ''}${readerPassageExcerpt(bio.slice(Math.max(0, safeStart)).trimStart(), excerptLimit)}`;
}

const AuthorResultCard: React.FC<{ author: SearchAuthorResult; index: number; query: string }> = ({ author, index, query }) => {
    const genres = new Map<string, string>();
    if (Array.isArray(author.favoriteGenres)) for (const value of author.favoriteGenres) {
        if (typeof value !== 'string' || !value.trim()) continue;
        const genre = (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(value) ? decodeSearchText(value) : value).trim().normalize('NFC');
        if (!genre) continue;
        const key = genre.toLocaleLowerCase();
        if (!genres.has(key)) genres.set(key, genre);
    }
    const displayName = (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(author.name) ? decodeSearchText(author.name) : author.name).trim() || 'Unnamed author';
    const bioExcerpt = authorSearchExcerpt(author, query, displayName);
    const rawFollowers: unknown = author.followersCount;
    const followers = typeof rawFollowers === 'string' && /^\d+$/.test(rawFollowers.trim()) ? Number(rawFollowers) : rawFollowers;
    return <a
        href={`/author/${encodeURIComponent(author.id)}`}
        data-search-author-result={author.id}
        className="search-author-card"
        aria-label={`View profile: ${displayName}`}
        style={{ animationDelay: `${Math.min(index * 80, 180)}ms` }}
    >
        <ResilientImage
            src={author.avatarUrl}
            alt=""
            aria-hidden="true"
            fallbackLabel={displayName}
            variant="avatar"
            className="search-author-card-avatar"
        />
        <div className="search-author-card-info">
            <h3 dir="auto" className="search-author-card-name">{highlightBookSearchMatch(displayName, query, false, SEARCH_QUERY_LIMIT)}</h3>
            {bioExcerpt && (
                <p dir="auto" className="search-author-card-bio text-start [overflow-wrap:anywhere]">
                    {highlightBookSearchMatch(bioExcerpt, query, false, SEARCH_QUERY_LIMIT)}
                </p>
            )}
            <div className="search-author-card-stats">
                {typeof followers === 'number' && Number.isSafeInteger(followers) && followers >= 0
                    ? <span className="search-author-card-followers">{countLabel(followers, 'follower')}</span>
                    : <span className="search-author-card-followers">Follower count unavailable</span>}
                {genres.size > 0 && (
                    <span className="search-author-card-genres">
                        {[...genres.values()].slice(0, 2).map((genre, index) => <React.Fragment key={index}>{index > 0 && ', '}<bdi dir="auto">{genre}</bdi></React.Fragment>)}
                    </span>
                )}
            </div>
        </div>
        <span className="search-author-card-btn">
            View Profile
        </span>
    </a>;
};
