import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../api/client';
import { ChapterDiff } from './ChapterDiff';
import { publicationStatusLabel } from '../utils/publishing';

const readableSnapshot = (value: unknown): value is api.ChapterComparisonResult['draft'] => {
    if (!value || typeof value !== 'object') return false;
    const snapshot = value as Partial<api.ChapterComparisonResult['draft']>;
    return typeof snapshot.title === 'string' && typeof snapshot.content === 'string'
        && (snapshot.contentWarnings == null || (Array.isArray(snapshot.contentWarnings) && snapshot.contentWarnings.every(warning => typeof warning === 'string')))
        && (snapshot.disclaimerNote == null || typeof snapshot.disclaimerNote === 'string');
};

function ReleaseChapterReview({ bookId, releaseChapterId, reviewToken, includePublishedUpdates, chapter, disabled, initiallyOpen, onStale }: {
    bookId: string; releaseChapterId: string; reviewToken: string; includePublishedUpdates: boolean;
    chapter: api.PublicationImpact['chapters'][number]; disabled: boolean; initiallyOpen: boolean; onStale: (message: string) => void;
}) {
    const [open, setOpen] = useState(initiallyOpen);
    const [comparison, setComparison] = useState<api.ChapterComparisonResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const reviewId = React.useId();
    const toggleButton = useRef<HTMLButtonElement>(null);
    const retryButton = useRef<HTMLButtonElement>(null);
    const result = useRef<HTMLDivElement>(null);
    const keyboardRetry = useRef(false);
    useLayoutEffect(() => {
        if (!open) { keyboardRetry.current = false; return; }
        if (loading || !keyboardRetry.current || (!error && !comparison)) return;
        keyboardRetry.current = false;
        if (document.activeElement !== toggleButton.current) return;
        (error ? retryButton.current : result.current)?.focus();
    }, [comparison, error, loading, open]);
    useEffect(() => {
        if (!open || comparison) return;
        let active = true;
        setLoading(true); setError('');
        api.getChapterComparison(bookId, chapter.id, { releaseChapterId, reviewToken, includePublishedUpdates })
            .then(result => {
                if (!active) return;
                if (!result || !readableSnapshot(result.draft) || (result.baseline !== null && !readableSnapshot(result.baseline))) {
                    throw new Error('WordWeft couldn’t read this chapter comparison. Retry before approving the release.');
                }
                setComparison(result);
            })
            .catch(failure => {
                if (!active) return;
                const message = failure instanceof Error ? failure.message : 'Could not load chapter differences.';
                if ((failure as { status?: number }).status === 409) onStale(message);
                else setError(message);
            }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [open, comparison, attempt, bookId, chapter.id, releaseChapterId, reviewToken, includePublishedUpdates]);
    const changeType = chapter.changeType || (chapter.status === 'published' ? 'UPDATE' : 'NEW');
    return <li className={chapter.contentWarnings.some(warning => ['GORE', 'SEXUAL_CONTENT', 'ABUSE', 'SELF_HARM'].includes(warning)) ? 'is-mature' : chapter.contentWarnings.length ? 'has-warnings' : ''}>
        <strong id={`${reviewId}-chapter`}>Chapter {chapter.number.toLocaleString()}: <bdi dir="auto">{chapter.title || 'Untitled chapter'}</bdi></strong>
        <span>{changeType === 'NEW' ? 'New release' : changeType === 'UPDATE' ? 'Publish updated version' : 'Published · No changes'} · {chapter.wordCount.toLocaleString()} {chapter.wordCount === 1 ? "word" : "words"}</span>
        <span>Content warnings: {chapter.contentWarnings.length ? chapter.contentWarnings.map(warning => warning.replaceAll('_', ' ').toLowerCase().replace(/^./, first => first.toUpperCase())).join(', ') : 'None'}</span>
        {chapter.disclaimerNote && <span className="[overflow-wrap:anywhere]">Reader-visible author note: <bdi dir="auto" className="[unicode-bidi:plaintext]">{chapter.disclaimerNote}</bdi></span>}
        {chapter.scheduledAt && <span>{publicationStatusLabel(chapter)}. This schedule will be replaced by publication now.</span>}
        {!chapter.complete && <span role="alert">Add a title and content before publishing this chapter.</span>}
        <button type="button" className="ww-release-comparison-button" disabled={disabled} ref={toggleButton} aria-expanded={open} aria-describedby={`${reviewId}-chapter`} aria-controls={open ? `${reviewId}-content` : undefined} onClick={() => setOpen(value => !value)}>{changeType !== 'UPDATE' ? (open ? 'Hide chapter content' : 'Review chapter content') : (open ? 'Hide differences' : 'Review differences')}</button>
        {open && <div id={`${reviewId}-content`}>{loading && <p role="status">Loading chapter differences…</p>}{error && <><p id={`${reviewId}-error`} role="alert" className="[overflow-wrap:anywhere]">{error}</p><button type="button" aria-describedby={`${reviewId}-chapter ${reviewId}-error`} className="ww-release-comparison-button" disabled={disabled} ref={retryButton} onClick={event => {
                keyboardRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
                if (keyboardRetry.current) toggleButton.current?.focus({ preventScroll: true });
                setLoading(true);
                setError('');
                setAttempt(value => value + 1);
            }}>Retry comparison</button></>}
            {comparison && <div ref={result} role="group" aria-label="Chapter comparison" tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"><ChapterDiff before={comparison.baseline} after={comparison.draft} beforeLabel={comparison.baseline ? comparison.live ? 'Published version' : 'Previous release' : 'New chapter'} afterLabel="Release draft" />
                {(comparison.draft.content.length + (comparison.baseline?.content.length ?? 0) > 1500) && <button type="button" disabled={disabled} className="ww-release-comparison-button min-h-11" onClick={() => {
                    setOpen(false);
                    toggleButton.current?.focus({ preventScroll: true });
                    toggleButton.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                }}>Close comparison and return to chapter</button>}
            </div>}
        </div>}
    </li>;
}

export function ReleaseChangesList({ bookId, releaseChapterId, impact, includePublishedUpdates = false, disabled = false, onStale }: {
    bookId: string; releaseChapterId: string; impact: api.PublicationImpact; includePublishedUpdates?: boolean; disabled?: boolean; onStale: (message: string) => void;
}) {
    const chaptersInStoryOrder = [...impact.chapters].sort((left, right) => left.number - right.number);
    return <>
        {!!impact.privateUpdatesRemaining && <p>{impact.privateUpdatesRemaining.toLocaleString()} {impact.privateUpdatesRemaining === 1 ? 'other chapter has' : 'other chapters have'} edits that stay private. {includePublishedUpdates ? 'Choose a later chapter in the release selection to include those updates.' : 'Use “Review story release” in the story studio to include them.'}</p>}
        <ol className="ww-release-impact-list">{chaptersInStoryOrder.map(chapter => <ReleaseChapterReview key={`${impact.reviewToken}:${chapter.id}`} {...{ bookId, releaseChapterId, includePublishedUpdates, chapter, disabled, onStale }} reviewToken={impact.reviewToken} initiallyOpen={impact.chapters.length === 1 && chapter.changeType === 'UPDATE'} />)}</ol>
    </>;
}
