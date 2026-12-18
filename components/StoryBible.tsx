import React, { useCallback, useId, useRef, useState } from 'react';
import type { Chapter, Character, StoryBibleEntry, StoryBibleKind } from '../types';
import * as api from '../api/client';
import { usePlanningCollection } from '../hooks/usePlanningCollection';
import { PlanningLoadState } from './PlanningLoadState';
import { PlanningDraftForm } from './PlanningDraftForm';
import { ConfirmDialog } from './ConfirmDialog';
import { StoryBibleEntries, decodeStoryBibleText, storyBibleChapterLabel, storyDetailTitle, storyBibleCharacterName, storyBibleRevealStatusSuffix } from './StoryBibleEntries';
import { bibleKinds, bibleLinksValid, previewBibleEntries } from '../utils/storyBible';
import { notifyPlanningUpdated, removePlanningCastLink } from '../utils/planningTools';
import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import '../styles/story-planning.css';

const MAX_LINKED_CHARACTERS = 20;
const STORY_DETAIL_TITLE_LIMIT = 120;
const STORY_DETAIL_BODY_LIMIT = 3000;

function revealBiblePasteNotice(field: HTMLElement, noticeId: string) {
    requestAnimationFrame(() => {
        const notice = document.getElementById(noticeId);
        if (!notice || document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const offset = viewport?.offsetTop ?? 0;
        const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
        const dock = document.querySelector('.v2-bottom-nav');
        const header = document.querySelector('.v2-nav-wrap');
        const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
        const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
        const fieldTop = field.getBoundingClientRect().top;
        const noticeEnd = notice.getBoundingClientRect().bottom;
        const shift = fieldTop < top || noticeEnd - fieldTop > bottom - top
            ? fieldTop - top : Math.max(0, noticeEnd - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    });
}
const hasPlanningId = <T extends { id: string }>(record: T): boolean =>
    Boolean(record && typeof record.id === 'string' && record.id.trim());
const knownLinkIds = (value: unknown): string[] => Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
    : [];
const searchableStoryDetail = (value: string) => value.trim().toLocaleLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');
const isKnownBibleKind = (value: unknown): value is StoryBibleKind =>
    typeof value === 'string' && Object.hasOwn(bibleKinds, value);
const emptyEntry = { kind: 'CHARACTER' as StoryBibleKind, title: '', detail: '', visibility: 'PRIVATE' as 'PRIVATE' | 'PUBLIC', revealChapterId: '', characterIds: [] as string[] };
export function StoryBible({ bookId, ownerId, chapters, canPersist = true, chapterOrderKnown = true }: { bookId: string; ownerId: string; chapters: Chapter[]; canPersist?: boolean; chapterOrderKnown?: boolean }) {
    const collection = usePlanningCollection<StoryBibleEntry>(bookId, useCallback(() => api.getStoryBibleEntries(bookId), [bookId, ownerId]));
    const cast = usePlanningCollection<Character>(bookId, useCallback(() => api.getCharactersByBookId(bookId), [bookId, ownerId]));
    const entryRecords = React.useMemo(() => Array.isArray(collection.data) ? collection.data.filter(hasPlanningId) : [], [collection.data]);
    const castRecords = React.useMemo(() => cast.data.filter(hasPlanningId), [cast.data]);
    const partialEntries = !Array.isArray(collection.data) || entryRecords.length !== collection.data.length;
    const partialCast = castRecords.length !== cast.data.length;
    const retryEntryOrigin = useRef<HTMLButtonElement | null>(null);
    const [editing, setEditing] = useState<StoryBibleEntry | 'new' | null>(null);
    const linkedCastFieldset = useRef<HTMLFieldSetElement>(null);
    const castRetryFocus = useRef<{ editing: typeof editing; trigger: HTMLButtonElement; knownIds: Set<string> } | null>(null);
    React.useLayoutEffect(() => {
        if (cast.loading || !castRetryFocus.current) return;
        const request = castRetryFocus.current;
        castRetryFocus.current = null;
        if (partialCast || cast.loadError || request.editing !== editing
            || (document.activeElement !== request.trigger && document.activeElement !== document.body)) return;
        const controls = Array.from(linkedCastFieldset.current?.querySelectorAll<HTMLButtonElement>('[data-bible-cast-choice]') || []);
        const target = controls.find(control => !request.knownIds.has(control.dataset.bibleCastChoice || '')) ?? controls[0]
            ?? linkedCastFieldset.current?.querySelector<HTMLElement>('legend');
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [cast.loading, cast.loadError, partialCast, editing]);
    const [deleting, setDeleting] = useState<StoryBibleEntry | null>(null);
    const [query, setQuery] = useState('');
    const [searchComposition, setSearchComposition] = useState<string | null>(null);
    const isComposingSearch = useRef(false);
    const searchInput = useRef<HTMLInputElement>(null);
    const noSearchResults = useRef<HTMLDivElement>(null);
    const searchEntryList = useRef<HTMLDivElement>(null);
    const [kind, setKind] = useState('');
    const [chapterFilter, setChapterFilter] = useState(() => new URLSearchParams(location.search).get('chapter') || '');
    const [preview, setPreview] = useState(false);
    const previewToggle = useRef<HTMLButtonElement>(null);
    const [previewChapter, setPreviewChapter] = useState('');
    const previewChapterPicker = useRef<HTMLSelectElement>(null);
    const previewRetryOrigin = useRef<HTMLButtonElement | null>(null);
    React.useLayoutEffect(() => {
        if (!preview) { previewRetryOrigin.current = null; return; }
        const origin = previewRetryOrigin.current;
        if (!origin || collection.loading || partialEntries || collection.loadError) return;
        previewRetryOrigin.current = null;
        if (document.activeElement !== origin && document.activeElement !== document.body) return;
        const picker = previewChapterPicker.current;
        picker?.focus({ preventScroll: true });
        picker?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [collection.loading, collection.loadError, partialEntries, preview]);
    const [entryPreviewChapter, setEntryPreviewChapter] = useState('');
    const [titlePasteWarning, setTitlePasteWarning] = useState(false);
    const [detailPasteWarning, setDetailPasteWarning] = useState(false);
    React.useEffect(() => { setEntryPreviewChapter(''); setTitlePasteWarning(false); setDetailPasteWarning(false); }, [editing]);
    const [busy, setBusy] = useState(false);
    const lock = useRef(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');
    const keyboardSaveOrigin = useRef<HTMLButtonElement | null>(null);
    const saveErrorNotice = useRef<HTMLParagraphElement>(null);
    React.useLayoutEffect(() => {
        if (busy) return;
        const trigger = keyboardSaveOrigin.current;
        keyboardSaveOrigin.current = null;
        if (!error || !editing || !trigger?.isConnected) return;
        if (document.activeElement !== document.body && document.activeElement !== trigger) return;
        const notice = saveErrorNotice.current;
        notice?.focus({ preventScroll: true });
        notice?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [busy, error, editing]);
    const prefix = useId();
    const [entryLinkUnavailable, setEntryLinkUnavailable] = useState(false);
    const entryFromLink = useRef(new URLSearchParams(location.search).get('entry'));
    const addEntryButton = useRef<HTMLButtonElement>(null);
    const firstEntryButton = useRef<HTMLButtonElement>(null);
    const newEntryOrigin = useRef<'toolbar' | 'empty'>('toolbar');
    const cancelNewEntryFocus = useRef<HTMLButtonElement | null>(null);
    const editEntryOrigin = useRef<HTMLButtonElement | null>(null);
    const cancelEditReturn = useRef<{ trigger: HTMLButtonElement; entryId: string } | null>(null);
    React.useLayoutEffect(() => {
        const cancelled = cancelEditReturn.current;
        if (!cancelled || editing) return;
        const source = editEntryOrigin.current;
        editEntryOrigin.current = null;
        cancelEditReturn.current = null;
        if (document.activeElement !== document.body && document.activeElement !== cancelled.trigger) return;
        if (source?.isConnected && !source.disabled) {
            source.focus();
            return;
        }
        const matchingEdit = Array.from(searchEntryList.current?.querySelectorAll<HTMLButtonElement>('[data-story-bible-edit-id]') ?? [])
            .find(button => button.dataset.storyBibleEditId === cancelled.entryId && !button.disabled);
        const target = matchingEdit ?? searchInput.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [editing]);
    React.useLayoutEffect(() => {
        const trigger = cancelNewEntryFocus.current;
        if (!trigger || editing) return;
        cancelNewEntryFocus.current = null;
        if (document.activeElement !== document.body && document.activeElement !== trigger) return;
        const target = newEntryOrigin.current === 'empty' ? firstEntryButton.current ?? addEntryButton.current : addEntryButton.current;
        target?.focus();
    }, [editing]);
    React.useLayoutEffect(() => {
        const origin = retryEntryOrigin.current;
        if (!origin || collection.loading || partialEntries || collection.loadError) return;
        retryEntryOrigin.current = null;
        if (document.activeElement !== origin && document.activeElement !== document.body) return;
        const target = searchEntryList.current?.querySelector<HTMLElement>('[data-story-bible-result]') ?? noSearchResults.current ?? addEntryButton.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [collection.loading, collection.loadError, partialEntries]);
    const retryEntries = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (collection.loading) return;
        retryEntryOrigin.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
        collection.retry();
    };
    React.useEffect(() => {
        const id = entryFromLink.current;
        if (id && !collection.loading && !collection.loadError) {
            const entry = entryRecords.find(item => item.id === id);
            if (!entry && partialEntries) return;
            entryFromLink.current = null;
            if (entry) setEditing(entry);
            else setEntryLinkUnavailable(true);
        }
    }, [collection.loading, collection.loadError, entryRecords, partialEntries]);
    React.useEffect(() => { if (!canPersist) setDeleting(null); }, [canPersist]);
    const initial = editing && editing !== 'new' ? { kind: editing.kind, title: typeof editing.title === 'string' ? editing.title : '', detail: typeof editing.detail === 'string' ? editing.detail : '', visibility: editing.visibility, revealChapterId: editing.revealChapterId || '', characterIds: knownLinkIds(editing.characterIds) } : emptyEntry;
    const castChoicesUnverified = cast.loading || Boolean(cast.loadError) || partialCast;
    const castIds = new Set(castRecords.map(character => character.id));
    const save = async (draft: typeof emptyEntry, clear: () => void) => {
        if (!canPersist || lock.current || !editing || !isKnownBibleKind(draft.kind) || (draft.visibility !== 'PRIVATE' && draft.visibility !== 'PUBLIC') || (!castChoicesUnverified && draft.characterIds.some(id => !castIds.has(id))) || draft.characterIds.length > MAX_LINKED_CHARACTERS || !draft.title.trim() || !draft.detail.trim() || !bibleLinksValid(draft.kind, draft.characterIds)) return;
        lock.current = true; setBusy(true); setError(''); setSuccess('');
        try {
            const payload = { ...draft, bookId, title: draft.title.trim(), detail: draft.detail.trim(), revealChapterId: draft.revealChapterId || null };
            const saved = await api.saveStoryBibleEntry(payload, editing === 'new' ? undefined : editing.id);
            if (!saved || typeof saved.id !== 'string' || !saved.id.trim() || saved.bookId !== bookId ||
                (editing !== 'new' && saved.id !== editing.id) || typeof saved.title !== 'string' ||
                typeof saved.detail !== 'string' || !Array.isArray(saved.characterIds)) {
                throw new Error('WordWeft didn’t confirm this save. Your draft is still here.');
            }
            if (saved.visibility !== payload.visibility || (saved.revealChapterId === '' ? null : saved.revealChapterId ?? null) !== payload.revealChapterId) {
                throw new Error('WordWeft couldn’t confirm the requested visibility or reveal rule. Your draft is still here. Check the saved entry before relying on this change.');
            }
            collection.setData(current => editing === 'new' ? [...current, saved] : current.map(entry => entry?.id === saved.id ? saved : entry));
            clear(); setEditing(null); setSuccess('Story Bible entry saved.'); notifyPlanningUpdated(bookId);
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'Your entry could not be saved. The draft is kept.'); }
        finally { lock.current = false; setBusy(false); }
    };
    const remove = async () => {
        if (!canPersist || !deleting || lock.current) return;
        lock.current = true; setBusy(true); setError('');
        try { await api.deleteStoryBibleEntry(deleting.id); collection.setData(current => current.filter(entry => entry?.id !== deleting.id)); setDeleting(null); setSuccess('Entry deleted.'); notifyPlanningUpdated(bookId); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'The entry could not be deleted.'); }
        finally { lock.current = false; setBusy(false); }
    };
    const chapterChoices = chapters.map((chapter, index) => ({ id: chapter.id, status: chapter.status, label: storyBibleChapterLabel(chapter, index, chapterOrderKnown) }));
    const releasedChapterChoices = chapterChoices.filter(chapter => chapter.status === 'published');
    const searchTerm = searchableStoryDetail(query);
    const entries = entryRecords.filter(entry => (!kind || entry.kind === kind) && (!chapterFilter || entry.revealChapterId === chapterFilter) && searchableStoryDetail(`${decodeStoryBibleText(typeof entry.title === 'string' ? entry.title : '')} ${decodeStoryBibleText(typeof entry.detail === 'string' ? entry.detail : '')} ${knownLinkIds(entry.characterIds).map(id => storyBibleCharacterName(castRecords.find(character => character.id === id)?.name)).join(' ')}`).includes(searchTerm));
    return <div className="ww-story-tool ww-bible-tool">
        <div className="ww-story-tool-heading"><div><p>Let your world grow with the story. Record changing motivations, relationships, secrets, and lore; choose exactly when readers learn them.</p></div><button ref={addEntryButton} className="ww-story-tool-add focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" disabled={!!editing || busy} onClick={() => { newEntryOrigin.current = 'toolbar'; entryFromLink.current = null; setEditing('new'); setSuccess(''); }}><span aria-hidden="true">+</span>Add entry</button></div>
        <PlanningLoadState loading={collection.loading} error={collection.loadError} retry={collection.retry} label="Story Bible" />
        {partialEntries && <div className="ww-studio-alert">
            <p id={`${prefix}-partial-entries`} role="status">{collection.loading ? 'Retrying entries…' : entryRecords.length ? 'Some entries couldn’t be shown. Available entries are still listed.' : 'The Story Bible entries couldn’t be read.'}</p>
            <button type="button" className="min-h-11 focus-visible:outline focus-visible:outline-2"
                aria-describedby={`${prefix}-partial-entries`} aria-disabled={collection.loading || undefined}
                onClick={retryEntries}>Retry missing entries</button>
        </div>}
        {entryLinkUnavailable && !editing && <p className="ww-bible-help font-semibold" role="status">This Story Bible entry is no longer available. You can still browse the rest of your Story Bible.</p>}
        {error && !editing && !deleting && <p className="ww-studio-alert" role="alert">{error}</p>}{success && <p role="status">{success}</p>}
        {editing && <PlanningDraftForm ownerId={ownerId} journey={`bible:${bookId}:${editing === 'new' ? 'new' : editing.id}`} initial={initial} key={editing === 'new' ? 'new' : editing.id} disabled={busy}>{(draft, update, clear) => {
            const needsKind = !isKnownBibleKind(draft.kind);
            const needsVisibility = draft.visibility !== 'PRIVATE' && draft.visibility !== 'PUBLIC';
            const relationshipCount = draft.kind === 'RELATIONSHIP' ? new Set(draft.characterIds).size : null;
            const overLinkLimit = draft.characterIds.length > MAX_LINKED_CHARACTERS;
            const showLinkLimit = relationshipCount === null && draft.characterIds.length >= MAX_LINKED_CHARACTERS;
            const unverifiedCharacterIds = draft.characterIds.filter(id => !castIds.has(id));
            const unavailableLinks = !castChoicesUnverified && unverifiedCharacterIds.length > 0;
            const linkDescriptions = [
                relationshipCount !== null ? `${prefix}-relationship-count` : showLinkLimit ? `${prefix}-link-limit` : '',
                unavailableLinks ? `${prefix}-unavailable-links` : '',
            ].filter(Boolean).join(' ');
            return <>
            <h4>{editing === 'new' ? 'New Story Bible entry' : 'Edit Story Bible entry'}</h4>
            <div className="ww-planning-fields">
                <div className="ww-planning-pair"><div className="ww-planning-field"><label htmlFor={`${prefix}-kind`}>Entry type</label><select id={`${prefix}-kind`} value={needsKind ? '' : draft.kind} aria-invalid={needsKind || undefined} aria-describedby={needsKind ? `${prefix}-kind-missing` : undefined} onChange={event => update({ ...draft, kind: event.target.value as StoryBibleKind })}>{needsKind && <option value="" disabled>Choose entry type</option>}{Object.entries(bibleKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{needsKind && <p id={`${prefix}-kind-missing`} className="ww-bible-help" role="status">The saved entry type is unavailable. Choose a type to save this entry.</p>}</div><div className="ww-planning-field"><label htmlFor={`${prefix}-visibility`}>Who can see it?</label><select id={`${prefix}-visibility`} value={needsVisibility ? '' : draft.visibility} aria-invalid={needsVisibility || undefined} aria-describedby={needsVisibility ? `${prefix}-visibility-missing` : undefined} onChange={event => update({ ...draft, visibility: event.target.value as 'PRIVATE' | 'PUBLIC' })}>{needsVisibility && <option value="" disabled>Choose visibility</option>}<option value="PRIVATE">Private · only you</option><option value="PUBLIC">Readers · follow reveal rule</option></select>{needsVisibility && <p id={`${prefix}-visibility-missing`} className="ww-bible-help" role="status">WordWeft couldn’t confirm who can see this entry. Choose visibility before saving.</p>}</div></div>
                <div className="ww-planning-field"><div className="flex flex-wrap items-baseline justify-between gap-x-2"><label htmlFor={`${prefix}-title`}>Entry title</label><small id={`${prefix}-title-count`}>{draft.title.length.toLocaleString()} of {STORY_DETAIL_TITLE_LIMIT.toLocaleString()} characters</small></div><input dir="auto" id={`${prefix}-title`} autoFocus maxLength={STORY_DETAIL_TITLE_LIMIT} value={draft.title}
                    aria-describedby={`${prefix}-title-count${titlePasteWarning ? ` ${prefix}-title-paste-warning` : ""}`}
                    onChange={event => { setTitlePasteWarning(false); update({ ...draft, title: event.target.value }); }}
                    onPaste={event => {
                        const field = event.currentTarget;
                        const pasted = event.clipboardData.getData('text/plain');
                        const text = pasted.replace(/[\r\n\u2028\u2029]+/gu, ' ');
                        const start = field.selectionStart ?? field.value.length;
                        const end = field.selectionEnd ?? start;
                        const overLimit = field.value.length - (end - start) + text.length > STORY_DETAIL_TITLE_LIMIT;
                        setTitlePasteWarning(overLimit);
                        if (overLimit) {
                            event.preventDefault();
                            revealBiblePasteNotice(field, `${prefix}-title-paste-warning`);
                        } else if (text !== pasted) {
                            event.preventDefault();
                            field.setRangeText(text, start, end, 'end');
                            update({ ...draft, title: field.value });
                        }
                    }} placeholder="What changes or becomes known?" />{titlePasteWarning && <p id={`${prefix}-title-paste-warning`} role="status" className="ww-bible-help">Nothing was pasted. Shorten what you copied or make room in your title first.</p>}</div>
                <div className="ww-planning-field"><div className="flex flex-wrap items-baseline justify-between gap-x-2"><label htmlFor={`${prefix}-detail`}>Detail</label><small id={`${prefix}-detail-count`}>{draft.detail.length.toLocaleString()} of {STORY_DETAIL_BODY_LIMIT.toLocaleString()} characters</small></div><textarea dir="auto" id={`${prefix}-detail`} rows={5} maxLength={STORY_DETAIL_BODY_LIMIT} value={draft.detail}
                    aria-describedby={`${prefix}-detail-count${detailPasteWarning ? ` ${prefix}-detail-paste-warning` : ""}`}
                    onChange={event => { setDetailPasteWarning(false); update({ ...draft, detail: event.target.value }); }}
                    onPaste={event => {
                        const field = event.currentTarget;
                        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
                        const selection = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                        const overLimit = field.value.length - selection + text.length > STORY_DETAIL_BODY_LIMIT;
                        setDetailPasteWarning(overLimit);
                        if (overLimit) {
                            event.preventDefault();
                            revealBiblePasteNotice(field, `${prefix}-detail-paste-warning`);
                        }
                    }} />{detailPasteWarning && <p id={`${prefix}-detail-paste-warning`} role="status" className="ww-bible-help">Nothing was pasted. Shorten what you copied or make room in your detail first.</p>}</div>
                <fieldset ref={linkedCastFieldset} aria-describedby={linkDescriptions || undefined}><legend tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2">Linked characters {draft.kind === 'RELATIONSHIP' ? '(choose two)' : draft.kind === 'CHARACTER' || draft.kind === 'MOTIVATION' ? '(at least one)' : '(optional)'}</legend><PlanningLoadState loading={cast.loading} error={cast.loadError} retry={cast.retry} label="character choices" />{partialCast && <div className="ww-studio-alert"><p role="status">Some character choices couldn’t be shown.</p><button type="button" className="min-h-11 focus-visible:outline focus-visible:outline-2" aria-disabled={cast.loading || undefined} onClick={event => {
                    if (cast.loading) return;
                    const trigger = event.currentTarget;
                    castRetryFocus.current = event.detail === 0 && document.activeElement === trigger
                        ? { editing, trigger, knownIds: new Set(castRecords.map(character => character.id)) } : null;
                    cast.retry();
                }}>Retry missing character choices</button></div>}<div className="ww-bible-cast">{castRecords.map(character => <button key={character.id} type="button" dir="auto" data-bible-cast-choice={character.id} data-planning-cast-option aria-pressed={draft.characterIds.includes(character.id)} onClick={() => update({ ...draft, characterIds: draft.characterIds.includes(character.id) ? draft.characterIds.filter(id => id !== character.id) : [...draft.characterIds, character.id] })}>{storyBibleCharacterName(character.name) || "Character unavailable"}</button>)}{!castChoicesUnverified && unverifiedCharacterIds.map(id => <button type="button" key={id} data-planning-cast-missing onClick={event => removePlanningCastLink(event, () => update({ ...draft, characterIds: draft.characterIds.filter(value => value !== id) }))}>Remove unavailable character</button>)}</div>{unavailableLinks && <p id={`${prefix}-unavailable-links`} className="ww-bible-help font-semibold" role="status">Remove the unavailable character {unverifiedCharacterIds.length === 1 ? 'link' : 'links'} before saving. Your other links and entry text stay unchanged.</p>}{castChoicesUnverified && unverifiedCharacterIds.length > 0 && <p className="ww-bible-help" role="status">{(cast.loadError || partialCast) && !cast.loading ? 'Existing links are kept. Retry character choices to check which links are available.' : 'Existing links are kept while character choices load.'}</p>}{!castChoicesUnverified && !castRecords.length && <p className="ww-bible-help">Add your cast in Characters, or choose World & lore for an entry without a character.</p>}{relationshipCount !== null && <p id={`${prefix}-relationship-count`} className="ww-bible-help" role="status">{relationshipCount} of 2 linked characters.{relationshipCount > 2 ? ` Remove ${relationshipCount - 2} linked ${relationshipCount === 3 ? 'character' : 'characters'} to save.` : ''}</p>}{showLinkLimit && <p id={`${prefix}-link-limit`} className="ww-bible-help font-semibold" role="status">{overLinkLimit ? `An entry can link up to ${MAX_LINKED_CHARACTERS} characters. Remove ${draft.characterIds.length - MAX_LINKED_CHARACTERS} to save.` : `Linked ${MAX_LINKED_CHARACTERS} characters, the limit for one entry.`}</p>}</fieldset>
                <div className="ww-planning-field"><label htmlFor={`${prefix}-reveal`}>Reader reveal</label><select id={`${prefix}-reveal`} value={draft.revealChapterId} onChange={event => update({ ...draft, revealChapterId: event.target.value })}><option value="">Available from the start</option>{chapterChoices.map(chapter => <option key={chapter.id} value={chapter.id}>After {chapter.label}{storyBibleRevealStatusSuffix(chapter.status)}</option>)}{draft.revealChapterId && !chapters.some(chapter => chapter.id === draft.revealChapterId) && <option value={draft.revealChapterId}>Previously selected chapter · unavailable</option>}</select><small>{draft.visibility === 'PRIVATE' ? 'Private entries remain visible only to you, regardless of the reveal rule.' : 'Readers must complete this published chapter. Draft and unavailable chapter reveals stay hidden. Secret details also require an explicit reveal.'}</small>{!chapterOrderKnown && <p className="ww-bible-help">Chapter numbers are unconfirmed. Choose by chapter title or check the chapter list first.</p>}</div>
                <details className="ww-bible-preview" onKeyDown={event => {
                    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing ||
                        event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
                    event.preventDefault();
                    event.stopPropagation();
                    closeDisclosureAndRevealSummary(event.currentTarget);
                }}><summary>Preview this entry for a reader</summary>{needsVisibility ? <p className="ww-bible-help">Choose visibility before previewing this entry.</p> : draft.visibility === 'PRIVATE' ? <p className="ww-bible-help">Private entries are never shown to readers.</p> : <><label>Completed through<select value={entryPreviewChapter} onChange={event => setEntryPreviewChapter(event.target.value)}><option value="">Before the first chapter</option>{releasedChapterChoices.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.label}</option>)}</select></label>{previewBibleEntries([{ ...draft, id: 'draft', bookId }], chapters, entryPreviewChapter).length ? <StoryBibleEntries entries={[{ ...draft, id: 'draft', bookId }]} characters={castRecords} /> : <p className="ww-bible-help">This entry is hidden in this reading context.</p>}</>}</details>
            </div>{(!draft.title.trim() || !draft.detail.trim()) && <p className="ww-bible-help">Enter a title and detail before saving.</p>}{error && <p ref={saveErrorNotice} tabIndex={-1} className="ww-studio-alert focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="alert">{error}</p>}<div className="ww-planning-actions"><button type="button" disabled={busy} onClick={event => {
                if (event.detail === 0 && document.activeElement === event.currentTarget) {
                    if (editing === 'new') cancelNewEntryFocus.current = event.currentTarget;
                    else if (editing) cancelEditReturn.current = { trigger: event.currentTarget, entryId: editing.id };
                }
                setEditing(null); setError('');
            }}>Cancel</button><button type="button" className="primary" disabled={!canPersist || busy || needsKind || needsVisibility || unavailableLinks || overLinkLimit || !draft.title.trim() || !draft.detail.trim() || !bibleLinksValid(draft.kind, draft.characterIds)} onClick={event => {
                if (lock.current) return;
                keyboardSaveOrigin.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                void save(draft, clear);
            }}>{busy ? 'Saving…' : 'Save entry'}</button></div>
        </>; }}</PlanningDraftForm>}
        {!collection.loading && !collection.loadError && !partialEntries && !entryRecords.length && !editing && <div className="ww-tool-empty"><span>Living world</span><h4>Your world, revealed at the right time.</h4><p>Start with a character’s changing goal, a relationship, or a rule of your world. New entries are private until you choose to share them.</p><button ref={firstEntryButton} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => { newEntryOrigin.current = 'empty'; setEditing('new'); }}>Create the first entry →</button></div>}
        {entryRecords.length > 0 && <><div className="ww-planning-controls"><div className="min-w-0"><label htmlFor={`${prefix}-search`}>Search Story Bible</label><div className="flex min-w-0 items-center gap-2"><input className="min-w-0 flex-1 [&::-webkit-search-cancel-button]:appearance-none" ref={searchInput} type="search" dir="auto" id={`${prefix}-search`} value={searchComposition ?? query} aria-describedby={searchTerm ? `${prefix}-search-keys` : undefined}
            onKeyDown={event => {
                if (!searchTerm || event.key !== 'Enter' || event.repeat || event.defaultPrevented
                    || isComposingSearch.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const result = searchEntryList.current?.querySelector<HTMLElement>('[data-story-bible-result]') ?? noSearchResults.current;
                if (!result) return;
                event.preventDefault();
                result.focus({ preventScroll: true });
                result.scrollIntoView({ block: 'center', behavior: 'instant' });
            }}
            onCompositionStart={event => { isComposingSearch.current = true; setSearchComposition(event.currentTarget.value); }}
            onCompositionEnd={event => { isComposingSearch.current = false; setQuery(event.currentTarget.value); setSearchComposition(null); }}
            onChange={event => {
                const value = event.currentTarget.value;
                if (isComposingSearch.current) setSearchComposition(value);
                else setQuery(value);
            }} placeholder="Detail, character, or relationship" />
            {searchComposition === null && query && <button type="button" aria-label="Clear Story Bible search"
                className="min-h-11 min-w-11 shrink-0 rounded-md px-2 font-semibold underline focus-visible:outline focus-visible:outline-2"
                onClick={event => { event.preventDefault(); setQuery(''); searchInput.current?.focus({ preventScroll: true }); }}>Clear</button>}
            </div></div><label htmlFor={`${prefix}-type-filter`}>Entry type<select id={`${prefix}-type-filter`} value={kind} onChange={event => setKind(event.target.value)}><option value="">All types</option>{Object.entries(bibleKinds).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label><label htmlFor={`${prefix}-chapter-filter`}>Reveal chapter<select id={`${prefix}-chapter-filter`} value={chapterFilter} onChange={event => setChapterFilter(event.target.value)}><option value="">All chapters</option>{chapterChoices.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.label}</option>)}{chapterFilter && !chapterChoices.some(chapter => chapter.id === chapterFilter) && <option value={chapterFilter}>Selected chapter unavailable</option>}</select></label></div><button ref={previewToggle} type="button" className="ww-studio-text-link" aria-expanded={preview} onClick={() => setPreview(value => !value)}>{preview ? 'Close reader preview' : 'Preview what readers know'}</button>
            {preview && <section className="ww-bible-preview" aria-label="Story Bible reader preview" onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                setPreview(false);
                requestAnimationFrame(() => {
                    const toggle = previewToggle.current;
                    toggle?.focus({ preventScroll: true });
                    toggle?.scrollIntoView({ block: 'center', behavior: 'instant' });
                });
            }}><p className="ww-bible-help">This preview shows public details through the selected chapter. Private entries stay hidden.</p><label>Completed through<select ref={previewChapterPicker} value={previewChapter} onChange={event => setPreviewChapter(event.target.value)}><option value="">Before the first chapter</option>{releasedChapterChoices.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.label}</option>)}</select></label>{previewChapter && <p className="ww-bible-help [overflow-wrap:anywhere]">Preview through: <bdi dir="auto">{releasedChapterChoices.find(chapter => chapter.id === previewChapter)?.label || "Chapter unavailable"}</bdi></p>}{(partialEntries || collection.loadError) && <div className="ww-studio-alert">
                <p role="status">{collection.loading ? 'Checking for missing preview entries…' : 'Some entries could not be checked. This preview may be incomplete.'}</p>
                <button type="button" className="min-h-11" aria-disabled={collection.loading || undefined} onClick={event => {
                    if (collection.loading) return;
                    previewRetryOrigin.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                    collection.retry();
                }}>Retry preview entries</button>
            </div>}<StoryBibleEntries entries={previewBibleEntries(entryRecords, chapters, previewChapter)} characters={castRecords} />{!partialEntries && !collection.loadError && previewBibleEntries(entryRecords, chapters, previewChapter).length === 0 && <p className="ww-bible-help">No entries are revealed in this context.</p>}</section>}
            {chapterFilter && <p className="ww-bible-help [overflow-wrap:anywhere]">Reveal chapter: <bdi dir="auto">{chapterChoices.find(chapter => chapter.id === chapterFilter)?.label || "Chapter unavailable"}</bdi></p>}
            {!searchComposition && (searchTerm || kind || chapterFilter) && entries.length > 0 && <button type="button" className="min-h-11 px-2 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={event => { setQuery(""); setKind(""); setChapterFilter(""); if (event.detail === 0) searchInput.current?.focus(); }}>Clear all Story Bible filters</button>}
            <div role="status" aria-atomic="true" className="ww-bible-help">
                {(searchTerm || kind || chapterFilter) && entries.length > 0 ? `${entries.length.toLocaleString()} matching ${entries.length === 1 ? 'entry' : 'entries'}` : ''}
            </div>
            {searchTerm && <p id={`${prefix}-search-keys`} className="ww-bible-help">{entries.length ? 'Press Enter in search to go to the first matching entry.' : 'Press Enter in search to go to the results message.'}</p>}
            <StoryBibleEntries listRef={searchEntryList} entries={entries} characters={castRecords} chapters={chapters} chapterOrderKnown={chapterOrderKnown} busy={busy || !!editing} onEdit={(entry, source) => { editEntryOrigin.current = source; setEditing(entry); setSuccess(''); }} onDelete={canPersist ? setDeleting : undefined} />{!entries.length && <div ref={noSearchResults} tabIndex={-1} role="group" aria-labelledby={`${prefix}-search-empty`} className="rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><p id={`${prefix}-search-empty`} role="status">{partialEntries || collection.loadError ? 'None of the entries loaded so far match these filters.' : 'No entries match these filters.'}</p>{(partialEntries || collection.loadError) && <button type="button" className="min-h-11 rounded-md px-2 font-semibold underline focus-visible:outline focus-visible:outline-2" aria-disabled={collection.loading || undefined} aria-busy={collection.loading || undefined} onClick={retryEntries}>{collection.loading ? 'Checking entries…' : 'Check remaining entries'}</button>}<button type="button" className="min-h-11 rounded-md px-2 font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={event => {
                setQuery(''); setKind(''); setChapterFilter('');
                if (event.detail === 0) {
                    searchInput.current?.focus({ preventScroll: true });
                    searchInput.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
                }
            }}>Clear filters</button></div>}
        </>}
        <ConfirmDialog isOpen={canPersist&&!!deleting} title="Delete Story Bible entry?" message={<>“<bdi dir="auto" className="[overflow-wrap:anywhere]">{storyDetailTitle(deleting?.title)}</bdi>” will be removed from your plan and reader guides.</>} error={error} confirmLabel="Delete entry" isProcessing={busy} onCancel={() => { setDeleting(null); setError(''); }} onConfirm={remove} />
    </div>;
}
