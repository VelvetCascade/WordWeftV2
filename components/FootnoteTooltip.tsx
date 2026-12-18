import React, { useState, useRef, useEffect, useId } from 'react';
import { autoUpdate, computePosition, flip, hide, offset, shift, size } from '@floating-ui/dom';

/** A reader note anchored to its marker and kept inside the reading surface. */
export const FootnoteTooltip: React.FC<{ index: number; note: string; markerId?: string }> = ({ index, note, markerId }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
    const markerRef = useRef<HTMLSpanElement>(null);
    const popupRef = useRef<HTMLSpanElement>(null);
    const popupId = useId();
    const bodyId = useId();
    const scrollHintId = useId();
    const [canScroll, setCanScroll] = useState(false);
    const [scrollHeaderWithNote, setScrollHeaderWithNote] = useState(false);
    const popupHeaderRef = useRef<HTMLSpanElement>(null);
    const popupBodyRef = useRef<HTMLSpanElement>(null);
    const displayIndex = index.toLocaleString();
    const focusNoteOnOpen = useRef(false);

    useEffect(() => {
        if (!isOpen || !markerRef.current || !popupRef.current) return;
        const marker = markerRef.current;
        const popup = popupRef.current;
        const reader = marker.closest('.reader-experience.reader-v2');
        const inScrollingTable = !!marker.closest('table[data-reader-scroll-table]');
        const dialog = marker.closest('[role="dialog"][aria-modal="true"]');
        const readerViewportNote = !!reader && !dialog;
        const strategy = inScrollingTable || readerViewportNote ? 'fixed' : 'absolute';
        if (strategy === 'fixed') popup.style.position = 'fixed';
        const dock = reader?.querySelector<HTMLElement>('.reader-dock');
        const header = reader?.querySelector<HTMLElement>('.reader-header');
        let disposed = false;
        const update = () => {
            // The fixed Reader controls are not part of the browser clipping
            // rectangle. Reserve their space when they are actually on screen.
            const dockStyle = dock && getComputedStyle(dock);
            const headerStyle = header && getComputedStyle(header);
            const roomBelow = dock && dock.offsetHeight > 0 && dockStyle?.visibility === 'visible' && dock.classList.contains('reader-dock-visible')
                ? dock.offsetHeight + (Number.parseFloat(dockStyle?.bottom || '0') || 0) + 8
                : 0;
            const roomAbove = header && header.offsetHeight > 0 && headerStyle?.visibility === 'visible'
                ? header.offsetHeight + (Number.parseFloat(headerStyle?.top || '0') || 0) + 8
                : 0;
            const padding = { top: Math.max(12, roomAbove), right: 12, bottom: Math.max(12, roomBelow), left: 12 };
            const markerBounds = marker.getBoundingClientRect();
            const view = window.visualViewport;
            const viewport = { x: view?.offsetLeft ?? 0, y: view?.offsetTop ?? 0,
                width: view?.width ?? window.innerWidth, height: view?.height ?? window.innerHeight };
            const preferredGap = 10;
            const aboveMarker = markerBounds.top - viewport.y - padding.top - preferredGap;
            const belowMarker = viewport.y + viewport.height - padding.bottom - markerBounds.bottom - preferredGap;
            // When neither side has room for the header and a few lines, let
            // the note extend past its marker without covering Reader controls.
            const allowMarkerOverlap = Math.max(aboveMarker, belowMarker) < 124;
            // A scrollable table clips its cells, not the note floating above them.
            const collision = inScrollingTable ? { padding, boundary: dialog ?? [] }
                : readerViewportNote ? { padding, rootBoundary: viewport } : { padding };
            void computePosition(marker, popup, {
                placement: 'bottom',
                strategy,
                middleware: [offset(preferredGap), flip(collision), shift({ ...collision, crossAxis: allowMarkerOverlap }), size({ ...collision, apply({ availableWidth, availableHeight, elements }) {
                    const width = readerViewportNote ? Math.min(availableWidth, viewport.width - padding.left - padding.right) : availableWidth;
                    const height = readerViewportNote ? Math.min(availableHeight, viewport.height - padding.top - padding.bottom) : availableHeight;
                    Object.assign(elements.floating.style, { maxWidth: `${Math.max(0, width)}px`, maxHeight: `${Math.max(0, height)}px` });
                } }), hide({ padding: inScrollingTable ? 0 : padding })],
            }).then(({ x, y, middlewareData }) => {
                if (disposed) return;
                if (middlewareData.hide?.referenceHidden) {
                    if (!dialog && reader && marker.contains(document.activeElement)) {
                        // Pointer opening leaves focus on the marker; keyboard opening moves it into the note.
                        // Neither should leave focus at that old position after the note scrolls away.
                        const top = viewport.y + padding.top + 12;
                        const bottom = viewport.y + viewport.height - padding.bottom;
                        let visible: HTMLElement | undefined;
                        let partial: HTMLElement | undefined;
                        for (const block of reader.querySelectorAll<HTMLElement>('.reader-copy .reader-comment-block')) {
                            const bounds = block.getBoundingClientRect();
                            const overlap = Math.min(bounds.bottom, bottom) - Math.max(bounds.top, top);
                            if (bounds.height <= 0 || overlap < Math.min(24, bounds.height)
                                || block.closest('details:not([open])') || getComputedStyle(block).visibility !== 'visible') continue;
                            if (bounds.top >= top && bounds.bottom <= bottom) {
                                visible = block;
                                break;
                            }
                            partial ??= block;
                        }
                        // A long paragraph can span the entire window.
                        visible ??= partial;
                        if (visible) {
                            if (!visible.hasAttribute('tabindex')) visible.tabIndex = -1;
                            visible.focus({ preventScroll: true });
                        }
                    }
                    setIsOpen(false);
                    return;
                }
                if (!inScrollingTable) {
                    setPosition({ left: x, top: y });
                    return;
                }
                // Size containment on a table can offset a fixed descendant.
                // Clamp the actual popup box, not just its local coordinates.
                popup.style.left = `${x}px`;
                const bounds = popup.getBoundingClientRect();
                const surface = dialog?.getBoundingClientRect();
                const left = Math.max(0, surface?.left ?? 0) + padding.left;
                const right = Math.min(window.innerWidth, surface?.right ?? window.innerWidth) - padding.right;
                const visibleLeft = Math.max(left, Math.min(bounds.left, right - bounds.width));
                const correctedLeft = x + visibleLeft - bounds.left;
                popup.style.left = `${correctedLeft}px`;
                setPosition({ left: correctedLeft, top: y });
            });
        };
        const stopUpdating = autoUpdate(marker, popup, update);
        const readerChromeObserver = reader && (dock || header) ? new MutationObserver(update) : null;
        if (reader && readerChromeObserver) {
            const observeClass = (element: Element) => readerChromeObserver.observe(element, { attributes: true, attributeFilter: ['class'] });
            observeClass(reader);
            if (dock) observeClass(dock);
            if (header) observeClass(header);
        }
        // Dismiss without a full-screen shield: the same tap can activate the
        // control outside the note, including the preview's Close button.
        const outside = (event: PointerEvent | FocusEvent) => {
            if (event.target instanceof Node && !marker.contains(event.target)) setIsOpen(false);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const focusedDialog = event.target instanceof Element ? event.target.closest('[role="dialog"][aria-modal="true"]') : null;
            if (focusedDialog && focusedDialog !== marker.closest('[role="dialog"][aria-modal="true"]')) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            setIsOpen(false);
            marker.querySelector<HTMLElement>('.footnote-marker')?.focus({ preventScroll: true });
        };
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('focusin', outside, true);
        document.addEventListener('keydown', escape, true);
        return () => {
            disposed = true;
            stopUpdating();
            readerChromeObserver?.disconnect();
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('focusin', outside, true);
            document.removeEventListener('keydown', escape, true);
        };
    }, [isOpen]);

    useEffect(() => {
        const popup = popupRef.current;
        if (!isOpen || !position || !popup || !focusNoteOnOpen.current) return;
        focusNoteOnOpen.current = false;
        if (document.activeElement === markerRef.current?.querySelector('.footnote-marker')) {
            popup.dataset.keyboardEntry = 'true';
            popup.focus({ preventScroll: true });
        }
    }, [isOpen, position]);

    useEffect(() => {
        const popup = popupRef.current;
        const header = popupHeaderRef.current;
        const body = popupBodyRef.current;
        if (!isOpen || !popup || !header || !body) return;
        const measure = () => {
            // Exclude the hint itself so adding it cannot create a false overflow.
            const overflowing = popup.clientHeight > 0 && header.offsetHeight + body.offsetHeight > popup.clientHeight + 1;
            setCanScroll(overflowing);
            const line = Number.parseFloat(getComputedStyle(body).lineHeight) || body.offsetHeight;
            // If the pinned header would cover even a full line, let it scroll with the note.
            setScrollHeaderWithNote(overflowing && popup.clientHeight - header.offsetHeight < line + 8);
        };
        measure();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        observer?.observe(popup);
        observer?.observe(header);
        observer?.observe(body);
        return () => observer?.disconnect();
    }, [isOpen]);

    const toggle = (fromKeyboard: boolean) => {
        focusNoteOnOpen.current = fromKeyboard && !isOpen;
        setCanScroll(false);
        setScrollHeaderWithNote(false);
        setPosition(null);
        setIsOpen(open => !open);
    };
    return (
        <span className="footnote-wrapper" ref={markerRef}>
            <button
                type="button"
                id={markerId || undefined}
                className={`footnote-marker${isOpen ? ' active' : ''}`}
                onClick={event => { event.stopPropagation(); toggle(event.detail === 0); }}
                aria-label={`Footnote ${displayIndex}`}
                aria-expanded={isOpen}
                aria-controls={isOpen ? popupId : undefined}
            >{displayIndex}</button>
            {isOpen && (
                <span ref={popupRef} id={popupId} tabIndex={-1} onBlur={event => { delete event.currentTarget.dataset.keyboardEntry; }} role="note" aria-label={`Footnote ${displayIndex}`} aria-describedby={canScroll ? `${scrollHintId} ${bodyId}` : bodyId} className="footnote-popup"
                    style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}
                    onClick={event => event.stopPropagation()}>
                    <span ref={popupHeaderRef} className="footnote-popup-header" style={scrollHeaderWithNote ? { position: 'static' } : undefined}>
                        <span className="footnote-popup-badge">Note {displayIndex}</span>
                        <button type="button" className="footnote-popup-close" onClick={() => { setIsOpen(false); markerRef.current?.querySelector<HTMLElement>('.footnote-marker')?.focus({ preventScroll: true }); }} aria-label="Close footnote">×</button>
                    </span>
                    {canScroll && <span id={scrollHintId} className="block px-4 pt-2 text-xs font-semibold [overflow-wrap:anywhere] text-text-body dark:text-dark-text-body">Scroll to read the rest of this footnote.</span>}
                    <span ref={popupBodyRef} id={bodyId} dir="auto" className="footnote-popup-body text-start [unicode-bidi:plaintext]">{typeof note === 'string' && note.trim() ? note : 'No text was provided for this footnote.'}</span>
                </span>
            )}
        </span>
    );
};
