import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

function disclosureViewport() {
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const header = document.querySelector('.v2-nav-wrap');
    const dock = document.querySelector('.v2-bottom-nav');
    return {
        safeTop: Math.max(top, header?.getClientRects().length ? header.getBoundingClientRect().bottom : top) + 6,
        safeBottom: Math.min(bottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : bottom) - 6,
    };
}

/** A compact action disclosure that closes predictably and stays within the app viewport. */
export const DisclosureMenu: React.FC<{ label: string; children: React.ReactNode; className?: string; contentClassName?: string }> = ({ label, children, className = '', contentClassName = '' }) => {
    const root = useRef<HTMLDetailsElement>(null);
    const trigger = useRef<HTMLElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [placement, setPlacement] = useState<'above' | 'below' | 'overlap'>('below');
    const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
    const [overlapTop, setOverlapTop] = useState<number | undefined>(undefined);
    const [rightInset, setRightInset] = useState<number | undefined>(undefined);
    const focusAction = (item?: HTMLElement) => {
        const panel = content.current;
        if (!item || !panel) return;
        item.focus({ preventScroll: true });
        const bounds = item.getBoundingClientRect();
        const frame = panel.getBoundingClientRect();
        if (bounds.top < frame.top + 3) panel.scrollTop -= frame.top + 3 - bounds.top;
        else if (bounds.bottom > frame.bottom - 3) panel.scrollTop += bounds.bottom - frame.bottom + 3;
    };
    const close = (restoreFocus = false) => {
        if (root.current) root.current.open = false;
        setOpen(false);
        if (restoreFocus) trigger.current?.focus({ preventScroll: true });
    };
    useLayoutEffect(() => {
        if (!open) return;
        const position = () => {
            const anchor = trigger.current?.getBoundingClientRect();
            const frame = root.current?.getBoundingClientRect();
            const panel = content.current;
            if (!anchor || !frame || !panel) return;
            const panelWidth = panel.getBoundingClientRect().width;
            const rightEdge = Math.min(innerWidth - 8, Math.max(frame.right, panelWidth + 8));
            const inset = frame.right - rightEdge;
            setRightInset(inset === 0 ? undefined : inset);
            const { safeTop, safeBottom } = disclosureViewport();
            const below = safeBottom - anchor.bottom - 4;
            const above = anchor.top - safeTop - 4;
            if (Math.max(above, below) < 58) {
                setPlacement('overlap');
                setOverlapTop(safeTop - frame.top);
                setMaxHeight(Math.max(0, safeBottom - safeTop));
                return;
            }
            const up = content.current.scrollHeight > below && above > below;
            setPlacement(up ? 'above' : 'below');
            setOverlapTop(undefined);
            setMaxHeight(up ? above : below);
        };
        position();
        const viewport = window.visualViewport;
        window.addEventListener('resize', position);
        window.addEventListener('scroll', position, true);
        viewport?.addEventListener('resize', position);
        viewport?.addEventListener('scroll', position);
        return () => {
            window.removeEventListener('resize', position);
            window.removeEventListener('scroll', position, true);
            viewport?.removeEventListener('resize', position);
            viewport?.removeEventListener('scroll', position);
        };
    }, [open]);
    useEffect(() => {
        if (!open) return;
        const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
        const keyboard = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !root.current?.contains(document.activeElement)) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                close(true);
                const anchor = trigger.current;
                if (anchor) {
                    const bounds = anchor.getBoundingClientRect();
                    const { safeTop, safeBottom } = disclosureViewport();
                    if (bounds.top < safeTop || bounds.bottom > safeBottom) {
                        anchor.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                    }
                }
                return;
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const items = Array.from(content.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)') || []);
            if (!items.length) return;
            event.preventDefault();
            const index = items.indexOf(document.activeElement as HTMLElement);
            const next = event.key === 'Home' || (index < 0 && event.key === 'ArrowDown') ? 0
                : event.key === 'End' || index < 0 ? items.length - 1
                : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            focusAction(items[next]);
        };
        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', keyboard);
        return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keyboard); };
    }, [open]);
    return <details ref={root} className={`ww-studio-story-menu ${className}`} onToggle={event => setOpen(event.currentTarget.open)} onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) close();
    }}>
        <summary ref={trigger} aria-label={label} aria-expanded={open} onKeyDown={event => {
            if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                event.preventDefault();
                if (root.current) root.current.open = true;
                setOpen(true);
                const fromEnd = event.key === 'ArrowUp';
                requestAnimationFrame(() => {
                    const actions = content.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)');
                    if (actions?.length) focusAction(actions[fromEnd ? actions.length - 1 : 0]);
                });
            }
        }}><MoreHorizontal size={21} /></summary>
        <div ref={content} className={contentClassName} data-placement={placement} style={{ maxHeight, right: rightInset, top: placement === 'overlap' ? overlapTop : undefined }} onClickCapture={event => {
            const action = (event.target as HTMLElement).closest('a[href],button:not(:disabled)');
            if (!action) return;
            // Native new-tab or saved-link gestures should leave this menu alone.
            if (action instanceof HTMLAnchorElement &&
                (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
            close(true);
        }}>{children}</div>
    </details>;
};
