import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import * as api from '../api/client';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import { isReadableChapterSnapshot, type ChapterSnapshot } from '../utils/chapterComparison';
import { ChapterDiff } from './ChapterDiff';

export function PublishedComparisonDialog({ open, bookId, chapterId, draft, onClose }: {
    open: boolean; bookId: string; chapterId: string; draft: ChapterSnapshot; onClose: () => void;
}) {
    const [comparison, setComparison] = useState<api.ChapterComparisonResult | null>(null);
    const [loading, setLoading] = useState(false), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
    const dialog = useDialog(open, onClose), present = usePresence(open);
    const heading = useRef<HTMLHeadingElement>(null);
    const retryButton = useRef<HTMLButtonElement>(null);
    const keyboardRetry = useRef(false);
    const backdropPress = useRef<{ pointerId: number; releasedOnBackdrop: boolean } | null>(null);
    useLayoutEffect(() => {
        if (!open) { keyboardRetry.current = false; return; }
        if (loading || !keyboardRetry.current || (!error && !comparison)) return;
        keyboardRetry.current = false;
        if (document.activeElement !== heading.current) return;
        if (error) retryButton.current?.focus();
        else dialog.current?.querySelector<HTMLElement>('[data-published-comparison-result]')?.focus();
    }, [comparison, dialog, error, loading, open]);
    useEffect(() => {
        if (!open) return;
        let active = true;
        setComparison(null); setLoading(true); setError('');
        api.getChapterComparison(bookId, chapterId).then(result => {
            if (!active) return;
            if (!result || typeof result.live !== 'boolean' || (result.baseline !== null && !isReadableChapterSnapshot(result.baseline))) {
                throw new Error('WordWeft couldn’t read the published comparison. Try again.');
            }
            setComparison(result);
        })
            .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Could not load the published version.'); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [open, bookId, chapterId, attempt]);
    if (!present) return null;
    return <div className="ww-presence ww-version-backdrop" data-state={open ? 'open' : 'closed'} inert={!open} aria-hidden={!open || undefined} onPointerDown={event => {
        backdropPress.current = event.button === 0 && event.target === event.currentTarget
            ? { pointerId: event.pointerId, releasedOnBackdrop: false } : null;
    }} onPointerUp={event => {
        if (backdropPress.current?.pointerId === event.pointerId) {
            backdropPress.current.releasedOnBackdrop = document.elementFromPoint(event.clientX, event.clientY) === event.currentTarget;
        }
    }} onPointerCancel={() => { backdropPress.current = null; }} onClick={event => {
        const dismiss = backdropPress.current?.releasedOnBackdrop && event.target === event.currentTarget;
        backdropPress.current = null;
        if (dismiss) onClose();
    }}>
        <div ref={dialog} className="ww-version-dialog" role="dialog" aria-modal="true" aria-labelledby="published-comparison-title" aria-describedby="published-comparison-chapter" tabIndex={-1}>
            <header><div><span>Publication</span><h2 id="published-comparison-title" ref={heading} tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Changes since publication</h2></div><button aria-label="Close published comparison" onClick={onClose}><X size={20} /></button></header>
            <p id="published-comparison-chapter" className="[overflow-wrap:anywhere]">Comparing chapter: <bdi dir="auto">{draft.title.trim() || 'Untitled chapter'}</bdi></p>
            <p>{comparison?.baseline && (comparison.live
                ? 'Compare the reader-visible version with your draft, including unsaved changes. '
                : 'Compare the previous release with your draft, including unsaved changes. This release is no longer live. ')}Reviewing does not save or publish.</p>
            {loading && <p role="status">Loading the published version…</p>}{error && <><p id="published-comparison-error" role="alert" className="[overflow-wrap:anywhere]">{error}</p><button type="button" aria-describedby="published-comparison-error" ref={retryButton} className="ww-release-comparison-button" onClick={event => {
                keyboardRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
                if (keyboardRetry.current) heading.current?.focus({ preventScroll: true });
                setLoading(true);
                setAttempt(value => value + 1);
            }}>Retry comparison</button></>}
            {comparison && !comparison.baseline && <p role="status" tabIndex={-1} data-published-comparison-result>{comparison.live ? "This chapter is live, but there’s no saved release snapshot to compare." : "There’s no saved release snapshot for this chapter to compare."}</p>}
            {comparison?.baseline && <div className="ww-version-comparison" role="group" aria-label="Published manuscript comparison" tabIndex={-1} data-published-comparison-result><ChapterDiff before={comparison.baseline} after={draft} beforeLabel={comparison.live ? 'Published version' : 'Previous release'} afterLabel="Current draft" /></div>}
        </div>
    </div>;
}
