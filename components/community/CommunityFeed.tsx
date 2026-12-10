import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../../api/community';
import type { CommunityPost, FeedQuery } from '../../types/community';
import { communityError, mergeById, POST_LABELS } from '../../utils/community';
import { CommunityEmpty, CommunityError, CommunityLoading, useCommunitySession } from './CommunityShared';
import { CommunityPostCard } from './CommunityPostCard';
import { readHistoryState, updateHistoryState } from '../../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../../utils/navigation';

const MAX_RESTORED_COMMUNITY_PAGES = 12;

export const CommunityFeed: React.FC<{ query: FeedQuery; refreshKey?: number; onClearFormat?: (keyboard: boolean) => void }> = ({ query, refreshKey = 0, onClearFormat }) => {
  const { user, requireAuth } = useCommunitySession();
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const loadedPages = useRef(0);
  const restoration = useRef(isCurrentHistoryTraversal() ? readHistoryState().wordWeftCommunityPages : null);
  const feed = useRef<HTMLDivElement>(null);
  const initialRetryGeneration = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (loading || initialRetryGeneration.current === null) return;
    const requestedGeneration = initialRetryGeneration.current;
    initialRetryGeneration.current = null;
    const element = feed.current;
    if (requestedGeneration !== generation.current || !element || document.activeElement !== element) return;
    const target = error
      ? element.querySelector<HTMLElement>(':scope > .community-error > button')
      : element.querySelector<HTMLElement>(':scope > .community-post .community-post-title a, :scope > .community-post .community-warning-gate button, :scope > .community-post .community-post-actions a');
    target?.focus();
  }, [loading, error, posts]);
  const renderedPosts = useRef(posts);
  const [emptyEnd, setEmptyEnd] = useState(false);
  const endOfFeed = useRef<HTMLParagraphElement>(null);
  const confirmedRemovals = useRef(new Set<string>());
  const pendingMoreFocus = useRef<{ index: number | null; trigger: HTMLButtonElement; generation: number } | null>(null);
  useLayoutEffect(() => {
    renderedPosts.current = posts;
    const next = pendingMoreFocus.current;
    if (!next) return;
    pendingMoreFocus.current = null;
    if (next.generation !== generation.current ||
      (document.activeElement !== next.trigger && document.activeElement !== document.body)) return;
    if (next.index === null) { endOfFeed.current?.focus(); return; }
    const card = feed.current?.querySelectorAll<HTMLElement>(':scope > .community-post')[next.index];
    (card?.querySelector<HTMLElement>('.community-post-title a, .community-warning-gate button, .community-post-actions a'))?.focus();
  }, [posts]);
  const pendingUnsaveFocus = useRef<{ index: number; trigger: HTMLButtonElement; generation: number } | null>(null);
  useLayoutEffect(() => {
    const request = pendingUnsaveFocus.current;
    if (!request) return;
    pendingUnsaveFocus.current = null;
    if (request.generation !== generation.current || query.mode !== 'saved' ||
      (document.activeElement !== request.trigger && document.activeElement !== document.body)) return;
    const buttons = feed.current?.querySelectorAll<HTMLButtonElement>('.community-save');
    const next = buttons?.length ? buttons[Math.min(request.index, buttons.length - 1)] : null;
    (next || feed.current?.querySelector<HTMLElement>('[data-saved-empty] button, [data-saved-empty], .community-load-more'))?.focus();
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
  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1;
    confirmedRemovals.current.clear();
    setEmptyEnd(false);
    pendingUnsaveFocus.current = null;
    pendingMoreFocus.current = null;
    setPosts([]); setCursor(null); setError(''); setLoadingMore(false);
    loadedPages.current = 0;
    if (restricted) { setLoading(false); return; }
    setLoading(true);
    const saved = restoration.current;
    const target = journeyKey && saved?.key === journeyKey && Number.isSafeInteger(saved.pages)
      ? Math.max(1, Math.min(saved.pages, MAX_RESTORED_COMMUNITY_PAGES)) : 1;
    const recover = async () => {
      let items: CommunityPost[] = [], next: string | null = null, count = 0;
      const seenCursors = new Set<string>();
      try {
        do {
          if (next) seenCursors.add(next);
          const result = await api.getFeed({ mode, circle, authorId, type, cursor: next ?? undefined }, controller.signal);
          if (controller.signal.aborted) return;
          items = mergeById(items, result.items);
          next = result.nextCursor;
          count++;
        } while (next && !seenCursors.has(next) && count < target);
      } catch (failure) {
        if (!controller.signal.aborted) setError(communityError(failure));
      } finally {
        if (!controller.signal.aborted) {
          restoration.current = null;
          loadedPages.current = count;
          setPosts(items);
          setCursor(next);
          setLoading(false);
        }
      }
    };
    void recover();
    return () => controller.abort();
  }, [mode, circle, authorId, type, refreshKey, retry, viewerId, restricted, journeyKey]);
  const loadMore = async (keyboardTrigger?: HTMLButtonElement, retrying = false) => {
    if (!cursor || loadingMore) return;
    const current = generation.current;
    const requestEntryId = window.history.state?.wordWeftEntryId;
    setLoadingMore(true); if (!retrying) setError('');
    try {
      const page = await api.getFeed({ mode, circle, authorId, type, cursor });
      if (current === generation.current) {
        const pageItems = mode === 'saved' ? page.items.filter(post => !confirmedRemovals.current.has(post.id)) : page.items;
        const hasNewPosts = pageItems.some(post => !renderedPosts.current.some(existing => existing.id === post.id));
        if (!hasNewPosts && page.nextCursor === cursor) {
          throw new Error('The next page of conversations didn’t load. The conversations already here haven’t changed.');
        }
        const reachedEnd = !page.nextCursor && !hasNewPosts && renderedPosts.current.length > 0;
        setEmptyEnd(reachedEnd);
        if (keyboardTrigger && (hasNewPosts || reachedEnd)) {
          pendingMoreFocus.current = { index: hasNewPosts ? renderedPosts.current.length : null, trigger: keyboardTrigger, generation: current };
        }
        setPosts(previous => mergeById(previous, pageItems));
        setCursor(page.nextCursor);
        setError('');
        loadedPages.current++;
        if (journeyKey && requestEntryId && requestEntryId === window.history.state?.wordWeftEntryId &&
            window.location.pathname + window.location.search === entryPath) {
          updateHistoryState({ wordWeftCommunityPages: { key: journeyKey, pages: Math.min(loadedPages.current, MAX_RESTORED_COMMUNITY_PAGES) } });
        }
      }
    } catch (err) { if (current === generation.current) setError(communityError(err)); } finally { if (current === generation.current) setLoadingMore(false); }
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
  if (restricted) return <CommunityEmpty title="Make this space your own">Sign in to see {mode === 'following' ? 'the writers you follow' : mode === 'saved' ? 'your saved conversations' : 'your joined circles'}.<button className="community-button primary" onClick={requireAuth}>Sign in to continue</button></CommunityEmpty>;
  return <div ref={feed} role="region" aria-label="Community conversations" tabIndex={-1} className="community-feed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-busy={loading || loadingMore}>
    {loading ? <CommunityLoading /> : <>{posts.map(post => <CommunityPostCard key={post.id} post={post} onConfirmedUnsave={mode === 'saved' ? confirmedUnsave : undefined} onUpdate={updated => setPosts(previous => updated.status === 'ACTIVE'
        ? previous.map(item => item.id === updated.id ? updated : item)
        : previous.filter(item => item.id !== updated.id))} onDelete={id => setPosts(previous => previous.filter(item => item.id !== id))} />)}{!posts.length && !cursor && !error && (<div data-saved-empty={mode === 'saved' || undefined} tabIndex={mode === 'saved' ? -1 : undefined} aria-label={mode === 'saved' ? 'No saved conversations in this view' : undefined} role={mode === 'saved' ? 'group' : undefined}>{type && onClearFormat ? <CommunityEmpty title={`No posts in ${POST_LABELS[type]}`}>Try another format or see all posts in this feed.<button type="button" className="community-button" onClick={event => onClearFormat(event.detail === 0 && document.activeElement === event.currentTarget)}>Show all formats</button></CommunityEmpty> : <CommunityEmpty title={mode === 'saved' ? 'Keep the conversations that stay with you.' : authorId ? 'No public posts yet.' : 'There’s room for a new conversation.'}>{mode === 'saved' ? 'Save a post to find it here later.' : mode === 'following' ? 'Follow readers and writers from their profiles to see their updates here.' : mode === 'circles' ? 'Join a circle to bring its conversations into your feed.'  : authorId ? 'Public posts from this member will appear here.' : 'Share a reading discovery, ask a question, or let a story find its people.'}</CommunityEmpty>}</div>)}</>}
    {error && <CommunityError message={error} retryPending={!!cursor && loadingMore} onRetry={event => {
      if (cursor) {
        const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined;
        void loadMore(trigger, true);
        return;
      }
      if (event.detail === 0 && document.activeElement === event.currentTarget) {
        initialRetryGeneration.current = generation.current + 1;
        feed.current?.focus({ preventScroll: true });
      }
      setRetry(value => value + 1);
    }} />}
    {emptyEnd && <p ref={endOfFeed} tabIndex={-1} role="status" className="community-muted mt-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">You’ve reached the end of these conversations.</p>}
    {cursor && !error && <button className="community-button community-load-more" disabled={loadingMore} onClick={event => void loadMore(event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined)}>{loadingMore ? 'Loading conversations…' : 'More conversations'}</button>}
  </div>;
};
