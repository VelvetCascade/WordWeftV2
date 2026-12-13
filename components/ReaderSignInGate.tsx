import React, { useId } from 'react';
import { LockClosedIcon } from './icons/Icons';
import type { ReaderAuthView } from '../utils/readerAuthIntent';

interface ReaderSignInGateProps {
    locked: boolean;
    onRetryAccess?: (keyboard: boolean) => void;
    bookTitle: string;
    chapterTitle: string;
    onAuthenticate: (view: ReaderAuthView) => void;
    storyHref?: string;
    onReturnToStory?: () => void;
    preview?: { verified?: boolean; href: string; title: string; onOpen: (keyboard: boolean) => void };
}

export const ReaderSignInGate: React.FC<ReaderSignInGateProps> = ({
    locked,
    onRetryAccess,
    bookTitle,
    chapterTitle,
    onAuthenticate,
    preview,
    storyHref,
    onReturnToStory,
}) => {
    const headingId = useId();
    const shownPreview = locked ? preview : undefined;
    const canReturnToStory = Boolean((locked || onRetryAccess) && storyHref);

    return (
        <section className="reader-sign-in-gate" aria-labelledby={headingId}>
            <div className="reader-sign-in-gate-icon" aria-hidden="true">
                <LockClosedIcon className="w-6 h-6" />
            </div>
            <p className="reader-sign-in-gate-kicker">Continue reading on WordWeft</p>
            <h2 id={headingId}>
                {onRetryAccess ? 'Chapter access couldn’t be confirmed' : locked ? 'Sign in to read this chapter' : 'Sign in to keep reading'}
            </h2>
            <p id={`${headingId}-chapter`} className="[overflow-wrap:anywhere]">In <bdi dir="auto">{bookTitle}</bdi> · Chapter: <bdi dir="auto">{chapterTitle}</bdi></p>
            <p>
                {onRetryAccess ? locked
                    ? 'You’re already signed in. Try checking access again, or return to the story.'
                    : 'You’re already signed in. Keep reading the preview above, check chapter access again, or return to the story.' : locked
                    ? 'Sign in to open this chapter.'
                    : 'Sign in to finish this chapter and continue through the story. Your place will be kept for you.'}
            </p>
            {!onRetryAccess && <p id={`${headingId}-return`}>A free account lets you finish the chapter, save your place and follow the writer. We’ll return you to this story after sign-in.</p>}
            <div className="reader-sign-in-gate-actions">
                {onRetryAccess ? <button type="button" className="reader-sign-in-primary" aria-describedby={`${headingId}-chapter`} onClick={event => onRetryAccess(event.detail === 0)}>Check chapter access again</button> : <>
                <button type="button" className="reader-sign-in-primary" aria-describedby={`${headingId}-chapter ${headingId}-return`} onClick={() => onAuthenticate('login')}>Sign in</button>
                <button type="button" className="reader-sign-in-secondary" aria-describedby={`${headingId}-chapter ${headingId}-return`} onClick={() => onAuthenticate('signup')}>Create account</button></>}
            </div>
            {shownPreview && <p id={`${headingId}-preview`} className="[overflow-wrap:anywhere]">Preview chapter: <bdi dir="auto">{shownPreview.title}</bdi>{shownPreview.verified && <span className="mt-1 block">This preview is available without signing in.</span>}</p>}
            {(shownPreview || canReturnToStory) && <div className="flex flex-wrap justify-center gap-x-3">
                {shownPreview && <a href={shownPreview.href} aria-describedby={`${headingId}-preview`} className="reader-sign-in-preview-link inline-flex min-h-11 items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" onClick={event => {
                    if (event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
                    event.preventDefault();
                    shownPreview.onOpen(event.detail === 0);
                }}>Read the preview</a>}
                {canReturnToStory && <a href={storyHref} className="reader-sign-in-preview-link inline-flex min-h-11 items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" onClick={event => {
                    if (!onReturnToStory || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
                    event.preventDefault();
                    onReturnToStory();
                }}>Back to story</a>}
            </div>}
        </section>
    );
};
