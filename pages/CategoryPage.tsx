import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';

import { meetsMinimumSearchLength } from '../utils/discoveryFilters';
import React, { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { availableGenreShortcuts, searchGenreCatalog, type AvailableGenre } from '../utils/discoveryFilters';
import type { Book } from '../types';
import { BookCard, StoryCardAuthor } from '../components/BookCard';
import { AgeRatingBadge } from '../components/AgeRatingBadge';
import { AIBadge } from '../components/AIBadge';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';
import { CatalogPlaceholder } from '../components/ContentPlaceholder';
import { Footer } from '../components/Footer';
import { Squares2X2Icon, Bars3Icon, ChevronDownIcon, FunnelIcon, XMarkIcon, StarIcon, SearchIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { applyMetadata } from '../utils/pageMetadata';
import { metadataFor, parseRoute, isPublicBook, plainText } from '../seo/metadata.mjs';
import { ResilientImage } from '../components/ResilientImage';
import { useDialog } from '../hooks/useDialog';
import '../styles/discovery-v2.css';
import '../styles/discovery-controls.css';

const browseGenreLabel = (name: string) => decodeDisplayEntities(name).trim() || name;
const browseGenreFilterKey = (name: string) => name.trim().toLowerCase();
const browseGenreSearchLabels = (name: string) => {
    const label = browseGenreLabel(name);
    const joined = label.replace(/([\p{L}\p{M}])[-‐‑](?=\p{L})/gu, '$1');
    return joined === label ? label : `${label} ${joined}`;
};

type ViewMode = 'grid' | 'list';
type SortOption = 'most_read' | 'most_viewed' | 'recent_update' | 'new';

const SORT_OPTIONS: Array<[SortOption, string]> = [
  ['most_read', 'Most Read'],
  ['most_viewed', 'Most Viewed'],
  ['recent_update', 'Recently Updated'],
  ['new', 'Newly Added'],
];

const GenreStoryCount = ({ count }: { count: number }) =>
  <small>{count.toLocaleString()}<span className="sr-only">{count === 1 ? ' story' : ' stories'}</span></small>;

const browsePageNumber = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return value;
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) ? numeric : value;
};

const browseCount = (value: unknown) => {
  const count = browsePageNumber(value);
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : NaN;
};

const browseMore = (value: unknown) => value === 'true' ? true : value === 'false' ? false : value;

const readableBrowseBooks = (items: Book[]) => items
  .filter(book => book && typeof book.id === 'string' && !!book.id.trim())
  .map(book => {
    const id = book.id.trim();
    return id === book.id ? book : { ...book, id };
  });

const appendBrowsePage = (current: Book[], incoming: Book[]) => {
  const seen = new Set(current.map(book => book.id));
  return [...current, ...incoming.filter(book => {
    if (seen.has(book.id)) return false;
    seen.add(book.id);
    return true;
  })];
};

interface CatalogJourney {
  viewMode: ViewMode;
  sortOption: SortOption;
  selectedGenres: string[];
  genreSearch: string;
  libraryQuery: string;
  page: number;
}

const readCatalogJourney = (genre: string | null): CatalogJourney => {
  const saved = readHistoryState()?.wordWeftCatalog;
  const valid = saved?.path === window.location.pathname ? saved : {};
  const text = (value: unknown) => typeof value === 'string' ? value.slice(0, 200) : '';
  return {
    viewMode: valid.viewMode === 'list' ? 'list' : 'grid',
    sortOption: SORT_OPTIONS.some(([value]) => value === valid.sortOption) ? valid.sortOption : 'most_read',
    selectedGenres: genre ? [genre] : Array.isArray(valid.selectedGenres) ? valid.selectedGenres.filter((value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= 100).slice(0, 1) : [],
    genreSearch: text(valid.genreSearch),
    libraryQuery: text(valid.libraryQuery),
    page: Number.isInteger(valid.page) && valid.page >= 0 && valid.page <= 50 ? valid.page : 0,
  };
};

const listCardGenreNames = (genres: Book['genres']) =>
  // Match equivalent labels for display, but use the record's exact genre key in links.
  searchGenreCatalog(Array.isArray(genres) ? genres : [], [], '');

const BookListItem: React.FC<{ book: Book; onClick: () => void; showTotalViews: boolean }> = ({ book, onClick, showTotalViews }) => {
  const rawRating: unknown = book.rating;
  const totalViews = browseCount(book.viewCount);
  const reviewCount = browseCount(book.reviewsCount);
  const statusKey = typeof book.readingStatus === 'string' ? book.readingStatus.trim().toLowerCase() : '';
  const storyStatus = statusKey === 'completed' ? 'Completed'
    : statusKey === 'hiatus' ? 'Hiatus'
    : statusKey === 'ongoing' ? 'Ongoing' : 'Story status unavailable';
  const numericRating = typeof rawRating === 'number' ? rawRating : typeof rawRating === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(rawRating) ? Number(rawRating) : NaN;
  const rating = Number.isFinite(numericRating) && numericRating >= 1 && numericRating <= 5 ? numericRating : null;
  const ratingLabel = rating === null ? null : rating >= 4.995 && rating < 5
    ? `Almost ${(5).toLocaleString()}` : rating.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return (
  <div className="v2-story-list-item ww-arrive flex flex-col sm:flex-row gap-6 p-4 bg-white dark:bg-dark-surface rounded-2xl shadow-soft hover:shadow-lifted cursor-pointer transition-all duration-300 hover:-translate-y-1" onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        (event.target instanceof Element && event.target.closest('a,button'))) return;
    if (!window.getSelection()?.toString()) onClick();
  }}>
    <a className="ww-list-cover-link rounded-xl" href={`/book/${encodeURIComponent(book.id)}`} tabIndex={-1} aria-hidden="true">
      <ResilientImage src={book.coverUrl} alt="" fallbackLabel={getStoryDisplayTitle(book)} variant="cover" className="size-full object-cover rounded-xl" />
    </a>
    <div className="min-w-0 flex-1">
      <h3 className="font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich"><a data-catalog-open={book.id} href={`/book/${encodeURIComponent(book.id)}`} className="hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><bdi dir="auto">{getStoryDisplayTitle(book)}</bdi></a></h3>
      <p className="text-sm font-medium text-text-body dark:text-dark-text-body mb-2"><StoryCardAuthor author={book.author} prefix linkClassName="rounded-sm underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[760px]:inline-flex max-[760px]:min-h-11 max-[760px]:min-w-11 max-[760px]:max-w-full max-[760px]:items-center max-[760px]:underline" /></p>
      <div className="flex flex-wrap gap-2 mb-2">
        {listCardGenreNames(book.genres).map(g => <a key={g} href={`/genre/${encodeURIComponent(g)}`} dir="auto" className="min-w-0 max-w-full [overflow-wrap:anywhere] text-xs font-sans font-medium bg-accent/10 text-accent px-2 py-1 rounded-full hover:bg-accent/20 dark:bg-[var(--ww-brand-soft)] dark:text-[var(--ww-brand)] dark:hover:bg-[var(--ww-brand-soft)] dark:hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[760px]:inline-flex max-[760px]:min-h-11 max-[760px]:min-w-11 max-[760px]:items-center max-[760px]:justify-center">{browseGenreLabel(g)}</a>)}
      </div>
      <div className="mb-3 flex items-center gap-x-2 gap-y-1 text-sm text-gray-600 [flex-wrap:wrap] dark:text-gray-400">
        <AgeRatingBadge rating={book.ageRating} compact />
        {book.isAIGenerated === true && <AIBadge className="max-w-full" />}
        <span className="min-w-0 rounded-full border border-[var(--ww-line)] px-2 py-0.5 text-xs font-semibold text-[var(--ww-copy)] [overflow-wrap:anywhere]">{storyStatus}</span>
        {reviewCount === 0 ? <span>{rating !== null ? 'Rating unavailable' : 'No ratings yet'}</span> : <>
          {rating !== null ? <span className="inline-flex items-center gap-1">
            <StarIcon className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span><span aria-hidden="true">{ratingLabel} / {(5).toLocaleString()}</span><span className="sr-only">Rated {ratingLabel} out of {(5).toLocaleString()}</span></span>
          </span> : <span>Rating unavailable</span>}
          {!Number.isSafeInteger(reviewCount) ? <span>Review count unavailable</span>
            : <span>{reviewCount.toLocaleString()} {reviewCount === 1 ? 'review' : 'reviews'}</span>}
        </>}
        {showTotalViews && <span className="min-w-0 [overflow-wrap:anywhere]">{Number.isSafeInteger(totalViews)
          ? `${totalViews.toLocaleString()} total ${totalViews === 1 ? 'view' : 'views'}`
          : 'Total views unavailable'}</span>}
      </div>
      <p dir="auto" className="text-sm text-text-body dark:text-dark-text-body line-clamp-2 mb-4 [overflow-wrap:anywhere]">{[book.summary, book.description].map(value => typeof value === "string" ? plainText(value.replace(/<(?=[\s\d=]|$)/g, '&lt;')) : "").find(Boolean) || "No synopsis available."}</p>
      <a href={`/book/${encodeURIComponent(book.id)}`} tabIndex={-1} aria-hidden="true" className="font-sans font-semibold text-sm text-accent dark:text-[var(--ww-brand)] hover:underline">Open story <span aria-hidden="true">→</span></a>
    </div>
  </div>
  );
};


