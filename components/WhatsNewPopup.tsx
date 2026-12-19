import React, { useState, useEffect } from 'react';
import { isNavigationLocked, navigatePath, restoreLockedNavigation } from '../utils/navigation';
import { canOfferOptionalPrompt } from '../utils/onboarding';
import { readOptionalValue, writeOptionalValue } from '../utils/optionalStorage';

export const WhatsNewPopup: React.FC = () => {
    const priorNoticeFocus = React.useRef<HTMLElement | null>(null);
    const [isVisible, setIsVisible] = useState(false);
    const [hasDismissed, setHasDismissed] = useState(false);

    useEffect(() => {
        // We only trigger when auth is valid, as the parent controls mounting this.
        // Ensure we run on client safely
        const hasSeenPopup = readOptionalValue('hasSeenWhatsNewPopup_v1');

        if (!hasSeenPopup) {
            // Delay before popping up to allow the user entry context
            let timer: number;
            const showWhenReady = () => {
                if (!canOfferOptionalPrompt()) { timer = window.setTimeout(showWhenReady, 450); return; }
                setIsVisible(true);
            };
            timer = window.setTimeout(showWhenReady, 1500);
            return () => clearTimeout(timer);
        } else {
            setHasDismissed(true);
        }
    }, []);

    const handleDismiss = (restoreKeyboardFocus = false) => {
        setIsVisible(false);
        writeOptionalValue('hasSeenWhatsNewPopup_v1', 'true');
        setHasDismissed(true);
        const target = priorNoticeFocus.current;
        if (restoreKeyboardFocus && target?.isConnected) target.focus({ preventScroll: true });
    };

    const handleDiscover = (event: React.MouseEvent<HTMLAnchorElement>) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        if (isNavigationLocked()) { restoreLockedNavigation(); return; }
        handleDismiss();
        navigatePath('/features');
    };

    if (hasDismissed || !isVisible) return null;

    return (
        <div className="fixed bottom-4 right-4 min-[901px]:bottom-6 md:right-6 max-[900px]:bottom-[calc(76px_+_env(safe-area-inset-bottom,0px))] z-[60] animate-fade-in [@media(max-height:210px)]:hidden">
            <div role="region" aria-labelledby="whats-new-title" onFocusCapture={event => {
                if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.contains(event.relatedTarget)) priorNoticeFocus.current = event.relatedTarget;
            }} onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                event.stopPropagation();
                handleDismiss(true);
            }} className="ww-whats-new-notice bg-surface dark:bg-dark-surface border border-gray-200/80 dark:border-dark-border shadow-xl rounded-2xl p-5 w-[calc(100vw-2rem)] sm:w-88 md:w-96 relative max-h-[calc(100dvh-2rem)] max-[900px]:max-h-[calc(100dvh_-_160px_-_env(safe-area-inset-bottom,0px)_-_env(safe-area-inset-top,0px))] overflow-y-auto overflow-x-hidden overscroll-contain group max-[260px]:px-3 max-[260px]:pb-3 max-[260px]:pt-14">
                {/* Decorative corner element */}
                <div className="absolute top-0 right-0 -mt-10 -mr-10 w-32 h-32 bg-accent/15 rounded-full blur-2xl max-[260px]:hidden"></div>

                {/* Dismiss trigger */}
                <button
                    onClick={event => handleDismiss(event.detail === 0)}
                    className="absolute top-3 right-3 z-20 text-text-body dark:text-gray-400 hover:text-text-body dark:hover:text-dark-text-body transition-colors inline-flex size-11 items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-dark-surface-alt focus:outline-none focus:ring-2 focus:ring-accent"
                    aria-label="Dismiss whats new popup"
                >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>

                <div className="flex items-start space-x-4 relative z-10 max-[260px]:space-x-0">
                    <div className="bg-gradient-to-br from-accent/20 to-accent/5 text-accent p-2.5 rounded-xl shrink-0 mt-0.5 shadow-sm border border-accent/10 max-[260px]:hidden">
                        {/* Sparkle Icon */}
                        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                        </svg>
                    </div>
                    <div className="min-w-0 flex-1 pr-7 [overflow-wrap:anywhere] max-[260px]:pr-0">
                        <h4 className="font-sans font-bold text-text-rich dark:text-dark-text-rich text-lg mb-1.5 align-middle">
                            <span id="whats-new-title">New writing tools</span>
                        </h4>
                        <p className="text-sm text-text-body dark:text-dark-text-body mb-5 leading-relaxed">
                            Review the latest updates to planning, drafting, and publishing on WordWeft.
                        </p>
                        <div className="flex space-x-3">
                            <a href="/features"
                                onClick={handleDiscover}
                                className="flex min-h-11 flex-1 items-center justify-center text-center bg-accent/90 text-white font-sans font-medium text-sm py-2 px-4 max-[260px]:px-2 rounded-lg hover:bg-accent transition-all active:scale-[0.98] shadow-sm hover:shadow"
                            >
                                View updates
                            </a>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};
