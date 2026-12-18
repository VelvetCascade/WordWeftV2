import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import React, { useState, useEffect, useId, useCallback, useLayoutEffect, useRef } from 'react';
import type { Note } from '../types';
import * as api from '../api/client';
import { ConfirmDialog } from './ConfirmDialog';
import { PlanningDraftForm } from './PlanningDraftForm';
import { notifyPlanningUpdated, revealPlanningFieldFeedback } from '../utils/planningTools';
import { filterPlanningNotes, normalizeNoteSearchText } from '../utils/planningSearch';
import { useDialog } from '../hooks/useDialog';
import { PlanningLoadState } from './PlanningLoadState';
import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';

interface NoteListProps { bookId: string; ownerId: string; chapterId?: string; chapterTitle?: string; compact?: boolean; initialScope?: 'story' | 'chapter'; onScopeChange?: (scope: 'story' | 'chapter') => void; searchEntryId?: string; }
const emptyNote = { title: '', content: '' };
const NOTE_TITLE_LIMIT = 100;
const NOTE_LIMIT = 10_000;
const noteText = (value: unknown) => typeof value === 'string' ? value : '';
const noteTitle = (value: unknown) => noteText(value).trim() ? noteText(value) : 'Untitled note';
type NotebookRows = (Note | null)[];
const readableNoteRecord = (note: Note | null): note is Note => Boolean(note && typeof note.id === 'string' && note.id.trim()
    && (note.chapterId == null || typeof note.chapterId === 'string'));
function reconcileNotebookRead(prior: NotebookRows, latest: NotebookRows): NotebookRows {
    const hasRows = Array.isArray(latest);
    const fresh = hasRows ? latest.filter(readableNoteRecord) : [];
    if (hasRows && fresh.length === latest.length) return fresh;
    const confirmedIds = new Set(fresh.map(note => note.id));
    // An incomplete reply can add or update readable notes, but it cannot establish a deletion.
    return [...fresh, ...prior.filter(readableNoteRecord).filter(note => !confirmedIds.has(note.id)), null];
}
function useNotebookCollection(identity: string, read: () => Promise<Note[]>) {
    const initial = (key: string) => ({ key, data: [] as NotebookRows, loading: true, loadError: '' });
    const [snapshot, setSnapshot] = useState(() => initial(identity));
    const [attempt, setAttempt] = useState(0);
    const setData = useCallback((update: (current: NotebookRows) => NotebookRows) => {
        setSnapshot(prior => prior.key === identity ? { ...prior, data: update(prior.data) } : prior);
    }, [identity]);
    useEffect(() => {
        let active = true;
        setSnapshot(prior => prior.key === identity ? { ...prior, loading: true, loadError: '' } : initial(identity));
        read().then(latest => {
            if (!active) return;
            setSnapshot(prior => prior.key === identity
                ? { ...prior, data: reconcileNotebookRead(prior.data, latest), loading: false }
                : prior);
        }).catch(failure => {
            if (!active) return;
            setSnapshot(prior => prior.key === identity ? {
                ...prior, loading: false,
                loadError: failure instanceof Error ? failure.message : 'The private notes could not load.',
            } : prior);
        });
        return () => { active = false; };
    }, [identity, read, attempt]);
    // An identity change happens during render, before the previous request’s
    // effect cleanup. Hide old rows immediately, not after the next paint.
    const visible = snapshot.key === identity ? snapshot : initial(identity);
    return { ...visible, setData, retry: () => setAttempt(value => value + 1) };
}

const noteSegmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const noteCharacters = (text: string) => noteSegmenter
    ? Array.from(noteSegmenter.segment(text), segment => segment.segment)
    : Array.from(text);