export const CategoryPage: React.FC<{ genre: string | null; favoriteGenres?: string[] }> = ({ genre, favoriteGenres = [] }) => {
    const { trackEvent } = useAnalytics();
  const [journey] = useState(() => readCatalogJourney(genre));
  const [viewMode, setViewMode] = useState<ViewMode>(journey.viewMode);
  const [sortOption, setSortOption] = useState<SortOption>(journey.sortOption);
  const [selectedGenres, setSelectedGenres] = useState<string[]>(journey.selectedGenres);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [books, setBooks] = useState<Book[]>([]);
  const [page, setPage] = useState(journey.page);
  const [hasMore, setHasMore] = useState(false);
  const [pagingUnconfirmed, setPagingUnconfirmed] = useState(false);
  const [totalBooks, setTotalBooks] = useState(0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [rankedGenres, setRankedGenres] = useState<AvailableGenre[]>([]);
  const [draftGenre, setDraftGenre] = useState<string[]>([]);
  const [draftSort, setDraftSort] = useState<SortOption>(sortOption);
  const [allGenres, setAllGenres] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalogPartial, setCatalogPartial] = useState(false);
  const [partialRetry, setPartialRetry] = useState<'idle' | 'pending' | 'failed' | 'still-incomplete'>('idle');
  const partialRetryRequest = useRef<{ genre?: string; sort: SortOption; page: number } | null>(null);
  const partialReloadInFlight = useRef<symbol | null>(null);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [repeatedPage, setRepeatedPage] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [genresStatus, setGenresStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [genreAttempt, setGenreAttempt] = useState(0);
  const [genresIncomplete, setGenresIncomplete] = useState(false);
  const [genreSearch, setGenreSearch] = useState(journey.genreSearch);
  const [draftGenreSearch, setDraftGenreSearch] = useState('');
  const [libraryQuery, setLibraryQuery] = useState(journey.libraryQuery);
  const composingLibrarySearch = useRef(false);
  const librarySearchInput = useRef<HTMLInputElement>(null);
  const composingLibraryEnter = useRef(false);
  const composingLibraryTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(composingLibraryTimer.current), []);
  const [librarySearchError, setLibrarySearchError] = useState('');
  const libraryPasteLimitWarning = `Nothing was pasted. Use ${(200).toLocaleString()} characters or fewer to search.`;

  const sortDropdownRef = useRef<HTMLDivElement>(null);
  const sortButtonRef = useRef<HTMLButtonElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const openSortAtEnd = useRef(false);
  const allGenresRadioRef = useRef<HTMLInputElement>(null);
  const sidebarGenreSearchRef = useRef<HTMLInputElement>(null);
  const draftGenreSearchRef = useRef<HTMLInputElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const failedLoadMoreTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (isLoadingMore || !loadMoreFailed) return;
    const trigger = failedLoadMoreTrigger.current;
    failedLoadMoreTrigger.current = null;
    if (!trigger || document.activeElement !== trigger || !trigger.isConnected) return;
    const button = trigger.getBoundingClientRect();
    const warning = loadMoreRef.current?.querySelector('#browse-load-more-error')?.getBoundingClientRect();
    const { top, bottom } = sortViewport();
    const targetTop = warning && button.bottom - warning.top <= bottom - top ? warning.top : button.top;
    const shift = targetTop < top ? targetTop - top : button.bottom > bottom ? button.bottom - bottom : 0;
    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
  }, [isLoadingMore, loadMoreFailed]);
  const catalogResults = useRef<HTMLDivElement>(null);
  const retryCatalogButton = useRef<HTMLButtonElement>(null);
  const emptyCatalogHeading = useRef<HTMLHeadingElement>(null);
  const catalogSummary = useRef<HTMLParagraphElement>(null);
  const browseHeading = useRef<HTMLHeadingElement>(null);
  const focusAfterEmptyGenreReset = useRef<{ sawLoading: boolean } | null>(null);
  useLayoutEffect(() => {
    const pending = focusAfterEmptyGenreReset.current;
    const summary = catalogSummary.current;
    if (!pending || !summary || selectedGenres.length > 0) return;
    if (document.activeElement !== summary) { focusAfterEmptyGenreReset.current = null; return; }
    if (isLoading) { pending.sawLoading = true; return; }
    if (!pending.sawLoading && !books.length && !loadError) return;
    const frame = requestAnimationFrame(() => {
      focusAfterEmptyGenreReset.current = null;
      if (!summary.isConnected || document.activeElement !== summary) return;
      const bounds = summary.getBoundingClientRect();
      const { top, bottom } = sortViewport();
      const shift = bounds.top < top ? bounds.top - top : bounds.bottom > bottom ? bounds.bottom - bottom : 0;
      if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedGenres.length, isLoading, books.length, loadError]);
  const filterBackdropPressed = useRef(false);
  const mobileFiltersTrigger = useRef<HTMLButtonElement>(null);
  const focusAfterFilterApply = useRef(false);
  const filterWasOpen = useRef(false);
  useEffect(() => {
    if (isFilterOpen) { filterWasOpen.current = true; return; }
    if (!filterWasOpen.current) return;
    filterWasOpen.current = false;
    const applied = focusAfterFilterApply.current;
    focusAfterFilterApply.current = false;
    const mobileTrigger = mobileFiltersTrigger.current;
    if (!applied && mobileTrigger?.getClientRects().length) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement !== mobileTrigger && document.activeElement !== document.body) return;
      const sidebar = sidebarGenreSearchRef.current;
      if (!applied && sidebar?.getClientRects().length) sidebar.focus();
      else catalogSummary.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isFilterOpen]);
  const keyboardCatalogRetry = useRef<{ filter: string | undefined; sort: SortOption; trigger: HTMLButtonElement } | null>(null);
  useEffect(() => {
    if (isLoading) return;
    const requested = keyboardCatalogRetry.current;
    if (!requested) return;
    keyboardCatalogRetry.current = null;
    if (requested.filter !== selectedGenres[0] || requested.sort !== sortOption) return;
    if (document.activeElement !== requested.trigger && document.activeElement !== catalogSummary.current) return;
    const destination = loadError ? retryCatalogButton.current
      : catalogResults.current?.querySelector<HTMLElement>('.ww-book-info h3 a[href], [data-catalog-open]') ?? emptyCatalogHeading.current;
    destination?.focus();
  }, [books, isLoading, loadError, selectedGenres, sortOption]);
  const keyboardAppend = useRef<{ bookId: string | null; trigger: HTMLButtonElement } | null>(null);
  const endOfCatalog = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (isLoadingMore) return;
    const requested = keyboardAppend.current;
    if (!requested) return;
    keyboardAppend.current = null;
    const active = document.activeElement;
    const lostTrigger = active === document.body && !requested.trigger.isConnected;
    if (active !== requested.trigger && active !== catalogSummary.current && !lostTrigger) return;
    if (requested.bookId === null) { endOfCatalog.current?.focus(); return; }
    const href = '/book/' + encodeURIComponent(requested.bookId);
    const links = Array.from(catalogResults.current?.querySelectorAll<HTMLElement>('.ww-book-info h3 a[href], [data-catalog-open]') || []);
    const state = readHistoryState();
    const saved = state.wordWeftBrowseStoryReturn;
    const returning = isCurrentHistoryTraversal() && saved?.keyboard && !saved.bylineHref && saved.entryId === state.wordWeftEntryId
      && saved.path === window.location.pathname && (!saved.sort || (saved.sort === sortOption && saved.genre === selectedGenres[0]));
    const exact = returning ? links.find(node => node.getAttribute('href') === saved.href) : null;
    const destination = exact ?? links.find(node => node.getAttribute('href') === href || node.dataset.catalogOpen === requested.bookId);
    destination?.focus();
  }, [books, isLoadingMore, selectedGenres, sortOption]);
  const rememberStoryReturn = (href: string, keyboard: boolean, cardBody = false, bylineHref?: string) => {
    const entryId = readHistoryState().wordWeftEntryId;
    if (!entryId) return;
    updateHistoryState({ wordWeftBrowseStoryReturn: {
      entryId, href, path: window.location.pathname, keyboard, bylineHref, cardBody: cardBody || undefined,
      sort: sortOption, genre: selectedGenres[0],
    } });
  };
  const rememberVisitedStory = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="/book/"]') : null;
    const href = link?.getAttribute('href');
    if (link && href) {
      rememberStoryReturn(href, event.detail === 0 && document.activeElement === link);
      return;
    }
    const author = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="/author/"]') : null;
    const bylineHref = author?.getAttribute('href');
    if (!author || !bylineHref || event.detail !== 0 || document.activeElement !== author) return;
    const titleHref = author.closest('article.ww-book-card, .v2-story-list-item')
      ?.querySelector<HTMLAnchorElement>('h3 a[href^="/book/"]')?.getAttribute('href');
    if (titleHref) rememberStoryReturn(titleHref, true, false, bylineHref);
  };
  const openStoryFromCardBody = (bookId: string) => {
    const href = `/book/${encodeURIComponent(bookId)}`;
    rememberStoryReturn(href, false, true);
    navigatePath(href);
  };
  useEffect(() => {
    if (isLoading || loadError || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftBrowseStoryReturn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.path !== window.location.pathname) return;
    const links = catalogResults.current?.querySelectorAll<HTMLAnchorElement>('.ww-book-info h3 a[href], [data-catalog-open]');
    const sameCollection = !saved.sort || (saved.sort === sortOption && saved.genre === selectedGenres[0]);
    const matchingTitle = sameCollection ? Array.from(links ?? []).find(link => link.getAttribute('href') === saved.href) : undefined;
    const title = saved.bylineHref
      ? Array.from(matchingTitle?.closest('article.ww-book-card, .v2-story-list-item')
          ?.querySelectorAll<HTMLAnchorElement>('a[href^="/author/"]') ?? [])
          .find(link => link.getAttribute('href') === saved.bylineHref)
      : matchingTitle;
    // A failed restore of a later page leaves its exact Back target unresolved.
    if (!title && sameCollection && (loadMoreFailed || catalogPartial || hasMore || pagingUnconfirmed)) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftBrowseStoryReturn: null });
      const active = document.activeElement;
      const untouchedRouteHeading = saved.keyboard && active === browseHeading.current;
      if (!title?.isConnected || (active !== document.body && !untouchedRouteHeading && !(saved.cardBody && !saved.keyboard && active?.id === 'main-content'))) return;
      if (saved.keyboard) title.focus({ preventScroll: true });
      const bounds = title.getBoundingClientRect();
      if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) title.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [books, isLoading, loadError, viewMode, loadMoreFailed, catalogPartial, hasMore, pagingUnconfirmed, selectedGenres, sortOption]);
  const requestSequenceRef = useRef(0);
  const journeyPathRef = useRef(window.location.pathname);
  const initialFiltersRef = useRef({ genre: selectedGenres[0], sort: sortOption });
  const restoringPageRef = useRef(journey.page);
  const filterRef = useDialog(isFilterOpen, () => setIsFilterOpen(false));
  useLayoutEffect(() => {
    const drawer = filterRef.current;
    const viewport = window.visualViewport;
    if (!isFilterOpen || !drawer || !viewport) return;
    // Keep the bottom action inside the visual viewport when pinch zoom
    // or an on-screen keyboard leaves part of the layout viewport covered.
    const fit = () => {
      drawer.toggleAttribute('data-constrained-visual-viewport', viewport.width < window.innerWidth - 1 || viewport.height < window.innerHeight - 1);
      drawer.style.bottom = `${Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height)}px`;
      drawer.style.left = `${Math.max(0, viewport.offsetLeft)}px`;
      drawer.style.right = `${Math.max(0, window.innerWidth - viewport.offsetLeft - viewport.width)}px`;
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
      drawer.removeAttribute('data-constrained-visual-viewport');
      drawer.style.removeProperty('bottom');
      drawer.style.removeProperty('left');
      drawer.style.removeProperty('right');
    };
  }, [isFilterOpen, filterRef]);

  const toggleGenre = (g: string) => {
    setSelectedGenres(prev => prev.some(name => browseGenreFilterKey(name) === browseGenreFilterKey(g)) ? [] : [g]);
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (sortDropdownRef.current && !sortDropdownRef.current.contains(event.target as Node)) {
        setIsSortOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229
          || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      setIsFilterOpen(false);
      setIsSortOpen(false);
    };
    window.addEventListener('keydown', handleEscape);

    return () => {
      window.removeEventListener('keydown', handleEscape);

    };
  }, [isFilterOpen]);

  useEffect(() => {
    setGenresStatus('loading');
    let active = true;
    api.getGenres().then(value => {
      if (!active) return;
      const readable = value.filter(genre => typeof genre === 'string' && genre.trim());
      const incomplete = readable.length !== value.length;
      setAllGenres(previous => {
        if (genreAttempt === 0 || !incomplete) return readable;
        const seen = new Set<string>();
        return [...readable, ...previous].filter(genre => {
          const key = genre.trim().normalize('NFC').toLocaleLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      });
      setGenresIncomplete(incomplete);
      setGenresStatus('ready');
    }).catch(() => { if (active) setGenresStatus('error'); });
    return () => { active = false; };
  }, [genreAttempt]);

  useEffect(() => {
    let active = true;
    api.getGenresRanked().then(value => {
      if (!active) return;
      setRankedGenres(value.flatMap(item => {
        if (typeof item?.name !== 'string' || !item.name.trim()) return [];
        const name = item.name.trim().normalize('NFC');
        const bookCount = browseCount(item.bookCount);
        const readCount = browseCount(item.readCount);
        return Number.isSafeInteger(bookCount) ? [{ name, bookCount, readCount: Number.isSafeInteger(readCount) ? readCount : 0 }] : [];
      }));
    }).catch(() => { /* Omit unavailable shortcuts; taxonomy still works. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const requestSequence = ++requestSequenceRef.current;
    const retry = partialRetryRequest.current;
    partialRetryRequest.current = null;
    const keepReadable = !!retry && retry.genre === selectedGenres[0] && retry.sort === sortOption;
    const partialAttempt = keepReadable ? Symbol() : null;
    partialReloadInFlight.current = partialAttempt;
    const restorePage = keepReadable ? retry.page
      : initialFiltersRef.current.genre === selectedGenres[0] && initialFiltersRef.current.sort === sortOption ? restoringPageRef.current : 0;
    restoringPageRef.current = restorePage;
    setPartialRetry(keepReadable ? 'pending' : 'idle');
    if (!keepReadable) {
      setIsLoading(true);
      setCatalogPartial(false);
      setLoadMoreFailed(false);
      setPage(0);
    }
    setIsLoadingMore(false);
    setRepeatedPage(false);
    setLoadError(null);
    const load = async () => {
      let res = await api.getBooks({ genre: selectedGenres[0], sort: sortOption, page: 0, size: 20 });
      if (!Array.isArray(res?.content)) throw new Error("Stories could not be loaded. Please try again.");
      if (res.page != null && browsePageNumber(res.page) !== 0) throw new Error('The first page of stories didn’t load. Try again for the first results.');
      if (!res.content.length && (browseMore(res.hasMore) === true || browseCount(res.totalElements) > 0)) {
        throw new Error('The catalogue reports stories, but none were returned for this page. Try again.');
      }
      if (!res.content.length && browseMore(res.hasMore) !== false && browseCount(res.totalElements) !== 0) {
        throw new Error('WordWeft couldn’t confirm whether there are any stories here. Try loading this page again.');
      }
      const firstPage = readableBrowseBooks(res.content);
      if (res.content.length && !firstPage.length) throw new Error('Stories could not be loaded. Please try again.');
      let partial = firstPage.length < res.content.length;
      const firstPageIds = new Set<string>();
      let content = firstPage.filter(book => {
        if (firstPageIds.has(book.id)) return false;
        firstPageIds.add(book.id);
        return true;
      });
      partial = partial || content.length < firstPage.length;
      let loadedPage = 0;
      // Fresh totals can substantiate replay of earlier visited pages even
      // if the pagination flag is missing. Do not override a confirmed end.
      const canReplayVisitedPage = () => {
        const hasNext = browseMore(res.hasMore);
        return hasNext === true || (hasNext !== false && !partial && browseCount(res.totalElements) > content.length);
      };
      while (loadedPage < restorePage && canReplayVisitedPage() && active && requestSequence === requestSequenceRef.current) {
        try {
          const next = await api.getBooks({ genre: selectedGenres[0], sort: sortOption, page: loadedPage + 1, size: 20 });
          if (!Array.isArray(next?.content) || (next.page != null && browsePageNumber(next.page) !== loadedPage + 1)) throw new Error("This page of stories could not be loaded.");
          const available = readableBrowseBooks(next.content);
          if (next.content.length && !available.length) throw new Error('This page of stories could not be loaded.');
          // An empty page is only a confirmed end when the server says so.
          // Leave the earlier pages in place so Retry can load this exact page.
          if (!next.content.length && browseMore(next.hasMore) !== false) throw new Error('The next page didn’t add any stories.');
          partial = partial || available.length < next.content.length;
          res = next;
          const combined = appendBrowsePage(content, available);
          partial = partial || combined.length < content.length + available.length;
          content = combined;
          loadedPage++;
        } catch {
          if (!active || requestSequence !== requestSequenceRef.current) return;
          if (keepReadable) throw new Error('The requested page still couldn’t be loaded.');
          setLoadMoreFailed(true);
          break;
        }
      }
      if (!active || requestSequence !== requestSequenceRef.current) return;
      restoringPageRef.current = 0;
      const more = browseMore(res.hasMore);
      const total = browseCount(res.totalElements);
      const reportedMissing = more === false && Number.isSafeInteger(total) && total > content.length;
      const incompleteRetry = keepReadable && (partial || reportedMissing);
      if (keepReadable && !incompleteRetry && more === false) setLoadMoreFailed(false);
      setPartialRetry(incompleteRetry ? 'still-incomplete' : 'idle');
      // A reply that reports missing stories cannot prove an earlier readable card is gone.
      setBooks(previous => incompleteRetry ? appendBrowsePage(content, previous) : content);
      setCatalogPartial(partial || incompleteRetry);
      setPage(loadedPage);
      setHasMore(more === true);
      setPagingUnconfirmed(typeof more !== "boolean");
      setTotalBooks(total);
      setIsLoading(false);
      if (window.location.pathname === '/category') applyMetadata(metadataFor(parseRoute('/category'), { books: content.filter(isPublicBook) }));
    };
    void load().catch((error) => {
      if (!active || requestSequence !== requestSequenceRef.current) return;
      if (keepReadable) { restoringPageRef.current = 0; setPartialRetry('failed'); return; }
      setLoadError(error instanceof Error ? error.message : 'The library could not be loaded.');
      setIsLoading(false);
    }).finally(() => {
      if (partialReloadInFlight.current === partialAttempt) partialReloadInFlight.current = null;
    });
    return () => {
      active = false;
      if (partialReloadInFlight.current === partialAttempt) partialReloadInFlight.current = null;
    };
  }, [selectedGenres, sortOption, loadAttempt]);

  useEffect(() => {
    // Keep browsing choices on this entry so opening a story and going Back
    // restores the same collection without interfering with navigation's scroll state.
    if (window.location.pathname !== journeyPathRef.current) return;
    updateHistoryState({ wordWeftCatalog: {
      path: journeyPathRef.current, viewMode, sortOption, selectedGenres, genreSearch, libraryQuery,
      // A first-page failure can interrupt Back restoration before any results
      // load. Keep the pending depth on this entry for the next navigation.
      page: isLoading || loadError ? restoringPageRef.current : page,
    } });
  }, [viewMode, sortOption, selectedGenres, genreSearch, libraryQuery, page, isLoading, loadError]);

  const loadNextPage = async (keyboardTrigger?: HTMLButtonElement) => {
    if ((!hasMore && !pagingUnconfirmed) || isLoading || isLoadingMore || partialReloadInFlight.current || partialRetryRequest.current) return;
    const nextPage = page + 1;
    const requestSequence = requestSequenceRef.current;
    setIsLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const response = await api.getBooks({ genre: selectedGenres[0], sort: sortOption, page: nextPage, size: 20 });
      if (!Array.isArray(response?.content) || (response.page != null && browsePageNumber(response.page) !== nextPage)) throw new Error("This page of stories could not be loaded.");
      if (requestSequence !== requestSequenceRef.current) return;
      const available = readableBrowseBooks(response.content);
      if (response.content.length && !available.length) throw new Error('This page of stories could not be loaded.');
      const currentIds = new Set(books.map(book => book.id));
      const appended = available.find(book => !currentIds.has(book.id));
      const confirmedRepeat = !appended && available.length > 0 && available.length === response.content.length
        && browsePageNumber(response.page) === nextPage && browseMore(response.hasMore) === true;
      if (!appended && browseMore(response.hasMore) !== false && !confirmedRepeat) throw new Error("The next page didn’t add any stories.");
      setRepeatedPage(confirmedRepeat);
      if (keyboardTrigger) {
        if (appended || browseMore(response.hasMore) !== true) keyboardAppend.current = { bookId: appended?.id ?? null, trigger: keyboardTrigger };
      }
      setBooks(current => appendBrowsePage(current, available));
      if (available.length < response.content.length || appendBrowsePage(books, available).length < books.length + available.length) setCatalogPartial(true);
      setPage(nextPage);
      setHasMore(browseMore(response.hasMore) === true);
      setPagingUnconfirmed(typeof browseMore(response.hasMore) !== "boolean");
      setTotalBooks(browseCount(response.totalElements));
    } catch {
      if (requestSequence === requestSequenceRef.current) {
        failedLoadMoreTrigger.current = keyboardTrigger ?? null;
        setLoadMoreFailed(true);
      }
    } finally {
      if (requestSequence === requestSequenceRef.current) setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    const target = loadMoreRef.current;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!target || !hasMore || isLoading || loadMoreFailed || repeatedPage || connection?.saveData === true) return;
    const observer = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) void loadNextPage();
    }, { rootMargin: '500px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, isLoading, isLoadingMore, loadMoreFailed, repeatedPage, page, selectedGenres, sortOption]);

  const sortViewport = () => {
    const header = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect();
    const dock = document.querySelector('.v2-bottom-nav');
    const bottom = dock?.getClientRects().length ? dock.getBoundingClientRect().top : window.innerHeight;
    return { top: Math.max(0, header?.bottom ?? 0) + 8, bottom: Math.min(window.innerHeight, bottom) - 8 };
  };

  const revealSortTrigger = (trigger: HTMLButtonElement) => {
    const bounds = trigger.getBoundingClientRect();
    const viewport = sortViewport();
    const delta = bounds.top < viewport.top ? bounds.top - viewport.top
      : bounds.bottom > viewport.bottom ? bounds.bottom - viewport.bottom : 0;
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
  };

  const handleSortToggle = () => setIsSortOpen(prev => !prev);
  const closeSortMenu = () => {
    setIsSortOpen(false);
    const trigger = sortButtonRef.current;
    if (trigger) {
      trigger.focus({ preventScroll: true });
      revealSortTrigger(trigger);
    }
  };

  const revealSortOption = (item?: HTMLButtonElement | null) => {
    const panel = sortMenuRef.current;
    if (!item || !panel) return;
    item.focus({ preventScroll: true });
    const itemBounds = item.getBoundingClientRect();
    const panelBounds = panel.getBoundingClientRect();
    if (itemBounds.bottom > panelBounds.bottom - 2) panel.scrollTop += itemBounds.bottom - panelBounds.bottom + 2;
    else if (itemBounds.top < panelBounds.top + 2) panel.scrollTop -= panelBounds.top + 2 - itemBounds.top;
  };

  useLayoutEffect(() => {
    const panel = sortMenuRef.current;
    const trigger = sortButtonRef.current;
    if (!isSortOpen || !panel || !trigger) return;
    const placeMenu = () => {
      const bounds = trigger.getBoundingClientRect();
      const viewport = sortViewport();
      const gap = 8;
      const above = Math.max(0, bounds.top - viewport.top - gap);
      const below = Math.max(0, viewport.bottom - bounds.bottom - gap);
      const firstOption = panel.querySelector('[role="menuitemradio"]');
      const rowHeight = (firstOption?.getBoundingClientRect().height ?? 44) + 6;
      // Very short, zoomed windows sometimes have room only if the menu
      // overlaps its opener. Keep the menu between the fixed bars in that case.
      const overlay = Math.max(above, below) < rowHeight;
      const openAbove = !overlay && panel.scrollHeight + 2 > below && above > below;
      panel.style.top = overlay ? `${viewport.top - bounds.top}px` : openAbove ? 'auto' : 'calc(100% + 8px)';
      panel.style.bottom = openAbove ? 'calc(100% + 8px)' : 'auto';
      panel.style.maxHeight = `${Math.max(0, overlay ? viewport.bottom - viewport.top : openAbove ? above : below)}px`;
      if (document.activeElement instanceof HTMLButtonElement && panel.contains(document.activeElement)) {
        revealSortOption(document.activeElement);
      }
    };
    revealSortTrigger(trigger);
    placeMenu();
    const choices = panel.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
    revealSortOption(openSortAtEnd.current ? choices[choices.length - 1] : panel.querySelector<HTMLButtonElement>('[aria-checked="true"]'));
    openSortAtEnd.current = false;
    window.addEventListener('resize', placeMenu);
    const panelSize = new ResizeObserver(placeMenu);
    panelSize.observe(panel);
    panelSize.observe(trigger);
    window.addEventListener('scroll', placeMenu, { passive: true });
    return () => {
      panelSize.disconnect();
      window.removeEventListener('resize', placeMenu);
      window.removeEventListener('scroll', placeMenu);
    };
  }, [isSortOpen]);

  const handleSortMenuKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Tab' && event.shiftKey) {
      // In a short viewport the scrollable menu itself can receive browser focus.
      // Going backward leaves the menu and exposes its opener again.
      event.preventDefault();
      closeSortMenu();
      return;
    }
    if (event.shiftKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSortMenu();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
    if (!choices.length) return;
    event.preventDefault();
    const index = choices.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
    revealSortOption(choices[next]);
  };

  const filteredGenres = searchGenreCatalog(allGenres, selectedGenres, genreSearch, { matchWordsInAnyOrder: true, foldLatinAccents: true, displayLabel: browseGenreSearchLabels });
  const unavailableDraftGenre = genresStatus === 'ready' && !genresIncomplete && draftGenre[0] && draftGenre[0] !== selectedGenres[0]
    && !allGenres.some(genre => browseGenreFilterKey(genre) === browseGenreFilterKey(draftGenre[0])) ? draftGenre[0] : '';
  const filteredDraftGenres = searchGenreCatalog(allGenres, selectedGenres, draftGenreSearch, { matchWordsInAnyOrder: true, foldLatinAccents: true, displayLabel: browseGenreSearchLabels });
  const genreListUnavailable = genresStatus === 'error' || (genresStatus === 'ready' && genresIncomplete && !allGenres.length);
  const genreFeedback = (matchingCount: number, mobile = false) => genreListUnavailable
    ? <div className="my-2"><p role="status" id={mobile ? 'browse-mobile-genres-error' : 'browse-sidebar-genres-error'} className="mb-2 text-sm text-text-body dark:text-dark-text-body">{allGenres.length ? 'Missing genres couldn’t be loaded. You can still use the ones shown.' : 'Genre filters couldn’t be loaded.'}</p><button className="ww-recovery-action" type="button" aria-describedby={mobile ? 'browse-mobile-genres-error' : 'browse-sidebar-genres-error'} onClick={event => {
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
          (mobile ? draftGenreSearchRef.current : sidebarGenreSearchRef.current)?.focus();
        }
        setGenreAttempt(value => value + 1);
      }}>Retry genres</button></div>
    : genresStatus === 'loading'
      ? <p className="my-2 text-sm text-text-body dark:text-dark-text-body" role="status">Loading genres…</p>
      : matchingCount === 0 ? <p data-browse-no-genre-match tabIndex={-1} className="my-2 text-sm text-text-body dark:text-dark-text-body [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status">{(mobile ? draftGenreSearch : genreSearch).trim()
        ? <>No genres match <bdi dir="auto">“{(mobile ? draftGenreSearch : genreSearch).trim()}”</bdi>{genresIncomplete ? ' among the filters that loaded' : ''}.</>
        : 'No genre filters are available.'}</p> : (mobile ? draftGenreSearch : genreSearch).trim() ? <p className="my-2 text-sm text-text-body dark:text-dark-text-body" role="status">{matchingCount.toLocaleString()} {matchingCount === 1 ? "matching genre" : "matching genres"}</p> : null;
  const partialGenreRetry = (mobile: boolean) => genresStatus === 'ready' && genresIncomplete && !genreListUnavailable && <div className="my-2 text-sm text-text-body dark:text-dark-text-body">
    <p role="status" id={mobile ? 'browse-mobile-genres-partial' : 'browse-sidebar-genres-partial'}>Some genres couldn’t be shown. You can still select the ones shown.</p>
    <button type="button" className="ww-recovery-action" aria-describedby={mobile ? 'browse-mobile-genres-partial' : 'browse-sidebar-genres-partial'} onClick={event => {
      if (event.detail === 0 && document.activeElement === event.currentTarget) (mobile ? draftGenreSearchRef.current : sidebarGenreSearchRef.current)?.focus({ preventScroll: true });
      setGenreAttempt(value => value + 1);
    }}>Retry missing genres</button>
  </div>;
  const clearGenreButton = (mobile: boolean) => visibleGenreQuery(mobile) && <button className="ww-recovery-action shrink-0" type="button" aria-label="Clear genre search" onClick={() => {
    if (composingGenreSearch.current === mobile) {
      composingGenreSearch.current = null;
      setGenreComposition(null);
    }
    if (mobile) {
      setDraftGenreSearch('');
      draftGenreSearchRef.current?.focus({ preventScroll: true });
    } else {
      setGenreSearch('');
      sidebarGenreSearchRef.current?.focus({ preventScroll: true });
    }
  }}>Clear</button>;
  const [genreComposition, setGenreComposition] = useState<{ mobile: boolean; value: string } | null>(null);
  const composingGenreSearch = useRef<boolean | null>(null);
  const visibleGenreQuery = (mobile: boolean) => genreComposition?.mobile === mobile
    ? genreComposition.value : mobile ? draftGenreSearch : genreSearch;
  const changeGenreSearch = (value: string, mobile: boolean) => {
    if (composingGenreSearch.current === mobile) setGenreComposition({ mobile, value });
    else if (mobile) setDraftGenreSearch(value);
    else setGenreSearch(value);
  };
  const changeGenreInput = (event: React.ChangeEvent<HTMLInputElement>, mobile: boolean) => {
    if (composingGenreSearch.current !== mobile && (event.nativeEvent as InputEvent).isComposing) {
      event.currentTarget.value = visibleGenreQuery(mobile);
      return;
    }
    changeGenreSearch(event.currentTarget.value, mobile);
  };
  const beginGenreComposition = (value: string, mobile: boolean) => {
    composingGenreSearch.current = mobile;
    setGenreComposition({ mobile, value });
  };
  const finishGenreComposition = (input: HTMLInputElement, mobile: boolean) => {
    if (composingGenreSearch.current !== mobile) { input.value = visibleGenreQuery(mobile); return; }
    const value = input.value;
    composingGenreSearch.current = null;
    setGenreComposition(null);
    changeGenreSearch(value, mobile);
  };
  const clearGenreSearchOnEscape = (event: React.KeyboardEvent<HTMLInputElement>, mobile = false) => {
    if ((event.key === 'ArrowDown' || event.key === 'Enter') && (mobile ? draftGenreSearch : genreSearch).trim()
        && !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
        && composingGenreSearch.current !== mobile && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
      const group = event.currentTarget.closest(mobile ? '#browse-mobile-filters' : 'fieldset');
      const first = group?.querySelector<HTMLElement>('[data-browse-genre-match]')
        ?? (event.key === 'Enter' && genresStatus === 'ready'
          ? group?.querySelector<HTMLElement>('[data-browse-no-genre-match]') : null);
      if (first) {
        event.preventDefault();
        if (mobile) {
          first.focus({ preventScroll: true });
          first.scrollIntoView({ block: 'center', behavior: 'instant' });
        } else first.focus();
      }
      return;
    }
    if (event.key !== 'Escape' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (composingGenreSearch.current === mobile || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (!(mobile ? draftGenreSearch : genreSearch)) return;
    event.preventDefault();
    event.stopPropagation();
    changeGenreSearch('', mobile);
  };
  // Ranked rows split case variants, but the shelf filter matches them together.
  const seenQuickGenres = new Set<string>();
  const shortcutFavorites = favoriteGenres.flatMap(favorite => {
    if (typeof favorite !== 'string') return [];
    const key = browseGenreFilterKey(favorite);
    if (rankedGenres.some(item => browseGenreFilterKey(item.name) === key)) return [favorite];
    // Translate a legacy saved label only when it identifies one actual
    // catalog choice. Keep that choice's real spelling for the filter.
    const displayKey = browseGenreFilterKey(browseGenreLabel(favorite));
    const matches = rankedGenres.filter(item => browseGenreFilterKey(browseGenreLabel(item.name)) === displayKey);
    return matches.length === 1 ? [matches[0].name] : [];
  });
  const quickGenres = availableGenreShortcuts(rankedGenres, shortcutFavorites, rankedGenres.length).filter(item => {
    const key = browseGenreFilterKey(item.name);
    if (seenQuickGenres.has(key)) return false;
    seenQuickGenres.add(key);
    return true;
  }).slice(0, 6);
  const reportedCountMismatch = !hasMore && !pagingUnconfirmed && Number.isSafeInteger(totalBooks) && totalBooks > books.length;
  const hasIncompleteCatalog = catalogPartial || reportedCountMismatch;
  const storyCountLabel = reportedCountMismatch
    ? `Showing ${books.length.toLocaleString()} of ${totalBooks.toLocaleString()} reported stories`
    : !catalogPartial && Number.isSafeInteger(totalBooks) && (hasMore ? totalBooks > books.length : totalBooks >= books.length)
      ? `${totalBooks.toLocaleString()} ${totalBooks === 1 ? 'story' : 'stories'}`
    : `Showing ${books.length.toLocaleString()} ${books.length === 1 ? 'story' : 'stories'} · Total unavailable`;
  const genreCount = (name: string) => {
    const matches = rankedGenres.filter(item => browseGenreFilterKey(item.name) === browseGenreFilterKey(name));
    // A story can carry both spellings, so adding the split counts may count it twice.
    return matches.length === 1 ? matches[0].bookCount : undefined;
  };
  const openFilters = useCallback(() => { if (composingGenreSearch.current === true) { composingGenreSearch.current = null; setGenreComposition(null); } setDraftGenre(selectedGenres); setDraftSort(sortOption); setDraftGenreSearch(''); setIsFilterOpen(true); }, [selectedGenres, sortOption]);
  const openedGenrePicker = useRef(false);
  useEffect(() => {
    if (openedGenrePicker.current || new URLSearchParams(window.location.search).get('browse') !== 'genres') return;
    const path = window.location.pathname + window.location.search;
    const state = readHistoryState();
    const consumed = state.wordWeftBrowseGenrePicker;
    if (state.wordWeftEntryId && consumed?.entryId === state.wordWeftEntryId && consumed.path === path) return;
    const frame = requestAnimationFrame(() => {
      if (window.location.pathname + window.location.search !== path) return;
      openedGenrePicker.current = true;
      const entryId = readHistoryState().wordWeftEntryId;
      if (entryId) updateHistoryState({ wordWeftBrowseGenrePicker: { entryId, path } });
      if (mobileFiltersTrigger.current?.getClientRects().length) {
        openFilters();
        return;
      }
      const sidebar = sidebarGenreSearchRef.current;
      sidebar?.focus({ preventScroll: true });
      sidebar?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [openFilters]);

  const handleLibrarySearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (composingLibrarySearch.current || composingLibraryEnter.current) return;
    const query = libraryQuery.trim();
    if (!meetsMinimumSearchLength(query) || query.length > 200) {
      setLibrarySearchError(!meetsMinimumSearchLength(query) ? 'Enter at least two characters to search.' : `Use ${(200).toLocaleString()} characters or fewer to search.`);
      const field = librarySearchInput.current;
      if (field) {
        field.focus({ preventScroll: true });
        revealPlanningFieldFeedback(field, 'catalog-search-hint');
      }
      return;
    }
    setLibrarySearchError('');
    navigatePath(`/search?q=${encodeURIComponent(query)}`);
  };

  const draftSortChanged = draftSort !== sortOption;
  const draftGenreChanged = draftGenre[0] !== selectedGenres[0];
  const hasDraftFilterChanges = draftSortChanged || draftGenreChanged;
  const filterApplyLabel = draftSortChanged && draftGenreChanged ? 'Apply genre and sort' : draftSortChanged ? 'Apply sort' : draftGenreChanged ? 'Apply genre' : 'Done';
  const filterDrawer = (
    <div className="fixed inset-0 z-50 bg-black/40"
      onPointerDown={event => { filterBackdropPressed.current = event.target === event.currentTarget; }}
      onPointerCancel={() => { filterBackdropPressed.current = false; }}
      onClick={event => {
        const pressedBackdrop = filterBackdropPressed.current;
        filterBackdropPressed.current = false;
        if (pressedBackdrop && event.target === event.currentTarget) setIsFilterOpen(false);
      }}>
      <div className="absolute bottom-0 left-0 right-0 ww-catalog-filter-sheet max-h-[85dvh] overflow-y-auto bg-white dark:bg-dark-surface rounded-t-3xl p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl" onClick={e => e.stopPropagation()} onFocusCapture={event => {
        const drawer = event.currentTarget;
        const target = event.target;
        const footer = drawer.querySelector('.ww-catalog-apply');
        const header = drawer.firstElementChild;
        const pinnedHeader = header && getComputedStyle(header).position === 'sticky' ? header : null;
        if (!(target instanceof HTMLElement) || !footer || footer.contains(target) ||
            pinnedHeader?.contains(target) || getComputedStyle(footer).position !== 'sticky') return;
        requestAnimationFrame(() => {
          if (!target.isConnected || document.activeElement !== target) return;
          const top = Math.max(drawer.getBoundingClientRect().top, pinnedHeader?.getBoundingClientRect().bottom ?? 0) + 4;
          const bottom = footer.getBoundingClientRect().top - 4;
          const bounds = target.getBoundingClientRect();
          if (top >= bottom) return;
          const offset = bounds.top < top || bounds.height > bottom - top ? bounds.top - top
            : bounds.bottom > bottom ? bounds.bottom - bottom : 0;
          if (offset) drawer.scrollBy({ top: offset, behavior: 'instant' });
        });
      }} ref={filterRef} tabIndex={-1} id="browse-mobile-filters" role="dialog" aria-modal="true" aria-labelledby="mobile-filter-heading">
        <div className="flex justify-between items-center mb-4">
          <h3 id="mobile-filter-heading" className="font-sans text-xl font-bold dark:text-dark-text-rich">Filters</h3>
          <button type="button" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md px-2 focus-visible:outline focus-visible:outline-2" aria-label={hasDraftFilterChanges ? 'Close without applying filters' : 'Close filters'} onClick={() => setIsFilterOpen(false)}><span className="text-sm font-semibold">{hasDraftFilterChanges ? 'Discard changes' : 'Close'}</span><XMarkIcon className="h-5 w-5 dark:text-dark-text-body" aria-hidden="true" /></button>
        </div>
        <div>
          <h4 className="font-sans font-semibold mb-3 dark:text-dark-text-rich">Genres</h4>
          <div className="mb-3 flex items-center gap-2">
          <input
            type="text"
            dir="auto"
            placeholder="Search genres..."
            aria-label="Search genres"
            data-dialog-focus
            aria-keyshortcuts={draftGenreSearch ? filteredDraftGenres.length ? 'Escape ArrowDown Enter' : genresStatus === 'ready' ? 'Escape Enter' : 'Escape' : undefined}
            onKeyDown={event => clearGenreSearchOnEscape(event, true)}
            ref={draftGenreSearchRef}
            value={visibleGenreQuery(true)}
            onCompositionStart={event => beginGenreComposition(event.currentTarget.value, true)}
            onCompositionEnd={event => finishGenreComposition(event.currentTarget, true)}
            onChange={event => changeGenreInput(event, true)}
            className="w-full min-w-0 h-11 px-4 rounded-xl text-sm font-sans border-gray-300 shadow-sm focus:ring-accent focus:border-accent dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
          />
            {clearGenreButton(true)}
          </div>
          <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto">
            {filteredDraftGenres.map(g => {
              const isSelected = draftGenre.includes(g);
              return (
                <button type="button" key={g} data-browse-genre-match aria-pressed={isSelected} onClick={() => setDraftGenre(previous => previous.includes(g) ? [] : [g])} className={`inline-flex min-h-11 min-w-11 max-w-full items-center justify-center gap-1 whitespace-normal px-3 py-1.5 rounded-full text-sm font-sans font-medium transition-colors ${isSelected ? 'bg-primary text-white' : 'bg-gray-100 dark:bg-dark-surface-alt text-text-body dark:text-dark-text-body'}`}>
                  <bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{browseGenreLabel(g)}</bdi>
                  {isSelected && <span aria-hidden="true" data-selected-indicator className="shrink-0 font-bold">✓</span>}
                </button>
              );
            })}
          </div>
          {genreFeedback(filteredDraftGenres.length, true)}{partialGenreRetry(true)}
          {draftGenre.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p role="status" className="min-w-0 break-words text-sm text-text-body dark:text-dark-text-body">Selected genre: <strong><bdi dir="auto">{browseGenreLabel(draftGenre[0])}</bdi></strong></p>
            <button type="button" className="min-h-11 rounded px-2 text-sm text-accent hover:underline" onClick={event => {
              if (event.detail === 0 && document.activeElement === event.currentTarget) {
                const search = draftGenreSearchRef.current;
                search?.focus({ preventScroll: true });
                requestAnimationFrame(() => {
                  if (search && document.activeElement === search) search.scrollIntoView({ block: 'center', behavior: 'instant' });
                });
              }
              setDraftGenre([]);
            }}>Clear genre filter</button>
          </div>}
        </div>
        <div className="mt-5">
          <h4 className="font-sans font-semibold mb-3 dark:text-dark-text-rich">Sort stories</h4>
          <div className="flex flex-wrap gap-2">{SORT_OPTIONS.map(([value, label]) => <button type="button" key={value} data-browse-sort-option aria-pressed={draftSort === value} onClick={() => setDraftSort(value)} className={`inline-flex min-h-11 min-w-11 max-w-full items-center justify-center gap-[4px] px-[12px] py-1.5 rounded-full text-sm font-sans font-medium ${draftSort === value ? 'bg-primary text-white' : 'bg-gray-100 dark:bg-dark-surface-alt text-text-body dark:text-dark-text-body'}`}>
            <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span><span aria-hidden="true" className="w-[14px] shrink-0">{draftSort === value && <span data-mobile-sort-selected className="font-bold">✓</span>}</span>
          </button>)}</div>
        </div>
        {unavailableDraftGenre && <p id="browse-draft-genre-unavailable" role="status" className="mt-3 text-sm [overflow-wrap:anywhere]">The refreshed list no longer includes <bdi dir="auto">{browseGenreLabel(unavailableDraftGenre)}</bdi>. Choose another genre or clear it before applying.</p>}
        {hasDraftFilterChanges && !unavailableDraftGenre && <p id="browse-filters-pending" role="status" className="mt-3 text-sm text-text-body dark:text-dark-text-body">Changes aren’t applied yet. Select {filterApplyLabel} to update the stories.</p>}
        <button type="button" aria-disabled={!!unavailableDraftGenre || undefined} aria-describedby={unavailableDraftGenre ? 'browse-draft-genre-unavailable' : hasDraftFilterChanges ? 'browse-filters-pending' : undefined} onClick={event => {
            if (unavailableDraftGenre) return;
            if (hasDraftFilterChanges) {
              focusAfterFilterApply.current = event.detail === 0 && document.activeElement === event.currentTarget;
              if (draftGenre[0] !== selectedGenres[0]) setSelectedGenres(draftGenre);
              if (draftSort !== sortOption) setSortOption(draftSort);
            }
            setIsFilterOpen(false);
          }} className="ww-catalog-apply mt-6 w-full bg-accent text-white font-sans font-semibold py-3 rounded-xl aria-disabled:cursor-not-allowed aria-disabled:opacity-60">{filterApplyLabel}</button>
      </div>
    </div>
  );

  return (
    <div className="ww-library-page min-h-screen">
      <div className="ww-library-container container mx-auto px-4 sm:px-6 py-8">
        <span className="ww-page-eyebrow">Find your next chapter</span>
        <h1 ref={browseHeading} className="font-sans text-4xl font-extrabold text-text-rich dark:text-dark-text-rich mb-4">
          {genre || 'Browse stories'}
        </h1>
        <p className="text-lg text-text-body dark:text-dark-text-body max-w-2xl mb-8">
          Choose a story. Follow your curiosity.
        </p>
        <div className="ww-library-discovery">
          <form onSubmit={handleLibrarySearch} className="ww-library-search" role="search" aria-label="Find stories in WordWeft">
            <SearchIcon className="w-5 h-5" />
            <input ref={librarySearchInput} type="text" role="searchbox" inputMode="search" className="[&::-webkit-search-cancel-button]:appearance-none" dir="auto" value={libraryQuery} maxLength={200} enterKeyHint="search"
              onPaste={event => {
                const input = event.currentTarget;
                const raw = event.clipboardData.getData('text/plain');
                const text = raw.replace(/[\r\n]+/g, ' ');
                const start = input.selectionStart ?? input.value.length;
                const end = input.selectionEnd ?? start;
                if (input.value.length - (end - start) + text.length > 200) {
                  event.preventDefault();
                  setLibrarySearchError(libraryPasteLimitWarning);
                  revealPlanningFieldFeedback(input, 'catalog-search-hint');
                } else if (text !== raw) {
                  event.preventDefault();
                  input.setRangeText(text, start, end, 'end');
                  setLibraryQuery(input.value);
                  setLibrarySearchError('');
                }
              }} aria-invalid={!!librarySearchError && librarySearchError !== libraryPasteLimitWarning || undefined}
              onCompositionStart={() => { composingLibrarySearch.current = true; }}
              onCompositionEnd={event => { if (!composingLibrarySearch.current) event.currentTarget.value = libraryQuery; composingLibrarySearch.current = false; }}
              onKeyDown={event => {
                const blockedPaste = librarySearchError === libraryPasteLimitWarning;
                if (event.key === 'Escape' && (libraryQuery || blockedPaste) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
                    && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !composingLibrarySearch.current) {
                  event.preventDefault();
                  if (event.repeat) return;
                  if (!blockedPaste) setLibraryQuery('');
                  setLibrarySearchError('');
                  return;
                }
                if (event.key !== 'Enter') return;
                window.clearTimeout(composingLibraryTimer.current);
                composingLibraryEnter.current = composingLibrarySearch.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
                // A modified Enter still triggers implicit form submission in Chromium.
                // Do not cancel an IME's own candidate-selection Enter.
                if (!composingLibraryEnter.current && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) {
                  event.preventDefault();
                  return;
                }
                if (composingLibraryEnter.current) composingLibraryTimer.current = window.setTimeout(() => { composingLibraryEnter.current = false; }, 0);
              }}
              onChange={event => {
                if (!composingLibrarySearch.current && (event.nativeEvent as InputEvent).isComposing) { event.currentTarget.value = libraryQuery; return; }
                setLibraryQuery(event.target.value); setLibrarySearchError('');
              }} placeholder="Search stories" aria-label="Search the library" aria-describedby={librarySearchError ? 'catalog-search-hint catalog-search-fields' : 'catalog-search-fields'} />
            <button type="submit">Search</button>
          </form>
          {librarySearchError && <p id="catalog-search-hint" role="status" className="text-sm text-accent mt-2">{librarySearchError}</p>}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3">
            <p id="catalog-search-fields" className="text-xs text-text-body dark:text-dark-text-body">Search by title, genre, tag, or summary.{selectedGenres[0] && <> Search looks across all genres, not just <bdi dir="auto">{browseGenreLabel(selectedGenres[0])}</bdi>.</>}</p>
            {libraryQuery && <button type="button" aria-label="Clear story search" className="min-h-11 shrink-0 rounded px-2 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={() => { composingLibrarySearch.current = false; composingLibraryEnter.current = false; setLibraryQuery(''); setLibrarySearchError(''); librarySearchInput.current?.focus(); }}>Clear</button>}
          </div>
          {quickGenres.length > 0 && (
            <div className="ww-library-quick-genres">
              <span>Start with</span>
              {quickGenres.map(item => {
                const selected = selectedGenres.some(name => browseGenreFilterKey(name) === browseGenreFilterKey(item.name));
                const count = genreCount(item.name);
                return <button type="button" key={item.name} aria-pressed={selected} onClick={() => toggleGenre(item.name)} className={selected ? 'active' : ''}>
                  {selected && <span aria-hidden="true" data-quick-genre-selected className="me-1 font-bold">✓</span>}
                  <bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{browseGenreLabel(item.name)}</bdi>{count !== undefined && <GenreStoryCount count={count} />}
                </button>;
              })}
            </div>
          )}
        </div>

        <div className="v2-browse-layout">
          <aside className="v2-browse-filters" aria-label="Story filters" onBlur={event => {
            const sidebar = event.currentTarget;
            if (event.relatedTarget || sidebar.getClientRects().length) return;
            // A narrow layout hides the whole desktop filter sidebar.
            requestAnimationFrame(() => {
              const compact = mobileFiltersTrigger.current;
              if (document.activeElement !== document.body || !compact?.getClientRects().length) return;
              compact.focus({ preventScroll: true });
              revealSortTrigger(compact);
            });
          }}>
            <fieldset><legend>Genre</legend><input ref={sidebarGenreSearchRef} type="search" dir="auto" aria-label="Search genres" aria-keyshortcuts={genreSearch ? filteredGenres.length ? 'Escape ArrowDown Enter' : genresStatus === 'ready' ? 'Escape Enter' : 'Escape' : undefined} onKeyDown={event => clearGenreSearchOnEscape(event)} placeholder="Find a genre" value={visibleGenreQuery(false)} onCompositionStart={event => beginGenreComposition(event.currentTarget.value, false)} onCompositionEnd={event => finishGenreComposition(event.currentTarget, false)} onChange={event => changeGenreInput(event, false)} className="ww-genre-search [&::-webkit-search-cancel-button]:hidden" />{clearGenreButton(false)}<label><input ref={allGenresRadioRef} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" type="radio" name="browse-genre" checked={!selectedGenres.length} onChange={() => setSelectedGenres([])} />All stories</label>{filteredGenres.map(item => {
              const count = genreCount(item);
              return <label key={item}><input type="radio" name="browse-genre" data-browse-genre-match checked={selectedGenres.includes(item)} onChange={() => setSelectedGenres([item])} /><bdi dir="auto">{browseGenreLabel(item)}</bdi>{count !== undefined && <GenreStoryCount count={count} />}</label>;
            })}{genreFeedback(filteredGenres.length)}{partialGenreRetry(false)}</fieldset>
            <fieldset><legend>Sort stories</legend>{SORT_OPTIONS.map(([value,label]) => <label key={value}><input type="radio" name="browse-sort" checked={sortOption === value} onChange={() => setSortOption(value)} />{label}</label>)}</fieldset>
            {selectedGenres.length > 0 && <button type="button" onClick={event => {
              setSelectedGenres([]);
              if (event.detail === 0 && document.activeElement === event.currentTarget) allGenresRadioRef.current?.focus();
            }}>Clear genre filter</button>}
          </aside>
          <div className="v2-browse-results">
        {/* Sticky Filter Bar */}
        <div className="ww-library-filter sticky top-[72px] z-30 bg-background/80 dark:bg-dark-background/80 backdrop-blur-md -mx-4 sm:-mx-6 px-4 sm:px-6 py-3 mb-8 border-b border-gray-200 dark:border-dark-border">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
            {/* Desktop Filters */}
            <div className="hidden md:flex items-center gap-4">
              <div ref={sortDropdownRef} className="relative" onBlur={event => {
                if (event.currentTarget.contains(event.relatedTarget)) return;
                setIsSortOpen(false);
                const desktopTrigger = sortButtonRef.current;
                if (!isSortOpen || event.relatedTarget || desktopTrigger?.getClientRects().length) return;
                // Resizing can hide the focused sort menu. Keep keyboard users at the equivalent control.
                requestAnimationFrame(() => {
                  const mobileTrigger = mobileFiltersTrigger.current;
                  if (document.activeElement !== document.body || !mobileTrigger?.getClientRects().length) return;
                  mobileTrigger.focus({ preventScroll: true });
                  revealSortTrigger(mobileTrigger);
                });
              }}>
                <button id="browse-sort-control" ref={sortButtonRef} type="button" onClick={handleSortToggle} onKeyDown={event => { if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); openSortAtEnd.current = event.key === 'ArrowUp'; setIsSortOpen(true); } }} aria-expanded={isSortOpen} aria-haspopup="menu" className="flex items-center gap-2 font-sans font-medium text-sm p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors">
                  Sort by: {SORT_OPTIONS.find(([value]) => value === sortOption)?.[1]} <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${isSortOpen ? 'rotate-180' : ''}`} />
                </button>
                {isSortOpen && <div ref={sortMenuRef} className="absolute w-max min-w-48 max-w-[min(24rem,75vw)] overflow-y-auto overscroll-contain bg-white dark:bg-dark-surface rounded-xl shadow-lg py-2 border dark:border-dark-border" role="menu" aria-labelledby="browse-sort-control" onKeyDown={handleSortMenuKeys}>
                  {SORT_OPTIONS.map(([val, label]) => (
                    <button type="button" role="menuitemradio" tabIndex={-1} aria-checked={sortOption === val} key={val} onClick={() => { setSortOption(val); closeSortMenu(); }} className="block w-full px-4 py-2 text-left text-sm text-text-body focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 dark:text-dark-text-body hover:bg-gray-100 dark:hover:bg-dark-surface-alt">{label}</button>
                  ))}
                </div>}
              </div>
            </div>

            {/* Mobile Filter Button */}
            <div className="md:hidden">
              <button ref={mobileFiltersTrigger} type="button" aria-haspopup="dialog" aria-expanded={isFilterOpen} aria-controls={isFilterOpen ? "browse-mobile-filters" : undefined} onClick={openFilters} className="flex min-h-11 min-w-11 items-center gap-2 rounded-lg bg-gray-100 p-2 font-sans text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:bg-dark-surface-alt">
                <FunnelIcon className="w-4 h-4" aria-hidden="true" /> Filters{selectedGenres.length > 0 && <><span aria-hidden="true" className="rounded-full bg-accent/10 px-2 font-semibold text-accent">{selectedGenres.length.toLocaleString()}</span><span className="sr-only">{selectedGenres.length.toLocaleString()} {selectedGenres.length === 1 ? "filter applied" : "filters applied"}</span></>}
              </button>
            </div>

            <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-2 rounded-lg bg-gray-100 p-1 dark:bg-dark-surface-alt">
              {!isLoading && !loadError && <span className="hidden sm:inline px-2 text-xs text-gray-500">{storyCountLabel}</span>}
              <div role="group" aria-label="Story layout" className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-[420px]:gap-[8px]">
                <span aria-hidden="true" className="px-1 text-xs font-medium text-text-body dark:text-dark-text-body max-[360px]:hidden">View</span>
              <button type="button" aria-label="Grid view" aria-pressed={viewMode === 'grid'} onClick={() => setViewMode('grid')} className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md p-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${viewMode === 'grid' ? 'bg-white dark:bg-dark-surface shadow-sm' : 'text-gray-500'}`}>
                <Squares2X2Icon className="w-5 h-5" aria-hidden="true" />
              </button>
              <button type="button" aria-label="List view" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')} className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md p-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${viewMode === 'list' ? 'bg-white dark:bg-dark-surface shadow-sm' : 'text-gray-500'}`}>
                <Bars3Icon className="w-5 h-5" aria-hidden="true" />
              </button>
              </div>
            </div>
          </div>
          {selectedGenres.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-3">
              {selectedGenres.map(g => (
                <div key={g} className="flex min-w-0 max-w-full items-center gap-1 bg-accent/10 text-accent text-sm font-medium px-2 py-1 rounded-full">
                  <bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{browseGenreLabel(g)}</bdi>
                  <button type="button" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-full px-2 hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`Remove ${browseGenreLabel(g)} filter`} onClick={event => {
                    if (event.detail === 0 && document.activeElement === event.currentTarget) catalogSummary.current?.focus({ preventScroll: true });
                    toggleGenre(g);
                  }}><XMarkIcon className="w-4 h-4" aria-hidden="true" /><span aria-hidden="true">Clear</span></button>
                </div>
              ))}
            </div>
          )}
        </div>

        {!isLoading && !loadError && books.length > 0 && <h2 className="sr-only">Story results</h2>}
        <p ref={catalogSummary} tabIndex={-1} className="ww-catalog-summary [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status">{isLoading ? 'Updating stories…' : loadError ? 'Story count unavailable' : storyCountLabel} · {selectedGenres[0] ? <bdi dir="auto">{browseGenreLabel(selectedGenres[0])}</bdi> : "All genres"} · {SORT_OPTIONS.find(([value]) => value === sortOption)?.[1]}</p>
        {!isLoading && !loadError && books.length > 0 && sortOption === 'most_viewed' && (
          <p className="wv-hint mb-3">Ranked by chapter views first. The counts on these cards show total story views.</p>
        )}
        {!isLoading && !loadError && hasIncompleteCatalog && <div className="mb-3 text-sm">
          <p id="browse-partial-status" role="status">{partialRetry === 'pending' ? 'Retrying missing stories. You can still open the available stories below.'
            : partialRetry === 'failed' ? 'The missing stories still couldn’t be loaded. Your earlier results are still below.'
            : partialRetry === 'still-incomplete' ? 'Some stories still couldn’t be shown after retrying. The available stories are below.'
            : reportedCountMismatch ? 'WordWeft reported more stories than it could show. The available stories are below.'
            : 'Some stories couldn’t be shown. The available stories are below.'}</p>
          <button type="button" className="min-h-11 font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" aria-describedby="browse-partial-status"
            aria-disabled={partialRetry === 'pending' || isLoadingMore || undefined} aria-busy={partialRetry === 'pending' || undefined} onClick={event => {
              if (partialRetry === 'pending' || isLoadingMore || partialRetryRequest.current) return;
              if (event.detail === 0 && document.activeElement === event.currentTarget) catalogSummary.current?.focus({ preventScroll: true });
              partialRetryRequest.current = { genre: selectedGenres[0], sort: sortOption, page };
              setLoadAttempt(value => value + 1);
            }}>Retry missing stories</button>
        </div>}
        {/* Books Display */}
        {isLoading ? (
          <CatalogPlaceholder view={viewMode} />
        ) : loadError ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-danger/20 bg-white p-8 text-center shadow-soft dark:bg-dark-surface max-[250px]:px-3 max-[250px]:py-6" role="alert">
            <h2 className="text-xl font-bold text-text-rich dark:text-dark-text-rich [overflow-wrap:anywhere]">{selectedGenres[0] ? <>Couldn’t load <bdi dir="auto">{browseGenreLabel(selectedGenres[0])}</bdi> stories.</> : "The library couldn’t be loaded."}</h2>
            <p id="browse-catalog-error" className="mt-2 text-sm text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">{loadError}</p>
            <button type="button" aria-describedby="browse-catalog-error" ref={retryCatalogButton} onClick={event => {
              keyboardCatalogRetry.current = event.detail === 0 ? { filter: selectedGenres[0], sort: sortOption, trigger: event.currentTarget } : null;
              if (keyboardCatalogRetry.current && document.activeElement === event.currentTarget) catalogSummary.current?.focus();
              setLoadAttempt(value => value + 1);
            }} className="mt-5 min-h-11 max-w-full rounded-xl bg-accent px-6 py-2.5 font-semibold text-white [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 max-[250px]:px-2">Try again</button>
          </div>
        ) : books.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-soft [overflow-wrap:anywhere] dark:border-dark-border dark:bg-dark-surface max-[250px]:px-3 max-[250px]:py-6">
            <h2 ref={emptyCatalogHeading} tabIndex={-1} className="text-xl font-bold text-text-rich dark:text-dark-text-rich focus:outline focus:outline-2 focus:outline-offset-4">{selectedGenres[0] ? <>No stories match <bdi dir="auto" className="[overflow-wrap:anywhere]">“{browseGenreLabel(selectedGenres[0])}”</bdi> yet.</> : 'No stories are available to browse yet.'}</h2>
            <p className="mt-2 text-sm text-text-body dark:text-dark-text-body">{selectedGenres.length > 0 ? 'Try another genre or clear the current filter.' : 'Check back for new stories.'}</p>
            {!selectedGenres.length && <a href="/hooks" className="mt-5 inline-flex min-h-11 max-w-full items-center justify-center rounded-xl bg-accent px-6 py-2.5 font-semibold text-white focus-visible:outline focus-visible:outline-2 max-[250px]:px-1.5 max-[250px]:text-sm">Explore story openings</a>}
            {selectedGenres.length > 0 && <button onClick={event => {
              if (event.detail === 0 && document.activeElement === event.currentTarget && catalogSummary.current) {
                focusAfterEmptyGenreReset.current = { sawLoading: false };
                catalogSummary.current.focus({ preventScroll: true });
              }
              setSelectedGenres([]);
            }} className="mt-5 rounded-xl bg-accent px-6 py-2.5 font-semibold text-white">Show all stories</button>}
          </div>
        ) : viewMode === 'grid' ? (
          <div ref={catalogResults} onClickCapture={rememberVisitedStory} className="ww-catalog-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-6 gap-y-10">
            {books.map(book => (
              <BookCard key={book.id} book={book} coverTabStop={false} mobileGenreBelowCover onClick={() => openStoryFromCardBody(book.id)} />
            ))}
          </div>
        ) : (
          <div ref={catalogResults} onClickCapture={rememberVisitedStory} className="flex flex-col gap-6">
            {books.map(book => (
              <BookListItem key={book.id} book={book} showTotalViews={sortOption === 'most_viewed'} onClick={() => openStoryFromCardBody(book.id)} />
            ))}
          </div>
        )}

        {!isLoading && !loadError && books.length > 0 && (
          <div ref={loadMoreRef} className="flex min-h-28 flex-col items-center justify-center gap-3 py-8" aria-live={loadMoreFailed ? undefined : "polite"}>
            {loadMoreFailed && <p id="browse-load-more-error" role="alert" className="text-center text-sm text-text-body dark:text-dark-text-body">More stories couldn’t be loaded. Your current results are still here.</p>}
            {repeatedPage && !loadMoreFailed && !isLoadingMore && <p id="browse-repeated-page" className="text-center text-sm">This page repeated stories you’ve already seen. You can load the next page.</p>}
            {pagingUnconfirmed && !loadMoreFailed && <p id="browse-paging-uncertainty" className="text-center text-sm">WordWeft didn’t say whether more stories are available.</p>}
            {hasMore || pagingUnconfirmed ? (
              <button type="button" aria-describedby={loadMoreFailed ? "browse-load-more-error" : pagingUnconfirmed ? "browse-paging-uncertainty" : repeatedPage && !isLoadingMore ? "browse-repeated-page" : undefined} onClick={event => void loadNextPage(event.detail === 0 ? event.currentTarget : undefined)} aria-disabled={isLoadingMore || undefined} aria-busy={isLoadingMore || undefined} className="rounded-xl border border-accent/25 bg-white px-6 py-3 text-sm font-bold text-accent shadow-sm hover:bg-accent/5 aria-disabled:opacity-60 aria-disabled:cursor-wait focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-offset-2 dark:bg-dark-surface">
                {isLoadingMore ? 'Loading more stories…' : loadMoreFailed ? 'Retry loading more stories' : pagingUnconfirmed ? 'Check for more stories' : 'Load more stories'}
              </button>
            ) : (
              <p ref={endOfCatalog} tabIndex={-1} className="rounded-sm text-sm text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{hasIncompleteCatalog ? "No more pages are available. Some stories couldn’t be shown." : "You’ve reached the end of this collection."}</p>
            )}
          </div>
        )}

          </div>
        </div>
      </div>
      {isFilterOpen && filterDrawer}
      <Footer />
    </div>
  );
};
