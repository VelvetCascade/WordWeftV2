import React, { useEffect, useId, useRef, useState } from 'react';
import { revealPlanningFieldFeedback } from '../utils/planningTools';

const monthLabels = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC', calendar: 'gregory' });
const birthdayDigits = new Intl.NumberFormat(undefined, { useGrouping: false });
const MONTHS = Array.from({ length: 12 }, (_, index) => monthLabels.format(new Date(Date.UTC(2000, index, 1))));

/** Native selectors keep birthday entry reachable by keyboard and touch. */
export const ModernBirthdaySelector: React.FC<{ value: string; onChange: (value: string) => void; yearError?: string }> = ({ value, onChange, yearError }) => {
    const id = useId();
    const [year, setYear] = useState(value.slice(0, 4));
    const [month, setMonth] = useState(value.slice(5, 7).replace(/^0/, ''));
    const [day, setDay] = useState(value.slice(8, 10).replace(/^0/, ''));
    const [dayNeedsChoice, setDayNeedsChoice] = useState(false);
    const [missingPart, setMissingPart] = useState<'year' | 'month' | 'day' | null>(null);
    const missingId = `${id}-missing-part`;
    const warnMissing = (part: 'year' | 'month' | 'day') => (event: React.InvalidEvent<HTMLSelectElement>) => {
        const field = event.currentTarget;
        if (!field.validity.valueMissing || field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
        event.preventDefault();
        setMissingPart(part);
        requestAnimationFrame(() => {
            // Native validation can focus a later invalid control after this handler.
            if (!field.isConnected || !field.validity.valueMissing) return;
            field.focus({ preventScroll: true });
            const pane = field.closest<HTMLElement>('[role="dialog"]');
            revealPlanningFieldFeedback(field, missingId, pane ? { element: pane } : undefined);
        });
    };
    const clearingIncomplete = useRef(false);
    const daysInMonth = month ? new Date(Number(year) || 2000, Number(month), 0).getDate() : 31;
    const currentYear = new Date().getFullYear();

    useEffect(() => {
        if (!value) {
            if (clearingIncomplete.current) { clearingIncomplete.current = false; return; }
            setYear(''); setMonth(''); setDay(''); setDayNeedsChoice(false); setMissingPart(null);
            return;
        }
        setYear(value.slice(0, 4)); setMonth(String(Number(value.slice(5, 7)))); setDay(String(Number(value.slice(8, 10))));
    }, [value]);

    const update = (part: 'year' | 'month' | 'day', next: string, trigger: HTMLSelectElement) => {
        if (part === missingPart && next) setMissingPart(null);
        const nextYear = part === 'year' ? next : year;
        const nextMonth = part === 'month' ? next : month;
        let nextDay = part === 'day' ? next : day;
        const invalidDay = Boolean(nextMonth && nextDay && Number(nextDay) > new Date(Number(nextYear) || 2000, Number(nextMonth), 0).getDate());
        if (invalidDay) {
            nextDay = '';
            if (value) { clearingIncomplete.current = true; onChange(''); }
            const dialog = trigger.closest<HTMLElement>('[role="dialog"]');
            revealPlanningFieldFeedback(trigger, `${id}-choose-day`, dialog ? { element: dialog } : undefined);
        }
        setDayNeedsChoice(previous => invalidDay || (previous && !nextDay));
        setYear(nextYear); setMonth(nextMonth); setDay(nextDay);
        if (nextYear && nextMonth && nextDay) onChange(`${nextYear}-${nextMonth.padStart(2, '0')}-${nextDay.padStart(2, '0')}`);
    };

    return <fieldset className="ww-birthday">
        <legend className="block text-sm font-medium mb-2">Birthday</legend>
        <div className="grid grid-cols-[1.7fr_1fr_1.2fr] gap-2 max-[360px]:grid-cols-2 max-[220px]:grid-cols-1">
            <div className="min-w-0 max-[360px]:col-span-2 max-[220px]:col-span-1"><label htmlFor={`${id}-month`} className="sr-only">Birth month</label><select id={`${id}-month`} value={month} required aria-invalid={missingPart === 'month' || undefined} aria-describedby={missingPart === 'month' ? missingId : undefined} onInvalid={warnMissing('month')} onChange={event => update('month', event.currentTarget.value, event.currentTarget)} className="w-full px-3 h-12"><option value="" disabled>Month</option>{MONTHS.map((name, index) => <option value={index + 1} key={name}>{name}</option>)}</select></div>
            <div><label htmlFor={`${id}-day`} className="sr-only">Birth day</label><select id={`${id}-day`} value={day} required aria-invalid={missingPart === 'day' || undefined} aria-describedby={[dayNeedsChoice && `${id}-choose-day`, missingPart === 'day' && missingId].filter(Boolean).join(' ') || undefined} onInvalid={warnMissing('day')} onChange={event => update('day', event.currentTarget.value, event.currentTarget)} className="w-full px-3 h-12"><option value="" disabled>Day</option>{Array.from({ length: daysInMonth }, (_, index) => <option key={index} value={index + 1}>{birthdayDigits.format(index + 1)}</option>)}</select></div>
            <div><label htmlFor={`${id}-year`} className="sr-only">Birth year</label><select id={`${id}-year`} value={year} required aria-invalid={Boolean(yearError) || missingPart === 'year' || undefined} aria-describedby={[yearError && `${id}-year-error`, missingPart === 'year' && missingId].filter(Boolean).join(' ') || undefined} onInvalid={warnMissing('year')} onChange={event => update('year', event.currentTarget.value, event.currentTarget)} className="w-full px-3 h-12"><option value="" disabled>Year</option>{Array.from({ length: 110 }, (_, index) => <option key={index} value={currentYear - index}>{birthdayDigits.format(currentYear - index)}</option>)}</select></div>
        </div>
        {missingPart && <p id={missingId} role="alert" className="mt-2 text-sm font-semibold text-danger dark:text-red-300">Choose your birth {missingPart} to continue.</p>}
        {yearError && <p id={`${id}-year-error`} role="alert" className="mt-2 text-sm text-danger dark:text-red-300">{yearError}</p>}
        {dayNeedsChoice && <p id={`${id}-choose-day`} role="status" className="mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body">Choose a day that exists in the selected month and year.</p>}
        <p className="text-xs mt-2 text-gray-500 dark:text-dark-text-body">Your birthday stays private. WordWeft is for ages 13 and up.</p>
    </fieldset>;
};
