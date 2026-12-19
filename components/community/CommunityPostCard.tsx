import { revealPlanningFieldFeedback } from '../../utils/planningTools';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../../utils/historyEntryState';
import { isCurrentHistoryTraversal, revealNavigationResultLabel } from '../../utils/navigation';
import { manuscriptPlainText } from '../../utils/manuscriptText';
import { readerPassageExcerpt } from '../../utils/readingTools';
import { releaseRatingLabel } from '../../utils/publishing';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Heart, Bookmark, MessageCircle, MoreHorizontal, Pin, LockKeyhole, BookOpen, ArrowUpRight, ShieldAlert, Share2, Check } from 'lucide-react';
import * as api from '../../api/community';
import type { CommunityPost, PostModerationAction } from '../../types/community';
import { COMMUNITY_CONVERSATION_FRAGMENT_REPLACED, readCommunityCount, communityVisibleWarnings, canShowCommunityContent, communityError, optimisticReaction, POST_LABELS, WARNING_LABELS } from '../../utils/community';
import { ReportModal } from '../ReportModal';
import { CommunityAuthor, CommunityModal, useCommunitySession } from './CommunityShared';
import { CommunityComposer } from './CommunityComposer';
import { ResilientImage } from '../ResilientImage';
import { bookPath, chapterPath } from '../../seo/metadata.mjs';

const pollPercentage = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });
const postActionLabels: Record<PostModerationAction | 'DELETE', string> = {
  DELETE: 'Delete post', PIN: 'Pin post', UNPIN: 'Unpin post', LOCK: 'Lock discussion',
  UNLOCK: 'Unlock discussion', REMOVE: 'Remove post', RESTORE: 'Restore post',
};
const communityCardLabel = (value: unknown) => typeof value === 'string'
  ? (/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(value) ? manuscriptPlainText(value.replaceAll('<', '&lt;')) : value.trim())
  : '';

const pollCountLabel = (value: number) => `${value.toLocaleString()} ${value === 1 ? 'vote' : 'votes'}`;

type ShareResultOrigin = { trigger: HTMLButtonElement; scrollY: number; focused: Element | null };

function revealShareResult(element: HTMLElement, origin: ShareResultOrigin, container?: HTMLElement | null) {
  const active = document.activeElement;
  if (!origin.trigger.isConnected || Math.abs(window.scrollY - origin.scrollY) > 12 ||
      (active !== origin.trigger && active !== origin.focused && active !== document.body)) return;
  const viewport = window.visualViewport;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const header = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect();
  const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
  const top = Math.max(viewportTop, header?.height ? header.bottom : viewportTop) + 8;
  const bottom = Math.min(viewportBottom, dock?.height ? dock.top : viewportBottom) - 8;
  if (top >= bottom) return;
  const group = container?.getBoundingClientRect();
  const bounds = group && group.height <= bottom - top ? group : element.getBoundingClientRect();
  const offset = bounds.top < top ? bounds.top - top : bounds.bottom > bottom ? bounds.bottom - bottom : 0;
  if (offset) window.scrollBy({ top: offset, behavior: 'instant' });
  return window.scrollY;
}

export const communityWarningKey = (warnings: unknown) => JSON.stringify([...new Set(communityVisibleWarnings(warnings))].sort());

