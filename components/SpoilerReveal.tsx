import React, { useId, useState } from 'react';

/**
 * Interactive spoiler reveal component for preview & reader views.
 * Text starts blurred/hidden; clicking reveals it with a smooth animation.
 * Can click again to re-hide.
 */
export const SpoilerReveal: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [revealed, setRevealed] = useState(false);
    const spoilerTextId = useId();

    const toggle = () => setRevealed(current => !current);

    return (
        <span
            className={`spoiler-text${revealed ? ' revealed' : ''}`}
            data-revealed={revealed ? 'true' : 'false'}
            onClick={(e) => {
                const action = e.target instanceof Element ? e.target.closest('a[href], button, input, select, textarea, [role="button"], [tabindex]') : null;
                if (action && action !== e.currentTarget) return;
                e.stopPropagation();
                toggle();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    e.stopPropagation();
                    toggle();
                }
            }}
            aria-pressed={revealed}
            aria-label={revealed ? 'Hide spoiler' : 'Reveal spoiler'}
            aria-describedby={revealed ? spoilerTextId : undefined}
            title={revealed ? 'Hide spoiler' : 'Reveal spoiler'}
        >
            <span id={spoilerTextId} inert={!revealed || undefined} aria-hidden={!revealed || undefined}>{children}</span>

        </span>
    );
};
