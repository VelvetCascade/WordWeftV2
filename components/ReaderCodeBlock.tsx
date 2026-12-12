import React, { useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep the author's line breaks, but make clipped code discoverable and reachable. */
export function ReaderCodeBlock({ children, className, tabIndex, style, ...props }: React.HTMLAttributes<HTMLPreElement>) {
    const blockRef = useRef<HTMLPreElement>(null);
    const wrapToggle = useRef<HTMLButtonElement>(null);
    const hintId = useId();
    const wrapNoteId = useId();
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
    const goToCodeEdge = (end: boolean) => (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const block = blockRef.current;
        if (!block) return;
        const direction = getComputedStyle(block).direction === 'rtl' ? -1 : 1;
        if (event.detail === 0 && document.activeElement === event.currentTarget) block.focus({ preventScroll: true });
        block.scrollTo({ left: end ? block.scrollWidth * direction : 0, behavior: 'instant' });
        const reader = block.closest('.reader-experience');
        const header = reader?.querySelector('.reader-header');
        const dock = reader?.querySelector('.reader-dock');
        const visible = (element: Element | null | undefined): element is Element => !!element
            && getComputedStyle(element).visibility === 'visible'
            && !!element.getClientRects().length;
        const top = Math.max(0, visible(header) ? header.getBoundingClientRect().bottom : 0) + 8;
        const bottom = Math.min(window.innerHeight, visible(dock) ? dock.getBoundingClientRect().top : window.innerHeight);
        const bounds = block.getBoundingClientRect();
        if (bounds.top < top || bounds.top + Math.min(bounds.height, 48) > bottom) {
            window.scrollBy({ top: bounds.top - top, behavior: 'instant' });
        }
    };
    const describedBy = [props['aria-describedby'], scrollable ? hintId : null].filter(Boolean).join(' ') || undefined;
    return <>
        {scrollable && <p id={hintId} className="reader-table-scroll-hint">Scroll sideways to see the rest of the code.</p>}
        {scrollable && !wrapped && <div className="flex flex-wrap gap-x-3" role="group" aria-label="Jump within code">
            {[false, true].map(end => <button key={String(end)} type="button" className="min-h-11 px-2 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2" aria-controls={blockId} onClick={goToCodeEdge(end)}>{end ? 'End of code lines' : 'Start of code lines'}</button>)}
        </div>}
        {(scrollable || wrapped) && <button ref={wrapToggle} type="button" aria-pressed={wrapped} aria-describedby={wrapped ? wrapNoteId : undefined} aria-controls={blockId}
            className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
            onClick={event => { event.stopPropagation(); setWrapped(value => !value); }}>
            {wrapped && <span className="mr-1 font-bold" aria-hidden="true">✓</span>}Wrap long code lines
        </button>}
        {wrapped && <p id={wrapNoteId} className="reader-table-scroll-hint">Wrapped for reading only. The original line breaks are unchanged.</p>}
        <pre {...props} dir={props.dir ?? 'ltr'} id={blockId} ref={blockRef} tabIndex={scrollable ? 0 : tabIndex ?? -1} aria-describedby={describedBy}
            style={wrapped ? { ...style, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } : style}
            className={`${className || ''} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]`}>
            {children}
        </pre>
    </>;
}
