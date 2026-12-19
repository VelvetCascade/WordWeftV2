import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../../api/community';
import type { CommunityPost, FeedQuery, PostType } from '../../types/community';
import { communityError, mergeById, POST_LABELS } from '../../utils/community';
import { CommunityEmpty, CommunityError, CommunityLoading, useCommunitySession } from './CommunityShared';
import { CommunityPostCard } from './CommunityPostCard';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../../utils/historyEntryState';
import { isCurrentHistoryTraversal, revealNavigationResultLabel } from '../../utils/navigation';

const MAX_RESTORED_COMMUNITY_PAGES = 12;
const postKeyFromHref = (href: string) => /^\/community\/post\/([^/?#]+)(?:[?#]|$)/.exec(href)?.[1];
type FeedReturnLink = { href: string; title: boolean; menu?: boolean; circleOrigin?: string; attachmentOrigin?: string };
const returnedPostKey = (opened: FeedReturnLink) => opened.circleOrigin || opened.attachmentOrigin || postKeyFromHref(opened.href);
const findReturnedPostLink = (element: HTMLDivElement | null, opened: FeedReturnLink) => {
  if (opened.circleOrigin || opened.attachmentOrigin) {
    const source = Array.from(element?.querySelectorAll<HTMLElement>('[data-community-post-key]') ?? [])
      .find(candidate => candidate.dataset.communityPostKey === (opened.circleOrigin || opened.attachmentOrigin));
    const selector = opened.attachmentOrigin ? 'a.community-book-attachment' : '.community-post-meta a';
    const link = Array.from(source?.querySelectorAll<HTMLAnchorElement>(selector) ?? [])
      .find(candidate => candidate.getAttribute('href') === opened.href);
    // Returning to a warned attachment never reveals the post; go back to its visible gate.
    return link ?? (opened.attachmentOrigin
      ? source?.querySelector<HTMLButtonElement>('.community-warning-gate button[aria-expanded="false"]')
      : undefined);
  }
  const selector = opened.title ? '.community-post-title a' : '.community-post-actions a';
  const link = opened.menu === true ? undefined : Array.from(element?.querySelectorAll<HTMLAnchorElement>(selector) ?? [])
    .find(candidate => candidate.getAttribute('href') === opened.href);
  const postKey = postKeyFromHref(opened.href);
  const card = !link && postKey
    ? Array.from(element?.querySelectorAll<HTMLElement>('[data-community-post-key]') ?? [])
      .find(candidate => candidate.dataset.communityPostKey === postKey)
    : null;
  const menuButton = opened.menu === true ? card?.querySelector<HTMLButtonElement>('.community-post-menu > button[aria-expanded]') : null;
  // A warning can hide the original link after Back; return to its gate without revealing the post.
  const warningButton = card?.querySelector<HTMLButtonElement>('.community-warning-gate button[aria-expanded="false"]');
  return link ?? menuButton ?? warningButton;
};
// Saved IDs and per-card flags are read separately; an explicit false
// means a save disappeared after the server assembled this page.
const matchesSavedMode = (post: CommunityPost, mode: FeedQuery['mode']) => mode !== 'saved' || post.saved !== false;
const readableFeedCursor = (cursor: unknown): string | null => typeof cursor === 'string' && cursor.trim() ? cursor : null;
const readableFeedItems = (items: CommunityPost[], canContinue = false) => {
  if (!Array.isArray(items)) throw new Error('The conversations in this feed could not be read.');
  const readable = items.filter(post => post && typeof post.id === 'string' && post.id.trim()
    && typeof post.body === 'string' && post.author && post.circle && Array.isArray(post.contentWarnings));
  if (items.length && !readable.length && !canContinue) throw new Error('The conversations in this feed could not be read.');
  return { readable, incomplete: readable.length < items.length };
};

export const CommunityFeed: React.FC<{ query: FeedQuery; refreshKey?: number; restoreWindow?: boolean; onClearFormat?: (keyboard: boolean) => void; singleCircleFormat?: boolean; onObservedFormats?: (formats: PostType[]) => void }> = ({ query, refreshKey = 0, restoreWindow = false, onClearFormat, singleCircleFormat, onObservedFormats }) => {
  const { user, requireAuth } = useCommunitySession();
  const [removedPost, setRemovedPost] = useState<{ index: number; generation: number; moderated: boolean; keyboard: boolean } | null>(null);
  const removalReceiptRef = useRef<HTMLParagraphElement>(null);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const reportObservedFormats = (items: CommunityPost[]) => {
    if (!onObservedFormats || !query.circle) return;
    const formats = items.filter(post => post.circle.slug === query.circle && post.status === 'ACTIVE'
      && matchesSavedMode(post, query.mode) && Object.prototype.hasOwnProperty.call(POST_LABELS, post.type)).map(post => post.type);
    if (formats.length) onObservedFormats([...new Set(formats)]);
  };
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [incompleteFeed, setIncompleteFeed] = useState(false);
  const [partialFeedRetry, setPartialFeedRetry] = useState<'idle' | 'pending' | 'still-incomplete' | 'failed' | 'complete'>('idle');
  const partialFeedRead = useRef<AbortController | null>(null);
  const partialFeedReceipt = useRef<HTMLParagraphElement>(null);

  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const loadedPages = useRef(0);
  const loadedCursors = useRef(new Set<string>());
  const restoration = useRef(restoreWindow || isCurrentHistoryTraversal() ? readHistoryState().wordWeftCommunityPages : null);
  const feed = useRef<HTMLDivElement>(null);
  const emptyHeading = useRef<HTMLHeadingElement>(null);
  const initialRetryGeneration = useRef<number | null>(null);
  const failedPageFocus = useRef<{ trigger: HTMLButtonElement; generation: number } | null>(null);
  useLayoutEffect(() => {
    if (!error || loadingMore || !failedPageFocus.current) return;
    const pending = failedPageFocus.current;
    failedPageFocus.current = null;
    if (pending.generation !== generation.current || (document.activeElement !== document.body && document.activeElement !== pending.trigger)) return;
    const retry = feed.current?.querySelector<HTMLButtonElement>(':scope > .community-error > button');
    if (!retry) return;
    retry.focus({ preventScroll: true });
    const bounds = retry.getBoundingClientRect();
    if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
      retry.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [error, loadingMore]);
  const renderedPosts = useRef(posts);
  const [emptyEnd, setEmptyEnd] = useState(false);
  const [addedConversations, setAddedConversations] = useState<number | null>(null);
  const endOfFeed = useRef<HTMLParagraphElement>(null);
  const confirmedRemovals = useRef(new Set<string>());
  const moreButton = useRef<HTMLButtonElement>(null);
  const pendingMoreFocus = useRef<{ postKey: string | null; trigger: HTMLButtonElement; generation: number; partialRetry?: boolean; continuePaging?: boolean } | null>(null);
  useLayoutEffect(() => {
    renderedPosts.current = posts;
    const next = pendingMoreFocus.current;
    if (!next) return;
    pendingMoreFocus.current = null;
    if (next.generation !== generation.current ||
      (document.activeElement !== next.trigger && document.activeElement !== document.body)) return;
    if (next.continuePaging) {
      const target = moreButton.current;
      target?.focus({ preventScroll: true });
      if (target) revealNavigationResultLabel(target, target, true);
      return;
    }
    if (next.postKey === null) {
      const target = next.partialRetry ? partialFeedReceipt.current : endOfFeed.current || emptyHeading.current;
      target?.focus({ preventScroll: next.partialRetry });
      if (target && next.partialRetry) revealNavigationResultLabel(target, target, true);
      return;
    }
    const card = Array.from(feed.current?.querySelectorAll<HTMLElement>(':scope > [data-community-post-key]') ?? [])
      .find(candidate => candidate.dataset.communityPostKey === next.postKey);
    const target = card?.querySelector<HTMLElement>('.community-post-title a, .community-warning-gate button, .community-post-actions a');
    target?.focus({ preventScroll: true });
    if (target) revealNavigationResultLabel(target, target, true);
  }, [posts]);
  const pendingUnsaveFocus = useRef<{ index: number; trigger: HTMLButtonElement; generation: number } | null>(null);
  useLayoutEffect(() => {
    const request = pendingUnsaveFocus.current;
    if (!request) return;
    pendingUnsaveFocus.current = null;
    if (request.generation !== generation.current || query.mode !== 'saved' ||
      (document.activeElement !== request.trigger && document.activeElement !== document.body)) return;
    const region = feed.current;
    if (!region) return;
    const buttons = region.querySelectorAll<HTMLButtonElement>('.community-save');
    const next = buttons.length ? buttons[Math.min(request.index, buttons.length - 1)] : null;
    const target = next
      ?? region.querySelector<HTMLElement>(':scope > .community-error button, :scope > .community-load-more')
      ?? region.querySelector<HTMLElement>('[data-saved-empty] button')
      ?? region.querySelector<HTMLElement>('[data-saved-empty]')
      ?? region;
    target.focus({ preventScroll: true });
    revealNavigationResultLabel(target, target, true);
  }, [posts, query.mode]);
  const restricted = query.mode && query.mode !== 'discover' && !user;
  const { mode, circle, authorId, type } = query;
  const entryPath = window.location.pathname + window.location.search;
  const viewerId = user?.id ?? null;
  const authorActivity = !!authorId && mode === 'discover' && !circle && !type
    && window.location.pathname === `/author/${encodeURIComponent(authorId)}`;
  const journeyKey = authorActivity
    ? JSON.stringify(['author-activity', entryPath, viewerId, authorId])
    : !authorId && /^\/community(?:\/circle\/[^/]+)?$/.test(window.location.pathname)
      ? JSON.stringify([entryPath, viewerId, mode, circle ?? null, type ?? null])
      : null;
  useLayoutEffect(() => {
    if (loading || initialRetryGeneration.current === null) return;
    const requestedGeneration = initialRetryGeneration.current;
    initialRetryGeneration.current = null;
    const element = feed.current;
    if (requestedGeneration !== generation.current || !element || document.activeElement !== element) return;
    const state = readHistoryState();
    const opened = state.wordWeftCommunityPostReturn;
    if (!error && journeyKey && isCurrentHistoryTraversal() && opened?.entryId && opened.entryId === state.wordWeftEntryId
      && opened.journeyKey === journeyKey && typeof opened.href === 'string' && typeof opened.title === 'boolean') {
      const returnLink = findReturnedPostLink(element, opened);
      if (returnLink) {
        returnLink.focus({ preventScroll: true });
        const box = returnLink.getBoundingClientRect();
        if (box.top < 72 || box.bottom > window.innerHeight - 64) {
          returnLink.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
        return;
      }
    }
    const target = error
      ? element.querySelector<HTMLElement>(':scope > .community-error > button')
      : element.querySelector<HTMLElement>(':scope > .community-post .community-post-title a, :scope > .community-post .community-warning-gate button, :scope > .community-post .community-post-actions a');
    (target || emptyHeading.current)?.focus();
  }, [loading, error, posts, journeyKey]);
  const [returnedPostNotice, setReturnedPostNotice] = useState<{ journey: string; postKey: string; keyboard: boolean } | null>(null);
  const returnedPostNoticeRef = useRef<HTMLParagraphElement>(null);
  const showReturnedPostNotice = !loading && returnedPostNotice && returnedPostNotice.journey === journeyKey &&
    !posts.some(post => encodeURIComponent(post.id) === returnedPostNotice.postKey);
  useLayoutEffect(() => {
    const notice = returnedPostNoticeRef.current;
    const active = document.activeElement;
    if (!showReturnedPostNotice || !notice || (active !== document.body && active?.id !== 'main-content')) return;
    if (returnedPostNotice?.keyboard) notice.focus({ preventScroll: true });
    const bounds = notice.getBoundingClientRect();
    if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) notice.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [showReturnedPostNotice, returnedPostNotice]);
  const rememberPostReturn = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!journeyKey || event.defaultPrevented || event.button !== 0
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('.community-post-title a, .community-post-actions a, .community-post-menu a, .community-post-meta a, a.community-book-attachment');
    const href = link?.getAttribute('href');
    const entryId = readHistoryState().wordWeftEntryId;
    if (!link || !href || href === entryPath || !entryId) return;
    const circleOrigin = href.startsWith('/community/circle/')
      ? link.closest<HTMLElement>('[data-community-post-key]')?.dataset.communityPostKey : undefined;
    const attachmentOrigin = link.matches('a.community-book-attachment') && /^\/(?:book|read\/book)\//.test(href)
      ? link.closest<HTMLElement>('[data-community-post-key]')?.dataset.communityPostKey : undefined;
    if (!href.startsWith('/community/post/') && !circleOrigin && !attachmentOrigin) return;
    updateHistoryState({ wordWeftCommunityPostReturn: {
      journeyKey, entryId, href, circleOrigin, attachmentOrigin, title: !!link.closest('.community-post-title'), menu: !!link.closest('.community-post-menu'),
      keyboard: event.detail === 0 && document.activeElement === link,
    } });
    flushHistoryState();
  };
  useLayoutEffect(() => {
    if (!journeyKey || loading || error || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const opened = state.wordWeftCommunityPostReturn;
    if (!opened?.entryId || opened.entryId !== state.wordWeftEntryId || opened.journeyKey !== journeyKey
      || typeof opened.href !== 'string' || typeof opened.title !== 'boolean') return;
    // Run after the shared route scroll restoration, so a non-focused
    // pointer destination does not get pushed offscreen by the old offset.
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftCommunityPostReturn: undefined });
      const active = document.activeElement;
      if (active !== document.body && active?.id !== 'main-content') return;
      const postKey = returnedPostKey(opened);
      const target = findReturnedPostLink(feed.current, opened);
      if (!target) {
        if (!opened.circleOrigin && postKey && !posts.some(post => encodeURIComponent(post.id) === postKey)) {
          setReturnedPostNotice({ journey: journeyKey, postKey, keyboard: opened.keyboard !== false });
        }
        return;
      }
      if (opened.keyboard !== false) target.focus({ preventScroll: true });
      const box = target.getBoundingClientRect();
      if (box.top < 72 || box.bottom > window.innerHeight - 64) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [error, journeyKey, loading, posts]);
  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1;
    confirmedRemovals.current.clear();
    setEmptyEnd(false); setAddedConversations(null); setIncompleteFeed(false);
    setPartialFeedRetry('idle');
    pendingUnsaveFocus.current = null;
    pendingMoreFocus.current = null;
    failedPageFocus.current = null;
    setPosts([]); setCursor(null); setError(''); setLoadingMore(false);
    loadedPages.current = 0;
    loadedCursors.current.clear();
    if (restricted) { setLoading(false); return; }
    setLoading(true);
    const saved = restoration.current;
    const target = journeyKey && saved?.key === journeyKey && Number.isSafeInteger(saved.pages)
      ? Math.max(1, Math.min(saved.pages, MAX_RESTORED_COMMUNITY_PAGES)) : 1;
    const entry = readHistoryState();
    const opened = entry.wordWeftCommunityPostReturn;
    const postHref = isCurrentHistoryTraversal() && journeyKey && opened?.journeyKey === journeyKey &&
      opened.entryId === entry.wordWeftEntryId && typeof opened.href === 'string'
      ? returnedPostKey(opened) : undefined;
    const recover = async () => {
      let items: CommunityPost[] = [], next: string | null = null, count = 0;
      const seenCursors = new Set<string>();
      try {
        do {
          const result = await api.getFeed({ mode, circle, authorId, type, cursor: next ?? undefined }, controller.signal);
          if (controller.signal.aborted) return;
          const nextCursor = readableFeedCursor(result.nextCursor);
          const { readable, incomplete } = readableFeedItems(result.items, nextCursor !== null && nextCursor !== next && !seenCursors.has(nextCursor));
          // A failed read is not a cursor loop. Keep this page retryable without reloading the visible cards.
          if (next) seenCursors.add(next);
          if (incomplete) setIncompleteFeed(true);
          items = mergeById(items, readable);
          next = nextCursor;
          count++;
        } while (next && !seenCursors.has(next) && count < target);
        // Fresh conversations can move a visited discussion past the pages
        // restored by Back. Check one extra page only for that destination.
        if (postHref && count < MAX_RESTORED_COMMUNITY_PAGES && next && !seenCursors.has(next) &&
            !items.some(post => matchesSavedMode(post, mode) && encodeURIComponent(post.id) === postHref)) {
          const nextPage = next;
          try {
            const result = await api.getFeed({ mode, circle, authorId, type, cursor: nextPage }, controller.signal);
            if (controller.signal.aborted) return;
            const { readable, incomplete } = readableFeedItems(result.items);
            const nextAfter = readableFeedCursor(result.nextCursor);
            if (readable.some(post => matchesSavedMode(post, mode) && encodeURIComponent(post.id) === postHref) && nextAfter !== nextPage && (nextAfter === null || !seenCursors.has(nextAfter))) {
              if (incomplete) setIncompleteFeed(true);
              items = mergeById(items, readable);
              seenCursors.add(nextPage);
              next = nextAfter;
              count++;
            }
          } catch { /* An optional lookup must not hide the restored feed or its More button. */ }
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(communityError(failure));
      } finally {
        if (!controller.signal.aborted) {
          // No page could be replayed. A retry of this view still needs its saved depth.
          if (!journeyKey || saved?.key !== journeyKey || count > 0) restoration.current = null;
          loadedPages.current = count;
          setPosts(items.filter(post => matchesSavedMode(post, mode)));
          reportObservedFormats(items);
          const repeated = next !== null && seenCursors.has(next);
          loadedCursors.current = seenCursors;
          setCursor(repeated ? null : next);
          if (repeated) setError('WordWeft could not confirm another page. The conversations loaded so far are still here.');
          setLoading(false);
        }
      }
    };
    void recover();
    return () => {
      controller.abort();
      partialFeedRead.current?.abort();
      partialFeedRead.current = null;
    };
  }, [mode, circle, authorId, type, refreshKey, retry, viewerId, restricted, journeyKey, onObservedFormats]);
  const loadMore = async (keyboardTrigger?: HTMLButtonElement, retrying = false) => {
    if (!cursor || loadingMore) return;
    const current = generation.current;
    const requestEntryId = window.history.state?.wordWeftEntryId;
    setLoadingMore(true); setAddedConversations(null); if (!retrying) setError('');
    try {
      const page = await api.getFeed({ mode, circle, authorId, type, cursor });
      if (current === generation.current) {
        const nextCursor = readableFeedCursor(page.nextCursor);
        const canContinue = nextCursor !== null && nextCursor !== cursor && !loadedCursors.current.has(nextCursor);
        const { readable, incomplete } = readableFeedItems(page.items, canContinue);
        const pageItems = mode === 'saved' ? readable.filter(post => !confirmedRemovals.current.has(post.id)) : readable;
        const previousIds = new Set(renderedPosts.current.map(existing => existing.id));
        const newIds = mergeById([], pageItems).filter(post => matchesSavedMode(post, mode) && !previousIds.has(post.id)).map(post => post.id);
        const newCount = newIds.length;
        const hasNewPosts = newCount > 0;
        if (incomplete && !nextCursor && !hasNewPosts && renderedPosts.current.length > 0) {
          // An unreadable final response cannot establish the end of this feed.
          // Keep its cursor so Retry checks just this page without replacing the existing cards.
          throw new Error('The last page of conversations couldn’t be checked. The conversations already here haven’t changed.');
        }
        if (incomplete) setIncompleteFeed(true);
        if (!hasNewPosts && nextCursor === cursor) {
          throw new Error('The next page of conversations didn’t load. The conversations already here haven’t changed.');
        }
        const repeatedCursor = nextCursor !== null && (nextCursor === cursor || loadedCursors.current.has(nextCursor));
        if (!repeatedCursor) loadedCursors.current.add(cursor);
        const reachedEnd = !nextCursor && !hasNewPosts && renderedPosts.current.length > 0;
        setEmptyEnd(reachedEnd);
        setAddedConversations(hasNewPosts || (canContinue && !incomplete) ? newCount : null);
        const becameEmpty = !nextCursor && !hasNewPosts && renderedPosts.current.length === 0;
        if (keyboardTrigger && repeatedCursor && !hasNewPosts) {
          failedPageFocus.current = { trigger: keyboardTrigger, generation: current };
        } else if (keyboardTrigger && (hasNewPosts || reachedEnd || becameEmpty)) {
          const firstNewId = newIds[0];
          pendingMoreFocus.current = { postKey: firstNewId ? encodeURIComponent(firstNewId) : null, trigger: keyboardTrigger, generation: current };
        } else if (keyboardTrigger && retrying && canContinue) {
          // A successful retry may only repeat already visible cards. Retry is replaced
          // by More, so leave keyboard users on that next available control.
          pendingMoreFocus.current = { postKey: null, trigger: keyboardTrigger, generation: current, continuePaging: true };
        }
        setPosts(previous => mergeById(previous, pageItems).filter(post => matchesSavedMode(post, mode)));
        reportObservedFormats(pageItems);
        // Keep this page available for an explicit retry without discarding its readable posts.
        setCursor(repeatedCursor ? cursor : nextCursor);
        setError(repeatedCursor ? 'WordWeft could not confirm another page. The conversations loaded so far are still here.' : '');
        if (!repeatedCursor) loadedPages.current++;
        if (journeyKey && requestEntryId && requestEntryId === window.history.state?.wordWeftEntryId &&
            window.location.pathname + window.location.search === entryPath) {
          updateHistoryState({ wordWeftCommunityPages: { key: journeyKey, pages: Math.min(loadedPages.current, MAX_RESTORED_COMMUNITY_PAGES) } });
        }
      }
    } catch (err) {
      if (current === generation.current) {
        if (keyboardTrigger) failedPageFocus.current = { trigger: keyboardTrigger, generation: current };
        setError(communityError(err));
      }
    } finally { if (current === generation.current) setLoadingMore(false); }
  };
  const feedEmptyUnconfirmed = !posts.length && !cursor && !error && incompleteFeed;
  // The initial, unpaged view can recheck this same reply without clearing readable cards.
  const canRetryPartialFeed = incompleteFeed && !loading && !loadingMore && !error && !cursor
    && posts.length > 0 && loadedPages.current === 1;
  const retryPartialFeed = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!canRetryPartialFeed || partialFeedRead.current) return;
    const controller = new AbortController();
    partialFeedRead.current = controller;
    const current = generation.current;
    const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
    const knownIds = new Set(renderedPosts.current.map(post => post.id));
    setPartialFeedRetry('pending');
    try {
      const result = await api.getFeed({ mode, circle, authorId, type }, controller.signal);
      if (controller.signal.aborted || current !== generation.current) return;
      const next = readableFeedCursor(result.nextCursor);
      const { readable, incomplete } = readableFeedItems(result.items, !!next);
      const missing = mergeById([], readable).filter(post => post.status === 'ACTIVE' && !knownIds.has(post.id)
        && matchesSavedMode(post, mode) && !confirmedRemovals.current.has(post.id));
      reportObservedFormats(readable);
      if (trigger && (!incomplete || missing.length)) {
        pendingMoreFocus.current = { trigger, generation: current,
          postKey: missing.length ? encodeURIComponent(missing[0].id) : null, partialRetry: true };
      }
      if (missing.length || !incomplete) setPosts(previous => mergeById(previous, missing));
      setCursor(next);
      setIncompleteFeed(incomplete);
      setPartialFeedRetry(incomplete ? 'still-incomplete' : 'complete');
    } catch {
      if (!controller.signal.aborted && current === generation.current) setPartialFeedRetry('failed');
    } finally {
      if (partialFeedRead.current === controller) partialFeedRead.current = null;
    }
  };

  const retryInitialFeed = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0 && document.activeElement === event.currentTarget) {
      initialRetryGeneration.current = generation.current + 1;
      feed.current?.focus({ preventScroll: true });
    }
    setRetry(value => value + 1);
  };
  const currentGeneration = generation.current;
  const confirmedUnsave = (id: string, trigger?: HTMLButtonElement) => {
    if (generation.current !== currentGeneration) return;
    const index = posts.findIndex(post => post.id === id);
    if (index < 0) return;
    confirmedRemovals.current.add(id);
    if (trigger) pendingUnsaveFocus.current = { index, trigger, generation: currentGeneration };
    setPosts(previous => previous.filter(post => post.id !== id));
  };
  const feedGeneration = generation.current;
  useLayoutEffect(() => {
    if (!removedPost?.moderated || !removedPost.keyboard || removedPost.generation !== generation.current) return;
    const frame = requestAnimationFrame(() => {
      const receipt = removalReceiptRef.current;
      if (!receipt?.isConnected || document.activeElement !== document.body) return;
      receipt.focus({ preventScroll: true });
      revealNavigationResultLabel(receipt, receipt, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [removedPost]);
  const confirmPostRemoval = (id: string, index: number, sourceGeneration: number, moderated = false, keyboard = false) => {
    if (sourceGeneration !== generation.current) return;
    setRemovedPost({ index, generation: sourceGeneration, moderated, keyboard });
    setPosts(previous => previous.filter(item => item.id !== id));
  };
  const receiptIndex = removedPost && removedPost.generation === generation.current
    ? Math.min(removedPost.index, posts.length) : null;
  const removalReceipt = <p ref={removalReceiptRef} role="status" tabIndex={removedPost?.moderated ? -1 : undefined} className="rounded-md border border-[var(--ww-line)] bg-[var(--ww-paper)] px-4 py-3 text-[var(--ww-ink)] focus-visible:outline focus-visible:outline-2">{removedPost?.moderated ? "Post removed from the feed." : "Your post was deleted."}</p>;
  if (restricted) return <CommunityEmpty title="Make this space your own">Sign in to see {mode === 'following' ? 'the writers you follow' : mode === 'saved' ? 'your saved conversations' : 'your joined circles'}.<button className="community-button primary" onClick={requireAuth}>Sign in to continue</button></CommunityEmpty>;
  return <div ref={feed} onClickCapture={rememberPostReturn} role="region" aria-label="Community conversations" tabIndex={-1} className="community-feed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-busy={loading || loadingMore}>
    {showReturnedPostNotice && <p ref={returnedPostNoticeRef} role="status" tabIndex={-1} className="community-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
      {cursor || incompleteFeed || error ? 'The discussion you opened isn’t in the conversations loaded so far.' : 'The discussion you opened is no longer listed here.'}
    </p>}
    {loading ? <CommunityLoading /> : <>{posts.map((post, index) => <React.Fragment key={post.id}>{receiptIndex === index && removalReceipt}<CommunityPostCard post={post} onConfirmedUnsave={mode === 'saved' ? confirmedUnsave : undefined} onUpdate={updated => setPosts(previous => updated.status === 'ACTIVE'
        ? previous.map(item => item.id === updated.id ? updated : item)
        : previous.filter(item => item.id !== updated.id))} onDelete={id => confirmPostRemoval(id, index, feedGeneration)} onConfirmedModerationRemoval={(id, keyboard) => confirmPostRemoval(id, index, feedGeneration, true, keyboard)} /></React.Fragment>)}{receiptIndex === posts.length && removalReceipt}{!posts.length && !cursor && !error && (<div data-saved-empty={mode === 'saved' || undefined} tabIndex={mode === 'saved' ? -1 : undefined} aria-label={mode === 'saved' ? feedEmptyUnconfirmed ? 'Saved conversations not confirmed' : 'No saved conversations in this view' : undefined} role={mode === 'saved' ? 'group' : undefined}>{feedEmptyUnconfirmed ? <CommunityEmpty headingRef={emptyHeading} title="We couldn’t confirm this conversation list.">
      Some conversations couldn’t be shown. Try loading this feed again.
      <button type="button" className="community-button" onClick={retryInitialFeed}>Retry conversations</button>
    </CommunityEmpty> : type && onClearFormat ? <CommunityEmpty headingRef={emptyHeading} title={`No posts in ${POST_LABELS[type]}`}>{singleCircleFormat ? 'See all posts in this circle.' : 'Try another format or see all posts in this feed.'}<button type="button" className="community-button" onClick={event => onClearFormat(event.detail === 0 && document.activeElement === event.currentTarget)}>Show all formats</button></CommunityEmpty> : <CommunityEmpty headingRef={emptyHeading} title={mode === 'saved' ? 'Keep the conversations that stay with you.' : authorId ? 'No public posts yet.' : 'There’s room for a new conversation.'}>{mode === 'saved' ? <>Save a post to find it here later.<a className="community-button min-h-11" href="/community">Browse conversations</a></> : mode === 'following' ? <>Follow readers and writers from their profiles to see their updates here.<a className="community-button min-h-11" href="/category">Browse stories to find writers</a></> : mode === 'circles' ? <>Join a circle to bring its conversations into your feed.<a className="community-button min-h-11" href="/community?show=circles">Explore circles</a></>  : authorId ? 'Public posts from this member will appear here.' : 'Share a reading discovery, ask a question, or let a story find its people.'}</CommunityEmpty>}</div>)}</>}
    {incompleteFeed && !loading && !feedEmptyUnconfirmed && <div className="community-muted mt-4">
      <p role="status">{partialFeedRetry === 'pending' ? 'Checking missing conversations. The conversations already loaded are still here.'
        : partialFeedRetry === 'failed' ? 'Couldn’t check the missing conversations. The conversations already loaded are still here.'
        : !posts.length && cursor ? 'No readable conversations on this page. You can check the next page.' : 'Some conversations couldn’t be shown.'}</p>
      {canRetryPartialFeed && <button type="button" className="community-button min-h-11" aria-disabled={partialFeedRetry === 'pending' || undefined}
        aria-busy={partialFeedRetry === 'pending' || undefined} onClick={retryPartialFeed}>{partialFeedRetry === 'pending' ? 'Retrying conversations…' : 'Retry missing conversations'}</button>}
    </div>}
    {partialFeedRetry === 'complete' && <p ref={partialFeedReceipt} tabIndex={-1} role="status" className="community-muted mt-4 focus-visible:outline focus-visible:outline-2">Finished checking for missing conversations.</p>}
    {error && <CommunityError message={error} retryLabel={cursor ? "Retry more conversations" : undefined} retryPending={!!cursor && loadingMore} onRetry={event => {
      if (cursor) {
        const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined;
        void loadMore(trigger, true);
        return;
      }
      retryInitialFeed(event);
    }} />}
    {addedConversations !== null && <p role="status" className="community-muted mt-4">{addedConversations === 0
      ? 'No new conversations appeared on that page. You can load the next page.'
      : <>{addedConversations.toLocaleString()} more {addedConversations === 1 ? 'conversation' : 'conversations'} loaded.</>}</p>}
    {emptyEnd && <p ref={endOfFeed} tabIndex={-1} role="status" className="community-muted mt-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">You’ve reached the end of these conversations.</p>}
    {cursor && !error && <button ref={moreButton} className="community-button community-load-more aria-disabled:cursor-wait aria-disabled:opacity-70" aria-disabled={loadingMore || undefined} aria-busy={loadingMore || undefined} onClick={event => void loadMore(event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined)}>{loadingMore ? 'Loading conversations…' : 'More conversations'}</button>}
  </div>;
};
