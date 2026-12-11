import React, { useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep the author's line breaks, but make clipped code discoverable and reachable. */
export function ReaderCodeBlock({ children, className, tabIndex, style, ...props }: React.HTMLAttributes<HTMLPreElement>) {
    const blockRef = useRef<HTMLPreElement>(null);
    const wrapToggle = useRef<HTMLButtonElement>(null);
    const hintId = useId();
    const codeId = useId();
    const blockId = props.id || codeId;
    const [wrapped, setWrapped] = useState(false);
    const [scrollable, setScrollable] = useState(false);
    useLayoutEffect(() => {
        const block = blockRef.current;
        if (!block) return;
        const measure = () => {
            const overflow = getComputedStyle(block).overflowX;
            const canScroll = (overflow === 'auto' || overflow === 'scroll') && block.scrollWidth > block.clientWidth + 1;
            if (!canScroll && !wrapped && wrapToggle.current === document.activeElement) block.focus({ preventScroll: true });
            setScrollable(canScroll);
        };
        const size = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        size?.observe(block);
        window.addEventListener('resize', measure);
        document.fonts?.addEventListener('loadingdone', measure);
        measure();
        return () => {
            size?.disconnect();
            window.removeEventListener('resize', measure);
            document.fonts?.removeEventListener('loadingdone', measure);
        };
    }, [wrapped]);
    const describedBy = [props['aria-describedby'], scrollable ? hintId : null].filter(Boolean).join(' ') || undefined;
    return <>
        {scrollable && <p id={hintId} className="reader-table-scroll-hint">Scroll sideways to see the rest of the code.</p>}
        {(scrollable || wrapped) && <button ref={wrapToggle} type="button" aria-pressed={wrapped} aria-controls={blockId}
            className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
            onClick={event => { event.stopPropagation(); setWrapped(value => !value); }}>
            {wrapped && <span className="mr-1 font-bold" aria-hidden="true">✓</span>}Wrap long code lines
        </button>}
        <pre {...props} dir={props.dir ?? 'ltr'} id={blockId} ref={blockRef} tabIndex={scrollable ? 0 : tabIndex ?? -1} aria-describedby={describedBy}
            style={wrapped ? { ...style, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } : style}
            className={`${className || ''} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]`}>
            {children}
        </pre>
    </>;
}
