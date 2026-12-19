
import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface ToastConfig {
    message: string;
    feedbackType: string;
    buttons: { label: string; value: number }[];
}

interface Props {
    config: ToastConfig | null;
    onRespond: (feedbackType: string, rating: number) => void;
    onDismiss: () => void;
}

export const FeedbackToast: React.FC<Props> = ({ config, onRespond, onDismiss }) => {
    const [visible, setVisible] = useState(false);
    const [exiting, setExiting] = useState(false);
    const [focusWithin, setFocusWithin] = useState(false);
    const [hovered, setHovered] = useState(false);
    const toast = useRef<HTMLDivElement>(null);
    const previousFocus = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (config) {
            const showTimer = setTimeout(() => setVisible(true), 100);
            return () => clearTimeout(showTimer);
        } else {
            setVisible(false);
            setFocusWithin(false);
            setHovered(false);
        }
    }, [config]);

    const handleDismiss = useCallback((restoreFocus = false) => {
        if (exiting) return;
        const returnTo = restoreFocus ? previousFocus.current : null;
        const active = document.activeElement;
        if (returnTo?.isConnected && (active === document.body || toast.current?.contains(active))) {
            returnTo.focus({ preventScroll: true });
        }
        setExiting(true);
        setTimeout(() => {
            setExiting(false);
            setVisible(false);
            onDismiss();
        }, 300);
    }, [exiting, onDismiss]);

    useEffect(() => {
        if (!config || focusWithin || hovered || exiting) return;
        const timer = setTimeout(handleDismiss, 8000);
        return () => clearTimeout(timer);
    }, [config, focusWithin, hovered, exiting, handleDismiss]);

    const handleRespond = (value: number, restoreFocus: boolean) => {
        if (config && !exiting) {
            onRespond(config.feedbackType, value);
            handleDismiss(restoreFocus);
        }
    };

    if (!config || (!visible && !exiting)) return null;

    return (
        <div
            ref={toast}
            inert={exiting}
            onFocusCapture={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    previousFocus.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
                }
                setFocusWithin(true);
            }}
            onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing
                    || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                event.stopPropagation();
                handleDismiss(true);
            }}
            onBlurCapture={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) setFocusWithin(false);
            }}
            onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
            onPointerLeave={event => { if (event.pointerType !== 'touch') setHovered(false); }}
            className={`ww-feedback-toast fixed bottom-6 left-1/2 -translate-x-1/2 z-50 transition-all duration-300 ease-out
                ${visible && !exiting ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'}`}
        >
            <div className="ww-feedback-toast-card bg-white dark:bg-dark-surface border border-gray-200 dark:border-dark-border rounded-2xl shadow-xl px-6 py-4 flex items-center gap-5 max-w-lg max-[200px]:!grid-cols-1 max-[200px]:!p-2 max-[200px]:!gap-2">
                <p className="text-sm text-text-rich dark:text-dark-text-rich font-medium max-[200px]:row-start-2 max-[200px]:[overflow-wrap:anywhere]">
                    {config.message}
                </p>
                <div className="ww-feedback-toast-actions flex gap-2 flex-shrink-0 max-[200px]:!grid-cols-1 max-[200px]:row-start-3">
                    {config.buttons.map(btn => (
                        <button
                            key={btn.value}
                            onClick={event => handleRespond(btn.value, event.detail === 0 && document.activeElement === event.currentTarget)}
                            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-gray-200 dark:border-dark-border text-text-body dark:text-dark-text-body hover:border-accent hover:text-accent hover:bg-accent/5 transition-all max-[760px]:!min-h-11 max-[200px]:!px-1 max-[200px]:[overflow-wrap:anywhere]"
                        >
                            {btn.label}
                        </button>
                    ))}
                </div>
                <button
                    onClick={event => handleDismiss(event.detail === 0)}
                    className="ww-feedback-dismiss inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-text-body hover:text-text-rich dark:text-dark-text-body dark:hover:text-dark-text-rich transition-colors flex-shrink-0 ml-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[200px]:!col-start-1 max-[200px]:justify-self-end max-[200px]:!m-0"
                    aria-label="Dismiss"
                >
                    <svg className="w-4 h-4" viewBox="0 0 12 12" fill="none">
                        <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                </button>
            </div>
        </div>
    );
};
