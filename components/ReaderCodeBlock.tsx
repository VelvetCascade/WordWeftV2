import { revealReaderBlock } from '../utils/revealReaderBlock';
import React, { useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep the author's line breaks, but make clipped code discoverable and reachable. */
export function ReaderCodeBlock({ children, className, tabIndex, style, lineKind = 'code', ...props }: React.HTMLAttributes<HTMLPreElement> & { lineKind?: 'code' | 'text' }) {
    const blockRef = useRef<HTMLPreElement>(null);
    const wrapToggle = useRef<HTMLButtonElement>(null);
    const jumpControls = useRef<HTMLDivElement>(null);
    const applyingWrap = useRef(false);
    const unwrappedPosition = useRef(0);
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
            const active = document.activeElement;
            if (!canScroll && !wrapped && !applyingWrap.current
                && (wrapToggle.current === active || jumpControls.current?.contains(active))) block.focus({ preventScroll: true });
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
        revealReaderBlock(block);
    };
    const describedBy = [props['aria-describedby'], scrollable ? hintId : null].filter(Boolean).join(' ') || undefined;
    return <>
        {scrollable && <p id={hintId} className="reader-table-scroll-hint">Scroll sideways to see the rest of the {lineKind}. With the {lineKind} focused, Home and End jump to either edge.</p>}
        {scrollable && !wrapped && <div ref={jumpControls} className="flex flex-wrap gap-x-3" role="group" aria-label={`Jump within ${lineKind}`}>
            {[false, true].map(end => <button key={String(end)} type="button" className="min-h-11 px-2 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2" aria-controls={blockId} onClick={goToCodeEdge(end)}>{`${end ? 'End' : 'Start'} of ${lineKind} lines`}</button>)}
        </div>}
        {(scrollable || wrapped) && <button ref={wrapToggle} type="button" aria-pressed={wrapped} aria-describedby={wrapped ? wrapNoteId : undefined} aria-controls={blockId}
            className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2"
            onClick={event => {
                event.stopPropagation();
                const control = event.currentTarget;
                const keyboard = event.detail === 0 && document.activeElement === control;
                applyingWrap.current = true;
                const next = !wrapped;
                if (next && blockRef.current) unwrappedPosition.current = blockRef.current.scrollLeft;
                setWrapped(next);
                requestAnimationFrame(() => {
                    applyingWrap.current = false;
                    const block = blockRef.current;
                    if (!block?.isConnected) return;
                    if (!next) block.scrollTo({ left: unwrappedPosition.current, behavior: 'instant' });
                    const nextControl = wrapToggle.current;
                    if (keyboard && document.activeElement === document.body) {
                        (nextControl ?? block).focus({ preventScroll: true });
                    }
                    if (nextControl) revealReaderBlock(block, nextControl);
                    else if (keyboard && document.activeElement === block) revealReaderBlock(block);
                });
            }}>
            {wrapped && <span className="mr-1 font-bold" aria-hidden="true">✓</span>}Wrap long {lineKind} lines
        </button>}
        {wrapped && <p id={wrapNoteId} className="reader-table-scroll-hint [@media(max-height:420px)]:sr-only">Wrapped for reading only. The original line breaks are unchanged.</p>}
        <pre {...props} data-reader-line-kind={lineKind} dir={props.dir ?? (lineKind === 'code' ? 'ltr' : undefined)} id={blockId} ref={blockRef} tabIndex={scrollable ? 0 : tabIndex ?? -1} aria-describedby={describedBy} onFocus={event => {
            props.onFocus?.(event);
            if (!scrollable || event.target !== event.currentTarget || !event.currentTarget.matches(':focus-visible')) return;
            const block = event.currentTarget;
            requestAnimationFrame(() => {
                if (document.activeElement === block) revealReaderBlock(block);
            });
        }} onKeyDown={event => {
            props.onKeyDown?.(event);
            if (!scrollable || wrapped || event.defaultPrevented || event.target !== event.currentTarget || event.nativeEvent.isComposing
                || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                || (event.key !== 'Home' && event.key !== 'End')) return;
            event.preventDefault();
            const block = event.currentTarget;
            const direction = getComputedStyle(block).direction === 'rtl' ? -1 : 1;
            block.scrollTo({ left: event.key === 'End' ? block.scrollWidth * direction : 0, behavior: 'instant' });
        }}
            style={wrapped ? { ...style, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } : style}
            className={`${className || ''} ${wrapped ? '[@media(max-height:420px)]:!mt-0 [@media(max-height:420px)]:!pt-[10px]' : ''} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]`}>
            {children}
        </pre>
    </>;
}
