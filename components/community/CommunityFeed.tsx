import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../../api/community';
import type { CommunityPost, FeedQuery } from '../../types/community';
import { communityError, mergeById, POST_LABELS } from '../../utils/community';
import { CommunityEmpty, CommunityError, CommunityLoading, useCommunitySession } from './CommunityShared';
import { CommunityPostCard } from './CommunityPostCard';

export const CommunityFeed: React.FC<{ query: FeedQuery; refreshKey?: number; onClearFormat?: (keyboard: boolean) => void }> = ({ query, refreshKey = 0, onClearFormat }) => {
  const { user, requireAuth } = useCommunitySession();
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const feed = useRef<HTMLDivElement>(null);
  const renderedPosts = useRef(posts);
  const pendingMoreFocus = useRef<{ index: number; trigger: HTMLButtonElement; generation: number } | null>(null);
  useLayoutEffect(() => {
    renderedPosts.current = posts;
    const next = pendingMoreFocus.current;
    if (!next) return;
    pendingMoreFocus.current = null;
    if (next.generation !== generation.current ||
      (document.activeElement !== next.trigger && document.activeElement !== document.body)) return;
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
  useEffect(() => {
    const controller = new AbortController();
    generation.current += 1;
    pendingUnsaveFocus.current = null;
    pendingMoreFocus.current = null;
    setPosts([]); setCursor(null); setError(''); setLoadingMore(false);
    if (restricted) { setLoading(false); return; }
    setLoading(true);
    api.getFeed({ mode, circle, authorId, type }, controller.signal).then(page => { setPosts(mergeById([], page.items)); setCursor(page.nextCursor); }).catch(err => { if (!controller.signal.aborted) setError(communityError(err)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [mode, circle, authorId, type, refreshKey, retry, user?.id, restricted]);
  const loadMore = async (keyboardTrigger?: HTMLButtonElement) => {
    if (!cursor || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true); setError('');
    try {
      const page = await api.getFeed({ mode, circle, authorId, type, cursor });
      if (current === generation.current) {
        if (!page.nextCursor && keyboardTrigger && page.items.some(post => !renderedPosts.current.some(existing => existing.id === post.id))) {
          pendingMoreFocus.current = { index: renderedPosts.current.length, trigger: keyboardTrigger, generation: current };
        }
        setPosts(previous => mergeById(previous, page.items));
        setCursor(page.nextCursor);
      }
    } catch (err) { if (current === generation.current) setError(communityError(err)); } finally { if (current === generation.current) setLoadingMore(false); }
  };
  const currentGeneration = generation.current;
  const confirmedUnsave = (id: string, trigger?: HTMLButtonElement) => {
    if (generation.current !== currentGeneration) return;
    const index = posts.findIndex(post => post.id === id);
    if (index < 0) return;
    if (trigger) pendingUnsaveFocus.current = { index, trigger, generation: currentGeneration };
    setPosts(previous => previous.filter(post => post.id !== id));
  };
  if (restricted) return <CommunityEmpty title="Make this space your own">Sign in to see {mode === 'following' ? 'the writers you follow' : mode === 'saved' ? 'your saved conversations' : 'your joined circles'}.<button className="community-button primary" onClick={requireAuth}>Sign in to continue</button></CommunityEmpty>;
  return <div ref={feed} className="community-feed" aria-busy={loading || loadingMore}>
    {loading ? <CommunityLoading /> : <>{posts.map(post => <CommunityPostCard key={post.id} post={post} onConfirmedUnsave={mode === 'saved' ? confirmedUnsave : undefined} onUpdate={updated => setPosts(previous => updated.status === 'ACTIVE'
        ? previous.map(item => item.id === updated.id ? updated : item)
        : previous.filter(item => item.id !== updated.id))} onDelete={id => setPosts(previous => previous.filter(item => item.id !== id))} />)}{!posts.length && !cursor && !error && (<div data-saved-empty={mode === 'saved' || undefined} tabIndex={mode === 'saved' ? -1 : undefined} aria-label={mode === 'saved' ? 'No saved conversations in this view' : undefined} role={mode === 'saved' ? 'group' : undefined}>{type && onClearFormat ? <CommunityEmpty title={`No posts in ${POST_LABELS[type]}`}>Try another format or see all posts in this feed.<button type="button" className="community-button" onClick={event => onClearFormat(event.detail === 0 && document.activeElement === event.currentTarget)}>Show all formats</button></CommunityEmpty> : <CommunityEmpty title={mode === 'saved' ? 'Keep the conversations that stay with you.' : authorId ? 'The next chapter is still being written.' : 'There’s room for a new conversation.'}>{mode === 'saved' ? 'Save a post to find it here later.' : mode === 'following' ? 'Follow readers and writers from their profiles to see their updates here.' : mode === 'circles' ? 'Join a circle to bring its conversations into your feed.' : 'Share a reading discovery, ask a question, or let a story find its people.'}</CommunityEmpty>}</div>)}</>}
    {error && <CommunityError message={error} onRetry={cursor ? () => void loadMore() : () => setRetry(value => value + 1)} />}
    {cursor && !error && <button className="community-button community-load-more" disabled={loadingMore} onClick={event => void loadMore(event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined)}>{loadingMore ? 'Loading conversations…' : 'More conversations'}</button>}
  </div>;
};
