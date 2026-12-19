
import React, { useState } from 'react';

interface Props {
    visible: boolean;
    onDismiss: () => void;
}

export const FeedbackBanner: React.FC<Props> = ({ visible, onDismiss }) => {
    const [exiting, setExiting] = useState(false);
    const previousFocus = React.useRef<HTMLElement | null>(null);

    if (!visible && !exiting) return null;

    const handleDismiss = (keyboardTrigger?: HTMLElement) => {
        if (exiting) return;
        const target = keyboardTrigger ? previousFocus.current : null;
        if (target?.isConnected && document.activeElement === keyboardTrigger) target.focus({ preventScroll: true });
        setExiting(true);
        setTimeout(() => {
            setExiting(false);
            onDismiss();
        }, 300);
    };

    return (
        <div
            inert={exiting}
            onFocusCapture={event => {
                if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.contains(event.relatedTarget)) {
                    previousFocus.current = event.relatedTarget;
                }
            }}
            onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                event.stopPropagation();
                handleDismiss(event.target instanceof HTMLElement ? event.target : undefined);
            }}
            className={`ww-feedback-banner fixed bottom-0 left-0 right-0 z-40 transition-all duration-300 ease-out
                ${visible && !exiting ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-full'}`}
        >
            <div className="bg-white dark:bg-dark-surface border-t border-gray-200 dark:border-dark-border shadow-lg">
                <div className="container mx-auto px-6 py-3.5 flex items-center justify-between gap-4">
                    <p className="text-sm text-text-body dark:text-dark-text-body">
                        You're using an early version of WordWeft
                        <span className="hidden sm:inline"> — help us improve</span>
                    </p>
                    <div className="flex items-center gap-3 flex-shrink-0">
                        <a
                            href="/feedback"
                            onClick={() => handleDismiss()}
                            className="inline-flex min-h-11 items-center rounded-md text-accent dark:text-dark-text-rich font-semibold text-sm hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        >
                            Share feedback
                        </a>
                        <button
                            onClick={event => handleDismiss(event.detail === 0 ? event.currentTarget : undefined)}
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text-body hover:text-text-rich dark:text-dark-text-body dark:hover:text-dark-text-rich transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            aria-label="Dismiss"
                        >
                            <svg className="w-4 h-4" viewBox="0 0 12 12" fill="none">
                                <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                            </svg>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
