import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../api/client';
import { ChapterDiff } from './ChapterDiff';
import { displayContentWarning } from './ChapterDisclaimerModal';
import { isReadableChapterSnapshot } from '../utils/chapterComparison';
import { publicationStatusLabel } from '../utils/publishing';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

function ReleaseChapterReview({ bookId, releaseChapterId, reviewToken, includePublishedUpdates, chapter, disabled, initiallyOpen, onStale }: {
    bookId: string; releaseChapterId: string; reviewToken: string; includePublishedUpdates: boolean;
    chapter: api.PublicationImpact['chapters'][number]; disabled: boolean; initiallyOpen: boolean; onStale: (message: string) => void;
}) {
    const changeType = chapter.changeType || (chapter.status === 'published' ? 'UPDATE' : 'NEW');
    const [open, setOpen] = useState(initiallyOpen);
    const [comparison, setComparison] = useState<api.ChapterComparisonResult | null>(null);
    const [comparisonOverflows, setComparisonOverflows] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const reviewId = React.useId();
    const toggleButton = useRef<HTMLButtonElement>(null);
    const retryButton = useRef<HTMLButtonElement>(null);
    const result = useRef<HTMLDivElement>(null);
    const keyboardRetry = useRef(false);
    const keyboardOpen = useRef(false);
    useLayoutEffect(() => {
        const preview = result.current?.querySelector<HTMLElement>('.ww-chapter-diff');
        const pane = preview?.closest<HTMLElement>('.ww-release-review-body, .ww-editor-publish-review');
        if (!open || !comparison || !preview || !pane) {
            setComparisonOverflows(false);
            return;
        }
        const measure = () => {
            const stickyHeight = pane.classList.contains('ww-editor-publish-review')
                ? pane.querySelector(':scope > header')?.getBoundingClientRect().height ?? 0 : 0;
            setComparisonOverflows(preview.getBoundingClientRect().height > Math.max(48, pane.clientHeight - stickyHeight) + 1);
        };
        measure();
        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(measure);
            observer.observe(preview);
            observer.observe(pane);
            return () => observer.disconnect();
        }
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [open, comparison]);
    useLayoutEffect(() => {
        if (!open) {
            keyboardOpen.current = false;
            keyboardRetry.current = false;
            return;
        }
        if (!keyboardOpen.current && !keyboardRetry.current) return;
        const button = toggleButton.current;
        const pane = button?.closest<HTMLElement>('.ww-release-review-body, .ww-editor-publish-review');
        const stickyStart = pane?.classList.contains('ww-editor-publish-review') ? ':scope > header' : undefined;
        if (loading && button && pane) {
            revealPlanningFieldFeedback(button, `${reviewId}-loading`, { element: pane, stickyStart });
            return;
        }
        if (!comparison && !error) return;
        keyboardOpen.current = false;
        keyboardRetry.current = false;
        if (!pane || document.activeElement !== button) return;
        if (error) {
            const retry = retryButton.current;
            retry?.focus({ preventScroll: true });
            if (retry) revealPlanningFieldFeedback(retry, `${reviewId}-error`, { element: pane, stickyStart, inset: 4 });
        } else {
            const preview = result.current;
            if (!preview) return;
            preview.focus({ preventScroll: true });
            const top = Math.max(pane.getBoundingClientRect().top + pane.clientTop,
                stickyStart ? pane.querySelector(stickyStart)?.getBoundingClientRect().bottom ?? 0 : 0);
            pane.scrollBy({ top: preview.getBoundingClientRect().top - top - 8, behavior: 'instant' });
        }
    }, [comparison, error, loading, open, reviewId]);
    useEffect(() => {
        if (!open || comparison) return;
        let active = true;
        setLoading(true); setError('');
        api.getChapterComparison(bookId, chapter.id, { releaseChapterId, reviewToken, includePublishedUpdates })
            .then(result => {
                if (!active) return;
                if (!result || !isReadableChapterSnapshot(result.draft) || (result.baseline !== null && !isReadableChapterSnapshot(result.baseline))) {
                    throw new Error('WordWeft couldn’t read this chapter comparison. Retry before approving the release.');
                }
                if (changeType === 'UPDATE' && result.baseline === null) {
                    throw new Error('The previous version is missing. Retry the comparison before approving this update.');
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
    }, [open, comparison, attempt, bookId, chapter.id, changeType, releaseChapterId, reviewToken, includePublishedUpdates]);
    const closeComparison = () => {
        setOpen(false);
        toggleButton.current?.focus({ preventScroll: true });
        toggleButton.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    };
    return <li onKeyDown={event => {
        if (!open || disabled || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing
            || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) closeComparison();
    }} className={chapter.contentWarnings.some(warning => ['GORE', 'SEXUAL_CONTENT', 'ABUSE', 'SELF_HARM'].includes(warning)) ? 'is-mature' : chapter.contentWarnings.length ? 'has-warnings' : ''}>
        <strong id={`${reviewId}-chapter`}>Chapter {chapter.number.toLocaleString()}: <bdi dir="auto">{decodeDisplayEntities(chapter.title).trim() || 'Untitled chapter'}</bdi></strong>
        <span>{changeType === 'NEW' ? 'New release' : changeType === 'UPDATE' ? 'Publish updated version' : 'Published · No changes'} · {Number.isSafeInteger(chapter.wordCount) && chapter.wordCount >= 0 ? `${chapter.wordCount.toLocaleString()} ${chapter.wordCount === 1 ? "word" : "words"}` : "Word count unavailable"}</span>
        <span>Content warnings: {chapter.contentWarnings.length ? [...new Set(chapter.contentWarnings.map(displayContentWarning))].join(', ') : 'None'}</span>
        {chapter.disclaimerNote && <span className="[overflow-wrap:anywhere]">Reader-visible author note: <bdi dir="auto" className="[unicode-bidi:plaintext]">{chapter.disclaimerNote}</bdi></span>}
        {chapter.scheduledAt && <span>{publicationStatusLabel(chapter)}. This schedule will be replaced by publication now.</span>}
        {!chapter.complete && <span role="alert">Add a title and content before publishing this chapter.</span>}
        <button type="button" className="ww-release-comparison-button" disabled={disabled} ref={toggleButton} aria-expanded={open} aria-describedby={`${reviewId}-chapter`} aria-controls={open ? `${reviewId}-content` : undefined} onClick={event => {
            keyboardOpen.current = !open && event.detail === 0 && document.activeElement === event.currentTarget;
            setOpen(value => !value);
        }}>{changeType !== 'UPDATE' ? (open ? 'Hide chapter content' : 'Review chapter content') : (open ? 'Hide differences' : 'Review differences')}</button>
        {open && <div id={`${reviewId}-content`}>{loading && <p id={`${reviewId}-loading`} role="status">{changeType === 'UPDATE' ? 'Loading chapter differences…' : 'Loading chapter content…'}</p>}{error && <><p id={`${reviewId}-error`} role="alert" className="[overflow-wrap:anywhere]">{error}</p><button type="button" aria-describedby={`${reviewId}-chapter ${reviewId}-error`} className="ww-release-comparison-button" disabled={disabled} ref={retryButton} onClick={event => {
                keyboardRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
                if (keyboardRetry.current) toggleButton.current?.focus({ preventScroll: true });
                setLoading(true);
                setError('');
                setAttempt(value => value + 1);
            }}>Retry comparison</button></>}
            {comparison && <div ref={result} role="group" aria-label="Chapter comparison" tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"><ChapterDiff before={comparison.baseline} after={comparison.draft} beforeLabel={comparison.baseline ? comparison.live ? 'Published version' : 'Previous release' : 'New chapter'} afterLabel="Release draft" />
                {(comparisonOverflows || comparison.draft.content.length + (comparison.baseline?.content.length ?? 0) > 1500) && <button type="button" disabled={disabled} className="ww-release-comparison-button min-h-11" onClick={closeComparison}>Close comparison and return to chapter</button>}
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
