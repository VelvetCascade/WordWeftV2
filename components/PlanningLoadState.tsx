import React, { useId, useLayoutEffect, useRef, useState } from 'react';

export const PlanningLoadState: React.FC<{ loading: boolean; error: string; label: string; retry: () => void; retryLabel?: string }> = ({ loading, error, label, retry, retryLabel = 'Try again' }) => {
    const errorId = useId();
    const status = useRef<HTMLParagraphElement>(null);
    const retryButton = useRef<HTMLButtonElement>(null);
    const attempt = useRef<{ keyboard: boolean; started: boolean; previousError: string } | null>(null);
    const focusOnRecovery = useRef(false);
    const revealRetryOnFailure = useRef(false);
    const [phase, setPhase] = useState<'idle' | 'retrying' | 'recovered'>('idle');

    useLayoutEffect(() => {
        const pending = attempt.current;
        if (!pending) {
            if (phase === 'recovered' && (loading || error)) setPhase('idle');
            return;
        }
        if (loading) {
            pending.started = true;
            return;
        }
        if (!pending.started && error === pending.previousError) return;
        attempt.current = null;
        const keyboardStillOnRetry = pending.keyboard && document.activeElement === retryButton.current;
        focusOnRecovery.current = !error && keyboardStillOnRetry;
        revealRetryOnFailure.current = !!error && keyboardStillOnRetry;
        setPhase(error ? 'idle' : 'recovered');
    }, [error, loading, phase]);

    useLayoutEffect(() => {
        if (phase !== 'recovered' || !focusOnRecovery.current) return;
        focusOnRecovery.current = false;
        status.current?.focus({ preventScroll: true });
        status.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [phase]);

    useLayoutEffect(() => {
        if (phase !== 'idle' || !revealRetryOnFailure.current) return;
        revealRetryOnFailure.current = false;
        const target = retryButton.current;
        if (!target || document.activeElement !== target) return;
        const bounds = target.getBoundingClientRect();
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [phase]);

    const retrying = phase === 'retrying';
    const completed = phase === 'recovered' && !loading && !error;
    return <>
        {(loading || retrying || completed) && <p key="load-status" ref={status} tabIndex={-1} role="status" className="ww-planning-load focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            {completed ? `${label.charAt(0).toLocaleUpperCase()}${label.slice(1)} loaded.` : `Loading ${label}…`}
        </p>}
        {(error || retrying) && <div key="retry-actions" role={retrying ? undefined : 'alert'} className="ww-studio-alert ww-planning-load">
            {error && !retrying && <p id={errorId} dir="auto" className="[overflow-wrap:anywhere]">{error}</p>}
            <button ref={retryButton} type="button" className="min-h-11 focus-visible:outline focus-visible:outline-2" aria-describedby={error && !retrying ? errorId : undefined}
                aria-disabled={retrying || undefined} aria-busy={retrying || undefined} onClick={event => {
                    if (loading || attempt.current) return;
                    attempt.current = { keyboard: event.detail === 0, started: false, previousError: error };
                    setPhase('retrying');
                    retry();
                }}>{retrying ? 'Trying again…' : retryLabel}</button>
        </div>}
    </>;
};
