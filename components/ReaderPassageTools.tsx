import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { manuscriptPlainText } from '../utils/manuscriptText';
import { normalizeDecimalDigits } from '../utils/chapterSearchNumber';
import { HIDDEN_SPOILER_MARKER, normalizePassage, readerPassageExcerpt, type AuthoredPassage } from '../utils/readingTools';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Chapter, PassageBookmark } from '../types';
import * as api from '../api/client';
import { useDialog } from '../hooks/useDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { XMarkIcon } from './icons/Icons';

// Drafts are scoped to the displayed position and the actual authored text.
const unsavedNotes = new Map<string, Map<string, string>>();
const FIND_PAGE_SIZE = 50;
const FIND_QUERY_LIMIT = 200;
const PRIVATE_NOTE_LIMIT = 4000;
const savingPrivateNote = 'Saving online. Keep this tab open until the save is confirmed.';
const savedPrivateNote = 'Saved online · Only you can see this passage and note.';
const savedEarlierPrivateNote = 'Earlier note saved online. Newer changes are unsaved and retained in this tab.';
const FIND_EXCERPT_LENGTH = 180;
const SAVED_EXCERPT_LIMIT = 180;
const hasSavedExcerpt = (quote: unknown): quote is string => typeof quote === 'string' && !!quote.trim();
const savedPassageExcerpt = (quote: unknown) => hasSavedExcerpt(quote)
    ? renderHiddenSpoilers(readerPassageExcerpt(quote, SAVED_EXCERPT_LIMIT))
    : 'Saved excerpt unavailable';

