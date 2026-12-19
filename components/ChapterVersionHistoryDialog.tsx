import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as api from '../api/client';
import type { ChapterRevision } from '../types';
import { revisionReasonLabel } from '../utils/chapterRevisions';
import { isReadableChapterSnapshot, type ChapterSnapshot } from '../utils/chapterComparison';
import { ChapterDiff } from './ChapterDiff';
import { ConfirmDialog } from './ConfirmDialog';
import { useDialog } from '../hooks/useDialog';
import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import { usePresence } from '../hooks/usePresence';
import { X } from 'lucide-react';

const CHECKPOINT_HISTORY_LIMIT = 50;
async function readVerifiedVersion(bookId: string, chapterId: string, revisionId: string): Promise<ChapterRevision> {
    const revision = await api.getChapterRevision(bookId, chapterId, revisionId);
    if (!revision || revision.id !== revisionId || revision.bookId !== bookId || revision.chapterId !== chapterId || !isReadableChapterSnapshot(revision)) {
        throw new Error('WordWeft couldn’t verify that this is the requested recovery point for this chapter. Try opening it again.');
    }
    return revision;
}

const displayRevisionLabel = (revision: { label?: unknown; reason: ChapterRevision['reason'] }) => (
    (typeof revision.label === 'string' ? revision.label.trim() : '') || revisionReasonLabel(revision.reason)
);

const revisionDate = (value: string) => {
    const raw = typeof value === 'string' ? value.trim() : '';
    const reducedMonth = /^(?!0000)(\d{4})-(0?[1-9]|1[0-2])$/u.exec(raw);
    if (reducedMonth) {
        const monthKey = `${reducedMonth[1]}-${reducedMonth[2].padStart(2, '0')}`;
        const month = new Date(`${monthKey}-01T00:00:00Z`);
        return { label: `${month.toLocaleDateString(undefined, { year: 'numeric', month: 'short', timeZone: 'UTC' })} · Day unavailable`, iso: monthKey };
    }
    const bareDay = /^(?!0000)(\d{4})-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])$/u.exec(raw);
    if (bareDay) {
        const day = `${bareDay[1]}-${bareDay[2].padStart(2, '0')}-${bareDay[3].padStart(2, '0')}`;
        const calendar = new Date(`${day}T00:00:00Z`);
        if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) {
            return { label: 'Date unavailable', iso: undefined };
        }
        return { label: calendar.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }), iso: day };
    }
    if (/^\d+$/u.test(raw)) return { label: 'Date unavailable', iso: undefined };
    const calendarDay = /^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/u.exec(raw)?.[0];
    if (calendarDay) {
        const calendarDate = new Date(`${calendarDay}T00:00:00Z`);
        if (!Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== calendarDay) {
            return { label: 'Date unavailable', iso: undefined };
        }
        if (/^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/iu.test(raw)) {
            return { label: `${calendarDate.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })} · Time zone unavailable`, iso: calendarDay };
        }
    }
    const time = raw ? Date.parse(raw) : NaN;
    if (!Number.isFinite(time)) return { label: 'Date unavailable', iso: undefined };
    const date = new Date(time);
    return { label: date.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset" }), iso: date.toISOString() };
};

const RevisionTime = ({ value }: { value: string }) => {
    const date = revisionDate(value);
    return date.iso ? <time dateTime={date.iso}>{date.label}</time> : <span>{date.label}</span>;
};

interface ChapterVersionHistoryDialogProps {
    isOpen: boolean; bookId: string; chapterId: string; onClose: () => void;
    expectedRevision?: number; canModifyHistory: boolean; affectedChapters?: string[]; publicationRosterKnown?: boolean; currentTitle?: string; currentContent?: string;
    currentContentWarnings?: string[]; currentDisclaimerNote?: string;
    onRestored: (user: api.ManuscriptWriteResult, revision: ChapterRevision) => void;
}