function revealNoteOpening(event: React.MouseEvent<HTMLElement>) {
    const summary = event.currentTarget;
    const details = summary.closest('details');
    const keyboard = event.detail === 0;
    if (!details || details.open || (keyboard && document.activeElement !== summary)) return;
    requestAnimationFrame(() => {
        const body = details.querySelector<HTMLElement>('.ww-note-card-content');
        if (!details.open || !body || (keyboard && document.activeElement !== summary)) return;
        const sheet = summary.closest<HTMLElement>('.ww-editor-mobile-sheet');
        const pinned = sheet?.querySelector(':scope > header');
        const nav = document.querySelector('.v2-nav-wrap');
        const dock = document.querySelector('.v2-bottom-nav');
        const visibleEdge = (element: Element | null | undefined) => element?.getClientRects().length ? element.getBoundingClientRect() : null;
        const viewport = window.visualViewport;
        const start = viewport?.offsetTop ?? 0;
        const end = start + (viewport?.height ?? window.innerHeight);
        const sheetBounds = sheet?.getBoundingClientRect();
        const top = Math.max(start, sheetBounds?.top ?? 0, visibleEdge(sheet ? pinned : nav)?.bottom ?? 0) + 8;
        const bottom = Math.min(end, sheetBounds?.bottom ?? end, sheet ? end : visibleEdge(dock)?.top ?? end) - 8;
        const label = summary.getBoundingClientRect();
        const text = body.getBoundingClientRect();
        const opening = Math.min(text.bottom, text.top + (Number.parseFloat(getComputedStyle(body).lineHeight) || 20) * 2);
        if (bottom <= top || (label.top >= top && opening <= bottom)) return;
        const shift = label.top < top || opening - label.top > bottom - top ? label.top - top : opening - bottom;
        (sheet ?? window).scrollBy({ top: shift, behavior: 'instant' });
    });
}