const renderHiddenSpoilers = (text: string) => text.replaceAll(HIDDEN_SPOILER_MARKER, '[spoiler hidden]');
// Fold Latin accents for matching while retaining UTF-16 positions in the manuscript.
const indexFindText = (value: string) => {
    if (!/[^\x00-\x7f]/.test(value)) return { text: value.toLocaleLowerCase(), offsets: null };
    const offsets: number[] = [];
    let folded = '';
    for (const part of value.matchAll(/[\uFF61-\uFF9D][\uFF9E\uFF9F]?|\P{M}\p{M}*|\p{M}+/gu)) {
        const slice = part[0];
        // Lowercase before stripping Latin marks so Turkish dotted İ does not become dotless ı.
        const normalized = (/^[\uFF61-\uFF9F]/u.test(slice) ? slice.normalize('NFKC')
            : /^\p{Script=Latin}/u.test(slice) ? slice.toLocaleLowerCase().normalize('NFKD').replace(/\p{M}/gu, '') : slice.normalize('NFC')).replace(/[\u00AD\u200B\uFE0E\uFE0F]/g, '');
        // Fold before recording offsets because a supplementary digit takes
        // two UTF-16 units in the original passage and one in the search index.
        // A typed three-dot ellipsis and the author's single ellipsis glyph
        // match each other; all three search positions still map to that glyph.
        // Arabic queries can omit optional vowel marks. Preserve the authored
        // graphemes for display, and do not fold hamza or change base letters.
        // German uppercase commonly writes ß as SS. Record both folded
        // search characters at the original grapheme's position.
        const searchable = normalizeDecimalDigits(normalized.replace(/[\u064B-\u0652\u0670]/gu, ''))
            .replaceAll('…', '...').replace(/[ßẞ]/gu, 'ss');
        folded += searchable;
        const length = searchable.toLocaleLowerCase().length;
        for (let index = 0; index < length; index++) offsets.push(part.index ?? 0);
    }
    // Most keyboards enter straight quotes; keep the authored punctuation in the displayed passage.
    return { text: folded.toLocaleLowerCase().replace(/[\uFF01-\uFF5E]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0)).replace(/ς/g, "σ").replace(/[‐‑]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"'), offsets };
};
const findExcerptSegments = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
const findExcerpt = (text: string, matchOffset: number, lastMatchOffset: number) => {
    const segments = findExcerptSegments?.segment(text);
    const matchStart = segments?.containing(matchOffset)?.index ?? matchOffset;
    const lastMatchGrapheme = segments?.containing(lastMatchOffset);
    const matchEnd = lastMatchGrapheme
        ? lastMatchGrapheme.index + lastMatchGrapheme.segment.length
        : lastMatchOffset + ((text.codePointAt(lastMatchOffset) ?? 0) > 0xffff ? 2 : 1);
    // Keep the full ordinary match before spending space on its surroundings.
    const prefixBudget = Math.min(40, Math.max(0, FIND_EXCERPT_LENGTH - (matchEnd - matchStart) - 12));
    const desiredStart = text.length > FIND_EXCERPT_LENGTH ? Math.max(0, matchStart - prefixBudget) : 0;
    const safeStart = segments?.containing(desiredStart)?.index
        ?? (desiredStart > 0 && /[\uDC00-\uDFFF]/.test(text.charAt(desiredStart)) ? desiredStart - 1 : desiredStart);
    const remainder = text.slice(safeStart);
    // Keep results bounded even where many authored code units fold to one search character.
    const limit = Math.max(FIND_EXCERPT_LENGTH, Math.min(FIND_QUERY_LIMIT + 80, matchEnd - safeStart));
    const excerpt = readerPassageExcerpt(remainder, limit);
    const visibleEnd = excerpt.length - (excerpt === remainder ? 0 : 1);
    return {
        prefix: safeStart > 0 ? '…' : '',
        before: excerpt.slice(0, matchStart - safeStart),
        highlighted: excerpt.slice(matchStart - safeStart, Math.min(visibleEnd, matchEnd - safeStart)),
        after: excerpt.slice(Math.min(visibleEnd, matchEnd - safeStart)),
    };
};

export const ReaderPassageTools: React.FC<{
    open: boolean; preferFindFocus?: boolean; preferNoteFocus?: boolean; onClose: () => void; bookId: string; chapterId: string; chapters: Chapter[];
    userId?: string; paragraphIndex: number | null; draftPassageText: string; isPreview?: boolean; chapterRosterIncomplete?: boolean; recoveredBookmarkId?: string | null; onNavigate: (bookmark: PassageBookmark, finish: (error: string | null) => void) => void;
    onFind: (index: number, match: { text: string; offset: number; tableCaption?: number; figureCaption?: number }) => void; matchesSavedPassage: (bookmark: PassageBookmark) => boolean; findPassages: AuthoredPassage[]; onSignIn: () => void;
}> = ({ open, preferFindFocus = false, preferNoteFocus = false, onClose, bookId, chapterId, chapters, userId, paragraphIndex, draftPassageText, isPreview = false, chapterRosterIncomplete = false, recoveredBookmarkId, onNavigate, onFind, matchesSavedPassage, findPassages, onSignIn }) => {
    const draftLocation = JSON.stringify([userId ?? 'guest', bookId, chapterId, paragraphIndex]);
    const draftPassage = normalizePassage(draftPassageText);
    const draftKey = JSON.stringify([draftLocation, draftPassage]);
    const [bookmarks, setBookmarks] = useState<PassageBookmark[]>([]);
    const [loadedBookmarkContext, setLoadedBookmarkContext] = useState<string | null>(null);
    const [removeTarget, setRemoveTarget] = useState<PassageBookmark | null>(null);
    const [removeError, setRemoveError] = useState('');
    const [rowRemovalErrors, setRowRemovalErrors] = useState<Record<string, string>>({});
    const [openError, setOpenError] = useState<{ id: string; message: string } | null>(null);
    useEffect(() => {
        if (!open) { setRemoveTarget(null); setRemoveError(''); setRowRemovalErrors({}); setOpenError(null); }
    }, [open]);
    const [note, setNote] = useState('');
    const [query, setQuery] = useState('');
    const [queryPasteWarning, setQueryPasteWarning] = useState(false);
    const [queryComposition, setQueryComposition] = useState<string | null>(null);
    const composingQuery = useRef(false);
    const updateQuery = (value: string) => {
        setQuery(value);
        setFindPage(0);
    };
    const resetQueryComposition = () => {
        composingQuery.current = false;
        setQueryComposition(null);
    };
    const [findPage, setFindPage] = useState(0);
    const pendingFindPage = useRef<{ page: number; trigger: HTMLButtonElement } | null>(null);
    const showFindPage = (page: number, trigger: HTMLButtonElement) => {
        pendingFindPage.current = { page, trigger };
        setFindPage(page);
    };
    const findInputRef = useRef<HTMLInputElement>(null);
    const privateNoteRef = useRef<HTMLTextAreaElement>(null);
    const findResultsRef = useRef<HTMLDivElement>(null);
    const emptyFindResult = useRef<HTMLParagraphElement>(null);
    const [loadError, setLoadError] = useState(false);
    const [partialBookmarks, setPartialBookmarks] = useState(false);
    const [saveFailure, setSaveFailure] = useState<{ key: string; message: string } | null>(null);
    const error = saveFailure?.key === draftKey ? saveFailure.message : '';
    const noteSaveButton = useRef<HTMLButtonElement>(null);
    const noteSaveError = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const button = noteSaveButton.current;
        if (!error || !button) return;
        const bounds = button.getBoundingClientRect();
        const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        // Reveal the result if the reader is still at Save, without pulling them back if they moved away.
        if (document.activeElement === button || button.contains(hit)) {
            noteSaveError.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
    }, [error]);
    const [status, setStatus] = useState('');
    const [busy, setBusy] = useState(false);
    const [savingPassage, setSavingPassage] = useState(false);
    const [loading, setLoading] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const keyboardReload = useRef<{ context: string; trigger: HTMLButtonElement; destination?: 'note' } | null>(null);
    const ref = useDialog(open, onClose, !busy);
    const overlayRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const overlay = overlayRef.current;
        const viewport = window.visualViewport;
        if (!open || !overlay || !viewport) return;
        const compact = window.matchMedia('(max-width: 720px)');
        const fitVisualViewport = () => {
            const top = Math.max(0, viewport.offsetTop);
            const left = Math.max(0, viewport.offsetLeft);
            const right = Math.max(0, window.innerWidth - viewport.width - left);
            const bottom = Math.max(0, window.innerHeight - viewport.height - top);
            const largestInset = Math.max(top, right, bottom, left);
            overlay.style.padding = compact.matches && largestInset > 2
                ? `${top}px ${right}px ${bottom}px ${left}px` : '';
        };
        fitVisualViewport();
        viewport.addEventListener('resize', fitVisualViewport);
        viewport.addEventListener('scroll', fitVisualViewport);
        window.addEventListener('resize', fitVisualViewport);
        return () => {
            viewport.removeEventListener('resize', fitVisualViewport);
            viewport.removeEventListener('scroll', fitVisualViewport);
            window.removeEventListener('resize', fitVisualViewport);
            overlay.style.padding = '';
        };
    }, [open]);
    useLayoutEffect(() => {
        const panel = ref.current;
        if (!open || !panel || !openError) return;
        const row = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-saved-passage-open]'))
            .find(button => button.dataset.savedPassageOpen === openError.id);
        if (row) revealPlanningFieldFeedback(row, `reader-open-passage-error-${encodeURIComponent(openError.id)}`, { element: panel, stickyStart: 'header' });
    }, [open, openError, ref]);
    useLayoutEffect(() => {
        const button = noteSaveButton.current;
        const panel = ref.current;
        if (open && button && panel && (status === savingPrivateNote || status === savedPrivateNote || status === savedEarlierPrivateNote)) {
            revealPlanningFieldFeedback(button, 'reader-passage-status', { element: panel, stickyStart: 'header' });
        }
    }, [open, ref, status]);
    useLayoutEffect(() => {
        const panel = ref.current;
        const field = findInputRef.current;
        const warning = panel?.querySelector<HTMLElement>('#reader-find-paste-warning');
        if (!open || !queryPasteWarning || !panel || !field || !warning || document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const bottom = Math.min(panel.getBoundingClientRect().bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight)) - 6;
        const shift = warning.getBoundingClientRect().bottom - bottom;
        if (shift > 0) panel.scrollBy({ top: shift, behavior: 'instant' });
        else revealPlanningFieldFeedback(field, 'reader-find-paste-warning', { element: panel, stickyStart: 'header' });
    }, [open, queryPasteWarning, ref]);
    const privateNoteOverLimit = note.length > PRIVATE_NOTE_LIMIT;
    useLayoutEffect(() => {
        const panel = ref.current;
        const field = privateNoteRef.current;
        if (open && privateNoteOverLimit && panel && field) {
            revealPlanningFieldFeedback(field, 'reader-note-length', { element: panel, stickyStart: 'header' });
        }
    }, [open, privateNoteOverLimit, ref]);
    useLayoutEffect(() => {
        if (!open || !preferNoteFocus || paragraphIndex === null || !userId) return;
        privateNoteRef.current?.scrollIntoView({ block: 'center' });
    }, [open, preferNoteFocus, paragraphIndex, userId]);
    const recoveredRow = useRef<HTMLButtonElement>(null);
    const savedPassagesHeading = useRef<HTMLHeadingElement>(null);
    const [keyboardRemovalId, setKeyboardRemovalId] = useState<string | null>(null);
    const pendingRemovalFocus = useRef<{ removed: string; next?: string; context: string } | null>(null);
    useEffect(() => {
        if (!open || !recoveredBookmarkId || loading || loadError) return;
        const frame = requestAnimationFrame(() => {
            const row = recoveredRow.current;
            row?.scrollIntoView({ block: 'nearest' });
            row?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [open, recoveredBookmarkId, loading, loadError]);
    const bookmarkContext = JSON.stringify([userId, bookId]);
    useLayoutEffect(() => {
        const reload = keyboardReload.current;
        if (!reload) return;
        if (!open || reload.context !== bookmarkContext) {
            keyboardReload.current = null;
            return;
        }
        // Leave the same Retry button in place through pending and failed reads.
        if (loading) return;
        keyboardReload.current = null;
        if (!loadError && !partialBookmarks && (document.activeElement === reload.trigger || document.activeElement === document.body)) {
            if (reload.destination === 'note' && privateNoteRef.current) {
                privateNoteRef.current.focus();
                return;
            }
            const firstPassage = ref.current?.querySelector<HTMLButtonElement>('[data-saved-passage-open]');
            (firstPassage ?? savedPassagesHeading.current)?.focus();
        }
    }, [bookmarkContext, open, loading, loadError, partialBookmarks, ref]);
    const bookmarkContextRef = useRef(bookmarkContext);
    bookmarkContextRef.current = bookmarkContext;
    useLayoutEffect(() => {
        const target = pendingRemovalFocus.current;
        if (!target) return;
        if (!open || target.context !== bookmarkContext) { pendingRemovalFocus.current = null; return; }
        if (bookmarks.some(bookmark => bookmark.id === target.removed)) return;
        pendingRemovalFocus.current = null;
        const rowButton = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[data-saved-passage-open]') ?? [])
            .find(button => button.dataset.savedPassageOpen === target.next);
        (rowButton ?? savedPassagesHeading.current)?.focus();
    }, [bookmarks, bookmarkContext, open, ref]);
    const bookmarkRead = useRef<{ context: string; saves: Map<string, PassageBookmark>; removals: Set<string> } | null>(null);
    const draftsAtLocation = unsavedNotes.get(draftLocation);
    const earlierDrafts = [...(draftsAtLocation?.entries() ?? [])]
        .filter(([text, draft]) => text !== draftPassage && draft.trim());
    const removeLocalDraft = () => {
        const drafts = unsavedNotes.get(draftLocation);
        drafts?.delete(draftPassage);
        if (drafts?.size === 0) unsavedNotes.delete(draftLocation);
    };
    const draftVersion = useRef({ key: draftKey, version: 0 });
    if (draftVersion.current.key !== draftKey) draftVersion.current = { key: draftKey, version: draftVersion.current.version + 1 };
    useEffect(() => { setBookmarks([]); setLoadedBookmarkContext(null); setNote(''); setStatus(''); setSaveFailure(null); setLoadError(false); setPartialBookmarks(false); setRowRemovalErrors({}); }, [bookId, userId]);
    useEffect(() => {
        if (!open || !userId) return;
        let active = true; setLoading(true);
        const read = { context: bookmarkContext, saves: new Map<string, PassageBookmark>(), removals: new Set<string>() };
        bookmarkRead.current = read;
        api.getPassageBookmarks(bookId).then(items => {
            if (active) {
                if (!Array.isArray(items)) throw new Error('Invalid saved passage list');
                const validItems = items.filter(item => item && typeof item.id === 'string' && item.id.trim()
                    && item.bookId === bookId && typeof item.chapterId === 'string' && item.chapterId.trim()
                    && Number.isSafeInteger(item.paragraphIndex) && item.paragraphIndex >= 0
                    && (typeof item.note === 'string' || item.note == null));
                const ambiguous = new Set<string>();
                const shown = new Set([...read.saves.keys(), ...read.removals]);
                const serverById = new Map<string, PassageBookmark>();
                for (const item of validItems) {
                    if (shown.has(item.id)) continue;
                    const previous = serverById.get(item.id);
                    const previousTime = previous ? Date.parse(previous.updatedAt) : NaN;
                    const nextTime = Date.parse(item.updatedAt);
                    if (!previous || (Number.isFinite(nextTime) && (!Number.isFinite(previousTime) || nextTime > previousTime))) {
                        serverById.set(item.id, item);
                        ambiguous.delete(item.id);
                    } else if ((nextTime === previousTime || (!Number.isFinite(nextTime) && !Number.isFinite(previousTime)))
                        && (item.note !== previous.note || item.chapterId !== previous.chapterId
                            || item.paragraphIndex !== previous.paragraphIndex || item.quote !== previous.quote)) {
                        ambiguous.add(item.id);
                    }
                }
                setPartialBookmarks(validItems.length !== items.length || ambiguous.size > 0);
                const unchanged = [...serverById].flatMap(([id, item]) => ambiguous.has(id) ? [] : [item]);
                setBookmarks([...Array.from(read.saves.values()).reverse(), ...unchanged]);
                setLoadedBookmarkContext(bookmarkContext);
                setLoadError(false);
            }
        }).catch(() => { if (active) setLoadError(true); })
            .finally(() => {
                if (bookmarkRead.current === read) bookmarkRead.current = null;
                if (active) setLoading(false);
            });
        return () => {
            active = false;
            if (bookmarkRead.current === read) bookmarkRead.current = null;
        };
    }, [bookId, userId, bookmarkContext, open, attempt]);
    const visibleBookmarks = loadedBookmarkContext === bookmarkContext ? bookmarks : [];
    const atThisPosition = visibleBookmarks.filter(item => item.chapterId === chapterId && item.paragraphIndex === paragraphIndex);
    // A chapter edit can move paragraphs. The server saves by position, so a new
    // note here could overwrite a private note that was saved for other text.
    const conflictingNote = atThisPosition.find(item => item.note?.trim() && !matchesSavedPassage(item));
    const existing = conflictingNote ? undefined : atThisPosition[0];
    const savedNoteNeedsReload = loadError || (partialBookmarks && !existing);
    // An empty field is not confirmation that this passage has no saved note.
    const bookmarkWriteBlocked = !!userId && (loading || loadedBookmarkContext !== bookmarkContext || savedNoteNeedsReload || Boolean(conflictingNote));
    const chapterTitleFor = (id: string) => {
        const index = chapters.findIndex(chapter => chapter.id === id);
        if (index < 0) return 'Unavailable chapter';
        const title = chapters[index].title;
        return (typeof title === 'string' && manuscriptPlainText(title.replaceAll('<', '&lt;'))) || (chapterRosterIncomplete ? "Untitled chapter" : `Chapter ${(index + 1).toLocaleString()}`);
    };
    const bookmarkChapterTitle = (bookmark: PassageBookmark) => chapterTitleFor(bookmark.chapterId);
    const displayedSavedExcerpt = (bookmark: PassageBookmark) => {
        // The server saves the original text for matching. Display the masked
        // copy only when this chapter confirms it is still the same passage.
        const masked = bookmark.chapterId === chapterId ? findPassages[bookmark.paragraphIndex]?.text : undefined;
        return savedPassageExcerpt(masked?.includes(HIDDEN_SPOILER_MARKER) && matchesSavedPassage(bookmark) ? masked : bookmark.quote);
    };
    // The same bookmark can acquire a newer saved note on another device.
    // An open, unsaved local draft still takes precedence over that snapshot.
    useEffect(() => { setNote(unsavedNotes.get(draftLocation)?.get(draftPassage) ?? existing?.note ?? ''); }, [draftKey, existing?.id, existing?.note]);
    useEffect(() => { setStatus(unsavedNotes.get(draftLocation)?.has(draftPassage) ? 'Unsaved note retained in this tab' : ''); }, [draftKey]);
    const normalizedQuery = indexFindText(normalizePassage(query)).text;
    const indexedPassages = useMemo(() => findPassages.map(passage => indexFindText(passage.text)), [findPassages]);
    const matches = useMemo(() => {
        if (!normalizedQuery) return [];
        return findPassages.flatMap(({ text, childRanges, tableCaption, figureCaption }, index) => {
            const passage = indexedPassages[index];
            let rangeIndex = 0;
            for (let match = passage.text.indexOf(normalizedQuery); match >= 0; match = passage.text.indexOf(normalizedQuery, match + 1)) {
                const last = match + normalizedQuery.length - 1;
                const offset = passage.offsets?.[match] ?? match;
                const lastOffset = passage.offsets?.[last] ?? last;
                // A quote or list can contain paragraphs that already have their own
                // results. Keep wrapper matches only for its own text or across blocks.
                while (childRanges?.[rangeIndex] && childRanges[rangeIndex][1] <= offset) rangeIndex++;
                const child = childRanges?.[rangeIndex];
                if (!child || offset < child[0] || lastOffset >= child[1]) return [{ text, index, offset, lastOffset, tableCaption, figureCaption }];
            }
            return [];
        });
    }, [normalizedQuery, findPassages, indexedPassages]);
    const maxFindPage = Math.max(0, Math.ceil(matches.length / FIND_PAGE_SIZE) - 1);
    const activeFindPage = Math.min(findPage, maxFindPage);
    const firstMatch = activeFindPage * FIND_PAGE_SIZE;
    const lastMatch = Math.min(firstMatch + FIND_PAGE_SIZE, matches.length);
    useEffect(() => { setFindPage(0); resetQueryComposition(); }, [chapterId]);
    useEffect(() => {
        if (open) return;
        resetQueryComposition();
        setQueryPasteWarning(false);
    }, [open]);
    useEffect(() => { if (findResultsRef.current) findResultsRef.current.scrollTop = 0; }, [query, activeFindPage]);
    useLayoutEffect(() => {
        const request = pendingFindPage.current;
        if (!request) return;
        pendingFindPage.current = null;
        const panel = ref.current;
        const results = findResultsRef.current;
        const first = results?.querySelector('button');
        if (!open || request.page !== activeFindPage || !panel || !results || !first) return;
        results.scrollTop = 0;
        const viewport = window.visualViewport;
        const frame = panel.getBoundingClientRect();
        const top = Math.max(frame.top, panel.querySelector('header')?.getBoundingClientRect().bottom ?? frame.top, viewport?.offsetTop ?? 0) + 6;
        const bottom = Math.min(frame.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight)) - 6;
        if (bottom <= top) return;
        const row = first.getBoundingClientRect();
        const shift = Math.min(row.bottom, row.top + bottom - top) - bottom;
        if (shift <= 0) return;
        if (document.activeElement === request.trigger && request.trigger.getBoundingClientRect().top - shift < top) {
            first.focus({ preventScroll: true });
        }
        panel.scrollBy({ top: shift, behavior: 'instant' });
    }, [activeFindPage, open, ref]);
    const editPassageSearch = () => {
        const search = findInputRef.current;
        if (!search) return;
        search.focus({ preventScroll: true });
        search.select();
        search.scrollIntoView({ block: 'center' });
    };

    if (!open) return null;
    const changePrivateNote = (value: string) => {
        draftVersion.current.version += 1;
        setNote(value);
        setSaveFailure(null);
        // Undoing an edit back to a confirmed saved value must not leave a
        // draft that hides a later change made on another device.
        const saved = (existing?.note ?? '').replace(/\r\n?/g, '\n');
        if (!busy && !bookmarkWriteBlocked && value === saved) {
            removeLocalDraft();
            setStatus('');
        } else {
            const drafts = unsavedNotes.get(draftLocation) ?? new Map<string, string>();
            drafts.set(draftPassage, value);
            unsavedNotes.set(draftLocation, drafts);
            setStatus('Unsaved note retained in this tab');
        }
    };
    const save = async () => {
        if (paragraphIndex === null || busy || bookmarkWriteBlocked) return;
        if (!userId) { onSignIn(); return; }
        const submittedNote = unsavedNotes.get(draftLocation)?.get(draftPassage) ?? existing?.note ?? '';
        if (submittedNote.length > PRIVATE_NOTE_LIMIT) return;
        const submittedVersion = draftVersion.current.version;
        setBusy(true); setSavingPassage(true); setSaveFailure(null); setStatus(savingPrivateNote);
        try {
            const saved = await api.savePassageBookmark(bookId, chapterId, paragraphIndex, submittedNote);
            if (bookmarkContextRef.current !== bookmarkContext) return;
            if (!saved || typeof saved.id !== 'string' || !saved.id.trim() || saved.bookId !== bookId
                || saved.chapterId !== chapterId || saved.paragraphIndex !== paragraphIndex || typeof saved.note !== 'string'
                || saved.note.replace(/\r\n?/g, '\n').trim() !== submittedNote.replace(/\r\n?/g, '\n').trim()) {
                throw new Error('Private passage save was not confirmed');
            }
            const replacedId = existing?.id !== saved.id ? existing?.id : undefined;
            const inFlightRead = bookmarkRead.current;
            if (inFlightRead?.context === bookmarkContext) {
                if (replacedId) {
                    inFlightRead.saves.delete(replacedId);
                    inFlightRead.removals.add(replacedId);
                }
                inFlightRead.removals.delete(saved.id);
                inFlightRead.saves.set(saved.id, saved);
            }
            const unchanged = draftVersion.current.key === draftKey && draftVersion.current.version === submittedVersion;
            if (unchanged) removeLocalDraft();
            setBookmarks(items => [saved, ...items.filter(item => item.id !== saved.id && item.id !== replacedId)]);
            setLoadedBookmarkContext(bookmarkContext);
            setStatus(unchanged ? savedPrivateNote : savedEarlierPrivateNote);
        } catch (failure) {
            if (bookmarkContextRef.current === bookmarkContext) {
                const rejected = failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
                setSaveFailure({ key: draftKey, message: rejected ? 'This passage could not be saved. Your note remains here; try again.'
                    : 'WordWeft couldn’t confirm the online save. Your note is still in this tab.' });
                setStatus(rejected ? 'Not saved online' : '');
            }
        }
        finally { setSavingPassage(false); setBusy(false); }
    };
    const remove = async (bookmark: PassageBookmark, keyboardTrigger?: HTMLButtonElement) => {
        if (busy) return; setBusy(true); setSaveFailure(null); setRemoveError('');
        if (keyboardTrigger) setKeyboardRemovalId(bookmark.id);
        setRowRemovalErrors(previous => {
            if (!previous[bookmark.id]) return previous;
            const next = { ...previous };
            delete next[bookmark.id];
            return next;
        });
        try {
            await api.deletePassageBookmark(bookmark.id);
            if (bookmarkContextRef.current !== bookmarkContext) return;
            const inFlightRead = bookmarkRead.current;
            if (inFlightRead?.context === bookmarkContext) {
                inFlightRead.saves.delete(bookmark.id);
                inFlightRead.removals.add(bookmark.id);
            }
            if (keyboardTrigger && document.activeElement === keyboardTrigger) {
                const index = bookmarks.findIndex(item => item.id === bookmark.id);
                pendingRemovalFocus.current = { removed: bookmark.id, next: (bookmarks[index + 1] ?? bookmarks[index - 1])?.id, context: bookmarkContext };
            }
            setBookmarks(items => items.filter(item => item.id !== bookmark.id));
            setStatus('Passage removed.');
            setRemoveTarget(null);
        }
        catch {
            const message = 'The passage could not be removed. Try again.';
            if (bookmarkContextRef.current !== bookmarkContext) return;
            if (bookmark.note?.trim()) setRemoveError(message);
            else setRowRemovalErrors(previous => ({ ...previous, [bookmark.id]: message }));
        }
        finally { setBusy(false); setKeyboardRemovalId(null); }
    };
    return <div ref={overlayRef} className="reader-tools-overlay"
        onPointerDown={event => { event.currentTarget.dataset.backdropPress = event.target === event.currentTarget ? "direct" : ""; }}
        onPointerCancel={event => { delete event.currentTarget.dataset.backdropPress; }}
        onClick={event => {
            const dismiss = event.currentTarget.dataset.backdropPress === "direct" && event.target === event.currentTarget;
            delete event.currentTarget.dataset.backdropPress;
            if (dismiss && !busy) onClose();
        }}>
        <section ref={ref} tabIndex={-1} id="reader-passage-tools-dialog" role="dialog" aria-modal="true" aria-labelledby="passage-tools-title" className="reader-tools-panel">
            <header><div><span className="ww-page-eyebrow">Your reading space</span><h2 id="passage-tools-title">Passages & find</h2></div><button type="button" onClick={onClose} disabled={busy} aria-label="Close passage tools"><XMarkIcon className="w-5 h-5" /></button></header>
            {visibleBookmarks.length > 0 && <button type="button" className="min-h-11 self-start underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => {
                const heading = savedPassagesHeading.current;
                const panel = ref.current;
                if (!panel || !heading) return;
                const panelTop = panel.getBoundingClientRect().top;
                const headerBottom = panel.querySelector('header')?.getBoundingClientRect().bottom ?? panelTop;
                const visibleTop = Math.max(panelTop, headerBottom, window.visualViewport?.offsetTop ?? 0) + 8;
                panel.scrollBy({ top: heading.getBoundingClientRect().top - visibleTop, behavior: 'instant' });
                heading.focus({ preventScroll: true });
            }}>Jump to saved passages</button>}
            <label htmlFor="reader-find">{isPreview ? 'Find in this preview' : 'Find in this chapter'}</label><div className="flex min-w-0 items-center gap-2" onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || (!(queryComposition ?? query).length && !queryPasteWarning)
                    || composingQuery.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.repeat) return;
                if (queryPasteWarning) {
                    setQueryPasteWarning(false);
                    return;
                }
                resetQueryComposition();
                updateQuery('');
                if (document.activeElement !== findInputRef.current) findInputRef.current?.focus({ preventScroll: true });
            }}>
                <input ref={findInputRef} dir="auto" id="reader-find" data-dialog-focus={preferFindFocus && paragraphIndex === null && !recoveredBookmarkId || undefined} className="min-w-0 [&::-webkit-search-cancel-button]:appearance-none" aria-describedby={['reader-find-chapter', isPreview && 'reader-find-preview-help', matches.length > 0 && 'reader-find-keyboard-help', queryPasteWarning && 'reader-find-paste-warning'].filter(Boolean).join(' ') || undefined} type="search" maxLength={FIND_QUERY_LIMIT} value={queryComposition ?? query}
                    onPaste={event => {
                        const raw = event.clipboardData.getData('text/plain');
                        const pasted = raw.replace(/[\r\n]+/g, ' ');
                        const input = event.currentTarget;
                        const start = input.selectionStart ?? input.value.length;
                        const end = input.selectionEnd ?? start;
                        if (input.value.length - (end - start) + pasted.length > FIND_QUERY_LIMIT) {
                            event.preventDefault();
                            setQueryPasteWarning(true);
                            return;
                        }
                        setQueryPasteWarning(false);
                        if (pasted === raw) return;
                        event.preventDefault();
                        input.setRangeText(pasted, start, end, 'end');
                        if (composingQuery.current) setQueryComposition(input.value);
                        else updateQuery(input.value);
                    }}
                    onCompositionStart={event => { composingQuery.current = true; setQueryComposition(event.currentTarget.value); }}
                    onCompositionEnd={event => {
                        if (!composingQuery.current) { event.currentTarget.value = query; return; }
                        resetQueryComposition();
                        updateQuery(event.currentTarget.value);
                    }}
                    onChange={event => {
                        setQueryPasteWarning(false);
                        if (composingQuery.current) setQueryComposition(event.currentTarget.value);
                        else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = query;
                        else updateQuery(event.currentTarget.value);
                    }}
                    onKeyDown={event => {
                        if ((event.key !== 'Enter' && event.key !== 'ArrowDown') || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composingQuery.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        const first = findResultsRef.current?.querySelector('button');
                        const target = first ?? (event.key === 'Enter' && query.trim() ? emptyFindResult.current : null);
                        if (!target) return;
                        event.preventDefault();
                        if (first) first.focus();
                        else {
                            target.focus({ preventScroll: true });
                            target.scrollIntoView({ block: 'center', behavior: 'instant' });
                        }
                    }}
                    placeholder="A name, phrase, or word" />
                {(queryComposition ?? query).length > 0 && <button type="button" aria-label="Clear passage search" className="shrink-0 border border-[var(--reader-line)] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => { resetQueryComposition(); updateQuery(''); setQueryPasteWarning(false); findInputRef.current?.focus({ preventScroll: true }); }}>Clear</button>}
            </div>
            {queryPasteWarning && <p id="reader-find-paste-warning" role="status" className="[overflow-wrap:anywhere]">Nothing was pasted. Passage search supports up to {FIND_QUERY_LIMIT.toLocaleString()} characters.</p>}
            <p id="reader-find-chapter" className="[overflow-wrap:anywhere]">Searching chapter: <bdi dir="auto">{chapterTitleFor(chapterId)}</bdi></p>
            {matches.length > 0 && <p id="reader-find-keyboard-help">Press Enter or Down Arrow to focus the first match on this page.</p>}
            {isPreview && <p id="reader-find-preview-help">Only the preview text is searched.</p>}
            {query.trim() && <>
                <p ref={matches.length === 0 ? emptyFindResult : undefined} tabIndex={matches.length === 0 ? -1 : undefined} role="status" aria-atomic="true" className="[overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
                    {matches.length === 0 ? <>No passages match <bdi dir="auto">“{query.trim()}”</bdi> in {isPreview ? "this preview" : "this chapter"}.</>
                        : matches.length > FIND_PAGE_SIZE
                            ? `Showing ${(firstMatch + 1).toLocaleString()}–${lastMatch.toLocaleString()} of ${matches.length.toLocaleString()} matching passages`
                            : `${matches.length.toLocaleString()} ${matches.length === 1 ? 'passage matches' : 'passages match'}`}
                </p>
                {!matches.length && <button type="button" className="underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={editPassageSearch}>Edit passage search</button>}
                {maxFindPage > 0 && <nav aria-label="Passage search pages" className="my-2 flex flex-wrap gap-2">
                    <p id="reader-find-page-position" className="basis-full">Page {(activeFindPage + 1).toLocaleString()} of {(maxFindPage + 1).toLocaleString()}</p>
                    {maxFindPage > 1 && <button type="button" className="border border-[var(--reader-line)] aria-disabled:opacity-50" aria-describedby="reader-find-page-position" aria-controls="reader-find-results" aria-disabled={activeFindPage === 0} onClick={event => { if (activeFindPage > 0) showFindPage(0, event.currentTarget); }}>First matches</button>}
                    <button type="button" className="border border-[var(--reader-line)] aria-disabled:opacity-50" aria-describedby="reader-find-page-position" aria-controls="reader-find-results" aria-disabled={activeFindPage === 0} onClick={event => { if (activeFindPage > 0) showFindPage(activeFindPage - 1, event.currentTarget); }}>Previous matches</button>
                    <button type="button" className="border border-[var(--reader-line)] aria-disabled:opacity-50" aria-describedby="reader-find-page-position" aria-controls="reader-find-results" aria-disabled={activeFindPage === maxFindPage} onClick={event => { if (activeFindPage < maxFindPage) showFindPage(activeFindPage + 1, event.currentTarget); }}>Next matches</button>
                    {maxFindPage > 1 && <button type="button" className="border border-[var(--reader-line)] aria-disabled:opacity-50" aria-describedby="reader-find-page-position" aria-controls="reader-find-results" aria-disabled={activeFindPage === maxFindPage} onClick={event => { if (activeFindPage < maxFindPage) showFindPage(maxFindPage, event.currentTarget); }}>Last matches</button>}
                    <button type="button" className="underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={editPassageSearch}>Edit passage search</button>
                </nav>}
                <div id="reader-find-results" ref={findResultsRef} role={matches.length ? "region" : undefined} aria-label={matches.length ? "Matching passages" : undefined} className="reader-find-results">{matches.slice(firstMatch, lastMatch).map(match => {
                    const excerpt = findExcerpt(match.text, match.offset, match.lastOffset);
                    return <button type="button" key={match.index} onClick={() => { onClose(); onFind(match.index, { text: match.text, offset: match.offset, tableCaption: match.tableCaption, figureCaption: match.figureCaption }); }}>
                        <strong>{match.figureCaption !== undefined ? 'Figure caption' : match.tableCaption !== undefined ? 'Table caption' : `Passage ${(match.index + 1).toLocaleString()}`}</strong>
                        <span dir="auto" className="text-start">{excerpt.prefix}{renderHiddenSpoilers(excerpt.before)}<mark className="rounded-sm bg-[var(--reader-accent-soft)] font-semibold text-[var(--reader-ink)]">{renderHiddenSpoilers(excerpt.highlighted)}</mark>{renderHiddenSpoilers(excerpt.after)}</span>
                    </button>;
                })}</div>
            </>}
            {paragraphIndex !== null && <section className="reader-private-note"><h3>Keep passage {(paragraphIndex + 1).toLocaleString()}</h3><p className="[overflow-wrap:anywhere]">In chapter: <bdi dir="auto">{chapterTitleFor(chapterId)}</bdi></p><blockquote dir="auto" className="text-start [overflow-wrap:anywhere]">{renderHiddenSpoilers(findPassages[paragraphIndex]?.text ?? '')}</blockquote>{userId ? <>{earlierDrafts.length > 0 && <div className="reader-saved-passage-error">
                <p>This passage changed. Your earlier note draft is still in this tab, but it hasn’t been added to this passage.</p>
                <details key={draftKey}>
                    <summary className="min-h-11 cursor-pointer content-center underline focus-visible:outline focus-visible:outline-2">View your earlier note draft{earlierDrafts.length > 1 ? 's' : ''}</summary>
                    {earlierDrafts.map(([text, draft]) => <p key={text} dir="auto" className="my-2 whitespace-pre-wrap text-start [overflow-wrap:anywhere]">{draft}</p>)}
                </details>
            </div>}<label htmlFor="reader-private-note">Private note (optional)</label><textarea ref={privateNoteRef} className="scroll-mt-[36px]" dir="auto" id="reader-private-note" data-dialog-focus={preferNoteFocus || undefined} aria-describedby="reader-note-length" aria-invalid={note.length > PRIVATE_NOTE_LIMIT || undefined} rows={4} value={note} onChange={event => changePrivateNote(event.target.value)} /><p id="reader-note-length">{note.length.toLocaleString()} of {PRIVATE_NOTE_LIMIT.toLocaleString()} characters{note.length > PRIVATE_NOTE_LIMIT ? <span role="status"> · Remove {(note.length - PRIVATE_NOTE_LIMIT).toLocaleString()} {note.length - PRIVATE_NOTE_LIMIT === 1 ? 'character' : 'characters'} to save.</span> : note.length === PRIVATE_NOTE_LIMIT && <span role="status"> · Limit reached</span>}</p> <p>Private to your account. Notes are never posted as comments. Unsaved notes stay in this tab until you reload or close it. Save online before leaving.</p></> : <p>Sign in before writing a private note. Saved passages and notes stay private to your account.</p>}{conflictingNote && <div className="reader-saved-passage-error">
                    <p id="reader-note-conflict" role="status">{hasSavedExcerpt(conflictingNote.quote)
                        ? 'A saved note belongs to a different passage at this position. Saving here could replace that note.'
                        : 'The earlier passage excerpt is unavailable. Saving here could replace its private note.'}</p>
                    <button type="button" className="min-h-11 focus-visible:outline focus-visible:outline-2" onClick={() => {
                        const panel = ref.current;
                        const target = hasSavedExcerpt(conflictingNote.quote)
                            ? Array.from(panel?.querySelectorAll<HTMLButtonElement>('[data-saved-passage-open]') ?? [])
                                .find(button => button.dataset.savedPassageOpen === conflictingNote.id)
                            : Array.from(panel?.querySelectorAll<HTMLElement>('[data-saved-private-note]') ?? [])
                                .find(note => note.dataset.savedPrivateNote === conflictingNote.id);
                        target?.focus({ preventScroll: true });
                        target?.scrollIntoView({ block: 'center' });
                    }}>{hasSavedExcerpt(conflictingNote.quote) ? 'View the original saved passage' : 'View the saved private note'}</button>
                </div>}{bookmarkWriteBlocked && !conflictingNote && <p id="reader-note-readiness" role="status">{savedNoteNeedsReload ? 'Reload saved passages before saving, so WordWeft can check for an existing note. Your draft stays here.' : 'Checking for an existing private note. You can keep editing while it loads.'}</p>}{userId && savedNoteNeedsReload && !conflictingNote && <button type="button" className="underline underline-offset-4 focus-visible:outline focus-visible:outline-2 aria-disabled:opacity-60" aria-describedby="reader-note-readiness" aria-disabled={loading || busy || undefined} aria-busy={loading || undefined} onClick={event => {
                if (loading || busy) return;
                if (event.detail === 0) keyboardReload.current = { context: bookmarkContext, trigger: event.currentTarget, destination: 'note' };
                setAttempt(value => value + 1);
            }}>{loading ? 'Reloading saved passages…' : 'Reload saved passages'}</button>}<button ref={noteSaveButton} type="button" className="reader-tools-primary aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" disabled={!busy && !!userId && note.length > PRIVATE_NOTE_LIMIT} aria-disabled={busy || bookmarkWriteBlocked || undefined} aria-busy={savingPassage || (bookmarkWriteBlocked && !savedNoteNeedsReload && !conflictingNote) || undefined} aria-describedby={[savingPassage && "reader-passage-status", error && "reader-passage-save-error", conflictingNote && "reader-note-conflict", bookmarkWriteBlocked && !conflictingNote && "reader-note-readiness"].filter(Boolean).join(" ") || undefined} onClick={save}>{savingPassage ? 'Saving…' : conflictingNote ? 'Saving unavailable for this passage' : bookmarkWriteBlocked ? savedNoteNeedsReload ? 'Check saved passages first' : 'Checking saved note…' : userId ? existing ? 'Update saved passage' : 'Save passage online' : 'Sign in to save passage'}</button></section>}
            {status && <p id="reader-passage-status" role="status">{status}</p>}{error && <p ref={noteSaveError} id="reader-passage-save-error" role="alert">{error}</p>}
            <section><h3 ref={savedPassagesHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Your saved passages</h3>{!userId ? <p><button type="button" onClick={onSignIn}>Sign in</button> to keep passages and private notes across devices.</p> : <>{loadError || (loadedBookmarkContext === bookmarkContext && partialBookmarks) ? <div><p id="reader-reload-bookmark-message" role={loading || !loadError ? 'status' : 'alert'}>{loading ? 'Loading your private passages…' : !loadError ? visibleBookmarks.length
                ? 'Some saved passages could not be shown. Your other saved passages are still here.'
                : 'No saved passages could be shown. Reload to check again.'
            : visibleBookmarks.length ? 'Saved passages could not be loaded. Showing passages already loaded here. Your unsaved note stays here.' : 'Saved passages could not be loaded. Your unsaved note stays here.'}</p><button type="button" aria-describedby="reader-reload-bookmark-message" aria-disabled={loading || undefined} aria-busy={loading} className="aria-disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                if (loading) return;
                if (event.detail === 0) keyboardReload.current = { context: bookmarkContext, trigger: event.currentTarget };
                setAttempt(value => value + 1);
            }}>Reload saved passages</button></div> : loading ? <p role="status">Loading your private passages…</p> : null}{visibleBookmarks.length > 0 && <p role="status">{visibleBookmarks.length.toLocaleString()} saved {visibleBookmarks.length === 1 ? "passage" : "passages"} shown</p>}{visibleBookmarks.length ? visibleBookmarks.map(bookmark => <article key={bookmark.id} className="reader-saved-passage"><button type="button" ref={bookmark.id === recoveredBookmarkId ? recoveredRow : undefined} data-saved-passage-open={bookmark.id} aria-disabled={!hasSavedExcerpt(bookmark.quote) || undefined} aria-labelledby={`reader-saved-passage-title-${encodeURIComponent(bookmark.id)}`} aria-describedby={[`reader-saved-passage-excerpt-${encodeURIComponent(bookmark.id)}`, !hasSavedExcerpt(bookmark.quote) || openError?.id === bookmark.id || recoveredBookmarkId === bookmark.id ? `reader-open-passage-error-${encodeURIComponent(bookmark.id)}` : undefined].filter(Boolean).join(' ')} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => {
                if (!hasSavedExcerpt(bookmark.quote)) return;
                onNavigate(bookmark, message => {
                    setOpenError(message ? { id: bookmark.id, message } : null);
                    if (!message) onClose();
                });
            }}><strong id={`reader-saved-passage-title-${encodeURIComponent(bookmark.id)}`}><bdi dir="auto">{bookmarkChapterTitle(bookmark)}</bdi> · Passage {(bookmark.paragraphIndex + 1).toLocaleString()}</strong><span id={`reader-saved-passage-excerpt-${encodeURIComponent(bookmark.id)}`} dir="auto">{displayedSavedExcerpt(bookmark)}</span></button>{(!hasSavedExcerpt(bookmark.quote) || openError?.id === bookmark.id || recoveredBookmarkId === bookmark.id) && <p id={`reader-open-passage-error-${encodeURIComponent(bookmark.id)}`} className="reader-saved-passage-error" role="alert">{!hasSavedExcerpt(bookmark.quote) ? 'This saved passage cannot be located without its excerpt. Any private note you added stays here.' : openError?.id === bookmark.id ? openError.message : 'This passage has changed. Your saved excerpt stays here.'}</p>}{bookmark.note && <small id={`reader-saved-private-note-${encodeURIComponent(bookmark.id)}`} data-saved-private-note={bookmark.id} tabIndex={-1} dir="auto" className="[unicode-bidi:plaintext] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><span className="sr-only">Private note: </span>{bookmark.note}</small>}<button type="button" disabled={busy && keyboardRemovalId !== bookmark.id} aria-disabled={busy || undefined} aria-label={`Remove saved passage ${(bookmark.paragraphIndex + 1).toLocaleString()} in ${bookmarkChapterTitle(bookmark)}`} aria-describedby={rowRemovalErrors[bookmark.id] ? `reader-remove-passage-error-${encodeURIComponent(bookmark.id)}` : undefined} onClick={event => { if (busy) return; if (bookmark.note?.trim()) { setRemoveTarget(bookmark); setRemoveError(''); } else void remove(bookmark, event.detail === 0 ? event.currentTarget : undefined); }}>Remove</button>{rowRemovalErrors[bookmark.id] && <p id={`reader-remove-passage-error-${encodeURIComponent(bookmark.id)}`} className="reader-saved-passage-error" role="alert">{rowRemovalErrors[bookmark.id]}</p>}</article>) : !loadError && !loading && !partialBookmarks ? <p>Use the bookmark beside a passage to keep it here.</p> : null}</>}</section>
        </section>
        {/* Keep confirmation colors independent of the Reader’s per-chapter theme. */}
        {createPortal(<ConfirmDialog isOpen={!!removeTarget} title="Remove this saved passage and note?"
            message={removeTarget ? <>Removing “<bdi dir="auto">{bookmarkChapterTitle(removeTarget)}</bdi>” · Passage {(removeTarget.paragraphIndex + 1).toLocaleString()} also deletes the private note you saved with it.</> : ''}
            confirmLabel="Remove passage and note" processingLabel="Removing…" isProcessing={busy} error={removeError}
            onCancel={() => { setRemoveTarget(null); setRemoveError(''); }}
            onConfirm={event => { if (removeTarget) void remove(removeTarget, event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null); }} />, document.body)}
    </div>;
};
