import { meetsMinimumSearchLength } from '../utils/discoveryFilters';
import { hasQuickRating, profilePreviewText, quickRatingText } from '../utils/searchSuggestionText';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';
import { navigatePath } from '../utils/navigation';
import { useDialog } from '../hooks/useDialog';
import { useDelayedFlag, usePresence } from '../hooks/usePresence';

import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import type { SearchBookResult, SearchAuthorResult } from '../types';
import * as api from '../api/client';
import { StarIcon } from './icons/Icons';
import { createLatestRequestGate } from '../utils/runtimeLifecycle';
import '../styles/discovery-controls.css';
import { X } from 'lucide-react';
import { ResilientImage } from './ResilientImage';

const QUICK_SEARCH_LIMIT = 200;
const readableSuggestionName = (value: unknown) => typeof value === 'string' ? decodeDisplayEntities(value).trim() : '';
const distinctSuggestions = <T extends { id: string },>(items: T[]) => {
    const ids = new Set<string>();
    return items.filter(item => {
        if (ids.has(item.id)) return false;
        ids.add(item.id);
        return true;
    });
};

interface SearchOverlayProps {
    isOpen: boolean;
    onClose: () => void;
}

export const SearchOverlay: React.FC<SearchOverlayProps> = ({ isOpen, onClose }) => {
    const [query, setQuery] = useState('');
    const composingQuery = useRef(false);
    const [queryDraft, setQueryDraft] = useState<string | null>(null);
    const [books, setBooks] = useState<SearchBookResult[]>([]);
    const [authors, setAuthors] = useState<SearchAuthorResult[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [resultQuery, setResultQuery] = useState('');
    const present = usePresence(isOpen);
    const showLoading = useDelayedFlag(isLoading);
    const [searchError, setSearchError] = useState('');
    const [keepVisibleOnRetry, setKeepVisibleOnRetry] = useState(false);
    const [partialRetryFailed, setPartialRetryFailed] = useState(false);
    const [incompleteSuggestions, setIncompleteSuggestions] = useState(false);
    const [pasteWarning, setPasteWarning] = useState(false);
    const [selectedIndex, setSelectedIndex] = useState(-1);
    const [selectedByKeyboard, setSelectedByKeyboard] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const backdropPress = useRef(false);
    const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const overlayRef = useDialog(isOpen, onClose);
    const requestGateRef = useRef<ReturnType<typeof createLatestRequestGate> | null>(null);
    if (!requestGateRef.current) requestGateRef.current = createLatestRequestGate();

    const shortQuery = queryDraft === null && Boolean(query.trim()) && !meetsMinimumSearchLength(query);
    const totalResults = books.length + authors.length;
    const suggestionsPending = queryDraft !== null || (isLoading && !keepVisibleOnRetry) || resultQuery !== query.trim();
    const selectedSuggestion = !suggestionsPending && selectedByKeyboard && selectedIndex >= 0 && selectedIndex < totalResults
        ? (selectedIndex < books.length ? { kind: 'Story', title: books[selectedIndex].title }
            : { kind: 'Writer', title: authors[selectedIndex - books.length].name }) : null;


    // Focus input when overlay opens
    useEffect(() => {
        if (isOpen) {
            // Keep the current query and suggestions when closing or visiting a story.
            setSelectedIndex(-1);
            setSelectedByKeyboard(false);
            setPasteWarning(false);
            setSearchError('');
        } else {
            composingQuery.current = false;
            setQueryDraft(null);
            requestGateRef.current?.invalidate();
            setIsLoading(false);
            if (debounceTimer.current) clearTimeout(debounceTimer.current);
        }
    }, [isOpen]);

    useEffect(() => () => {
        if (debounceTimer.current) clearTimeout(debounceTimer.current);
        requestGateRef.current?.invalidate();
    }, []);

    const fetchAutocomplete = useCallback(async (q: string, keepVisible = false) => {
        if (!isOpen || !meetsMinimumSearchLength(q)) {
            setBooks([]);
            setAuthors([]);
            setIsLoading(false);
            return;
        }
        const requestId = requestGateRef.current!.begin();
        setIsLoading(true);
        setSearchError('');
        setKeepVisibleOnRetry(keepVisible);
        setPartialRetryFailed(false);
        try {
            const result = await api.searchAutocomplete(q);
            if (!requestGateRef.current?.isLatest(requestId)) return;
            if (keepVisible) {
                setSelectedIndex(-1);
                setSelectedByKeyboard(false);
            }
            setBooks(distinctSuggestions(result.books || []).map(book => ({
                ...book,
                title: getStoryDisplayTitle(book),
                // These are display-only chips; keep labels readable before limiting their count.
                genres: Array.isArray(book.genres)
                    ? [...new Set(book.genres.map(readableSuggestionName).filter(Boolean))]
                    : [],
                author: book.author && typeof book.author === 'object'
                    ? { ...book.author, name: readableSuggestionName(book.author.name) } : undefined,
            })));
            setAuthors(distinctSuggestions(result.authors || []).map(author => ({
                ...author,
                name: readableSuggestionName(author.name) || 'Unnamed author',
            })));
            setIncompleteSuggestions(!!result.incompleteResults);
            setResultQuery(q.trim());
        } catch (e) {
            if (requestGateRef.current?.isLatest(requestId)) {
                console.error('Autocomplete error:', e);
                if (keepVisible) setPartialRetryFailed(true);
                else setSearchError(e instanceof Error ? e.message : 'Search is unavailable. Please try again.');
            }
        } finally {
            if (requestGateRef.current?.isLatest(requestId)) setIsLoading(false);
        }
    }, [isOpen]);

    useEffect(() => { if (isOpen && meetsMinimumSearchLength(query)) void fetchAutocomplete(query); }, [isOpen, fetchAutocomplete]);

    const updateQuery = (val: string) => {
        setPasteWarning(false);
        requestGateRef.current?.invalidate();
        setQuery(val);
        setKeepVisibleOnRetry(false);
        setPartialRetryFailed(false);
        if (!meetsMinimumSearchLength(val)) { setBooks([]); setAuthors([]); }
        setSearchError('');
        setIsLoading(meetsMinimumSearchLength(val));
        setSelectedIndex(-1);
        setSelectedByKeyboard(false);
        if (debounceTimer.current) clearTimeout(debounceTimer.current);
        if (meetsMinimumSearchLength(val)) debounceTimer.current = setTimeout(() => fetchAutocomplete(val), 250);
    };

    const retrySuggestions = (event: React.MouseEvent<HTMLButtonElement>) => {
        // A refreshed list may reorder results, so an old row index must not
        // silently become a different story or writer.
        setSelectedIndex(-1);
        setSelectedByKeyboard(false);
        if (event.detail === 0) inputRef.current?.focus({ preventScroll: true });
        if (isLoading) return;
        void fetchAutocomplete(query, incompleteSuggestions && totalResults > 0 && resultQuery === query.trim());
    };

    const navigateToBook = (bookId: string) => {
        onClose();
        navigatePath(`/book/${encodeURIComponent(bookId)}`);
    };

    const navigateToAuthor = (authorId: string) => {
        onClose();
        navigatePath(`/author/${encodeURIComponent(authorId)}`);
    };

    const navigateToFullSearch = () => {
        if (!composingQuery.current && meetsMinimumSearchLength(query)) {
            onClose();
            navigatePath(`/search?q=${encodeURIComponent(query.trim())}`);
        }
    };

    const handleSuggestionLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (suggestionsPending) { event.preventDefault(); return; }
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
        const href = event.currentTarget.getAttribute('href');
        if (!href) return;
        event.preventDefault();
        onClose();
        navigatePath(href);
    };

    const moveKeyboardSelection = (index: number) => {
        setSelectedByKeyboard(true);
        setSelectedIndex(index);
    };

    useLayoutEffect(() => {
        if (!isOpen || suggestionsPending || !selectedByKeyboard || selectedIndex < 0) return;
        // Reveal the active row in both scroll areas without moving the backdrop.
        const overlay = overlayRef.current;
        const option = overlay?.querySelector<HTMLElement>('.search-overlay-item-active');
        if (!overlay || !option) return;
        const backdropScroll = overlay.scrollTop;
        const panel = option.closest<HTMLElement>('.search-overlay-container');
        const form = panel?.querySelector('form');
        const scrollPadding = panel?.style.scrollPaddingBlockStart;
        // Center within the usable area, not under the pinned search form.
        if (panel && form && getComputedStyle(form).position === 'sticky') {
            panel.style.scrollPaddingBlockStart = `${form.getBoundingClientRect().height}px`;
        }
        option.scrollIntoView({ block: 'center' });
        if (panel) panel.style.scrollPaddingBlockStart = scrollPadding ?? '';
        overlay.scrollTop = backdropScroll;
    }, [isOpen, overlayRef, selectedByKeyboard, selectedIndex, suggestionsPending]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
        // IME uses Enter and arrows to pick a candidate before text is committed.
        if (composingQuery.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        if (e.defaultPrevented) return;
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
            // Ignoring a modified Enter alone still allows implicit form submission.
            if (e.key === 'Enter') e.preventDefault();
            return;
        }
        if (e.key === 'Escape' && (pasteWarning || e.repeat)) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) setPasteWarning(false);
            return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (suggestionsPending || totalResults === 0)) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveKeyboardSelection(Math.min(selectedIndex + 1, totalResults - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveKeyboardSelection(Math.max(selectedIndex - 1, -1));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (!suggestionsPending && selectedByKeyboard && selectedIndex >= 0 && selectedIndex < totalResults) {
                if (selectedIndex < books.length) {
                    navigateToBook(books[selectedIndex].id);
                } else {
                    navigateToAuthor(authors[selectedIndex - books.length].id);
                }
            } else {
                navigateToFullSearch();
            }
        } else if (e.key === 'Tab' && overlayRef.current) {
            const focusable = Array.from(overlayRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href]'));
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    };

    if (!present) return null;

    return (
        <div className="search-overlay-backdrop ww-presence" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined}
            onPointerDown={event => { backdropPress.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget; }}
            onPointerUp={event => {
                if (event.target !== event.currentTarget || document.elementFromPoint(event.clientX, event.clientY) !== event.currentTarget) {
                    backdropPress.current = false;
                }
            }}
            onPointerCancel={() => { backdropPress.current = false; }}
            onClick={event => {
                const dismiss = backdropPress.current && event.target === event.currentTarget;
                backdropPress.current = false;
                if (dismiss) onClose();
            }} ref={overlayRef} role="dialog" aria-modal="true" aria-labelledby="search-overlay-title">
            <div className="search-overlay-container" onClick={(e) => e.stopPropagation()} onFocusCapture={event => {
                const panel = event.currentTarget;
                const target = event.target;
                const form = panel.querySelector('form');
                if (!form || !(target instanceof HTMLElement) || form.contains(target) ||
                    !window.matchMedia('(min-width: 761px) and (max-height: 420px)').matches) return;
                requestAnimationFrame(() => {
                    if (!target.isConnected || document.activeElement !== target) return;
                    const bounds = target.getBoundingClientRect();
                    const top = form.getBoundingClientRect().bottom + 4;
                    const bottom = panel.getBoundingClientRect().bottom - 4;
                    const shift = bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
                    if (shift) panel.scrollBy({ top: shift, behavior: 'instant' });
                });
            }}>
                <h2 id="search-overlay-title" className="sr-only">Search WordWeft</h2>
                {/* Search Input */}
                <form className="search-overlay-input-wrapper" onSubmit={event => { event.preventDefault(); navigateToFullSearch(); }}>
                    <svg className="search-overlay-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="11" cy="11" r="8" />
                        <path d="m21 21-4.35-4.35" />
                    </svg>
                    <input
                        ref={inputRef}
                        type="search"
                        enterKeyHint="search"
                        maxLength={QUICK_SEARCH_LIMIT}
                        aria-describedby={[pasteWarning ? 'quick-search-paste-warning' : '', shortQuery ? 'quick-query-length' : ''].filter(Boolean).join(' ') || undefined}
                        onPaste={event => {
                            const field = event.currentTarget;
                            const raw = event.clipboardData.getData('text/plain');
                            const inserted = raw.replace(/[\r\n]+/g, ' ');
                            const start = field.selectionStart ?? field.value.length;
                            const end = field.selectionEnd ?? start;
                            const exceedsLimit = field.value.length - (end - start) + inserted.length > QUICK_SEARCH_LIMIT;
                            setPasteWarning(exceedsLimit);
                            if (exceedsLimit || inserted !== raw) event.preventDefault();
                            if (!exceedsLimit && inserted !== raw) {
                                field.setRangeText(inserted, start, end, 'end');
                                if (composingQuery.current) setQueryDraft(field.value);
                                else updateQuery(field.value);
                            }
                        }}
                        value={queryDraft ?? query}
                        onCompositionStart={event => {
                            composingQuery.current = true;
                            setQueryDraft(event.currentTarget.value);
                            setSelectedIndex(-1);
                            setSelectedByKeyboard(false);
                        }}
                        onCompositionEnd={event => {
                            if (!composingQuery.current) return;
                            composingQuery.current = false;
                            setQueryDraft(null);
                            updateQuery(event.currentTarget.value);
                        }}
                        onChange={event => {
                            if (composingQuery.current) setQueryDraft(event.currentTarget.value);
                            else updateQuery(event.currentTarget.value);
                        }}
                        onKeyDown={handleKeyDown}
                        placeholder="Search story titles or people…"
                        className="search-overlay-input [&::-webkit-search-cancel-button]:appearance-none"
                        autoComplete="off"
                        spellCheck={false}
                        dir="auto" aria-label="Search stories and people"
                        aria-busy={isLoading}
                        data-dialog-focus
                    />
                    {queryDraft === null && query && <button type="button" aria-label="Clear quick search" className="shrink-0 min-h-11 px-2 rounded-md text-xs font-semibold underline underline-offset-2"
                        onClick={() => { updateQuery(''); inputRef.current?.focus({ preventScroll: true }); }}>Clear</button>}
                    <button type="button" onClick={onClose} className="search-overlay-close-btn" aria-label="Close search">
                        <X size={20} aria-hidden="true" />
                    </button>
                    <button type="submit" className="ww-overlay-submit" disabled={queryDraft !== null || !meetsMinimumSearchLength(query)} aria-describedby={queryDraft !== null ? "quick-search-composition" : undefined}>Search</button>
                </form>
                {shortQuery && <p id="quick-query-length" role="status" className="px-4 text-sm text-text-body dark:text-dark-text-body">Enter at least two characters to search.</p>}
                {pasteWarning && <p id="quick-search-paste-warning" role="status" className="px-4 text-sm font-semibold text-danger dark:text-red-300">Nothing was pasted. Quick Search accepts up to {QUICK_SEARCH_LIMIT} characters.</p>}
                <p className="ww-search-scope">Quick suggestions: story titles and usernames. Full search also checks genres, tags, summaries and descriptions, plus people’s bios.</p>
                <div className="ww-search-progress" role="status">{queryDraft !== null ? <span id="quick-search-composition">Finish typing to search and update suggestions.</span> : showLoading && <><span className="search-overlay-spinner" aria-hidden="true" /><span className="min-w-0 truncate">Searching for <bdi dir="auto">“{query.trim()}”</bdi>…</span></>}</div>

                <p role="status" aria-atomic="true" className="px-4 text-xs text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">
                    {selectedSuggestion ? <>{(selectedIndex + 1).toLocaleString()} of {totalResults.toLocaleString()} · {selectedSuggestion.kind}: <bdi dir="auto">{selectedSuggestion.title}</bdi></>
                        : !suggestionsPending && !searchError && !incompleteSuggestions && totalResults > 0
                            ? `${totalResults.toLocaleString()} quick ${totalResults === 1 ? 'suggestion' : 'suggestions'}` : null}
                </p>

                {/* Results */}
                {!searchError && (books.length > 0 || authors.length > 0 || isLoading) && (
                    <div className="search-overlay-results" id="search-overlay-results" aria-busy={isLoading && !keepVisibleOnRetry}>

                        {/* Books Section */}
                        {books.length > 0 && (
                            <div className="search-overlay-section">
                                <div className="search-overlay-section-label">
                                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                                    </svg>
                                    Books
                                </div>
                                {books.map((book, i) => (
                                    <a
                                        key={book.id}
                                        href={suggestionsPending ? undefined : `/book/${encodeURIComponent(book.id)}`}
                                        aria-disabled={suggestionsPending || undefined}
                                        className={`search-overlay-item aria-disabled:cursor-wait ${selectedIndex === i ? 'search-overlay-item-active' : ''}`}
                                        onClick={handleSuggestionLink}
                                    >
                                        <span aria-hidden="true" className="contents"><ResilientImage
                                            src={book.coverUrl}
                                            alt={book.title}
                                            fallbackLabel={book.title}
                                            variant="cover"
                                            className="search-overlay-book-cover"
                                        /></span>
                                        <div className="search-overlay-item-text">
                                            <div dir="auto" className="search-overlay-item-title">{book.title}</div>
                                            <div className="search-overlay-item-subtitle">
                                                {book.author?.name && <span>by <bdi dir="auto">{book.author.name}</bdi></span>}
                                                {hasQuickRating(book.rating) && (
                                                    <span className="search-overlay-rating">
                                                        <StarIcon className="w-3 h-3" aria-hidden="true" />
                                                        {quickRatingText(book.rating)}
                                                    </span>
                                                )}
                                            </div>
                                            {book.genres && book.genres.length > 0 && (
                                                <div className="search-overlay-genres">
                                                    {book.genres.slice(0, 3).map((g) => (
                                                        <span key={g} dir="auto" className="search-overlay-genre-pill max-w-full !whitespace-normal [overflow-wrap:anywhere]">{g}</span>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                        <svg className="search-overlay-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <path d="m9 18 6-6-6-6" />
                                        </svg>
                                    </a>
                                ))}
                            </div>
                        )}

                        {/* Authors Section */}
                        {authors.length > 0 && (
                            <div className="search-overlay-section">
                                <div className="search-overlay-section-label">
                                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                        <circle cx="12" cy="7" r="4" />
                                    </svg>
                                    Users
                                </div>
                                {authors.map((author, i) => {
                                    const idx = books.length + i;
                                    const bio = profilePreviewText(author.bio);
                                    return (
                                        <a
                                            key={author.id}
                                            href={suggestionsPending ? undefined : `/author/${encodeURIComponent(author.id)}`}
                                            aria-disabled={suggestionsPending || undefined}
                                            className={`search-overlay-item aria-disabled:cursor-wait ${selectedIndex === idx ? 'search-overlay-item-active' : ''}`}
                                            onClick={handleSuggestionLink}
                                        >
                                            <span aria-hidden="true" className="contents"><ResilientImage
                                                src={author.avatarUrl}
                                                alt={author.name}
                                                fallbackLabel={author.name}
                                                className="search-overlay-avatar"
                                            /></span>
                                            <div className="search-overlay-item-text">
                                                <div dir="auto" className="search-overlay-item-title">{author.name}</div>
                                                {bio && (
                                                    <div dir="auto" className="search-overlay-item-subtitle !line-clamp-2 [overflow-wrap:anywhere]">
                                                        {bio}
                                                    </div>
                                                )}
                                                {Number.isSafeInteger(author.followersCount) && author.followersCount >= 0 &&
                                                    <div className="search-overlay-item-meta">
                                                        {author.followersCount.toLocaleString()} {author.followersCount === 1 ? 'follower' : 'followers'}
                                                    </div>}
                                            </div>
                                            <svg className="search-overlay-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <path d="m9 18 6-6-6-6" />
                                            </svg>
                                        </a>
                                    );
                                })}
                            </div>
                        )}

                        {/* Footer hint */}
                        {totalResults > 0 && (
                            <a className="search-overlay-footer" href={queryDraft === null ? `/search?q=${encodeURIComponent(query.trim())}` : undefined} aria-disabled={queryDraft !== null || undefined} onClick={event => {
                                if (composingQuery.current || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                event.preventDefault();
                                navigateToFullSearch();
                            }}>
                                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <circle cx="11" cy="11" r="8" />
                                    <path d="m21 21-4.35-4.35" />
                                </svg>
                                <span className="min-w-0 [overflow-wrap:anywhere]">See all results for <strong><bdi dir="auto">“{query.trim()}”</bdi></strong></span>
                            </a>
                        )}
                    </div>
                )}

                {searchError && (
                    <div className="search-overlay-error" role="alert">
                        <strong>Quick suggestions could not be loaded.</strong>
                        <span id="quick-suggestions-error" className="max-w-full [overflow-wrap:anywhere]">{searchError}</span>
                        <button type="button" aria-describedby="quick-suggestions-error" onClick={retrySuggestions}>Try again</button>
                        <button type="button" className="ww-recovery-action" onClick={navigateToFullSearch}>Search all fields instead</button>
                    </div>
                )}

                {/* No results */}
                {meetsMinimumSearchLength(query) && !suggestionsPending && !searchError && incompleteSuggestions && <div className="search-overlay-empty">
                    <p role="status">{totalResults === 0 ? 'No quick suggestions could be shown. Full search checks more fields.'
                        : partialRetryFailed ? 'Couldn’t load more suggestions. You can still open the results shown.' : 'Some quick suggestions couldn’t be shown.'}</p>
                    <button type="button" className="ww-recovery-action" aria-disabled={isLoading || undefined} onClick={retrySuggestions}>{isLoading ? 'Retrying suggestions…' : 'Retry suggestions'}</button>
                    {totalResults === 0 && <button type="button" className="ww-recovery-action" onClick={navigateToFullSearch}>Search all fields instead</button>}
                </div>}
                {meetsMinimumSearchLength(query) && !suggestionsPending && !searchError && !incompleteSuggestions && totalResults === 0 && (
                    <div className="search-overlay-empty">
                        <svg className="w-12 h-12 text-gray-300 dark:text-gray-600 mb-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <circle cx="11" cy="11" r="8" />
                            <path d="m21 21-4.35-4.35" />
                            <path d="m8 8 6 6" />
                            <path d="m14 8-6 6" />
                        </svg>
                        <p className="max-w-full [overflow-wrap:anywhere] text-text-body dark:text-dark-text-body">No quick suggestions for "<bdi dir="auto">{query}</bdi>"</p>
                        <p className="mt-1 text-sm text-text-body dark:text-dark-text-body">Full search also checks genres, tags and story summaries.</p>
                        <button type="button" className="ww-recovery-action" onClick={navigateToFullSearch}>Search all fields</button>
                        <a className="ww-recovery-action" href="/category" onClick={event => {
                            if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) onClose();
                        }}>Browse available genres</a>
                    </div>
                )}
            </div>
        </div>
    );
};
