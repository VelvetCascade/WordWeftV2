import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { XMarkIcon, SparklesIcon, PlusIcon, BookOpenIcon, CheckIcon } from './icons/Icons';
import { Character } from '../types';
import { CharacterSuggestionList } from './CharacterSuggestionList';
import { useCharacterSuggestions } from '../hooks/useCharacterSuggestions';
import type { CharacterNameDraft } from '../utils/characterRecognition';
import { useDialog } from '../hooks/useDialog';

interface SmartPasteAssistantProps {
    isOpen: boolean;
    suspended?: boolean;
    text: string;
    onClose: () => void;
    onAddCharacters: (names: CharacterNameDraft[]) => Promise<void>;
    onShowDemo: () => void;
    existingCharacters: Character[];
}

export const SmartPasteAssistant: React.FC<SmartPasteAssistantProps> = ({
    isOpen, suspended = false, text, onClose, onAddCharacters, onShowDemo, existingCharacters
}) => {
    const { candidates, selected, selectedNames, toggle, status, retry } = useCharacterSuggestions(isOpen, text, existingCharacters);
    const submissionRef = useRef(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);
    const [error, setError] = useState('');
    const errorId = React.useId();
    const addButton = useRef<HTMLButtonElement>(null);
    const saveError = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        const button = addButton.current;
        if (!error || !button) return;
        const bounds = button.getBoundingClientRect();
        const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        if (document.activeElement === button || button.contains(hit)) {
            saveError.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
    }, [error]);
    const done = useRef<HTMLButtonElement>(null);
    const dialogRef = useDialog(isOpen && !suspended, onClose, !isProcessing);
    const closeButton = useRef<HTMLButtonElement>(null);
    const tourButton = useRef<HTMLButtonElement>(null);
    const returnToTourButton = useRef(false);
    const retryFocus = useRef(false);
    const scanRetry = useRef<HTMLButtonElement>(null);
    const scanResult = useRef<HTMLHeadingElement>(null);
    const scanPending = useRef<HTMLParagraphElement>(null);
    const scanBack = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (!isOpen || suspended) { retryFocus.current = false; return; }
        if (!retryFocus.current) return;
        const active = document.activeElement;
        if (active !== document.body && active !== dialogRef.current && active !== scanPending.current && active?.isConnected) {
            retryFocus.current = false;
            return;
        }
        const target = status === 'scanning' ? scanPending.current
            : status === 'failed' ? scanRetry.current
            : candidates.length > 0 ? scanResult.current : scanBack.current;
        if (status !== 'scanning') retryFocus.current = false;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }, [isOpen, suspended, status, candidates.length, dialogRef]);
    useEffect(() => {
        if (!isOpen) { returnToTourButton.current = false; return; }
        if (suspended || !returnToTourButton.current) return;
        const frame = requestAnimationFrame(() => {
            returnToTourButton.current = false;
            const active = document.activeElement;
            if (active === document.body || active === dialogRef.current || active === closeButton.current) {
                tourButton.current?.focus({ preventScroll: true });
                tourButton.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [isOpen, suspended, dialogRef]);
    useEffect(() => {
        if (!isOpen || suspended || !successMessage) return;
        const focus = document.activeElement;
        if (focus === document.body || focus === dialogRef.current) done.current?.focus({ preventScroll: true });
    }, [isOpen, suspended, successMessage, dialogRef]);

    useEffect(() => {
        if (!isOpen) return;

        setSuccessMessage(null);
        setError('');

    }, [isOpen, text]);

    if (!isOpen || suspended) return null;

    const handleApplyAll = async () => {
        if (submissionRef.current || status !== 'ready' || !selected.length) return;
        submissionRef.current = true;
        setIsProcessing(true);
        setError('');
        try {
            await onAddCharacters(selected.map(({ name, aliases }) => ({ name, aliases })));
            setSuccessMessage("Characters added to your story guide.");
        } catch (e) {
            console.error("Failed to apply elements", e);
            setError(e instanceof Error ? e.message : 'The characters could not be added. Please try again.');
        } finally {
            submissionRef.current = false;
            setIsProcessing(false);
        }
    };

    return (
        <div className="ww-editor-smart-paste-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Smart Paste Assistant" tabIndex={-1} className="ww-editor-smart-paste bg-white dark:bg-dark-surface w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden relative flex flex-col scale-100 animate-in zoom-in-95 duration-200">
                {/* Header */}
                <div className="bg-gradient-to-r from-accent/20 to-primary/20 p-6 flex flex-col items-center border-b border-gray-100 dark:border-dark-border text-center relative">
                    <button ref={closeButton} onClick={onClose} disabled={isProcessing} aria-label="Close smart paste assistant" className="absolute top-4 right-4 p-2 rounded-full hover:bg-black/10 transition-colors">
                        <XMarkIcon className="w-5 h-5 text-gray-700 dark:text-gray-300" />
                    </button>
                    <div className="w-14 h-14 rounded-full bg-white dark:bg-dark-surface-alt shadow-sm flex items-center justify-center mb-3">
                        <SparklesIcon className="w-8 h-8 text-accent animate-pulse" />
                    </div>
                    <h2 className="text-2xl font-serif font-bold text-gray-900 dark:text-white">Smart Paste Assistant</h2>
                </div>

                {/* Body */}
                <div className="p-6 overflow-y-auto max-h-[50vh] flex flex-col gap-6">
                    <p className="text-sm text-gray-600 dark:text-gray-400">Your pasted text is already in the editor. Reviewing names is optional.</p>
                    {isProcessing && <p role="status">Waiting for WordWeft to confirm the selected characters.</p>}
                    {error && <p id={errorId} ref={saveError} className="ww-editor-scanner-error [overflow-wrap:anywhere]" role="alert">{error}</p>}
                    
                    {successMessage ? (
                         <div className="flex flex-col items-center justify-center py-8 text-accent text-center gap-3">
                             <div className="w-16 h-16 rounded-full bg-accent/20 flex items-center justify-center">
                                <CheckIcon className="w-8 h-8 text-accent" />
                             </div>
                             <p className="font-semibold" role="status">{successMessage}</p>
                         </div>
                    ) : (
                        <>
                            {/* Characters Section */}
                            {candidates.length > 0 && (
                                <div className="flex flex-col gap-3">
                                    <h3 ref={scanResult} tabIndex={-1} className="font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-2 focus-visible:outline focus-visible:outline-2">
                                        <PlusIcon className="w-4 h-4 text-primary" />
                                        Suggested characters
                                    </h3>
                                    <CharacterSuggestionList candidates={candidates} selectedNames={selectedNames} disabled={isProcessing} onToggle={name => { setError(""); toggle(name); }} />
                                    <p className="text-sm font-semibold" role="status">{selected.length.toLocaleString()} of {candidates.length.toLocaleString()} {candidates.length === 1 ? "suggestion" : "suggestions"} selected</p>
                                    <p className="text-xs text-text-body dark:text-gray-400">Review the passage before adding names. Uncertain matches start unselected.</p>
                                </div>
                            )}



                            {/* Help / Demo Section */}
                            <button type="button" className="mt-2 bg-primary/5 border border-primary/20 rounded-xl p-4 flex gap-4 items-center cursor-pointer hover:bg-primary/10 transition-colors text-left" ref={tourButton} disabled={isProcessing} onClick={event => {
                                returnToTourButton.current = event.detail === 0 && document.activeElement === event.currentTarget;
                                onShowDemo();
                            }}>
                                <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center flex-shrink-0">
                                    <BookOpenIcon className="w-5 h-5 text-primary" />
                                </div>
                                <div className="flex-1">
                                    <h4 className="font-semibold text-gray-800 dark:text-gray-200 text-sm">Make it Interactive</h4>
                                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Learn how to tag characters with @ and more.</p>
                                </div>
                                <span className="text-primary text-xs font-semibold">Tour &rarr;</span>
                            </button>

                            {/* State: No data found */}
                            {status === 'scanning' && <p ref={scanPending} tabIndex={-1} role="status" className="focus-visible:outline focus-visible:outline-2">Looking for character names…</p>}
                            {status === 'failed' && <div role="alert">The scan could not finish. Your pasted text is safe. <button ref={scanRetry} type="button" className="focus-visible:outline focus-visible:outline-2" onClick={event => {
                                retryFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
                                retry();
                            }}>Try scanning again</button></div>}
                            {status === 'ready' && candidates.length === 0 && (
                                <div className="text-center py-6 text-gray-500 dark:text-gray-400">
                                    <p className="text-sm">No new character names found with enough context. You can add them in the story guide.</p>
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* Footer */}
                {successMessage && <div className="p-4 border-t border-gray-100 dark:border-dark-border bg-gray-50 dark:bg-dark-surface-alt flex justify-end">
                    <button type="button" ref={done} className="ww-studio-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current" onClick={onClose}>Done</button>
                </div>}
                {!successMessage && status === 'ready' && candidates.length === 0 && <div className="p-4 border-t border-gray-100 dark:border-dark-border flex justify-end"><button ref={scanBack} type="button" onClick={onClose} className="ww-studio-primary min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Back to chapter</button></div>}
                {!successMessage && candidates.length > 0 && (
                    <div className="p-4 border-t border-gray-100 dark:border-dark-border bg-gray-50 dark:bg-dark-surface-alt flex justify-end gap-3">
                        <button 
                            onClick={onClose} 
                            disabled={isProcessing}
                            className="px-4 py-2 font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-dark-surface transition-colors rounded-lg text-sm"
                        >
                            Skip
                        </button>
                        <button 
                            ref={addButton}
                            onClick={handleApplyAll}
                            aria-describedby={error ? errorId : undefined}
                            disabled={status !== 'ready' || selected.length === 0}
                            aria-disabled={isProcessing || undefined}
                            aria-busy={isProcessing || undefined}
                            className="px-6 py-2 bg-accent hover:bg-accent-light text-white font-semibold rounded-lg text-sm shadow-md transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed aria-disabled:cursor-wait aria-disabled:opacity-70"
                        >
                            {isProcessing ? 'Adding…' : 'Add characters'}
                            {!isProcessing && <SparklesIcon className="w-4 h-4" />}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};
