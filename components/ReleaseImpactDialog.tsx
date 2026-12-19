import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { User } from '../types';
import * as api from '../api/client';
import { useDialog } from '../hooks/useDialog';
import { ReleaseChangesList } from './ReleaseChangesList';
import { X } from 'lucide-react';
import { releaseRatingLabel, releaseNotificationSummary } from '../utils/publishing';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import '../styles/publishing-editor.css';

export function ReleaseImpactDialog({ bookId, chapterId, bookTitle, includePublishedUpdates = false, onClose, onBack, onPublished, onReturnUnconfirmed }: {
    bookId: string; chapterId: string; bookTitle: string; onClose: () => void;
    includePublishedUpdates?: boolean;
    onBack?: () => void;
    onReturnUnconfirmed: () => void;
    onPublished: (user: User, storyBecomesPublic: boolean) => void;
}) {
    const [impact, setImpact] = useState<api.PublicationImpact | null>(null);
    const [loading, setLoading] = useState(true);
    const [publishing, setPublishing] = useState(false);
    const [error, setError] = useState('');
    const [publishUnconfirmed, setPublishUnconfirmed] = useState(false);
    const [approved, setApproved] = useState(false);
    const [artworkApproved, setArtworkApproved] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const busy = useRef(false);
    const reviewHeading = useRef<HTMLHeadingElement>(null);
    const refreshButton = useRef<HTMLButtonElement>(null);
    const publishButton = useRef<HTMLButtonElement>(null);
    const recoveryButton = useRef<HTMLButtonElement>(null);
    const restoreAfterPublishError = useRef(false);
    const returnToRefresh = useRef(false);
    const expiredFromReview = useRef(false);
    const dialog = useDialog(true, onClose, !publishing);
    useEffect(() => {
        let active = true;
        setLoading(true); setImpact(null); setApproved(false); setArtworkApproved(false); setError('');
        api.getPublicationImpact(bookId, chapterId, includePublishedUpdates).then(result => { if (active) setImpact(result); })
            .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Could not review the release.'); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [bookId, chapterId, attempt, includePublishedUpdates]);
    useLayoutEffect(() => {
        if (loading || !returnToRefresh.current) return;
        returnToRefresh.current = false;
        if (!impact && document.activeElement === reviewHeading.current) {
            refreshButton.current?.focus();
        }
    }, [loading, impact]);
    useLayoutEffect(() => {
        if (loading || impact || !expiredFromReview.current) return;
        expiredFromReview.current = false;
        const button = refreshButton.current;
        const pane = button?.closest<HTMLElement>('.ww-release-review-body');
        button?.focus({ preventScroll: true });
        if (button && pane) revealPlanningFieldFeedback(button, 'chapter-release-review-error', { element: pane });
    }, [loading, impact]);
    useLayoutEffect(() => {
        const button = publishButton.current;
        const pane = button?.closest<HTMLElement>('.ww-release-review-body');
        if (publishing && button && pane) {
            revealPlanningFieldFeedback(button, 'chapter-release-publishing', { element: pane });
        }
    }, [publishing]);
    useLayoutEffect(() => {
        if (publishing || !publishUnconfirmed || !restoreAfterPublishError.current) return;
        restoreAfterPublishError.current = false;
        const button = recoveryButton.current;
        const pane = button?.closest<HTMLElement>('.ww-release-review-body');
        if (button && pane) {
            button.focus({ preventScroll: true });
            revealPlanningFieldFeedback(button, 'chapter-release-unconfirmed', { element: pane });
        }
    }, [publishing, publishUnconfirmed]);
    const refreshReview = (event: React.MouseEvent<HTMLButtonElement>) => {
        returnToRefresh.current = event.detail === 0 && document.activeElement === event.currentTarget;
        if (returnToRefresh.current) reviewHeading.current?.focus({ preventScroll: true });
        setLoading(true);
        setAttempt(value => value + 1);
    };
    const publish = async () => {
        if (!impact || !approved || !artworkApproved || busy.current) return;
        busy.current = true;
        setPublishing(true); setError('');
        try { onPublished(await api.publishReviewed(bookId, chapterId, impact.reviewToken, includePublishedUpdates), impact.storyBecomesPublic); onClose(); }
        catch (failure) { restoreAfterPublishError.current = document.activeElement === publishButton.current; setPublishUnconfirmed(true); setError(failure instanceof Error ? failure.message : 'Could not publish the release.'); setImpact(null); setApproved(false); setArtworkApproved(false); }
        finally { busy.current = false; setPublishing(false); }
    };
    const noChanges = impact && !impact.storyBecomesPublic && impact.chapters.every(chapter => chapter.changeType === 'UNCHANGED');
    const publishPrerequisite = !impact || noChanges || publishing ? ''
        : impact.chapters.some(chapter => !chapter.complete) ? 'Finish every chapter listed in this review before publishing.'
        : !approved && !artworkApproved ? 'Confirm the release details and artwork permissions before publishing.'
        : !approved ? 'Confirm the release details before publishing.'
        : !artworkApproved ? 'Confirm the artwork permissions before publishing.' : '';
    const lastChapterNumber = impact?.chapters.reduce((last, chapter) => Number.isSafeInteger(chapter.number) && chapter.number > last ? chapter.number : last, 0) ?? 0;
    const includesPublishedEdits = impact?.chapters.some(chapter =>
        chapter.changeType === 'UPDATE' || (!chapter.changeType && chapter.status === 'published')
    );
    return <div className="ww-editor-sheet-backdrop" onMouseDown={event => event.target === event.currentTarget && !publishing && onClose()}>
        <div ref={dialog} className="ww-session-dialog ww-release-dialog !flex !flex-col !overflow-hidden" role="dialog" aria-modal="true" aria-labelledby="story-release-review-title" aria-describedby="story-release-review-book" tabIndex={-1}>
            <header className="shrink-0 pb-2"><div><h2 id="story-release-review-title" ref={reviewHeading} tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Review the complete release</h2></div><button aria-label="Close release review" disabled={publishing} onClick={onClose}><X size={20} /></button></header>
            <div className="ww-release-review-body min-h-0 overflow-y-auto overscroll-contain" role="region" aria-label="Release details and approvals" tabIndex={0}>
                <small id="story-release-review-book" className="block [overflow-wrap:anywhere]"><bdi dir="auto">{bookTitle}</bdi></small>
                {loading && <p role="status">Checking every affected chapter…</p>}
                {error && <p id="chapter-release-review-error" role="alert" dir="auto" className="text-start [overflow-wrap:anywhere]">{error}</p>}
                {publishUnconfirmed && <p id="chapter-release-unconfirmed" role="status">WordWeft couldn’t verify whether the release went through. Return to the chapter list and refresh it before trying again.</p>}
                {impact && <><p>{impact.storyBecomesPublic ? 'This private story becomes public and can appear in discovery.' : 'The story stays public. Readers can open these released versions immediately.'}</p><p>Story rating after release: <strong>{releaseRatingLabel(impact.resultingAgeRating)}</strong></p>
                    {includePublishedUpdates && lastChapterNumber > 0 && <p>This release includes {includesPublishedEdits ? 'saved updates to published chapters' : 'chapters'} through Chapter {lastChapterNumber.toLocaleString()}. Later drafts and updates stay private.</p>}
                    <ReleaseChangesList {...{ bookId, impact, includePublishedUpdates }} releaseChapterId={chapterId} disabled={publishing} onStale={message => { expiredFromReview.current = !!dialog.current?.contains(document.activeElement); setError(message); setImpact(null); setApproved(false); setArtworkApproved(false); }} />
                    <p>{releaseNotificationSummary(impact)}</p>
                    <label className="ww-editor-artwork-check"><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} disabled={publishing} />I approve every chapter, visibility change, rating and schedule change listed above.</label>
                    <label className="ww-editor-artwork-check"><input type="checkbox" checked={artworkApproved} onChange={event => setArtworkApproved(event.target.checked)} disabled={publishing} />Artwork in this story is mine or used with permission.</label></>}
                {noChanges && <p role="status">No new chapters or saved edits are included in this release. Change the chapter selection or save an edit first.</p>}
                {publishPrerequisite && <p id="release-publish-prerequisite" className="text-sm">{publishPrerequisite}</p>}
                {publishing && <p id="chapter-release-publishing" role="status">Waiting for WordWeft to confirm the release.</p>}
                <div className="ww-session-actions">
                    {publishUnconfirmed ? (
                        <button ref={recoveryButton} type="button" onClick={onReturnUnconfirmed} aria-describedby="chapter-release-unconfirmed">Return to chapter list</button>
                    ) : (
                        <>
                            {!impact && !loading && <button ref={refreshButton} aria-describedby={error ? "chapter-release-review-error" : undefined} onClick={refreshReview}>Refresh release review</button>}
                            <button ref={publishButton} aria-describedby={publishing ? "chapter-release-publishing" : publishPrerequisite ? "release-publish-prerequisite" : undefined} aria-disabled={publishing || undefined} aria-busy={publishing || undefined} className="aria-disabled:cursor-wait aria-disabled:opacity-70" disabled={!impact || !approved || !artworkApproved || impact.chapters.some(chapter => !chapter.complete) || !!noChanges} onClick={() => void publish()}>{publishing ? 'Publishing…' : 'Publish this release'}</button>
                            {onBack && <button type="button" disabled={publishing} onClick={onBack}>Back to chapter selection</button>}
                            <button disabled={publishing} onClick={onClose}>Keep drafts private</button>
                        </>
                    )}
                </div>
            </div>
        </div>
    </div>;
}
