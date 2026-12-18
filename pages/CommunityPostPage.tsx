import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { User } from '../types';
import type { Page } from '../App';
import type { CommunityPost } from '../types/community';
import * as api from '../api/community';
import { canShowCommunityContent, canShowCommunityDiscussion, communityError, withCommentCountDelta } from '../utils/community';
import { CommunityEmpty, CommunityError, CommunityLoading, CommunitySession } from '../components/community/CommunityShared';
import { CommunityPostCard, communityWarningKey } from '../components/community/CommunityPostCard';
import { getReturnNavigation, isCurrentHistoryTraversal } from '../utils/navigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { CommunityComments } from '../components/community/CommunityComments';

const readableCircleLabel = (value: unknown) => typeof value === 'string'
  ? (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(value) ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : value.trim())
  : '';

const readableCircleProse = (value: unknown) => typeof value === 'string'
  ? (/<(?:\/?[a-z][a-z0-9:-]*(?:\s[^>]*|\/)?|!--[^>]*)>/i.test(value) ? manuscriptPlainText(value) : readableCircleLabel(value))
  : '';

export const CommunityPostPage: React.FC<{ postId: string; currentUser: User | null; onSignIn: (destination?: Page) => void }> = ({ postId, currentUser, onSignIn }) => {
  const [post, setPost] = useState<CommunityPost | null>(null);
  const [postDeleted, setPostDeleted] = useState(false);
  const [deletedPostTitle, setDeletedPostTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [revealedWarningKey, setRevealedWarningKey] = useState<string | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  const deletedReceiptHeading = useRef<HTMLHeadingElement>(null);
  const unavailableHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (postDeleted && document.activeElement === document.body) deletedReceiptHeading.current?.focus();
  }, [postDeleted]);
  const loadingFocus = useRef<HTMLDivElement>(null);
  const retryFocus = useRef<{ postId: string; viewerId: string | undefined; trigger: HTMLButtonElement } | null>(null);
  useLayoutEffect(() => {
    const pending = retryFocus.current;
    if (!pending) return;
    if (postId !== pending.postId || currentUser?.id !== pending.viewerId) {
      retryFocus.current = null;
      return;
    }
    if (loading) {
      if (document.activeElement === document.body || document.activeElement === pending.trigger) {
        loadingFocus.current?.focus({ preventScroll: true });
      }
      return;
    }
    retryFocus.current = null;
    if (document.activeElement !== document.body && document.activeElement !== pending.trigger) return;
    const target = error
      ? detail.current?.querySelector<HTMLElement>('[role="alert"] button')
      : (post ? detail.current?.querySelector<HTMLElement>('article h1') : unavailableHeading.current) ?? detail.current?.querySelector<HTMLElement>('.community-back');
    if (target?.tagName === 'H1') target.tabIndex = -1;
    target?.focus();
  }, [postId, currentUser?.id, loading, error, post]);
  useLayoutEffect(() => {
    if (loading || post || error || postDeleted) return;
    const frame = requestAnimationFrame(() => {
      const target = unavailableHeading.current;
      const active = document.activeElement;
      if (!target || (active !== document.body && active?.id !== 'main-content')) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, post, error, postDeleted, postId]);
  // The browser can resolve a native fragment before the asynchronous post mounts.
  const initialConversation = useRef(typeof window !== 'undefined' && window.location.hash === '#community-conversation' ? window.location.href : null);
  const linkedWarningConversation = useRef(initialConversation.current);
  const pendingConversationReveal = useRef<{ url: string; keyboard: boolean } | null>(null);
  useEffect(() => {
    const requested = pendingConversationReveal.current;
    if (!requested || !revealedWarningKey) return;
    pendingConversationReveal.current = null;
    const conversation = detail.current?.querySelector<HTMLElement>('#community-conversation');
    if (window.location.href !== requested.url || !conversation) return;
    if (requested.keyboard) {
      if (!document.activeElement?.matches('button.community-warning-toggle[aria-expanded="true"]')) return;
      conversation.focus({ preventScroll: true });
    }
    conversation.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [revealedWarningKey]);

  useEffect(() => {
    if (!post || loading || !initialConversation.current) return;
    const url = initialConversation.current;
    initialConversation.current = null;
    const focused = document.activeElement;
    const postHeading = detail.current?.querySelector('article h1');
    if (window.location.href !== url || window.scrollY > 0 || (focused !== document.body && focused !== postHeading)) return;
    const conversation = detail.current?.querySelector<HTMLElement>('#community-conversation');
    if (!conversation) return;
    conversation.focus({ preventScroll: true });
    conversation.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [post, loading]);
  const warningKey = post ? communityWarningKey(post.contentWarnings) : null;
  // Keep safe unsent reply text only in this mounted discussion, while its warning is hidden.
  const hiddenReplyDrafts = useMemo(() => new Map<string, string>(), [postId, currentUser?.id, warningKey]);
  useEffect(() => { setRevealedWarningKey(saved => saved === warningKey ? saved : null); }, [warningKey]);
  useEffect(() => { const controller = new AbortController(); setLoading(true); setPost(null); setPostDeleted(false); setDeletedPostTitle(''); setError(''); setRevealedWarningKey(null); api.getPost(postId, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result && (typeof result.id !== 'string' || result.id.trim() !== postId)) throw new Error('WordWeft couldn’t open the requested discussion. Try loading it again.');
      setPost(result && result.id !== postId ? { ...result, id: postId } : result);
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (err instanceof api.CommunityRequestError && err.status === 404) setPost(null);
      else setError(communityError(err));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); }); return () => controller.abort(); }, [postId, currentUser?.id, retry]);
  const back = getReturnNavigation('/community', 'Back to community');
  const circle = post?.circle;
  const circleSlug = typeof circle?.slug === 'string' && circle.slug.trim() ? circle.slug.trim() : null;
  const sidebarDirectoryLink = useRef<HTMLAnchorElement>(null);
  const rememberSidebarDirectory = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.detail !== 0 || event.currentTarget !== document.activeElement
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const { wordWeftEntryId: entryId } = readHistoryState();
    if (!entryId) return;
    updateHistoryState({ wordWeftDiscussionSidebarCircle: {
      entryId, postId, viewerId: currentUser?.id ?? null, source: window.location.href,
      href: event.currentTarget.getAttribute('href'),
    } });
    flushHistoryState();
  };
  useEffect(() => {
    if (!isCurrentHistoryTraversal() || loading || !post) return;
    const state = readHistoryState();
    const saved = state.wordWeftDiscussionSidebarCircle;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.postId !== postId
        || saved.viewerId !== (currentUser?.id ?? null) || saved.source !== window.location.href) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftDiscussionSidebarCircle: undefined });
      const target = sidebarDirectoryLink.current;
      const active = document.activeElement;
      if (!target || target.getAttribute('href') !== saved.href
          || (active !== document.body && active?.id !== 'main-content' && !active?.matches('.community-post-page article h1'))) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [loading, post?.id, postId, circleSlug, currentUser?.id]);
  const suppliedCircleRules = Array.isArray(circle?.rules) ? circle.rules : [];
  const circleRules = suppliedCircleRules.map((rule, index) => ({ text: readableCircleProse(rule), number: index + 1 })).filter(rule => rule.text);
  const circleName = readableCircleLabel(circle?.name) || null;
  return <CommunitySession user={currentUser} onSignIn={onSignIn}>
    <div ref={detail} className="community-post-page">
      <a href={back.href} className="community-back focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
        event.preventDefault();
        back.onClick();
      }}><ArrowLeft size={17} aria-hidden="true" />{back.label}</a>
      {loading ? <div ref={loadingFocus} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><CommunityLoading /></div> : error ? <CommunityError message={error} onRetry={event => {
        if (event.detail === 0 && document.activeElement === event.currentTarget) retryFocus.current = { postId, viewerId: currentUser?.id, trigger: event.currentTarget };
        setRetry(value => value + 1);
      }} /> : post ? <div className="community-detail-layout">
        <div><CommunityPostCard key={post.id} post={post} detail onUpdate={(updated, reactionCommentCount) => setPost(previous => {
          if (!previous || previous.id !== updated.id) return previous;
          // A slow reaction may carry a count from before a comment was posted or removed here.
          return reactionCommentCount !== undefined && previous.commentCount !== reactionCommentCount
            ? { ...updated, commentCount: previous.commentCount }
            : updated;
        })} onDelete={() => { setDeletedPostTitle(readableCircleLabel(post.title)); setPost(null); setPostDeleted(true); }} onWarningRevealChange={(revealed, keyboard) => {
            if (revealed && linkedWarningConversation.current === window.location.href) {
              pendingConversationReveal.current = { url: window.location.href, keyboard };
              linkedWarningConversation.current = null;
            }
            setRevealedWarningKey(revealed ? warningKey : null);
          }} />
          {canShowCommunityContent(post.status, post.canModerate) && canShowCommunityDiscussion(post.contentWarnings, revealedWarningKey === warningKey) && <CommunityComments key={post.id} post={post} hiddenReplyDrafts={hiddenReplyDrafts} onPostingStatusChecked={locked => setPost(previous => previous?.id === postId && previous.status === 'ACTIVE' && previous.locked === post.locked ? { ...previous, locked } : previous)} onCountChange={delta => setPost(previous => previous?.id === postId ? withCommentCountDelta(previous, delta) : previous)} />}
        </div>
        <aside className="community-detail-context"><p className="community-eyebrow">ABOUT THIS CIRCLE</p><h2 dir="auto" className="[overflow-wrap:anywhere]">{circleName || 'Discussion circle'}</h2><p dir="auto" className="whitespace-pre-line [unicode-bidi:plaintext] [overflow-wrap:anywhere]">{readableCircleProse(circle?.description) || "No circle description is available."}</p>{circleSlug ? <a ref={sidebarDirectoryLink} className="community-button focus-visible:outline focus-visible:outline-2" href={`/community/circle/${encodeURIComponent(circleSlug)}`} onClick={rememberSidebarDirectory}><span>Explore {circleName ? <bdi dir="auto" className="[overflow-wrap:anywhere]">{circleName}</bdi> : 'circle'}</span></a> : <a ref={sidebarDirectoryLink} className="community-button focus-visible:outline focus-visible:outline-2" href="/community?show=circles" onClick={rememberSidebarDirectory}>Browse circles</a>}
          {suppliedCircleRules.length > 0 && <section className="community-rules"><h2>Good conversations start here</h2>{circleRules.length < suppliedCircleRules.length && <p role="status" className="community-muted">{circleRules.length ? "Some circle rules couldn’t be shown." : "This circle’s own rules aren’t available right now."}</p>}{circleRules.length > 0 && <ol>{circleRules.map(({ text, number }) => <li key={number} value={number}><span>{number.toLocaleString(undefined, { minimumIntegerDigits: 2, useGrouping: false })}</span><p dir="auto" className="min-w-0 whitespace-pre-line text-start [overflow-wrap:anywhere]">{text}</p></li>)}</ol>}<a className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" href="/safety#safety-10">Read the community guidelines</a></section>}
        </aside>
      </div> : postDeleted ? <div role="status"><CommunityEmpty title="Your discussion was deleted." headingRef={deletedReceiptHeading}>
        {deletedPostTitle ? <>“<bdi dir="auto">{deletedPostTitle}</bdi>” is no longer visible in the community.</> : "This post is no longer visible in the community."} <a className="community-button" href="/community">Browse discussions</a>
      </CommunityEmpty></div> : <CommunityEmpty title="This conversation isn’t available." headingRef={unavailableHeading}>Visit the community to find another conversation. <a className="community-button min-h-11" href="/community">Browse discussions</a></CommunityEmpty>}
    </div>
  </CommunitySession>;
};
