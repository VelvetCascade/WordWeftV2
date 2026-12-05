import React, { useEffect, useRef, useState } from 'react';
import * as api from '../../api/community';
import type { CommunityPost, FeedQuery } from '../../types/community';
import { communityError, mergeById } from '../../utils/community';
import { CommunityEmpty, CommunityError, CommunityLoading, useCommunitySession } from './CommunityShared';
import { CommunityPostCard } from './CommunityPostCard';
import { readHistoryState, updateHistoryState } from '../../utils/historyEntryState';

const MAX_RESTORED_PAGES = 20;

export const CommunityFeed: React.FC<{ query: FeedQuery; refreshKey?: number }> = ({ query, refreshKey = 0 }) => {
  const { user, requireAuth } = useCommunitySession();
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<{ stage: 'first' | 'more'; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const loadedPages = useRef(0);
  const removedSavedIds = useRef(new Set<string>());
  const moreRequest = useRef<AbortController | null>(null);
  const restricted = query.mode && query.mode !== 'discover' && !user;
  const { mode, circle, authorId, type } = query;
  const feedKey = JSON.stringify([mode, circle, authorId, type, user?.id]);
  const initialRefreshKey = useRef(refreshKey);

  useEffect(() => {
    const controller = new AbortController();
    const sequence = ++generation.current;
    const isCurrent = () => sequence === generation.current && !controller.signal.aborted;
    const entry = readHistoryState();
    const saved = entry.wordWeftCommunityFeed;
    const restore = initialRefreshKey.current === refreshKey && saved?.key === feedKey && Number.isInteger(saved.pages)
      ? Math.max(1, Math.min(saved.pages, MAX_RESTORED_PAGES)) : 1;
    loadedPages.current = 0;
    removedSavedIds.current.clear();
    setPosts([]);
    setCursor(null);
    setError(null);
    setLoadingMore(false);
    if (restricted) { setLoading(false); return; }
    setLoading(true);

    const load = async () => {
      let next: string | undefined;
      const seenCursors = new Set<string>();
      try {
        do {
          const page = await api.getFeed({ mode, circle, authorId, type, cursor: next }, controller.signal);
          if (!isCurrent()) return;
          const first = loadedPages.current++ === 0;
          setPosts(previous => mergeById(first ? [] : previous, page.items));
          if (next) seenCursors.add(next);
          next = page.nextCursor && !seenCursors.has(page.nextCursor) ? page.nextCursor : undefined;
          setCursor(next ?? null);
          setLoading(false);
          setLoadingMore(Boolean(next && loadedPages.current < restore));
        } while (next && loadedPages.current < restore);
      } catch (failure) {
        if (isCurrent()) setError({ stage: loadedPages.current ? 'more' : 'first', message: communityError(failure) });
      } finally {
        if (isCurrent()) { setLoading(false); setLoadingMore(false); }
      }
    };
    void load();
    return () => {
      controller.abort();
      moreRequest.current?.abort();
      moreRequest.current = null;
    };
  }, [mode, circle, authorId, type, feedKey, refreshKey, retry, restricted]);

  const loadMore = async () => {
    if (!cursor || loadingMore || moreRequest.current) return;
    const current = generation.current;
    const { wordWeftEntryId } = readHistoryState();
    const controller = new AbortController();
    moreRequest.current = controller;
    const isCurrent = () => current === generation.current && !controller.signal.aborted;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await api.getFeed({ mode, circle, authorId, type, cursor }, controller.signal);
      if (!isCurrent()) return;
      setPosts(previous => mergeById(previous, page.items.filter(item => mode !== 'saved' || !removedSavedIds.current.has(item.id))));
      setCursor(page.nextCursor !== cursor ? page.nextCursor : null);
      loadedPages.current++;
      const entry = readHistoryState();
      if (entry.wordWeftEntryId === wordWeftEntryId) {
        const earlier = entry.wordWeftCommunityFeed;
        const depth = earlier?.key === feedKey && Number.isInteger(earlier.pages) ? earlier.pages : 1;
        updateHistoryState({ wordWeftCommunityFeed: { key: feedKey, pages: Math.min(Math.max(depth, loadedPages.current), MAX_RESTORED_PAGES) } });
      }
    } catch (failure) {
      if (isCurrent()) setError({ stage: 'more', message: communityError(failure) });
    } finally {
      if (moreRequest.current === controller) moreRequest.current = null;
      if (isCurrent()) setLoadingMore(false);
    }
  };
  const removeUnsavedPost = (post: CommunityPost) => {
    if (mode !== 'saved' || post.saved) return;
    removedSavedIds.current.add(post.id);
    setPosts(previous => previous.filter(item => item.id !== post.id));
  };
  if (restricted) return <CommunityEmpty title="Make this space your own">Sign in to see {mode === 'following' ? 'the writers you follow' : mode === 'saved' ? 'your saved conversations' : 'your joined circles'}.<button className="community-button primary" onClick={requireAuth}>Sign in to continue</button></CommunityEmpty>;
  return <div className="community-feed" aria-busy={loading || loadingMore} data-route-loading={loading || loadingMore ? 'true' : undefined}>
    {loading ? <CommunityLoading /> : <>{posts.map(post => <CommunityPostCard key={post.id} post={post} onSaveCommitted={removeUnsavedPost} onUpdate={updated => setPosts(previous => previous.map(item => item.id === updated.id ? updated : item))} onDelete={id => setPosts(previous => previous.filter(item => item.id !== id))} />)}{!posts.length && !error && <CommunityEmpty title={mode === 'saved' ? 'Keep the conversations that stay with you.' : authorId ? 'The next chapter is still being written.' : 'There’s room for a new conversation.'}>{mode === 'saved' ? 'Save a post to find it here later.' : mode === 'following' ? 'Follow readers and writers from their profiles to see their updates here.' : mode === 'circles' ? 'Join a circle to bring its conversations into your feed.' : 'Share a reading discovery, ask a question, or let a story find its people.'}</CommunityEmpty>}</>}
    {error && <CommunityError message={error.message} onRetry={error.stage === 'more' ? loadMore : () => setRetry(value => value + 1)} />}
    {cursor && !error && <button className="community-button community-load-more" disabled={loadingMore} onClick={loadMore}>{loadingMore ? 'Loading conversations…' : 'More conversations'}</button>}
  </div>;
};
