import React, { useId } from 'react';
import { LockClosedIcon } from './icons/Icons';
import type { ReaderAuthView } from '../utils/readerAuthIntent';

interface ReaderSignInGateProps {
    locked: boolean;
    bookTitle: string;
    chapterTitle: string;
    onAuthenticate: (view: ReaderAuthView) => void;
    preview?: { href: string; title: string; onOpen: (keyboard: boolean) => void };
}

export const ReaderSignInGate: React.FC<ReaderSignInGateProps> = ({
    locked,
    bookTitle,
    chapterTitle,
    onAuthenticate,
    preview,
}) => {
    const headingId = useId();

    return (
        <section className="reader-sign-in-gate" aria-labelledby={headingId}>
            <div className="reader-sign-in-gate-icon" aria-hidden="true">
                <LockClosedIcon className="w-6 h-6" />
            </div>
            <p className="reader-sign-in-gate-kicker">Continue reading on WordWeft</p>
            <h2 id={headingId}>
                {locked ? 'Sign in to read this chapter' : 'Sign in to keep reading'}
            </h2>
            <p id={`${headingId}-chapter`} className="[overflow-wrap:anywhere]">In <bdi dir="auto">{bookTitle}</bdi> · Chapter: <bdi dir="auto">{chapterTitle}</bdi></p>
            <p>
                {locked
                    ? <>Continue <bdi dir="auto" className="[overflow-wrap:anywhere]">{bookTitle}</bdi> by signing in. Your place in the story will be kept for you.</>
                    : 'Sign in to finish this chapter and continue through the story. Your place will be kept for you.'}
            </p>
            <p id={`${headingId}-return`}>A free account lets you finish the chapter, save your place and follow the writer. We’ll return you to this story after sign-in.</p>
            <div className="reader-sign-in-gate-actions">
                <button type="button" className="reader-sign-in-primary" aria-describedby={`${headingId}-chapter ${headingId}-return`} onClick={() => onAuthenticate('login')}>Sign in</button>
                <button type="button" className="reader-sign-in-secondary" aria-describedby={`${headingId}-chapter ${headingId}-return`} onClick={() => onAuthenticate('signup')}>Create account</button>
            </div>
            {locked && preview ? (
                <>
                <p id={`${headingId}-preview`} className="[overflow-wrap:anywhere]">Preview chapter: <bdi dir="auto">{preview.title}</bdi></p>
                <a href={preview.href} aria-describedby={`${headingId}-preview`} className="reader-sign-in-preview-link inline-flex items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" onClick={event => {
                    if (event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
                    event.preventDefault();
                    preview.onOpen(event.detail === 0);
                }}>Read the preview</a>
                </>
            ) : null}
        </section>
    );
};
