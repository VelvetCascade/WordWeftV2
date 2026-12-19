import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal, revealNavigationResultLabel } from '../utils/navigation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, RefreshCw } from 'lucide-react';
import type { Book } from '../types';
import { featuredBookAnchor } from '../seo/content.mjs';
import { ResilientImage } from './ResilientImage';
import { DISCOVERY_HERO_GROUPS, groupDiscoveryBooks, nextDiscoveryGroup, normalizeDiscoveryGroups } from '../utils/discoveryHero';
import type { DiscoveryHeroGroup, DiscoveryHeroGroups } from '../utils/discoveryHero';
import { readOptionalSessionValue, writeOptionalSessionValue } from '../utils/optionalStorage';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';

interface DiscoveryHeroProps {
  groups?: Partial<DiscoveryHeroGroups>;
  books?: Book[];
  isLoading?: boolean;
  loadError?: string;
  onRetry?: () => void;
  onRead?: () => void;
  onWrite?: () => void;
  staticOnly?: boolean;
}
const emptyBooks: Book[] = [];
const rotationPreferenceKey = 'ww_featured_books_rotation';
const pausedFormatKey = 'ww_featured_books_paused_format';
const hasInteractiveFocus = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest('a,button,input,select,textarea,[role="button"]');

/** Shared by the live discovery screen and its public, crawlable entry. */
export function DiscoveryHero({ groups, books = emptyBooks, isLoading = false, loadError = '', onRetry, onRead, onWrite, staticOnly = false }: DiscoveryHeroProps) {
  const catalog = useMemo(() => groups ? normalizeDiscoveryGroups(groups) : groupDiscoveryBooks(books), [groups, books]);
  const available = DISCOVERY_HERO_GROUPS.filter(group => catalog[group].length > 0);
  const availableKey = available.join(',');
  const [activeGroup, setActiveGroup] = useState<DiscoveryHeroGroup>(() => {
    const savedFormat = readOptionalSessionValue(rotationPreferenceKey) === 'paused' ? readOptionalSessionValue(pausedFormatKey) : null;
    return DISCOVERY_HERO_GROUPS.find(group => group === savedFormat) ?? available[0] ?? 'stories';
  });
  const [pendingGroup, setPendingGroup] = useState<DiscoveryHeroGroup | null>(null);
  const [entering, setEntering] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [rotationPaused, setRotationPaused] = useState(() => readOptionalSessionValue(rotationPreferenceKey) === 'paused');
  const rememberRotation = (paused: boolean, group: DiscoveryHeroGroup) => {
    setRotationPaused(paused);
    writeOptionalSessionValue(pausedFormatKey, paused ? group : '');
    writeOptionalSessionValue(rotationPreferenceKey, paused ? 'paused' : 'playing');
  };
  const [focused, setFocused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const rotationControl = useRef<HTMLButtonElement>(null);
  const formatControls = useRef<HTMLDivElement>(null);
  const rehomeMotionFocus = useRef(false);
  const [inView, setInView] = useState(true);
  const [visible, setVisible] = useState(true);
  const [retryRequested, setRetryRequested] = useState(false);
  const retrySeenLoading = useRef(false);
  const keyboardRetryTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!retryRequested) return;
    if (isLoading) retrySeenLoading.current = true;
    else if (retrySeenLoading.current) {
      // Wait for the fallback format to render before focusing its first book.
      if (!loadError && availableKey && !catalog[activeGroup].length) return;
      retrySeenLoading.current = false;
      setRetryRequested(false);
      const trigger = keyboardRetryTrigger.current;
      keyboardRetryTrigger.current = null;
      if (!loadError && trigger && (document.activeElement === trigger || document.activeElement === document.body)) {
        const target = section.current?.querySelector<HTMLElement>(".v2-hero-book[href], [data-hero-empty-focus]");
        if (!target) return;
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        const safeTop = document.querySelector('.v2-nav')?.getBoundingClientRect().bottom ?? 0;
        const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
        const safeBottom = dock && dock.height > 0 ? dock.top : window.innerHeight;
        if (bounds.top < safeTop || bounds.bottom > safeBottom) {
          const offset = bounds.height > safeBottom - safeTop
            ? bounds.top - safeTop - 4
            : (bounds.top + bounds.bottom - safeTop - safeBottom) / 2;
          window.scrollBy({ top: offset, behavior: 'instant' });
        }
      }
    }
  }, [isLoading, loadError, retryRequested, activeGroup, availableKey, catalog]);
  const section = useRef<HTMLElement>(null);
  const rememberFeaturedBook = (event: React.MouseEvent<HTMLAnchorElement>, bookId: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const state = readHistoryState();
    const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
    updateHistoryState({ wordWeftFeaturedBookReturn: keyboard && state.wordWeftEntryId
      ? { entryId: state.wordWeftEntryId, path: window.location.pathname + window.location.search, group: activeGroup, bookId }
      : undefined });
    flushHistoryState();
  };
  useEffect(() => {
    if (staticOnly || isLoading || loadError || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftFeaturedBookReturn;
    if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId
      || saved.path !== window.location.pathname + window.location.search) return;
    const group = DISCOVERY_HERO_GROUPS.find(value => value === saved.group);
    if (!group || !catalog[group].some(book => book.id === saved.bookId)) {
      updateHistoryState({ wordWeftFeaturedBookReturn: undefined });
      return;
    }
    if (group !== activeGroup) {
      setActiveGroup(group);
      setPendingGroup(null);
      return;
    }
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      updateHistoryState({ wordWeftFeaturedBookReturn: undefined });
      if (active !== document.body && active?.id !== 'main-content') return;
      const href = '/book/' + encodeURIComponent(saved.bookId);
      const target = Array.from(section.current?.querySelectorAll<HTMLAnchorElement>('.v2-hero-book[href]') ?? [])
        .find(link => link.getAttribute('href') === href);
      if (!target) return;
      target.focus({ preventScroll: true });
      revealNavigationResultLabel(target, target.querySelector<HTMLElement>('.v2-hero-book-caption') ?? target, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [activeGroup, catalog, isLoading, loadError, staticOnly]);

  const currentBooks = catalog[activeGroup].map(book => ({
    ...book,
    displayTitle: getStoryDisplayTitle(book),
    displayAuthor: typeof book.author?.name === 'string' ? decodeDisplayEntities(book.author.name).trim() : '',
  }));
  const coverLabels = currentBooks.map(book =>
    `Read ${book.displayTitle}${currentBooks.some(other => other.id !== book.id && other.displayTitle === book.displayTitle) && book.displayAuthor ? ` by ${book.displayAuthor}` : ''}`,
  );
  const canRotate = !staticOnly && available.length > 1 && !isLoading && !reducedMotion;
  const autoRotate = canRotate && !rotationPaused && !hovered && !focused && !pressed && inView && visible;
  const phase = pendingGroup ? 'exit' : entering ? 'enter' : 'idle';

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotion = () => {
      rehomeMotionFocus.current = media.matches && !!rotationControl.current && document.activeElement === rotationControl.current;
      setReducedMotion(media.matches);
    };
    const updateVisibility = () => setVisible(document.visibilityState !== 'hidden');
    updateMotion(); updateVisibility();
    media.addEventListener('change', updateMotion);
    document.addEventListener('visibilitychange', updateVisibility);
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.15 }) : null;
    if (section.current) observer?.observe(section.current);
    return () => { media.removeEventListener('change', updateMotion); document.removeEventListener('visibilitychange', updateVisibility); observer?.disconnect(); };
  }, []);

  useEffect(() => {
    if (!reducedMotion || !rehomeMotionFocus.current) return;
    rehomeMotionFocus.current = false;
    if (document.activeElement !== document.body) return;
    const target = formatControls.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!target) return;
    target.focus({ preventScroll: true });
    revealNavigationResultLabel(target, target, true);
  }, [reducedMotion]);

  useEffect(() => {
    if (!pressed) return;
    let frame = 0;
    const releasePress = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => setPressed(false));
    };
    // Pointerup can occur outside the covers if the reader drags away.
    window.addEventListener('pointerup', releasePress);
    window.addEventListener('pointercancel', releasePress);
    window.addEventListener('blur', releasePress);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('pointerup', releasePress);
      window.removeEventListener('pointercancel', releasePress);
      window.removeEventListener('blur', releasePress);
    };
  }, [pressed]);

  useEffect(() => {
    if (available.length && !catalog[activeGroup].length) {
      setActiveGroup(available[0]); setPendingGroup(null); setEntering(false);
    }
  }, [activeGroup, availableKey, catalog]);

  useEffect(() => {
    if (!autoRotate) return;
    const timer = window.setTimeout(() => setPendingGroup(nextDiscoveryGroup(activeGroup, catalog)), 2000);
    return () => window.clearTimeout(timer);
  }, [activeGroup, availableKey, catalog, autoRotate]);

  useEffect(() => {
    if (!pendingGroup) return;
    if (!autoRotate) { setPendingGroup(null); return; }
    const timer = window.setTimeout(() => { setActiveGroup(pendingGroup); setPendingGroup(null); setEntering(true); }, 220);
    return () => window.clearTimeout(timer);
  }, [pendingGroup, autoRotate]);

  useEffect(() => {
    if (!entering) return;
    const timer = window.setTimeout(() => setEntering(false), 360);
    return () => window.clearTimeout(timer);
  }, [entering]);

  return <section ref={section} className="v2-home-hero" aria-labelledby="home-title" data-active-format={activeGroup} data-transition={phase} data-pressing={pressed || undefined} data-reduced-motion={reducedMotion || undefined}>
    <div className="v2-hero-copy">
      <p className="ww-page-eyebrow">A home for readers and writers</p>
      <h1 id="home-title"><span className="v2-hero-accessible-heading">Read stories. Write your own.</span><span aria-hidden="true">Read <span className="v2-story-word"><span className="v2-story-word-text" key={activeGroup}>{activeGroup}</span></span>.<br />Write your own.</span></h1>
      <svg className="v2-hero-underline" viewBox="0 0 180 23" aria-hidden="true" focusable="false"><path d="M3 17C52 8 106 5 156 8L145 12C153 10 166 9 177 10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <p className="v2-hero-description">Discover stories from real people.<br />Find your next chapter, or write your own.</p>
      <div className="v2-hero-actions"><a className="v2-button" href="/category" onClick={onRead}>Read stories <ArrowRight size={18} /></a><a className="v2-button secondary" href={staticOnly ? '/writing-tools' : '/write'} onClick={onWrite}>{staticOnly ? 'Explore the writing guide' : 'Start writing'} <ArrowRight size={18} /></a></div>
    </div>
    <div className="v2-hero-showcase"
      onFocusCapture={event => setFocused(hasInteractiveFocus(event.target))}
      onBlurCapture={event => setFocused(event.currentTarget.contains(event.relatedTarget as Node) && hasInteractiveFocus(event.relatedTarget))}>
      <div id="home-featured-books" role="region" className="v2-hero-books" data-count={currentBooks.length} aria-label={`Featured published ${activeGroup}`} aria-busy={isLoading}
        onPointerDown={() => setPressed(true)} onPointerUp={() => requestAnimationFrame(() => setPressed(false))} onPointerCancel={() => setPressed(false)}
        onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }} onPointerLeave={() => setHovered(false)}>
        {currentBooks.length ? currentBooks.map((book, index) => <a className={`v2-hero-book v2-hero-book-${index + 1}${staticOnly ? ' scroll-mt-24' : ''}`}
          id={staticOnly ? featuredBookAnchor(activeGroup, book.id) : undefined}
          href={`/book/${encodeURIComponent(book.id)}${staticOnly ? `?featuredFrom=${activeGroup}` : ''}`} key={book.id} onClick={event => rememberFeaturedBook(event, book.id)} aria-label={coverLabels.filter(label => label === coverLabels[index]).length > 1
          ? `${coverLabels[index]} (featured book ${new Intl.NumberFormat().format(index + 1)})` : coverLabels[index]}>
          <div className="v2-hero-cover"><ResilientImage src={book.coverUrl} alt={`Cover of ${book.displayTitle}`} fallbackLabel={book.displayTitle} variant="cover" loading="eager" fetchPriority={index === 0 ? 'high' : 'auto'} /><span className="v2-hero-book-caption" aria-hidden="true"><strong dir="auto">{book.displayTitle}</strong><span dir="auto">{book.displayAuthor || 'Author unavailable'}</span></span></div>
        </a>) : isLoading && !retryRequested ? <div className="v2-hero-cover-skeletons" aria-hidden="true">{[1, 2, 3].map(index => <span className={`v2-hero-book v2-hero-book-${index}`} key={index} />)}</div> : <div className="v2-hero-catalog-state"><BookOpen size={38} aria-hidden="true" /><p tabIndex={-1} data-hero-empty-focus>{loadError ? 'The books are taking a moment.' : 'New stories are on their way.'}</p><span>{loadError ? 'Explore the shelves, or try the featured books again.' : 'Browse the shelves or begin a story of your own.'}</span>{staticOnly && loadError && <a className="v2-button secondary inline-flex min-h-11 items-center focus-visible:outline focus-visible:outline-2" href="/">Reload featured books</a>}{(loadError || retryRequested) && onRetry && <button type="button" aria-disabled={retryRequested || undefined} aria-busy={retryRequested || undefined} onClick={event => {
            if (retryRequested) return;
            keyboardRetryTrigger.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
            setRetryRequested(true);
            onRetry();
          }} aria-label="Reload featured books"><RefreshCw size={14} aria-hidden="true" />{retryRequested ? 'Retrying featured books…' : 'Try again'}</button>}</div>}
      </div>
      {isLoading && !currentBooks.length && !retryRequested && <p role="status" className="mt-2 text-center text-xs text-[var(--ww-muted)]">Loading featured books…</p>}
      {staticOnly && available.length > 1 && <div className="mt-2 text-start">
        {available.filter(group => group !== activeGroup).map(group => {
          const rows = catalog[group].map(book => ({
            id: book.id,
            title: getStoryDisplayTitle(book),
            author: typeof book.author?.name === 'string' ? decodeDisplayEntities(book.author.name).trim() : '',
          }));
          return <details key={group}>
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">
              Featured {group}
            </summary>
            <ul className="mb-2 ps-5">
              {rows.map((book, index) => {
                const peerTitles = rows.filter(other => other.id !== book.id && other.title === book.title);
                const needsByline = peerTitles.length > 0 && book.author;
                const needsPosition = peerTitles.some(other => other.author === book.author);
                return <li key={book.id}>
                  <a className="inline-flex min-h-11 items-center text-sm underline underline-offset-4 focus-visible:outline focus-visible:outline-2 scroll-mt-24" id={featuredBookAnchor(group, book.id)} href={`/book/${encodeURIComponent(book.id)}?featuredFrom=${group}`}><span><bdi dir="auto">{book.title}</bdi>{needsByline && <> by <bdi dir="auto">{book.author}</bdi></>}{needsPosition && <> (featured book {(index + 1).toLocaleString()})</>}</span></a>
                </li>;
              })}
            </ul>
          </details>;
        })}
      </div>}
      {!staticOnly && !isLoading && available.length > 1 && (
        <div ref={formatControls} role="group" aria-label="Featured formats" className="flex flex-wrap justify-end gap-x-1" onKeyDown={event => {
          if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            !(event.target instanceof HTMLButtonElement)) return;
          const choices = [...event.currentTarget.querySelectorAll('button')];
          const current = choices.indexOf(event.target);
          if (current < 0) return;
          const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
          const offset = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : offset ? (current + offset + choices.length) % choices.length : -1;
          if (next < 0) return;
          event.preventDefault();
          choices[next].focus();
        }}>
          {available.map(group => (
            <button key={group} type="button" aria-controls="home-featured-books" aria-pressed={activeGroup === group}
              className={`min-h-11 px-2 text-xs capitalize underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${activeGroup === group ? 'font-semibold underline text-[var(--ww-brand)]' : 'text-[var(--ww-muted)] hover:underline'}`}
              onClick={() => { rememberRotation(true, group); setPendingGroup(null); setEntering(false); setActiveGroup(group); }}>
              {group}
            </button>
          ))}
        </div>
      )}
      {canRotate && !rotationPaused && focused && <p role="status" className="text-end text-xs text-[var(--ww-muted)]">Featured books stay still while you use these controls.</p>}
      {canRotate && <div className="flex justify-end"><button ref={rotationControl} type="button" className="min-h-11 px-2 text-xs font-semibold text-[var(--ww-muted)] underline underline-offset-4" onClick={() => {
        rememberRotation(!rotationPaused, activeGroup);
      }}>{rotationPaused ? 'Resume featured books' : 'Pause featured books'}</button></div>}
    </div>
  </section>;
}
