import React, { useState, useEffect, useRef } from 'react';
import { Character } from '../types';
import { XMarkIcon, ChevronLeftIcon, ChevronRightIcon, CheckCircleIcon } from './icons/Icons';
import * as api from '../api/client';
import { ImageUpload } from './ImageUpload';
import { useDialog } from '../hooks/useDialog';

interface PublishCharacterReviewModalProps {
    isOpen: boolean;
    characters: Character[];
    onClose: () => void;
    onPublish: () => void;
}

export const PublishCharacterReviewModal: React.FC<PublishCharacterReviewModalProps> = ({
    isOpen, characters, onClose, onPublish
}) => {
    const [currentIndex, setCurrentIndex] = useState(0);
    const characterHeading = useRef<HTMLHeadingElement>(null);
    const moveToCharacter = useRef<'keyboard' | 'pointer' | null>(null);
    React.useLayoutEffect(() => {
        const input = moveToCharacter.current;
        if (!input) return;
        moveToCharacter.current = null;
        if (input === 'keyboard') characterHeading.current?.focus({ preventScroll: true });
        characterHeading.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [currentIndex]);
    const [drafts, setDrafts] = useState<Record<string, Partial<Character>>>({});
    const [isSaving, setIsSaving] = useState(false);
    const [portraitUploading, setPortraitUploading] = useState(false);
    const [error, setError] = useState('');
    const reviewActions = useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        if (error) reviewActions.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }, [error]);
    const confirmedDrafts = useRef(new Map<string, Partial<Character>>());
    const busy = isSaving || portraitUploading;
    const dialogRef = useDialog(isOpen && characters.length > 0, onClose, !busy);

    // Initialize drafts when characters change
    useEffect(() => {
        if (isOpen && characters.length > 0) {
            setError('');
            confirmedDrafts.current.clear();
            setCurrentIndex(0);
            const initialDrafts: Record<string, Partial<Character>> = {};
            characters.forEach(char => {
                initialDrafts[char.id] = {
                    role: char.role || 'Secondary',
                    description: char.description || '',
                    goal: char.goal || '',
                    imageUrl: char.imageUrl || '',
                    imageFileId: char.imageFileId || ''
                };
            });
            setDrafts(initialDrafts);
        }
    }, [isOpen, characters]);

    if (!isOpen || characters.length === 0) return null;

    const currentCharacter = characters[currentIndex];
    const currentDraft = drafts[currentCharacter.id] || {};

    const handleUpdateField = (field: keyof Character, value: any) => {
        setDrafts(prev => ({
            ...prev,
            [currentCharacter.id]: {
                ...prev[currentCharacter.id],
                [field]: value
            }
        }));
    };

    const handleNext = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!busy && currentIndex < characters.length - 1) {
            moveToCharacter.current = event.detail === 0 ? 'keyboard' : 'pointer';
            setCurrentIndex(currentIndex + 1);
        }
    };

    const handlePrev = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!busy && currentIndex > 0) {
            moveToCharacter.current = event.detail === 0 ? 'keyboard' : 'pointer';
            setCurrentIndex(currentIndex - 1);
        }
    };

    const handleSkip = () => {
        if (busy) return;
        // Just call publish without saving drafts
        onPublish();
    };

    const handleSaveAndPublish = async () => {
        if (busy) return;
        setIsSaving(true);
        setError('');
        let updating: Character | undefined;
        try {
            for (const char of characters) {
                const draft = drafts[char.id];
                const previous = confirmedDrafts.current.get(char.id);
                if (!draft || (previous && draft.role === previous.role && draft.description === previous.description
                    && draft.goal === previous.goal && draft.imageUrl === previous.imageUrl && draft.imageFileId === previous.imageFileId)) continue;
                updating = char;
                await api.updateCharacter(char.id, { ...char, ...draft });
                confirmedDrafts.current.set(char.id, draft);
            }
            updating = undefined;
            onPublish();
        } catch (error) {
            console.error("Failed to update characters before publish:", error);
            const detail = error instanceof Error ? error.message : 'Please retry.';
            setError(updating
                ? `Could not confirm changes for ${updating.name}. ${detail}${confirmedDrafts.current.size > 0 ? ' Already saved character details won’t be sent again unless you edit them.' : ''}`
                : detail);
        } finally {
            setIsSaving(false);
        }
    };

    const progressPercentage = ((currentIndex + 1) / characters.length) * 100;
    const isLast = currentIndex === characters.length - 1;

    return (
        <div className="ww-editor-character-review-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="publish-character-review-title" tabIndex={-1} className="ww-editor-character-review bg-white dark:bg-dark-surface w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col scale-100 animate-in zoom-in-95 duration-200">
                
                {/* Header */}
                <div className="ww-editor-character-review-header bg-gray-50 dark:bg-dark-surface-alt p-6 border-b border-gray-100 dark:border-dark-border relative">
                    <button 
                        onClick={onClose} 
                        disabled={busy} aria-label="Cancel publishing and close character review"
                        className="absolute top-4 right-4 p-2 rounded-full hover:bg-gray-200 dark:hover:bg-dark-border transition-colors text-gray-500"
                        title="Cancel Publish"
                    >
                        <XMarkIcon className="w-5 h-5" />
                    </button>
                    <h2 id="publish-character-review-title" tabIndex={-1} data-dialog-focus className="text-2xl font-serif font-bold text-gray-800 dark:text-gray-100 focus-visible:outline focus-visible:outline-2">Review your new characters</h2>
                </div>

                <div role="region" aria-label="Character review details" tabIndex={0} className="ww-editor-character-review-body flex-1 overflow-y-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2">
                    <div className="ww-editor-character-review-context bg-gray-50 dark:bg-dark-surface-alt px-6 py-4">
                    <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">Before publishing, add a few quick details for the characters you just introduced.</p>
                    
                    {/* Progress Bar */}
                    <div className="w-full bg-gray-200 dark:bg-dark-border h-1.5 rounded-full mt-4 overflow-hidden">
                        <div className="bg-accent h-full transition-all duration-300" style={{ width: `${progressPercentage}%` }}></div>
                    </div>
                    <div className="text-xs text-right mt-1 text-gray-500 dark:text-dark-text-body font-medium">Character {currentIndex + 1} of {characters.length}</div>
                    </div>
                    <div className="p-6 md:p-8">
                    <div className="flex flex-col md:flex-row gap-8">
                        {/* Avatar Column */}
                        <div className="flex flex-col items-center gap-2">
                            <ImageUpload
                                value={currentDraft.imageUrl}
                                onChange={(url, fileId) => {
                                    handleUpdateField('imageUrl', url);
                                    handleUpdateField('imageFileId', fileId);
                                }}
                                aspectRatio={1}
                                cropShape="circle"
                                disabled={isSaving}
                                onBusyChange={setPortraitUploading}
                                label="Portrait (Optional)"
                                fallbackUrl="https://upload.wikimedia.org/wikipedia/commons/8/89/Portrait_Placeholder.png"
                            />
                        </div>

                        {/* Details Column */}
                        <div className="flex-1 flex flex-col gap-5">
                            <div>
                                <h3 ref={characterHeading} tabIndex={-1} dir="auto" className="text-3xl font-serif font-bold text-gray-900 dark:text-white capitalize [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{currentCharacter.name}</h3>
                            </div>

                            {/* Role Input */}
                            <div className="flex flex-col gap-2">
                                <div className="flex justify-between items-end">
                                    <label htmlFor="publish-character-role" className="text-sm font-semibold text-gray-700 dark:text-gray-300">Role</label>
                                    <span className="text-xs text-text-body dark:text-gray-400">{(currentDraft.role || '').length}/50</span>
                                </div>
                                <input
                                    id="publish-character-role" disabled={isSaving}
                                    type="text"
                                    maxLength={50}
                                    value={currentDraft.role || ''}
                                    onChange={(e) => handleUpdateField('role', e.target.value)}
                                    placeholder="e.g. Antagonist, Primary, Mentor..."
                                    className="w-full bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-lg p-3 text-sm focus:ring-2 focus:ring-accent focus:border-accent outline-none"
                                />
                            </div>

                            {/* Bio */}
                            <div className="flex flex-col gap-2">
                                <div className="flex justify-between items-end">
                                    <label htmlFor="publish-character-bio" className="text-sm font-semibold text-gray-700 dark:text-gray-300">Short Bio</label>
                                    <span className="text-xs text-text-body dark:text-gray-400">{(currentDraft.description || '').length}/500</span>
                                </div>
                                <textarea
                                    id="publish-character-bio" disabled={isSaving}
                                    maxLength={500}
                                    value={currentDraft.description || ''}
                                    onChange={(e) => handleUpdateField('description', e.target.value)}
                                    placeholder="Who are they? e.g. A rogue wizard from the eastern mountains..."
                                    className="w-full bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-lg p-3 text-sm focus:ring-2 focus:ring-accent focus:border-accent outline-none min-h-[80px]"
                                />
                            </div>

                            {/* Goal */}
                            <div className="flex flex-col gap-2">
                                <div className="flex justify-between items-end">
                                    <label htmlFor="publish-character-goal" className="text-sm font-semibold text-gray-700 dark:text-gray-300">Goal / Motivation</label>
                                    <span className="text-xs text-text-body dark:text-gray-400">{(currentDraft.goal || '').length}/200</span>
                                </div>
                                <input
                                    id="publish-character-goal" disabled={isSaving}
                                    type="text"
                                    maxLength={200}
                                    value={currentDraft.goal || ''}
                                    onChange={(e) => handleUpdateField('goal', e.target.value)}
                                    placeholder="What do they want?"
                                    className="w-full bg-gray-50 dark:bg-dark-surface-alt border border-gray-200 dark:border-dark-border rounded-lg p-3 text-sm focus:ring-2 focus:ring-accent focus:border-accent outline-none"
                                />
                            </div>
                        </div>
                    </div>
                    </div>

                {/* Footer Controls */}
                {portraitUploading && <p role="status" className="px-6 pb-2 text-sm font-semibold">Wait for the portrait upload before continuing.</p>}
                <div ref={reviewActions} className="ww-editor-character-review-footer p-4 md:p-6 border-t border-gray-100 dark:border-dark-border bg-white dark:bg-dark-surface flex items-center justify-between">
                    {error && <p id="publish-character-review-error" className="ww-editor-review-error !mb-0 basis-full [overflow-wrap:anywhere]" role="alert">{error} The chapter hasn’t been published. Retry when you’re ready.</p>}
                    <button 
                        onClick={handleSkip} 
                        disabled={busy}
                        className="text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 font-medium transition-colors"
                    >
                        Skip & Publish
                    </button>

                    <div className="flex gap-3 items-center">
                        {characters.length > 1 && (
                            <>
                                <button
                                    onClick={handlePrev}
                                    disabled={currentIndex === 0 || busy} aria-label="Previous character"
                                    className="p-2 border border-gray-200 dark:border-dark-border disabled:opacity-50 rounded-lg hover:bg-gray-50 dark:hover:bg-dark-surface-alt transition-colors"
                                >
                                    <ChevronLeftIcon className="w-5 h-5 text-gray-600 dark:text-gray-300" />
                                </button>
                                
                                {!isLast ? (
                                    <button
                                        onClick={handleNext}
                                        disabled={busy}
                                        className="px-5 py-2 bg-accent text-white font-medium rounded-lg hover:bg-primary transition-colors flex items-center gap-2"
                                    >
                                        Next Character <ChevronRightIcon className="w-4 h-4" />
                                    </button>
                                ) : null}
                            </>
                        )}
                        
                        {isLast && (
                            <button
                                onClick={handleSaveAndPublish}
                                aria-disabled={busy || undefined}
                                aria-busy={isSaving || undefined}
                                aria-describedby={error ? 'publish-character-review-error' : undefined}
                                className="px-6 py-2 bg-accent text-white font-medium rounded-lg hover:bg-primary transition-all flex items-center gap-2 aria-disabled:opacity-50 shadow-md"
                            >
                                {isSaving ? 'Processing...' : 'Finish & Publish'}
                                {!isSaving && <CheckCircleIcon className="w-5 h-5" />}
                            </button>
                        )}
                    </div>
                </div>
                </div>

            </div>
        </div>
    );
};
