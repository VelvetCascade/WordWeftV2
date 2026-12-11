import React from 'react';
import type { AgeRating, ContentWarning } from '../types';
import { AgeRatingBadge } from './AgeRatingBadge';
import { useDialog } from '../hooks/useDialog';

const WARNING_LABELS: Record<ContentWarning, string> = {
    VIOLENCE: 'Violence', GORE: 'Graphic injury or gore', STRONG_LANGUAGE: 'Strong language',
    SEXUAL_CONTENT: 'Sexual content', ABUSE: 'Abuse or coercion', SELF_HARM: 'Self-harm',
    SUBSTANCE_USE: 'Substance use', GRIEF: 'Grief or bereavement', DISCRIMINATION: 'Discrimination or hate',
    FLASHING_IMAGES: 'Flashing images', OTHER: 'Other sensitive material',
};

export const warningLabel = (warning: string) => WARNING_LABELS[warning as ContentWarning] || warning.replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase());

export const displayContentWarning = (warning: unknown) =>
    typeof warning === 'string' && Object.hasOwn(WARNING_LABELS, warning) ? warningLabel(warning) : 'Warning details unavailable';

export const ChapterDisclaimerModal: React.FC<{
    isOpen: boolean;
    storyTitle: string;
    chapterTitle: string;
    rating: AgeRating;
    warnings: ContentWarning[];
    storyNote?: string;
    chapterNote?: string;
    onContinue: (withKeyboard: boolean) => void;
    onLeave: () => void;
}> = ({ isOpen, storyTitle, chapterTitle, rating, warnings, storyNote, chapterNote, onContinue, onLeave }) => {
    // The warning can only be left or acknowledged using its explicit actions.
    const dialogRef = useDialog(isOpen, onLeave, false);
    if (!isOpen) return null;
    const story = typeof storyNote === 'string' && storyNote.trim() ? storyNote : null;
    const chapter = typeof chapterNote === 'string' && chapterNote.trim() ? chapterNote : null;
    const distinctNotes = story && chapter && story.trim().normalize('NFC') !== chapter.trim().normalize('NFC');
    const singleNote = chapter || story;
    const warningLabels = [...new Set(warnings.map(displayContentWarning))];
    return (
        <div className="content-disclaimer-backdrop" role="presentation">
            <section className="content-disclaimer-card" ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="content-disclaimer-title" aria-describedby="content-disclaimer-context">
                <div className="content-disclaimer-body">
                    <div className="content-disclaimer-icon" aria-hidden="true">!</div>
                    <AgeRatingBadge rating={rating} />
                    <p className="content-disclaimer-kicker">Before you continue</p>
                    <h2 id="content-disclaimer-title" tabIndex={-1} data-dialog-focus className="focus:outline focus:outline-2 focus:outline-offset-4">This chapter contains sensitive material.</h2>
                    <p id="content-disclaimer-context" className="content-disclaimer-context [overflow-wrap:anywhere]"><strong><bdi dir="auto">{storyTitle}</bdi></strong> · <bdi dir="auto">{chapterTitle}</bdi></p>
                    {warningLabels.length > 0 && <ul id="content-disclaimer-labels" role="list" aria-label="Content warnings" className="content-warning-list m-0 list-none p-0">{warningLabels.map(label => <li key={label} className="min-w-0 max-w-full"><span>{label}</span></li>)}</ul>}
                    {distinctNotes ? <div id="content-disclaimer-notes" className="space-y-3">
                        <div><p className="text-sm font-semibold">Story note</p><blockquote dir="auto">{story}</blockquote></div>
                        <div><p className="text-sm font-semibold">Chapter note</p><blockquote dir="auto">{chapter}</blockquote></div>
                    </div> : singleNote && <div id="content-disclaimer-notes"><p className="text-sm font-semibold">{story && chapter ? "Story and chapter note" : chapter ? "Chapter note" : "Story note"}</p><blockquote dir="auto">{singleNote}</blockquote></div>}
                    <p className="content-disclaimer-help">These labels are supplied by the author to help you make an informed reading choice.</p>
                </div>
                <div className="content-disclaimer-actions">
                    <button type="button" onClick={onLeave}>Leave this chapter</button>
                    <button type="button" className="primary" aria-describedby={[warningLabels.length ? "content-disclaimer-labels" : null, singleNote ? "content-disclaimer-notes" : null].filter(Boolean).join(" ") || undefined} onClick={event => onContinue(event.detail === 0)}>I understand, continue</button>
                </div>
            </section>
        </div>
    );
};
