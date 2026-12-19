import { revealPlanningFieldFeedback } from '../../utils/planningTools';
import { manuscriptPlainText } from '../../utils/manuscriptText';
import { readerPassageExcerpt } from '../../utils/readingTools';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../../utils/navigation';
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Heart } from 'lucide-react';
import * as api from '../../api/community';
import type { CommunityComment, CommunityPost } from '../../types/community';
import { COMMUNITY_CONVERSATION_FRAGMENT_REPLACED, canShowCommunityContent, commentVisibilityDelta, communityError, communityReplyTargetId, groupComments, mergeById, readCommunityCount, optimisticReaction, validateComment } from '../../utils/community';
import { ReportModal } from '../ReportModal';
import { CommunityAuthor, CommunityEmpty, CommunityError, CommunityLoading, CommunityModal, useCommunitySession } from './CommunityShared';

const revealCommunityComment = (comment: HTMLElement) => {
  const viewport = window.visualViewport?.height ?? window.innerHeight;
  const available = viewport - 96 - 68; // leave room for the top and bottom navigation
  comment.focus({ preventScroll: true });
  comment.scrollIntoView({
    block: comment.getBoundingClientRect().height > available ? 'start' : 'center',
    behavior: 'instant',
  });
};

const COMMUNITY_COMMENT_LENGTH = 2000;
const COMMENT_MODERATION_REASON_LENGTH = 1000;
const readableComment = (comment: CommunityComment, postId: string) => !!comment && typeof comment.id === 'string' && !!comment.id.trim()
  && comment.postId === postId
  && (typeof comment.body === 'string'
    // Confirmed tombstones still anchor replies when older responses omit their text.
    || ((comment.status === 'DELETED' || comment.status === 'REMOVED') && comment.body == null));

const MAX_COMMENT_AUTHOR_RETURN_PAGES = 4;
const readCommentAuthorReturn = (postId: string, viewerId?: string) => {
  if (!isCurrentHistoryTraversal()) return null;
  const state = readHistoryState();
  const saved = state.wordWeftCommunityCommentAuthorReturn;
  if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.url !== window.location.href
      || saved.postId !== postId || saved.viewerId !== (viewerId ?? null)
      || typeof saved.cardId !== 'string' || typeof saved.href !== 'string') return null;
  return saved;
};

type CommentRecovery = { body: string; startedAt: number; knownIds: ReadonlySet<string>; cursor?: string; seenCursors: Set<string>; incomplete: boolean };
type ReplyDraftSession = { text?: string; recovery?: CommentRecovery | null; pending?: boolean };

// Keep unsent text only in this running tab, scoped to one browser-history visit.
const discussionDrafts = new Map<string, string>();
const writeDiscussionDraft = (key: string | null, text: string) => {
  if (!key) return;
  discussionDrafts.delete(key);
  if (!text.trim()) return;
  discussionDrafts.set(key, text);
  if (discussionDrafts.size > 20) {
    const oldest = discussionDrafts.keys().next().value;
    if (oldest) discussionDrafts.delete(oldest);
  }
};

