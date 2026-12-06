import React, { useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep authored table semantics, with a visible and keyboard-accessible
 * horizontal scroll affordance only when the reading viewport clips columns. */
export function ReaderTable({ children, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
    const tableRef = useRef<HTMLTableElement>(null);
    const hintId = useId();
    const [scrollable, setScrollable] = useState(false);

    useLayoutEffect(() => {
        const table = tableRef.current;
        if (!table) return;
        const measure = () => {
            const overflow = getComputedStyle(table).overflowX;
            setScrollable((overflow === 'auto' || overflow === 'scroll') && table.scrollWidth > table.clientWidth + 1);
        };
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        resize?.observe(table);
        if (table.rows[0]) resize?.observe(table.rows[0]);
        table.addEventListener('load', measure, true);
        document.fonts?.addEventListener('loadingdone', measure);
        window.addEventListener('resize', measure);
        measure();
        return () => {
            resize?.disconnect();
            table.removeEventListener('load', measure, true);
            document.fonts?.removeEventListener('loadingdone', measure);
            window.removeEventListener('resize', measure);
        };
    }, []);

    const describedBy = [props['aria-describedby'], scrollable ? hintId : null].filter(Boolean).join(' ') || undefined;
    return <>
        {scrollable && <p id={hintId} className="reader-table-scroll-hint">Scroll sideways to see all columns.</p>}
        <table {...props} ref={tableRef} data-reader-scroll-table={scrollable || undefined} tabIndex={scrollable ? 0 : props.tabIndex} aria-describedby={describedBy}>
            {children}
        </table>
    </>;
}
