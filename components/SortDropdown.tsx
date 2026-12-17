import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { ChevronDownIcon } from './icons/Icons';
import { usePresence } from '../hooks/usePresence';

export interface SortOption {
    value: string;
    label: string;
}

interface SortDropdownProps {
    options: SortOption[];
    value: string;
    onChange: (value: string) => void;
    label?: string;
}

function sortViewport() {
    const visual = window.visualViewport;
    const visibleTop = visual?.offsetTop ?? 0;
    const visibleBottom = visibleTop + (visual?.height ?? window.innerHeight);
    const header = document.querySelector('.v2-nav-wrap');
    const dock = document.querySelector('.v2-bottom-nav');
    return {
        top: Math.max(visibleTop, header?.getBoundingClientRect().bottom ?? visibleTop) + 8,
        bottom: Math.min(visibleBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : visibleBottom) - 8,
    };
}

function revealSortControl(control: HTMLElement) {
    const bounds = control.getBoundingClientRect();
    const { top, bottom } = sortViewport();
    if (bounds.top < top) {
        window.scrollBy({ top: bounds.top - top, behavior: 'instant' });
    } else if (bounds.bottom > bottom) {
        window.scrollBy({ top: bounds.bottom - bottom, behavior: 'instant' });
    }
}

export const SortDropdown: React.FC<SortDropdownProps> = ({ options, value, onChange, label = 'Sort by' }) => {
    const [isOpen, setIsOpen] = useState(false);
    const present = usePresence(isOpen);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const openFromEnd = useRef(false);
    const focusSortOption = (option?: HTMLElement | null) => {
        const menu = menuRef.current;
        if (!menu || !option) return;
        option.focus({ preventScroll: true });
        const optionBox = option.getBoundingClientRect();
        const menuBox = menu.getBoundingClientRect();
        const inset = 3;
        if (optionBox.bottom > menuBox.bottom - inset) menu.scrollTop += optionBox.bottom - menuBox.bottom + inset;
        else if (optionBox.top < menuBox.top + inset) menu.scrollTop -= menuBox.top - optionBox.top + inset;
    };
    const close = (restoreFocus = false) => {
        setIsOpen(false);
        const trigger = triggerRef.current;
        if (restoreFocus && trigger) {
            trigger.focus({ preventScroll: true });
            revealSortControl(trigger);
        }
    };

    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (event: PointerEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('pointerdown', handleClickOutside);
        return () => document.removeEventListener('pointerdown', handleClickOutside);
    }, [isOpen]);

    useLayoutEffect(() => {
        const menu = menuRef.current;
        const trigger = triggerRef.current;
        if (!isOpen || !menu || !trigger) return;
        const first = menu.querySelector<HTMLElement>('[role="menuitemradio"]');
        const placeMenu = () => {
            const bounds = trigger.getBoundingClientRect();
            const { top, bottom } = sortViewport();
            const gap = 8;
            const above = Math.max(0, bounds.top - top - gap);
            const below = Math.max(0, bottom - bounds.bottom - gap);
            const minRow = (first?.offsetHeight ?? 44) + 8;
            const overlap = Math.max(above, below) < minRow;
            const opensUp = !overlap && menu.scrollHeight + 2 > below && above > below;
            menu.style.top = overlap ? `${top - bounds.top}px` : opensUp ? 'auto' : 'calc(100% + 8px)';
            menu.style.bottom = opensUp ? 'calc(100% + 8px)' : 'auto';
            menu.style.marginTop = '0';
            menu.style.maxHeight = `${Math.max(0, overlap ? bottom - top : opensUp ? above : below)}px`;
            // On phones the trigger can wrap left or remain at the right edge.
            // Measure the actual anchor instead of assuming which layout is active.
            const visual = window.visualViewport;
            const viewportLeft = visual?.offsetLeft ?? 0;
            const viewportRight = viewportLeft + (visual?.width ?? window.innerWidth);
            menu.style.translate = '';
            const panel = menu.getBoundingClientRect();
            const bringInside = panel.left < viewportLeft + 8 ? viewportLeft + 8 - panel.left
                : Math.min(0, viewportRight - 8 - panel.right);
            if (bringInside) menu.style.translate = `${bringInside}px 0`;
            if (document.activeElement instanceof HTMLElement && menu.contains(document.activeElement)) {
                focusSortOption(document.activeElement);
            }
        };
        revealSortControl(trigger);
        placeMenu();
        const last = openFromEnd.current ? Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).at(-1) : undefined;
        openFromEnd.current = false;
        focusSortOption(last ?? menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? first);
        const size = typeof ResizeObserver === 'function' ? new ResizeObserver(placeMenu) : null;
        size?.observe(trigger);
        if (first) size?.observe(first);
        window.addEventListener('scroll', placeMenu, { passive: true });
        window.addEventListener('resize', placeMenu);
        window.visualViewport?.addEventListener('resize', placeMenu);
        return () => {
            size?.disconnect();
            window.removeEventListener('scroll', placeMenu);
            window.removeEventListener('resize', placeMenu);
            window.visualViewport?.removeEventListener('resize', placeMenu);
        };
    }, [isOpen]);

    const keyboard = (event: React.KeyboardEvent) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'Tab') {
            // Let native tab navigation move out of the open menu before restoring
            // the trigger to the tab order; onBlur closes it once focus leaves.
            if (isOpen) requestAnimationFrame(() => close());
            return;
        }
        if (event.shiftKey) return;
        if (event.key === 'Escape' && isOpen) { event.preventDefault(); event.stopPropagation(); close(true); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        if (!isOpen && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        if (!isOpen) {
            openFromEnd.current = event.key === 'ArrowUp';
            setIsOpen(true);
            return;
        }
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') || []);
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        focusSortOption(items[next]);
    };

    const selectedOption = options.find(o => o.value === value);

    return (
        <div ref={dropdownRef} className="relative min-w-0 max-w-full" onKeyDown={keyboard} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) close(); }}>
            <button
                type="button"
                ref={triggerRef}
                tabIndex={isOpen ? -1 : undefined}
                onClick={() => setIsOpen(prev => !prev)}
                aria-expanded={isOpen}
                aria-haspopup="menu"
                className="group flex items-center gap-2.5 font-sans text-sm font-medium pl-4 pr-3 py-2.5 rounded-xl
          bg-white dark:bg-dark-surface-alt
          border border-gray-200 dark:border-dark-border
          shadow-sm hover:shadow-md
          hover:border-accent/40 dark:hover:border-accent/40
          transition-all duration-200 ease-out cursor-pointer max-w-full whitespace-normal text-start [overflow-wrap:anywhere]"
            >
                <span className="text-text-body dark:text-dark-text-body">
                    <span className="block text-left text-[11px] text-text-muted dark:text-dark-text-muted sm:inline sm:text-sm">{label}:</span>{' '}
                    <span className="font-semibold text-text-rich dark:text-dark-text-rich">{selectedOption?.label}</span>
                </span>
                <ChevronDownIcon className={`w-4 h-4 shrink-0 text-text-muted dark:text-dark-text-muted transition-transform duration-200 ease-out ${isOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* Dropdown panel */}
            {present && <div
                ref={menuRef}
                role="menu"
                aria-label={label}
                data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined}
                className="ww-presence ww-sort-menu absolute right-0 top-full mt-2 w-[min(16rem,calc(100vw-2rem))] rounded-2xl overflow-hidden
          bg-white dark:bg-dark-surface-alt
          border border-gray-100 dark:border-dark-border
          shadow-xl dark:shadow-2xl
          origin-top-right z-30"
            >
                <div className="p-1.5">
                    {options.map((option) => {
                        const isSelected = option.value === value;
                        return (
                            <button
                                type="button"
                                role="menuitemradio"
                                tabIndex={-1}
                                aria-checked={isSelected}
                                key={option.value}
                                onClick={() => { onChange(option.value); close(true); }}
                                className={`w-full min-h-11 flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left text-sm font-sans transition-all duration-150
                  ${isSelected
                                        ? 'bg-accent/10 dark:bg-accent/15 text-accent font-semibold'
                                        : 'text-text-body dark:text-dark-text-body hover:bg-gray-50 dark:hover:bg-dark-surface font-medium'
                                    }`}
                            >
                                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{option.label}</span>
                                {isSelected && (
                                    <span className="flex-shrink-0 w-2 h-2 rounded-full bg-accent" />
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>}
        </div>
    );
};
