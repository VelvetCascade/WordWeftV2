import { revealReaderBlock } from '../utils/revealReaderBlock';
import React, { useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep authored table semantics, with a visible and keyboard-accessible
 * horizontal scroll affordance only when the reading viewport clips columns. */
const TablePassageActionsVisible = React.createContext(true);
export function ReaderTablePassageActions({ children }: { children: React.ReactNode }) {
    return React.useContext(TablePassageActionsVisible) ? <>{children}</> : null;
}

export function ReaderTable({ children, hasPassageActions = false, ...props }: React.TableHTMLAttributes<HTMLTableElement> & { hasPassageActions?: boolean }) {
    const tableRef = useRef<HTMLTableElement>(null);
    const columnControls = useRef<HTMLDivElement>(null);
    const hintId = useId();
    const tableId = useId();
    const controlledId = props.id || tableId;
    const [scrollable, setScrollable] = useState(false);
    const [showPassageActions, setShowPassageActions] = useState(false);
    const [caption, setCaption] = useState('');
    const [atStart, setAtStart] = useState(true);
    const [atEnd, setAtEnd] = useState(false);
    const updateEdges = (table: HTMLTableElement) => {
        const offset = Math.abs(table.scrollLeft);
        setAtStart(offset <= 1);
        setAtEnd(table.scrollWidth - table.clientWidth - offset <= 1);
    };

    useLayoutEffect(() => {
        const table = tableRef.current;
        if (!table) return;
        const measure = () => {
            setCaption(table.caption?.textContent?.trim() || '');
            const overflow = getComputedStyle(table).overflowX;
            updateEdges(table);
            const containerWidth = table.parentElement?.clientWidth ?? 0;
            const exceedsReadingColumn = containerWidth > 0 && table.clientWidth > containerWidth + 1;
            const canScroll = exceedsReadingColumn || ((overflow === 'auto' || overflow === 'scroll') && table.scrollWidth > table.clientWidth + 1);
            if (!canScroll && columnControls.current?.contains(document.activeElement)) table.focus({ preventScroll: true });
            setScrollable(canScroll);
        };
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        resize?.observe(table);
        if (table.parentElement) resize?.observe(table.parentElement);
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
        if (!table || (end ? atEnd : atStart)) return;
        const direction = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
        if (event.detail === 0 && document.activeElement === event.currentTarget) table.focus({ preventScroll: true });
        table.scrollTo({ left: end ? table.scrollWidth * direction : 0, behavior: 'instant' });
        updateEdges(table);
        requestAnimationFrame(() => {
            if (table.isConnected) revealReaderBlock(table);
        });
    };

    const stepColumns = (later: boolean) => (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        const table = tableRef.current;
        if (!table || (later ? atEnd : atStart)) return;
        const direction = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
        const keyboard = event.detail === 0 && document.activeElement === event.currentTarget;
        if (keyboard) table.focus({ preventScroll: true });
        table.scrollBy({ left: Math.max(44, table.clientWidth - 32) * direction * (later ? 1 : -1), behavior: 'instant' });
        updateEdges(table);
        requestAnimationFrame(() => {
            if (table.isConnected && (!keyboard || document.activeElement === table)) revealReaderBlock(table);
        });
    };
    const describedBy = [props['aria-describedby'], scrollable ? hintId : null].filter(Boolean).join(' ') || undefined;
    return <>
        {scrollable && <p id={hintId} className="reader-table-scroll-hint">Scroll sideways to see all columns.</p>}
        {/* Keep the status mounted so the first horizontal scroll doesn't move the table down. */}
        {scrollable && <p className="reader-table-scroll-hint" role="status">{atStart ? "Showing the first columns." : atEnd ? "Showing the last columns." : "More columns are available on either side."}</p>}
        {scrollable && <div ref={columnControls} role="group" aria-label={caption ? `Jump within table: ${caption}` : 'Jump within this table'} className="flex flex-wrap gap-x-3">
            <button type="button" aria-controls={controlledId} aria-disabled={atStart} onClick={jumpToColumns(false)} className="aria-disabled:opacity-60 min-h-11 rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">First columns</button>
            <button type="button" aria-controls={controlledId} aria-disabled={atEnd} onClick={jumpToColumns(true)} className="aria-disabled:opacity-60 min-h-11 rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">Last columns</button>
            {[false, true].map(later => <button key={String(later)} type="button" aria-controls={controlledId} aria-disabled={later ? atEnd : atStart} onClick={stepColumns(later)} className="aria-disabled:opacity-60 min-h-11 rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">{later ? 'Later columns' : 'Earlier columns'}</button>)}
        </div>}
        {hasPassageActions && <button type="button" aria-controls={controlledId} aria-expanded={showPassageActions}
            className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
            onClick={event => {
                event.stopPropagation();
                setShowPassageActions(visible => !visible);
            }}>{showPassageActions ? 'Hide table passage actions' : 'Show table passage actions'}</button>}
        <table {...props} id={controlledId} ref={tableRef} data-reader-scroll-table={scrollable || undefined} tabIndex={scrollable ? 0 : props.tabIndex ?? -1} className={`${props.className || ''} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--reader-accent)]`} aria-describedby={describedBy} onFocus={event => {
            props.onFocus?.(event);
            if (!scrollable || event.target !== event.currentTarget || !event.currentTarget.matches(':focus-visible')) return;
            const table = event.currentTarget;
            requestAnimationFrame(() => {
                if (document.activeElement === table) revealReaderBlock(table);
            });
        }} onKeyDown={event => {
            props.onKeyDown?.(event);
            if (!scrollable || event.defaultPrevented || event.target !== event.currentTarget || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== 'Home' && event.key !== 'End')) return;
            event.preventDefault();
            const table = event.currentTarget;
            const direction = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
            table.scrollTo({ left: event.key === 'End' ? table.scrollWidth * direction : 0, behavior: 'instant' });
            updateEdges(table);
        }} onScroll={event => { updateEdges(event.currentTarget); props.onScroll?.(event); }}>
            <TablePassageActionsVisible.Provider value={showPassageActions}>{children}</TablePassageActionsVisible.Provider>
        </table>
    </>;
}
