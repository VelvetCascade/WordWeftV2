import React, { useEffect, useId, useRef } from 'react';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { isCurrentHistoryTraversal } from '../utils/navigation';
import { LockClosedIcon } from './icons/Icons';
import type { ReaderAuthView } from '../utils/readerAuthIntent';

interface ReaderSignInGateProps {
    locked: boolean;
    headingId?: string;
    previewUnavailable?: boolean;
    savedPassageWaitingForAccess?: boolean;
    onRetryAccess?: (keyboard: boolean) => void;
    retryButtonRef?: React.Ref<HTMLButtonElement>;
    previewAccessStatus?: 'checking' | 'retry';
    bookTitle: string;
    chapterTitle: string;
    onAuthenticate: (view: ReaderAuthView) => void;
    storyHref?: string;
    onReturnToStory?: (keyboard: boolean) => void;
    alternative?: { access: 'FULL' | 'PREVIEW' | 'UNKNOWN'; href: string; title: string; onOpen: (keyboard: boolean) => void };
}

export const ReaderSignInGate: React.FC<ReaderSignInGateProps> = ({
    locked,
    headingId: directHeadingId,
    previewUnavailable = false,
    savedPassageWaitingForAccess = false,
    onRetryAccess,
    retryButtonRef,
    previewAccessStatus,
    bookTitle,
    chapterTitle,
    onAuthenticate,
    alternative,
    storyHref,
    onReturnToStory,
}) => {
    const generatedHeadingId = useId();
    const headingId = directHeadingId ?? generatedHeadingId;
    const availableChapter = locked ? alternative : undefined;
    const fullChapter = availableChapter?.access === 'FULL';
    const checkAlternative = availableChapter?.access === 'UNKNOWN';
    const canReturnToStory = Boolean(storyHref);
    const loginButton = useRef<HTMLButtonElement>(null);
    const signupButton = useRef<HTMLButtonElement>(null);
    const chapterPath = () => window.location.pathname + window.location.search;
    const openAuth = (event: React.MouseEvent<HTMLButtonElement>, view: ReaderAuthView) => {
        const entryId = readHistoryState().wordWeftEntryId;
        if (entryId) {
            updateHistoryState({ wordWeftReaderGateReturn: { entryId, path: chapterPath(), view,
                keyboard: event.detail === 0 && document.activeElement === event.currentTarget } });
            flushHistoryState();
        }
        onAuthenticate(view);
    };
    useEffect(() => {
        if (onRetryAccess || !isCurrentHistoryTraversal()) return;
        const state = readHistoryState();
        const saved = state.wordWeftReaderGateReturn;
        if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.path !== chapterPath()
            || (saved.view !== 'login' && saved.view !== 'signup')) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftReaderGateReturn: null });
            const active = document.activeElement;
            if (active !== document.body && active?.id !== 'main-content') return;
            const target = saved.view === 'signup' ? signupButton.current : loginButton.current;
            if (!target) return;
            if (saved.keyboard) target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            if (bounds.top < 72 || bounds.bottom > window.innerHeight - 68) {
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [onRetryAccess]);

    return (
        <section className="reader-sign-in-gate" aria-labelledby={headingId}>
            <div className="reader-sign-in-gate-icon" aria-hidden="true">
                <LockClosedIcon className="w-6 h-6" />
            </div>
            <p className="reader-sign-in-gate-kicker">Continue reading on WordWeft</p>
            <h2 id={headingId} tabIndex={directHeadingId ? -1 : undefined} className={directHeadingId ? "scroll-mt-[104px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" : undefined}>
                {onRetryAccess ? 'Chapter access couldn’t be confirmed' : locked || previewUnavailable ? 'Sign in to read this chapter' : 'Sign in to keep reading'}
            </h2>
            <p id={`${headingId}-chapter`} className="[overflow-wrap:anywhere]">In <bdi dir="auto">{bookTitle}</bdi> · Chapter: <bdi dir="auto">{chapterTitle}</bdi></p>
            <p>
                {onRetryAccess ? locked || previewUnavailable
                    ? 'You’re already signed in. Try checking access again, or return to the story.'
                    : 'You’re already signed in. Keep reading the preview above, check chapter access again, or return to the story.' : locked
                    ? 'Sign in to open this chapter.'
                    : previewUnavailable ? 'Sign in to read the full chapter. We’ll return you to this chapter after sign-in.'
                    : 'Sign in to finish this chapter and continue through the story. Your place will be kept for you.'}
            </p>
            {!onRetryAccess && <p id={`${headingId}-return`}>A free account lets you {previewUnavailable ? "read" : "finish"} the chapter, save your place and follow the writer. We’ll return you to this story after sign-in.</p>}
            {savedPassageWaitingForAccess && <p role="status">
                This saved passage can’t open until full chapter access is confirmed. Your saved excerpt and note are unchanged.
            </p>}
            <div className="reader-sign-in-gate-actions">
                {onRetryAccess ? <button type="button" ref={retryButtonRef} className="reader-sign-in-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-describedby={`${headingId}-chapter${previewAccessStatus ? ` ${headingId}-access-status` : ''}`} aria-disabled={previewAccessStatus === 'checking' || undefined} aria-busy={previewAccessStatus === 'checking' || undefined} onClick={event => { if (previewAccessStatus !== 'checking') onRetryAccess(event.detail === 0); }}>Check chapter access again</button> : <>
                <button type="button" ref={loginButton} className="reader-sign-in-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-describedby={`${headingId}-chapter ${headingId}-return`} onClick={event => openAuth(event, 'login')}>Sign in</button>
                <button type="button" ref={signupButton} className="reader-sign-in-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" aria-describedby={`${headingId}-chapter ${headingId}-return`} onClick={event => openAuth(event, 'signup')}>Create account</button></>}
            </div>
            {previewAccessStatus && <p id={`${headingId}-access-status`} role="status">{previewAccessStatus === 'checking'
                ? 'Checking chapter access. You can keep reading this preview.'
                : 'Access couldn’t be checked right now. You can keep reading this preview or try again.'}</p>}
            {availableChapter && <p id={`${headingId}-alternative`} className="[overflow-wrap:anywhere]">{checkAlternative ? "Another chapter:" : fullChapter ? "Open chapter:" : "Preview chapter:"} <bdi dir="auto">{availableChapter.title}</bdi><span className="mt-1 block">{checkAlternative ? "Availability without signing in hasn’t been confirmed." : fullChapter ? "This chapter is available without signing in." : "This preview is available without signing in."}</span></p>}
            {(availableChapter || canReturnToStory) && <div className="flex flex-wrap justify-center gap-x-3">
                {availableChapter && <a href={availableChapter.href} aria-describedby={`${headingId}-alternative`} className="reader-sign-in-preview-link inline-flex min-h-11 items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" onClick={event => {
                    if (event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
                    event.preventDefault();
                    availableChapter.onOpen(event.detail === 0);
                }}>{checkAlternative ? "Check chapter access" : fullChapter ? "Read an open chapter" : "Read the preview"}</a>}
                {canReturnToStory && <a href={storyHref} className="reader-sign-in-preview-link inline-flex min-h-11 items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4" onClick={event => {
                    if (!onReturnToStory || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
                    event.preventDefault();
                    onReturnToStory(event.detail === 0 && document.activeElement === event.currentTarget);
                }}>Back to story</a>}
            </div>}
        </section>
    );
};
