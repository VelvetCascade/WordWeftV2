import React, { useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep authored table semantics, with a visible and keyboard-accessible
 * horizontal scroll affordance only when the reading viewport clips columns. */
export function ReaderTable({ children, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
    const tableRef = useRef<HTMLTableElement>(null);
    const hintId = useId();
    const tableId = useId();
    const controlledId = props.id || tableId;
    const [scrollable, setScrollable] = useState(false);
    const [caption, setCaption] = useState('');

    useLayoutEffect(() => {
        const table = tableRef.current;
        if (!table) return;
        const measure = () => {
            setCaption(table.caption?.textContent?.trim() || '');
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

    const jumpToColumns = (end: boolean) => (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const table = tableRef.current;
        if (!table) return;
        const direction = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
        table.scrollTo({ left: end ? table.scrollWidth * direction : 0, behavior: 'instant' });
        if (event.detail === 0 && document.activeElement === event.currentTarget) table.focus({ preventScroll: true });
    };

    const describedBy = [props['aria-describedby'], scrollable ? hintId : null].filter(Boolean).join(' ') || undefined;
    return <>
        {scrollable && <p id={hintId} className="reader-table-scroll-hint">Scroll sideways to see all columns.</p>}
        {scrollable && <div role="group" aria-label={caption ? `Jump within table: ${caption}` : 'Jump within this table'} className="flex flex-wrap gap-x-3">
            <button type="button" aria-controls={controlledId} onClick={jumpToColumns(false)} className="min-h-11 rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">First columns</button>
            <button type="button" aria-controls={controlledId} onClick={jumpToColumns(true)} className="min-h-11 rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Last columns</button>
        </div>}
        <table {...props} id={controlledId} ref={tableRef} data-reader-scroll-table={scrollable || undefined} tabIndex={scrollable ? 0 : props.tabIndex} aria-describedby={describedBy}>
            {children}
        </table>
    </>;
}