const CommentForm: React.FC<{ postId: string; parentId?: string; threadRootId?: string; replyAuthor?: string; knownCommentIds: ReadonlySet<string>; onAdded: (comment: CommunityComment) => void; onCancel?: () => void; onPendingChange?: (pending: boolean) => void; replyDraft?: string; onReplyDraftChange?: (value: string, canRestore?: boolean) => void; initialRecovery?: CommentRecovery | null; onRecoveryChange?: (value: CommentRecovery | null) => void }> = ({ postId, parentId, threadRootId, replyAuthor, knownCommentIds, onAdded, onCancel, onPendingChange, replyDraft = "", onReplyDraftChange, initialRecovery = null, onRecoveryChange }) => {
  const { user, requireAuth, requireAuthWithReturn } = useCommunitySession();
  const [body, setBody] = useState(replyDraft);
  const countId = useId();
  const postingId = useId();
  const replyContextId = useId();
  const validationId = useId();
  const postingErrorId = useId();
  const checkNoticeId = useId();
  const [validationError, setValidationError] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const bodyLength = body.trim().length;
  const overflow = Math.max(bodyLength - COMMUNITY_COMMENT_LENGTH, 0);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [commentRecovery, setCommentRecovery] = useState<CommentRecovery | null>(initialRecovery);
  const updateCommentRecovery = (value: CommentRecovery | null) => { setCommentRecovery(value); onRecoveryChange?.(value); };
  const [checkNotice, setCheckNotice] = useState('');
  const formScope = JSON.stringify([user?.id, postId, parentId, threadRootId]);
  const activeFormScope = useRef(formScope);
  activeFormScope.current = formScope;
  const pendingSubmit = useRef(false);
  const clearSentDraft = (sent: string) => {
    if (body.trim() !== sent) return;
    setBody(''); onReplyDraftChange?.(''); onCancel?.();
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (pendingSubmit.current || !requireAuth()) return;
    const recovery = commentRecovery;
    const trigger = (event.nativeEvent as SubmitEvent).submitter;
    const revealResult = (id: string) => {
      if (trigger instanceof HTMLElement && trigger.matches(':focus-visible')) revealPlanningFieldFeedback(trigger, id);
    };
    const validation = recovery ? '' : validateComment(body);
    setValidationError(validation);
    if (validation) {
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      if (field.current && submitter instanceof HTMLElement) {
        const keyboard = submitter.matches(':focus-visible');
        if (keyboard) field.current.focus({ preventScroll: true });
        revealPlanningFieldFeedback(field.current, validationId, undefined, keyboard ? field.current : submitter);
      }
      return;
    }
    const submittedText = recovery?.body ?? body.trim();
    const attempt = recovery ?? { body: submittedText, startedAt: Date.now(), knownIds: new Set(knownCommentIds), seenCursors: new Set<string>(), incomplete: false };
    const isMatchingPost = (comment: CommunityComment) => readableComment(comment, postId)
      && comment.status === 'ACTIVE' && (
        (comment.parentCommentId ?? undefined) === parentId ||
        // The API alerts the selected person but stores nested replies under the thread root.
        !!threadRootId && comment.parentCommentId === threadRootId
      )
      && comment.body === submittedText && comment.author?.id === user?.id && typeof comment.author.name === 'string'
      && Array.isArray(comment.author.badges) && comment.author.badges.every(badge => typeof badge === 'string');
    setError(''); setCheckNotice('');
    pendingSubmit.current = true;
    setPending(true);
    onPendingChange?.(true);
    try {
      if (recovery) {
        const page = await api.getComments(postId, recovery.cursor);
        if (activeFormScope.current !== formScope) return;
        if (!Array.isArray(page?.items)) throw new Error('Unreadable comments');
        const readable = page.items.filter(item => readableComment(item, postId));
        const matches = readable.filter(comment => !recovery.knownIds.has(comment.id)
          && isMatchingPost(comment) && Date.parse(comment.createdAt) >= recovery.startedAt - 120_000);
        if (matches.length > 1) throw new Error('Ambiguous comment matches');
        if (matches.length === 1) {
          updateCommentRecovery(null);
          onAdded(matches[0]);
          if (body.trim() !== submittedText) setCheckNotice('The matching comment is posted. Your newer draft is still here.');
          clearSentDraft(submittedText);
          return;
        }
        const incomplete = recovery.incomplete || readable.length !== page.items.length;
        if (typeof page.nextCursor === 'string' && page.nextCursor.trim() && !recovery.seenCursors.has(page.nextCursor)) {
          updateCommentRecovery({ ...recovery, cursor: page.nextCursor, seenCursors: new Set(recovery.seenCursors).add(page.nextCursor), incomplete });
          setCheckNotice('More comments are available. Check the next page before posting again.');
          revealResult(checkNoticeId);
        } else if (page.nextCursor === null && !incomplete) {
          updateCommentRecovery(null);
          setCheckNotice('No matching comment was found in the saved discussion. Your draft is still here.');
          revealResult(checkNoticeId);
        } else throw new Error('Unconfirmed comment history');
        return;
      }
      const result = await api.addComment(postId, submittedText, parentId);
      if (activeFormScope.current !== formScope) return;
      if (!isMatchingPost(result)) throw new Error('Unconfirmed comment');
      onAdded(result);
      clearSentDraft(submittedText);
    } catch (error) {
      if (activeFormScope.current === formScope) {
        if (!recovery && api.isDefinitiveCommunityRejection(error)) {
          // The top-level draft is hidden from Back/forward while an attempt is in flight.
          // Restore it only after a definite rejection, and not after this form has left.
          if (!parentId && field.current?.isConnected) onReplyDraftChange?.(body, true);
          setError(communityError(error));
        } else {
          updateCommentRecovery(attempt);
          setError(recovery ? 'WordWeft still couldn’t confirm this comment. You can keep checking without posting.'
            : 'WordWeft couldn’t confirm this comment. Your draft is still here. Check the discussion before posting again.');
        }
        revealResult(postingErrorId);
      }
    } finally { pendingSubmit.current = false; setPending(false); onPendingChange?.(false); }
  };
  const commentCount = <small id={countId} className="community-muted">
    {bodyLength.toLocaleString()}/{COMMUNITY_COMMENT_LENGTH.toLocaleString()}{overflow > 0 && <span className="community-field-error" role="status"> · Remove {overflow.toLocaleString()} {overflow === 1 ? 'character' : 'characters'} to post.</span>}
  </small>;
  if (!user) return <button className="community-sign-in-comment community-button" onClick={() => requireAuthWithReturn(() => ({
    name: 'community-post', postId, commentFragment: '#community-conversation',
  }))}>Sign in to join the conversation</button>;
  return <form className="community-comment-form" onSubmit={submit} aria-busy={pending} onKeyDown={event => {
    if (event.key !== 'Escape' || !onCancel || pendingSubmit.current || event.defaultPrevented
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onCancel();
  }}>{replyAuthor && <p id={replyContextId} className="community-muted [overflow-wrap:anywhere]">Replying to <bdi dir="auto">{replyAuthor}</bdi></p>}{overflow > 0 && commentCount}<label className="community-field">{parentId ? 'Your reply' : 'Add your voice'}<textarea dir="auto" ref={field} rows={3} readOnly={pending} aria-invalid={overflow > 0 || !!validationError || undefined} aria-describedby={[countId, replyAuthor && replyContextId, pending && postingId, validationError && validationId, error && postingErrorId].filter(Boolean).join(' ')} value={body} onChange={event => {
    const next = event.target.value;
    setBody(next); onReplyDraftChange?.(next, !commentRecovery);
    if (overflow === 0 && next.trim().length > COMMUNITY_COMMENT_LENGTH) revealPlanningFieldFeedback(event.currentTarget, countId);
    if (error && !commentRecovery) setError('');
    if (validationError && !validateComment(next)) setValidationError('');
  }} placeholder="Be thoughtful. Be curious. Keep it about the story." /></label>{overflow === 0 && commentCount}{validationError && <p id={validationId} role="alert" className="community-error">{validationError}</p>}{pending && <p id={postingId} role="status" className="community-muted">{commentRecovery ? 'Checking saved comments without posting again.' : 'Sending this text. You can edit it again if posting fails.'}</p>}{checkNotice && <p id={checkNoticeId} role="status" className="community-muted">{checkNotice}</p>}{error && <p id={postingErrorId} role="alert" dir="auto" className="community-error [overflow-wrap:anywhere]">{error}</p>}<div className="community-dialog-actions">{onCancel && <button type="button" className="community-button" disabled={pending} aria-keyshortcuts={pending ? undefined : "Escape"} onClick={onCancel}>{commentRecovery ? "Hide reply form" : body.trim() && onReplyDraftChange ? "Keep draft" : "Cancel"}</button>}<button type="submit" className="community-button primary aria-disabled:cursor-wait aria-disabled:opacity-60" disabled={!commentRecovery && overflow > 0} aria-describedby={[error && postingErrorId, checkNotice && checkNoticeId, validationError && validationId, overflow > 0 && countId].filter(Boolean).join(' ') || undefined} aria-disabled={pending || undefined} aria-busy={pending || undefined}>{pending ? commentRecovery ? 'Checking…' : 'Posting…' : commentRecovery ? commentRecovery.cursor ? 'Check more comments' : 'Check discussion' : parentId ? 'Post reply' : 'Post comment'}</button></div></form>;
};
const readableCommentText = (value: unknown) => typeof value === 'string'
  ? (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(value) ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : value.trim())
  : '';

const commentFragmentPrefix = '#comment-';
const readLinkedComment = () => {
  if (typeof window === 'undefined' || !window.location.hash.startsWith(commentFragmentPrefix)) return null;
  try { return decodeURIComponent(window.location.hash.slice(commentFragmentPrefix.length)).trim() || null; }
  catch { return null; }
};

const malformedCommentFragment = () =>
  typeof window !== 'undefined' && window.location.hash.startsWith(commentFragmentPrefix) && readLinkedComment() === null;

const CommentItem: React.FC<{ comment: CommunityComment; post: CommunityPost; knownCommentIds: ReadonlySet<string>; onUpdate: (comment: CommunityComment) => void; onAdded: (comment: CommunityComment, replyToName?: string) => void; replyDraft?: ReplyDraftSession; onReplyDraftChange: (id: string, patch: ReplyDraftSession) => void; orphan?: boolean; parentLoaded?: boolean; hasMore?: boolean; linked?: boolean; loadingEarlier?: boolean; onLookForParent?: (trigger?: HTMLButtonElement) => void }> = ({ comment, post, knownCommentIds, onUpdate, onAdded, replyDraft, onReplyDraftChange, orphan, parentLoaded, hasMore, linked, loadingEarlier, onLookForParent }) => {
  const { user, requireAuth, requireAuthWithReturn } = useCommunitySession();
  const [reply, setReply] = useState(false);
  const replyPending = !!replyDraft?.pending;
  const ownDraft = replyDraft?.text ?? "";
  const commentText = readableCommentText(comment.body);
  const ownReplyRecovery = replyDraft?.recovery ?? null;
  const replyButton = useRef<HTMLButtonElement>(null);
  const replyComposer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reply) replyComposer.current?.querySelector('textarea')?.focus();
  }, [reply]);
  const focusReplyButton = () => {
    const target = replyButton.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (document.activeElement !== target || !target.isConnected) return;
      const bounds = target.getBoundingClientRect();
      const mobile = window.matchMedia('(max-width: 767px)').matches;
      const safeBottom = window.innerHeight - (mobile ? 68 : 12);
      if (bounds.top < 96 || bounds.bottom > safeBottom) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  };
  const closeReply = () => {
    setReply(false);
    focusReplyButton();
  };
  const [report, setReport] = useState(false);
  const [action, setAction] = useState<'DELETE' | 'REMOVE' | 'RESTORE' | null>(null);
  const [reason, setReason] = useState('');
  const pendingReasonId = useId();
  const actionErrorId = useId();
  const actionFeedback = useRef<HTMLParagraphElement>(null);
  const actionSubmitOrigin = useRef<{ trigger: HTMLElement; keyboard: boolean } | null>(null);
  const [actionError, setActionError] = useState('');
  const [reasonPasteExcess, setReasonPasteExcess] = useState(0);

  const reasonPasteId = useId();
  const dismissAction = () => { setAction(null); setReason(''); setActionError(''); setReasonPasteExcess(0); };
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const pendingLike = useRef(false);
  const pendingReview = useRef(false);
  useLayoutEffect(() => {
    if (pending || !actionError) return;
    const origin = actionSubmitOrigin.current;
    actionSubmitOrigin.current = null;
    const notice = actionFeedback.current;
    const panel = notice?.closest<HTMLElement>('.community-modal');
    if (!origin || !notice || !panel || document.activeElement !== origin.trigger) return;
    if (origin.keyboard) notice.focus({ preventScroll: true });
    revealPlanningFieldFeedback(notice, actionErrorId, {
      element: panel, stickyStart: '.community-modal-header',
    }, origin.keyboard ? notice : origin.trigger);
  }, [actionError, actionErrorId, pending]);
  const likeCountId = useId();
  const likeErrorId = useId();
  const likes = readCommunityCount(comment.likeCount);
  const formattedLikes = likes?.toLocaleString() ?? null;
  const active = comment.status === 'ACTIVE';
  const rawLock: unknown = post.locked;
  const commentLiked = comment.liked === true;
  const canReply = active && post.status === 'ACTIVE' && (rawLock === false || rawLock === 'false');
  useEffect(() => {
    if (user || !canReply || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftCommunityReplySignIn;
    if (!saved || saved.entryId !== state.wordWeftEntryId || saved.url !== window.location.href
      || saved.postId !== post.id || saved.commentId !== comment.id) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftCommunityReplySignIn: undefined });
      const button = replyButton.current;
      if (!button || document.activeElement !== document.body) return;
      focusReplyButton();
    });
    return () => cancelAnimationFrame(frame);
  }, [user, canReply, post.id, comment.id]);
  const openReply = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (replyPending) return;
    const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
    const allowed = !user ? requireAuthWithReturn(() => {
      const entryId = readHistoryState().wordWeftEntryId;
      if (entryId && keyboard) {
        updateHistoryState({ wordWeftCommunityReplySignIn: { entryId, url: window.location.href, postId: post.id, commentId: comment.id } });
        flushHistoryState();
      }
      try {
        return { name: 'community-post', postId: post.id, commentFragment: `#comment-${encodeURIComponent(comment.id)}` };
      } catch {
        // A malformed older ID must not block signing in or returning to the post.
      }
    }) : requireAuth();
    if (allowed) {
      if (reply) closeReply();
      else setReply(true);
    }
  };
  const showContent = canShowCommunityContent(comment.status, comment.canModerate);
  const isOwnComment = !!user?.id && comment.author?.id === user.id;
  const replyAuthorName = readableCommentText(comment.author?.name);
  const like = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (pendingLike.current || pending || isOwnComment || !requireAuth()) return;
    const keyboardTrigger = event.detail === 0 ? event.currentTarget : null;
    pendingLike.current = true;
    const active = !commentLiked;
    setPending(true); setError('');
    onUpdate(likes === null ? { ...comment, liked: active } : optimisticReaction({ ...comment, liked: commentLiked, likeCount: likes }, 'like', active));
    try {
      const updated = await api.setCommentLike(comment.id, active);
      if (updated?.id !== comment.id || updated.liked !== active) {
        throw new Error('WordWeft didn’t confirm this comment like. Check the comment before trying again.');
      }
      onUpdate(updated);
    } catch (err) {
      onUpdate(comment);
      setError(communityError(err));
      if (keyboardTrigger) revealPlanningFieldFeedback(keyboardTrigger, likeErrorId);
    } finally { pendingLike.current = false; setPending(false); }
  };
  const confirm = async (event: React.FormEvent) => {
    event.preventDefault(); if (!action || pending || pendingReview.current || action === 'REMOVE' && !reason.trim()) return;
    const origin = document.activeElement;
    actionSubmitOrigin.current = origin instanceof HTMLElement
      && origin === (event.nativeEvent as SubmitEvent).submitter
      ? { trigger: origin, keyboard: origin.matches(':focus-visible') } : null;
    pendingReview.current = true;
    setPending(true); setActionError('');
    try {
      if (action === 'DELETE') { await api.deleteComment(comment.id); onUpdate({ ...comment, body: '', status: 'DELETED', canEdit: false }); }
      else {
        const updated = await api.moderateComment(comment.id, action, reason.trim());
        if (updated?.id !== comment.id || updated.status !== (action === 'REMOVE' ? 'REMOVED' : 'ACTIVE')) {
          throw new Error('WordWeft didn’t confirm this comment moderation change. Check the thread before trying again.');
        }
        onUpdate(updated);
      }
      dismissAction();
    } catch (err) { setActionError(communityError(err)); } finally { pendingReview.current = false; setPending(false); }
  };
  return <article className={`community-comment scroll-mt-[96px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2${linked ? " outline outline-2 outline-offset-2 outline-accent" : ""}`} id={`comment-${comment.id}`} tabIndex={-1} aria-label={linked ? 'Linked comment' : undefined}>
    {orphan && <p className="community-muted focus-visible:outline focus-visible:outline-2" tabIndex={-1} data-parent-search-status>Reply to an earlier comment{parentLoaded ? <> · <button type="button" className="min-h-11 font-semibold underline" onClick={() => {
      const parent = document.getElementById(`comment-${comment.parentCommentId}`);
      if (parent) revealCommunityComment(parent);
    }}>Go to parent comment</button></> : onLookForParent ? <> · <button type="button" className="min-h-11 font-semibold underline aria-disabled:opacity-60" data-seek-parent-comment={comment.parentCommentId} data-parent-search-origin={comment.id} aria-disabled={loadingEarlier || undefined} aria-busy={loadingEarlier || undefined} onClick={event => {
      if (!loadingEarlier) onLookForParent(event.detail === 0 ? event.currentTarget : undefined);
    }}>{loadingEarlier ? 'Looking for the parent comment…' : 'Look for the parent comment'}</button></> : hasMore ? ' · Load more to find the full thread.' : ' · The parent comment is not available.'}</p>}
    {showContent ? <><CommunityAuthor author={comment.author} date={comment.createdAt ?? ''} />{!active && <p className="community-moderation-preview">Removed comment · visible to moderators only</p>}<p dir="auto" className="community-post-body [unicode-bidi:plaintext]">{commentText || "Comment text unavailable."}</p></> : <p className="community-tombstone">{comment.status === 'DELETED' ? 'This comment was deleted by its author.' : comment.status === 'REMOVED' ? 'This comment was removed by moderation.' : 'This comment is unavailable.'}</p>}
    <div className="community-comment-actions">{active && <><button aria-label={commentLiked ? 'Unlike comment' : 'Like comment'} aria-pressed={commentLiked} aria-describedby={error && !action ? `${likeCountId} ${likeErrorId}` : likeCountId} disabled={isOwnComment} aria-disabled={pending || undefined} aria-busy={pending && pendingLike.current || undefined} className="aria-disabled:cursor-wait aria-disabled:opacity-60" onClick={like}><Heart size={14} fill={commentLiked ? 'currentColor' : 'none'} aria-hidden="true" />{formattedLikes ?? '—'}</button><span id={likeCountId} className="sr-only">{formattedLikes === null ? 'Like count unavailable' : `${formattedLikes} ${likes === 1 ? 'like' : 'likes'}`}</span>{canReply && <button ref={replyButton} aria-label={replyAuthorName ? (reply ? `Hide reply form for ${replyAuthorName}` : user ? `Reply to ${replyAuthorName}` : `Sign in to reply to ${replyAuthorName}`) : (reply ? 'Hide reply form' : user ? 'Reply to this comment' : 'Sign in to reply')} aria-expanded={reply} disabled={pending} aria-disabled={replyPending || undefined} className="aria-disabled:cursor-wait aria-disabled:opacity-60" onClick={openReply}>{reply ? "Hide reply form" : "Reply"}</button>}{comment.canEdit && <button disabled={pending} onClick={() => setAction('DELETE')}>Delete</button>}{!isOwnComment && <button aria-label={replyAuthorName ? `Report comment by ${replyAuthorName}` : 'Report comment'} onClick={() => { if (requireAuth()) setReport(true); }}>Report</button>}</>}{comment.canModerate && (active || comment.status === 'REMOVED') && <button disabled={pending} onClick={() => setAction(active ? 'REMOVE' : 'RESTORE')}>{active ? 'Remove' : 'Restore'}</button>}</div>
    {error && !action && <p id={likeErrorId} dir="auto" className="community-error [overflow-wrap:anywhere]" role="alert">{error}</p>}
    {(!reply || !canReply) && ownReplyRecovery && <p role="status" className="community-muted">
      {canReply ? 'WordWeft couldn’t confirm whether your reply posted. Open Reply to check without resending.'
        : 'WordWeft couldn’t confirm whether your reply posted. The check is unavailable while replies are closed.'}
    </p>}
    {!reply && !ownReplyRecovery && !!ownDraft.trim() && <div>
      <p role="status" className="community-muted">Unsent reply kept on this page.</p>
      <button type="button" className="community-button min-h-11" onClick={event => {
        onReplyDraftChange(comment.id, { text: '' });
        if (event.detail === 0) focusReplyButton();
      }}>Discard unsent reply</button>
    </div>}{reply && canReply && <div ref={replyComposer}><CommentForm key={user?.id || "guest"} replyDraft={ownDraft} onReplyDraftChange={text => onReplyDraftChange(comment.id, { text })} initialRecovery={ownReplyRecovery} onRecoveryChange={recovery => onReplyDraftChange(comment.id, { recovery })} postId={post.id} knownCommentIds={knownCommentIds} parentId={communityReplyTargetId(comment)} threadRootId={comment.parentCommentId || undefined} replyAuthor={replyAuthorName} onAdded={added => onAdded(added, replyAuthorName)} onCancel={closeReply} onPendingChange={pending => onReplyDraftChange(comment.id, { pending })} /></div>}
    <ReportModal isOpen={report} onClose={() => setReport(false)} targetType="COMMUNITY_COMMENT" targetId={comment.id} targetTitle={replyAuthorName ? `Comment by ${replyAuthorName}` : 'Community comment'} targetExcerpt={active && showContent && commentText.trim() ? readerPassageExcerpt(commentText.replace(/\s+/gu, ' ').trim(), 150) : undefined} />
    {action && <CommunityModal title={`${action === 'DELETE' ? 'Delete' : action === 'REMOVE' ? 'Remove' : 'Restore'} this comment?`} onClose={dismissAction} busy={pending}><form className="community-dialog-body" onSubmit={confirm}>{commentText && <blockquote className="border-s-2 border-accent ps-3 whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]" dir="auto">{readerPassageExcerpt(commentText, 240)}</blockquote>}<p>{action === 'DELETE' ? 'The comment text will be deleted. Replies remain in the conversation.' : action === 'REMOVE' ? 'Readers will no longer see this comment. Moderators can still review it.' : 'Readers will be able to see this comment again.'}</p>{action !== 'DELETE' && <><label className="community-field">Reason<textarea dir="auto" value={reason} readOnly={pending} aria-describedby={[pending && pendingReasonId, reasonPasteExcess > 0 && reasonPasteId].filter(Boolean).join(' ') || undefined} maxLength={COMMENT_MODERATION_REASON_LENGTH} required={action === 'REMOVE'} aria-keyshortcuts={reasonPasteExcess > 0 ? 'Escape' : undefined} onKeyDown={event => {
      if (!reasonPasteExcess || event.key !== 'Escape' || event.defaultPrevented
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setReasonPasteExcess(0);
    }} onChange={event => { setReason(event.target.value); setReasonPasteExcess(0); }} onPaste={event => {
      const field = event.currentTarget;
      const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      const selectionLength = field.selectionEnd - field.selectionStart;
      const excess = field.value.length - selectionLength + text.length - COMMENT_MODERATION_REASON_LENGTH;
      if (excess <= 0) return;
      event.preventDefault();
      setReasonPasteExcess(excess);
      const panel = field.closest<HTMLElement>('.community-modal');
      if (panel) {
        const heading = panel.querySelector('.community-modal-header');
        revealPlanningFieldFeedback(field, reasonPasteId, {
          element: panel,
          stickyStart: heading && getComputedStyle(heading).position === 'sticky' ? '.community-modal-header' : undefined,
        });
      }
    }} /></label>{reasonPasteExcess > 0 && <p id={reasonPasteId} role="status" className="community-field-error">Nothing was pasted. Shorten the copied text by {reasonPasteExcess.toLocaleString()} {reasonPasteExcess === 1 ? 'character' : 'characters'}. Press Escape to clear this warning without closing.</p>}{pending && <small id={pendingReasonId} role="status">Sending this reason. You can edit it again if the request fails.</small>}</>}{actionError && <p ref={actionFeedback} id={actionErrorId} tabIndex={-1} dir="auto" className="community-error [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2" role="alert">{actionError}</p>}<div className="community-dialog-actions"><button type="button" disabled={pending} className="community-button" onClick={dismissAction}>Cancel</button><button className="community-button primary aria-disabled:cursor-wait aria-disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" disabled={action === 'REMOVE' && !reason.trim()} aria-disabled={pending || undefined} aria-busy={pending || undefined} aria-describedby={actionError ? actionErrorId : undefined}>{pending ? 'Saving…' : actionError ? (action === 'DELETE' ? 'Retry deletion' : action === 'REMOVE' ? 'Retry removal' : 'Retry restoration') : action === 'DELETE' ? 'Delete comment' : action === 'REMOVE' ? 'Remove comment' : 'Restore comment'}</button></div></form></CommunityModal>}
  </article>;
};
const atLinkedCommentEntry = (active: Element | null) => !active || active === document.body || active.id === 'main-content'
  || active.matches('.community-post-page article h1, .community-post-page button.community-warning-toggle[aria-expanded="true"]');