export const CommunityPostCard: React.FC<{ post: CommunityPost; onUpdate: (post: CommunityPost, reactionCommentCount?: number) => void; onDelete: (id: string) => void; onConfirmedModerationRemoval?: (id: string, keyboard: boolean) => void; onConfirmedUnsave?: (id: string, keyboardTrigger?: HTMLButtonElement) => void; detail?: boolean; onWarningRevealChange?: (revealed: boolean, keyboard: boolean) => void }> = ({ post, onUpdate, onDelete, onConfirmedModerationRemoval, onConfirmedUnsave, detail = false, onWarningRevealChange }) => {
  const { user, requireAuth } = useCommunitySession();
  const postLikeTotal = readCommunityCount(post.likeCount);
  const postReplyTotal = readCommunityCount(post.commentCount);
  const attachedChapterId = typeof post.attachment?.chapterId === 'string' && post.attachment.chapterId.trim() ? post.attachment.chapterId.trim() : null;
  const attachedChapterIndex = readCommunityCount(post.attachment?.chapterIndex);
  const storedChapterLabel = communityCardLabel(post.attachment?.chapterTitle);
  const attachedChapterUnavailable = attachedChapterId
    ? post.attachment?.chapterIndex === null && post.attachment?.chapterTitle === null
    : Boolean(storedChapterLabel || attachedChapterIndex !== null);
  const attachedChapterLabel = attachedChapterId && !attachedChapterUnavailable
    ? storedChapterLabel || (attachedChapterIndex !== null ? `Chapter ${(attachedChapterIndex + 1).toLocaleString()}` : null)
    : null;
  const warningKey = communityWarningKey(post.contentWarnings);
  const [revealedWarningKey, setRevealedWarningKey] = useState<string | null>(null);
  const revealed = revealedWarningKey === warningKey;
  useEffect(() => { setRevealedWarningKey(saved => saved === warningKey ? saved : null); }, [warningKey]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const postErrorId = React.useId();
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [action, setAction] = useState<'DELETE' | PostModerationAction | null>(null);
  const [reason, setReason] = useState('');
  const reasonLimit = 1000;
  const [reasonPasteExcess, setReasonPasteExcess] = useState(0);
  const reasonPasteId = React.useId();
  const [actionError, setActionError] = useState('');
  const [discardActionReason, setDiscardActionReason] = useState(false);
  const keepActionReasonButton = useRef<HTMLButtonElement>(null);
  const actionReasonField = useRef<HTMLTextAreaElement>(null);
  const restoringActionReason = useRef(false);
  useLayoutEffect(() => {
    if (discardActionReason) keepActionReasonButton.current?.focus();
    else if (restoringActionReason.current) {
      restoringActionReason.current = false;
      actionReasonField.current?.focus();
    }
  }, [discardActionReason]);
  const dismissAction = () => {
    setAction(null); setActionError(''); setReasonPasteExcess(0); setDiscardActionReason(false); setReason('');
  };
  const keepActionReason = () => {
    restoringActionReason.current = true;
    setDiscardActionReason(false);
  };
  const requestDismissAction = () => {
    if (pending) return;
    if (discardActionReason) keepActionReason();
    else if (action !== 'DELETE' && reason.trim()) setDiscardActionReason(true);
    else dismissAction();
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainer = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuPanel = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState<React.CSSProperties>();
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const applyPosition = (next: React.CSSProperties) => setMenuPosition(previous =>
      previous?.top === next.top && previous?.bottom === next.bottom && previous?.maxHeight === next.maxHeight && previous?.right === next.right ? previous : next);
    const position = () => {
      const panel = menuPanel.current;
      const anchor = menuTrigger.current?.getBoundingClientRect();
      const parent = menuContainer.current?.getBoundingClientRect();
      if (!panel || !anchor || !parent) return;
      const panelWidth = panel.getBoundingClientRect().width;
      const rightEdge = Math.min(innerWidth - 8, Math.max(parent.right, panelWidth + 8));
      const right = parent.right - rightEdge;
      const viewportBottom = (window.visualViewport?.offsetTop ?? 0) + (window.visualViewport?.height ?? innerHeight);
      const topBar = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect();
      const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
      const safeTop = Math.max(8, (topBar?.bottom ?? 0) + 6);
      const safeBottom = Math.min(viewportBottom - 8, dock?.height ? dock.top - 6 : viewportBottom - 8);
      const below = safeBottom - anchor.bottom - 4;
      const above = anchor.top - safeTop - 4;
      if (Math.max(below, above) < 52) {
        applyPosition({ right, top: safeTop - parent.top, bottom: 'auto', maxHeight: Math.max(44, safeBottom - safeTop) });
      } else if (panel.scrollHeight > below && above > below) {
        applyPosition({ right, top: 'auto', bottom: parent.bottom - anchor.top + 4, maxHeight: above });
      } else {
        applyPosition({ right, top: anchor.bottom - parent.top + 4, bottom: 'auto', maxHeight: below });
      }
    };
    position();
    const events = window.visualViewport;
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, { capture: true, passive: true });
    events?.addEventListener('resize', position);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      events?.removeEventListener('resize', position);
    };
  }, [menuOpen, post.canEdit, post.canModerate, post.status]);
  const prepareAction = (next: 'DELETE' | PostModerationAction, event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0 && document.activeElement === event.currentTarget) {
      menuTrigger.current?.focus({ preventScroll: true });
    }
    setMenuOpen(false);
    setReason('');
    setAction(next);
  };
  useEffect(() => {
    if (!menuOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuContainer.current?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [menuOpen]);
  const [shared, setShared] = useState(false);
  const copyReceiptTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyReceiptTimer.current), []);
  const href = `/community/post/${encodeURIComponent(post.id)}`;
  const postLiked = post.liked === true;
  const postSaved = post.saved === true;
  const rawLock: unknown = post.locked;
  const postLocked = rawLock === true || rawLock === 'true';
  const pollVotingUnconfirmed = !postLocked && rawLock !== false && rawLock !== 'false';
  const rawPinned: unknown = post.pinned;
  const postPinned = rawPinned === true || rawPinned === 'true';
  const own = !!user?.id && post.author?.id === user.id;
  const authorName = communityCardLabel(post.author?.name);
  const postTitle = communityCardLabel(post.title);
  const readableBody = typeof post.body === 'string'
    ? (post.body.trim() ? post.body : !post.attachment && post.type === 'UPDATE' ? 'Post text unavailable.' : '')
    : post.body == null && (post.attachment || post.type !== 'UPDATE') ? '' : 'Post text unavailable.';
  const recordedVoteId = typeof post.votedOptionId === 'string' ? post.votedOptionId.trim() : '';
  const malformedVoteId = post.type === 'POLL' && post.votedOptionId != null && !recordedVoteId;
  // The API shares poll results with the author even when the post is read-only.
  const showResults = !!user?.id && (own || !!recordedVoteId);
  const contentWarnings = communityVisibleWarnings(post.contentWarnings);
  const warningLabels = [...new Set(contentWarnings.map(warning => {
    const label = WARNING_LABELS[warning];
    return typeof label === 'string' ? label : 'Content note unavailable';
  }))];
  const hidden = contentWarnings.length > 0 && !revealed;
  const postLikeCountId = React.useId();
  const active = post.status === 'ACTIVE';
  const showContent = canShowCommunityContent(post.status, post.canModerate);
  const warningToggle = useRef<HTMLButtonElement>(null);
  const restoreWarningToggle = useRef(false);
  useLayoutEffect(() => {
    if (!restoreWarningToggle.current) return;
    restoreWarningToggle.current = false;
    const control = warningToggle.current;
    if (!control) return;
    control.focus({ preventScroll: true });
    const bounds = control.getBoundingClientRect();
    const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    // Opening or closing a long warning can move the replacement button out of view.
    if (!control.contains(hit)) control.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [revealed]);
  const setWarningRevealed = (next: boolean, event: React.MouseEvent<HTMLButtonElement>) => {
    restoreWarningToggle.current = event.detail === 0 && document.activeElement === event.currentTarget;
    setRevealedWarningKey(next ? warningKey : null);
    onWarningRevealChange?.(next, restoreWarningToggle.current);
  };
  const [saveNeedsCheck, setSaveNeedsCheck] = useState(false);
  // A row from the Saved feed is not proof that a missing per-card flag means “unsaved”.
  const needsSavedStatusCheck = saveNeedsCheck || (!!user?.id && !!onConfirmedUnsave && typeof post.saved !== 'boolean');
  const [checkingSave, setCheckingSave] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const saveStatusId = React.useId();
  const saveScope = JSON.stringify([user?.id, post.id]);
  const activeSaveScope = useRef(saveScope);
  activeSaveScope.current = saveScope;
  useEffect(() => { setSaveNeedsCheck(false); setSaveStatus(''); }, [saveScope]);
  const checkSaveStatus = async (keyboardTrigger?: HTMLButtonElement) => {
    if (!needsSavedStatusCheck || pending || !requireAuth()) return;
    const reactionCommentCount = postReplyTotal ?? undefined;
    setPending(true); setCheckingSave(true); setSaveStatus('Checking your saved status without changing it…');
    try {
      const updated = await api.getPost(post.id);
      if (activeSaveScope.current !== saveScope) return;
      if (updated?.id !== post.id || updated.status !== 'ACTIVE' || typeof updated.saved !== 'boolean') throw new Error('Unknown saved status');
      setSaveNeedsCheck(false);
      setSaveStatus(updated.saved ? 'This post is in your Saved conversations.' : 'This post isn’t in your Saved conversations.');
      if (!updated.saved && onConfirmedUnsave) onConfirmedUnsave(post.id, keyboardTrigger);
      else onUpdate(updated, reactionCommentCount);
    } catch {
      if (activeSaveScope.current === saveScope) setSaveStatus('Still couldn’t check your saved status. You can check again without changing it.');
    } finally { setCheckingSave(false); setPending(false); }
    if (keyboardTrigger) revealPlanningFieldFeedback(keyboardTrigger, saveStatusId);
  };
  const react = async (kind: 'like' | 'save', keyboardTrigger?: HTMLButtonElement) => {
    if (kind === 'save' && needsSavedStatusCheck) { void checkSaveStatus(keyboardTrigger); return; }
    if (kind === 'save') setSaveStatus('');
    if (!requireAuth() || pending) return;
    const active = kind === 'like' ? !postLiked : !postSaved;
    const reactionCommentCount = postReplyTotal ?? undefined;
    const removeFromSaved = kind === 'save' && !active ? onConfirmedUnsave : undefined;
    setPending(true); setError('');
    if (!removeFromSaved) onUpdate(optimisticReaction({ ...post, ...(postLikeTotal !== null ? { likeCount: postLikeTotal } : {}), liked: postLiked, saved: postSaved }, kind, active));
    try {
      const updated = await api.setReaction(post.id, kind, active);
      if (kind === 'save' && activeSaveScope.current !== saveScope) return;
      if (!updated || updated.id !== post.id || (kind === 'save' ? updated.saved : updated.liked) !== active) {
        throw new Error(kind === 'save'
          ? 'WordWeft didn’t confirm this save change. Check your Saved conversations before trying again.'
          : 'WordWeft didn’t confirm this like change. Check the post before trying again.');
      }
      if (removeFromSaved && updated.saved === false) removeFromSaved(post.id, keyboardTrigger);
      else onUpdate(updated, reactionCommentCount);
    } catch (err) {
      if (kind === 'save' && activeSaveScope.current !== saveScope) return;
      onUpdate(post, reactionCommentCount);
      if (kind === 'save' && !api.isDefinitiveCommunityRejection(err)) {
        setSaveNeedsCheck(true);
        setSaveStatus('Couldn’t confirm the save change. Check the current saved status without sending the change again.');
        if (keyboardTrigger) revealPlanningFieldFeedback(keyboardTrigger, saveStatusId);
      } else {
        setError(communityError(err));
        if (keyboardTrigger) revealPlanningFieldFeedback(keyboardTrigger, postErrorId);
      }
    } finally { setPending(false); }
  };
  const [pendingVoteId, setPendingVoteId] = useState<string | null>(null);
  const [voteVerification, setVoteVerification] = useState<'idle' | 'needed' | 'unrecorded'>('idle');
  const needsVoteCheck = voteVerification === 'needed' || (!!user?.id && !own && malformedVoteId);
  const [checkingVote, setCheckingVote] = useState(false);
  const [voteCheckFailed, setVoteCheckFailed] = useState(false);
  const voteCheckErrorId = React.useId();
  const voteInFlight = useRef(false);
  const checkVoteButton = useRef<HTMLButtonElement>(null);
  const voteScope = JSON.stringify([user?.id, post.id]);
  const currentVoteScope = useRef(voteScope);
  currentVoteScope.current = voteScope;
  useEffect(() => { setVoteVerification('idle'); setVoteCheckFailed(false); }, [voteScope]);
  const voteSummary = useRef<HTMLElement>(null);
  const keyboardVoteCheckTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (voteVerification !== 'unrecorded') return;
    const trigger = keyboardVoteCheckTrigger.current;
    keyboardVoteCheckTrigger.current = null;
    if (trigger && (document.activeElement === trigger || document.activeElement === document.body)) {
      voteSummary.current?.focus();
    }
  }, [voteVerification]);
  const keyboardVoteTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const trigger = keyboardVoteTrigger.current;
    if (!trigger || !post.votedOptionId) return;
    keyboardVoteTrigger.current = null;
    if (document.activeElement === document.body || document.activeElement === trigger) voteSummary.current?.focus();
  }, [post.votedOptionId]);
  const vote = async (optionId: string, keyboardTrigger: HTMLButtonElement | null) => {
    if (!active || postLocked || pollVotingUnconfirmed || !requireAuth() || pending || voteInFlight.current || needsVoteCheck || recordedVoteId) return;
    voteInFlight.current = true;
    setPending(true); setPendingVoteId(optionId); setError(''); setVoteVerification('idle');
    try {
      const updated = await api.vote(post.id, optionId);
      if (!updated || updated.id !== post.id || updated.votedOptionId !== optionId
          || !Array.isArray(updated.pollOptions) || !updated.pollOptions.some(option => option?.id === optionId)
          || !updated.pollOptions.every(option => option && typeof option.id === 'string' && typeof option.text === 'string')) {
        throw new Error('Unconfirmed poll vote');
      }
      if (currentVoteScope.current !== voteScope) return;
      keyboardVoteTrigger.current = keyboardTrigger;
      onUpdate(updated);
    } catch {
      if (currentVoteScope.current === voteScope) {
        setVoteVerification('needed');
        if (keyboardTrigger) requestAnimationFrame(() => {
          if (currentVoteScope.current === voteScope && (document.activeElement === keyboardTrigger || document.activeElement === document.body)) checkVoteButton.current?.focus();
        });
      }
    } finally { voteInFlight.current = false; setPendingVoteId(null); setPending(false); }
  };
  const checkVote = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!requireAuth() || voteInFlight.current || pending || !needsVoteCheck) return;
    const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
    voteInFlight.current = true;
    setCheckingVote(true); setVoteCheckFailed(false); setPending(true); setError('');
    try {
      const updated = await api.getPost(post.id);
      if (!updated || updated.id !== post.id || updated.type !== 'POLL' || !Array.isArray(updated.pollOptions)
          || (updated.votedOptionId !== null && (typeof updated.votedOptionId !== 'string' || !updated.votedOptionId.trim()))) {
        throw new Error('Unconfirmed poll vote');
      }
      if (currentVoteScope.current !== voteScope) return;
      if (updated.votedOptionId) keyboardVoteTrigger.current = trigger;
      if (!updated.votedOptionId) keyboardVoteCheckTrigger.current = trigger;
      onUpdate(updated);
      setVoteVerification(updated.votedOptionId ? 'idle' : 'unrecorded');
    } catch {
      if (currentVoteScope.current === voteScope) {
        setVoteCheckFailed(true);
        if (trigger) revealPlanningFieldFeedback(trigger, voteCheckErrorId);
      }
    } finally {
      voteInFlight.current = false;
      setCheckingVote(false); setPending(false);
    }
  };
  const [manualShareUrl, setManualShareUrl] = useState('');
  const manualShareLink = useRef<HTMLTextAreaElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const manualShareTrigger = useRef<HTMLButtonElement | null>(null);
  const pointerShareOrigin = useRef<ShareResultOrigin | null>(null);
  const copyResultOrigin = useRef<ShareResultOrigin | null>(null);
  const copyResultMessage = useRef<HTMLParagraphElement>(null);
  const returnFromManualShare = useRef<'keyboard' | 'pointer' | null>(null);
  const shareAttempt = useRef(0);
  const shareInFlight = useRef(false);
  const [sharing, setSharing] = useState(false);
  useLayoutEffect(() => {
    const receipt = copyResultMessage.current;
    const origin = copyResultOrigin.current;
    if (!shared || !origin || !receipt) return;
    copyResultOrigin.current = null;
    let observer: ResizeObserver | undefined;
    const reveal = () => {
      const scrollY = revealShareResult(receipt, origin);
      if (scrollY === undefined) observer?.disconnect();
      else origin.scrollY = scrollY;
    };
    reveal();
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(reveal);
      observer.observe(receipt);
    }
    return () => observer?.disconnect();
  }, [shared]);
  useLayoutEffect(() => {
    if (!manualShareUrl) {
      const returnMethod = returnFromManualShare.current;
      returnFromManualShare.current = null;
      const target = shareButton.current;
      if (!returnMethod || !target || (document.activeElement !== document.body && document.activeElement !== target)) return;
      target.focus({ preventScroll: returnMethod === 'keyboard' });
      if (returnMethod === 'keyboard') {
        const bounds = target.getBoundingClientRect();
        const height = window.visualViewport?.height ?? window.innerHeight;
        if (bounds.top < 96 || bounds.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      return;
    }
    const trigger = manualShareTrigger.current;
    const pointer = pointerShareOrigin.current;
    manualShareTrigger.current = null;
    pointerShareOrigin.current = null;
    if (trigger && document.activeElement === trigger) {
      manualShareLink.current?.focus();
      return;
    }
    const link = manualShareLink.current;
    if (link && pointer) revealShareResult(link, pointer, link.closest('label'));
  }, [manualShareUrl]);
  const hideManualShare = (method: 'keyboard' | 'pointer') => {
    shareAttempt.current++;
    returnFromManualShare.current = method;
    setManualShareUrl('');
  };
  const share = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (shareInFlight.current) return;
    shareInFlight.current = true;
    setSharing(true);
    window.clearTimeout(copyReceiptTimer.current);
    setShared(false);
    const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
    const shareOrigin = { trigger: event.currentTarget, scrollY: window.scrollY, focused: document.activeElement };
    const pointer = event.detail !== 0 ? shareOrigin : null;
    const attempt = ++shareAttempt.current;
    manualShareTrigger.current = null;
    pointerShareOrigin.current = null;
    copyResultOrigin.current = null;
    const url = `${window.location.origin}/community/post/${encodeURIComponent(post.id)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: postTitle || (authorName ? `Conversation by ${authorName}` : 'Community discussion'), url });
        setManualShareUrl('');
      } else {
        await navigator.clipboard.writeText(url);
        setManualShareUrl('');
        copyResultOrigin.current = shareOrigin;
        setShared(true);
        copyReceiptTimer.current = window.setTimeout(() => setShared(false), 2500);
      }
    } catch (failure) {
      if (attempt === shareAttempt.current && !(failure instanceof DOMException && failure.name === 'AbortError')) {
        manualShareTrigger.current = trigger;
        pointerShareOrigin.current = pointer;
        setManualShareUrl(url);
      }
    } finally {
      shareInFlight.current = false;
      setSharing(false);
    }
  };
  const confirmAction = async (event: React.FormEvent) => {
    event.preventDefault(); if (!action || pending || discardActionReason) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const keyboard = !!submitter?.matches(':focus-visible');
    setPending(true); setActionError('');
    try {
      if (action === 'DELETE') { await api.deletePost(post.id); onDelete(post.id); }
      else {
        const updated = await api.moderatePost(post.id, action, reason.trim() || undefined);
        const confirmed = updated?.id === post.id && (
          action === 'PIN' ? updated.pinned === true :
          action === 'UNPIN' ? updated.pinned === false :
          action === 'LOCK' ? updated.locked === true :
          action === 'UNLOCK' ? updated.locked === false :
          action === 'REMOVE' ? updated.status === 'REMOVED' :
          updated.status === 'ACTIVE'
        );
        if (!confirmed) throw new Error('WordWeft didn’t confirm this moderation change. Check the post before trying again.');
        if (action === 'REMOVE' && onConfirmedModerationRemoval) onConfirmedModerationRemoval(post.id, keyboard);
        else onUpdate(updated);
      }
      dismissAction();
    } catch (err) { setActionError(communityError(err)); } finally { setPending(false); }
  };
  const labelsByPollOptionId = new Map<string, string>();
  const ambiguousPollOptionIds = new Set<string>();
  for (const option of Array.isArray(post.pollOptions) ? post.pollOptions : []) {
    const id = typeof option?.id === 'string' ? option.id.trim() : '';
    const label = communityCardLabel(option?.text).trim().normalize('NFC');
    if (!id || !label) continue;
    const previous = labelsByPollOptionId.get(id);
    if (previous !== undefined && previous !== label) ambiguousPollOptionIds.add(id);
    else labelsByPollOptionId.set(id, label);
  }
  const seenPollOptions = new Set<string>();
  const readablePollOptions = Array.isArray(post.pollOptions) ? post.pollOptions.flatMap(option => {
    const id = typeof option?.id === 'string' ? option.id.trim() : '';
    const label = labelsByPollOptionId.get(id);
    if (!id || ambiguousPollOptionIds.has(id) || seenPollOptions.has(id) || !communityCardLabel(option.text).trim() || !label) return [];
    seenPollOptions.add(id);
    return [{ ...option, text: label }];
  }) : [];
  const canChooseAfterVoteCheck = voteVerification === 'unrecorded' && active && !!user && !own
    && !postLocked && !pollVotingUnconfirmed && !showResults && !needsVoteCheck && readablePollOptions.length > 0;
  const optionCounts = new Map<string, number | null>();
  const conflictingOptionIds = new Set<string>();
  for (const option of Array.isArray(post.pollOptions) ? post.pollOptions : []) {
    const optionId = typeof option?.id === 'string' ? option.id.trim() : '';
    if (!optionId) continue;
    const count = readCommunityCount(option.voteCount);
    if (count === null) continue;
    if (optionCounts.has(optionId) && optionCounts.get(optionId) !== count) conflictingOptionIds.add(optionId);
    else optionCounts.set(optionId, count);
  }
  const totalVotes = readCommunityCount(post.voteCount);
  const optionVoteSum = readablePollOptions.reduce((sum, option) =>
    sum + (conflictingOptionIds.has(option.id.trim()) ? 0 : optionCounts.get(option.id.trim()) ?? 0), 0);
  const displayVotedOptionId = recordedVoteId;
  const currentVoteLabel = readablePollOptions.find(option => option.id.trim() === displayVotedOptionId)?.text;
  // A missing label hides the option, not credible evidence that the reported total is inconsistent.
  const observedOptionVoteSum = [...optionCounts].reduce((sum, [id, count]) =>
    sum + (conflictingOptionIds.has(id) ? 0 : count ?? 0), 0);
  const mismatchedVoteTotal = totalVotes !== null && observedOptionVoteSum > totalVotes;
  const confirmedEmptyPoll = totalVotes === 0 && !mismatchedVoteTotal && !recordedVoteId;
  const incompletePollOptions = !Array.isArray(post.pollOptions) || readablePollOptions.length < post.pollOptions.length;
  const shownVoteCountsBelowTotal = totalVotes !== null && optionVoteSum < totalVotes
    && !incompletePollOptions && readablePollOptions.length > 0
    && conflictingOptionIds.size === 0 && readablePollOptions.every(option => optionCounts.has(option.id.trim()));
  const attachedBookId = typeof post.attachment?.bookId === 'string' && post.attachment.bookId.trim() ? post.attachment.bookId.trim() : null;
  const attachmentHref = !attachedBookId ? null
    : attachedChapterId && !attachedChapterUnavailable ? chapterPath(attachedBookId, attachedChapterId) : bookPath(attachedBookId);
  const detailPostHeader = useRef<HTMLElement>(null);
  const rememberDetailAuthor = (event: React.MouseEvent<HTMLElement>) => {
    if (!detail || event.defaultPrevented || event.button !== 0 || event.detail !== 0
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>('a.community-author-name[href^="/author/"]') : null;
    const { wordWeftEntryId: entryId } = readHistoryState();
    if (!link || document.activeElement !== link || !entryId) return;
    updateHistoryState({ wordWeftCommunityPostBylineReturn: {
      entryId, postId: post.id, viewerId: user?.id ?? null, source: window.location.href, href: link.getAttribute('href'),
    } });
    flushHistoryState();
  };
  useEffect(() => {
    if (!detail || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftCommunityPostBylineReturn;
    if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.postId !== post.id
        || saved.viewerId !== (user?.id ?? null) || saved.source !== window.location.href) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftCommunityPostBylineReturn: undefined });
      const target = detailPostHeader.current?.querySelector<HTMLAnchorElement>('a.community-author-name[href^="/author/"]');
      const active = document.activeElement;
      if (!target || target.getAttribute('href') !== saved.href
          || (active !== document.body && active?.id !== 'main-content' && !active?.matches('.community-post-page article h1'))) return;
      target.focus({ preventScroll: true });
      revealNavigationResultLabel(target, target, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [detail, post.id, post.author?.id, user?.id]);

  const detailAttachment = useRef<HTMLAnchorElement>(null);
  const rememberDetailAttachment = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!detail || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const { wordWeftEntryId: entryId } = readHistoryState();
    updateHistoryState({ wordWeftCommunityAttachmentReturn: entryId && event.detail === 0 && document.activeElement === event.currentTarget
      ? { entryId, path: window.location.href, href: attachmentHref, postId: post.id } : undefined });
  };
  useEffect(() => {
    if (!detail || !isCurrentHistoryTraversal()) return;
    const { wordWeftEntryId: entryId, wordWeftCommunityAttachmentReturn: target } = readHistoryState();
    if (!entryId || target?.entryId !== entryId || target.path !== window.location.href || target.postId !== post.id) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftCommunityAttachmentReturn: undefined });
      // A visit to the attachment does not automatically reveal sensitive
      // content on return. Bring keyboard readers back to the visible gate.
      const control = detailAttachment.current ?? (hidden ? warningToggle.current : null);
      const active = document.activeElement;
      const heading = control?.closest("article")?.querySelector(".community-post-title");
      if (!control || target.href !== attachmentHref || (active !== document.body && active !== heading)) return;
      control.focus({ preventScroll: true });
      revealNavigationResultLabel(control, control, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [attachmentHref, detail, hidden, post.id]);
  const attachedStoryTitle = communityCardLabel(post.attachment?.title) || "Untitled story";
  const attachedAuthorName = communityCardLabel(post.attachment?.authorName);
  const postActionTitleId = React.useId();
  const warningSummaryId = React.useId();
  const recommendedStory = communityCardLabel(post.attachment?.title);
  const recommendationHeading = post.type === 'RECOMMENDATION' && !postTitle
    ? recommendedStory ? <>Recommendation: <bdi dir="auto" className="[overflow-wrap:anywhere]">{recommendedStory}</bdi></> : 'Reading recommendation'
    : null;
  const legacyPostHeading = !postTitle && post.type !== 'UPDATE' && post.type !== 'RECOMMENDATION'
    ? post.type === 'POLL' ? 'Community poll' : post.type === 'WORKSHOP' ? 'Writing workshop' : post.type === 'RELEASE' ? 'New release' : 'Community discussion'
    : null;
  const visiblePostTitleId = showContent && !hidden && (postTitle || recommendationHeading || legacyPostHeading) ? postActionTitleId : undefined;
  const postActionAuthorId = !visiblePostTitleId && authorName ? `${postActionTitleId}-author` : undefined;
  const postActionExcerpt = postActionAuthorId && showContent && !hidden && post.type === 'UPDATE' && typeof post.body === 'string'
    ? readerPassageExcerpt(post.body.replace(/\s+/gu, ' ').trim(), 72) : '';
  const postActionAuthorLabel = postActionAuthorId ? <>Post by <bdi dir="auto" className="[overflow-wrap:anywhere]">{authorName}</bdi>{postActionExcerpt && <> · <bdi dir="auto" className="[overflow-wrap:anywhere]">“{postActionExcerpt}”</bdi></>}</> : null;
  const circle = post.circle;
  const circleSlug = typeof circle?.slug === 'string' && circle.slug.trim() ? circle.slug.trim() : null;
  const postFormatClass = typeof post.type === "string" && post.type ? post.type.toLowerCase() : "unknown";
  const openConversationOnThisPage = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const heading = document.getElementById('community-conversation');
    if (!heading) return;
    event.preventDefault();
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start' });
    const destination = new URL(window.location.href);
    destination.hash = 'community-conversation';
    if (window.location.hash !== destination.hash) {
      window.history.replaceState(window.history.state, '', destination);
      window.dispatchEvent(new Event(COMMUNITY_CONVERSATION_FRAGMENT_REPLACED));
    }
  };
  const menuOpensConversationHere = detail && showContent && !hidden;
  return <article data-community-post-key={detail ? undefined : encodeURIComponent(post.id)} className={`community-post community-post-${postFormatClass} ${detail ? '' : 'ww-arrive-quiet'}`}>
    <header ref={detailPostHeader} onClickCapture={rememberDetailAuthor} className="community-post-header"><CommunityAuthor author={post.author && authorName ? { ...post.author, name: authorName } : post.author} date={post.createdAt} /><div ref={menuContainer} className="community-post-menu" onKeyDown={event => {
      if (event.key !== 'Escape' || !menuOpen || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(false);
      const trigger = menuTrigger.current;
      trigger?.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        if (!trigger?.isConnected || document.activeElement !== trigger) return;
        const box = trigger.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        if (!trigger.contains(hit)) trigger.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      });
    }} onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false); }}><button ref={menuTrigger} type="button" className="community-icon-button" aria-label="Post actions" aria-describedby={visiblePostTitleId ?? postActionAuthorId} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><MoreHorizontal size={20} /></button>{postActionAuthorId && <span id={postActionAuthorId} className="sr-only">{postActionAuthorLabel}</span>}{menuOpen && <div ref={menuPanel} className="community-menu max-w-[calc(100vw-32px)] overscroll-contain overflow-y-auto" style={menuPosition} onFocus={event => {
      if (!(event.target instanceof HTMLElement) || event.target === event.currentTarget) return;
      const item = event.target.getBoundingClientRect();
      const frame = event.currentTarget.getBoundingClientRect();
      if (item.top < frame.top) event.currentTarget.scrollTop += item.top - frame.top;
      else if (item.bottom > frame.bottom) event.currentTarget.scrollTop += item.bottom - frame.bottom;
    }}><p className="m-0 border-b border-[var(--ww-line)] px-3 py-2 text-xs font-semibold text-[var(--ww-muted)]">{visiblePostTitleId ? <>Actions for {postTitle ? <bdi dir="auto" className="[overflow-wrap:anywhere]">{postTitle}</bdi> : recommendationHeading || legacyPostHeading}</> : postActionAuthorLabel ?? "Post actions"}</p>
      {post.canEdit && post.status === 'ACTIVE' && <>{circle && Array.isArray(post.contentWarnings) && <button onClick={event => {
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
          menuTrigger.current?.focus({ preventScroll: true });
        }
        setMenuOpen(false);
        setEditing(true);
      }}>Edit post</button>}<button onClick={event => prepareAction('DELETE', event)}>Delete post</button></>}
      {!own && post.status === 'ACTIVE' && <button onClick={event => {
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
          menuTrigger.current?.focus({ preventScroll: true });
        }
        setMenuOpen(false);
        if (requireAuth()) setReporting(true);
      }}>Report post</button>}
      {post.canModerate && <>{(post.status === 'ACTIVE' ? [postPinned ? 'UNPIN' : 'PIN', postLocked ? 'UNLOCK' : 'LOCK', 'REMOVE'] : post.status === 'REMOVED' ? ['RESTORE'] : []).map(value => <button key={value} disabled={pending} onClick={event => prepareAction(value as PostModerationAction, event)}>{value === 'PIN' ? 'Pin in circle' : value === 'UNPIN' ? 'Unpin post' : value === 'LOCK' ? 'Lock discussion' : value === 'UNLOCK' ? 'Unlock discussion' : value === 'REMOVE' ? 'Remove post' : 'Restore post'}</button>)}</>}
      {detail && showContent && hidden ? <button type="button" onClick={() => {
        setMenuOpen(false);
        const reveal = warningToggle.current;
        reveal?.focus({ preventScroll: true });
        reveal?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }}>Go to content warning</button> : <a href={menuOpensConversationHere ? '#community-conversation' : !detail ? `${href}#community-conversation` : href} onClick={menuOpensConversationHere ? openConversationOnThisPage : undefined}>Open discussion</a>}
    </div>}</div></header>
    <div className="community-post-meta">{circleSlug ? <a className="min-w-0 max-w-full [overflow-wrap:anywhere] [@media(pointer:coarse)]:inline-flex [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:items-center" dir="auto" href={`/community/circle/${encodeURIComponent(circleSlug)}`}>{communityCardLabel(circle?.name).trim() || "Open this circle"}</a> : <span>Circle unavailable</span>}<span className="community-format-label">{POST_LABELS[post.type] || "Community post"}</span>{postPinned && <span><Pin size={12} /> Pinned</span>}{postLocked && <span><LockKeyhole size={12} /> Locked</span>}</div>
    {!showContent ? <p className="community-tombstone">{post.status === 'DELETED' ? 'This post has been deleted by its author.' : post.status === 'REMOVED' ? 'This post has been removed by moderation.' : 'This post is currently unavailable.'}</p> : <>
      {!active && <p className="community-moderation-preview">Removed post · visible to moderators only</p>}
      {hidden && detail && <h1 className="community-post-title">Discussion with a content warning</h1>}
      {hidden ? <div className="community-warning-gate"><ShieldAlert size={22} aria-hidden="true" /><strong>Read on your terms</strong><ul id={warningSummaryId} aria-label="Content warnings" className="m-0 list-disc pl-4">{warningLabels.map(label => <li key={label}>{label}</li>)}</ul><button className="community-button" ref={warningToggle} aria-describedby={warningSummaryId} onClick={event => setWarningRevealed(true, event)} aria-expanded={false}>Reveal post</button></div> : <div className="community-post-content">
        {contentWarnings.length > 0 && <button className="community-text-button community-warning-toggle min-h-11" aria-describedby={visiblePostTitleId} ref={warningToggle} onClick={event => setWarningRevealed(false, event)} aria-expanded={true}>Hide content</button>}
        {!detail && !postTitle && post.type === 'UPDATE' && <h2 className="community-post-title"><a href={href}>Community update</a></h2>}
        {!detail && recommendationHeading && <h2 id={visiblePostTitleId} className="community-post-title"><a href={href}>{recommendationHeading}</a></h2>}
        {legacyPostHeading && (detail ? <h1 id={visiblePostTitleId} className="community-post-title">{legacyPostHeading}</h1>
          : <h2 id={visiblePostTitleId} className="community-post-title"><a href={href}>{legacyPostHeading}</a></h2>)}
        {detail && !postTitle && (post.type === 'UPDATE' || post.type === 'RECOMMENDATION')
          ? <h1 id={visiblePostTitleId} className="community-post-title">{post.type === 'UPDATE' ? 'Community update' : recommendationHeading}</h1>
          : postTitle && (detail ? <h1 id={visiblePostTitleId} dir="auto" className="community-post-title">{postTitle}</h1> : <h2 id={visiblePostTitleId} dir="auto" className="community-post-title"><a href={href}>{postTitle}</a></h2>)}
        <p dir="auto" className="community-post-body [unicode-bidi:plaintext]">{readableBody}</p>
        {post.type === 'WORKSHOP' && <p className="community-workshop-context">Workshop · Be generous and specific with your feedback.</p>}
        {post.attachment && !attachedBookId && <p className="community-muted">Attached story unavailable.</p>}
        {post.attachment && attachmentHref && <a className="community-book-attachment" href={attachmentHref} ref={detailAttachment} onClick={rememberDetailAttachment}>
          <ResilientImage src={post.attachment.coverUrl} alt="" fallbackLabel={attachedStoryTitle} variant="cover" className="community-book-placeholder" />
          <span><small>{post.type === 'RELEASE' ? 'New release' : post.type === 'RECOMMENDATION' ? 'Recommended reading' : attachedChapterLabel ? 'Chapter conversation' : 'On the bookshelf'} · {(['ALL_AGES', 'TEEN_13', 'MATURE_18', 'ADULT_21'].includes(post.attachment.ageRating ?? '') ? releaseRatingLabel(post.attachment.ageRating!) : 'Rating unavailable')}</small><strong><bdi dir="auto">{attachedStoryTitle}</bdi></strong><span>{attachedChapterUnavailable ? 'Attached chapter unavailable · Open story' : attachedChapterLabel || (attachedAuthorName ? <>by <bdi dir="auto">{attachedAuthorName}</bdi></> : "Author unavailable")}</span></span><ArrowUpRight size={18} aria-hidden="true" />
        </a>}
        {post.type === 'POLL' && <div className="community-poll" role="group" aria-label={postTitle || 'Community poll'}>{incompletePollOptions && <p role="status" className="community-muted">{ambiguousPollOptionIds.size > 0 ? 'Some options had conflicting labels and can’t be chosen.' : 'Some poll options couldn’t be shown.'}</p>}{showResults && conflictingOptionIds.size > 0 && <p role="status" className="community-muted">Some vote counts disagree. Those counts are unavailable.</p>}{showResults && mismatchedVoteTotal && <p role="status" className="community-muted">Option counts exceed the vote total, so percentages are unavailable.</p>}{showResults && shownVoteCountsBelowTotal && totalVotes !== null && <p role="status" className="community-muted">The options shown account for {optionVoteSum.toLocaleString()} of {pollCountLabel(totalVotes)}.</p>}{canChooseAfterVoteCheck && <small ref={voteSummary} tabIndex={-1} role="status" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">No vote is recorded. You can choose an option now.</small>}{readablePollOptions.map(option => {
          const optionCount = conflictingOptionIds.has(option.id.trim()) ? null : optionCounts.get(option.id.trim()) ?? null;
          const total = totalVotes;
          const percentage = !mismatchedVoteTotal && optionCount !== null && total !== null && total > 0 && optionCount <= total
            ? optionCount / total * 100 : null;
          const rounded = percentage === null ? null : Math.round(percentage);
          const percentageLabel = rounded === null ? null : rounded === 0 && (optionCount ?? 0) > 0 ? `<${pollPercentage.format(0.01)}`
            : rounded === 100 && optionCount !== null && total !== null && optionCount < total ? `>${pollPercentage.format(0.99)}` : pollPercentage.format(rounded / 100);
          return showResults ? <div key={option.id} className={`community-poll-result ${displayVotedOptionId === option.id.trim() ? 'selected' : ''}`}>
            {percentage !== null && <span className="community-poll-bar" style={{ width: `${percentage}%` }} />}
            <span className="flex-wrap"><bdi dir="auto">{option.text}</bdi>{displayVotedOptionId === option.id.trim() && <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold"><Check size={14} aria-hidden="true" /> Your vote</span>}</span>
            <strong>{percentageLabel === null ? <small>{optionCount === null ? 'Votes unavailable' : pollCountLabel(optionCount)}</small>
              : <>{percentageLabel} <small>({optionCount?.toLocaleString()})</small></>}</strong>
          </div> : !active ? <div key={option.id} className="community-poll-option pointer-events-none"><bdi dir="auto">{option.text}</bdi></div> : <button key={option.id} className="community-poll-option aria-disabled:opacity-70" disabled={own || postLocked || pollVotingUnconfirmed || (pending && pendingVoteId !== option.id)} aria-disabled={pendingVoteId === option.id || needsVoteCheck || undefined} aria-busy={pendingVoteId === option.id || undefined} onClick={event => vote(option.id, event.detail === 0 ? event.currentTarget : null)}><bdi dir="auto">{option.text}</bdi></button>;
        })}{active && !showResults && needsVoteCheck && <div className="mt-2">
          {voteCheckFailed
            ? <p id={voteCheckErrorId} className="community-error [overflow-wrap:anywhere]" role="alert">WordWeft still couldn’t confirm your vote. You can check again without voting.</p>
            : <p className="community-muted" role="status">{checkingVote ? 'Checking whether your vote was saved…' : 'WordWeft couldn’t confirm your vote. Check before trying to vote again.'}</p>}
          <button ref={checkVoteButton} type="button" className="community-poll-option min-h-11 focus-visible:outline focus-visible:outline-2" aria-disabled={checkingVote || undefined} aria-busy={checkingVote || undefined} aria-describedby={voteCheckFailed ? voteCheckErrorId : undefined} onClick={checkVote}>{voteCheckFailed ? "Check vote again" : "Check vote"}</button>
        </div>}<small ref={canChooseAfterVoteCheck ? undefined : voteSummary} tabIndex={recordedVoteId || voteVerification === 'unrecorded' ? -1 : undefined} className={recordedVoteId || voteVerification === 'unrecorded' ? 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4' : undefined}>{showResults ? <>{mismatchedVoteTotal ? 'Vote total unconfirmed' : confirmedEmptyPoll ? postLocked ? 'No votes were cast' : 'No votes yet' : totalVotes !== null ? pollCountLabel(totalVotes) : 'Vote total unavailable'}{recordedVoteId ? currentVoteLabel ? <> · Your vote: <bdi dir="auto">{currentVoteLabel}</bdi></> : ' · Your vote is recorded. The chosen option is unavailable.' : confirmedEmptyPoll ? '' : ' · Results'}{!active ? ' · Read-only moderation preview' : postLocked && ' · Voting is closed'}</> : !active ? 'This is a read-only preview. Voting is unavailable.' : needsVoteCheck ? '' : voteVerification === 'unrecorded' ? canChooseAfterVoteCheck ? null : <span role="status">{postLocked ? 'No vote is recorded. Voting is closed.' : pollVotingUnconfirmed ? 'No vote is recorded. Voting status is unavailable.' : !readablePollOptions.length ? 'No vote is recorded. No voting options are available.' : 'No vote is recorded.'}</span> : !readablePollOptions.length ? 'Voting options unavailable.' : postLocked ? 'Voting is closed.' : pollVotingUnconfirmed ? 'Voting status unavailable. Reload this discussion to check again.' : !user ? 'Sign in to vote. Your vote cannot be changed.' : 'Vote to see results. Your vote cannot be changed.'}</small></div>}
      </div>}
      {active && <footer className="community-post-actions"><button aria-label={postLiked ? 'Unlike post' : 'Like post'} aria-describedby={[visiblePostTitleId ?? postActionAuthorId, postLikeCountId].filter(Boolean).join(' ')} aria-pressed={postLiked} disabled={own} aria-disabled={pending || undefined} aria-busy={pending || undefined} className="aria-disabled:cursor-wait aria-disabled:opacity-70" onClick={event => react('like', event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined)} title={own ? 'You cannot like your own post' : undefined}><Heart size={17} fill={postLiked ? 'currentColor' : 'none'} /><span>{postLikeTotal !== null ? postLikeTotal.toLocaleString() : "Like count unavailable"}</span></button><span id={postLikeCountId} className="sr-only">{postLikeTotal !== null ? `${postLikeTotal.toLocaleString()} ${postLikeTotal === 1 ? "like" : "likes"}` : "Like count unavailable"}</span>{detail && hidden ? <span className="inline-flex min-h-[30px] items-center gap-[7px] text-xs"><MessageCircle size={17} aria-hidden="true" /><span>{postReplyTotal !== null ? <>{postReplyTotal.toLocaleString()} <span className="community-action-word">{postReplyTotal === 1 ? "reply" : "replies"}</span></> : "Reply count unavailable"}</span></span> : <a href={detail ? '#community-conversation' : `${href}#community-conversation`} aria-describedby={visiblePostTitleId} onClick={detail ? openConversationOnThisPage : undefined}><MessageCircle size={17} /><span>{postReplyTotal !== null ? <>{postReplyTotal.toLocaleString()} <span className="community-action-word">{postReplyTotal === 1 ? "reply" : "replies"}</span></> : "Reply count unavailable"}</span></a>}<button aria-describedby={[visiblePostTitleId, saveStatus ? saveStatusId : undefined].filter(Boolean).join(' ') || undefined} className="community-save aria-disabled:cursor-wait aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2" aria-pressed={needsSavedStatusCheck ? undefined : postSaved} aria-disabled={pending || undefined} aria-busy={checkingSave || undefined} onClick={event => react('save', event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : undefined)}><Bookmark size={17} fill={postSaved ? 'currentColor' : 'none'} /><span>{checkingSave ? 'Checking saved status…' : needsSavedStatusCheck ? 'Check saved status' : postSaved ? 'Saved' : 'Save'}</span></button><button ref={shareButton} aria-describedby={visiblePostTitleId} onClick={share} aria-busy={sharing || undefined} aria-disabled={sharing || undefined} className="aria-disabled:cursor-wait aria-disabled:opacity-70" aria-label="Share discussion"><Share2 size={17} /><span>{sharing ? 'Sharing…' : 'Share'}</span></button></footer>}
      {active && <p id={saveStatusId} role="status" className={saveStatus ? 'community-muted px-4 pb-3 pt-1 text-sm' : 'sr-only'}>{saveStatus}</p>}
      {active && <p ref={copyResultMessage} role="status" aria-atomic="true" className={shared ? 'community-muted px-4 pb-3 pt-1 text-sm' : 'sr-only'}>{shared ? 'Discussion link copied.' : ''}</p>}
    </>}
    {manualShareUrl && <div className="px-4 pb-4 max-[245px]:px-2" onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      hideManualShare('keyboard');
    }}>
      <label className="community-field">
        <span role="status">{sharing ? 'Trying to share again. You can still copy this link manually.' : 'Couldn’t share automatically. Copy this discussion link manually.'}</span>
        <textarea ref={manualShareLink} aria-label="Discussion link" readOnly rows={2} wrap="soft" dir="ltr" value={manualShareUrl} onFocus={event => event.currentTarget.select()} className="!min-h-11 !resize-none max-h-[min(50dvh,12rem)] [field-sizing:content] [overflow-wrap:anywhere] max-[245px]:!px-2" />
      </label>
      <button type="button" className="community-button min-h-11" onClick={event => hideManualShare(event.detail === 0 ? 'keyboard' : 'pointer')}>Hide link</button>
    </div>}
    {error && !action && <p id={postErrorId} className="community-error" role="alert" dir="auto">{error}</p>}
    {editing && circle && <CommunityComposer circles={[circle]} editing={post} onClose={() => setEditing(false)} onSaved={updated => onUpdate(updated)} />}
    <ReportModal isOpen={reporting} onClose={() => setReporting(false)} targetType="COMMUNITY_POST" targetId={post.id} targetTitle={hidden ? 'Discussion with a content warning' : postTitle || (authorName ? `Post by ${authorName}` : 'Community post')} />
    {action && <CommunityModal title={action === 'DELETE' ? 'Delete this post?' : `${action.charAt(0)}${action.slice(1).toLowerCase()} post?`} onClose={requestDismissAction} busy={pending}>{discardActionReason && <div className="community-dialog-body">
      <p role="alert">Discard the moderation reason you wrote? No moderation change will be sent.</p>
      <div className="community-dialog-actions">
        <button ref={keepActionReasonButton} type="button" className="community-button min-h-11" onClick={keepActionReason}>Keep editing</button>
        <button type="button" className="community-button min-h-11" onClick={dismissAction}>Discard reason</button>
      </div>
    </div>}<form hidden={discardActionReason} className="community-dialog-body" onSubmit={confirmAction}><p>{action === 'DELETE' ? 'This removes your post from the community. This cannot be undone.' : 'This action will change the discussion for everyone in the circle.'}</p>{action !== 'DELETE' && <><label className="community-field">Moderation reason {action === 'REMOVE' ? '(required)' : '(optional)'}<textarea ref={actionReasonField} dir="auto" required={action === 'REMOVE'} maxLength={reasonLimit} value={reason} readOnly={pending} aria-describedby={reasonPasteExcess > 0 ? reasonPasteId : undefined} aria-keyshortcuts={reasonPasteExcess > 0 ? 'Escape' : undefined} onKeyDown={event => {
      if (!reasonPasteExcess || event.key !== 'Escape' || event.defaultPrevented
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) setReasonPasteExcess(0);
    }} onChange={event => {
      setReason(event.target.value);
      setReasonPasteExcess(0);
    }} onPaste={event => {
      const field = event.currentTarget;
      if (field.readOnly) return;
      const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      const excess = field.value.length - (field.selectionEnd - field.selectionStart) + text.length - reasonLimit;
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
    }} /></label>{reasonPasteExcess > 0 && <p id={reasonPasteId} role="status" className="community-field-error">Nothing was pasted. Shorten the copied text by {reasonPasteExcess.toLocaleString()} {reasonPasteExcess === 1 ? 'character' : 'characters'}. Press Escape to clear this warning without closing.</p>}</>}{actionError && <p className="community-error" role="alert">{actionError}</p>}<div className="community-dialog-actions"><button type="button" className="community-button" disabled={pending} onClick={requestDismissAction}>Cancel</button><button className="community-button primary" disabled={pending || (action === 'REMOVE' && !reason.trim())}>{pending ? 'Saving…' : postActionLabels[action]}</button></div></form></CommunityModal>}
  </article>;
};
