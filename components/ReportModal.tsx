import React, { useEffect, useRef, useState } from 'react';
import type { ReportCategory, ReportTargetType } from '../types';
import { XMarkIcon, CheckCircleIcon } from './icons/Icons';
import * as api from '../api/client';
import { useDialog } from '../hooks/useDialog';

const REPORT_NOTE_LIMIT = 1500;

const CATEGORIES: { value: ReportCategory; label: string; help: string }[] = [
    { value: 'SPAM', label: 'Spam or scam', help: 'Repeated promotion, fraud, or deceptive links.' },
    { value: 'HARASSMENT', label: 'Harassment', help: 'Targeted abuse, threats, or unwanted contact.' },
    { value: 'PLAGIARISM', label: 'Plagiarism', help: 'Copied writing presented as original.' },
    { value: 'COPYRIGHT', label: 'Copyright violation', help: 'Unauthorized use of protected work.' },
    { value: 'SEXUAL_CONTENT', label: 'Undisclosed sexual content', help: 'Sexual material without appropriate rating or warnings.' },
    { value: 'VIOLENCE', label: 'Graphic violence', help: 'Graphic harm without appropriate rating or warnings.' },
    { value: 'HATE_SPEECH', label: 'Hate speech', help: 'Attacks based on a protected characteristic.' },
    { value: 'MISINFORMATION', label: 'Dangerous misinformation', help: 'Material likely to cause real-world harm.' },
    { value: 'OTHER', label: 'Something else', help: 'A policy concern not covered above.' },
];

export const reportCategoryLabel = (value: unknown) => typeof value === 'string'
    ? CATEGORIES.find(category => category.value === value.trim().toUpperCase())?.label
    : undefined;

