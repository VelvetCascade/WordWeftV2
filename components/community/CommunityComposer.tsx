import { revealPlanningFieldFeedback } from '../../utils/planningTools';
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, Plus, Trash2 } from 'lucide-react';
import * as api from '../../api/community';
import type { AttachmentChoice, Circle, CommunityPost, PostDraft, PostType } from '../../types/community';
import { communityError, composerDefaults, POST_LABELS, postPayload, validatePost, WARNING_LABELS, pollChoiceKey } from '../../utils/community';
import { useRecoverableForm } from '../../hooks/useRecoverableForm';
import { FormDraftNotice } from '../FormDraftNotice';
import { useCommunitySession } from './CommunityShared';
import { CommunityModal } from './CommunityShared';
import { ResilientImage } from '../ResilientImage';
import { decodeDisplayEntities } from '../../utils/storyDisplayTitle';

const POST_TITLE_LIMIT = 140;
const readableAttachmentText = (value: unknown) => typeof value === 'string' ? decodeDisplayEntities(value).trim() : '';
const readableAttachmentTitle = (value: unknown) => readableAttachmentText(value) || 'Untitled story';

type AttachmentContext = { opening: string } | { ordinal: number };
const attachmentContextKey = (value: string) => value.toLowerCase().normalize('NFC').replace(/\s+/gu, ' ').trim();
function attachmentContexts(choices: AttachmentChoice[]) {
  const groups = new Map<string, { bookId: string; opening: string }[]>();
  for (const choice of choices) {
    const key = JSON.stringify([attachmentContextKey(readableAttachmentTitle(choice.title)), attachmentContextKey(readableAttachmentText(choice.authorName))]);
    const group = groups.get(key) ?? [];
    const first = choice.chapters.reduce<AttachmentChoice['chapters'][number] | undefined>((current, chapter) => {
      return Number.isSafeInteger(chapter.index) && chapter.index >= 0 && (!current || chapter.index < current.index) ? chapter : current;
    }, undefined);
    group.push({ bookId: choice.bookId, opening: readableAttachmentText(first?.title) });
    groups.set(key, group);
  }
  const contexts = new Map<string, AttachmentContext>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const canonical = group.slice().sort((a, b) => a.bookId < b.bookId ? -1 : a.bookId === b.bookId ? 0 : 1);
    for (const [index, choice] of canonical.entries()) {
      const chapter = attachmentContextKey(choice.opening);
      const uniqueOpening = !!chapter && canonical.filter(other => attachmentContextKey(other.opening) === chapter).length === 1;
      contexts.set(choice.bookId, uniqueOpening ? { opening: choice.opening } : { ordinal: index + 1 });
    }
  }
  return contexts;
}
const attachmentContextLabel = (context: AttachmentContext) => 'opening' in context
  ? <>First listed chapter: <bdi dir="auto">{context.opening}</bdi></>
  : <>Matching story {context.ordinal.toLocaleString()}</>;


function pasteSingleLineWithinLimit(event: React.ClipboardEvent<HTMLInputElement>, limit: number, update: (value: string) => void) {
  const field = event.currentTarget;
  const raw = event.clipboardData.getData('text/plain');
  const pasted = raw.replace(/[\r\n]+/g, ' ');
  const start = field.selectionStart ?? 0;
  const end = field.selectionEnd ?? start;
  const excess = Math.max(0, field.value.length - (end - start) + pasted.length - limit);
  if (excess || raw !== pasted) event.preventDefault();
  if (!excess && raw !== pasted) {
    field.setRangeText(pasted, start, end, 'end');
    update(field.value);
  }
  return excess;
}
const readAttachmentChapterLabel = (chapter: AttachmentChoice['chapters'][number]) => {
  const title = readableAttachmentText(chapter.title);
  const ordinal = Number.isSafeInteger(chapter.index) && chapter.index >= 0 ? `Chapter ${(chapter.index + 1).toLocaleString()}` : '';
  return ordinal && title && title.toLocaleLowerCase() !== ordinal.toLocaleLowerCase()
    ? `${ordinal} · ${title}` : title || ordinal || 'Untitled chapter';
};