export const ChapterVersionHistoryDialog: React.FC<ChapterVersionHistoryDialogProps> = ({
    isOpen, bookId, chapterId, onClose, onRestored, expectedRevision, canModifyHistory, affectedChapters = [], publicationRosterKnown = false, currentTitle = '', currentContent = '', currentContentWarnings = [], currentDisclaimerNote = '',
}) => {
    const [revisions, setRevisions] = useState<ChapterRevision[]>([]);
    const repeatedRevisionLabels = useMemo(() => {
        const byLabel = new Map<string, string[]>();
        for (const revision of revisions) {
            const key = JSON.stringify([displayRevisionLabel(revision), revisionDate(revision.createdAt).label]);
            const groupedIds = byLabel.get(key) ?? [];
            groupedIds.push(revision.id);
            byLabel.set(key, groupedIds);
        }
        const ordinals = new Map<string, number>();
        for (const ids of byLabel.values()) {
            if (ids.length > 1) ids.forEach((id, index) => ordinals.set(id, index + 1));
        }
        return ordinals;
    }, [revisions]);
    const recoveryPointLabel = (revision: ChapterRevision) => {
        const label = displayRevisionLabel(revision);
        const ordinal = repeatedRevisionLabels.get(revision.id);
        return ordinal === undefined ? label : `${label} · Recovery point ${ordinal.toLocaleString()}`;
    };
    const [isLoading, setIsLoading] = useState(true);
    const [listError, setListError] = useState('');
    const canModifyLoadedHistory = canModifyHistory && !isLoading && !listError;
    const [listAttempt, setListAttempt] = useState(0);
    const [retryingList, setRetryingList] = useState(false);
    const retryOrigin = useRef<HTMLButtonElement | null>(null);
    const versionList = useRef<HTMLDivElement>(null);
    const versionLabelId = React.useId();
    const emptyVersionList = useRef<HTMLDivElement>(null);
    const [busy, setBusy] = useState('');
    useLayoutEffect(() => {
        if (busy || !checkpointFocusAfterSave.current) return;
        checkpointFocusAfterSave.current = false;
        const submitter = checkpointSubmitter.current;
        checkpointSubmitter.current = null;
        if (submitter && (document.activeElement === submitter || document.activeElement === document.body)) {
            const input = checkpointInput.current;
            const pane = input?.closest<HTMLElement>('.ww-version-dialog');
            if (input && pane) {
                input.focus({ preventScroll: true });
                revealPlanningFieldFeedback(input, 'checkpoint-save-receipt', { element: pane });
            }
        }
    }, [busy]);
    const [error, setError] = useState('');
    const [compareErrorId, setCompareErrorId] = useState<string | null>(null);
    const [restoreError, setRestoreError] = useState('');
    const [notice, setNotice] = useState('');
    const checkpointInput = useRef<HTMLInputElement>(null);
    const checkpointSubmitter = useRef<HTMLButtonElement | null>(null);
    const checkpointFocusAfterSave = useRef(false);
    const checkpointEnteredFromName = useRef(false);

    const [label, setLabel] = useState('');
    const checkpointNameLimit = 100;
    const checkpointNameLength = label.trim().length;
    const checkpointNameTooLong = checkpointNameLength > checkpointNameLimit;
    const checkpointLimitFeedback = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const input = checkpointInput.current;
        const feedback = checkpointLimitFeedback.current;
        const dialog = input?.closest<HTMLElement>('.ww-version-dialog');
        if (!isOpen || !checkpointNameTooLong || !input || !feedback || !dialog || document.activeElement !== input) return;
        const top = dialog.getBoundingClientRect().top + dialog.clientTop;
        const bottom = top + dialog.clientHeight;
        const inputTop = input.getBoundingClientRect().top;
        const feedbackBottom = feedback.getBoundingClientRect().bottom;
        const shift = inputTop < top || feedbackBottom - inputTop > dialog.clientHeight - 8
            ? inputTop - top - 4 : Math.max(0, feedbackBottom - bottom + 4);
        if (shift) dialog.scrollBy({ top: shift, behavior: 'instant' });
    }, [checkpointNameTooLong, isOpen]);
    const [checkpointReview, setCheckpointReview] = useState<{ label: string; oldestLabel: string; oldestCreatedAt: string } | null>(null);
    const [checkpointReviewError, setCheckpointReviewError] = useState('');
    const [checkpointError, setCheckpointError] = useState('');
    const checkpointAction = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        const button = checkpointAction.current;
        const pane = button?.closest<HTMLElement>('.ww-version-dialog');
        if (busy || !checkpointError || !button || !pane) return;
        const fromName = checkpointEnteredFromName.current;
        checkpointEnteredFromName.current = false;
        const input = checkpointInput.current;
        if (fromName && input && (document.activeElement === document.body || document.activeElement === input)) {
            input.focus({ preventScroll: true });
            revealPlanningFieldFeedback(input, 'checkpoint-save-error', { element: pane });
        } else {
            revealPlanningFieldFeedback(button, 'checkpoint-save-error', { element: pane });
        }
    }, [busy, checkpointError]);
    const [compareTo, setCompareTo] = useState('draft');
    const [comparePairReset, setComparePairReset] = useState(false);
    const [destination, setDestination] = useState<ChapterSnapshot | null>(null);
    const [destinationLoading, setDestinationLoading] = useState(false);
    const [destinationError, setDestinationError] = useState('');
    const [publishedUnavailable, setPublishedUnavailable] = useState(false);
    const [publishedSnapshotLive, setPublishedSnapshotLive] = useState(true);
    const [destinationAttempt, setDestinationAttempt] = useState(0);
    const [retryingDestination, setRetryingDestination] = useState(false);
    const destinationRetryOrigin = useRef<HTMLButtonElement | null>(null);
    const destinationSelect = useRef<HTMLSelectElement>(null);
    const sourceSelect = useRef<HTMLSelectElement>(null);
    const [comparison, setComparison] = useState<ChapterRevision | null>(null);
    const comparisonHeading = useRef<HTMLHeadingElement>(null);
    const comparisonOpener = useRef<string | null>(null);
    const comparisonFocus = useRef<'heading' | 'row' | null>(null);
    useLayoutEffect(() => {
        const target = comparisonFocus.current;
        if (!target) return;
        if (comparison && target === 'heading') {
            comparisonFocus.current = null;
            comparisonHeading.current?.focus();
        } else if (!comparison && target === 'row') {
            const opener = comparisonOpener.current;
            comparisonFocus.current = null;
            comparisonOpener.current = null;
            const button = Array.from(versionList.current?.querySelectorAll<HTMLButtonElement>('button[data-version-compare]') ?? [])
                .find(item => item.dataset.versionCompare === opener);
            button?.focus();
        }
    }, [comparison]);
    const [restoreTarget, setRestoreTarget] = useState<{ revision: ChapterRevision; mode: 'working-draft' | 'withdraw' } | null>(null);
    const canWithdrawRelease = publicationRosterKnown && affectedChapters.length > 0;
    const activeInspection = useRef<symbol | null>(null);
    const canDismiss = (!busy || activeInspection.current !== null) && !restoreTarget && !checkpointReview;
    const dismissHistory = () => {
        if (!canDismiss) return;
        if (activeInspection.current) {
            activeInspection.current = null;
            setBusy('');
        }
        onClose();
    };
    const dialogRef = useDialog(isOpen, dismissHistory, canDismiss);
    useLayoutEffect(() => {
        if (!isOpen || !compareErrorId || !error || busy) return;
        if (comparison) {
            const picker = sourceSelect.current;
            const section = picker?.closest<HTMLElement>('.ww-version-comparison');
            const container = section && getComputedStyle(section).overflowY === 'auto' ? section : dialogRef.current;
            if (picker && container) revealPlanningFieldFeedback(picker, 'version-history-source-error', { element: container });
            return;
        }
        const list = versionList.current;
        const button = Array.from(list?.querySelectorAll<HTMLButtonElement>('button[data-version-compare]') ?? [])
            .find(control => control.dataset.versionCompare === compareErrorId);
        if (!list || !button || document.activeElement !== button) return;
        const container = getComputedStyle(list).overflowY === 'auto' ? list : dialogRef.current;
        if (container) revealPlanningFieldFeedback(button, 'version-history-row-error', { element: container });
    }, [isOpen, comparison, compareErrorId, error, busy, dialogRef]);
    const present = usePresence(isOpen);

    useEffect(() => {
        if (!canModifyHistory) { setRestoreTarget(null); setCheckpointReview(null); }
        else if (!canWithdrawRelease) setRestoreTarget(current => current?.mode === 'withdraw' ? null : current);
    }, [canWithdrawRelease, canModifyHistory]);

    useEffect(() => {
        setLabel('');
    }, [bookId, chapterId]);

    useEffect(() => {
        if (!isOpen) return;
        comparisonOpener.current = null; comparisonFocus.current = null;
        setError(''); setRestoreError(''); setNotice(''); setComparison(null); setCompareTo('draft'); setComparePairReset(false); setDestination(null); setRestoreTarget(null); setCheckpointReview(null); setCheckpointReviewError(''); setCheckpointError('');
    }, [isOpen, bookId, chapterId]);

    useEffect(() => {
        if (!isOpen) return;
        let active = true;
        setIsLoading(true); setListError(''); setRevisions([]);
        api.getChapterRevisions(bookId, chapterId)
            .then(result => {
                if (!active) return;
                if (!Array.isArray(result)) {
                    throw new Error('WordWeft couldn’t read the recovery point list. Try loading it again.');
                }
                const readable = result.filter(revision => revision && typeof revision.id === 'string' && revision.id.trim());
                if (readable.length !== result.length) {
                    setListError(readable.length ? 'Some recovery points couldn’t be read. You can still compare the listed versions.'
                        : 'WordWeft couldn’t read the recovery point list. Try loading it again.');
                }
                const seen = new Set<string>();
                setRevisions(readable.filter(revision => {
                    if (seen.has(revision.id)) return false;
                    seen.add(revision.id);
                    return true;
                }));
            })
            .catch(failure => { if (active) setListError(failure instanceof Error ? failure.message : 'Could not load version history.'); })
            .finally(() => {
                if (!active) return;
                setIsLoading(false);
                setRetryingList(false);
            });
        return () => { active = false; };
    }, [isOpen, bookId, chapterId, listAttempt]);

    useEffect(() => {
        if (!isOpen) { retryOrigin.current = null; setRetryingList(false); return; }
        if (isLoading || retryingList || !retryOrigin.current) return;
        const origin = retryOrigin.current;
        retryOrigin.current = null;
        if (!listError && (document.activeElement === document.body || document.activeElement === origin)) {
            (versionList.current?.querySelector<HTMLElement>('article h3') || emptyVersionList.current)?.focus();
        }
    }, [isOpen, isLoading, retryingList, listError]);

    const retryVersions = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (busy || isLoading || retryingList) return;
        retryOrigin.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
        setRetryingList(true);
        setListError('');
        setIsLoading(true);
        setListAttempt(attempt => attempt + 1);
    };

    useEffect(() => {
        if (!isOpen || !comparison || compareTo === 'draft') { setDestinationLoading(false); setDestinationError(''); setPublishedUnavailable(false); setRetryingDestination(false); destinationRetryOrigin.current = null; return; }
        let active = true;
        setDestination(null); setDestinationLoading(true); setDestinationError(''); setPublishedUnavailable(false);
        const request = compareTo === 'published'
            ? api.getChapterComparison(bookId, chapterId).then(result => {
                if (!result || typeof result.live !== 'boolean' || (result.baseline !== null && !isReadableChapterSnapshot(result.baseline))) {
                    throw new Error('WordWeft couldn’t verify the published snapshot. Try loading the comparison again.');
                }
                if (active) setPublishedSnapshotLive(result.live);
                return result.baseline;
            })
            : readVerifiedVersion(bookId, chapterId, compareTo);
        request.then(value => {
            if (!active) return;
            if (compareTo === 'published' && !value) setPublishedUnavailable(true);
            else setDestination(value);
        })
            .catch(failure => { if (active) setDestinationError(failure instanceof Error ? failure.message : 'Could not open the comparison version.'); })
            .finally(() => {
                if (!active) return;
                setDestinationLoading(false);
                setRetryingDestination(false);
            });
        return () => { active = false; };
    }, [isOpen, comparison?.id, compareTo, bookId, chapterId, destinationAttempt]);
    useEffect(() => {
        if (destinationLoading || retryingDestination || !destinationRetryOrigin.current) return;
        const origin = destinationRetryOrigin.current;
        destinationRetryOrigin.current = null;
        if (!destinationError && (document.activeElement === document.body || document.activeElement === origin)) {
            destinationSelect.current?.focus();
        }
    }, [destinationLoading, retryingDestination, destinationError]);
    useLayoutEffect(() => {
        if (!isOpen || destinationLoading || retryingDestination || !destinationError) return;
        const picker = destinationSelect.current;
        const section = picker?.closest<HTMLElement>('.ww-version-comparison');
        const container = section && getComputedStyle(section).overflowY === 'auto' ? section : dialogRef.current;
        if (picker && container) revealPlanningFieldFeedback(picker, 'comparison-destination-error', { element: container });
    }, [isOpen, destinationLoading, retryingDestination, destinationError, dialogRef]);
    const retryDestination = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (retryingDestination || destinationLoading) return;
        destinationRetryOrigin.current = event.currentTarget === document.activeElement ? event.currentTarget : null;
        setRetryingDestination(true);
        setDestinationAttempt(value => value + 1);
    };
    const returnToVersions = () => {
        if (activeInspection.current) {
            activeInspection.current = null;
            setBusy('');
        }
        if (comparisonOpener.current) comparisonFocus.current = 'row';
        setComparison(null);
        setComparePairReset(false);
        setError('');
    };
    const inspect = async (revision: ChapterRevision, opener?: HTMLButtonElement) => {
        if (busy || activeInspection.current) return;
        const request = Symbol();
        activeInspection.current = request;
        setBusy(revision.id); setError(''); setCompareErrorId(null);
        try {
            const snapshot = await readVerifiedVersion(bookId, chapterId, revision.id);
            if (activeInspection.current !== request) return;
            const matchedDestination = compareTo === snapshot.id;
            setCompareTo(current => current === snapshot.id ? 'draft' : current);
            setComparePairReset(matchedDestination);
            if (opener) {
                comparisonOpener.current = revision.id;
                if (document.activeElement === opener) comparisonFocus.current = 'heading';
            }
            setComparison(snapshot);
        } catch (failure) {
            if (activeInspection.current === request) {
                setCompareErrorId(revision.id);
                setError(failure instanceof Error ? failure.message : 'Could not open this version.');
            }
        } finally {
            if (activeInspection.current === request) {
                activeInspection.current = null;
                setBusy('');
            }
        }
    };
    const saveCheckpoint = async (checkpointLabel: string, reviewed = false) => {
        if (!canModifyHistory || busy || isLoading || listError || !checkpointLabel) return;
        setBusy('checkpoint'); setError(''); setCheckpointReviewError(''); setNotice(''); setCheckpointError('');
        try {
            const revision = await api.createChapterCheckpoint(bookId, chapterId, checkpointLabel, expectedRevision);
            if (revisions.some(prior => prior.id === revision.id)) {
                throw new Error('WordWeft couldn’t confirm a new checkpoint. Your checkpoint name is still here.');
            }
            setRevisions(previous => [revision, ...previous.filter(item => item.id !== revision.id)].slice(0, CHECKPOINT_HISTORY_LIMIT));
            setCheckpointReview(null);
            checkpointEnteredFromName.current = false;
            setLabel(''); setNotice(displayRevisionLabel(revision));
            checkpointFocusAfterSave.current = true;
        } catch (failure) {
            checkpointSubmitter.current = null;
            checkpointFocusAfterSave.current = false;
            const message = failure instanceof Error ? failure.message : 'Could not save this checkpoint.';
            if (reviewed) setCheckpointReviewError(message);
            else setCheckpointError(message);
        }
        finally { setBusy(''); }
    };
    const checkpoint = (event: React.FormEvent) => {
        event.preventDefault();
        const checkpointLabel = label.trim();
        if (!canModifyHistory || busy || isLoading || listError || !checkpointLabel || checkpointNameTooLong || checkpointReview) return;
        if (revisions.length >= CHECKPOINT_HISTORY_LIMIT) {
            const oldest = revisions.at(-1)!;
            setCheckpointReviewError('');
            setCheckpointReview({ label: checkpointLabel, oldestLabel: recoveryPointLabel(oldest), oldestCreatedAt: oldest.createdAt });
            return;
        }
        checkpointEnteredFromName.current = document.activeElement === checkpointInput.current;
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        checkpointSubmitter.current = submitter instanceof HTMLButtonElement && document.activeElement === submitter ? submitter : null;
        void saveCheckpoint(checkpointLabel);
    };
    const restore = async () => {
        if (!canModifyLoadedHistory || !restoreTarget || busy || (restoreTarget.mode === 'withdraw' && !canWithdrawRelease)) return;
        const { revision, mode } = restoreTarget;
        setBusy(revision.id); setRestoreError('');
        try {
            const fullRevision = await readVerifiedVersion(bookId, chapterId, revision.id);
            const user = await api.restoreChapterRevision(bookId, chapterId, revision.id, expectedRevision, mode);
            onRestored(user, fullRevision);
            setRestoreTarget(null); onClose();
        } catch (failure) { setRestoreError(failure instanceof Error ? failure.message : 'Could not restore this version.'); }
        finally { setBusy(''); }
    };
    if (!present) return null;
    const selectedReaderDetailsMissing = Boolean(comparison && comparison.contentWarnings == null);
    const comparisonReaderDetailsMissing = selectedReaderDetailsMissing || Boolean(compareTo !== 'draft' && !destinationLoading && destination && destination.contentWarnings == null);
    const compareDestinationVersion = revisions.find(revision => revision.id === compareTo);
    const comparisonSelectBusyProps = {
        'aria-disabled': !!busy || undefined,
        onPointerDown: (event: React.PointerEvent<HTMLSelectElement>) => {
            if (busy) event.preventDefault();
        },
        onKeyDown: (event: React.KeyboardEvent<HTMLSelectElement>) => {
            if (!busy || event.ctrlKey || event.metaKey) return;
            if (event.key.length === 1 || ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Enter'].includes(event.key)) {
                event.preventDefault();
            }
        },
        className: 'aria-disabled:cursor-wait aria-disabled:opacity-70',
    };
    const changingCompareFrom = comparison && !restoreTarget && busy
        ? revisions.find(revision => revision.id === busy && revision.id !== comparison.id)
        : undefined;
    const withdrawing = restoreTarget?.mode === 'withdraw';
    const currentChapterLabel = decodeDisplayEntities(currentTitle).trim();
    return (
        <div className="ww-presence ww-version-backdrop" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined} onMouseDown={event => event.target === event.currentTarget && dismissHistory()}>
            <div ref={dialogRef} tabIndex={-1} className="ww-version-dialog" role="dialog" aria-modal="true" aria-labelledby="version-history-title" aria-describedby={currentChapterLabel ? "version-history-chapter" : undefined}>
                <header><div><span>Recovery</span><h2 id="version-history-title">Version history</h2>{currentChapterLabel && <p id="version-history-chapter" className="[overflow-wrap:anywhere]">Chapter: <bdi dir="auto">{currentChapterLabel}</bdi></p>}</div><button onClick={dismissHistory} disabled={!canDismiss} aria-label="Close version history" className="max-[640px]:!min-h-11 max-[640px]:min-w-11 focus-visible:outline focus-visible:outline-2"><X size={20} /></button></header>
                <p>Up to 50 recent recovery points. Restoring the working draft leaves the published release unchanged.</p>
                {canWithdrawRelease && <p>To make released chapters private, use the separate withdrawal option under Publication changes.</p>}
                {error && !compareErrorId && <div id="version-history-action-error" className="ww-version-error [overflow-wrap:anywhere]" role="alert">{error}</div>}
                {(listError || retryingList) && <div className={retryingList ? 'ww-version-empty' : 'ww-version-error'}>
                    {retryingList ? <p role="status">Loading recovery points…</p> : <p id="version-list-load-error" role="alert" className="[overflow-wrap:anywhere]">{listError}{canModifyHistory && ' Load the recovery points before saving a new checkpoint or restoring.'}</p>}
                    <button type="button" className="min-h-11 font-semibold underline aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2"
                        aria-disabled={!!busy || isLoading || undefined} aria-busy={retryingList || undefined} aria-describedby={listError && !retryingList ? "version-list-load-error" : undefined}
                        onClick={retryVersions}>{retryingList ? 'Retrying versions…' : 'Retry loading versions'}</button>
                </div>}
                {!canModifyHistory && <p role="status">You can compare versions. Save this draft online to make a checkpoint or restore an earlier version.</p>}
                <form className="ww-version-checkpoint" onSubmit={checkpoint}><label htmlFor="checkpoint-name">Name a checkpoint</label><div><input ref={checkpointInput} dir="auto" id="checkpoint-name" value={label} aria-invalid={checkpointNameTooLong || undefined} aria-describedby={["checkpoint-name-count", checkpointNameTooLong && "checkpoint-name-limit", label.length > 0 && !label.trim() && "checkpoint-name-empty", checkpointError && "checkpoint-save-error"].filter(Boolean).join(" ")} onChange={event => { setLabel(event.target.value); setCheckpointError(''); }} placeholder="Before revising the ending" disabled={!canModifyHistory || !!busy || isLoading} /><button ref={checkpointAction} aria-describedby={checkpointError ? 'checkpoint-save-error' : undefined} disabled={busy !== 'checkpoint' && (!canModifyHistory || !!busy || isLoading || !!listError || !label.trim() || checkpointNameTooLong)} aria-disabled={busy === 'checkpoint' || undefined} aria-busy={busy === 'checkpoint' || undefined} className="aria-busy:cursor-wait aria-busy:opacity-70">{busy === 'checkpoint' ? 'Saving…' : 'Save checkpoint'}</button></div>{checkpointError && <p id="checkpoint-save-error" dir="auto" className="ww-version-error [overflow-wrap:anywhere]" role="alert">{checkpointError}</p>}<p id="checkpoint-name-count" className="mt-1 text-xs">{checkpointNameLength.toLocaleString()} of {checkpointNameLimit.toLocaleString()} characters{label.length !== checkpointNameLength && ' (not counting spaces at the ends)'}</p>{label.length > 0 && !label.trim() && <p id="checkpoint-name-empty" role="status">Use at least one non-space character to name this checkpoint.</p>}{checkpointNameTooLong && <p ref={checkpointLimitFeedback} id="checkpoint-name-limit" role="status">Your full checkpoint name is still here. Shorten the checkpoint name to {checkpointNameLimit.toLocaleString()} characters before saving.</p>}</form>
                <small id="checkpoint-save-receipt" role="status" className="[overflow-wrap:anywhere]">{notice && <>Checkpoint saved: “<bdi dir="auto">{notice}</bdi>”. Your chapter and live release are unchanged.</>}</small>
                {!comparison && !isLoading && !listError && revisions.length > 0 && <p role="status">{revisions.length.toLocaleString()} {revisions.length === 1 ? "recovery point" : "recovery points"}</p>}
                {comparison ? <section className="ww-version-comparison" aria-label="Compare chapter versions"><header><h3 ref={comparisonHeading} dir="auto" tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2">{recoveryPointLabel(comparison)}</h3><button type="button" onClick={returnToVersions}>Back to versions</button></header><div className="ww-version-comparison-selectors">
                    <label>Compare from<select ref={sourceSelect} aria-label="Compare from" aria-describedby={error && compareErrorId ? "version-history-source-error" : undefined} {...comparisonSelectBusyProps} value={comparison.id} onChange={event => { if (busy) return; const revision = revisions.find(item => item.id === event.target.value); if (revision) void inspect(revision); }}>{revisions.map(revision => <option dir="auto" key={revision.id} value={revision.id}>{recoveryPointLabel(revision)} · {revisionDate(revision.createdAt).label}</option>)}</select>{error && compareErrorId && <span id="version-history-source-error" className="ww-version-error [overflow-wrap:anywhere]" dir="auto" role="alert">{error}</span>}</label>
                    <label>Compare to<select ref={destinationSelect} aria-label="Compare to" aria-describedby={[comparePairReset ? "version-history-pair-reset" : "", destinationError && !retryingDestination ? "comparison-destination-error" : ""].filter(Boolean).join(" ") || undefined} {...comparisonSelectBusyProps} value={compareTo} onChange={event => {
                        if (busy) return;
                        destinationRetryOrigin.current = null;
                        setRetryingDestination(false);
                        setComparePairReset(false);
                        setCompareTo(event.target.value);
                    }}><option value="draft">Current draft (including unsaved changes)</option><option value="published">Published snapshot</option>{revisions.filter(revision => revision.id !== comparison.id).map(revision => <option dir="auto" key={revision.id} value={revision.id}>{recoveryPointLabel(revision)} · {revisionDate(revision.createdAt).label}</option>)}</select></label>
                </div>
                {comparePairReset && <p id="version-history-pair-reset" role="status" className="mb-3 text-sm">Compare to switched to Current draft because both selections were the same version.</p>}
                {compareDestinationVersion && <p className="[overflow-wrap:anywhere]">Comparing to: <bdi dir="auto">{recoveryPointLabel(compareDestinationVersion)}</bdi> · <RevisionTime value={compareDestinationVersion.createdAt} /></p>}
                {changingCompareFrom && <p role="status">Opening “<bdi dir="auto">{recoveryPointLabel(changingCompareFrom)}</bdi>”… The previous comparison is still shown.</p>}
                {destinationLoading && <p role="status">Opening comparison version…</p>}
                {(destinationError || retryingDestination) && <div>
                    {destinationError && !retryingDestination && <p id="comparison-destination-error" role="alert">{destinationError}</p>}
                    <button type="button" className="min-h-11 font-semibold underline aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2"
                        aria-disabled={retryingDestination || undefined} aria-busy={retryingDestination || undefined} aria-describedby={destinationError && !retryingDestination ? "comparison-destination-error" : undefined} onClick={retryDestination}>
                        {retryingDestination ? 'Retrying comparison…' : 'Retry comparison'}
                    </button>
                </div>}
                {compareTo === 'published' && publishedUnavailable && <div>
                    <p role="status">There’s no published version of this chapter to compare.</p>
                    <button type="button" className="min-h-11 font-semibold underline" onClick={event => {
                        setCompareTo('draft');
                        if (event.detail === 0) {
                            destinationSelect.current?.focus({ preventScroll: true });
                            destinationSelect.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
                        }
                    }}>Compare with current draft</button>
                </div>}
                {comparisonReaderDetailsMissing && <p role="status">An older version did not record content warnings or an author note. This comparison only checks the title and manuscript.</p>}
                {!destinationLoading && !destinationError && (compareTo === 'draft' || destination) && <ChapterDiff key={comparison.id} compareReaderDetails={!comparisonReaderDetailsMissing} before={comparison} after={compareTo === 'draft' ? { title: currentTitle, content: currentContent, contentWarnings: currentContentWarnings, disclaimerNote: currentDisclaimerNote } : destination!} beforeLabel="Selected version" afterLabel={compareTo === 'draft' ? 'Current draft' : compareTo === 'published' ? publishedSnapshotLive ? 'Published version' : 'Previous release' : 'Comparison version'} />}
                <div className="ww-version-restore-actions"><p id="studio-restore-draft-explanation">Restore replaces your working draft with “<bdi dir="auto">{recoveryPointLabel(comparison)}</bdi>”.{selectedReaderDetailsMissing && ' This older version keeps your current draft’s content warnings and author note.'}</p><button type="button" aria-describedby="studio-restore-draft-explanation" disabled={!canModifyLoadedHistory || !!busy} onClick={() => setRestoreTarget({ revision: comparison, mode: 'working-draft' })}>Restore working draft</button>{!publicationRosterKnown && <p role="status">Release withdrawal is unavailable until the chapter list and release statuses are confirmed.{canModifyLoadedHistory && ' You can still restore the working draft without changing what readers see.'}</p>}{canWithdrawRelease && <details onKeyDown={event => {
                    if (event.key !== 'Escape' || !event.currentTarget.open || event.defaultPrevented || event.repeat ||
                        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    event.preventDefault();
                    closeDisclosureAndRevealSummary(event.currentTarget);
                }}><summary className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Publication changes</summary><p>Withdrawing also makes later released chapters private and cancels their schedules.</p><button type="button" disabled={!canModifyLoadedHistory || !!busy} onClick={() => setRestoreTarget({ revision: comparison, mode: 'withdraw' })}>Restore and withdraw release</button></details>}</div><button type="button" className="mt-3 min-h-11 underline focus-visible:outline focus-visible:outline-2" onClick={returnToVersions}>Back to version list</button></section> : isLoading ? (!retryingList && <div className="ww-version-empty" role="status">Loading recovery points…</div>) : revisions.length ? <div className="ww-version-list" ref={versionList}>{revisions.map(revision => <article key={revision.id}><div><strong dir="auto" id={`${versionLabelId}-${encodeURIComponent(revision.id)}`}>{recoveryPointLabel(revision)}</strong><RevisionTime value={revision.createdAt} /></div><h3 dir="auto" tabIndex={-1}>{(typeof revision.title === 'string' ? decodeDisplayEntities(revision.title).trim() : '') || 'Untitled chapter'}</h3><p dir="auto">{typeof revision.plainTextPreview === 'string' && revision.plainTextPreview.trim() ? revision.plainTextPreview : 'No text preview is available for this version.'}</p>{error && compareErrorId === revision.id && <p id="version-history-row-error" dir="auto" className="ww-version-error [overflow-wrap:anywhere]" role="alert">{error}</p>}<footer><span>{typeof revision.wordCount === 'number' && Number.isSafeInteger(revision.wordCount) && revision.wordCount >= 0 ? `${revision.wordCount.toLocaleString()} ${revision.wordCount === 1 ? 'word' : 'words'}` : 'Word count unavailable'}</span><button type="button" data-version-compare={revision.id} aria-describedby={`${versionLabelId}-${encodeURIComponent(revision.id)}${error && compareErrorId === revision.id ? ' version-history-row-error' : ''}`} onClick={event => void inspect(revision, event.currentTarget)} disabled={!!busy && busy !== revision.id} aria-disabled={busy === revision.id || undefined} aria-busy={busy === revision.id || undefined} className="max-[640px]:!min-h-11 max-[640px]:min-w-11 aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2">{busy === revision.id ? 'Opening…' : canModifyLoadedHistory ? 'Compare and restore' : 'Compare version'}</button></footer></article>)}</div> : listError ? null : <div ref={emptyVersionList} tabIndex={-1} className="ww-version-empty">Recovery points appear as you continue editing and publishing.</div>}
            </div>
            <ConfirmDialog isOpen={canModifyHistory && !!checkpointReview} title="Save checkpoint at the history limit?" message={<>WordWeft keeps the latest {CHECKPOINT_HISTORY_LIMIT.toLocaleString()} recovery points. Saving now can remove the oldest.{checkpointReview && <span className="mt-2 block">Oldest shown: “<bdi dir="auto">{checkpointReview.oldestLabel}</bdi>” · <RevisionTime value={checkpointReview.oldestCreatedAt} />.</span>}</>} confirmLabel="Save checkpoint" cancelLabel="Keep history unchanged" processingLabel="Saving checkpoint…" tone="primary" isProcessing={busy === 'checkpoint'} error={checkpointReviewError} onCancel={() => { setCheckpointReview(null); setCheckpointReviewError(''); }} onConfirm={event => {
                if (!checkpointReview) return;
                checkpointSubmitter.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                void saveCheckpoint(checkpointReview.label, true);
            }} />
            <ConfirmDialog isOpen={canModifyLoadedHistory && !!restoreTarget && (!withdrawing || canWithdrawRelease)} title={withdrawing ? 'Restore and withdraw release?' : 'Restore this working draft?'} message={<>Your current draft will be saved as a recovery point before {restoreTarget ? <>“<bdi dir="auto">{recoveryPointLabel(restoreTarget.revision)}</bdi>” ({revisionDate(restoreTarget.revision.createdAt).label})</> : "the selected version"} replaces it.{withdrawing ? ` The chapter becomes private.${affectedChapters.length ? ` These released or scheduled chapters also become private and their releases are cancelled: ${affectedChapters.join(', ')}.` : ''}` : ' The version readers see, later chapters, and release schedules stay unchanged. Publish updates when you are ready.'}</>} confirmLabel={withdrawing ? 'Restore and withdraw' : 'Restore working draft'} processingLabel="Restoring…" error={restoreError} isProcessing={!!busy} tone={withdrawing ? 'danger' : 'primary'} onCancel={() => { setRestoreTarget(null); setRestoreError(''); }} onConfirm={() => void restore()} />
        </div>
    );
};
