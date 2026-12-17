
import React, { useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import { useDialog } from '../hooks/useDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { revealPlanningFieldFeedback } from '../utils/planningTools';

export type ModalMode = 'detail' | 'exit' | 'power_user';

export interface ModalConfig {
    mode: ModalMode;
    feedbackType: string;
    title: string;
    subtitle?: string;
}

interface Props {
    config: ModalConfig | null;
    onSubmit: (feedbackType: string, data: { shortResponse?: string; longResponse?: string }) => Promise<boolean>;
    onDismiss: () => void;
    onOpenFullForm: () => void;
}

export const FeedbackModal: React.FC<Props> = ({ config, onSubmit, onDismiss, onOpenFullForm }) => {
    const [text, setText] = useState('');
    const feedbackInputId = useId();
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitted, setSubmitted] = useState(false);
    const [sendError, setSendError] = useState('');
    const [deliveryUnconfirmed, setDeliveryUnconfirmed] = useState(false);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const feedbackDraft = useRef<HTMLTextAreaElement>(null);
    const dismissIfIdle = () => {
        if (isSubmitting) return;
        if (!submitted && text.trim()) setConfirmDiscard(true);
        else onDismiss();
    };
    const keepEditing = () => {
        setConfirmDiscard(false);
        requestAnimationFrame(() => feedbackDraft.current?.focus());
    };
    const dialogRef = useDialog(Boolean(config), dismissIfIdle, !isSubmitting);
    const submitButton = useRef<HTMLButtonElement>(null);
    const errorId = `${feedbackInputId}-send-error`;
    useLayoutEffect(() => {
        const pane = dialogRef.current;
        if (sendError && !isSubmitting && pane && submitButton.current) {
            revealPlanningFieldFeedback(submitButton.current, errorId, { element: pane });
        }
    }, [dialogRef, errorId, isSubmitting, sendError]);
    const activeConfig = useRef(config);
    const pendingConfig = useRef<ModalConfig | null>(null);
    const confirmationText = useRef<HTMLParagraphElement>(null);
    activeConfig.current = config;

    useEffect(() => {
        setText('');
        setSendError('');
        setConfirmDiscard(false);
        setDeliveryUnconfirmed(false);
        setSubmitted(false);
        setIsSubmitting(false);
    }, [config]);

    useEffect(() => {
        if (submitted && !isSubmitting) confirmationText.current?.focus();
    }, [submitted, isSubmitting]);

    if (!config) return null;

    const handleSubmit = async () => {
        if (pendingConfig.current === config || (!text.trim() && config.mode !== 'power_user')) return;
        pendingConfig.current = config;
        setSendError('');
        setIsSubmitting(true);
        const data = config.mode === 'exit' ? { shortResponse: text } : { longResponse: text };
        try {
            const confirmed = await onSubmit(config.feedbackType, data);
            if (activeConfig.current !== config) return;
            if (!confirmed) {
                setDeliveryUnconfirmed(true);
                setSendError('WordWeft didn’t confirm your feedback. Your text is still here.');
                return;
            }
            setSubmitted(true);
        } catch {
            if (activeConfig.current === config) {
                setDeliveryUnconfirmed(true);
                setSendError('WordWeft didn’t confirm your feedback. Your text is still here.');
            }
        } finally {
            if (pendingConfig.current === config) pendingConfig.current = null;
            if (activeConfig.current === config) setIsSubmitting(false);
        }
    };

    const handleOpenFull = () => {
        onDismiss();
        onOpenFullForm();
    };

    return <>
        <div className="ww-feedback-modal fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4" role="dialog" aria-modal="true" aria-label={config.title}>
            {/* Backdrop */}
            <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={dismissIfIdle} />

            {/* Modal */}
            <div ref={dialogRef} tabIndex={-1} className="ww-feedback-modal-card relative bg-white dark:bg-dark-surface border border-gray-200 dark:border-dark-border rounded-2xl shadow-2xl w-full max-w-md overflow-y-auto">
                {/* Header */}
                <div className="px-6 pt-6 pb-2 flex items-start justify-between max-[200px]:grid max-[200px]:gap-2 max-[200px]:px-2 max-[200px]:pt-2 max-[200px]:[overflow-wrap:anywhere]">
                    <div>
                        <h3 className="font-sans text-lg font-bold text-text-rich dark:text-dark-text-rich">
                            {config.title}
                        </h3>
                        {config.subtitle && (
                            <p className="text-sm text-text-body dark:text-dark-text-body mt-1">{config.subtitle}</p>
                        )}
                    </div>
                    <button
                        onClick={dismissIfIdle}
                        disabled={isSubmitting}
                        className="text-text-body hover:text-text-rich dark:text-dark-text-body dark:hover:text-dark-text-rich transition-colors inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md p-1 focus-visible:outline focus-visible:outline-2 max-[200px]:order-first max-[200px]:justify-self-end"
                        aria-label="Close"
                    >
                        <svg className="w-5 h-5" viewBox="0 0 12 12" fill="none">
                            <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                        </svg>
                    </button>
                </div>

                {/* Body */}
                <div className="px-6 pb-6 max-[200px]:px-2 max-[200px]:[overflow-wrap:anywhere]">
                    {submitted ? (
                        <div className="text-center py-6">
                            <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-green-50 dark:bg-green-900/20 flex items-center justify-center">
                                <svg className="w-6 h-6 text-green-600 dark:text-green-400" viewBox="0 0 24 24" fill="none">
                                    <path d="M5 13L9 17L19 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                            </div>
                            <p ref={confirmationText} tabIndex={-1} className="text-sm text-text-body dark:text-dark-text-body focus-visible:outline focus-visible:outline-2">Thank you for your feedback.</p>
                            <button type="button" onClick={onDismiss} className="mt-4 min-h-11 rounded-xl bg-accent px-5 font-semibold text-white focus-visible:outline focus-visible:outline-2">Done</button>
                        </div>
                    ) : config.mode === 'power_user' ? (
                        <div className="space-y-4 pt-2">
                            <p className="text-sm text-text-body dark:text-dark-text-body leading-relaxed">
                                You've been using WordWeft for a while now. Your perspective is especially valuable to us.
                            </p>
                            <button
                                onClick={handleOpenFull}
                                className="w-full bg-accent text-white font-sans font-semibold py-3 rounded-xl hover:bg-primary transition-all text-sm"
                            >
                                Share detailed feedback
                            </button>
                            <button
                                onClick={onDismiss}
                                className="w-full min-h-11 rounded-lg px-2 py-2 text-sm text-text-body hover:text-text-rich dark:text-dark-text-body dark:hover:text-dark-text-rich transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                Maybe later
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-4 pt-2">
                            <label htmlFor={feedbackInputId} className="block text-sm font-semibold text-text-body dark:text-dark-text-body">Your feedback</label>
                            <textarea
                                id={feedbackInputId}
                                ref={feedbackDraft}
                                dir="auto"
                                value={text}
                                readOnly={isSubmitting}
                                onChange={e => { setText(e.target.value); if (sendError) setSendError(''); }}
                                rows={config.mode === 'exit' ? 3 : 5}
                                placeholder={
                                    config.mode === 'exit'
                                        ? 'Anything frustrating or confusing today?'
                                        : 'Tell us more about your experience...'
                                }
                                className="w-full px-4 py-3 rounded-xl text-sm max-[200px]:px-2 border border-gray-200 dark:border-dark-border bg-white dark:bg-dark-surface-alt text-text-rich dark:text-dark-text-rich focus:ring-2 focus:ring-accent focus:border-accent transition-all resize-none leading-relaxed"
                                data-dialog-focus
                            />
                            {sendError && <p id={errorId} role="alert" className="text-sm text-danger dark:text-red-300">{sendError}</p>}
                            <div className="flex gap-3 max-[200px]:grid max-[200px]:grid-cols-1 max-[200px]:gap-2">
                                <button
                                    onClick={dismissIfIdle}
                                    disabled={isSubmitting}
                                    className="min-h-11 flex-1 py-2.5 rounded-xl text-sm text-gray-500 dark:text-dark-text-body hover:text-gray-700 dark:hover:text-gray-300 border border-gray-200 dark:border-dark-border hover:border-gray-300 transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                                >
                                    Skip
                                </button>
                                <button
                                    ref={submitButton}
                                    aria-describedby={sendError ? errorId : undefined}
                                    onClick={handleSubmit}
                                    disabled={!text.trim()}
                                    aria-disabled={isSubmitting || undefined}
                                    aria-busy={isSubmitting || undefined}
                                    className="min-h-11 flex-1 aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2 bg-accent text-white font-semibold py-2.5 rounded-xl hover:bg-primary transition-all text-sm disabled:bg-gray-300 disabled:text-gray-500"
                                >
                                    {isSubmitting ? 'Sending...' : 'Submit'}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
        <ConfirmDialog isOpen={confirmDiscard} title="Discard your feedback draft?"
            message={deliveryUnconfirmed ? "WordWeft couldn’t confirm delivery. Discarding removes only the draft here." : "Your feedback hasn’t been sent. Keep editing or discard the draft."}
            cancelLabel="Keep editing" confirmLabel="Discard draft" onCancel={keepEditing}
            onConfirm={() => { setConfirmDiscard(false); onDismiss(); }} />
    </>;
};