interface Props { circles: Circle[]; directoryState?: 'loading' | 'ready' | 'partial' | 'error'; onRetryDirectory?: () => void; initialCircleId?: string; initialType?: PostType; bookId?: string; chapterId?: string; editing?: CommunityPost; onClose: () => void; onSaved: (post: CommunityPost, keyboard: boolean) => void }
export const CommunityComposer: React.FC<Props> = ({ circles: rawCircles, directoryState = 'ready', onRetryDirectory, initialCircleId, initialType = 'UPDATE', bookId, chapterId, editing, onClose, onSaved }) => {
  const { user } = useCommunitySession();
  const circles = useMemo(() => rawCircles.map(circle => ({
    ...circle,
    allowedPostTypes: Array.isArray(circle.allowedPostTypes)
      ? circle.allowedPostTypes.filter(type => typeof type === 'string' && Object.prototype.hasOwnProperty.call(POST_LABELS, type))
      : [],
  })), [rawCircles]);
  const initialDraft: PostDraft = { ...composerDefaults(circles, editing?.circle.id || initialCircleId, editing?.type || initialType), title: editing?.title || '', body: editing?.body || '', contentWarnings: editing?.contentWarnings || [], pollOptions: ['', ''], chapterId };
  const validDraft = (value: unknown): value is PostDraft => {
    const draft = value as PostDraft | null;
    return !!draft && typeof draft.body === 'string' && typeof draft.circleId === 'string'
      && Object.keys(POST_LABELS).includes(draft.type) && typeof draft.title === 'string'
      && Array.isArray(draft.contentWarnings) && draft.contentWarnings.every(item => typeof item === 'string')
      && Array.isArray(draft.pollOptions) && draft.pollOptions.every(item => typeof item === 'string')
      && (draft.unconfirmedPublishCircleId === undefined || typeof draft.unconfirmedPublishCircleId === 'string')
      && (!draft.attachment || (typeof draft.attachment.bookId === 'string' && Array.isArray(draft.attachment.chapters)));
  };
  const recovery = useRecoverableForm(user?.id || 'guest', editing ? `community-edit:${editing.id}` : 'community-post', initialDraft, validDraft);
  const { value: draft, setValue: setDraft } = recovery;
  const restoredCircleId = useRef(recovery.restored ? draft.circleId : null);

  const restoredChapterBookId = !editing && recovery.restored && draft.chapterId ? draft.attachment?.bookId : undefined;
  const restoredChapterKey = restoredChapterBookId ? JSON.stringify([restoredChapterBookId, draft.chapterId, draft.type]) : null;
  const [chapterCheckAttempt, setChapterCheckAttempt] = useState(0);
  const [chapterCheck, setChapterCheck] = useState<{ key: string; attempt: number; choice: AttachmentChoice | null } | null>(null);
  const chapterCheckNotice = useId();
  useEffect(() => {
    if (!restoredChapterBookId || !restoredChapterKey) return;
    const controller = new AbortController();
    const mark = (choice: AttachmentChoice | null) => {
      if (!controller.signal.aborted) setChapterCheck({ key: restoredChapterKey, attempt: chapterCheckAttempt, choice });
    };
    api.getAttachments({ bookId: restoredChapterBookId, owned: draft.type === 'RELEASE' ? true : undefined }, controller.signal)
      .then(items => {
        const choice = Array.isArray(items) ? items.find(item => item?.bookId === restoredChapterBookId) : undefined;
        const eligible = choice && (draft.type !== 'RELEASE' || choice.owned)
          && (draft.type !== 'RECOMMENDATION' || !choice.owned) && Array.isArray(choice.chapters)
          && choice.chapters.every(chapter => chapter && typeof chapter.id === 'string' && chapter.id.trim());
        mark(eligible ? choice : null);
      }).catch(() => mark(null));
    return () => controller.abort();
  }, [restoredChapterBookId, restoredChapterKey, chapterCheckAttempt, draft.type]);

  const currentChapterCheck = restoredChapterKey && chapterCheck?.key === restoredChapterKey && chapterCheck.attempt === chapterCheckAttempt ? chapterCheck : null;
  const checkingSavedChapter = !!restoredChapterKey && !currentChapterCheck;
  const savedChapterCheckFailed = !!currentChapterCheck && !currentChapterCheck.choice;
  const chapterAttachment = currentChapterCheck?.choice ?? draft.attachment;
  const chapterChoicesById = new Map<string, AttachmentChoice['chapters'][number]>();
  const ambiguousChapterIds = new Set<string>();
  for (const chapter of chapterAttachment?.chapters ?? []) {
    if (!chapter || typeof chapter.id !== 'string' || !chapter.id.trim()) continue;
    const earlier = chapterChoicesById.get(chapter.id);
    if (!earlier) chapterChoicesById.set(chapter.id, chapter);
    else if (earlier.index !== chapter.index || readAttachmentChapterLabel(earlier) !== readAttachmentChapterLabel(chapter)) {
      ambiguousChapterIds.add(chapter.id);
    }
  }
  const visibleChapterChoices = [...chapterChoicesById.values()].filter(chapter => !ambiguousChapterIds.has(chapter.id));
  const attachedChapterAmbiguous = !!draft.chapterId && ambiguousChapterIds.has(draft.chapterId);
  const ambiguousChapterNotice = useId();
  const attachedChapter = visibleChapterChoices.find(chapter => chapter.id === draft.chapterId);
  const attachedChapterMissing = !!chapterAttachment && !!draft.chapterId && !attachedChapter;
  const linkedChapterMissing = attachedChapterMissing && chapterAttachment?.bookId === bookId && draft.chapterId === chapterId;
  const chapterAttachmentBlocked = !editing && (checkingSavedChapter || savedChapterCheckFailed || attachedChapterMissing);
  const chapterChoice = useRef<HTMLSelectElement>(null);
  const chapterCheckStatus = useRef<HTMLParagraphElement>(null);
  const chapterCheckRetry = useRef<HTMLButtonElement>(null);
  const pendingChapterRetryFocus = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const trigger = pendingChapterRetryFocus.current;
    if (!trigger) return;
    const active = document.activeElement;
    if (active !== document.body && active !== trigger && active !== chapterCheckStatus.current) {
      pendingChapterRetryFocus.current = null;
      return;
    }
    if (!checkingSavedChapter) pendingChapterRetryFocus.current = null;
    const target = checkingSavedChapter ? chapterCheckStatus.current
      : savedChapterCheckFailed ? chapterCheckRetry.current : chapterChoice.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }, [checkingSavedChapter, savedChapterCheckFailed]);

  const [query, setLookupQuery] = useState('');
  const [attachmentComposition, setAttachmentComposition] = useState<string | null>(null);
  const composingAttachmentQuery = useRef(false);
  const lookupLimit = 100;
  const lookupOverLimit = Math.max(query.length - lookupLimit, 0);
  const [choices, setChoices] = useState<AttachmentChoice[]>([]);
  const storyContexts = React.useMemo(() => attachmentContexts(choices), [choices]);
  const [pickedStoryContext, setPickedStoryContext] = useState<{ bookId: string; detail: AttachmentContext } | null>(null);
  const attachedBook = draft.attachment?.bookId;
  const attachedStoryContext = attachedBook ? storyContexts.get(attachedBook)
    ?? (pickedStoryContext?.bookId === attachedBook ? pickedStoryContext.detail : null) : null;
  const [attachmentOption, setAttachmentOption] = useState(0);
  const attachmentSearch = useRef<HTMLInputElement>(null);
  const attachmentErrorId = useId();
  const titleInputId = useId();
  const audienceId = useId();
  const titleLengthId = useId();
  const titlePasteWarningId = useId();
  const titleErrorId = useId();
  const [titlePasteWarning, setTitlePasteWarning] = useState(0);
  const bodyLengthId = useId();
  const bodyErrorId = useId();
  const bodyLength = draft.body.trim().length;
  const bodyOverLimit = Math.max(0, bodyLength - 5000);
  const bodyMeter = <small id={bodyLengthId} role={bodyOverLimit ? 'status' : undefined}>{bodyLength.toLocaleString()}/{(5000).toLocaleString()} · Plain text{bodyOverLimit ? ` · Shorten your post by ${bodyOverLimit.toLocaleString()} ${bodyOverLimit === 1 ? 'character' : 'characters'} before saving.` : ''}</small>;
  const pollOptionsErrorId = useId();
  const [pollPasteWarningIndex, setPollPasteWarningIndex] = useState<number | null>(null);
  const [pollPasteExcess, setPollPasteExcess] = useState(0);
  const lookupLimitId = useId();
  const attachmentList = useRef<HTMLDivElement>(null);
  const attachmentOptions = () => Array.from(attachmentList.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
  const moveAttachmentFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape'].includes(event.key)) return;
    const options = attachmentOptions();
    const current = options.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    event.preventDefault();
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (event.repeat) return;
    }
    if (event.key === 'Escape' || (event.key === 'ArrowUp' && current === 0)) {
      const field = attachmentSearch.current;
      const pane = field?.closest<HTMLElement>('.community-modal');
      if (!field || !pane) return;
      field.focus({ preventScroll: true });
      const frame = pane.getBoundingClientRect();
      const header = pane.querySelector('.community-modal-header');
      const top = Math.max(frame.top, header?.getBoundingClientRect().bottom ?? frame.top) + 8;
      const bottom = frame.bottom - 8;
      const bounds = field.getBoundingClientRect();
      if (bottom > top && (bounds.top < top || bounds.bottom > bottom)) {
        pane.scrollBy({ top: bounds.top < top ? bounds.top - top : bounds.bottom - bottom, behavior: 'instant' });
      }
      return;
    }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : Math.max(0, Math.min(options.length - 1, current + (event.key === 'ArrowUp' ? -1 : 1)));
    options[next]?.focus();
  };
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [lookupPartial, setLookupPartial] = useState(false);
  const [linkedLookupUnconfirmed, setLinkedLookupUnconfirmed] = useState(false);
  const [retryingLookup, setRetryingLookup] = useState(false);
  const lookupRetryButton = useRef<HTMLButtonElement>(null);
  const lookupEmpty = useRef<HTMLParagraphElement>(null);
  const lookupRetryStarted = useRef(false);
  const setQuery = (next: string) => {
    if (next !== query) setRetryingLookup(false);
    setLookupQuery(next);
  };
  useLayoutEffect(() => {
    if (!retryingLookup || !lookupRetryStarted.current || lookupLoading) return;
    lookupRetryStarted.current = false;
    if (!lookupFailed && document.activeElement === lookupRetryButton.current) {
      (attachmentOptions()[0] || lookupEmpty.current || attachmentSearch.current)?.focus();
    }
    setRetryingLookup(false);
  }, [retryingLookup, lookupLoading, lookupFailed]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const pollOptionValues = new Map<string, number>();
  let repeatedPollOption: number | undefined;
  const invalidPollOption = errors.pollOptions ? draft.pollOptions?.findIndex((option, index) => {
    const trimmed = option.trim();
    const text = pollChoiceKey(trimmed);
    if (!trimmed || trimmed.length > 100) return true;
    repeatedPollOption = pollOptionValues.get(text);
    if (repeatedPollOption !== undefined) return true;
    pollOptionValues.set(text, index);
    return false;
  }) ?? -1 : -1;
  const pollOptionsFeedback = repeatedPollOption === undefined ? errors.pollOptions
    : `Option ${(invalidPollOption + 1).toLocaleString()} repeats option ${(repeatedPollOption + 1).toLocaleString()}. Enter a different choice.`;
  const formRef = useRef<HTMLFormElement>(null);
  const pollOptionFocus = useRef<{ index: number; trigger: HTMLButtonElement } | null>(null);
  useLayoutEffect(() => {
    const target = pollOptionFocus.current;
    if (!target) return;
    pollOptionFocus.current = null;
    if (document.activeElement !== target.trigger && document.activeElement !== document.body) return;
    const option = formRef.current?.querySelector<HTMLInputElement>(`[data-poll-option-index="${target.index}"]`);
    if (!option) return;
    option.focus({ preventScroll: true });
    const panel = option.closest('.community-modal');
    const header = panel?.querySelector('.community-modal-header')?.getBoundingClientRect();
    const bounds = option.getBoundingClientRect();
    if (bounds.top < (header?.bottom ?? 0) || bounds.bottom > (panel?.getBoundingClientRect().bottom ?? window.innerHeight)) {
      option.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
  }, [draft.pollOptions]);
  const didChooseInitialAttachment = useRef(false);
  const [error, setError] = useState('');
  const [editNeedsCheck, setEditNeedsCheck] = useState(false);
  const [pending, setPending] = useState(false);
  const publishButton = useRef<HTMLButtonElement>(null);
  const unconfirmedNotice = useRef<HTMLDivElement>(null);
  const unconfirmedNoticeId = useId();
  const focusPublicationNotice = useRef(false);
  const unconfirmedCircleId = !editing ? draft.unconfirmedPublishCircleId : undefined;
  const unconfirmedCircle = circles.find(circle => circle.id === unconfirmedCircleId);
  useLayoutEffect(() => {
    if (!unconfirmedCircleId || pending || !focusPublicationNotice.current) return;
    focusPublicationNotice.current = false;
    if (document.activeElement !== document.body && document.activeElement !== publishButton.current) return;
    unconfirmedNotice.current?.focus({ preventScroll: true });
    unconfirmedNotice.current?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }, [unconfirmedCircleId, pending]);
  const [formatHelp, setFormatHelp] = useState<PostType | null>(null);
  const formatHelpText = useRef<HTMLParagraphElement>(null);
  const pendingFormatFocus = useRef<{ type: PostType; trigger: HTMLElement } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingFormatFocus.current;
    if (!pending || draft.type !== pending.type) return;
    pendingFormatFocus.current = null;
    if (document.activeElement !== document.body && document.activeElement !== pending.trigger) return;
    formRef.current?.querySelector<HTMLButtonElement>(`[data-post-format="${pending.type}"]`)?.focus();
  }, [draft.type, draft.circleId]);
  const [linkedChoice, setLinkedChoice] = useState<{ choice: AttachmentChoice; type: PostType } | null>(null);
  const [attachmentNotice, setAttachmentNotice] = useState<{ title: string; next: string } | null>(null);
  const attachedStoryHeading = useRef<HTMLElement>(null);
  const recoveredContextFocus = useRef<{ target: 'story' | 'circle'; id: string; trigger: HTMLButtonElement } | null>(null);
  useLayoutEffect(() => {
    const pending = recoveredContextFocus.current;
    if (!pending || (pending.target === 'story' ? draft.attachment?.bookId : draft.circleId) !== pending.id) return;
    recoveredContextFocus.current = null;
    if (document.activeElement !== document.body && document.activeElement !== pending.trigger) return;
    const target = pending.target === 'story' ? attachedStoryHeading.current : circlePicker.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }, [draft.attachment?.bookId, draft.circleId]);
  const circleName = (circle: Circle) => readableAttachmentText(circle.name) || 'Unnamed circle';
  const circleNameCounts = new Map<string, number>();
  for (const circle of circles) {
    const key = attachmentContextKey(circleName(circle));
    circleNameCounts.set(key, (circleNameCounts.get(key) ?? 0) + 1);
  }
  const circleDestinationLabel = (circle: Circle) =>
    (circleNameCounts.get(attachmentContextKey(circleName(circle))) ?? 0) > 1
      ? `${circleName(circle)} · ${circle.slug}` : circleName(circle);
  const selectedCircle = circles.find(circle => circle.id === draft.circleId);
  const contextCircle = circles.find(circle => circle.id === initialCircleId);
  const restoredInDifferentCircle = !editing && recovery.restored && selectedCircle && contextCircle
    && draft.circleId === restoredCircleId.current && contextCircle.id !== selectedCircle.id;
  const allowed = selectedCircle?.allowedPostTypes || [];
  const formatsUnavailable = !editing && !!selectedCircle && !allowed.length;
  const rawFormats: unknown = rawCircles.find(circle => circle.id === draft.circleId)?.allowedPostTypes;
  const noPostingFormats = formatsUnavailable && Array.isArray(rawFormats) && rawFormats.length === 0;
  const formatsUnavailableId = useId();
  const differingLinkedChoice = recovery.restored && draft.attachment && linkedChoice && linkedChoice.choice.bookId === bookId
    && linkedChoice.type === draft.type && draft.attachment.bookId !== bookId ? linkedChoice.choice : null;
  const restoredDestination = !editing && recovery.restored && !!draft.circleId && draft.circleId === restoredCircleId.current;
  const draftCircleUnavailable = restoredDestination && directoryState === 'ready' && !selectedCircle;
  const draftCircleUnverified = restoredDestination && (directoryState === 'loading' || directoryState === 'error');
  const draftCircleUnconfirmed = restoredDestination && directoryState === 'partial' && !selectedCircle;
  const draftCircleBlocked = draftCircleUnavailable || draftCircleUnverified || draftCircleUnconfirmed;
  const missingNewPostDirectory = !editing && !restoredDestination && !circles.length && directoryState !== 'ready';
  const draftCircleNoticeId = useId();
  const draftCirclePlaceholder = draftCircleUnavailable ? 'Previous circle unavailable'
    : draftCircleUnconfirmed ? 'Previous circle not confirmed'
    : directoryState === 'loading' ? 'Checking your draft’s circle…' : 'Couldn’t check your draft’s circle';
  const circlePicker = useRef<HTMLSelectElement>(null);
  const circleFormatNoticeId = useId();
  const [circleFormatProposal, setCircleFormatProposal] = useState<{ circleId: string; type: PostType } | null>(null);
  const proposedCircle = circles.find(circle => circle.id === circleFormatProposal?.circleId);
  const pendingCircleFormat = proposedCircle && circleFormatProposal && selectedCircle && !draftCircleBlocked
    ? circleFormatProposal : null;
  const changingFormatHere = pendingCircleFormat?.circleId === draft.circleId;
  const keepFormatButton = useRef<HTMLButtonElement>(null);
  const focusFormatButton = (type: PostType) => {
    const button = formRef.current?.querySelector<HTMLButtonElement>(`[data-post-format="${type}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'center', behavior: 'instant' });
  };
  const focusCirclePicker = () => {
    const picker = circlePicker.current;
    picker?.focus({ preventScroll: true });
    if (picker) {
      const pane = picker.closest<HTMLElement>('.community-modal');
      if (pane) revealPlanningFieldFeedback(picker, picker.id,
        { element: pane, stickyStart: '.community-modal-header' });
    }
  };
  const circleCheckStatus = useRef<HTMLDivElement>(null);
  const circleRetryButton = useRef<HTMLButtonElement>(null);
  const pendingCircleRetryFocus = useRef<{ trigger: HTMLButtonElement; waiting: boolean } | null>(null);
  useLayoutEffect(() => {
    const pendingRetry = pendingCircleRetryFocus.current;
    if (!pendingRetry) return;
    if ((directoryState === 'error' || directoryState === 'partial') && !pendingRetry.waiting && pendingRetry.trigger.isConnected) return;
    const active = document.activeElement;
    if (active !== document.body && active !== pendingRetry.trigger && active !== circleCheckStatus.current) {
      pendingCircleRetryFocus.current = null;
      return;
    }
    if (directoryState === 'loading') pendingRetry.waiting = true;
    else pendingCircleRetryFocus.current = null;
    const target = directoryState === 'loading' ? circleCheckStatus.current
      : circleRetryButton.current ?? circlePicker.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }, [directoryState]);
  const patch = (value: Partial<PostDraft>) => {
    setDraft(previous => ({ ...previous, ...value }));
    setErrors(previous => {
      const remaining = { ...previous };
      for (const key of Object.keys(value)) delete remaining[key];
      return remaining;
    });
  };
  const changeFormat = (type: PostType, circleId = draft.circleId) => {
    if (draftCircleUnverified) return;
    setCircleFormatProposal(null);
    if (type !== draft.type) {
      setLinkedChoice(null);
      setPollPasteWarningIndex(null);
      setErrors(previous => {
        const leavingPoll = draft.type === 'POLL';
        const titleError = previous.title ? validatePost({ ...draft, type, circleId }).title : undefined;
        if (!previous.attachment && !(leavingPoll && previous.pollOptions) && titleError === previous.title) return previous;
        const remaining = { ...previous };
        // A required empty title can become valid, but an entered title
        // still has to meet the display length regardless of the format.
        if (titleError) remaining.title = titleError;
        else delete remaining.title;
        // A different format has different attachment requirements. Do not
        // show the old format's error beside a now-optional story picker.
        delete remaining.attachment;
        if (leavingPoll) delete remaining.pollOptions;
        return remaining;
      });
    }
    const attachment = draft.attachment;
    const incompatible = attachment && (
      (type === 'RELEASE' && !attachment.owned) || (type === 'RECOMMENDATION' && attachment.owned)
    );
    setAttachmentNotice(incompatible ? {
      title: readableAttachmentTitle(attachment.title),
      next: type === 'RELEASE' ? 'Choose one of your published stories for a Release.' : 'Choose a published story by another author for a Recommendation.',
    } : null);
    patch(incompatible ? { circleId, type, attachment: null, chapterId: undefined } : { circleId, type });
  };
  const reviewFirstIssue = () => {
    const form = formRef.current;
    const control = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const target = control || form?.querySelector<HTMLElement>('.community-field-error');
    target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    control?.focus({ preventScroll: true });
  };
  useEffect(() => { if (!draft.circleId && circles.length) setDraft(previous => ({ ...previous, ...composerDefaults(circles, initialCircleId, previous.type) })); }, [circles, initialCircleId, draft.circleId]);
  useEffect(() => {
    if (editing) return;
    if (lookupOverLimit) {
      setLookupLoading(false);
      setLookupError('');
      setLookupFailed(false);
      setLookupPartial(false);
      setLinkedLookupUnconfirmed(false);
      return;
    }
    const controller = new AbortController();
    setLookupLoading(true); setLookupError(''); setLookupFailed(false); setLookupPartial(false);
    setLinkedLookupUnconfirmed(false);
    const timeout = window.setTimeout(() => {
      const initialBookId = !query && !didChooseInitialAttachment.current ? bookId : undefined;
      api.getAttachments({ q: query || undefined, owned: draft.type === 'RELEASE' ? true : undefined, bookId: initialBookId }, controller.signal).then(items => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(items)) throw new Error('WordWeft couldn’t read the story results. Try loading them again.');
        const seen = new Set<string>();
        let partial = false;
        const readable = items.flatMap(item => {
          if (!item || typeof item.bookId !== 'string' || !item.bookId.trim() || typeof item.owned !== 'boolean' || !Array.isArray(item.chapters)) {
            partial = true;
            return [];
          }
          if (seen.has(item.bookId)) return [];
          seen.add(item.bookId);
          const chapters = item.chapters.filter(chapter => chapter && typeof chapter.id === 'string' && chapter.id.trim());
          partial ||= chapters.length !== item.chapters.length;
          const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Untitled story';
          const authorName = typeof item.authorName === 'string' && item.authorName.trim() ? item.authorName.trim() : '';
          return [{ ...item, title, authorName, chapters }];
        });
        if (items.length && !readable.length) throw new Error('WordWeft couldn’t read the story results. Try loading them again.');
        const eligible = draft.type === 'RELEASE' ? readable.filter(item => item.owned)
          : draft.type === 'RECOMMENDATION' ? readable.filter(item => !item.owned) : readable;
        setAttachmentOption(0);
        setLookupPartial(partial);
        setChoices(eligible);
        if (initialBookId && !didChooseInitialAttachment.current) {
          const initial = eligible.find(item => item.bookId === initialBookId);
          if (initial) {
            didChooseInitialAttachment.current = true;
            setLinkedChoice({ choice: initial, type: draft.type });
            setDraft(previous => previous.attachment ? previous : {
              ...previous, attachment: initial,
              // Keep the requested chapter as an unresolved choice until the writer chooses a destination.
              chapterId: previous.chapterId,
            });
          } else if (partial && !readable.some(item => item.bookId === initialBookId)) {
            setLinkedLookupUnconfirmed(true);
            setLookupError('WordWeft couldn’t confirm the linked story from these results. Retry to check it again.');
          } else setLookupError('This story is not available for this format. Choose another published story.');
        }
      }).catch(err => { if (!controller.signal.aborted) { setLookupError(communityError(err)); setLookupFailed(true); } }).finally(() => { if (!controller.signal.aborted) { lookupRetryStarted.current = true; setLookupLoading(false); } });
    }, query ? 300 : 0);
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [query, draft.type, bookId, editing, lookupAttempt, lookupOverLimit]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (pending || draftCircleBlocked || formatsUnavailable || chapterAttachmentBlocked || unconfirmedCircleId || pendingCircleFormat) return;
    const keyboard = (event.nativeEvent as SubmitEvent).submitter?.matches(':focus-visible') ?? false;
    const validation = validatePost(editing ? { ...draft, attachment: { owned: draft.type === 'RELEASE' } as AttachmentChoice } : draft);
    // Editing changes text and warnings, not the published poll options or attachment.
    if (editing) delete validation.pollOptions;
    if (!editing && !allowed.includes(draft.type)) validation.type = 'Choose a format supported by this circle.';
    setErrors(validation); setError(''); setEditNeedsCheck(false);
    if (Object.keys(validation).length) return;
    setPending(true);
    try {
      const edit = editing ? { title: draft.title?.trim() || undefined, body: draft.body.trim(), contentWarnings: draft.contentWarnings } : null;
      const post = editing && edit ? await api.editPost(editing.id, edit) : await api.createPost(postPayload(draft));
      const intendedWarnings = new Set(edit?.contentWarnings);
      if (!post || typeof post.id !== 'string' || !post.id.trim() || (editing && post.id !== editing.id)
          || post.circle?.id !== (editing?.circle.id ?? draft.circleId) || post.type !== draft.type
          || typeof post.body !== 'string' || post.status !== 'ACTIVE'
          || typeof post.author?.id !== 'string' || typeof post.author?.name !== 'string'
          || !Array.isArray(post.author.badges) || !Array.isArray(post.contentWarnings) || !Array.isArray(post.pollOptions)
          // A same-post response can still reflect an edit from a different session.
          || (edit && (post.body.trim() !== edit.body || (post.title != null && typeof post.title !== 'string')
            || (typeof post.title === 'string' ? post.title.trim() || undefined : undefined) !== edit.title
            || new Set(post.contentWarnings).size !== intendedWarnings.size
            || post.contentWarnings.some(warning => !intendedWarnings.has(warning))))) {
        throw new Error(editing
          ? 'WordWeft didn’t confirm these edits. Your draft is still here. Check the post before trying again.'
          : 'WordWeft didn’t confirm this post. Your draft is still here. Check the circle before trying again.');
      }
      recovery.clear(); onSaved(post, keyboard); onClose();
    } catch (err) {
      const definitiveRejection = api.isDefinitiveCommunityRejection(err);
      if (!editing && !definitiveRejection) {
        focusPublicationNotice.current = keyboard;
        patch({ unconfirmedPublishCircleId: draft.circleId });
      } else {
        if (editing && !definitiveRejection) setEditNeedsCheck(true);
        setError(communityError(err));
      }
    } finally { setPending(false); }
  };
  return <CommunityModal title={editing ? 'Edit your post' : 'Create a post'} onClose={onClose} busy={pending}>
    <form ref={formRef} className="community-composer" onSubmit={submit} aria-busy={pending} onKeyDown={event => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
        || !(event.target instanceof HTMLInputElement) || event.target.id !== titleInputId) return;
      // Advance from the title without triggering the publish button.
      event.preventDefault();
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const body = document.getElementById(`${bodyLengthId}-field`);
      if (!(body instanceof HTMLTextAreaElement) || !event.currentTarget.contains(body) || body.disabled) return;
      body.focus({ preventScroll: true });
      const panel = body.closest<HTMLElement>('.community-modal');
      if (panel) {
        const bounds = body.getBoundingClientRect();
        const frame = panel.getBoundingClientRect();
        const top = Math.max(frame.top, panel.querySelector('.community-modal-header')?.getBoundingClientRect().bottom ?? frame.top) + 8;
        const bottom = Math.min(frame.bottom, window.innerHeight) - 8;
        const visibleHeight = Math.min(bounds.height, Math.max(0, bottom - top));
        if (bounds.top < top || bounds.top + visibleHeight > bottom) panel.scrollBy({ top: bounds.top - top, behavior: 'instant' });
      }
    }}>
      <fieldset className="ww-pending-fields" disabled={pending} aria-label="Post details">
      <p className="community-form-intro">{draft.type === 'RELEASE' ? 'Share a published story or chapter with your readers.' : draft.type === 'POLL' ? 'Ask a question and give the community a few ways to answer.' : draft.type === 'WORKSHOP' ? 'Share an excerpt and explain the feedback you’re looking for.' : draft.type === 'RECOMMENDATION' ? 'Give another writer’s story a place in the conversation.' : 'Share a moment from your reading or writing life.'}</p>
      {restoredInDifferentCircle && !draftCircleUnverified && <div role="status" className="community-publish-audience">
        <p>This draft is set to <bdi dir="auto">{circleDestinationLabel(selectedCircle)}</bdi>. You opened the composer from <bdi dir="auto">{circleDestinationLabel(contextCircle)}</bdi>.</p>
        <button type="button" className="community-button" onClick={event => {
          const type = contextCircle.allowedPostTypes.includes(draft.type) ? draft.type : contextCircle.allowedPostTypes[0] || 'UPDATE';
          setFormatHelp(null);
          if (type !== draft.type) {
            setCircleFormatProposal({ circleId: contextCircle.id, type });
            const button = event.currentTarget;
            const pane = button.closest<HTMLElement>('.community-modal');
            if (pane) revealPlanningFieldFeedback(button, circleFormatNoticeId, { element: pane, stickyStart: '.community-modal-header' });
            return;
          }
          if (event.detail === 0 && document.activeElement === event.currentTarget) {
            recoveredContextFocus.current = { target: 'circle', id: contextCircle.id, trigger: event.currentTarget };
          }
          changeFormat(type, contextCircle.id);
        }}>Use <bdi dir="auto">{circleDestinationLabel(contextCircle)}</bdi></button>
      </div>}
      {formatsUnavailable && <div id={formatsUnavailableId} className="community-publish-audience" role="status">
        <p>{noPostingFormats ? 'This circle has no available posting formats. Choose another circle.'
          : 'Posting formats for this circle couldn’t be confirmed. Retry circles or choose another circle.'}</p>
        {!noPostingFormats && onRetryDirectory && <button type="button" className="community-button min-h-11"
          aria-disabled={directoryState === 'loading' || undefined} onClick={() => { if (directoryState !== 'loading') onRetryDirectory(); }}>
          {directoryState === 'loading' ? 'Checking circles…' : 'Retry circle formats'}
        </button>}
      </div>}
      {(draftCircleBlocked || missingNewPostDirectory) && <div ref={circleCheckStatus} tabIndex={-1} className="community-publish-audience" role="status" id={draftCircleNoticeId}>
        <p>{missingNewPostDirectory ? directoryState === 'loading' ? 'Checking available circles…'
          : 'Available circles couldn’t load. Retry the circle list to choose where to post.'
          : draftCircleUnavailable ? 'Your draft’s previous circle is no longer available. Choose an available circle to continue. Your draft is still here.'
          : draftCircleUnconfirmed ? 'We couldn’t confirm your draft’s previous circle from the choices we received. Retry or choose a circle shown here. Your draft is still here.'
          : directoryState === 'loading' ? 'Checking where this draft can be posted. Your draft is still here.'
          : 'Couldn’t check where this draft can be posted. Your draft is still here.'}</p>
        {(draftCircleUnconfirmed || draftCircleUnverified && directoryState === 'error' || missingNewPostDirectory && directoryState !== 'loading') && onRetryDirectory && <button ref={circleRetryButton} type="button" className="community-button" onClick={event => {
          if (event.detail === 0 && document.activeElement === event.currentTarget) {
            pendingCircleRetryFocus.current = { trigger: event.currentTarget, waiting: false };
          }
          onRetryDirectory();
        }}>Retry circles</button>}
      </div>}
      {!editing && <><label className="community-field">Circle<select ref={circlePicker} id={`${circleFormatNoticeId}-picker`} aria-label="Circle" aria-describedby={draftCircleBlocked || missingNewPostDirectory ? draftCircleNoticeId : pendingCircleFormat ? circleFormatNoticeId : undefined} disabled={draftCircleUnverified} value={draft.circleId} onChange={event => { const circle = circles.find(item => item.id === event.target.value); if (draftCircleBlocked && !circle) return; const type = circle?.allowedPostTypes.includes(draft.type) ? draft.type : circle?.allowedPostTypes[0] || 'UPDATE';
        if (circle && selectedCircle && !draftCircleBlocked && type !== draft.type) {
          setCircleFormatProposal({ circleId: circle.id, type });
          const picker = event.currentTarget;
          const pane = picker.closest<HTMLElement>('.community-modal');
          if (pane) revealPlanningFieldFeedback(picker, circleFormatNoticeId, { element: pane, stickyStart: '.community-modal-header' });
        } else {
          changeFormat(type, event.target.value);
        }
        setFormatHelp(null); }} aria-invalid={!!errors.circleId}><option value="">Choose a circle</option>{draftCircleBlocked && (!selectedCircle || draftCircleUnverified) && <option disabled value={draft.circleId}>{draftCirclePlaceholder}</option>}{circles.filter(circle => !(draftCircleUnverified && circle.id === draft.circleId)).map(circle => <option key={circle.id} value={circle.id} dir="auto">{circleDestinationLabel(circle)}</option>)}</select>{errors.circleId && <small className="community-field-error">{errors.circleId}</small>}</label>
      {pendingCircleFormat && proposedCircle && <div className="community-publish-audience">
        <p id={circleFormatNoticeId} role="status">{changingFormatHere ? <>Changing this post from {POST_LABELS[draft.type]} to {POST_LABELS[pendingCircleFormat.type]} will change what can be attached.</> : <>Moving to <bdi dir="auto">{circleDestinationLabel(proposedCircle)}</bdi> changes this post from {POST_LABELS[draft.type]} to {POST_LABELS[pendingCircleFormat.type]}.</>}{draft.type === 'POLL' && ' This format won’t post your poll options.'}{draft.attachment && ((pendingCircleFormat.type === 'RELEASE' && !draft.attachment.owned) || (pendingCircleFormat.type === 'RECOMMENDATION' && draft.attachment.owned)) && <> This also removes “<bdi dir="auto">{readableAttachmentTitle(draft.attachment.title)}</bdi>” from your draft.</>}</p>
        <div className="flex flex-wrap gap-2">
          <button ref={keepFormatButton} type="button" className="community-button min-h-11" onClick={() => {
            setCircleFormatProposal(null);
            if (changingFormatHere) focusFormatButton(draft.type); else focusCirclePicker();
          }}>{changingFormatHere ? 'Keep current format and attachment' : 'Keep current circle and format'}</button>
          <button type="button" aria-describedby={circleFormatNoticeId} className="community-button min-h-11" onClick={() => {
            changeFormat(pendingCircleFormat.type, pendingCircleFormat.circleId);
            if (changingFormatHere) focusFormatButton(pendingCircleFormat.type); else focusCirclePicker();
          }}>{changingFormatHere ? 'Switch to' : 'Move and use'} {POST_LABELS[pendingCircleFormat.type]}</button>
        </div>
      </div>}
      <fieldset className="community-formats"><legend>Post format</legend><p id="community-format-guidance" className="community-muted">Outlined formats need a different circle. Select one to see where it is available.</p><div>{(Object.keys(POST_LABELS) as PostType[]).map(type => <button key={type} type="button" data-post-format={type} aria-pressed={draft.type === type} className="inline-flex items-center gap-1.5" data-unavailable={!allowed.includes(type) || undefined} aria-describedby={!allowed.includes(type) ? 'community-format-guidance' : undefined} onClick={event => {
        if (!allowed.includes(type)) {
          setFormatHelp(type);
          const trigger = event.currentTarget;
          const keyboard = event.detail === 0;
          requestAnimationFrame(() => {
            const help = formatHelpText.current;
            if (!help?.isConnected || (keyboard && document.activeElement !== trigger)) return;
            if (keyboard) help.focus({ preventScroll: true });
            help.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          });
          return;
        }
        setFormatHelp(null);
        const incompatible = draft.attachment && (
          (type === 'RELEASE' && !draft.attachment.owned) || (type === 'RECOMMENDATION' && draft.attachment.owned)
        );
        if (selectedCircle && !draftCircleBlocked && type !== draft.type && incompatible) {
          setCircleFormatProposal({ circleId: draft.circleId, type });
          const trigger = event.currentTarget;
          const keyboard = event.detail === 0;
          requestAnimationFrame(() => {
            const keep = keepFormatButton.current;
            if (!keep?.isConnected || (keyboard && document.activeElement !== trigger)) return;
            if (keyboard) keep.focus({ preventScroll: true });
            keep.scrollIntoView({ block: 'center', behavior: 'instant' });
          });
          return;
        }
        changeFormat(type);
      }}>{draft.type === type && <Check size={14} aria-hidden="true" data-post-format-selected className="shrink-0" />}{POST_LABELS[type]}</button>)}</div>{formatHelp && <div className="community-format-help" role="status"><p ref={formatHelpText} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2">{selectedCircle ? `${POST_LABELS[formatHelp]} posts are not available in ${circleDestinationLabel(selectedCircle)}.` : 'Choose a circle to see its available post formats.'}{formatHelp === 'RELEASE' ? ' Releases need one of your published stories.' : formatHelp === 'RECOMMENDATION' ? ' Recommendations feature another writer’s published story.' : ''}</p><div>{circles.filter(circle => circle.allowedPostTypes.includes(formatHelp)).map(circle => <button key={circle.id} type="button" onClick={event => {
          if (event.detail === 0 && document.activeElement === event.currentTarget) {
            pendingFormatFocus.current = { type: formatHelp, trigger: event.currentTarget };
          }
          changeFormat(formatHelp, circle.id); setFormatHelp(null);
        }}>Use <bdi dir="auto">{circleDestinationLabel(circle)}</bdi></button>)}</div></div>}{attachmentNotice && <p className="community-muted [overflow-wrap:anywhere]" role="status">“<bdi dir="auto">{attachmentNotice.title}</bdi>” was removed. {attachmentNotice.next}</p>}{errors.type && <small className="community-field-error">{errors.type}</small>}</fieldset></>}
      <div className="community-field">
        <label htmlFor={titleInputId}>Title {['RELEASE', 'POLL', 'WORKSHOP'].includes(draft.type) ? '' : '(optional)'}</label>
        <input dir="auto" id={titleInputId} enterKeyHint="next" value={draft.title} maxLength={POST_TITLE_LIMIT}
          aria-describedby={[titleLengthId, titlePasteWarning && titlePasteWarningId, errors.title && titleErrorId].filter(Boolean).join(' ')}
          aria-invalid={!!errors.title} placeholder={draft.type === 'POLL' ? 'What would you like to ask?' : 'Give your conversation a heading'}
          aria-keyshortcuts={titlePasteWarning > 0 ? 'Escape' : undefined}
          onKeyDown={event => {
            if (titlePasteWarning <= 0 || event.key !== 'Escape' || event.defaultPrevented
              || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
              || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) setTitlePasteWarning(0);
          }}
          onChange={event => { setTitlePasteWarning(0); patch({ title: event.target.value }); }}
          onPaste={event => {
            const excess = pasteSingleLineWithinLimit(event, POST_TITLE_LIMIT, title => patch({ title }));
            setTitlePasteWarning(excess);
            const field = event.currentTarget;
            const panel = field.closest<HTMLElement>('.community-modal');
            if (excess > 0 && panel) {
              revealPlanningFieldFeedback(field, titlePasteWarningId, {
                element: panel, stickyStart: '.community-modal-header',
              });
            }
          }} />
        <small id={titleLengthId}>{draft.title.length.toLocaleString()}/{POST_TITLE_LIMIT.toLocaleString()} characters</small>
        {titlePasteWarning > 0 && <small id={titlePasteWarningId} role="status" className="community-field-error">Nothing was pasted. Shorten the copied text by {titlePasteWarning.toLocaleString()} {titlePasteWarning === 1 ? 'character' : 'characters'} to fit. Press Escape to clear this warning without closing the post.</small>}
        {errors.title && <small id={titleErrorId} className="community-field-error">{errors.title}</small>}
      </div>
      <div className="community-field"><label htmlFor={`${bodyLengthId}-field`}>{draft.type === 'WORKSHOP' ? 'Excerpt and feedback request' : 'Your post'}</label>{bodyOverLimit > 0 && bodyMeter}<textarea id={`${bodyLengthId}-field`} dir="auto" className="[unicode-bidi:plaintext]" rows={6} value={draft.body} onChange={event => {
        const field = event.currentTarget;
        patch({ body: field.value });
        const panel = field.closest<HTMLElement>('.community-modal');
        if (panel && bodyOverLimit === 0 && field.value.trim().length > 5000) {
          revealPlanningFieldFeedback(field, bodyLengthId, { element: panel, stickyStart: '.community-modal-header' });
        }
      }} placeholder={draft.type === 'WORKSHOP' ? 'Share an excerpt and tell us what kind of feedback would help.' : 'What’s on your reading or writing mind?'} aria-invalid={!!errors.body || bodyOverLimit > 0 || undefined} aria-describedby={errors.body ? bodyLengthId + " " + bodyErrorId : bodyLengthId} />{bodyOverLimit === 0 && bodyMeter}{errors.body && <small id={bodyErrorId} className="community-field-error">{errors.body}</small>}</div>
      {!editing && draft.type === 'POLL' && <fieldset className="community-poll-editor" tabIndex={-1} aria-invalid={!!errors.pollOptions && invalidPollOption < 0 || undefined} aria-describedby={errors.pollOptions && invalidPollOption < 0 ? pollOptionsErrorId : undefined}><legend>Poll options</legend>{draft.pollOptions?.map((option, index) => <div key={index}><label className="community-field"><span id={`${pollOptionsErrorId}-label-${index}`} className="sr-only">Option {(index + 1).toLocaleString()}</span><input dir="auto" aria-labelledby={`${pollOptionsErrorId}-label-${index}`} data-poll-option-index={index} maxLength={100} value={option} aria-invalid={index === invalidPollOption || undefined} aria-describedby={[index === invalidPollOption ? pollOptionsErrorId : '', index === pollPasteWarningIndex ? `${pollOptionsErrorId}-paste-${index}` : ''].filter(Boolean).join(' ') || undefined} placeholder={`Option ${(index + 1).toLocaleString()}`}
        onKeyDown={event => {
          if (pollPasteWarningIndex !== index || event.key !== 'Escape' || event.repeat || event.defaultPrevented ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          event.stopPropagation();
          setPollPasteWarningIndex(null);
        }}
        onChange={event => { if (pollPasteWarningIndex === index) setPollPasteWarningIndex(null); patch({ pollOptions: draft.pollOptions?.map((text, i) => i === index ? event.target.value : text) }); }}
        onPaste={event => {
          const excess = pasteSingleLineWithinLimit(event, 100, value => {
            patch({ pollOptions: draft.pollOptions?.map((text, i) => i === index ? value : text) });
          });
          if (excess > 0) setPollPasteExcess(excess);
          if (excess > 0) setPollPasteWarningIndex(index);
          else if (pollPasteWarningIndex === index) setPollPasteWarningIndex(null);
          const field = event.currentTarget;
          const panel = field.closest<HTMLElement>('.community-modal');
          if (excess > 0 && panel) {
            revealPlanningFieldFeedback(field, `${pollOptionsErrorId}-paste-${index}`, {
              element: panel, stickyStart: '.community-modal-header',
            });
          }
        }} />{index === invalidPollOption && pollOptionsFeedback && <small id={pollOptionsErrorId} className="community-field-error">{pollOptionsFeedback}</small>}{index === pollPasteWarningIndex && <small id={`${pollOptionsErrorId}-paste-${index}`} className="community-field-error" role="status">Nothing was pasted. Shorten this option by {pollPasteExcess.toLocaleString()} {pollPasteExcess === 1 ? 'character' : 'characters'} to fit.</small>}</label>{draft.pollOptions!.length > 2 && <button type="button" className="community-icon-button" aria-label={`Remove option ${(index + 1).toLocaleString()}`} onClick={event => {
        const options = draft.pollOptions!;
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
          pollOptionFocus.current = { index: Math.min(index, options.length - 2), trigger: event.currentTarget };
        }
        setPollPasteWarningIndex(null);
        patch({ pollOptions: options.filter((_, i) => i !== index) });
      }}><Trash2 size={16} /></button>}</div>)}{draft.pollOptions!.length < 6 && <button type="button" className="community-text-button min-h-11 px-2" onClick={event => {
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
          pollOptionFocus.current = { index: draft.pollOptions!.length, trigger: event.currentTarget };
        }
        patch({ pollOptions: [...draft.pollOptions!, ''] });
      }}><Plus size={15} /> Add option</button>}{invalidPollOption < 0 && pollOptionsFeedback && <small id={pollOptionsErrorId} className="community-field-error">{pollOptionsFeedback}</small>}<small role="status" className="community-muted">{draft.pollOptions!.length.toLocaleString()} of {(6).toLocaleString()} options.{draft.pollOptions!.length === 6 ? ' Remove one to add another.' : ''}</small><small>One vote per person. Votes cannot be changed.</small></fieldset>}
      {!editing && <fieldset className="community-attachment-picker"><legend><BookOpen size={16} /> Attach a published story {['RELEASE', 'RECOMMENDATION'].includes(draft.type) ? '(required)' : '(optional)'}</legend>
        <label className="community-field"><span className="sr-only">Search published stories</span><input type="search" dir="auto" className="[&::-webkit-search-cancel-button]:appearance-none" ref={attachmentSearch} value={attachmentComposition ?? query}
          onPaste={event => {
            const raw = event.clipboardData.getData('text/plain');
            const pasted = raw.replace(/[\r\n]+/g, ' ');
            if (pasted === raw) return;
            event.preventDefault();
            const input = event.currentTarget;
            input.setRangeText(pasted, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, 'end');
            if (composingAttachmentQuery.current) setAttachmentComposition(input.value);
            else setQuery(input.value);
          }}
          onCompositionStart={event => { composingAttachmentQuery.current = true; setAttachmentComposition(event.currentTarget.value); }}
          onCompositionEnd={event => {
            if (!composingAttachmentQuery.current) { event.currentTarget.value = query; return; }
            composingAttachmentQuery.current = false; setQuery(event.currentTarget.value); setAttachmentComposition(null);
          }}
          onChange={event => {
            if (composingAttachmentQuery.current) setAttachmentComposition(event.currentTarget.value);
            else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = query;
            else setQuery(event.currentTarget.value);
          }} aria-keyshortcuts={query ? "ArrowDown Enter Escape" : "ArrowDown Enter"} aria-invalid={lookupOverLimit > 0 || !!errors.attachment || undefined}
            aria-describedby={[lookupOverLimit > 0 && lookupLimitId, errors.attachment && attachmentErrorId].filter(Boolean).join(' ') || undefined} onKeyDown={event => {
            if (composingAttachmentQuery.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.defaultPrevented) return;
            if (event.key === 'Escape' && query && !event.repeat &&
                !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
              event.preventDefault();
              event.stopPropagation();
              setQuery('');
              return;
            }
            const enter = event.key === 'Enter';
            // Searching for an optional attachment must never submit the post.
            if (enter) event.preventDefault();
            if ((!enter && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const target = attachmentOptions()[0] || (enter && !lookupOverLimit && !lookupLoading && lookupFailed
              ? lookupRetryButton.current : enter && query.trim() ? lookupEmpty.current : null);
            if (!target) return;
            event.preventDefault();
            if (enter) {
              target.focus({ preventScroll: true });
              target.scrollIntoView({ block: 'center', behavior: 'instant' });
            } else target.focus();
          }} placeholder="Search stories by title…" /></label>
        {(attachmentComposition ?? query) && <button type="button" className="community-text-button !min-h-[44px] !min-w-[44px] rounded underline focus-visible:outline focus-visible:outline-2"
          aria-label="Clear published story search" onClick={() => {
            composingAttachmentQuery.current = false;
            setAttachmentComposition(null);
            setQuery('');
            const field = attachmentSearch.current;
            field?.focus({ preventScroll: true });
            requestAnimationFrame(() => {
              if (!field?.isConnected || document.activeElement !== field) return;
              const panel = field.closest('.community-modal');
              const panelBounds = panel?.getBoundingClientRect();
              const header = panel?.querySelector('.community-modal-header')?.getBoundingClientRect();
              const bounds = field.getBoundingClientRect();
              const top = Math.max(0, panelBounds?.top ?? 0, header?.bottom ?? 0);
              const bottom = Math.min(window.innerHeight, panelBounds?.bottom ?? window.innerHeight);
              if (bounds.top < top || bounds.bottom > bottom) {
                field.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
              }
            });
          }}>Clear search</button>}
        {lookupOverLimit > 0 && <p id={lookupLimitId} role="status" className="community-field-error">
          Search is {lookupOverLimit.toLocaleString()} {lookupOverLimit === 1 ? 'character' : 'characters'} over the {lookupLimit.toLocaleString()}-character limit.
        </p>}
        {!lookupOverLimit && lookupLoading && <p role="status">Looking up stories…</p>}
        {!lookupOverLimit && (lookupError || retryingLookup) && <div className="community-field-error">
          {lookupError && <p role="alert">{lookupError}</p>}
          {(lookupFailed || linkedLookupUnconfirmed || retryingLookup) && <button type="button" ref={lookupRetryButton} className="community-button" aria-disabled={retryingLookup || undefined}
            onClick={() => { if (!retryingLookup) { lookupRetryStarted.current = false; setRetryingLookup(true); setLookupAttempt(value => value + 1); } }}>
            {retryingLookup ? 'Retrying story lookup…' : 'Retry story lookup'}
          </button>}
        </div>}
        {!lookupOverLimit && !lookupLoading && !lookupFailed && lookupPartial && <p role="status" className="community-muted">Some published stories couldn’t be shown. {choices.length ? 'You can still choose from the available results.' : 'Try another search.'}</p>}
        {!lookupOverLimit && !lookupLoading && !lookupFailed && choices.length > 0 && <p className="community-muted" role="status">
          {new Intl.NumberFormat().format(choices.length)} {choices.length === 1 ? 'matching story' : 'matching stories'}
        </p>}
        {!lookupOverLimit && !lookupLoading && !lookupFailed && choices.length > 0 && <div ref={attachmentList} className="community-attachment-results" role="listbox" aria-label="Published story results" aria-keyshortcuts="Escape" onKeyDown={moveAttachmentFocus}>
          {choices.map((item, index) => {
            const visibleTitle = readableAttachmentTitle(item.title);
            const visibleAuthor = readableAttachmentText(item.authorName);
            const context = storyContexts.get(item.bookId);
            return <button key={item.bookId} type="button" role="option" tabIndex={attachmentOption === index ? 0 : -1} onFocus={() => setAttachmentOption(index)} className="focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2" aria-selected={draft.attachment?.bookId === item.bookId} onClick={() => {
            didChooseInitialAttachment.current = true;
            setAttachmentNotice(null);
            setLinkedChoice(null);
            setPickedStoryContext(context ? { bookId: item.bookId, detail: context } : null);
            const sameStoryChapter = draft.attachment?.bookId === item.bookId
              && item.chapters.some(chapter => chapter.id === draft.chapterId) ? draft.chapterId : undefined;
            patch({ attachment: item, chapterId: sameStoryChapter });
          }}>
            <ResilientImage src={item.coverUrl} alt="" aria-hidden="true" fallbackLabel={visibleTitle} variant="cover" className="community-attachment-cover" />
            <span><strong dir="auto" className="text-start">{visibleTitle}</strong><small>{visibleAuthor ? <>by <bdi dir="auto">{visibleAuthor}</bdi></> : 'Author unavailable'}</small>{context && <small className="block [overflow-wrap:anywhere]">{attachmentContextLabel(context)}</small>}</span>
            <i>{draft.attachment?.bookId === item.bookId ? 'Attached' : 'Attach'}</i>
          </button>;
          })}
        </div>}
        {!lookupOverLimit && !lookupLoading && !choices.length && !lookupError && <p className="community-muted rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" ref={lookupEmpty} tabIndex={-1}>No eligible published stories found.</p>}
        {differingLinkedChoice && <div className="community-publish-audience" role="status">
          <p>This draft still attaches “<bdi dir="auto">{readableAttachmentTitle(draft.attachment?.title)}</bdi>”. You opened it from “<bdi dir="auto">{readableAttachmentTitle(differingLinkedChoice.title)}</bdi>”.</p>
          <button type="button" className="community-button" onClick={event => {
            if (event.detail === 0 && document.activeElement === event.currentTarget) {
              recoveredContextFocus.current = { target: 'story', id: differingLinkedChoice.bookId, trigger: event.currentTarget };
            }
            patch({ attachment: differingLinkedChoice, chapterId: chapterId || undefined });
            setLinkedChoice(null);
          }}>Use <bdi dir="auto">{readableAttachmentTitle(differingLinkedChoice.title)}</bdi> instead</button>
        </div>}
        {draft.attachment && <div className="community-attached-summary"><span><strong ref={attachedStoryHeading} dir="auto" tabIndex={-1} className="rounded-sm text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{readableAttachmentTitle(draft.attachment.title)}</strong><small>Attached to this post</small>{attachedStoryContext && <small className="block [overflow-wrap:anywhere]">{attachmentContextLabel(attachedStoryContext)}</small>}</span><button type="button" className="min-h-[44px] min-w-[44px] rounded focus-visible:outline focus-visible:outline-2 shrink-0" onClick={() => { didChooseInitialAttachment.current = true; setLinkedChoice(null); patch({ attachment: null, chapterId: undefined }); attachmentSearch.current?.focus(); }}>Remove</button></div>}
        {chapterAttachment && <>
          <label className="community-field">Chapter (optional)<select ref={chapterChoice} value={draft.chapterId || ''} aria-describedby={chapterAttachmentBlocked ? chapterCheckNotice : ambiguousChapterIds.size ? ambiguousChapterNotice : undefined}
            aria-invalid={attachedChapterMissing && !checkingSavedChapter && !savedChapterCheckFailed || undefined}
            onChange={event => patch({ attachment: chapterAttachment, chapterId: event.target.value || undefined })}>
            <option value="">Whole story</option>
            {attachedChapterMissing && <option value={draft.chapterId} disabled>{attachedChapterAmbiguous ? (linkedChapterMissing ? "Linked chapter not confirmed" : "Saved chapter not confirmed") : (linkedChapterMissing ? "Linked chapter unavailable" : "Saved chapter unavailable")}</option>}
            {visibleChapterChoices.map(chapter => (
              <option key={chapter.id} dir="auto" value={chapter.id}>{readAttachmentChapterLabel(chapter)}</option>
            ))}
          </select></label>
          {chapterAttachmentBlocked
            ? <div><p id={chapterCheckNotice} ref={chapterCheckStatus} tabIndex={-1} role="status" className="community-muted rounded-sm focus-visible:outline focus-visible:outline-2">{checkingSavedChapter ? 'Checking the chapter saved in this draft…'
              : savedChapterCheckFailed ? 'WordWeft couldn’t check the chapter saved in this draft.'
              : attachedChapterAmbiguous ? (linkedChapterMissing ? 'The linked chapter has conflicting details. Choose a confirmed chapter or attach the whole story.'
                : 'The saved chapter has conflicting details. Choose a confirmed chapter or attach the whole story.')
              : linkedChapterMissing ? 'The chapter in this link isn’t available. Choose another chapter or attach the whole story.'
              : 'The chapter saved in this draft is no longer available. Choose another chapter or attach the whole story.'}</p>
              {savedChapterCheckFailed && <button ref={chapterCheckRetry} type="button" className="community-button min-h-11" onClick={event => {
                if (event.detail === 0 && document.activeElement === event.currentTarget) pendingChapterRetryFocus.current = event.currentTarget;
                setChapterCheckAttempt(value => value + 1);
              }}>Retry chapter check</button>}
            </div>
            : attachedChapter && <small className="[overflow-wrap:anywhere]">Attached chapter: <bdi dir="auto">{readAttachmentChapterLabel(attachedChapter)}</bdi></small>}
          {!chapterAttachmentBlocked && ambiguousChapterIds.size > 0 && <p id={ambiguousChapterNotice} role="status" className="community-muted">Some chapters have conflicting details, so they aren’t listed.</p>}
        </>}
        {errors.attachment && <small id={attachmentErrorId} className="community-field-error">{errors.attachment}</small>}
      </fieldset>}
      {editing && <p className="community-muted">The circle, format, attached story, and poll options cannot change after publishing.</p>}
      <fieldset className="community-warning-options"><legend>Content guidance</legend><p>A content warning hides the post and its attachment until a reader chooses to reveal them.</p><div>{Object.entries(WARNING_LABELS).map(([warning, label]) => <label key={warning}><input type="checkbox" checked={draft.contentWarnings?.includes(warning)} onChange={event => patch({ contentWarnings: event.target.checked ? [...draft.contentWarnings!, warning] : draft.contentWarnings?.filter(item => item !== warning) })} />{label}</label>)}</div></fieldset>
      {unconfirmedCircleId ? <div ref={unconfirmedNotice} id={unconfirmedNoticeId} tabIndex={-1} className="community-error [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2" role="alert">
        <strong>Publication wasn’t confirmed.</strong>
        <p>Your draft is still here. Check whether the post appeared before trying to publish again.</p>
        <a className="community-button inline-flex min-h-11 items-center" href={unconfirmedCircle ? `/community/circle/${encodeURIComponent(unconfirmedCircle.slug)}` : '/community'} target="_blank" rel="noopener noreferrer">Open {unconfirmedCircle ? <bdi dir="auto">{circleDestinationLabel(unconfirmedCircle)}</bdi> : 'Community'} (new tab)</a>
        <button type="button" className="community-button" onClick={event => {
          const keyboard = event.detail === 0;
          patch({ unconfirmedPublishCircleId: undefined });
          if (keyboard) requestAnimationFrame(() => {
            if (document.activeElement !== document.body) return;
            publishButton.current?.focus({ preventScroll: true });
            publishButton.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
          });
        }}>Allow another publish attempt</button>
      </div> : error && <div className="community-error [overflow-wrap:anywhere]" role="alert">
        <strong>{editing ? editNeedsCheck ? "Changes weren’t confirmed." : "Changes weren’t saved." : "Publication wasn’t confirmed."}</strong>
        <p dir="auto" className="mt-1 text-start">{error}</p>
        {editing && editNeedsCheck && <>
          <p>Your draft stays here. Check the current post before trying to save again.</p>
          <a className="community-button mt-2 inline-flex min-h-11 items-center" href={`/community/post/${encodeURIComponent(editing.id)}`} target="_blank" rel="noopener noreferrer">Check current post (new tab)</a>
        </>}
      </div>}
      <FormDraftNotice {...recovery} useStored={() => recovery.useStored(adopted => {
        restoredCircleId.current = adopted.circleId;
        setCircleFormatProposal(null);
      })} onDiscard={() => { setErrors({}); recovery.discard(); }} />
      {Object.keys(errors).length > 0 && <div className="community-error" role="alert"><p>{editing ? 'Changes weren’t saved. Your original post wasn’t changed.' : 'Not published.'} {['circleId', 'title', 'body', 'pollOptions', 'attachment', 'type'].map(key => key === 'pollOptions' ? pollOptionsFeedback : errors[key]).find(Boolean) ?? Object.values(errors)[0]}</p><button type="button" className="community-button" onClick={reviewFirstIssue}>Review the highlighted fields</button></div>}
      <p id={audienceId} className="community-publish-audience">{selectedCircle && !draftCircleBlocked
        ? editing ? <>This updates the post already visible in <bdi dir="auto">{selectedCircle.name}</bdi>.</>
          : <>Publishing to <bdi dir="auto">{circleDestinationLabel(selectedCircle)}</bdi> · Visible to the community</>
        : editing ? 'The original circle is unavailable.' : 'Choose where your conversation belongs before publishing.'}</p>
      </fieldset>
      <div className="community-dialog-actions"><button type="button" className="community-button" disabled={pending} onClick={onClose}>Cancel</button><button ref={publishButton} type="submit" onClick={event => {
        if (pending || unconfirmedCircleId || pendingCircleFormat) { event.preventDefault(); return; }
        const active = document.activeElement;
        if (event.detail === 0 && active instanceof HTMLInputElement && active.form === event.currentTarget.form) event.preventDefault();
      }} className="community-button primary aria-disabled:cursor-wait aria-disabled:opacity-70" aria-disabled={pending || !!unconfirmedCircleId || !!pendingCircleFormat || undefined} aria-busy={pending || undefined} aria-describedby={[audienceId, formatsUnavailable ? formatsUnavailableId : undefined, chapterAttachmentBlocked ? chapterCheckNotice : undefined, unconfirmedCircleId ? unconfirmedNoticeId : undefined, pendingCircleFormat ? circleFormatNoticeId : undefined].filter(Boolean).join(' ')} disabled={bodyOverLimit > 0 || draftCircleBlocked || formatsUnavailable || chapterAttachmentBlocked}>{pending ? editing ? 'Saving changes…' : 'Publishing…' : editing ? 'Save changes' : 'Publish post'}</button></div>
    </form>
  </CommunityModal>;
};
