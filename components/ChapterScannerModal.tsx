import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, Link2, Search, X } from 'lucide-react';
import type { Character } from '../types';
import { analyzeMentions } from '../utils/autoLinker';
import { CharacterSuggestionList } from './CharacterSuggestionList';
import { useCharacterSuggestions } from '../hooks/useCharacterSuggestions';
import { characterScanText, type CharacterNameDraft } from '../utils/characterRecognition';
import { useDialog } from '../hooks/useDialog';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

interface ChapterScannerModalProps {
    isOpen: boolean;
    htmlContent: string;
    chapterTitle?: string;
    existingCharacters: Character[];
    castAvailability: 'loading' | 'ready' | 'failed';
    onRetryCast: () => void;
    onClose: () => void;
    onAddCharacters: (names: CharacterNameDraft[]) => Promise<void>;
    onApplyReplacedHtml: (newHtml: string) => void;
}

export const ChapterScannerModal: React.FC<ChapterScannerModalProps> = ({ isOpen, htmlContent, chapterTitle, existingCharacters, castAvailability, onRetryCast, onClose, onAddCharacters, onApplyReplacedHtml }) => {
    const [confirmedAddCount, setConfirmedAddCount] = useState(0);
    const [step, setStep] = useState<1 | 2>(1);
    const [isProcessing, setIsProcessing] = useState(false);
    const [error, setError] = useState('');
    const [retryingCast, setRetryingCast] = useState(false);
    const castRetryOrigin = useRef<HTMLButtonElement | null>(null);
    const submissionRef = useRef(false);
    const backdropPress = useRef<number | null>(null);
    const stepHeading = useRef<HTMLHeadingElement>(null);
    const stepContent = useRef<HTMLDivElement>(null);
    const addError = useRef<HTMLParagraphElement>(null);
    React.useLayoutEffect(() => {
        if (!isOpen || !error) return;
        const pane = stepContent.current;
        const notice = addError.current;
        if (!pane || !notice) return;
        const frame = pane.getBoundingClientRect();
        const bounds = notice.getBoundingClientRect();
        const top = frame.top + 8, bottom = frame.bottom - 8;
        if (bounds.top < top || bounds.bottom > bottom) {
            const shift = bounds.height > bottom - top || bounds.top < top ? bounds.top - top : bounds.bottom - bottom;
            pane.scrollBy({ top: shift, behavior: 'instant' });
        }
    }, [isOpen, error]);
    const stepFocusRequested = useRef(false);
    const changeStep = (next: 1 | 2) => {
        stepFocusRequested.current = true;
        setStep(next);
    };
    const scanText = useMemo(() => isOpen ? characterScanText(htmlContent) : '', [isOpen, htmlContent]);
    const { candidates, selected, selectedNames, toggle, status, retry } = useCharacterSuggestions(isOpen && castAvailability === 'ready', scanText, existingCharacters);
    const dialogRef = useDialog(isOpen, onClose, !isProcessing);
    const scanRetryFocus = useRef(false);
    const scanLoadingMessage = useRef<HTMLParagraphElement>(null);
    const scanRetryButton = useRef<HTMLButtonElement>(null);
    React.useLayoutEffect(() => {
        if (!isOpen || step !== 1 || castAvailability !== 'ready') {
            scanRetryFocus.current = false;
            return;
        }
        if (!scanRetryFocus.current) return;
        const active = document.activeElement;
        if (active !== document.body && active !== dialogRef.current && active !== scanLoadingMessage.current) {
            scanRetryFocus.current = false;
            return;
        }
        const target = status === 'scanning' ? scanLoadingMessage.current
            : status === 'failed' ? scanRetryButton.current : stepHeading.current;
        if (status !== 'scanning') scanRetryFocus.current = false;
        target?.focus({ preventScroll: true });
        const pane = stepContent.current;
        if (!target || !pane) return;
        const bounds = target.getBoundingClientRect(), visible = pane.getBoundingClientRect();
        if (bounds.top < visible.top + 6 || bounds.bottom > visible.bottom - 6) {
            pane.scrollBy({ top: (bounds.top + bounds.bottom - visible.top - visible.bottom) / 2, behavior: 'instant' });
        }
    }, [isOpen, step, castAvailability, status, dialogRef]);
    const selectionNeeded = castAvailability === 'ready' && status === 'ready' && candidates.length > 0 && selected.length === 0;
    const linkResult = useMemo(() => isOpen ? analyzeMentions(htmlContent, existingCharacters) : { newHtml: htmlContent, count: 0, occurrences: [] }, [isOpen, htmlContent, existingCharacters]);

    const castNameCount = new Set(linkResult.occurrences.map(occurrence => occurrence.name)).size;

    // Starting a scan resets its review; refreshing the cast must keep the current step.
    useEffect(() => {
        if (!isOpen) return;
        stepFocusRequested.current = false;
        setStep(1);
        setConfirmedAddCount(0);
        setError('');
        setRetryingCast(false);
        castRetryOrigin.current = null;
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen || !stepFocusRequested.current) return;
        stepFocusRequested.current = false;
        const content = stepContent.current;
        const heading = stepHeading.current;
        content?.scrollTo(0, 0);
        heading?.focus({ preventScroll: true });
        if (!content || !heading) return;
        const bounds = heading.getBoundingClientRect();
        const viewport = content.getBoundingClientRect();
        if (bounds.top < viewport.top + 8 || bounds.bottom > viewport.bottom - 8) {
            const top = bounds.height > viewport.height - 16
                ? bounds.top - viewport.top - 8
                : (bounds.top + bounds.bottom - viewport.top - viewport.bottom) / 2;
            content.scrollBy({ top, behavior: 'instant' });
        }
    }, [isOpen, step]);

    useEffect(() => {
        if (!isOpen || !retryingCast || castAvailability === 'loading') return;
        const origin = castRetryOrigin.current;
        castRetryOrigin.current = null;
        setRetryingCast(false);
        if (castAvailability === 'ready' && origin && (document.activeElement === origin || document.activeElement === document.body)) {
            stepHeading.current?.focus({ preventScroll: true });
        }
    }, [castAvailability, isOpen, retryingCast]);

    if (!isOpen) return null;
    const addCharacters = async () => {
        if (submissionRef.current || status !== 'ready' || castAvailability !== 'ready') return;
        submissionRef.current = true;
        setIsProcessing(true);
        setError('');
        try {
            if (selected.length) {
                await onAddCharacters(selected.map(({ name, aliases }) => ({ name, aliases })));
                setConfirmedAddCount(value => value + selected.length);
            }
            changeStep(2);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'The selected characters could not be added. Please try again.');
        } finally { submissionRef.current = false; setIsProcessing(false); }
    };

    return (
        <div className="ww-editor-scanner-backdrop" onPointerDown={event => {
            backdropPress.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget && !isProcessing
                ? event.pointerId : null;
        }} onPointerCancel={() => { backdropPress.current = null; }} onPointerUp={event => {
            const dismiss = backdropPress.current === event.pointerId && !isProcessing
                && document.elementFromPoint(event.clientX, event.clientY) === event.currentTarget;
            backdropPress.current = null;
            if (dismiss) onClose();
        }}>
            <div className="ww-editor-scanner" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="character-scan-title" aria-describedby="character-scan-chapter" tabIndex={-1}>
                <header><div><span className="ww-studio-eyebrow">YOUR CHAPTER’S CAST</span><h2 id="character-scan-title" tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><Search size={22} aria-hidden="true" />Scan for characters</h2></div><button type="button" onClick={onClose} disabled={isProcessing} aria-label="Close character scan"><X size={21} aria-hidden="true" /></button></header>
                <div ref={stepContent} className="ww-editor-scanner-content">
                    <p id="character-scan-chapter" className="mb-2 text-sm [overflow-wrap:anywhere]">Chapter: <bdi dir="auto">{decodeDisplayEntities(chapterTitle ?? '').trim() || 'Untitled chapter'}</bdi></p>
                    <span className="ww-editor-scanner-step">Step {step.toLocaleString()} of {(2).toLocaleString()}</span>
                    <h3 ref={stepHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current">{step === 1 ? 'Review suggested characters' : 'Link character names'}</h3>
                    {isProcessing && <p role="status" className="my-2 text-sm font-semibold">Waiting for WordWeft to confirm the selected characters.</p>}
                    {error && <p ref={addError} id="character-scan-add-error" className="ww-editor-scanner-error [overflow-wrap:anywhere]" role="alert"><AlertTriangle size={18} aria-hidden="true" />{error}</p>}
                    {(castAvailability === 'failed' || retryingCast) && <div className="ww-editor-scanner-empty">
                        {retryingCast ? <p role="status">Loading this story’s cast…</p> : <p role="alert">Could not load this story’s cast. Retry before adding or linking characters.</p>}
                        <button type="button" aria-disabled={retryingCast || undefined} aria-busy={retryingCast || undefined}
                            className="aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                if (retryingCast || castAvailability !== 'failed') return;
                                castRetryOrigin.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
                                setRetryingCast(true);
                                onRetryCast();
                            }}>{retryingCast ? 'Retrying cast…' : 'Retry loading cast'}</button>
                    </div>}
                    {!retryingCast && castAvailability === 'loading' && <p role="status">Loading this story’s cast…</p>}
                    {step === 1 ? <>
                        <p>Review names found in dialogue and character actions. Only likely matches start selected; check the passage and identity before adding them.</p>
                        {castAvailability !== 'ready' ? null : status === 'scanning' ? <p ref={scanLoadingMessage} tabIndex={-1} role="status" className="focus-visible:outline focus-visible:outline-2">Looking for character names…</p> : status === 'failed' ? <div className="ww-editor-scanner-empty" role="alert">The scan could not finish. Your chapter is unchanged. <button ref={scanRetryButton} type="button" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
                            scanRetryFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
                            retry();
                        }}>Try scanning again</button></div> : candidates.length ? <CharacterSuggestionList candidates={candidates} selectedNames={selectedNames} disabled={isProcessing} onToggle={name => { setError(""); toggle(name); }} /> : <div className="ww-editor-scanner-empty">{scanText.trim() ? "No new character names found with enough context. You can still link your existing cast, or add a character in the story guide." : "There is no plain chapter text to scan. Write some prose, or insert a known character with @."}</div>}
                        {castAvailability === 'ready' && status === 'ready' && candidates.length > 0 && <p className="mt-3 text-sm font-semibold" role="status" aria-atomic="true">{selected.length.toLocaleString()} of {candidates.length.toLocaleString()} {candidates.length === 1 ? 'suggestion' : 'suggestions'} selected</p>}
                        <div role="status" aria-atomic="true">{selectionNeeded && <p className="mt-3 text-sm font-semibold text-text-body dark:text-dark-text-body">Select a suggested character to add, or skip to linking your existing cast.</p>}</div>
                        <small>Characters are added to this story’s guide. Nothing is linked in your text until you choose the next step.</small>
                    </> : <>
                        {confirmedAddCount > 0 && <p role="status" className="my-2 text-sm font-semibold">{confirmedAddCount.toLocaleString()} {confirmedAddCount === 1 ? "selected character is" : "selected characters are"} in your story guide. No chapter links have been applied yet.</p>}
                        <p>Turn plain character names in this chapter into profiles readers can open. Newly added characters are included.</p>
                        {castAvailability === 'ready' && linkResult.occurrences.length > 0 && <ul className="ww-character-scan-occurrences" aria-label="Names to link">{linkResult.occurrences.map(occurrence => <li key={`${occurrence.name}:${occurrence.label}`}><strong><bdi dir="auto">{occurrence.label}</bdi></strong><span>{occurrence.label !== occurrence.name && <> → <bdi dir="auto">{occurrence.name}</bdi> · </>}{occurrence.count.toLocaleString()} {occurrence.count === 1 ? 'occurrence' : 'occurrences'}</span></li>)}</ul>}
                        {castAvailability === 'ready' && <div className="ww-editor-scanner-result"><Link2 size={27} aria-hidden="true" /><strong>{linkResult.count.toLocaleString()} {linkResult.count === 1 ? 'mention' : 'mentions'} ready to link</strong>{castNameCount > 0 && <p>{castNameCount.toLocaleString()} {castNameCount === 1 ? "cast name" : "cast names"} will be linked.</p>}<p>{linkResult.count ? 'Existing mentions and code stay as they are. These links are applied in the editor and start autosave. Check the editor’s save status before leaving. This action doesn’t publish the chapter.' : 'There are no plain names matching your cast. Done closes this scan without changing your draft. Add characters in the story guide or type @ to insert a mention yourself.'}</p></div>}
                    </>}
                </div>
                <footer>{step === 1 ? <><button type="button" disabled={isProcessing} onClick={() => { changeStep(2); setError(''); }}>Skip to linking</button><button type="button" className="ww-editor-scanner-primary aria-disabled:opacity-70" disabled={!isProcessing && (castAvailability !== 'ready' || status !== 'ready' || selectionNeeded)} aria-disabled={isProcessing || undefined} aria-busy={isProcessing || undefined} aria-describedby={error ? 'character-scan-add-error' : undefined} onClick={addCharacters}>{isProcessing ? 'Adding…' : selected.length ? `${error ? 'Retry adding' : 'Add'} ${selected.length.toLocaleString()} ${selected.length === 1 ? 'character' : 'characters'}` : 'Continue to linking'}<ArrowRight size={17} aria-hidden="true" /></button></> : <><button type="button" onClick={() => changeStep(1)}><ArrowLeft size={17} aria-hidden="true" />Back</button><button type="button" className="ww-editor-scanner-primary" disabled={castAvailability !== 'ready'} onClick={() => { if (castAvailability !== 'ready') return; if (linkResult.count) onApplyReplacedHtml(linkResult.newHtml); onClose(); }}>{castAvailability !== 'ready' ? 'Link characters' : linkResult.count ? `Link ${linkResult.count.toLocaleString()} ${linkResult.count === 1 ? 'mention' : 'mentions'}` : 'Done'}{linkResult.count > 0 && <Link2 size={17} aria-hidden="true" />}</button></>}</footer>
            </div>
        </div>
    );
};