export const ReportModal: React.FC<{ isOpen: boolean; onClose: () => void; targetType: ReportTargetType; targetId: string; targetTitle: string; targetLabel?: string; targetExcerpt?: string }> = ({ isOpen, onClose, targetType, targetId, targetTitle, targetLabel, targetExcerpt }) => {
    const [category, setCategory] = useState<ReportCategory | ''>('');
    const [description, setDescription] = useState('');
    const [pasteWarning, setPasteWarning] = useState('');
    const pasteWarningId = React.useId();
    const pasteWarningRef = useRef<HTMLElement>(null);
    const noteLimitId = React.useId();
    const reportErrorId = React.useId();
    const contextLabelId = React.useId();
    const contextOptionalId = React.useId();
    const reasonPrefix = React.useId();
    const noteAtLimit = description.length >= REPORT_NOTE_LIMIT;
    const [error, setError] = useState('');
    const [ticket, setTicket] = useState('');
    const lockedDetailsId = React.useId();
    const [receiptUnconfirmed, setReceiptUnconfirmed] = useState(false);
    const [copyStatus, setCopyStatus] = useState('');
    const [copyingReference, setCopyingReference] = useState(false);
    const copyingReferenceToken = useRef<symbol | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const submittingGuard = useRef(false);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const keepEditingRef = useRef<HTMLButtonElement>(null);
    const noteRef = useRef<HTMLTextAreaElement>(null);
    const returnToDraft = useRef(false);
    const returnToReason = useRef(false);
    const closeOrKeepDraft = () => {
        if (submitting) return;
        if (confirmDiscard) {
            returnToDraft.current = true;
            setConfirmDiscard(false);
        } else if (!ticket && (category || description.trim())) {
            const activeField = document.activeElement;
            returnToReason.current = !!category && (Boolean(reasonsRef.current?.contains(activeField)) || (!description && activeField !== noteRef.current));
            setConfirmDiscard(true);
        } else {
            onClose();
        }
    };
    const dialogRef = useDialog(isOpen, closeOrKeepDraft, !submitting);
    useEffect(() => {
        if (!isOpen) return;
        if (confirmDiscard) {
            if (dialogRef.current) dialogRef.current.scrollTop = 0;
            keepEditingRef.current?.focus();
        }
        else if (returnToDraft.current) {
            returnToDraft.current = false;
            const reason = returnToReason.current
                ? reasonsRef.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')
                : null;
            (reason || noteRef.current)?.focus();
        }
    }, [confirmDiscard, dialogRef, isOpen]);
    const successHeadingRef = useRef<HTMLHeadingElement>(null);
    const ticketRef = useRef<HTMLElement>(null);
    const reasonsRef = useRef<HTMLFieldSetElement>(null);
    const errorRef = useRef<HTMLParagraphElement>(null);
    const keyboardSubmit = useRef(false);
    useEffect(() => {
        if (!isOpen || submitting || !error || !keyboardSubmit.current) return;
        keyboardSubmit.current = false;
        if (document.activeElement === document.body || dialogRef.current?.contains(document.activeElement)) {
            errorRef.current?.focus();
        }
    }, [dialogRef, error, isOpen, submitting]);
    useEffect(() => {
        if (!isOpen || !ticket) return;
        if (dialogRef.current) dialogRef.current.scrollTop = 0;
        successHeadingRef.current?.focus({ preventScroll: true });
    }, [dialogRef, isOpen, ticket]);
    React.useLayoutEffect(() => {
        const reference = ticketRef.current;
        if (isOpen && copyStatus && reference && document.activeElement === reference) {
            // The clipboard fallback selects text; in a short receipt that
            // text must also be visible to the reader doing the manual copy.
            reference.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
    }, [copyStatus, isOpen]);

    useEffect(() => { if (isOpen) { setCategory(''); setDescription(''); setPasteWarning(''); setError(''); setTicket(''); setReceiptUnconfirmed(false); setCopyStatus(''); setCopyingReference(false); copyingReferenceToken.current = null; setConfirmDiscard(false); returnToDraft.current = false; } }, [isOpen, targetId]);
    if (!isOpen) return null;

    const copyTicket = async (source: HTMLButtonElement) => {
        if (copyingReferenceToken.current) return;
        const token = Symbol();
        copyingReferenceToken.current = token;
        setCopyingReference(true);
        setCopyStatus('Copying reference…');
        const reference = ticketRef.current;
        const stillShowingTicket = () => copyingReferenceToken.current === token && !!reference?.isConnected && reference === ticketRef.current && reference.textContent === ticket;
        try {
            await navigator.clipboard.writeText(ticket);
            if (stillShowingTicket()) setCopyStatus('Reference copied.');
        } catch {
            if (!stillShowingTicket()) return;
            const selection = window.getSelection();
            const focused = document.activeElement;
            if (reference && selection && (focused === source || focused === successHeadingRef.current || focused === document.body)) {
                reference.focus({ preventScroll: true });
                const range = document.createRange();
                range.selectNodeContents(reference);
                selection.removeAllRanges();
                selection.addRange(range);
                setCopyStatus('Reference selected. Use your keyboard or copy menu to copy it.');
            } else {
                setCopyStatus('Couldn’t copy automatically. Select the reference to copy it.');
            }
        } finally {
            if (copyingReferenceToken.current === token) {
                copyingReferenceToken.current = null;
                if (reference?.isConnected) setCopyingReference(false);
            }
        }
    };

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!category || submittingGuard.current || receiptUnconfirmed) return;
        submittingGuard.current = true;
        setSubmitting(true); setError('');
        try {
            const report = await api.submitReport({ targetType, targetId, category, description: description.trim() });
            const reference = typeof report?.ticketNumber === 'string' ? report.ticketNumber.trim() : '';
            const status: unknown = report?.status;
            const explicitlyFailed = typeof status === 'string' && /^(?:FAILED|ERROR)$/i.test(status.trim());
            if (!reference || explicitlyFailed) {
                setReceiptUnconfirmed(true);
                setError(explicitlyFailed ? 'WordWeft didn’t confirm that the report was received. Your note is still here.' : 'WordWeft didn’t confirm a report reference. Your note is still here.');
            } else setTicket(reference);
        } catch (err: any) {
            setError(err.message || 'Could not submit this report.');
        } finally { submittingGuard.current = false; setSubmitting(false); }
    };

    return (
        <div className="report-modal-backdrop" onMouseDown={e => e.target === e.currentTarget && !submitting && closeOrKeepDraft()}>
            <section className={`report-modal${confirmDiscard ? ' report-modal-discard' : ''}`} ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="report-title">
                {!confirmDiscard && <div className="report-modal-dismiss"><button type="button" className="report-modal-close max-[640px]:min-h-11 max-[640px]:min-w-11 focus-visible:outline focus-visible:outline-2" disabled={submitting} onClick={closeOrKeepDraft} aria-label="Close report form"><XMarkIcon className="w-5 h-5" /></button></div>}
                {confirmDiscard ? <div>
                    <p className="report-eyebrow">{receiptUnconfirmed ? 'Receipt not confirmed' : 'Unsent report'}</p>
                    <h2 id="report-title">Discard this report draft?</h2>
                    {receiptUnconfirmed && <p>Discarding only clears this draft. It won’t withdraw a report WordWeft may already have received.</p>}
                    <p>{category && description.trim() ? 'Your chosen reason and notes will be lost.'
                        : category ? 'Your chosen reason will be lost.' : 'Your notes will be lost.'}</p>
                    <div className="report-actions">
                        <button type="button" className="primary" ref={keepEditingRef} onClick={closeOrKeepDraft}>Keep editing</button>
                        <button type="button" onClick={onClose}>Discard draft</button>
                    </div>
                </div> : ticket ? <div className="report-success">
                    <CheckCircleIcon className="w-12 h-12" />
                    <p className="report-eyebrow">Report received</p><h2 id="report-title" ref={successHeadingRef} tabIndex={-1}>Thank you for speaking up.</h2>
                    <p>Our moderation queue now has your report. Keep this reference in case you need to follow up.</p>
                    <p className="[overflow-wrap:anywhere]">Reported {targetLabel ? <><bdi dir="auto">{targetLabel}</bdi>: </> : 'item: '}<bdi dir="auto">{targetTitle}</bdi></p>
                    <strong ref={ticketRef} tabIndex={-1} className="max-w-full min-w-0 select-text [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{ticket}</strong>
                    <p role="status">{copyStatus}</p>
                    <div className="report-actions flex-wrap justify-center gap-2">
                        <button type="button" aria-busy={copyingReference || undefined} aria-disabled={copyingReference || undefined} onClick={event => void copyTicket(event.currentTarget)}>Copy reference</button>
                        <button type="button" className="primary" onClick={onClose}>Done</button>
                    </div>
                </div> : <form onSubmit={submit}>
                    <p className="report-eyebrow">Private report</p><h2 id="report-title" tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Tell us what’s wrong.</h2>
                    <p className="report-target [overflow-wrap:anywhere]">Reporting: <strong>{targetLabel && `${targetLabel}: `}<bdi dir="auto">{targetTitle}</bdi></strong></p>
                    {targetExcerpt && <blockquote aria-label="Reported comment excerpt" dir="auto" className="my-2 border-s-2 border-accent ps-3 text-start text-sm [overflow-wrap:anywhere] [unicode-bidi:plaintext]">“{targetExcerpt}”</blockquote>}
                    {receiptUnconfirmed && <p id={lockedDetailsId} className="report-privacy">The attempted reason and note are kept here for follow-up. You can copy the note, but these details can’t be edited here while receipt is unconfirmed.</p>}
                    <fieldset ref={reasonsRef} aria-describedby={receiptUnconfirmed ? lockedDetailsId : undefined} aria-busy={submitting || undefined} disabled={submitting || receiptUnconfirmed} onFocus={event => {
                        const reason = event.target;
                        if (!(reason instanceof HTMLInputElement) || reason.type !== 'radio' || !reason.matches(':focus-visible')) return;
                        requestAnimationFrame(() => {
                            if (document.activeElement !== reason) return;
                            reason.closest('label')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
                        });
                    }}><legend>Choose the closest reason</legend><div className="report-reasons">
                        {CATEGORIES.map(item => <label key={item.value} className={category === item.value ? 'selected' : ''}>
                            <input type="radio" name="report-category" aria-labelledby={`${reasonPrefix}-${item.value}-label`} aria-describedby={`${reasonPrefix}-${item.value}-help`} value={item.value} checked={category === item.value} onChange={() => { setCategory(item.value); if (!receiptUnconfirmed) setError(''); }} />
                            <span><strong id={`${reasonPrefix}-${item.value}-label`}>{item.label}</strong>{category === item.value && <span aria-hidden="true" className="ml-2 text-xs font-semibold">Selected</span>}<small id={`${reasonPrefix}-${item.value}-help`}>{item.help}</small></span>
                        </label>)}
                    </div></fieldset>
                    <label className="report-notes"><span><span id={contextLabelId}>Additional context</span> <small id={contextOptionalId}>Optional</small></span><textarea dir="auto" aria-labelledby={contextLabelId} ref={noteRef} disabled={submitting} readOnly={receiptUnconfirmed} maxLength={REPORT_NOTE_LIMIT} rows={4} value={description} aria-describedby={`${contextOptionalId} ${noteLimitId}${pasteWarning ? ` ${pasteWarningId}` : ""}${receiptUnconfirmed ? ` ${lockedDetailsId}` : ""}`} onChange={e => { setDescription(e.target.value); setPasteWarning(''); if (!receiptUnconfirmed) setError(''); }} onKeyDown={event => {
                        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (!pasteWarning && !event.repeat)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat) setPasteWarning('');
                    }} onPaste={event => {
                        if (receiptUnconfirmed) return;
                        const field = event.currentTarget;
                        const incoming = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
                        const selected = field.selectionEnd - field.selectionStart;
                        const excess = field.value.length - selected + incoming.length - REPORT_NOTE_LIMIT;
                        if (incoming && excess > 0) {
                            event.preventDefault();
                            setPasteWarning(`Nothing was pasted. Shorten what you copied by at least ${excess.toLocaleString()} ${excess === 1 ? 'character' : 'characters'}, then try again. Your note is unchanged.`);
                            requestAnimationFrame(() => {
                                if (field.isConnected && document.activeElement === field) {
                                    pasteWarningRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                                }
                            });
                        }
                    }} placeholder="Share links, chapter details, or context that will help a moderator review this." /><small id={noteLimitId}>{description.length.toLocaleString()} of {REPORT_NOTE_LIMIT.toLocaleString()} characters</small>{noteAtLimit && <small role="status" className="block font-semibold">Note limit reached. Remove text to add more.</small>}{pasteWarning && <small ref={pasteWarningRef} id={pasteWarningId} role="status" className="report-error !mt-2 !text-start !text-[0.8rem] font-semibold !leading-relaxed !text-[var(--ww-ink)]">{pasteWarning}</small>}</label>
                    <p className="report-privacy">Your identity is not shared with the reported user. Deliberately false or abusive reports may lead to account action.</p>
                    {error && <p ref={errorRef} dir="auto" className="report-error [overflow-wrap:anywhere]" role="alert" id={reportErrorId} tabIndex={-1}>{error}</p>}
                    {receiptUnconfirmed && <a href="/contact" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center font-semibold text-accent underline">Ask support to check the report (opens in a new tab)</a>}
                    {!category && <button type="button" className="min-h-11 text-left text-sm font-semibold text-accent underline" onClick={() => {
                        const firstReason = reasonsRef.current?.querySelector<HTMLInputElement>('input[type="radio"]');
                        firstReason?.focus({ preventScroll: true });
                        firstReason?.scrollIntoView({ block: 'center' });
                    }}>Choose a reason to enable Submit report</button>}
                    {submitting && <p role="status" className="report-privacy">Sending your report…</p>}
                    <div className="report-actions max-[600px]:!flex-col"><button type="button" disabled={submitting} onClick={closeOrKeepDraft}>Cancel</button><button type="submit" aria-describedby={error ? reportErrorId : undefined} className="primary aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2" disabled={!category || receiptUnconfirmed} aria-disabled={submitting || undefined} aria-busy={submitting || undefined} onClick={event => { if (!submittingGuard.current) keyboardSubmit.current = event.detail === 0; }}>{submitting ? 'Sending…' : receiptUnconfirmed ? 'Receipt not confirmed' : error ? 'Retry report' : 'Submit report'}</button></div>
                </form>}
            </section>
        </div>
    );
};
