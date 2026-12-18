import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import { meetsMinimumSearchLength } from '../utils/discoveryFilters';
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { ArrowRight, BookOpen, RefreshCw, Search, Sparkles } from 'lucide-react';
import type { Book, Author, SearchBookResult, SearchAuthorResult } from '../types';
import { BookCard, StoryCardRating } from '../components/BookCard';
import { AgeRatingBadge, isKnownAgeRating } from '../components/AgeRatingBadge';
import { Footer } from '../components/Footer';
import { DiscoveryHero } from '../components/DiscoveryHero';
import { SortDropdown } from '../components/SortDropdown';
import { SearchIcon, XMarkIcon, StarIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { applyMetadata } from '../utils/pageMetadata';
import { metadataFor, parseRoute, isPublicBook, publicChapters, plainText } from '../seo/metadata.mjs';
import { ResilientImage } from '../components/ResilientImage';
import { createLatestRequestGate } from '../utils/runtimeLifecycle';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { normalizeDiscoveryGroups, type DiscoveryHeroGroups } from '../utils/discoveryHero';
import { getGenreArtwork } from '../utils/genreArtwork';
import { hasQuickRating, profilePreviewText, quickRatingText } from '../utils/searchSuggestionText';
import { countLabel } from '../utils/profilePresentation';
import { formatAuthorBio } from '../utils/authorBio';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';
import '../styles/discovery-v2.css';

// ─── Hero Search with Inline Autocomplete ─────────────────────
const HOME_SEARCH_LIMIT = 200;

const genreInitials = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const rankedGenreDisplayName = (name: string) => (decodeDisplayEntities(name).trim() || name).normalize('NFC');
const firstGenreSymbol = (name: string) => genreInitials?.segment(name)[Symbol.iterator]().next().value?.segment ?? Array.from(name)[0] ?? '';

interface HeroSearchProps {
  onScrolledPast: (past: boolean) => void;
  viewerId: string | null;
}

const HeroSearch: React.FC<HeroSearchProps> = ({ onScrolledPast, viewerId }) => {
  const [query, setQuery] = useState(() => {
    const saved = readHistoryState().wordWeftHomeSearch;
    return saved?.path === window.location.pathname + window.location.search && saved.viewerId === viewerId &&
      typeof saved.query === 'string' ? saved.query : '';
  });
  const composingQuery = useRef(false);
  const [queryDraft, setQueryDraft] = useState<string | null>(null);
  const [pasteTooLong, setPasteTooLong] = useState(false);
  const [books, setBooks] = useState<SearchBookResult[]>([]);
  const [authors, setAuthors] = useState<SearchAuthorResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [selectedByKeyboard, setSelectedByKeyboard] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [incompleteSuggestions, setIncompleteSuggestions] = useState(false);
  const [partialRetry, setPartialRetry] = useState<'idle' | 'pending' | 'failed' | 'still-incomplete' | 'complete'>('idle');
  const [resultQuery, setResultQuery] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestGateRef = useRef(createLatestRequestGate());
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnSuggestion = useRef<{ id: string; kind: 'book' | 'author'; query: string; fromLink?: boolean } | null>(null);
  const forgetReturnedSuggestion = () => {
    if (!returnSuggestion.current) return;
    returnSuggestion.current = null;
    updateHistoryState({ wordWeftHomeSearchReturn: undefined });
  };

  const suggestionsRef = useRef<HTMLDivElement>(null);

  const hasCurrentResults = (!isLoading || partialRetry === 'pending') && !searchError && resultQuery === query.trim();
  const totalResults = hasCurrentResults ? books.length + authors.length : 0;
  const selectedResult = selectedByKeyboard && selectedIndex >= 0 && selectedIndex < totalResults
    ? selectedIndex < books.length
      ? { kind: 'Story', name: books[selectedIndex].title }
      : { kind: 'Writer', name: authors[selectedIndex - books.length].name }
    : null;


  // Intersection Observer for scroll-morph effect
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        onScrolledPast(!entry.isIntersecting);
      },
      { threshold: 0.1, rootMargin: '-60px 0px 0px 0px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [onScrolledPast]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        forgetReturnedSuggestion();
        setIsFocused(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => {
      document.removeEventListener('mousedown', handler);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      requestGateRef.current.invalidate();
    };
  }, []);

  const fetchAutocomplete = useCallback(async (q: string, preserveSuggestions = false) => {
    if (!meetsMinimumSearchLength(q)) {
      setBooks([]);
      setAuthors([]);
      return;
    }
    const requestId = requestGateRef.current.begin();
    setIsLoading(true);
    setSearchError('');
    setPartialRetry(preserveSuggestions ? 'pending' : 'idle');
    try {
      const result = await api.searchAutocomplete(q);
      if (!requestGateRef.current.isLatest(requestId)) return;
      const distinct = <T extends { id: string }>(items: T[]) => {
        const seen = new Set<string>();
        return items.filter(item => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
      };
      const keepAvailable = <T extends { id: string }>(earlier: T[], incoming: T[], incomplete?: boolean) =>
        distinct(preserveSuggestions && incomplete ? [...incoming, ...earlier] : incoming).slice(0, Math.max(12, earlier.length, incoming.length));
      const displayLabel = (value: unknown) => typeof value === 'string' ? decodeDisplayEntities(value).trim() : '';
      const readableBooks = result.books.map(book => {
        const genres = new Map<string, string>();
        for (const rawGenre of book.genres ?? []) {
          const label = displayLabel(rawGenre);
          const key = label.normalize('NFC').toLocaleLowerCase();
          if (key && !genres.has(key)) genres.set(key, label);
        }
        return {
          ...book,
          title: getStoryDisplayTitle(book),
          author: book.author ? { ...book.author, name: displayLabel(book.author.name) } : undefined,
          genres: [...genres.values()],
        };
      });
      const readableAuthors = result.authors.map(author => ({ ...author, name: displayLabel(author.name) || 'Unnamed author' }));
      setBooks(earlier => keepAvailable(earlier, readableBooks, result.booksIncomplete));
      setAuthors(earlier => keepAvailable(earlier, readableAuthors, result.authorsIncomplete));
      setSelectedIndex(-1);
      setSelectedByKeyboard(false);
      setIncompleteSuggestions(!!result.incompleteResults);
      setResultQuery(q.trim());
      setPartialRetry(preserveSuggestions ? result.incompleteResults ? 'still-incomplete' : 'complete' : 'idle');
    } catch (e) {
      if (requestGateRef.current.isLatest(requestId)) {
        console.error('Autocomplete error:', e);
        if (preserveSuggestions) setPartialRetry('failed');
        else setSearchError(e instanceof Error ? e.message : 'Search is unavailable. Please try again.');
      }
    } finally {
      if (requestGateRef.current.isLatest(requestId)) setIsLoading(false);
    }
  }, []);

  const [missingReturn, setMissingReturn] = useState<{ query: string; unconfirmed: boolean } | null>(null);
  const revealInlineSearchField = () => {
    if (suggestionsRef.current?.dataset.heroPlacement !== 'inline') return;
    const input = inputRef.current;
    requestAnimationFrame(() => {
      if (input?.isConnected && document.activeElement === input) {
        input.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      }
    });
  };
  const updateQuery = (val: string) => {
    if (returnSuggestion.current?.query !== val) forgetReturnedSuggestion();
    revealInlineSearchField();
    setMissingReturn(null);
    setPasteTooLong(false);
    setPartialRetry('idle');
    requestGateRef.current.invalidate();
    setQuery(val);
    updateHistoryState({ wordWeftHomeSearch: val ? { path: window.location.pathname + window.location.search, viewerId, query: val } : undefined });
    setSelectedIndex(-1);
    setSelectedByKeyboard(false);
    setSearchError('');
    const canSearch = meetsMinimumSearchLength(val);
    setIsLoading(canSearch);
    if (!canSearch) { setBooks([]); setAuthors([]); }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (canSearch) debounceRef.current = setTimeout(() => fetchAutocomplete(val), 300);
  };

  const navigateToBook = (bookId: string) => {
    setIsFocused(false);
    navigatePath(`/book/${encodeURIComponent(bookId)}`);
  };

  const navigateToAuthor = (authorId: string) => {
    setIsFocused(false);
    navigatePath(`/author/${encodeURIComponent(authorId)}`);
  };

  const followSuggestion = (event: React.MouseEvent<HTMLAnchorElement>, kind: 'book' | 'author', id: string, navigate: () => void) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (event.detail === 0 && document.activeElement === event.currentTarget) rememberKeyboardSuggestion(kind, id, true);
    navigate();
  };

  const navigateToFullSearch = () => {
    if (!composingQuery.current && meetsMinimumSearchLength(query)) {
      setIsFocused(false);
      navigatePath(`/search?q=${encodeURIComponent(query.trim())}`);
    }
  };

  const moveKeyboardSelection = (index: number) => {
    setSelectedByKeyboard(true);
    setSelectedIndex(index);
    const list = suggestionsRef.current;
    const option = list?.querySelectorAll<HTMLElement>('.hero-search-item')[index];
    if (index < 0) revealInlineSearchField();
    if (!list || !option) return;
    if (list.dataset.heroPlacement === 'inline') {
      const reveal = () => {
        if (!option.isConnected || !option.classList.contains('hero-search-item-active')) return;
        const viewport = window.visualViewport;
        const viewportTop = viewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (viewport?.height ?? innerHeight);
        const nav = document.querySelector<HTMLElement>('.v2-nav-wrap')?.getBoundingClientRect();
        const dock = document.querySelector<HTMLElement>('.v2-bottom-nav')?.getBoundingClientRect();
        const top = Math.max(viewportTop, nav && nav.height ? nav.bottom : viewportTop) + 4;
        const bottom = Math.min(viewportBottom, dock && dock.height ? dock.top : viewportBottom) - 4;
        if (bottom <= top) return;
        const row = option.getBoundingClientRect();
        if (row.top >= top && row.bottom <= bottom) return;
        const desiredTop = top + Math.max(0, (bottom - top - row.height) / 2);
        window.scrollBy({ top: row.top - desiredTop, behavior: 'instant' });
      };
      requestAnimationFrame(() => { reveal(); requestAnimationFrame(reveal); });
      return;
    }
    const viewport = list.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
  };

  const rememberKeyboardSuggestion = (kind: 'book' | 'author', id: string, fromLink = false) => {
    const entryId = readHistoryState().wordWeftEntryId;
    if (!entryId) return;
    updateHistoryState({ wordWeftHomeSearchReturn: { entryId, viewerId, kind, id, query, fromLink } });
    flushHistoryState();
  };

  useEffect(() => {
    if (!isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftHomeSearchReturn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.viewerId !== viewerId || saved.query !== query ||
      (saved.kind !== 'book' && saved.kind !== 'author') || typeof saved.id !== 'string') return;
    const active = document.activeElement;
    if (active !== document.body && active?.id !== 'main-content' && active !== inputRef.current) return;
    returnSuggestion.current = saved;
    setIsFocused(true);
    void fetchAutocomplete(query);
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [fetchAutocomplete, viewerId]);

  useEffect(() => {
    const saved = returnSuggestion.current;
    if (!saved) return;
    // A partial result can’t establish that the prior suggestion is gone.
    if (saved.query === query && (!hasCurrentResults || searchError || partialRetry === 'pending' || partialRetry === 'failed')) return;
    if (saved.query !== query || !hasCurrentResults) { forgetReturnedSuggestion(); return; }
    const index = saved.kind === 'book'
      ? books.findIndex(book => book.id === saved.id)
      : authors.findIndex(author => author.id === saved.id);
    if (index < 0) {
      setMissingReturn({ query, unconfirmed: incompleteSuggestions });
      if (!incompleteSuggestions) forgetReturnedSuggestion();
      return;
    }
    forgetReturnedSuggestion();
    setMissingReturn(null);
    if (document.activeElement !== inputRef.current) return;
    const absoluteIndex = saved.kind === 'book' ? index : index + books.length;
    if (saved.fromLink) {
      const link = suggestionsRef.current?.querySelectorAll<HTMLAnchorElement>('.hero-search-item')[absoluteIndex];
      if (link) { link.focus({ preventScroll: true }); link.scrollIntoView({ block: 'nearest', behavior: 'instant' }); return; }
    }
    moveKeyboardSelection(absoluteIndex);
  }, [authors, books, hasCurrentResults, query, searchError, incompleteSuggestions, partialRetry]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // IME uses Enter and arrows to pick a candidate before text is committed.
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (composingQuery.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (meetsMinimumSearchLength(query)) setIsFocused(true);
      moveKeyboardSelection(Math.min(selectedIndex + 1, totalResults - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveKeyboardSelection(Math.max(selectedIndex - 1, -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedByKeyboard && selectedIndex >= 0 && selectedIndex < totalResults) {
        if (selectedIndex < books.length) {
          rememberKeyboardSuggestion("book", books[selectedIndex].id);
          navigateToBook(books[selectedIndex].id);
        } else {
          rememberKeyboardSuggestion("author", authors[selectedIndex - books.length].id);
          navigateToAuthor(authors[selectedIndex - books.length].id);
        }
      } else {
        navigateToFullSearch();
      }
    } else if (e.key === 'Escape' && (pasteTooLong || (isFocused && meetsMinimumSearchLength(query)))) {
      e.preventDefault();
      if (e.repeat) return;
      if (pasteTooLong) {
        setPasteTooLong(false);
        return;
      }
      forgetReturnedSuggestion();
      revealInlineSearchField();
      setIsFocused(false);
      setSelectedIndex(-1);
    }
  };

  const shortQuery = queryDraft === null && Boolean(query.trim()) && !meetsMinimumSearchLength(query);
  const showDropdown = isFocused && queryDraft === null && meetsMinimumSearchLength(query);

  const [suggestionPlacement, setSuggestionPlacement] = useState<{ position: 'above' | 'below' | 'inline'; room: number } | null>(null);
  useLayoutEffect(() => {
    if (!showDropdown) return;
    const anchor = inputRef.current?.closest<HTMLElement>('.hero-search-input-row');
    if (!anchor) return;
    const viewport = window.visualViewport;
    const header = document.querySelector<HTMLElement>('.v2-nav-wrap');
    const dock = document.querySelector<HTMLElement>('.v2-bottom-nav');
    let frame = 0;
    const measure = () => {
      frame = 0;
      const field = anchor.getBoundingClientRect();
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportBottom = viewportTop + (viewport?.height ?? innerHeight);
      const nav = header?.getBoundingClientRect();
      const bottomNav = dock?.getBoundingClientRect();
      const top = nav?.height && nav.top < field.top && nav.bottom > viewportTop
        ? Math.max(viewportTop, nav.bottom) : viewportTop;
      const bottom = bottomNav?.height ? Math.min(viewportBottom, bottomNav.top) : viewportBottom;
      const aboveRoom = field.top - top - 16;
      const belowRoom = bottom - field.bottom - 16;
      const above = belowRoom < 160 && aboveRoom > belowRoom;
      const short = (viewport?.height ?? innerHeight) <= 360;
      const smallScreen = (viewport?.width ?? innerWidth) <= 480;
      const touch = window.matchMedia('(pointer: coarse)').matches;
      setSuggestionPlacement(previous => {
        // On a short touch screen the popup needs room for a result and its heading.
        // Keep the inline layout while scrolling to those results.
        const inline = short && (smallScreen || (touch && (previous?.position === 'inline' || Math.max(aboveRoom, belowRoom) < 100)));
        const position = inline ? 'inline' : above ? 'above' : 'below';
        const room = inline ? 0 : Math.max(0, Math.floor(above ? aboveRoom : belowRoom));
        return previous?.position === position && previous.room === room ? previous : { position, room };
      });
    };
    const queueMeasure = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    window.addEventListener('scroll', queueMeasure, { passive: true });
    window.addEventListener('resize', queueMeasure);
    viewport?.addEventListener('resize', queueMeasure);
    viewport?.addEventListener('scroll', queueMeasure);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(queueMeasure) : null;
    observer?.observe(anchor);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queueMeasure);
      window.removeEventListener('resize', queueMeasure);
      viewport?.removeEventListener('resize', queueMeasure);
      viewport?.removeEventListener('scroll', queueMeasure);
      observer?.disconnect();
    };
  }, [showDropdown]);

  return (
    <section className="hero-search-section" ref={containerRef} onBlur={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
        setIsFocused(false);
        // Leaving dismisses the suggestion highlight, not the words typed.
        // A fresh focus should submit those words unless an option is picked again.
        setSelectedIndex(-1);
        setSelectedByKeyboard(false);
      }
    }} onKeyDown={event => {
      if (event.defaultPrevented || event.key !== 'Escape' || !showDropdown || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        composingQuery.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
        !(event.target instanceof HTMLElement) ||
        !(suggestionsRef.current?.contains(event.target) || event.target.matches('.hero-search-clear, .hero-search-submit'))) return;
      event.preventDefault();
      if (event.repeat) return;
      inputRef.current?.focus({ preventScroll: true });
      forgetReturnedSuggestion();
      revealInlineSearchField();
      setIsFocused(false);
      setSelectedIndex(-1);
    }}>
      <div className="container mx-auto px-6">
        <div className="hero-search-wrapper">
          {/* Glow ring */}
          <div className={`hero-search-glow ${isFocused ? 'hero-search-glow-active' : ''}`} />

          {/* Input */}
          <div className="hero-search-input-row">
            <svg className="hero-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.35-4.35" />
            </svg>
            <input
              ref={inputRef}
              type="text"
              dir="auto" aria-label="Search books, writers, or genres" maxLength={HOME_SEARCH_LIMIT}
              aria-controls={showDropdown ? "home-quick-suggestions" : undefined}
              aria-describedby={[shortQuery ? "home-query-length" : "", pasteTooLong ? "home-query-paste-limit" : ""].filter(Boolean).join(" ") || undefined}
              onPaste={event => {
                const field = event.currentTarget;
                const raw = event.clipboardData.getData('text/plain');
                const text = raw.replace(/[\r\n]+/g, ' ');
                const start = field.selectionStart ?? 0;
                const end = field.selectionEnd ?? start;
                if (field.value.length - (end - start) + text.length > HOME_SEARCH_LIMIT) {
                  event.preventDefault();
                  setPasteTooLong(true);
                  revealPlanningFieldFeedback(field, 'home-query-paste-limit');
                } else if (text !== raw) {
                  event.preventDefault();
                  field.setRangeText(text, start, end, 'end');
                  setIsFocused(true);
                  if (composingQuery.current) setQueryDraft(field.value);
                  else updateQuery(field.value);
                }
              }}
              value={queryDraft ?? query}
              onCompositionStart={event => {
                composingQuery.current = true;
                setQueryDraft(event.currentTarget.value);
              }}
              onCompositionEnd={event => {
                if (!composingQuery.current) { event.currentTarget.value = query; return; }
                composingQuery.current = false;
                setQueryDraft(null);
                updateQuery(event.currentTarget.value);
              }}
              onChange={event => {
                setIsFocused(true);
                if (composingQuery.current) setQueryDraft(event.currentTarget.value);
                else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = query;
                else updateQuery(event.currentTarget.value);
              }}
              onFocus={() => {
                setIsFocused(true);
                if (!returnSuggestion.current && !isLoading && meetsMinimumSearchLength(query) && resultQuery !== query.trim()) updateQuery(query);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search for books, users, or genres..."
              className="hero-search-input"
              autoComplete="off"
              spellCheck={false}
            />
            {(queryDraft ?? query) && (
              <button type="button" className="hero-search-clear" aria-label="Clear search" onClick={() => { composingQuery.current = false; setQueryDraft(null); updateQuery(''); inputRef.current?.focus({ preventScroll: true }); }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 6 6 18" /><path d="m6 6 12 12" />
                </svg>
              </button>
            )}
            {meetsMinimumSearchLength(query) && (
              <button className="hero-search-submit" aria-disabled={queryDraft !== null || undefined} aria-describedby={queryDraft !== null ? "home-search-composition-help" : undefined} onClick={navigateToFullSearch}>
                Search
              </button>
            )}
          </div>

          {pasteTooLong && <p id="home-query-paste-limit" role="status" className="mx-3 my-2 text-sm text-text-body dark:text-dark-text-body">Nothing was pasted. Search text can be up to {HOME_SEARCH_LIMIT.toLocaleString()} characters.</p>}
          {queryDraft !== null && <p id="home-search-composition-help" role="status" className="mx-3 my-2 text-sm text-text-body dark:text-dark-text-body">Finish typing to search for these words.</p>}
          {shortQuery && <p id="home-query-length" role="status" className="mx-3 my-2 text-sm text-text-body dark:text-dark-text-body">Enter at least two characters to search.</p>}

          {/* Inline Autocomplete Dropdown */}
          {showDropdown && (
            <div id="home-quick-suggestions" role="region" aria-label="Quick search suggestions" className="hero-search-dropdown" ref={suggestionsRef}
              data-hero-placement={suggestionPlacement?.position}
              style={suggestionPlacement ? { '--hero-suggestion-room': suggestionPlacement.room + 'px' } as React.CSSProperties : undefined}>
              {isLoading && (
                <div className="hero-search-loading" role="status">
                  <div className="search-overlay-spinner" />
                  <span>Searching...</span>
                </div>
              )}

              <p role="status" aria-atomic="true" className={selectedResult ? "my-2 px-3 text-xs text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]" : "sr-only"}>{selectedResult ? <>{(selectedIndex + 1).toLocaleString()} of {totalResults.toLocaleString()} · {selectedResult.kind}: <bdi>{selectedResult.name}</bdi></>
                  : totalResults ? countLabel(totalResults, 'quick suggestion') + ' available' : ''}</p>

              {missingReturn?.query === query && <p role="status" className="my-2 px-3 text-sm [overflow-wrap:anywhere]">{missingReturn.unconfirmed
                ? 'WordWeft couldn’t confirm the suggestion you opened. Your search is still here.'
                : 'The suggestion you opened isn’t in these results. Your search is still here.'}</p>}

              {/* Books */}
              {hasCurrentResults && books.length > 0 && (
                <div className="hero-search-group">
                  <div className="hero-search-group-label">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></svg>
                    Books
                  </div>
                  {books.map((book, i) => (
                    <a
                      key={book.id}
                      href={`/book/${encodeURIComponent(book.id)}`}
                      className={`hero-search-item ${selectedIndex === i ? 'hero-search-item-active' : ''}`}
                      onClick={event => followSuggestion(event, 'book', book.id, () => navigateToBook(book.id))}
                      onMouseMove={() => { setSelectedByKeyboard(false); setSelectedIndex(i); }}
                    >
                      <ResilientImage
                        src={book.coverUrl}
                        alt=""
                        aria-hidden="true"
                        fallbackLabel={book.title}
                        variant="cover"
                        className="hero-search-item-cover"
                      />
                      <div className="hero-search-item-info">
                        <div dir="auto" className="hero-search-item-title line-clamp-2 !whitespace-normal [overflow-wrap:anywhere]">{book.title}</div>
                        <div className="hero-search-item-meta">
                          {book.author?.name && <span>by <bdi dir="auto">{book.author.name}</bdi></span>}
                          {hasQuickRating(book.rating) && (
                            <span className="hero-search-item-rating">
                              <StarIcon className="w-3 h-3" aria-hidden="true" />
                              {quickRatingText(book.rating)}
                            </span>
                          )}
                        </div>
                        {book.genres && book.genres.length > 0 && (
                          <div className="hero-search-item-genres">
                            {book.genres.slice(0, 3).map(g => (
                              <span key={g} dir="auto" className="search-overlay-genre-pill min-w-0 max-w-full !whitespace-normal [overflow-wrap:anywhere]">{g}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      <svg className="hero-search-item-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 18 6-6-6-6" /></svg>
                    </a>
                  ))}
                </div>
              )}

              {/* Authors */}
              {hasCurrentResults && authors.length > 0 && (
                <div className="hero-search-group">
                  <div className="hero-search-group-label">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
                    Authors
                  </div>
                  {authors.map((author, i) => {
                    const idx = books.length + i;
                    const bio = profilePreviewText(author.bio);
                    return (
                      <a
                        key={author.id}
                        href={`/author/${encodeURIComponent(author.id)}`}
                        className={`hero-search-item ${selectedIndex === idx ? 'hero-search-item-active' : ''}`}
                        onClick={event => followSuggestion(event, 'author', author.id, () => navigateToAuthor(author.id))}
                        onMouseMove={() => { setSelectedByKeyboard(false); setSelectedIndex(idx); }}
                      >
                        <ResilientImage
                          src={author.avatarUrl}
                          alt=""
                          aria-hidden="true"
                          fallbackLabel={author.name}
                          className="hero-search-item-avatar"
                        />
                        <div className="hero-search-item-info">
                          <div dir="auto" className="hero-search-item-title !whitespace-normal [overflow-wrap:anywhere]">{author.name}</div>
                          {bio && <div className="hero-search-item-meta">
                            <span dir="auto" className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{bio}</span>
                          </div>}
                          {Number.isInteger(author.followersCount) && author.followersCount >= 0 && <div className="hero-search-item-meta">{countLabel(author.followersCount, 'follower')}</div>}
                        </div>
                        <svg className="hero-search-item-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 18 6-6-6-6" /></svg>
                      </a>
                    );
                  })}
                </div>
              )}

              {/* No results */}
              {searchError && <div className="search-overlay-error" role="alert"><strong>Search could not be loaded.</strong><span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{searchError}</span><button type="button" onClick={event => {
                if (event.detail === 0 && document.activeElement === event.currentTarget) inputRef.current?.focus({ preventScroll: true });
                void fetchAutocomplete(query);
              }}>Try again</button><button type="button" onClick={navigateToFullSearch}>Search all fields</button></div>}
              {hasCurrentResults && incompleteSuggestions && <div className="hero-search-empty">
                <p role="status">{partialRetry === 'pending' ? (totalResults > 0 ? 'Retrying missing suggestions. The earlier suggestions are still available.' : 'Retrying missing suggestions.')
                  : partialRetry === 'failed' ? (totalResults > 0 ? 'The missing suggestions still couldn’t load. The earlier suggestions are still available.' : 'The missing suggestions still couldn’t load.')
                  : partialRetry === 'still-incomplete' ? 'Some suggestions still couldn’t be shown after retrying.'
                  : 'Some quick suggestions couldn’t be shown.'}</p>
                <button type="button" className="ww-recovery-action mt-2" aria-disabled={isLoading || undefined} onClick={event => {
                  if (isLoading) return;
                  if (event.detail === 0) inputRef.current?.focus({ preventScroll: true });
                  void fetchAutocomplete(query, true);
                }}>Retry suggestions</button>
                {totalResults === 0 && <button type="button" className="ww-recovery-action mt-2" onClick={navigateToFullSearch}>Search all fields</button>}
              </div>}
              {hasCurrentResults && partialRetry === 'complete' && <p role="status" className="my-2 px-3 text-sm">Quick suggestions updated.</p>}
              {hasCurrentResults && !incompleteSuggestions && totalResults === 0 && (
                <div className="hero-search-empty">
                  <p className="[overflow-wrap:anywhere]">No quick suggestions for "<bdi dir="auto">{query.trim()}</bdi>"</p>
                  <p className="hero-search-empty-hint">Full search also matches genres, tags, story descriptions, and user bios.</p>
                  <button type="button" className="ww-recovery-action mt-3" onClick={navigateToFullSearch}>Search all fields</button>
                </div>
              )}

              {/* Footer */}
              {totalResults > 0 && (
                <a className="hero-search-footer" href={queryDraft !== null || !meetsMinimumSearchLength(query) ? undefined : `/search?q=${encodeURIComponent(query.trim())}`} onClick={event => {
                  if (composingQuery.current || !meetsMinimumSearchLength(query)) { event.preventDefault(); return; }
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
                  event.preventDefault();
                  navigateToFullSearch();
                }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></svg>
                  <span className="min-w-0 text-start [overflow-wrap:anywhere]">See all results for <strong>"<bdi dir="auto">{query}</bdi>"</strong></span>
                  {selectedIndex < 0 && <kbd aria-hidden="true">↵</kbd>}
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};


type HomeSortMode = 'most_read' | 'most_viewed' | 'recent_update' | 'new';
const isHomeSortMode = (value: unknown): value is HomeSortMode =>
  value === 'most_read' || value === 'most_viewed' || value === 'recent_update' || value === 'new';
function readHomeSortMode(viewerId: string | null): HomeSortMode {
  if (typeof window === 'undefined') return 'most_read';
  const saved = readHistoryState().wordWeftHomeSort;
  return saved?.path === window.location.pathname + window.location.search && saved.viewerId === viewerId
    && isHomeSortMode(saved.mode) ? saved.mode : 'most_read';
}

const emptyGenreShelves: Record<string, Book[]> = {};

export const HomePage: React.FC<{ viewerId?: string | null }> = ({ viewerId = null }) => {
  const [books, setBooks] = useState<api.ListedBook[]>([]);
  const [rankedGenres, setRankedGenres] = useState<{ name: string; bookCount: number; readCount: number }[]>([]);
  const [rankedGenresLoading, setRankedGenresLoading] = useState(true);
  const [rankedGenresError, setRankedGenresError] = useState('');
  const [genresAttempt, setGenresAttempt] = useState(0);
  const [unavailableGenreArt, setUnavailableGenreArt] = useState<Set<string>>(() => new Set());
  const [retryingGenreArt, setRetryingGenreArt] = useState<ReadonlySet<string>>(new Set());
  const [genreArtworkAttempts, setGenreArtworkAttempts] = useState<Record<string, number>>({});
  const genresHeading = useRef<HTMLHeadingElement>(null);
  const rankedGenreRetryButton = useRef<HTMLButtonElement>(null);
  const firstRecoveredGenre = useRef<HTMLAnchorElement>(null);
  const genreStrip = useRef<HTMLDivElement>(null);
  const rememberGenreTile = (event: React.MouseEvent<HTMLAnchorElement>, genre: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.detail !== 0 || document.activeElement !== event.currentTarget) return;
    const entryId = readHistoryState().wordWeftEntryId;
    if (!entryId) return;
    updateHistoryState({ wordWeftHomeGenreReturn: { entryId, viewerId, path: window.location.pathname + window.location.search, genre } });
    flushHistoryState();
  };
  useLayoutEffect(() => {
    if (rankedGenresLoading || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftHomeGenreReturn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.viewerId !== viewerId
        || saved.path !== window.location.pathname + window.location.search || typeof saved.genre !== 'string') return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftHomeGenreReturn: undefined });
      if (document.activeElement !== document.body && document.activeElement?.id !== 'main-content') return;
      const target = genreStrip.current?.querySelector<HTMLAnchorElement>(`a[data-home-genre="${CSS.escape(saved.genre)}"]`)
        ?? (rankedGenresError ? rankedGenreRetryButton.current : genresHeading.current);
      if (!target?.isConnected) return;
      target.focus({ preventScroll: true });
      const bounds = target.getBoundingClientRect();
      if (bounds.top < 80 || bounds.bottom > (window.visualViewport?.height ?? window.innerHeight) - 70) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [rankedGenresLoading, rankedGenresError, rankedGenres, viewerId]);
  const restoreRankedGenreFocus = useRef(false);
  useLayoutEffect(() => {
    if (rankedGenresLoading || !restoreRankedGenreFocus.current) return;
    restoreRankedGenreFocus.current = false;
    if (document.activeElement === genresHeading.current) {
      (rankedGenresError ? rankedGenreRetryButton.current : firstRecoveredGenre.current)?.focus();
    }
  }, [rankedGenresLoading, rankedGenresError, rankedGenres]);
  const [genreShelfData, setGenreShelfData] = useState<{ viewer: string | null; books: Record<string, Book[]> }>({ viewer: null, books: emptyGenreShelves });
  const genreBooks = genreShelfData.viewer === viewerId ? genreShelfData.books : emptyGenreShelves;
  const [loadGenreShelves, setLoadGenreShelves] = useState(false);
  const [genreShelvesLoading, setGenreShelvesLoading] = useState(false);
  const [genreShelvesError, setGenreShelvesError] = useState('');
  const [genreShelvesIncomplete, setGenreShelvesIncomplete] = useState(false);
  const [genreShelvesAttempt, setGenreShelvesAttempt] = useState(0);
  const genreShelfRef = useRef<HTMLDivElement>(null);
  const genreShelfHeading = useRef<HTMLHeadingElement>(null);
  const genreRetryTarget = useRef<HTMLButtonElement>(null);
  const genreRetryFocus = useRef(false);
  const [sortMode, setSortMode] = useState<HomeSortMode>(() => readHomeSortMode(viewerId));
  const [loadedSortMode, setLoadedSortMode] = useState(sortMode);
  useEffect(() => { setSortMode(readHomeSortMode(viewerId)); }, [viewerId]);
  const chooseHomeSort = (mode: string) => {
    if (!isHomeSortMode(mode)) return;
    setSortMode(mode);
    updateHistoryState({ wordWeftHomeSort: { path: window.location.pathname + window.location.search, viewerId, mode } });
  };
  const [loadedSortComplete, setLoadedSortComplete] = useState(false);
  const shelfHeading = useRef<HTMLHeadingElement>(null);
  const sortRetryButton = useRef<HTMLButtonElement>(null);
  const openingStories = useRef<HTMLDivElement>(null);
  const spotlightProfileLink = useRef<HTMLAnchorElement>(null);
  const sortedStories = useRef<HTMLDivElement>(null);
  const restoreSortRetryFocus = useRef(false);
  const [shelfSortAvailable, setShelfSortAvailable] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [discoveryIncomplete, setDiscoveryIncomplete] = useState(false);
  const [discoveryRetry, setDiscoveryRetry] = useState<'idle' | 'pending' | 'failed'>('idle');
  const retryMissingDiscovery = useRef(false);
  const keyboardMissingStoryRetry = useRef<HTMLButtonElement | null>(null);
  const [attempt, setAttempt] = useState(0);
  const storiesHeading = useRef<HTMLHeadingElement>(null);
  const initialRetryButton = useRef<HTMLButtonElement>(null);
  const firstRecoveredStory = useRef<HTMLAnchorElement>(null);
  const focusAfterInitialRetry = useRef(false);
  const homeSortResult = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const trigger = keyboardMissingStoryRetry.current;
    if (!trigger || isLoading) return;
    keyboardMissingStoryRetry.current = null;
    const active = document.activeElement;
    if (trigger.isConnected) {
      if (active === trigger) revealPlanningFieldFeedback(trigger, 'home-missing-stories');
      return;
    }
    if (active !== document.body && active !== trigger) return;
    const destination = firstRecoveredStory.current ?? storiesHeading.current;
    destination?.focus({ preventScroll: true });
    destination?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [isLoading, discoveryIncomplete, books]);
  useLayoutEffect(() => {
    if (isLoading || !focusAfterInitialRetry.current) return;
    focusAfterInitialRetry.current = false;
    if (document.activeElement === storiesHeading.current) {
      (loadError ? initialRetryButton.current : firstRecoveredStory.current)?.focus();
    }
  }, [isLoading, loadError, books]);
  useLayoutEffect(() => {
    if (isLoading || !restoreSortRetryFocus.current) return;
    restoreSortRetryFocus.current = false;
    if (document.activeElement !== shelfHeading.current) return;
    const destination = loadError ? sortRetryButton.current
      : sortedStories.current?.querySelector<HTMLAnchorElement>('h3 a') ?? firstRecoveredStory.current ?? homeSortResult.current;
    destination?.focus();
  }, [isLoading, loadError, books]);
  const rememberRankedStory = (event: React.MouseEvent<HTMLDivElement>) => {
    if (isLoading || loadedSortMode !== sortMode || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const clicked = event.target instanceof Element ? event.target : null;
    const control = clicked?.closest('a,button');
    const link = control instanceof HTMLAnchorElement ? control
      : !control ? clicked?.closest('article.ww-book-card')?.querySelector<HTMLAnchorElement>('h3 a[href^="/book/"]') : null;
    const href = link?.getAttribute('href');
    const entryId = readHistoryState().wordWeftEntryId;
    if (!href || !entryId) return;
    const keyboard = event.detail === 0 && document.activeElement === link;
    const bylineStoryHref = keyboard && href.startsWith('/author/')
      ? link?.closest('article')?.querySelector<HTMLAnchorElement>('h3 a[href^="/book/"]')?.getAttribute('href')
      : undefined;
    if (!href.startsWith('/book/') && !bylineStoryHref) return;
    updateHistoryState({ wordWeftHomeRankedStoryReturn: { entryId, viewerId, path: window.location.pathname + window.location.search, mode: sortMode, href,
      area: event.currentTarget === openingStories.current ? 'opening' : 'sorted',
      keyboard, bylineStoryHref } });
    flushHistoryState();
  };
  useLayoutEffect(() => {
    if (isLoading || loadedSortMode !== sortMode || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftHomeRankedStoryReturn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.viewerId !== viewerId ||
        saved.path !== window.location.pathname + window.location.search || saved.mode !== sortMode ||
        typeof saved.href !== 'string') return;
    const fromOpening = saved.area === 'opening';
    const fromSpotlight = saved.area === 'spotlight';
    const byline = typeof saved.bylineStoryHref === 'string' && saved.href.startsWith('/author/');
    const regions = byline ? [fromOpening ? openingStories.current : sortedStories.current] : [openingStories.current, sortedStories.current];
    const story = regions.flatMap(region =>
      Array.from(region?.querySelectorAll<HTMLAnchorElement>('h3 a[href^="/book/"]') ?? []))
      .find(item => item.getAttribute('href') === (byline ? saved.bylineStoryHref : saved.href));
    const link = fromSpotlight
      ? spotlightProfileLink.current?.getAttribute('href') === saved.href ? spotlightProfileLink.current : null
      : byline
      ? Array.from(story?.closest('article')?.querySelectorAll<HTMLAnchorElement>('a[href^="/author/"]') ?? [])
          .find(item => item.getAttribute('href') === saved.href)
      : story;
    const keyboard = saved.keyboard !== false;
    const target = link ?? (keyboard ? (loadError ? sortRetryButton.current ?? initialRetryButton.current
      : fromOpening ? storiesHeading.current : shelfHeading.current ?? storiesHeading.current) : null);
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftHomeRankedStoryReturn: undefined });
      const active = document.activeElement;
      // The generic route focus can land on Home’s heading before the cards load.
      // A matched keyboard return can replace that fallback, not another control.
      const atRouteHeading = keyboard && active?.id === 'home-title' && active.getAttribute('tabindex') === '-1';
      if (!target?.isConnected || (active !== document.body && active?.id !== 'main-content' && !atRouteHeading)) return;
      if (keyboard) target.focus({ preventScroll: true });
      const bounds = target.getBoundingClientRect();
      const height = window.visualViewport?.height ?? window.innerHeight;
      if (bounds.top < 96 || bounds.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [books, isLoading, loadedSortMode, loadError, sortMode, viewerId]);
  const [activeShelf, setActiveShelf] = useState(() => {
    const saved = readHistoryState().wordWeftHomeShelf;
    return saved?.path === window.location.pathname + window.location.search && saved.viewerId === viewerId && typeof saved.genre === 'string' && saved.genre.length <= 120 ? saved.genre : '';
  });
  const [heroGroups, setHeroGroups] = useState<DiscoveryHeroGroups>({ stories: [], novels: [], poems: [] });
  const [heroLoading, setHeroLoading] = useState(true);
  const [heroError, setHeroError] = useState('');
  const [heroAttempt, setHeroAttempt] = useState(0);
  const { trackEvent } = useAnalytics();
  const SORT_OPTIONS = [{ value: 'most_read', label: 'Most read this week' }, { value: 'most_viewed', label: 'Most viewed this week' }, { value: 'recent_update', label: 'Recently updated' }, { value: 'new', label: 'New arrivals' }];
  useEffect(() => {
    let active = true;
    const keepReadable = retryMissingDiscovery.current;
    retryMissingDiscovery.current = false;
    setIsLoading(true); setLoadError('');
    setDiscoveryRetry(keepReadable ? 'pending' : 'idle');
    api.getBooks({ sort: sortMode, page: 0, size: 7 }).then(response => {
      if (!active) return;
      if (!Array.isArray(response?.content)) throw new Error("Stories could not be loaded. Please try again.");
      const rawPage: unknown = response.page;
      if (rawPage != null && rawPage !== 0 && !(typeof rawPage === 'string' && /^0+$/.test(rawPage.trim()))) {
        throw new Error('WordWeft received a later or unrecognized page instead of the opening shelf. Try again.');
      }
      const available = [...new Map(response.content.filter(book => book && typeof book.id === 'string' && book.id.trim())
        .map(book => [book.id, book] as const)).values()];
      if (response.content.length && !available.length) throw new Error('Stories could not be loaded. Please try again.');
      const rawHasMore: unknown = response.hasMore;
      const hasMore = rawHasMore === true || rawHasMore === 'true' ? true : rawHasMore === false || rawHasMore === 'false' ? false : undefined;
      const rawTotal: unknown = response.totalElements;
      const total = typeof rawTotal === 'string' && /^\d+$/.test(rawTotal.trim()) ? Number(rawTotal) : rawTotal;
      const knownTotal = typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : null;
      if (!available.length && (hasMore === true || (knownTotal ?? 0) > 0 || (hasMore !== false && knownTotal !== 0))) {
        throw new Error('WordWeft couldn’t confirm whether there are stories for this sort.');
      }
      const incomplete = available.length !== response.content.length
        || (hasMore === false && knownTotal !== null && knownTotal > available.length);
      setBooks(previous => keepReadable && incomplete
        ? [...new Map([...previous, ...available].map(book => [book.id, book] as const)).values()].slice(0, 7)
        : available);
      setDiscoveryIncomplete(incomplete);
      setLoadedSortComplete(hasMore === false && available.length === response.content.length
        && (knownTotal === null || knownTotal === available.length));
      if (available.length > 3 || hasMore === true || knownTotal !== null && knownTotal > available.length) setShelfSortAvailable(true);
      setLoadedSortMode(sortMode);
      setDiscoveryRetry('idle');
      if (window.location.pathname === '/home' || window.location.pathname === '/') applyMetadata(metadataFor(parseRoute('/home'), { books: available.filter(isPublicBook) }));
    }).catch(error => {
      if (!active) return;
      if (keepReadable) setDiscoveryRetry('failed');
      else setLoadError(error instanceof Error ? error.message : 'Stories could not be loaded.');
    })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [sortMode, attempt]);
  useEffect(() => {
    let active = true;
    setRankedGenresLoading(true);
    setRankedGenresError('');
    api.getGenresRanked().then(value => {
      if (!active) return;
      const ranked = new Map<string, { name: string; bookCount: number; readCount: number }>();
      let incomplete = false;
      for (const item of value) {
        if (typeof item?.name !== 'string' || !item.name.trim()) {
          incomplete = true;
          continue;
        }
        const name = item.name.trim().normalize('NFC');
        const readableName = rankedGenreDisplayName(name);
        // Older results may carry an entity-escaped alias for the same tile.
        const key = readableName.toLowerCase();
        const prior = ranked.get(key);
        const count = (raw: unknown) => {
          const n = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
          return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : NaN;
        };
        const bookCount = count(item.bookCount);
        const readCount = count(item.readCount);
        const validCount = Number.isSafeInteger(bookCount);
        const priorValidCount = Number.isSafeInteger(prior?.bookCount);
        const preferPlainName = prior && name === readableName && rankedGenreDisplayName(prior.name) !== prior.name;
        if (!prior || (!priorValidCount && validCount) || (preferPlainName && (validCount || !priorValidCount))) {
          // Keep the first ranking position and one API-backed route/count, not a sum.
          ranked.set(key, { name, bookCount, readCount });
        }
      }
      if (incomplete && !ranked.size) {
        setRankedGenresError('Genres couldn’t be confirmed. Try loading them again.');
        return;
      }
      setRankedGenres(previous => {
        if (!incomplete) return [...ranked.values()];
        const combined = new Map(ranked);
        for (const genre of previous) {
          const key = rankedGenreDisplayName(genre.name).toLowerCase();
          if (!combined.has(key)) combined.set(key, genre);
        }
        return [...combined.values()];
      });
      if (incomplete) setRankedGenresError('Some genres couldn’t be shown. The available genres are still here.');
    })
      .catch(error => { if (active) setRankedGenresError(error instanceof Error ? error.message : 'Genres could not be loaded.'); })
      .finally(() => { if (active) setRankedGenresLoading(false); });
    return () => { active = false; };
  }, [genresAttempt]);
  useEffect(() => {
    if (isLoading || rankedGenresLoading || loadGenreShelves) return;
    const target = genreShelfRef.current;
    if (!target) return;
    if (typeof IntersectionObserver === 'undefined') { setLoadGenreShelves(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) { setLoadGenreShelves(true); observer.disconnect(); }
    }, { rootMargin: '300px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [isLoading, rankedGenresLoading, loadGenreShelves]);
  useEffect(() => {
    if (!loadGenreShelves) return;
    let active = true;
    setGenreShelvesLoading(true);
    setGenreShelvesError('');
    api.getHomeGenres().then(result => {
      if (!active) return;
      const shelves = new Map<string, { name: string; stories: Map<string, Book> }>();
      for (const [rawName, stories] of Object.entries(result.shelves)) {
        const name = rawName.trim().normalize('NFC');
        const key = name.toLocaleLowerCase();
        const shelf = shelves.get(key) ?? { name, stories: new Map<string, Book>() };
        for (const story of stories) if (!shelf.stories.has(story.id)) shelf.stories.set(story.id, story);
        if (shelf.stories.size) shelves.set(key, shelf);
      }
      const refreshed: Array<[string, Book[]]> = [...shelves.values()].map(shelf => [shelf.name, [...shelf.stories.values()]]);
      const emptied = new Set(result.emptyShelves.map(name => name.trim().normalize('NFC').toLocaleLowerCase()));
      setGenreShelfData(previous => {
        if (!result.incomplete || previous.viewer !== viewerId) return { viewer: viewerId, books: Object.fromEntries(refreshed) };
        // A partial reply can't prove a shelf vanished. Retain only previously
        // visible all-ages stories, not titles that need fresh access checks.
        const retained = new Map<string, readonly [string, Book[]]>();
        for (const [name, books] of Object.entries(previous.books)) {
          const key = name.trim().normalize('NFC').toLocaleLowerCase();
          if (emptied.has(key)) continue;
          const publicBooks = books.filter(book => book.ageRating === 'ALL_AGES' && !book.isMature);
          if (publicBooks.length) retained.set(key, [name, publicBooks]);
        }
        for (const [name, books] of refreshed) {
          const key = name.toLocaleLowerCase();
          retained.set(key, [retained.get(key)?.[0] ?? name, books]);
        }
        return { viewer: viewerId, books: Object.fromEntries(retained.values()) };
      });
      setGenreShelvesIncomplete(result.incomplete);
    })
      .catch(() => { if (active) setGenreShelvesError('Genre shelves could not be loaded.'); })
      .finally(() => { if (active) setGenreShelvesLoading(false); });
    return () => { active = false; };
  }, [loadGenreShelves, genreShelvesAttempt, viewerId]);
  useEffect(() => {
    let active = true;
    setHeroLoading(true); setHeroError('');
    api.getDiscoveryHero().then(groups => {
      if (!active) return;
      const sections = [groups?.stories, groups?.novels, groups?.poems];
      if (!groups || !sections.some(Array.isArray)) {
        setHeroError('Featured books could not be loaded.');
        return;
      }
      const visible = Object.values(normalizeDiscoveryGroups(groups)).some(books => books.length > 0);
      const incomplete = sections.some(section => !Array.isArray(section) || section.some(book =>
        !book || typeof book.id !== 'string' || !book.id.trim()
        || typeof book.title !== 'string' || !book.title.trim()
        || (book.publicationStatus !== 'published' && book.publicationStatus !== 'draft')));
      if (!visible && incomplete) {
        setHeroError('Featured books could not be loaded.');
        return;
      }
      setHeroGroups(groups);
    })
      .catch(error => { if (active) setHeroError(error instanceof Error ? error.message : 'Featured books could not be loaded.'); })
      .finally(() => { if (active) setHeroLoading(false); });
    return () => { active = false; };
  }, [heroAttempt]);
  const availableShelves = Object.keys(genreBooks);
  const savedShelfKey = activeShelf.trim().normalize('NFC').toLocaleLowerCase();
  const selectedShelf = (availableShelves.find(name => name === activeShelf)
    ?? (savedShelfKey && availableShelves.find(name => name.trim().normalize('NFC').toLocaleLowerCase() === savedShelfKey))
    ) || availableShelves[0];
  const selectedShelfLabel = selectedShelf ? decodeDisplayEntities(selectedShelf).trim() || selectedShelf : '';
  const genreShelfChoices = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const rail = genreShelfChoices.current;
    const activeChoice = rail?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!rail || !activeChoice) return;
    const reveal = () => {
      if (rail.scrollWidth <= rail.clientWidth) return;
      const viewport = rail.getBoundingClientRect();
      const chip = activeChoice.getBoundingClientRect();
      const dx = chip.left < viewport.left ? chip.left - viewport.left
        : Math.max(0, chip.right - viewport.right);
      if (dx) rail.scrollBy({ left: dx, behavior: 'instant' });
    };
    reveal();
    // A rotation or narrower window can hide the same active choice
    // without changing the selected shelf. Don't intercept manual scrolling.
    if (typeof ResizeObserver === 'undefined') return;
    const size = new ResizeObserver(reveal);
    size.observe(rail);
    return () => size.disconnect();
  }, [selectedShelf]);

  useEffect(() => {
    if (genreShelvesLoading || !genreRetryFocus.current) return;
    genreRetryFocus.current = false;
    if (document.activeElement !== document.body && document.activeElement !== genreShelfHeading.current) return;
    const target = genreShelvesError || genreShelvesIncomplete ? genreRetryTarget.current : genreShelfHeading.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const bounds = target.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    if (bounds.top < 96 || bounds.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [genreShelvesLoading, genreShelvesError, genreShelvesIncomplete, selectedShelf]);
  const shelfScroller = useRef<HTMLDivElement>(null);
  const shelfCollectionLink = useRef<HTMLAnchorElement>(null);
  const shelfPositions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    shelfPositions.current.clear();
  }, [viewerId]);
  useLayoutEffect(() => {
    const rail = shelfScroller.current;
    if (!selectedShelf || !rail) return;
    const saved = readHistoryState().wordWeftHomeShelf;
    const savedLeft = isCurrentHistoryTraversal() && saved?.path === window.location.pathname + window.location.search
      && saved.viewerId === viewerId && saved.genre === selectedShelf && Number.isFinite(saved.left) ? saved.left : 0;
    rail.scrollTo({ left: shelfPositions.current.get(selectedShelf) ?? savedLeft, behavior: 'instant' });
  }, [selectedShelf, viewerId, genreShelvesLoading]);
  useEffect(() => {
    const rememberShelfPosition = () => {
      const rail = shelfScroller.current;
      if (!selectedShelf || !rail) return;
      const path = window.location.pathname + window.location.search;
      updateHistoryState({ wordWeftHomeShelf: { path, viewerId, genre: selectedShelf, left: rail.scrollLeft } });
    };
    window.addEventListener('wordweft:before-navigation', rememberShelfPosition);
    return () => window.removeEventListener('wordweft:before-navigation', rememberShelfPosition);
  }, [selectedShelf, viewerId]);
  const rememberShelfStory = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target instanceof Element ? event.target : null;
    const control = target?.closest('a,button');
    const link = control instanceof HTMLAnchorElement ? control
      : !control ? target?.closest('article.ww-book-card')?.querySelector<HTMLAnchorElement>('h3 a[href^="/book/"]') : null;
    const href = link?.getAttribute('href');
    const entryId = readHistoryState().wordWeftEntryId;
    if (!href || !entryId || !selectedShelf) return;
    const keyboard = event.detail === 0 && document.activeElement === link;
    const bylineStoryHref = keyboard && href.startsWith('/author/')
      ? link?.closest('article')?.querySelector<HTMLAnchorElement>('h3 a[href^="/book/"]')?.getAttribute('href')
      : undefined;
    if (!href.startsWith('/book/') && !bylineStoryHref) return;
    updateHistoryState({ wordWeftHomeShelfStoryReturn: {
      entryId, viewerId, path: window.location.pathname + window.location.search,
      genre: selectedShelf, href, left: event.currentTarget.scrollLeft, keyboard, bylineStoryHref,
    } });
    flushHistoryState();
  };
  const rememberShelfCollection = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.currentTarget;
    const href = link.getAttribute('href');
    const entryId = readHistoryState().wordWeftEntryId;
    if (!href || !entryId || !selectedShelf || !shelfScroller.current) return;
    updateHistoryState({ wordWeftHomeShelfStoryReturn: {
      entryId, viewerId, path: window.location.pathname + window.location.search,
      genre: selectedShelf, href, left: shelfScroller.current.scrollLeft, collection: true,
      keyboard: event.detail === 0 && document.activeElement === link,
    } });
    flushHistoryState();
  };
  useLayoutEffect(() => {
    const shelf = shelfScroller.current;
    if (!shelf || genreShelvesLoading || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftHomeShelfStoryReturn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.viewerId !== viewerId ||
        saved.path !== window.location.pathname + window.location.search || saved.genre !== selectedShelf ||
        typeof saved.href !== 'string' || !Number.isFinite(saved.left)) return;
    const links = Array.from(shelf.querySelectorAll<HTMLAnchorElement>('h3 a[href^="/book/"]'));
    const byline = typeof saved.bylineStoryHref === 'string' && saved.href.startsWith('/author/');
    const story = links.find(item => item.getAttribute('href') === (byline ? saved.bylineStoryHref : saved.href));
    const link = saved.collection === true ? shelfCollectionLink.current : byline
      ? Array.from(story?.closest('article')?.querySelectorAll<HTMLAnchorElement>('a[href^="/author/"]') ?? [])
          .find(item => item.getAttribute('href') === saved.href)
      : story;
    if (!link || link.getAttribute('href') !== saved.href) return;
    updateHistoryState({ wordWeftHomeShelfStoryReturn: undefined });
    shelf.scrollTo({ left: saved.left, behavior: 'instant' });
    shelfPositions.current.set(selectedShelf, shelf.scrollLeft);
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      const atHomeHeading = byline && saved.keyboard && active?.id === 'home-title' && active.getAttribute('tabindex') === '-1';
      if (!link.isConnected || active !== document.body && active?.id !== 'main-content' && active !== link && !atHomeHeading) return;
      if (saved.keyboard) link.focus({ preventScroll: true });
      const bounds = link.getBoundingClientRect();
      const rail = shelf.getBoundingClientRect();
      const height = window.visualViewport?.height ?? window.innerHeight;
      const outsideVertically = bounds.top < 96 || bounds.bottom > height - 68;
      const outsideShelf = saved.collection !== true && (bounds.left < rail.left || bounds.right > rail.right);
      if (outsideShelf || outsideVertically && (saved.collection !== true || saved.keyboard)) {
        link.scrollIntoView({ block: outsideVertically ? 'center' : 'nearest', inline: 'nearest', behavior: 'instant' });
        shelfPositions.current.set(selectedShelf, shelf.scrollLeft);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [genreBooks, genreShelvesLoading, selectedShelf, viewerId]);
  const [shelfClips, setShelfClips] = useState(false);
  useEffect(() => {
    const rail = shelfScroller.current;
    if (!rail) { setShelfClips(false); return; }
    const update = () => setShelfClips(rail.scrollWidth > rail.clientWidth + 1);
    update();
    const watcher = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    watcher?.observe(rail);
    Array.from(rail.children).forEach(child => watcher?.observe(child));
    window.addEventListener('resize', update);
    return () => { watcher?.disconnect(); window.removeEventListener('resize', update); };
  }, [selectedShelf, genreBooks]);
  const featuredGenres = rankedGenres.slice(0, 8).map(genre => ({ ...genre, readableName: rankedGenreDisplayName(genre.name) }));
  const loadedOrder = SORT_OPTIONS.find(option => option.value === loadedSortMode)?.label;
  const requestedOrder = SORT_OPTIONS.find(option => option.value === sortMode)?.label;
  const featuredArtwork = Array.from(new Map(featuredGenres.flatMap(genre => {
    const artwork = getGenreArtwork(genre.readableName);
    return artwork ? [[artwork.file, artwork] as const] : [];
  })).values());
  const failedGenreArtwork = featuredArtwork.filter(artwork => unavailableGenreArt.has(artwork.file));
  const retryGenreArtwork = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!failedGenreArtwork.length || retryingGenreArt.size) return;
    const files = new Set(failedGenreArtwork.map(artwork => artwork.file));
    if (event.detail === 0 && document.activeElement === event.currentTarget) {
      const firstAffected = featuredGenres.findIndex(genre => {
        const art = getGenreArtwork(genre.readableName);
        return !!art && files.has(art.file);
      });
      const target = genreStrip.current?.querySelectorAll<HTMLAnchorElement>('a[data-home-genre]')[firstAffected];
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    setGenreArtworkAttempts(current => {
      const versions = { ...current };
      for (const file of files) versions[file] = (versions[file] ?? 0) + 1;
      return versions;
    });
    setRetryingGenreArt(files);
  };
  const spotlightCandidates = books.slice(0, 3).flatMap(({ author }) => {
    const name = typeof author?.name === 'string' ? decodeDisplayEntities(author.name).trim() : '';
    const id = typeof author?.id === 'string' ? author.id.trim() : '';
    return name ? [{ author, name, id }] : [];
  });
  // Prefer a featured writer a reader can actually visit, preserving the featured order.
  const spotlightChoice = spotlightCandidates.find(candidate => candidate.id) ?? spotlightCandidates[0];
  const spotlight = spotlightChoice?.author;
  const spotlightName = spotlightChoice?.name ?? '';
  const spotlightId = spotlightChoice?.id ?? '';
  const spotlightBio = formatAuthorBio(spotlight?.bio).trim();
  return <div className="v2-discovery">
    <DiscoveryHero groups={heroGroups} isLoading={heroLoading} loadError={heroError} onRetry={() => setHeroAttempt(value => value + 1)} onRead={() => trackEvent('navigation', 'hero_cta_click', 'Start Reading')} onWrite={() => trackEvent('navigation', 'hero_cta_click', 'Start Writing')} />
    <div className="v2-home-search"><HeroSearch key={viewerId || 'guest'} viewerId={viewerId} onScrolledPast={() => {}} /></div>
    <nav className="ww-discovery-shortcuts" aria-label="More ways to discover"><a href="/hooks"><BookOpen size={17} aria-hidden="true" /><span>Find a story by its opening</span><ArrowRight size={16} aria-hidden="true" /></a><a href="/events"><span>Reading events & challenges</span><ArrowRight size={16} aria-hidden="true" /></a></nav>
    <section className="v2-discovery-section" aria-labelledby="stories-heading">
      <div className="v2-section-heading"><div><p className="ww-page-eyebrow">Story discovery</p><h2 id="stories-heading" ref={storiesHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Find a story. Stay for a chapter.</h2></div><a href="/category">Browse stories <ArrowRight size={18} /></a></div>
      {discoveryIncomplete && !loadError && (!isLoading || discoveryRetry === 'pending') && <div className="mb-3">
        <p role="status" id="home-missing-stories" className="wv-hint">{discoveryRetry === 'pending' ? 'Retrying missing stories. The available stories are still below.'
          : discoveryRetry === 'failed' ? 'The missing stories still couldn’t be loaded. Your earlier results are still below.'
          : 'Some stories couldn’t be shown. The available stories are below.'}</p>
        <button type="button" className="v2-button secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-describedby="home-missing-stories" aria-disabled={isLoading || undefined} aria-busy={discoveryRetry === 'pending' || undefined} onClick={event => {
          if (isLoading || retryMissingDiscovery.current) return;
          keyboardMissingStoryRetry.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
          retryMissingDiscovery.current = true;
          setAttempt(value => value + 1);
        }}>Retry missing stories</button>
      </div>}
      {loadError && !shelfSortAvailable ? <div className="v2-load-state" role="alert"><BookOpen size={28} /><h3>The shelves are taking a moment.</h3><p id="home-story-load-error">{loadError}</p><button type="button" ref={initialRetryButton} className="v2-button secondary" aria-describedby="home-story-load-error" onClick={event => {
        focusAfterInitialRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
        if (focusAfterInitialRetry.current) storiesHeading.current?.focus({ preventScroll: true });
        setAttempt(value => value + 1);
      }}><RefreshCw size={16} />Try again</button></div> : isLoading && !books.length ? <div className="v2-story-discovery-grid" aria-label="Loading stories" aria-busy="true">{[0,1,2].map(index => <div className="v2-story-skeleton" key={index}><div /><span /><span /></div>)}</div> : !books.length && shelfSortAvailable ? null : !books.length ? <div className="v2-load-state"><BookOpen size={28} /><h3>A new shelf, a new beginning.</h3><p>The first stories are on their way. Your words could be among them.</p><a href="/write" className="v2-button">Start a story <ArrowRight size={16} /></a></div> : <div className="v2-story-discovery-grid" ref={openingStories} onClickCapture={rememberRankedStory}>{books.slice(0,3).map((book,index) => {
        const storyTitle = getStoryDisplayTitle(book);
        const featuredGenre = Array.isArray(book.genres) ? book.genres.map(genre => typeof genre === 'string' ? decodeDisplayEntities(genre).trim() : '').find(Boolean) : undefined;
        const featuredAuthorName = typeof book.author?.name === 'string' ? decodeDisplayEntities(book.author.name).trim() : '';
        const featuredAuthorId = typeof book.author?.id === 'string' ? book.author.id.trim() : '';
        const releasedChapters: Book['chapters'] = publicChapters(book);
        const releasedChapterIds = releasedChapters.map(chapter => typeof chapter.id === 'string' ? chapter.id.trim() : '');
        const releasedCount = new Set(releasedChapterIds.filter(Boolean)).size;
        const status = typeof book.readingStatus === 'string' ? book.readingStatus.trim().toLowerCase() : '';
        const statusLabel = status === 'completed' ? 'Completed' : status === 'hiatus' ? 'Hiatus' : status === 'ongoing' ? 'Ongoing' : 'Story status unavailable';
        const someChapterStatusesUnknown = book.chapters.some(chapter => chapter.status !== 'published' && chapter.status !== 'draft' && chapter.status !== 'scheduled');
        const chapterLabel = !book.chapterListAvailable ? 'Released chapter count unavailable'
          : (book.chapterListIncomplete || someChapterStatusesUnknown || releasedChapterIds.includes('')) ? (releasedCount === 0 ? 'Chapter release status unavailable'
            : `At least ${releasedCount.toLocaleString()} ${releasedCount === 1 ? 'chapter' : 'chapters'} released`)
          : releasedCount === 0 ? 'No chapters released' : `${releasedCount.toLocaleString()} released ${releasedCount === 1 ? 'chapter' : 'chapters'}`;
        return <article className={`v2-feature-story ww-arrive ${index === 0 ? 'lead' : ''}`} key={book.id}>
        <a className="v2-feature-cover" tabIndex={-1} aria-hidden="true" href={`/book/${encodeURIComponent(book.id)}`}><ResilientImage src={book.coverUrl} alt="" fallbackLabel={storyTitle} variant="cover" /></a>
        <div className="v2-feature-info"><p className="ww-page-eyebrow"><bdi dir="auto">{featuredGenre || 'Genre unavailable'}</bdi> · <bdi dir="auto">{statusLabel}</bdi></p><h3 dir="auto"><a ref={index === 0 ? firstRecoveredStory : undefined} href={`/book/${encodeURIComponent(book.id)}`}>{storyTitle}</a></h3>{featuredAuthorName && featuredAuthorId ? <a className="v2-feature-author" dir="auto" href={`/author/${encodeURIComponent(featuredAuthorId)}`}>{featuredAuthorName}</a> : <p className="v2-feature-author" dir="auto">{featuredAuthorName || 'Author unavailable'}</p>}<p dir="auto" className="v2-feature-summary [unicode-bidi:plaintext]">{[book.summary, book.description].map(value => typeof value === 'string' ? plainText(value.replace(/<(?=[\s\d=]|$)/g, '&lt;')) : '').find(Boolean) || 'No synopsis available.'}</p><div className="v2-feature-meta"><span><BookOpen size={15} />{chapterLabel}</span><StoryCardRating book={book} />{isKnownAgeRating(book.ageRating) && book.ageRating !== 'ALL_AGES' && <AgeRatingBadge rating={book.ageRating} compact />}<a href={`/book/${encodeURIComponent(book.id)}`} tabIndex={-1} aria-hidden="true">Read <ArrowRight size={16} /></a></div></div>
      </article>; })}</div>}
    </section>
    {(!!featuredGenres.length || !!rankedGenresError || rankedGenresLoading || genresAttempt > 0) && <section className="v2-discovery-section" aria-labelledby="genres-heading" aria-busy={rankedGenresLoading}>
      <div className="v2-section-heading"><div><p className="ww-page-eyebrow">Explore</p><h2 id="genres-heading" ref={genresHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Stories across genres.</h2></div><a href="/category?browse=genres">All genres <ArrowRight size={18} /></a></div>
      {rankedGenresLoading && <p role="status">Loading genres…</p>}
      {rankedGenresError && <div className="ww-section-retry" role="alert"><p id="home-ranked-genre-load-error">{rankedGenresError}</p><button ref={rankedGenreRetryButton} type="button" className="v2-button secondary" aria-describedby="home-ranked-genre-load-error" onClick={event => {
        restoreRankedGenreFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
        if (restoreRankedGenreFocus.current) genresHeading.current?.focus({ preventScroll: true });
        setGenresAttempt(value => value + 1);
      }}>Retry genres</button></div>}
      {genresAttempt > 0 && !rankedGenresLoading && !rankedGenresError && !featuredGenres.length && <p role="status">No featured genres yet.</p>}
      <div ref={genreStrip} className="v2-genre-strip">{featuredGenres.map((genre, index) => {
        const preferredArt = getGenreArtwork(genre.readableName);
        const retryingArt = !!preferredArt && retryingGenreArt.has(preferredArt.file);
        const fallbackArt = !preferredArt || unavailableGenreArt.has(preferredArt.file);
        const art = preferredArt && (!fallbackArt || retryingArt) ? preferredArt : null;
        const finishArtworkRetry = () => {
          if (retryingArt && art) setRetryingGenreArt(current => new Set([...current].filter(file => file !== art.file)));
        };
        return <a ref={index === 0 ? firstRecoveredGenre : undefined} className={`v2-genre-tile ww-arrive focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${fallbackArt ? 'v2-genre-tile-unillustrated' : ''}`} data-home-genre={genre.name} href={`/genre/${encodeURIComponent(genre.name)}`} key={genre.name} onClick={event => {
          rememberGenreTile(event, genre.name);
          trackEvent('navigation','genre_card_click',genre.name);
        }}>
          {art ? <img src={genreArtworkAttempts[art.file] ? `${art.file}?retry=${genreArtworkAttempts[art.file]}` : art.file} alt="" loading={retryingArt ? 'eager' : 'lazy'} className={retryingArt ? 'opacity-0' : undefined} onLoad={() => {
            if (!retryingArt) return;
            setUnavailableGenreArt(current => new Set([...current].filter(file => file !== art.file)));
            finishArtworkRetry();
          }} onError={() => {
            setUnavailableGenreArt(previous => previous.has(art.file) ? previous : new Set(previous).add(art.file));
            finishArtworkRetry();
          }} style={art.position ? { objectPosition: art.position } : undefined} /> : null}
          {fallbackArt && <i aria-hidden="true">{firstGenreSymbol(genre.readableName)}</i>}
          <span><bdi dir="auto">{genre.readableName}</bdi><small>{Number.isSafeInteger(genre.bookCount) && genre.bookCount >= 0 ? `${genre.bookCount.toLocaleString()} ${genre.bookCount === 1 ? 'story' : 'stories'}` : 'Story count unavailable'}</small></span>
        </a>;
      })}</div>
      {!!failedGenreArtwork.length && <div className="mt-3 flex flex-wrap items-center gap-2">
        <p id="home-genre-art-unavailable" className="text-sm text-text-body dark:text-dark-text-body" role="status">{retryingGenreArt.size ? "Retrying genre artwork. You can still browse the genres." : "Some genre artwork couldn’t load. You can still browse the genres."}</p>
        <button type="button" className="v2-button secondary min-h-11" aria-describedby="home-genre-art-unavailable" aria-disabled={retryingGenreArt.size > 0 || undefined} aria-busy={retryingGenreArt.size > 0 || undefined} onClick={retryGenreArtwork}>{retryingGenreArt.size ? "Retrying genre artwork…" : "Retry genre artwork"}</button>
      </div>}
      {!!featuredArtwork.length && <details className="v2-artwork-credits" onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
        event.preventDefault();
        closeDisclosureAndRevealSummary(event.currentTarget);
      }}><summary>Artwork credits</summary><p id="home-artwork-new-tab">Artwork sources open in a new tab.</p><ul>{featuredArtwork.map(art => <li key={art.file}><a href={art.source} target="_blank" rel="noopener noreferrer" aria-describedby="home-artwork-new-tab">{art.title}</a><span>{art.artist}{art.date ? `, ${art.date}` : ''} · {art.genre}</span></li>)}</ul><p>The Metropolitan Museum of Art, Open Access. Public domain images (<a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener noreferrer" aria-describedby="home-artwork-new-tab">CC0</a>).</p></details>}
    </section>}
    {shelfSortAvailable && <section className="v2-discovery-section v2-shelf" aria-labelledby="shelf-heading"><div className="v2-section-heading"><div><p className="ww-page-eyebrow">Your next read</p><h2 id="shelf-heading" ref={shelfHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">A little more to discover.</h2></div><SortDropdown options={SORT_OPTIONS} value={sortMode} onChange={chooseHomeSort} /></div>
      {loadError ? <div className="ww-section-retry" role="alert"><p id="home-sort-error">Couldn’t load “{requestedOrder}”. {books.length ? <>Still showing “{loadedOrder}”.</> : 'There are no earlier stories to show.'}</p><button type="button" ref={sortRetryButton} aria-describedby="home-sort-error" className="v2-button secondary" onClick={event => {
          restoreSortRetryFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
          if (restoreSortRetryFocus.current) shelfHeading.current?.focus({ preventScroll: true });
          setAttempt(value => value + 1);
        }}>Retry sort</button></div>
        : isLoading ? <p role="status" className="mb-3">Loading “{requestedOrder}”.{books.length > 0 && <> Still showing “{loadedOrder}”.</>}</p>
        : books.length <= 3 && <p ref={homeSortResult} role="status" tabIndex={-1} className="wv-hint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{books.length ? `${loadedSortComplete ? 'All ' : ''}${books.length === 1 ? `${books.length.toLocaleString()} story` : `${books.length.toLocaleString()} stories`} for “${loadedOrder}” ${books.length === 1 ? 'is' : 'are'} shown above.${loadedSortComplete ? '' : ' The full total isn’t confirmed.'}` : loadedSortComplete ? `No stories are available for “${loadedOrder}”.` : `No stories were returned for “${loadedOrder}”.`} Try another sort to see more.</p>}
      <div className="v2-shelf-grid" ref={sortedStories} aria-busy={isLoading} onClickCapture={rememberRankedStory}>{books.slice(3,7).map(book => <BookCard book={book} key={book.id} coverTabStop={false} mobileGenreBelowCover onClick={() => window.location.hash = `/book/${book.id}`} />)}</div></section>}
    <div ref={genreShelfRef} aria-hidden="true" />
    {!availableShelves.length && (genreShelvesLoading || genreShelvesError || genreShelvesIncomplete || genreShelvesAttempt > 0) && <section className="v2-discovery-section" aria-labelledby="home-genre-shelves-heading">
      <div className="v2-section-heading"><h2 ref={genreShelfHeading} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2" id="home-genre-shelves-heading">Choose a shelf.</h2></div>
      {genreShelvesLoading ? <p role="status">Loading genre shelves…</p> : genreShelvesError || genreShelvesIncomplete ? <div className="ww-section-retry" role="alert">
        <p>{genreShelvesError || 'The genre shelves couldn’t be fully loaded. Try again to see the missing shelves.'}</p>
        <button ref={genreRetryTarget} type="button" className="v2-button secondary" onClick={event => {
          genreRetryFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
          if (genreRetryFocus.current) genreShelfHeading.current?.focus({ preventScroll: true });
          setGenreShelvesAttempt(value => value + 1);
        }}>Retry shelves</button>
      </div> : <p role="status">No genre shelves are available yet.</p>}
    </section>}
    {selectedShelf && <section className="v2-discovery-section"><div className="v2-section-heading ww-home-genre-shelf-heading"><h2 ref={genreShelfHeading} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2">Choose a shelf.</h2><a ref={shelfCollectionLink} onClick={rememberShelfCollection} href={`/genre/${encodeURIComponent(selectedShelf)}`}>Explore <bdi dir="auto">{selectedShelfLabel}</bdi> <ArrowRight size={18} aria-hidden="true" /></a></div><div ref={genreShelfChoices} className="v2-genre-tabs" role="group" aria-label="Explore a genre shelf" onKeyDown={event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
        !(event.target instanceof HTMLButtonElement)) return;
      const choices = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[aria-controls="home-genre-shelf-stories"]')];
      const current = choices.indexOf(event.target);
      if (current < 0 || choices.length < 2) return;
      const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
      const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : step ? (current + step + choices.length) % choices.length : -1;
      if (next < 0) return;
      event.preventDefault();
      choices[next].focus();
    }}>{availableShelves.map(genre => <button type="button" key={genre} aria-pressed={(selectedShelf) === genre} aria-controls="home-genre-shelf-stories" onClick={() => {
      if (selectedShelf && shelfScroller.current) shelfPositions.current.set(selectedShelf, shelfScroller.current.scrollLeft);
      setActiveShelf(genre);
      updateHistoryState({ wordWeftHomeShelf: { path: window.location.pathname + window.location.search, viewerId, genre } });
    }}><bdi dir="auto">{decodeDisplayEntities(genre).trim() || genre}</bdi></button>)}</div>{(genreShelvesIncomplete || genreShelvesError) && <div className="ww-section-retry">
      <p role="status">{genreShelvesLoading ? 'Checking for missing genre shelves…' : 'Some genre shelves couldn’t be shown. You can still browse the shelves below.'}</p>
      <button type="button" ref={genreRetryTarget} className="v2-button secondary" aria-disabled={genreShelvesLoading || undefined} onClick={event => {
        if (genreShelvesLoading) return;
        genreRetryFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
        if (genreRetryFocus.current) genreShelfHeading.current?.focus({ preventScroll: true });
        setGenreShelvesAttempt(value => value + 1);
      }}>Retry missing shelves</button></div>}<p id="home-shelf-contents-status" className="wv-hint [overflow-wrap:anywhere]" role="status">{countLabel(genreBooks[selectedShelf]?.length ?? 0, "story", "stories")} shown on the <bdi dir="auto">{selectedShelfLabel}</bdi> shelf.</p>{shelfClips && <p id="home-shelf-scroll-hint" className="wv-hint mb-2">Swipe or scroll for more stories. With the shelf focused, Home and End jump to either end.</p>}<div id="home-genre-shelf-stories" ref={shelfScroller} className="v2-scroll-shelf focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" key={selectedShelf}
      tabIndex={shelfClips ? 0 : undefined} role="region" aria-label={`Stories on the ${selectedShelfLabel} shelf`} onClickCapture={rememberShelfStory} aria-describedby={shelfClips ? "home-shelf-scroll-hint" : undefined} aria-keyshortcuts={shelfClips ? "Home End" : undefined} onKeyDown={event => {
        if (!shelfClips || event.target !== event.currentTarget || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || (event.key !== 'Home' && event.key !== 'End')) return;
        event.preventDefault();
        const shelf = event.currentTarget;
        const direction = getComputedStyle(shelf).direction === 'rtl' ? -1 : 1;
        shelf.scrollTo({ left: event.key === 'Home' ? 0 : shelf.scrollWidth * direction, behavior: 'instant' });
      }}>{(genreBooks[selectedShelf] || []).map(book => <BookCard key={book.id} book={book} coverTabStop={false} mobileGenreBelowCover onClick={() => window.location.hash = `/book/${book.id}`} />)}</div></section>}
    {spotlightName && <section className="v2-author-spotlight"><ResilientImage src={spotlight?.avatarUrl} alt="" aria-hidden="true" fallbackLabel={spotlightName} /><div className="min-w-0 [overflow-wrap:anywhere]"><p className="ww-page-eyebrow">Meet a storyteller</p><h2 dir="auto" className="text-start">{spotlightName}</h2>{spotlightBio && <p dir="auto" className="text-start whitespace-pre-line">{spotlightBio}</p>}{spotlightId && <a ref={spotlightProfileLink} href={`/author/${encodeURIComponent(spotlightId)}`} onClick={event => {
      if (isLoading || loadedSortMode !== sortMode || event.defaultPrevented || event.button !== 0 || event.detail !== 0 ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || document.activeElement !== event.currentTarget) return;
      const entryId = readHistoryState().wordWeftEntryId;
      const href = event.currentTarget.getAttribute('href');
      if (!entryId || !href) return;
      updateHistoryState({ wordWeftHomeRankedStoryReturn: { entryId, viewerId, path: window.location.pathname + window.location.search,
        mode: sortMode, href, area: 'spotlight', keyboard: true } });
      flushHistoryState();
    }} aria-label={`View writer profile: ${spotlightName}`}>View writer profile <ArrowRight size={16} aria-hidden="true" /></a>}</div></section>}
    <Footer />
  </div>;
};
