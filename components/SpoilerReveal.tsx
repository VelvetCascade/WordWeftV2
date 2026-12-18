import React, { useId, useLayoutEffect, useRef, useState } from 'react';

import type { DOMNode } from 'html-react-parser';
import { revealReaderBlock } from '../utils/revealReaderBlock';

/** Link and spoiler marks may be stored in either order. Only invert a link
 * that is entirely concealed; ordinary link text must remain reachable. */
export function soleSpoilerInLink(node: DOMNode) {
    if (node.type !== 'tag' || node.name !== 'a' || !node.attribs.href?.trim()) return;
    const meaningfulChildren = node.children.filter(child => child.type !== 'text' || Boolean(child.data.trim()));
    if (meaningfulChildren.length !== 1) return;
    const child = meaningfulChildren[0] as DOMNode;
    if (child.type !== 'tag' || child.name !== 'span') return;
    return Object.prototype.hasOwnProperty.call(child.attribs, 'data-spoiler')
        || (child.attribs.class || '').split(/\s+/).includes('spoiler-text') ? child : undefined;
}

/**
 * Interactive spoiler reveal component for preview & reader views.
 * Text starts blurred/hidden; clicking reveals it with a smooth animation.
 * Can click again to re-hide.
 */
export const SpoilerReveal: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [revealed, setRevealed] = useState(false);
    const spoilerTextId = useId();

    const spoiler = useRef<HTMLSpanElement>(null);
    const hideButton = useRef<HTMLButtonElement>(null);
    const restoreFocus = useRef(false);

    const change = (next: boolean, moveFocus = false) => {
        restoreFocus.current = moveFocus;
        setRevealed(next);
    };

    useLayoutEffect(() => {
        const control = hideButton.current;
        if (!revealed || !control) return;
        const viewport = window.visualViewport;
        const fitControl = () => {
            control.style.translate = '';
            const bounds = control.getBoundingClientRect();
            const left = (viewport?.offsetLeft ?? 0) + 8;
            const right = left + (viewport?.width ?? window.innerWidth) - 16;
            const shift = bounds.left < left ? left - bounds.left : Math.min(0, right - bounds.right);
            if (shift) control.style.translate = `${shift}px 0`;
        };
        fitControl();
        window.addEventListener('resize', fitControl);
        viewport?.addEventListener('resize', fitControl);
        return () => {
            window.removeEventListener('resize', fitControl);
            viewport?.removeEventListener('resize', fitControl);
        };
    }, [revealed]);

    useLayoutEffect(() => {
        if (!restoreFocus.current) return;
        restoreFocus.current = false;
        const trigger = spoiler.current;
        const hide = hideButton.current;
        const target = revealed ? hide : trigger;
        target?.focus({ preventScroll: true });
        // The Hide control floats above the text, so focus alone does not
        // expose it when the spoiler is just below the pinned Reader header.
        if (revealed && hide?.matches(':focus-visible') && trigger &&
            trigger.closest('.reader-experience, .ww-reading-preview-canvas')) {
            revealReaderBlock(trigger, hide);
        }
    }, [revealed]);

    return (
        <span
            ref={spoiler}
            className={`spoiler-text${revealed ? ' revealed' : ''}`}
            data-revealed={revealed ? 'true' : 'false'}
            onClick={(e) => {
                const action = e.target instanceof Element ? e.target.closest('a[href], button, input, select, textarea, [role="button"], [tabindex]') : null;
                if (action && action !== e.currentTarget) return;
                const selection = revealed ? window.getSelection() : null;
                if (selection && !selection.isCollapsed &&
                    (e.currentTarget.contains(selection.anchorNode) || e.currentTarget.contains(selection.focusNode))) return;
                if (e.currentTarget.closest('a[href]')) e.preventDefault();
                e.stopPropagation();
                change(!revealed, document.activeElement === e.currentTarget);
            }}
            onFocus={event => {
                const trigger = event.currentTarget;
                if (revealed || event.target !== trigger || !trigger.matches(':focus-visible')
                    || !trigger.closest('.reader-experience:not(.ww-reading-preview-canvas)')) return;
                requestAnimationFrame(() => {
                    if (document.activeElement !== trigger || trigger.dataset.revealed !== 'false') return;
                    const reader = trigger.closest('.reader-experience');
                    const dock = reader?.querySelector<HTMLElement>('.reader-dock');
                    const header = reader?.querySelector<HTMLElement>('.reader-header');
                    const visible = (control: HTMLElement | null | undefined) =>
                        !!control?.getClientRects().length && getComputedStyle(control).visibility === 'visible';
                    const dockBox = visible(dock) ? dock?.getBoundingClientRect() : undefined;
                    const headerBox = visible(header) ? header?.getBoundingClientRect() : undefined;
                    // Multiline spoilers have several boxes. Reveal the first
                    // line only, without jumping past a long hidden passage.
                    const line = trigger.getClientRects()[0];
                    if (!line) return;
                    const top = Math.max(window.visualViewport?.offsetTop ?? 0, headerBox?.bottom ?? 0);
                    const dockOverlaps = dockBox && line.right > dockBox.left && line.left < dockBox.right;
                    const bottom = dockOverlaps ? dockBox.top : (window.visualViewport?.height ?? window.innerHeight) + (window.visualViewport?.offsetTop ?? 0);
                    const shift = line.top < top ? line.top - top - 8 : line.bottom > bottom ? line.bottom - bottom + 8 : 0;
                    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                });
            }}
            role={revealed ? undefined : 'button'}
            tabIndex={revealed ? undefined : 0}
            onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                if (revealed && e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    change(false, true);
                    return;
                }
                if (!revealed && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    e.stopPropagation();
                    change(true, true);
                }
            }}
            aria-pressed={revealed ? undefined : false}
            aria-label={revealed ? undefined : 'Reveal spoiler'}
            title={revealed ? 'Hide spoiler' : 'Reveal spoiler'}
        >
            {revealed && <button ref={hideButton} type="button" className="spoiler-hide-control" aria-label="Hide spoiler" aria-pressed="true" aria-controls={spoilerTextId}
                onClick={event => { event.stopPropagation(); change(false, event.detail === 0 || document.activeElement === event.currentTarget); }}>
            </button>}
            <span id={spoilerTextId} inert={!revealed || undefined} aria-hidden={!revealed || undefined}>{children}</span>

        </span>
    );
};
