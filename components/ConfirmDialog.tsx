import React, { useEffect, useId, useRef } from 'react';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';

interface ConfirmDialogProps {
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    processingLabel?: string;
    isProcessing?: boolean;
    tone?: 'danger' | 'warning' | 'primary';
    error?: string;
    onCancel: () => void;
    onConfirm: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
    isOpen,
    title,
    message,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    processingLabel = 'Working…',
    isProcessing = false,
    tone = 'danger',
    error,
    onCancel,
    onConfirm,
}) => {
    const dialogRef = useDialog(isOpen, onCancel, !isProcessing);
    const present = usePresence(isOpen);
    const dialogId = useId();
    const titleId = `${dialogId}-confirm-title`;
    const messageId = `${dialogId}-confirm-message`;
    const errorRef = useRef<HTMLParagraphElement>(null);
    const keyboardAttempt = useRef<{ button: HTMLButtonElement; sawPendingState: boolean } | null>(null);
    useEffect(() => {
        if (!isOpen) { keyboardAttempt.current = null; return; }
        const attempt = keyboardAttempt.current;
        if (!attempt) return;
        if (isProcessing) { attempt.sawPendingState = true; return; }
        if (!attempt.sawPendingState) return;
        keyboardAttempt.current = null;
        if (error && (document.activeElement === document.body || document.activeElement === attempt.button)) {
            errorRef.current?.focus();
        }
    }, [isOpen, isProcessing, error]);

    if (!present) return null;

    return (
        <div
            className="ww-presence fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined}
            onClick={(event) => { if (event.target === event.currentTarget && !isProcessing) onCancel(); }}
        >
            <div
                ref={dialogRef}
                tabIndex={-1}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={messageId}
                className="ww-confirm-dialog w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl dark:border-dark-border dark:bg-dark-surface [@media(max-height:360px)]:p-4"
            >
                <h2 id={titleId} tabIndex={-1} data-dialog-focus-if-clipped className="font-sans text-xl font-bold text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{title}</h2>
                <p id={messageId} className="confirm-dialog-message mt-3 [overflow-wrap:anywhere] leading-relaxed text-text-body dark:text-dark-text-body">{message}</p>
                {error && <p ref={errorRef} role="alert" dir="auto" tabIndex={-1} className="mt-3 text-start [overflow-wrap:anywhere] text-sm text-danger dark:text-red-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{error}</p>}
                {isProcessing && <p role="status" className="mt-3 text-sm text-text-body dark:text-dark-text-body">Waiting for WordWeft to confirm this action.</p>}
                <div className="mt-6 flex flex-col gap-3 min-[480px]:flex-row min-[480px]:justify-end [@media(max-height:360px)]:mt-4">
                    <button
                        data-dialog-focus
                        type="button"
                        onClick={onCancel}
                        disabled={isProcessing}
                        className="rounded-xl px-5 py-2.5 font-semibold text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50 dark:text-gray-200 dark:hover:bg-dark-surface-alt"
                    >
                        {cancelLabel}
                    </button>
                    <button
                        type="button"
                        onClick={event => {
                            if (isProcessing) return;
                            keyboardAttempt.current = event.detail === 0 && document.activeElement === event.currentTarget
                                ? { button: event.currentTarget, sawPendingState: false } : null;
                            onConfirm(event);
                        }}
                        aria-disabled={isProcessing || undefined}
                        aria-busy={isProcessing}
                        className={`rounded-xl px-5 py-2.5 font-semibold text-white transition-colors aria-disabled:cursor-wait aria-disabled:opacity-70 ${tone === 'danger' ? 'bg-danger hover:bg-danger/85' : tone === 'primary' ? 'bg-[#344e83] hover:bg-[#2a416f]' : 'bg-amber-800 hover:bg-amber-900'}`}
                    >
                        {isProcessing ? processingLabel : confirmLabel}
                    </button>
                </div>
            </div>
        </div>
    );
};