function NoteCardBody({ content, bodyQuery }: { content: string; bodyQuery: string }) {
    const [open, setOpen] = useState(false);
    const previewSource = content.trim();
    const lines = previewSource.split(/\r\n?|\n/);
    const prefix = lines.slice(0, 4).join('\n');
    const points = noteCharacters(prefix);
    if (lines.length <= 4 && points.length <= 320) {
        return <p dir="auto" className="text-start text-sm whitespace-pre-wrap ww-note-card-content">{content}</p>;
    }
    const excerpt = points.slice(0, 320).join('').trimEnd();
    // Keep the note collapsed, but show the author's actual words around a
    // match that would otherwise be out of sight.
    const needle = normalizeNoteSearchText(bodyQuery.trim());
    let matchExcerpt: string | null = null;
    let matchContinues = false;
    if (needle && !normalizeNoteSearchText(excerpt).includes(needle)) {
        const folded = normalizeNoteSearchText(previewSource);
        const offset = folded.indexOf(needle);
        if (offset >= 0) {
            // Case folding and whitespace changes can move the offset.
            // Locate the match in the original text, not the folded copy.
            const originalOffset = (foldedOffset: number) => {
                let left = 0, right = previewSource.length;
                while (left < right) {
                    const mid = (left + right) >>> 1;
                    if (normalizeNoteSearchText(previewSource.slice(0, mid)).length < foldedOffset) left = mid + 1;
                    else right = mid;
                }
                return left;
            };
            const from = originalOffset(offset);
            const to = originalOffset(offset + needle.length);
            const before = noteCharacters(previewSource.slice(0, from));
            const tail = noteCharacters(previewSource.slice(from));
            const matchedCharacters = noteCharacters(previewSource.slice(from, to)).length;
            // Keep ordinary snippets short, but don't cut a pasted passage off
            // halfway through the actual match. Extra-long matches can be opened.
            const tailLimit = Math.min(480, Math.max(240, matchedCharacters + 32));
            const start = before.slice(-68).join('').trimStart();
            const end = tail.slice(0, tailLimit).join('').trimEnd();
            matchExcerpt = (before.length > 68 ? '…' : '') + start + end + (tail.length > tailLimit ? '…' : '');
            matchContinues = matchedCharacters > tailLimit;
        }
    }
    return <>
        <details onToggle={event => setOpen(event.currentTarget.open)} onKeyDown={event => {
            if (event.defaultPrevented || event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
            event.preventDefault();
            event.stopPropagation();
            closeDisclosureAndRevealSummary(event.currentTarget);
        }}>
            <summary onClick={revealNoteOpening} className="ww-studio-text-link min-h-11 cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{open ? 'Show less' : 'Read full note'}</summary>
            <p dir="auto" className="text-start text-sm whitespace-pre-wrap ww-note-card-content">{content}</p>
            <button type="button" className="ww-studio-text-link mt-2 min-h-[44px] font-semibold underline focus-visible:outline focus-visible:outline-2"
                onClick={event => {
                    const details = event.currentTarget.closest('details');
                    if (details) closeDisclosureAndRevealSummary(details);
                }}>Close full note</button>
        </details>
        {!open && <><p dir="auto" className="text-start text-sm whitespace-pre-wrap ww-note-card-content">{matchExcerpt ?? excerpt + '…'}</p>
            {matchContinues && <p className="ww-planning-help">The match continues in the full note.</p>}</>}
    </>;
}
function focusVisibleNoteTarget(target: HTMLElement) {
    target.focus({ preventScroll: true });
    const rect = target.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    const sheet = target.closest<HTMLElement>('.ww-editor-mobile-sheet');
    const pinned = sheet?.querySelector(':scope > header');
    if (sheet && pinned) {
        const bounds = sheet.getBoundingClientRect();
        const top = Math.max(bounds.top, pinned.getBoundingClientRect().bottom) + 4;
        const bottom = Math.min(bounds.bottom, height) - 4;
        const shift = rect.top < top || rect.height > bottom - top
            ? rect.top - top : Math.max(0, rect.bottom - bottom);
        if (shift) sheet.scrollBy({ top: shift, behavior: 'instant' });
    } else if (rect.top < 96 || rect.bottom > height - 68) {
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
}

// A notebook search may contain private text. Keep it in tab memory only.
const recentNotebookSearches = new Map<string, string>();
const NOTE_SEARCH_ENTRY_LIMIT = 24;

export const NoteList: React.FC<NoteListProps> = ({ bookId, ownerId, chapterId, chapterTitle, compact = false, initialScope, onScopeChange, searchEntryId }) => {
    const availableChapterId = chapterId && chapterId !== 'new' ? chapterId : undefined;
    const [scope, setScope] = useState<'story' | 'chapter'>(initialScope || (availableChapterId ? 'chapter' : 'story'));
    const scopedChapterId = scope === 'chapter' ? availableChapterId : undefined;
    const { data: noteRecords, setData: setNotes, loading, loadError, retry } = useNotebookCollection(
        JSON.stringify([ownerId, bookId, scopedChapterId]),
        useCallback(() => scopedChapterId ? api.getNotesByChapterId(scopedChapterId) : api.getNotesByBookId(bookId), [bookId, scopedChapterId]),
    );
    const notes = noteRecords.filter(readableNoteRecord);
    const noteListIncomplete = !Array.isArray(noteRecords) || notes.length !== noteRecords.length;
    const [editing, setEditing] = useState<Note | 'new' | null>(null);
    const addNoteButton = useRef<HTMLButtonElement>(null);
    const noteEditorOpener = useRef<HTMLButtonElement | null>(null);
    const restoreNoteOpener = useRef(false);
    useLayoutEffect(() => {
        if (editing || !restoreNoteOpener.current) return;
        restoreNoteOpener.current = false;
        const opener = noteEditorOpener.current;
        noteEditorOpener.current = null;
        if (document.activeElement !== document.body) return;
        const target = opener?.isConnected ? opener : addNoteButton.current;
        if (!target) return;
        focusVisibleNoteTarget(target);
    }, [editing]);
    const openNoteEditor = (target: Note | 'new', opener: HTMLButtonElement) => {
        noteEditorOpener.current = opener;
        setEditing(target);
        setSuccess('');
    };
    const editingNoteId = editing && editing !== 'new' ? editing.id : null;
    const [deleteTarget, setDeleteTarget] = useState<Note | null>(null);
    const [busyAction, setBusyAction] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [deleteError, setDeleteError] = useState('');
    const [pasteWarning, setPasteWarning] = useState(false);
    const [titlePasteWarning, setTitlePasteWarning] = useState(false);
    useEffect(() => { setPasteWarning(false); setTitlePasteWarning(false); }, [editing]);
    const [success, setSuccess] = useState('');
    const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
    const pendingSavedNoteFocus = useRef<{ id: string; trigger: HTMLButtonElement } | null>(null);
    const noteSaveReceipt = useRef<HTMLParagraphElement>(null);
    const focusSaveReceipt = useRef(false);
    const focusDeleteReceipt = useRef(false);
    useEffect(() => {
        if (busyAction || deleteTarget || !focusDeleteReceipt.current) return;
        focusDeleteReceipt.current = false;
        const frame = requestAnimationFrame(() => {
            const receipt = noteSaveReceipt.current;
            if (document.activeElement === document.body && receipt) focusVisibleNoteTarget(receipt);
        });
        return () => cancelAnimationFrame(frame);
    }, [busyAction, deleteTarget]);

    useLayoutEffect(() => {
        if (busyAction || !success || !focusSaveReceipt.current) return;
        focusSaveReceipt.current = false;
        if (document.activeElement !== document.body) return;
        const receipt = noteSaveReceipt.current;
        if (!receipt) return;
        receipt.focus({ preventScroll: true });
        receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [busyAction, success]);
    const searchKey = searchEntryId && JSON.stringify([ownerId, bookId, searchEntryId]);
    const [query, updateQuery] = useState(() => searchKey ? recentNotebookSearches.get(searchKey) ?? '' : '');
    const setQuery = (next: string) => {
        updateQuery(next);
        if (!searchKey) return;
        recentNotebookSearches.delete(searchKey);
        if (next) recentNotebookSearches.set(searchKey, next);
        if (recentNotebookSearches.size > NOTE_SEARCH_ENTRY_LIMIT) {
            const oldest = recentNotebookSearches.keys().next().value;
            if (oldest !== undefined) recentNotebookSearches.delete(oldest);
        }
    };
    const [compositionDraft, setCompositionDraft] = useState<string | null>(null);
    const composingNotesSearch = useRef(false);
    const noteSearch = useRef<HTMLInputElement>(null);
    const noteSearchResults = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const pending = pendingSavedNoteFocus.current;
        if (!pending || query || compositionDraft !== null) return;
        pendingSavedNoteFocus.current = null;
        if (document.activeElement !== pending.trigger && document.activeElement !== document.body) return;
        const target = Array.from(noteSearchResults.current?.querySelectorAll<HTMLElement>('[data-note-result-title]') ?? [])
            .find(element => element.dataset.noteResultTitle === pending.id);
        if (target) focusVisibleNoteTarget(target);
    }, [query, compositionDraft]);
    const retryMissingNotesOrigin = useRef<HTMLButtonElement | null>(null);
    useLayoutEffect(() => {
        if (loading || !retryMissingNotesOrigin.current) return;
        const trigger = retryMissingNotesOrigin.current;
        retryMissingNotesOrigin.current = null;
        if (document.activeElement !== trigger && document.activeElement !== document.body) return;
        if (loadError || noteListIncomplete) {
            if (trigger.isConnected) focusVisibleNoteTarget(trigger);
            return;
        }
        const target = noteSearchResults.current?.querySelector<HTMLElement>('[data-note-result-title]') ?? noteSearch.current ?? addNoteButton.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [loading, loadError, noteListIncomplete]);
    const noNoteSearchMatches = useRef<HTMLParagraphElement>(null);
    const [expanded, setExpanded] = useState(false);
    const expandedRef = useDialog(expanded, () => setExpanded(false), !busyAction);
    const revealExpandedField = (event: React.FocusEvent<HTMLDivElement>) => {
        const field = event.target;
        const pane = event.currentTarget;
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
        // Native Tab scrolling does not account for the sticky title and actions.
        requestAnimationFrame(() => {
            if (document.activeElement !== field || !pane.matches('.ww-note-editor-expanded')) return;
            const frame = pane.getBoundingClientRect();
            const header = pane.querySelector('.ww-note-editor-heading')?.getBoundingClientRect();
            const actions = pane.querySelector('.ww-planning-actions')?.getBoundingClientRect();
            const top = Math.max(frame.top + 8, (header?.bottom ?? frame.top) + 6);
            const bottom = Math.min(frame.bottom - 8, (actions?.top ?? frame.bottom) - 6);
            if (bottom <= top) return;
            const bounds = field.getBoundingClientRect();
            const label = field.labels?.[0]?.getBoundingClientRect();
            const start = label && label.top < bounds.top && bounds.bottom - label.top <= bottom - top ? label.top : bounds.top;
            if (start >= top && bounds.bottom <= bottom) return;
            const destination = top + Math.max(0, (bottom - top - (bounds.bottom - start)) / 2);
            pane.scrollBy({ top: start - destination, behavior: 'instant' });
        });
    };
    const revealNotePasteWarning = (field: HTMLElement, noticeId: string) => {
        const element = field.closest<HTMLElement>('.ww-note-editor-expanded');
        revealPlanningFieldFeedback(field, noticeId, element
            ? { element, stickyStart: '.ww-note-editor-heading', stickyEnd: '.ww-planning-actions' }
            : undefined);
    };
    const expandedHeading = useRef<HTMLHeadingElement>(null);
    const expandedSaveError = useRef<HTMLParagraphElement>(null);
    const keepKeyboardSaveFocus = useRef(false);
    useLayoutEffect(() => {
        if (busyAction || !keepKeyboardSaveFocus.current) return;
        keepKeyboardSaveFocus.current = false;
        if (error && document.activeElement === expandedHeading.current) expandedSaveError.current?.focus();
    }, [busyAction, error, expanded]);
    const prefix = useId();
    const noteIdentity = JSON.stringify([bookId, chapterId, ownerId]);
    const lastNoteIdentity = useRef(noteIdentity);
    useEffect(() => {
        if (lastNoteIdentity.current === noteIdentity) return;
        lastNoteIdentity.current = noteIdentity;
        setEditing(null); setDeleteTarget(null); setDeleteError(''); setExpanded(false); setError(''); setSuccess('');
        composingNotesSearch.current = false; setCompositionDraft(null); updateQuery('');
    }, [noteIdentity]);
    useEffect(() => { if (!availableChapterId) setScope('story'); }, [availableChapterId]);
    const changeScope = (next: 'story' | 'chapter') => {
        // Selecting the already-active notebook must not discard its search.
        if (next === scope) return;
        setScope(next); composingNotesSearch.current = false; setCompositionDraft(null); setQuery(''); setSuccess(''); onScopeChange?.(next); };
    const closeEditor = () => { setEditing(null); setExpanded(false); setError(''); };
    const save = async (draft: typeof emptyNote, clear: () => void, event: React.MouseEvent<HTMLButtonElement>) => {
        if (!draft.content.trim() || busyAction || !editing) return;
        keepKeyboardSaveFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
        // Keep keyboard focus in the editor while its fields are disabled.
        if (keepKeyboardSaveFocus.current) {
            const heading = expandedHeading.current;
            heading?.focus({ preventScroll: true });
            requestAnimationFrame(() => {
                if (heading && document.activeElement === heading) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
        }
        setBusyAction('save'); setError(''); setSuccess('');
        try {
            const payload = { ...draft, title: draft.title.trim(), bookId, chapterId: scopedChapterId || null };
            const saved = editing === 'new' ? await api.createNote(payload) : await api.updateNote(editing.id, payload);
            if (!saved || typeof saved.id !== 'string' || !saved.id.trim() || saved.bookId !== bookId
                || (editing !== 'new' && saved.id !== editing.id) || (saved.chapterId || null) !== payload.chapterId
                || saved.content !== payload.content || (saved.title ?? '') !== payload.title) {
                throw new Error('WordWeft couldn’t confirm this note was saved. Your draft is still here.');
            }
            setNotes(current => {
                const records = Array.isArray(current) ? current : [];
                return editing === 'new' ? [...records, saved] : records.map(note => note?.id === saved.id ? saved : note);
            });
            focusSaveReceipt.current = keepKeyboardSaveFocus.current && document.activeElement === expandedHeading.current;
            clear(); closeEditor(); setSavedNoteId(saved.id); setSuccess('Private note saved online.'); notifyPlanningUpdated(bookId);
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'The note could not be saved. Your draft is kept here.'); }
        finally { setBusyAction(null); }
    };
    const remove = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!deleteTarget || deleteTarget.id === editingNoteId || busyAction) return;
        const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
        setBusyAction('delete'); setDeleteError(''); setSuccess('');
        try {
            await api.deleteNote(deleteTarget.id);
            focusDeleteReceipt.current = Boolean(trigger && (document.activeElement === trigger || document.activeElement === document.body));
            setNotes(current => Array.isArray(current) ? current.filter(note => note?.id !== deleteTarget.id) : []);
            setSavedNoteId(null);
            setSuccess('Private note deleted.');
            setDeleteTarget(null);
            notifyPlanningUpdated(bookId);
        }
        catch (failure) { setDeleteError(failure instanceof Error ? failure.message : 'The note could not be deleted.'); }
        finally { setBusyAction(null); }
    };
    const scopedNotes = filterPlanningNotes(notes, '', scopedChapterId);
    const visibleNotes = filterPlanningNotes(notes, query, scopedChapterId);
    const hiddenSavedNoteId = success && !editing && query.trim() && savedNoteId &&
        scopedNotes.some(note => note.id === savedNoteId) && !visibleNotes.some(note => note.id === savedNoteId) ? savedNoteId : null;
    const scopeLabel = scopedChapterId ? (decodeDisplayEntities(noteText(chapterTitle)).trim() || 'This chapter') : 'Story-wide';
    const deletePreview = noteCharacters(noteText(deleteTarget?.content).trim().replace(/\s+/gu, ' '));
    const deletePreviewText = deletePreview.slice(0, 120).join('').trimEnd() + (deletePreview.length > 120 ? '…' : '');

    return <div className="ww-story-tool ww-notes-tool">
        <div className="ww-story-tool-heading"><div>{!compact && <><span>Private notebook</span><h3>Notes</h3></>}<p>Collect research, loose lines, and questions. Only you can see these notes.</p></div><button ref={addNoteButton} className="ww-story-tool-add" disabled={!!editing} onClick={event => openNoteEditor('new', event.currentTarget)}><span>+</span>Add note</button></div>
        <div className="ww-planning-scope" role="group" aria-label="Note scope"><button aria-pressed={scope === 'story'} disabled={!!editing} onClick={() => changeScope('story')}>Story-wide notes</button>{availableChapterId && <button aria-pressed={scope === 'chapter'} disabled={!!editing} onClick={() => changeScope('chapter')}>This chapter</button>}</div>
        <p className="ww-planning-help">{scopedChapterId ? <>Notes linked to <bdi dir="auto">{scopeLabel}</bdi>.</> : 'Notes for the whole story, without a chapter link.'}{chapterId === 'new' && ' Save this chapter first to add chapter notes.'}{editing && ' Finish or cancel this note to change scope.'}</p>
        <PlanningLoadState loading={loading && !noteListIncomplete} error={noteListIncomplete ? '' : loadError} retry={retry} label="notes" />
        {noteListIncomplete && <div className="ww-studio-alert">
            <p id={`${prefix}-partial-notes`} role={loadError && !loading ? "alert" : "status"}>{loading ? 'Retrying notes…' : loadError
                ? scopedNotes.length ? 'Couldn’t check the missing notes. Your loaded notes are still here.' : 'Couldn’t load your notes again. Try once more.'
                : scopedNotes.length ? 'Some private notes couldn’t be shown. Available notes are still listed.' : 'The private note list couldn’t be read.'}</p>
            <button type="button" className="min-h-11 focus-visible:outline focus-visible:outline-2" aria-describedby={`${prefix}-partial-notes`}
                aria-disabled={loading || undefined} aria-busy={loading || undefined} onClick={event => {
                    if (loading) return;
                    retryMissingNotesOrigin.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                    retry();
                }}>Retry missing notes</button>
        </div>}
        {success && <div>
            <p ref={noteSaveReceipt} tabIndex={-1} role="status" className="rounded-sm focus-visible:outline focus-visible:outline-2">
                {hiddenSavedNoteId ? 'Private note saved online. It doesn’t match your current search.' : success}
            </p>
            {hiddenSavedNoteId && <button type="button" className="ww-studio-text-link min-h-11 rounded-sm font-semibold underline focus-visible:outline focus-visible:outline-2"
                onClick={event => {
                    pendingSavedNoteFocus.current = { id: hiddenSavedNoteId, trigger: event.currentTarget };
                    composingNotesSearch.current = false;
                    setCompositionDraft(null);
                    setQuery('');
                }}>Show saved note</button>}
        </div>}
        {editing && <div ref={expandedRef} className={expanded ? 'ww-note-editor-expanded' : undefined} role={expanded ? 'dialog' : undefined} aria-modal={expanded ? true : undefined} aria-label={expanded ? 'Private note editor' : undefined} tabIndex={expanded ? -1 : undefined} onFocusCapture={expanded ? revealExpandedField : undefined} onKeyDown={event => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || busyAction ||
                !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) return;
            const isTitle = event.target.id === `${prefix}-title` && titlePasteWarning;
            const isContent = event.target.id === `${prefix}-content` && pasteWarning;
            if (!isTitle && !isContent) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            if (isTitle) setTitlePasteWarning(false);
            if (isContent) setPasteWarning(false);
        }}>
            <PlanningDraftForm disabled={busyAction === 'save'} key={editing === 'new' ? 'new' : editing.id} ownerId={ownerId} journey={`note:${bookId}:${scopedChapterId || 'story'}:${editing === 'new' ? 'new' : editing.id}`} initial={editing === 'new' ? emptyNote : { title: noteText(editing.title), content: noteText(editing.content) }}>{(draft, update, clear) => {
                const missingNoteContent = Boolean(draft.title.trim()) && !draft.content.trim();
                return <>
                <div className="ww-note-editor-heading"><div><h4 ref={expandedHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current">{editing === 'new' ? 'New private note' : 'Edit private note'}</h4>
                    {busyAction === 'save' && <p role="status" className="mt-1 text-xs text-[var(--studio-ink)]">Saving your private note…</p>}
                </div><button type="button" disabled={!!busyAction} onClick={() => setExpanded(value => !value)}>{expanded ? 'Return to panel' : 'Expand note editor'}</button></div>
                <div className="ww-planning-badges"><span>Private</span><span><bdi dir="auto">{scopeLabel}</bdi></span></div>
                {error && <p ref={expandedSaveError} role="alert" tabIndex={-1} className="ww-studio-alert focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{error}</p>}
                <div className="ww-planning-fields"><div className="ww-planning-field"><label htmlFor={`${prefix}-title`}>Private note title <small>(optional)</small></label><input id={`${prefix}-title`} dir="auto" autoFocus maxLength={NOTE_TITLE_LIMIT} value={draft.title} aria-describedby={titlePasteWarning ? `${prefix}-title-paste-warning` : undefined} onPaste={event => {
                    const field = event.currentTarget;
                    const raw = event.clipboardData.getData('text/plain');
                    const pasted = raw.replace(/[\r\n]+/g, ' ');
                    const start = field.selectionStart ?? field.value.length;
                    const end = field.selectionEnd ?? start;
                    const exceedsTitleLimit = field.value.length - (end - start) + pasted.length > NOTE_TITLE_LIMIT;
                    if (exceedsTitleLimit || pasted !== raw) event.preventDefault();
                    setTitlePasteWarning(exceedsTitleLimit);
                    if (exceedsTitleLimit) revealNotePasteWarning(field, `${prefix}-title-paste-warning`);
                    if (!exceedsTitleLimit && pasted !== raw) {
                        field.setRangeText(pasted, start, end, 'end');
                        update({ ...draft, title: field.value });
                    }
                }} onChange={event => { setTitlePasteWarning(false); update({ ...draft, title: event.target.value }); }} />{titlePasteWarning && <p role="status" id={`${prefix}-title-paste-warning`}>Nothing was pasted. A note title can be up to {NOTE_TITLE_LIMIT} characters.</p>}</div><div className="ww-planning-field"><label htmlFor={`${prefix}-content`}>Private note content <small>(required)</small> <small id={`${prefix}-note-length`}>{draft.content.length.toLocaleString()} of {NOTE_LIMIT.toLocaleString()} characters</small></label><textarea id={`${prefix}-content`} dir="auto" aria-label="Private note content" className="ww-note-content" maxLength={NOTE_LIMIT} value={draft.content} aria-describedby={`${prefix}-note-length${pasteWarning ? ` ${prefix}-paste-warning` : ""}${missingNoteContent ? ` ${prefix}-content-required` : ""}`} onPaste={event => {
                    const field = event.currentTarget;
                    const inserted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
                    if (field.value.length - (field.selectionEnd - field.selectionStart) + inserted.length > NOTE_LIMIT) {
                        event.preventDefault();
                        setPasteWarning(true);
                        revealNotePasteWarning(field, `${prefix}-paste-warning`);
                    } else setPasteWarning(false);
                }} onChange={event => { setPasteWarning(false); update({ ...draft, content: event.target.value }); }} />{pasteWarning && <p id={`${prefix}-paste-warning`} role="status">Nothing was added. Paste a shorter selection or free up space in this note first.</p>}</div></div>
                {missingNoteContent && <p id={`${prefix}-content-required`} role="status" className="ww-planning-help">Add some note content before saving.</p>}
                <div className="ww-planning-actions">{missingNoteContent && <button type="button" className="min-h-11 underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                    const field = document.getElementById(`${prefix}-content`);
                    if (!(field instanceof HTMLTextAreaElement)) return;
                    field.focus({ preventScroll: true });
                    revealNotePasteWarning(field, `${prefix}-content-required`);
                }}>Write note content</button>}<button disabled={!!busyAction} onClick={event => {
                    restoreNoteOpener.current = event.detail === 0 && document.activeElement === event.currentTarget;
                    closeEditor();
                }}>Cancel</button><button className="primary" disabled={!draft.content.trim() || !!busyAction} onClick={event => save(draft, clear, event)}>{busyAction === 'save' ? 'Saving…' : 'Save note'}</button></div>
            </>; }}</PlanningDraftForm>
        </div>}
        {!editing && !loading && !loadError && !noteListIncomplete && !scopedNotes.length && <div className="ww-tool-empty"><span>{scopedChapterId ? 'Chapter notebook' : 'Story notebook'}</span><h4>Save the thought before it disappears.</h4><p>Keep a fragment, research link, or future plot turn beside the story.</p><button onClick={event => openNoteEditor('new', event.currentTarget)}>Write the first note →</button></div>}
        {!!scopedNotes.length && <div className="ww-planning-controls"><label className={compositionDraft === null && query && visibleNotes.length ? '!basis-0' : undefined} htmlFor={`${prefix}-search`}>Search notes<input ref={noteSearch} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-search-cancel-button]:appearance-none" id={`${prefix}-search`} type="search" dir="auto" value={compositionDraft ?? query} placeholder="Title or content"
            onCompositionStart={event => { composingNotesSearch.current = true; setCompositionDraft(event.currentTarget.value); }}
            onCompositionEnd={event => {
                if (!composingNotesSearch.current) return;
                composingNotesSearch.current = false;
                setCompositionDraft(null);
                setQuery(event.currentTarget.value);
            }}
            onChange={event => {
                if (composingNotesSearch.current) setCompositionDraft(event.currentTarget.value);
                else setQuery(event.currentTarget.value);
            }} onKeyDown={event => {
                if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                    composingNotesSearch.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !query.trim()) return;
                const target = noteSearchResults.current?.querySelector<HTMLElement>('[data-note-result-title]') ?? noNoteSearchMatches.current;
                if (!target) return;
                event.preventDefault();
                focusVisibleNoteTarget(target);
            }} /></label>{compositionDraft === null && query && visibleNotes.length > 0 && <button type="button" aria-label="Clear notes search" className="min-h-11 min-w-11 shrink-0 rounded px-2 text-xs font-semibold underline underline-offset-4" onClick={() => {
            setQuery('');
            noteSearch.current?.focus();
        }}>Clear</button>}</div>}
        <p role="status" aria-atomic="true" className="ww-planning-help empty:sr-only">{!loading && !loadError && compositionDraft === null && query.trim() && visibleNotes.length > 0
            ? `${visibleNotes.length.toLocaleString()} matching ${visibleNotes.length === 1 ? 'note' : 'notes'}${noteListIncomplete ? ' loaded' : ''}`
            : ''}</p>
        {!loading && !loadError && !!scopedNotes.length && !visibleNotes.length && <p ref={noNoteSearchMatches} tabIndex={-1} className="ww-planning-no-results rounded-sm focus-visible:outline focus-visible:outline-2" role="status">{noteListIncomplete ? "None of the notes we could load match your search." : "No notes match your search."} <button type="button" onClick={event => {
            setQuery('');
            if (event.detail === 0) noteSearch.current?.focus();
        }}>Clear search</button></p>}
        <div ref={noteSearchResults} className="ww-story-tool-grid ww-planning-action-grid grid grid-cols-1 md:grid-cols-2 gap-4">{visibleNotes.map(note => <article key={note.id} className="p-4 bg-yellow-50 dark:bg-yellow-900/10 rounded-2xl border border-yellow-200 dark:border-yellow-900/30"><h4 dir="auto" data-note-result-title={note.id} tabIndex={-1} className="mb-2 text-start text-lg font-bold focus-visible:outline focus-visible:outline-2">{noteTitle(note.title)}</h4><div className="ww-planning-badges"><span>Private</span><span><bdi dir="auto">{scopeLabel}</bdi></span></div>{typeof note.content === 'string' ? <NoteCardBody content={note.content} bodyQuery={normalizeNoteSearchText(noteText(note.title)).includes(normalizeNoteSearchText(query.trim())) ? '' : query} /> : <p className="ww-planning-help">Note text unavailable</p>}<div className="ww-planning-card-actions"><button disabled={!!editing || !!busyAction} onClick={event => openNoteEditor(note, event.currentTarget)}>Edit</button><button disabled={note.id === editingNoteId || !!busyAction} onClick={() => { setDeleteError(''); setDeleteTarget(note); }}>Delete</button></div>{note.id === editingNoteId && <p className="ww-planning-help">Finish or cancel this edit before deleting the note.</p>}</article>)}</div>
        <ConfirmDialog isOpen={!!deleteTarget} title="Delete note?" message={<>“<bdi dir="auto">{noteTitle(deleteTarget?.title)}</bdi>” will be permanently removed.{deletePreviewText && <span className="mt-2 block"><strong>Note preview: </strong><bdi dir="auto">{deletePreviewText}</bdi></span>}</>} confirmLabel="Delete note" processingLabel="Deleting…" isProcessing={busyAction === 'delete'} error={deleteError} onCancel={() => { setDeleteTarget(null); setDeleteError(''); }} onConfirm={remove} />
    </div>;
};
