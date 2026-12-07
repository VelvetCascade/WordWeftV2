import React, { useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep the author's line breaks, but make clipped code discoverable and reachable. */
export function ReaderCodeBlock({ children, className, tabIndex, ...props }: React.HTMLAttributes<HTMLPreElement>) {
    const blockRef = useRef<HTMLPreElement>(null);
    const hintId = useId();
    const [scrollable, setScrollable] = useState(false);
    useLayoutEffect(() => {
        const block = blockRef.current;
        if (!block) return;
        const measure = () => {
            const overflow = getComputedStyle(block).overflowX;
            setScrollable((overflow === 'auto' || overflow === 'scroll') && block.scrollWidth > block.clientWidth + 1);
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
    }, []);
    const describedBy = [props['aria-describedby'], scrollable ? hintId : null].filter(Boolean).join(' ') || undefined;
    return <>
        {scrollable && <p id={hintId} className="reader-table-scroll-hint">Scroll sideways to see the rest of the code.</p>}
        <pre {...props} ref={blockRef} tabIndex={scrollable ? 0 : tabIndex} aria-describedby={describedBy}
            className={`${className || ''}${scrollable ? ' focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]' : ''}`}>
            {children}
        </pre>
    </>;
}
