import React, { useState, useRef, useEffect } from 'react';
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

function revealSortControl(control: HTMLElement) {
    const bounds = control.getBoundingClientRect();
    const top = 96;
    const bottom = window.innerHeight - (window.matchMedia('(max-width: 767px)').matches ? 68 : 12);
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
    const focusSortOption = (option?: HTMLElement | null) => {
        const menu = menuRef.current;
        if (!menu || !option) return;
        option.focus({ preventScroll: true });
        const optionBox = option.getBoundingClientRect();
        const menuBox = menu.getBoundingClientRect();
        const inset = 3;
        if (optionBox.bottom > menuBox.bottom - inset) menu.scrollTop += optionBox.bottom - menuBox.bottom + inset;
        else if (optionBox.top < menuBox.top + inset) menu.scrollTop -= menuBox.top - optionBox.top + inset;
        revealSortControl(option);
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

    useEffect(() => {
        if (!isOpen) return;
        const frame = requestAnimationFrame(() => {
            focusSortOption(menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') || menuRef.current?.querySelector<HTMLElement>('[role="menuitemradio"]'));
        });
        return () => cancelAnimationFrame(frame);
    }, [isOpen]);

    const keyboard = (event: React.KeyboardEvent) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'Tab') { close(); return; }
        if (event.shiftKey) return;
        if (event.key === 'Escape' && isOpen) { event.preventDefault(); event.stopPropagation(); close(true); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        if (!isOpen && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        if (!isOpen) { setIsOpen(true); return; }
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
                                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left text-sm font-sans transition-all duration-150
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