export const CommunityComments: React.FC<{ post: CommunityPost; onCountChange: (delta: number) => void; hiddenReplyDrafts?: Map<string, string>; onPostingStatusChecked: (locked: boolean) => void }> = ({ post, onCountChange, hiddenReplyDrafts, onPostingStatusChecked }) => {
  const rawLock: unknown = post.locked;
  const postLocked = rawLock === true || rawLock === 'true';
  const postingStatusUnknown = !postLocked && rawLock !== false && rawLock !== 'false';
  const { user } = useCommunitySession();
  const postingCheck = useRef<AbortController | null>(null);
  const postingCheckOrigin = useRef<HTMLButtonElement | null>(null);
  const [postingCheckState, setPostingCheckState] = useState<'idle' | 'checking' | 'unconfirmed'>('idle');
  useEffect(() => () => {
    postingCheck.current?.abort();
    postingCheck.current = null;
    postingCheckOrigin.current = null;
  }, [post.id, user?.id]);
  const retryPostingStatus = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (postingCheck.current || !postingStatusUnknown) return;
    const controller = new AbortController();
    postingCheck.current = controller;
    postingCheckOrigin.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
    setPostingCheckState('checking');
    try {
      const latest = await api.getPost(post.id, controller.signal);
      if (controller.signal.aborted) return;
      const lock: unknown = latest?.locked;
      const locked = lock === true || lock === 'true';
      if (latest?.id !== post.id || latest.status !== 'ACTIVE' || (!locked && lock !== false && lock !== 'false')) {
        throw new Error('Commenting status could not be verified.');
      }
      onPostingStatusChecked(locked);
      setPostingCheckState('idle');
    } catch {
      if (!controller.signal.aborted) {
        postingCheckOrigin.current = null;
        setPostingCheckState('unconfirmed');
      }
    } finally {
      if (postingCheck.current === controller) postingCheck.current = null;
    }
  };
  const firstVisitId = readHistoryState().wordWeftEntryId;
  const discussionDraftKey = user?.id && firstVisitId ? JSON.stringify([firstVisitId, user.id, post.id]) : null;
  const [comments, setComments] = useState<CommunityComment[]>([]);
  // A reply can move from a standalone card into a newly loaded thread.
  // Keep its draft by comment ID, not by the card instance React remounts.
  const replyDraftScope = JSON.stringify([post.id, user?.id]);
  const currentReplyDraftScope = useRef(replyDraftScope);
  currentReplyDraftScope.current = replyDraftScope;
  const [replyDrafts, setReplyDrafts] = useState<{ scope: string; items: Map<string, ReplyDraftSession> } | null>(() => {
    if (!hiddenReplyDrafts?.size || !user?.id) return null;
    return { scope: replyDraftScope, items: new Map<string, ReplyDraftSession>(Array.from(hiddenReplyDrafts, ([id, text]): [string, ReplyDraftSession] => [id, { text }])) };
  });
  const visibleReplyDrafts = replyDrafts?.scope === replyDraftScope ? replyDrafts.items : null;
  useLayoutEffect(() => {
    if (!hiddenReplyDrafts || !user?.id) return;
    hiddenReplyDrafts.clear();
    // Pending and unconfirmed sends must not come back as text ready to submit again.
    if (visibleReplyDrafts) for (const [id, draft] of visibleReplyDrafts) {
      if (draft.text?.trim() && !draft.pending && !draft.recovery) hiddenReplyDrafts.set(id, draft.text);
    }
  }, [hiddenReplyDrafts, user?.id, visibleReplyDrafts]);
  const updateReplyDraft = (id: string, patch: ReplyDraftSession) => {
    if (currentReplyDraftScope.current !== replyDraftScope) return;
    setReplyDrafts(previous => {
      const items = new Map(previous?.scope === replyDraftScope ? previous.items : undefined);
      const updated = { ...items.get(id), ...patch };
      if (updated.text || updated.recovery || updated.pending) items.set(id, updated);
      else items.delete(id);
      return { scope: replyDraftScope, items };
    });
  };
  const [postedComment, setPostedComment] = useState<{ id: string; viewerId?: string; replyToName?: string } | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [keepingVisibleComments, setKeepingVisibleComments] = useState(false);
  const retryVisibleComments = useRef<{ postId: string; viewerId?: string } | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [incompleteComments, setIncompleteComments] = useState(false);
  const [partialRetryFailed, setPartialRetryFailed] = useState(false);
  const [partialRetrySucceeded, setPartialRetrySucceeded] = useState(false);
  const partialRetryTrigger = useRef<HTMLButtonElement | null>(null);
  const partialRetryButton = useRef<HTMLButtonElement>(null);
  const partialRetryReceipt = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const button = partialRetryButton.current;
    if (button && ((loading && keepingVisibleComments) || partialRetryFailed)) {
      revealPlanningFieldFeedback(button, 'community-partial-comments');
    }
  }, [loading, keepingVisibleComments, partialRetryFailed]);
  const [commentPageNotice, setCommentPageNotice] = useState('');
  const generation = useRef(0);
  const loadedCursors = useRef(new Set<string>());
  const initialRead = useRef<{ postId: string; viewerId?: string; added: Map<string, CommunityComment> } | null>(null);
  useEffect(() => {
    const controller = new AbortController(); generation.current += 1;
    const request = { postId: post.id, viewerId: user?.id, added: new Map<string, CommunityComment>() };
    initialRead.current = request;
    const keep = retryVisibleComments.current?.postId === post.id && retryVisibleComments.current.viewerId === user?.id;
    const returningAuthor = keep ? null : readCommentAuthorReturn(post.id, user?.id);
    const returnPages = returningAuthor && Number.isSafeInteger(returningAuthor.extraPages)
      ? Math.max(0, Math.min(MAX_COMMENT_AUTHOR_RETURN_PAGES, returningAuthor.extraPages)) : 0;
    const priorPageCount = keep ? loadedCursors.current.size : returnPages;
    retryVisibleComments.current = null;
    setKeepingVisibleComments(keep);
    setLoading(true); setError(''); setPartialRetryFailed(false); setPartialRetrySucceeded(false);
    if (!keep) partialRetryTrigger.current = null;
    if (!keep) { loadedCursors.current.clear(); setComments([]); setCursor(null); setIncompleteComments(false); }
    setMore(false); setCommentPageNotice('');
    const reload = async () => {
      const refreshedCursors = new Set<string>();
      let next: string | null = null;
      let refreshed: CommunityComment[] = [];
      let incomplete = false;
      let repeated = false;
      for (let index = 0; index <= priorPageCount; index += 1) {
        let page: Awaited<ReturnType<typeof api.getComments>>;
        try {
          page = await api.getComments(post.id, next ?? undefined, controller.signal);
          if (controller.signal.aborted) return;
          if (!Array.isArray(page?.items)) throw new Error('WordWeft couldn’t read the comments. Try loading them again.');
        } catch (failure) {
          if (controller.signal.aborted) return;
          if (!returningAuthor || index === 0) throw failure;
          // Still show the comments we could reload. More comments can retry the exact unread page.
          setCommentPageNotice('Couldn’t restore the comment you left. You can load more comments to try again.');
          break;
        }
        const readable = page.items.filter(comment => readableComment(comment, post.id));
        incomplete ||= readable.length !== page.items.length;
        refreshed = mergeById(refreshed, readable);
        if (next) refreshedCursors.add(next);
        next = typeof page.nextCursor === 'string' && page.nextCursor.trim() ? page.nextCursor : null;
        if (!next) break;
        if (refreshedCursors.has(next)) { next = null; repeated = true; break; }
        if (returningAuthor && readable.some(comment => `comment-${comment.id}` === returningAuthor.cardId)) break;
      }
      // Replace the visible window only after its pages have all answered.
      loadedCursors.current = refreshedCursors;
      setIncompleteComments(incomplete);
      setPartialRetrySucceeded(keep && !incomplete && !repeated);
      const fresh = mergeById(refreshed, [...request.added.values()]);
      setComments(previous => keep && incomplete ? mergeById(previous, fresh) : fresh);
      setCursor(next);
      if (repeated) setCommentPageNotice('WordWeft couldn’t confirm another page. The comments loaded so far are still here.');
    };
    void reload().catch(err => {
      if (controller.signal.aborted) return;
      if (keep) setPartialRetryFailed(true);
      else setError(communityError(err));
    }).finally(() => {
      if (initialRead.current === request) initialRead.current = null;
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => {
      controller.abort();
      if (initialRead.current === request) initialRead.current = null;
    };
  }, [post.id, retry, user?.id]);
  useEffect(() => {
    if (loading) return;
    const trigger = partialRetryTrigger.current;
    partialRetryTrigger.current = null;
    const receipt = partialRetryReceipt.current;
    if (!partialRetrySucceeded || !trigger || !receipt ||
      (document.activeElement !== trigger && document.activeElement !== document.body)) return;
    receipt.focus({ preventScroll: true });
    const bounds = receipt.getBoundingClientRect();
    if (bounds.top < 96 || bounds.bottom > (window.visualViewport?.height ?? window.innerHeight) - 68) {
      receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [loading, partialRetrySucceeded]);
  const pagedFocus = useRef<{ trigger: HTMLButtonElement; ids: string[]; failed: boolean } | null>(null);
  const loadMore = async (keyboardTrigger?: HTMLButtonElement, retrying = false) => {
    if (!cursor || more || loading) return;
    const current = generation.current;
    const known = new Set(comments.map(comment => comment.id));
    setMore(true); setCommentPageNotice(''); if (!retrying) setError('');
    try {
      const page = await api.getComments(post.id, cursor);
      if (current !== generation.current) return;
      if (!Array.isArray(page?.items)) throw new Error('WordWeft couldn’t read the comments. Try loading them again.');
      const readable = page.items.filter(comment => readableComment(comment, post.id));
      const incompletePage = readable.length !== page.items.length;
      const newIds = readable.filter(comment => !known.has(comment.id)).map(comment => comment.id);
      const nextCursor = typeof page.nextCursor === 'string' && page.nextCursor.trim() ? page.nextCursor : null;
      if (incompletePage && !nextCursor && !newIds.length) {
        // An unreadable response doesn't establish the end of the discussion.
        // Keep the current cursor so retry only reloads the requested page.
        throw new Error('The last page of comments couldn’t be checked. The comments already here haven’t changed.');
      }
      if (incompletePage) setIncompleteComments(true);
      const cycled = nextCursor !== null && (nextCursor === cursor || loadedCursors.current.has(nextCursor));
      if (!newIds.length && cycled) {
        // Preserve the requested cursor so Retry can check this page again.
        throw new Error('The next page didn’t load. The comments already here haven’t changed.');
      }
      if (keyboardTrigger) pagedFocus.current = { trigger: keyboardTrigger, ids: newIds, failed: false };
      loadedCursors.current.add(cursor);
      setComments(previous => mergeById(previous, readable));
      setCursor(cycled ? null : nextCursor);
      if (cycled) setCommentPageNotice('WordWeft couldn’t confirm another page. The comments loaded so far are still here.');
      if (!newIds.length && !nextCursor) setCommentPageNotice('No additional readable comments on the last page.');
      setError('');
    } catch (err) {
      if (current === generation.current) {
        if (keyboardTrigger) pagedFocus.current = { trigger: keyboardTrigger, ids: [], failed: true };
        setError(communityError(err));
      }
    } finally { if (current === generation.current) setMore(false); }
  };
  const added = (comment: CommunityComment, replyToName?: string) => {
    setPostedComment({ id: comment.id, viewerId: user?.id, replyToName });
    const request = initialRead.current;
    if (request && request.postId === post.id && request.viewerId === user?.id) request.added.set(comment.id, comment);
    const delta = commentVisibilityDelta(comments.find(item => item.id === comment.id), comment);
    setComments(previous => mergeById(previous, [comment]));
    if (delta) onCountChange(delta);
  };
  const update = (comment: CommunityComment) => {
    const previousComment = comments.find(item => item.id === comment.id);
    const delta = previousComment ? commentVisibilityDelta(previousComment, comment) : 0;
    setComments(previous => previous.map(item => item.id === comment.id ? comment : item));
    if (delta) onCountChange(delta);
  };
  const [linkedId, setLinkedId] = useState(readLinkedComment);
  const [commentLinkInvalid, setCommentLinkInvalid] = useState(malformedCommentFragment);
  const commentSection = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const trigger = postingCheckOrigin.current;
    if (!trigger || postingStatusUnknown) return;
    postingCheckOrigin.current = null;
    if (document.activeElement !== trigger && document.activeElement !== document.body) return;
    const heading = commentSection.current?.querySelector<HTMLElement>('#community-conversation');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [postingStatusUnknown]);
  const rememberAuthorReturn = (event: React.MouseEvent<HTMLElement>) => {
    if (event.detail !== 0 || event.button !== 0 || event.defaultPrevented || event.altKey || event.ctrlKey
        || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a.community-author-name[href^="/author/"]');
    const card = link?.closest<HTMLElement>('article.community-comment');
    const entryId = readHistoryState().wordWeftEntryId;
    if (!link || !card?.id || !entryId || document.activeElement !== link) return;
    updateHistoryState({ wordWeftCommunityCommentAuthorReturn: {
      entryId, postId: post.id, viewerId: user?.id ?? null, url: window.location.href,
      cardId: card.id, href: link.getAttribute('href'), extraPages: Math.min(MAX_COMMENT_AUTHOR_RETURN_PAGES, loadedCursors.current.size),
    } });
    flushHistoryState();
  };
  const authorReturnTarget = () => {
    const saved = readCommentAuthorReturn(post.id, user?.id);
    if (!saved) return null;
    const card = document.getElementById(saved.cardId);
    const target = card?.querySelector<HTMLAnchorElement>('a.community-author-name');
    return target && commentSection.current?.contains(target) && target.getAttribute('href') === saved.href ? target : null;
  };
  useLayoutEffect(() => {
    if (loading || !authorReturnTarget()) return;
    const frame = requestAnimationFrame(() => {
      const target = authorReturnTarget();
      const active = document.activeElement;
      if (!target) return;
      updateHistoryState({ wordWeftCommunityCommentAuthorReturn: undefined });
      if (!atLinkedCommentEntry(active)) return;
      target.focus({ preventScroll: true });
      const box = target.getBoundingClientRect();
      if (!target.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [comments, loading, post.id, user?.id]);
  const firstRetryFocus = useRef<{ trigger: HTMLButtonElement; postId: string; userId?: string; linkedId: string | null } | null>(null);
  useEffect(() => {
    const request = firstRetryFocus.current;
    if (!request) return;
    if (request.postId !== post.id || request.userId !== user?.id) {
      firstRetryFocus.current = null;
      return;
    }
    if (loading) return;
    firstRetryFocus.current = null;
    if (document.activeElement !== request.trigger && document.activeElement !== document.body) return;
    const linked = !error && request.linkedId && request.linkedId === readLinkedComment()
      ? document.getElementById(`comment-${request.linkedId}`) : null;
    if (linked && commentSection.current?.contains(linked)) {
      // The keyboard retry specifically recovered this linked destination.
      lastFocusedLink.current = request.linkedId;
      revealCommunityComment(linked);
      return;
    }
    const target = commentSection.current?.querySelector<HTMLElement>(error ? ':scope > .community-error button' : '#community-conversation');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [error, loading, post.id, user?.id]);

  const lastFocusedLink = useRef<string | null>(null);
  const announcedMissingLink = useRef<string | null>(null);
  const linkedCommentStatus = useRef<HTMLParagraphElement>(null);
  const [deferredLinkedComment, setDeferredLinkedComment] = useState<string | null>(null);
  useEffect(() => {
    const update = () => { setLinkedId(readLinkedComment()); setCommentLinkInvalid(malformedCommentFragment()); };
    window.addEventListener('hashchange', update);
    window.addEventListener(COMMUNITY_CONVERSATION_FRAGMENT_REPLACED, update);
    window.addEventListener('wordweft:navigate', update);
    window.addEventListener('popstate', update);
    return () => {
      window.removeEventListener('hashchange', update);
      window.removeEventListener(COMMUNITY_CONVERSATION_FRAGMENT_REPLACED, update);
      window.removeEventListener('wordweft:navigate', update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  const linkedComment = comments.find(comment => comment.id === linkedId && comment.postId === post.id);
  useEffect(() => { lastFocusedLink.current = null; announcedMissingLink.current = null; setDeferredLinkedComment(null); }, [linkedId, post.id]);
  useEffect(() => {
    if (!linkedId) return;
    if (loading || more || !linkedComment || lastFocusedLink.current === linkedId) return;
    const target = document.getElementById(`comment-${linkedComment.id}`);
    if (!target || !commentSection.current?.contains(target)) return;
    lastFocusedLink.current = linkedId;
    if (authorReturnTarget()) return;
    const active = document.activeElement;
    const specificallyRequested = !!active && commentSection.current.contains(active)
      && (active.matches('[data-seek-linked-comment]')
        || active instanceof HTMLAnchorElement && active.hash === window.location.hash);
    if (!atLinkedCommentEntry(active) && !specificallyRequested) {
      setDeferredLinkedComment(linkedId);
      return;
    }
    revealCommunityComment(target);
  }, [linkedId, linkedComment, loading, more]);
  useEffect(() => {
    if (!linkedId || linkedComment || loading || more || error || announcedMissingLink.current === linkedId) return;
    const status = linkedCommentStatus.current;
    if (!status) return;
    announcedMissingLink.current = linkedId;
    if (!atLinkedCommentEntry(document.activeElement)) return;
    status.focus({ preventScroll: true });
    status.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [linkedId, linkedComment, loading, more, error]);
  useEffect(() => {
    const pending = pagedFocus.current;
    if (!pending || more) return;
    pagedFocus.current = null;
    if (document.activeElement !== pending.trigger && document.activeElement !== document.body) return;
    const section = commentSection.current;
    const first = pending.ids.map(id => document.getElementById(`comment-${id}`)).find(node => node && section?.contains(node));
    const seekingLinked = pending.trigger.hasAttribute('data-seek-linked-comment');
    const linkedRecovery = cursor ? section?.querySelector<HTMLElement>('[data-seek-linked-comment]') : linkedCommentStatus.current;
    const parentId = pending.trigger.dataset.seekParentComment;
    const parentOriginId = pending.trigger.dataset.parentSearchOrigin;
    const requestedParent = parentId ? document.getElementById(`comment-${parentId}`) : null;
    const parentOrigin = parentOriginId ? document.getElementById(`comment-${parentOriginId}`) : null;
    if (!pending.failed && requestedParent && section?.contains(requestedParent)) {
      revealCommunityComment(requestedParent);
      return;
    }
    const parentRecovery = parentOrigin && section?.contains(parentOrigin)
      ? parentOrigin.querySelector<HTMLElement>(cursor ? '[data-seek-parent-comment]' : '[data-parent-search-status]') : null;
    const target = pending.failed ? section?.querySelector<HTMLElement>(':scope > .community-error button')
        : parentId ? parentRecovery ?? section?.querySelector<HTMLElement>('#community-conversation')
        : seekingLinked && !linkedComment ? linkedRecovery
        : first ?? (!cursor ? section?.querySelector<HTMLElement>('#community-conversation') : pending.trigger);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  }, [comments, cursor, error, more]);
  const loadedCommentIds = new Set(comments.map(item => item.id));
  const visibleReceipt = postedComment?.viewerId === user?.id && !loading
    ? comments.find(item => item.id === postedComment?.id && item.status === 'ACTIVE')
    : undefined;
  const repliedTo = visibleReceipt?.parentCommentId ? postedComment?.replyToName ?? '' : '';
  const shownActiveCount = comments.filter(comment => comment.status === 'ACTIVE').length;
  const replyCount = readCommunityCount(post.commentCount);
  const knownListShortfall = shownActiveCount > 0 && replyCount !== null && replyCount > shownActiveCount
    && !loading && !more && !cursor && !error;
  const shownCommentLabel = `${shownActiveCount.toLocaleString()} ${shownActiveCount === 1 ? 'comment' : 'comments'} shown`;
  const conversationCount = knownListShortfall ? `${shownCommentLabel} · ${replyCount.toLocaleString()} reported`
    : replyCount !== null && replyCount >= shownActiveCount ? `${replyCount.toLocaleString()} ${replyCount === 1 ? 'comment' : 'comments'}`
    : shownActiveCount ? `${shownCommentLabel} · Total unavailable` : 'Comment count unavailable';
  return <section ref={commentSection} onClickCapture={rememberAuthorReturn} className="community-comments"><header><h2 id="community-conversation" tabIndex={-1} className="scroll-mt-28 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">The conversation</h2><span>{conversationCount}</span></header>{post.status !== 'ACTIVE' ? <p className="community-locked-note">This removed discussion is read-only while moderators review it.</p> : postLocked ? <p className="community-locked-note">This discussion is locked. You can still read the conversation.</p>
      : postingStatusUnknown ? <div className="community-locked-note">
        <p role="status">{postingCheckState === 'checking' ? 'Checking whether this discussion accepts comments…'
          : postingCheckState === 'unconfirmed' ? 'Commenting is still unconfirmed. You can keep reading or check again.'
          : 'WordWeft couldn’t confirm whether this discussion accepts comments. You can still read the conversation.'}</p>
        <button type="button" className="community-button min-h-11" aria-disabled={postingCheckState === 'checking' || undefined}
          aria-busy={postingCheckState === 'checking' || undefined} onClick={retryPostingStatus}>{postingCheckState === 'checking' ? 'Checking commenting status…' : 'Check commenting status'}</button>
      </div> : <CommentForm key={JSON.stringify([post.id, user?.id, firstVisitId])} postId={post.id} knownCommentIds={loadedCommentIds} onAdded={added}
      replyDraft={discussionDraftKey ? discussionDrafts.get(discussionDraftKey) : undefined}
      onReplyDraftChange={(text, canRestore) => writeDiscussionDraft(discussionDraftKey, canRestore === false ? '' : text)}
      onPendingChange={pending => { if (pending) writeDiscussionDraft(discussionDraftKey, ''); }} />}
    <p role="status" className={visibleReceipt ? 'community-muted mt-2' : 'sr-only'}>{visibleReceipt ? (visibleReceipt.parentCommentId ? repliedTo ? <>Reply to <bdi dir="auto">{repliedTo}</bdi> posted.</> : 'Reply posted.' : 'Comment posted.') : ''}</p>
    {visibleReceipt && <a className="community-button min-h-11" href={`#comment-${encodeURIComponent(visibleReceipt.id)}`}>{visibleReceipt.parentCommentId ? "View your reply" : "View your comment"}</a>}
    {linkedComment && deferredLinkedComment === linkedComment.id && <div className="community-locked-note">
      <p role="status">The linked comment is ready.</p>
      <button type="button" className="community-button min-h-11" onClick={() => {
        const target = document.getElementById(`comment-${linkedComment.id}`);
        if (!target || !commentSection.current?.contains(target)) return;
        setDeferredLinkedComment(null);
        revealCommunityComment(target);
      }}>Go to linked comment</button>
    </div>}
    {commentLinkInvalid && !loading && <p role="status" className="community-muted">This comment link couldn’t be read. You can still browse the conversation below.</p>}
    {linkedId && !loading && !error && !linkedComment && <p ref={linkedCommentStatus} tabIndex={-1} className="community-locked-note focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status">
      {cursor ? <>The linked comment may be further down. <button type="button" className="community-button min-h-11 aria-disabled:cursor-wait" data-seek-linked-comment aria-disabled={more || undefined} aria-busy={more || undefined} onClick={event => void loadMore(event.detail === 0 ? event.currentTarget : undefined)}>{more ? 'Looking for the linked comment…' : 'Keep looking for the linked comment'}</button></> : incompleteComments ? 'Some comments couldn’t be shown, so WordWeft couldn’t confirm whether the linked comment is here.' : 'The linked comment is not available in this discussion.'}
    </p>}
    {loading && !keepingVisibleComments ? <CommunityLoading /> : groupComments(comments).map(group => <div className="community-comment-thread" key={group.root.id}><CommentItem comment={group.root} replyDraft={visibleReplyDrafts?.get(group.root.id)} onReplyDraftChange={updateReplyDraft} linked={group.root === linkedComment} post={post} knownCommentIds={loadedCommentIds} onUpdate={update} onAdded={added} orphan={group.orphan} parentLoaded={!!group.root.parentCommentId && loadedCommentIds.has(group.root.parentCommentId)} hasMore={!!cursor} loadingEarlier={more} onLookForParent={group.orphan && cursor && !error ? loadMore : undefined} />{group.replies.length > 0 && <div className="community-replies">{group.replies.map(comment => <CommentItem key={comment.id} comment={comment} replyDraft={visibleReplyDrafts?.get(comment.id)} onReplyDraftChange={updateReplyDraft} linked={comment === linkedComment} post={post} knownCommentIds={loadedCommentIds} onUpdate={update} onAdded={added} orphan={comment.parentCommentId !== group.root.id} parentLoaded={!!comment.parentCommentId && loadedCommentIds.has(comment.parentCommentId)} />)}</div>}</div>)}
    {commentPageNotice && <p role="status" className="community-muted">{commentPageNotice}</p>}
    {partialRetrySucceeded && !incompleteComments && <p ref={partialRetryReceipt} tabIndex={-1} role="status" className="community-muted mt-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Comments refreshed.</p>}
    {incompleteComments && <div className="community-muted">
      <p id="community-partial-comments" role="status">{loading ? 'Retrying missing comments. The comments already shown are still here.' : more ? 'Wait for the next page to finish before retrying missing comments.' : partialRetryFailed ? 'Couldn’t reload missing comments. The comments already shown are still here.' : 'Some comments couldn’t be shown.'}</p>
      <button type="button" ref={partialRetryButton} className="community-button min-h-11 aria-disabled:cursor-wait" aria-disabled={loading || more || undefined} aria-describedby="community-partial-comments" onClick={event => {
        if (loading || more) return;
        partialRetryTrigger.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
        retryVisibleComments.current = { postId: post.id, viewerId: user?.id };
        setRetry(value => value + 1);
      }}>Retry missing comments</button>
    </div>}
    {!loading && !comments.length && !cursor && !error && !incompleteComments && (
      replyCount !== null && replyCount > 0
        ? <CommunityEmpty title="Existing comments couldn’t be shown.">The discussion still has a comment count, but the comments didn’t load.<button type="button" className="community-button min-h-11" onClick={event => {
          if (event.detail === 0) firstRetryFocus.current = { trigger: event.currentTarget, postId: post.id, userId: user?.id, linkedId: readLinkedComment() };
          setRetry(value => value + 1);
        }}>Reload comments</button></CommunityEmpty>
        : post.status !== 'ACTIVE' || postLocked || postingStatusUnknown
          ? <p className="community-muted">No comments have been posted.</p>
          : <CommunityEmpty title="The conversation starts here.">Leave the first thoughtful response.</CommunityEmpty>
    )}
    {error && <CommunityError message={error} retryLabel={cursor ? "Retry more comments" : undefined} retryPending={!!cursor && more} onRetry={event => {
      if (cursor) {
        const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined;
        void loadMore(trigger, true);
        return;
      }
      if (event.detail === 0 && document.activeElement === event.currentTarget) {
        firstRetryFocus.current = { trigger: event.currentTarget, postId: post.id, userId: user?.id, linkedId: readLinkedComment() };
      }
      setRetry(value => value + 1);
    }} />}{cursor && !error && <button type="button" className="community-button community-load-more" aria-disabled={more || loading || undefined} aria-busy={more || undefined} onClick={event => {
      void loadMore(event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined);
    }}>{more ? 'Loading…' : 'More comments'}</button>}
  </section>;
};
