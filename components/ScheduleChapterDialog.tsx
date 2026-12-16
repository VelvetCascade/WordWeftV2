import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { storyReleasePresentation } from '../utils/storyReleasePresentation';
import React, { useEffect, useRef, useState } from 'react';
import { browserTimezoneLabel, localScheduleInputValue, toUtcSchedule } from '../utils/publishing';
import { useDialog } from '../hooks/useDialog';
import { usePresence } from '../hooks/usePresence';
import { X } from 'lucide-react';

interface ScheduleChapterDialogProps {
    isOpen: boolean;
    chapterTitle: string;
    initialScheduledAt?: string | null;
    isRescheduling?: boolean;
    releaseSummary?: { bookTitle: string; chapterNumber: number; wordCount: number; contentWarnings: string[]; authorNote: string; blockedReason?: string; blockedAction?: { label: string; onClick: () => void } };
    onConfirm: (scheduledAt: string) => Promise<void>;
    onClose: () => void;
}

function initialScheduleInput(instant: string | null | undefined, rescheduling: boolean): string {
    if (!rescheduling) return localScheduleInputValue();
    const { nextReleaseTime } = storyReleasePresentation(instant);
    return Number.isFinite(nextReleaseTime) ? localScheduleInputValue(new Date(nextReleaseTime)) : '';
}

function scheduleOffsetLabel(instant: Date): string {
    try {
        return new Intl.DateTimeFormat(undefined, { timeZoneName: 'shortOffset' })
            .formatToParts(instant)
            .find(part => part.type === 'timeZoneName')?.value || '';
    } catch {
        const offset = -instant.getTimezoneOffset();
        const minutes = Math.abs(offset);
        return !offset ? 'GMT' : `GMT${offset < 0 ? '-' : '+'}${Math.floor(minutes / 60)}${minutes % 60 ? ':' + String(minutes % 60).padStart(2, '0') : ''}`;
    }
}

/** Find the offset used by the existing Date conversion if the local hour repeats. */
function repeatedLocalTimeOffset(localValue: string): string | null {
    const first = new Date(localValue);
    if (!localValue || !Number.isFinite(first.getTime()) || localScheduleInputValue(first) !== localValue.slice(0, 16)) return null;

    const offset = first.getTimezoneOffset();
    const dayLater = new Date(first.getTime() + 24 * 60 * 60 * 1000);
    const offsetChange = dayLater.getTimezoneOffset() - offset;
    if (offsetChange <= 0) return null;
    const second = new Date(first.getTime() + offsetChange * 60 * 1000);
    if (localScheduleInputValue(second) !== localValue.slice(0, 16)) return null;

    return scheduleOffsetLabel(first) || null;
}

export const ScheduleChapterDialog: React.FC<ScheduleChapterDialogProps> = ({
    isOpen,
    chapterTitle,
    initialScheduledAt,
    isRescheduling = false,
    releaseSummary,
    onConfirm,
    onClose,
}) => {
    const [localValue, setLocalValue] = useState(() => initialScheduleInput(initialScheduledAt, isRescheduling));
    const [error, setError] = useState('');
    const [errorDetail, setErrorDetail] = useState('');
    const [timeError, setTimeError] = useState('');
    const timeInput = useRef<HTMLInputElement>(null);
    const timeErrorNotice = useRef<HTMLDivElement>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const scheduleAction = useRef<HTMLButtonElement>(null);
    React.useLayoutEffect(() => {
        const button = scheduleAction.current;
        const pane = button?.closest('form');
        const statusId = isSubmitting ? 'chapter-schedule-busy' : error ? 'chapter-schedule-save-error' : null;
        if (isOpen && statusId && button && pane) {
            revealPlanningFieldFeedback(button, statusId, { element: pane });
        }
    }, [error, isOpen, isSubmitting]);
    const [confirmed, setConfirmed] = useState(false);
    const dialogRef = useDialog(isOpen, onClose, !isSubmitting);
    const present = usePresence(isOpen);

    useEffect(() => {
        if (isOpen) {
            setLocalValue(initialScheduleInput(initialScheduledAt, isRescheduling));
            setError('');
            setErrorDetail('');
            setTimeError('');
            setConfirmed(false);
        }
    }, [isOpen, initialScheduledAt, isRescheduling]);

    React.useLayoutEffect(() => {
        const input = timeInput.current;
        const notice = timeErrorNotice.current;
        const form = input?.closest('form');
        if (!isOpen || !timeError || !input || !notice || !form || document.activeElement !== input) return;
        const top = form.getBoundingClientRect().top + form.clientTop;
        const bottom = top + form.clientHeight;
        const field = input.getBoundingClientRect();
        const error = notice.getBoundingClientRect();
        if (field.top >= top && error.bottom <= bottom) return;
        const bothFit = error.bottom - field.top <= form.clientHeight;
        form.scrollBy({ top: (bothFit ? error.bottom - bottom : field.top - top) + 4, behavior: 'instant' });
    }, [isOpen, timeError]);

    const { nextReleaseTime, releaseDayKey: currentDay, releaseCalendarDate: currentCalendar, floatingRelease } = storyReleasePresentation(isRescheduling ? initialScheduledAt : undefined);
    const currentRelease = Number.isFinite(nextReleaseTime) ? new Date(nextReleaseTime) : null;
    const rawReleaseMonth = isRescheduling && typeof initialScheduledAt === 'string' ? initialScheduledAt.trim() : '';
    const currentReleaseMonth = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(rawReleaseMonth) ? rawReleaseMonth : null;
    const unchangedReleaseTime = !!currentRelease && localValue === localScheduleInputValue(currentRelease);
    const repeatedOffset = unchangedReleaseTime ? null : repeatedLocalTimeOffset(localValue);
    // A repeated wall-clock hour has two instants. Preserve the saved
    // instant until the writer actually chooses a new date or time.
    const selectedInstant = unchangedReleaseTime ? currentRelease : localValue ? new Date(localValue) : null;
    const normalizesToDifferentTime = !!selectedInstant && Number.isFinite(selectedInstant.getTime())
        && localScheduleInputValue(selectedInstant) !== localValue.slice(0, 16);
    const nonexistentTime = normalizesToDifferentTime && /^[1-9]\d{3}-/u.test(localValue);
    const nonexistentTimeMessage = 'This time does not exist because the clocks go forward. Choose a different release time.';
    const selectedTime = selectedInstant && Number.isFinite(selectedInstant.getTime()) && !normalizesToDifferentTime
        ? { label: new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' }).format(selectedInstant), iso: selectedInstant.toISOString(), offset: scheduleOffsetLabel(selectedInstant) }
        : null;
    let timeWindowHint = '';
    if (selectedInstant && !nonexistentTime && !unchangedReleaseTime && !timeError) {
        try { toUtcSchedule(localValue); }
        catch (reason) { timeWindowHint = reason instanceof Error ? reason.message : 'Choose a time within the release window.'; }
    }
    const timeFeedbackId = timeWindowHint ? 'chapter-release-window-hint'
        : nonexistentTime && !timeError ? 'chapter-release-nonexistent-time'
        : repeatedOffset ? 'chapter-release-repeated-time' : null;
    React.useLayoutEffect(() => {
        const field = timeInput.current;
        const pane = field?.closest('form');
        if (isOpen && field && pane && timeFeedbackId) {
            revealPlanningFieldFeedback(field, timeFeedbackId, { element: pane });
        }
    }, [isOpen, localValue, timeFeedbackId]);

    if (!present) return null;

    const currentReleaseLabel = currentRelease
        ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(currentRelease)
        : '';
    const currentReleaseOffset = currentRelease ? scheduleOffsetLabel(currentRelease) : '';

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (isSubmitting || unchangedReleaseTime || (releaseSummary && (!confirmed || releaseSummary.blockedReason))) return;
        let scheduledAt: string;
        try {
            scheduledAt = toUtcSchedule(localValue);
            if (localScheduleInputValue(new Date(scheduledAt)) !== localValue.slice(0, 16)) {
                throw new Error(nonexistentTimeMessage);
            }
        } catch (failure) {
            setTimeError(failure instanceof Error ? failure.message : 'Choose a valid release time.');
            timeInput.current?.focus();
            return;
        }
        setTimeError('');
        setError('');
        setErrorDetail('');
        setIsSubmitting(true);
        try {
            await onConfirm(scheduledAt);
            onClose();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Could not schedule this chapter.');
            setErrorDetail(failure instanceof Error && failure.cause instanceof Error ? failure.cause.message : '');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div ref={dialogRef} tabIndex={-1} className="ww-presence ww-schedule-backdrop" data-state={isOpen ? 'open' : 'closed'} inert={!isOpen} aria-hidden={!isOpen || undefined} role="dialog" aria-modal="true" aria-labelledby="schedule-title" onMouseDown={event => event.target === event.currentTarget && !isSubmitting && onClose()}>
            <form className="ww-schedule-dialog" onSubmit={handleSubmit}>
                <button type="button" className="ww-studio-dialog-close" onClick={onClose} disabled={isSubmitting} aria-label="Close scheduling"><X size={20} /></button>
                <span className="ww-schedule-eyebrow">Release planning</span>
                <h2 id="schedule-title" tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{isRescheduling ? 'Reschedule' : 'Schedule'} <bdi dir="auto">{decodeDisplayEntities(chapterTitle).trim() || 'this chapter'}</bdi></h2>
                <p>{isRescheduling ? 'Saving a new time replaces the current schedule. Followers will be notified once when the chapter publishes.' : 'WordWeft will publish it automatically and notify your followers once.'}</p>
                {currentCalendar && <p className="ww-current-schedule"><strong>Current release date:</strong> <time dateTime={currentDay}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(currentCalendar)}</time> · {floatingRelease ? 'Release time zone unavailable.' : 'Release time unavailable.'} Enter a new date and time.</p>}
                {currentReleaseMonth && <p className="ww-current-schedule"><strong>Current release month:</strong> <time dateTime={currentReleaseMonth}>{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${currentReleaseMonth}-01T00:00:00Z`))}</time> · Release day and time unavailable. Enter a new date and time.</p>}
                {isRescheduling && !currentRelease && !currentCalendar && !currentReleaseMonth && <p className="ww-current-schedule">Current release time unavailable. Enter a new date and time.</p>}
                {currentReleaseLabel && <p className="ww-current-schedule"><strong>Current release time:</strong> <time dateTime={currentRelease!.toISOString()}>{currentReleaseLabel}</time> ({browserTimezoneLabel()}{currentReleaseOffset ? ` · ${currentReleaseOffset}` : ""})</p>}
                {releaseSummary && <section className="ww-schedule-summary" aria-label="Scheduled release summary"><strong className="[overflow-wrap:anywhere]"><bdi dir="auto">{releaseSummary.bookTitle}</bdi></strong><span>Chapter {releaseSummary.chapterNumber.toLocaleString()} · {releaseSummary.wordCount.toLocaleString()} {releaseSummary.wordCount === 1 ? "word" : "words"}</span>{releaseSummary.contentWarnings.length > 0 ? <div><strong>Content warnings</strong><ul aria-label="Content warnings" className="mt-1 list-disc space-y-1 pl-4">{releaseSummary.contentWarnings.map((warning, index) => <li key={index} dir="auto" className="text-start [overflow-wrap:anywhere]">{warning}</li>)}</ul></div> : <span>Content warnings: None</span>}{releaseSummary.authorNote && <span className="whitespace-pre-line [overflow-wrap:anywhere]">Reader-visible author note: <bdi dir="auto">{releaseSummary.authorNote}</bdi></span>}<small id="chapter-schedule-public-scope">This chapter becomes public at the release time. Saved edits are included until it publishes. Later private chapters stay private.</small>{releaseSummary.blockedReason && <div><p role="alert">{releaseSummary.blockedReason}</p>{releaseSummary.blockedAction && <button type="button" className="ww-studio-text-link" disabled={isSubmitting} onClick={releaseSummary.blockedAction.onClick}>{releaseSummary.blockedAction.label}</button>}</div>}</section>}

                <label htmlFor="chapter-release-time">{isRescheduling ? 'New release date and time' : 'Release date and time'}</label>
                <input
                    id="chapter-release-time"
                    ref={timeInput}
                    aria-invalid={!!timeError || nonexistentTime || undefined}
                    type="datetime-local"
                    value={localValue}
                    aria-describedby={`chapter-release-zone chapter-release-window${selectedTime ? ' chapter-release-selected' : ''}${repeatedOffset ? ' chapter-release-repeated-time' : ''}${unchangedReleaseTime ? ' chapter-release-unchanged' : ''}${timeError ? ' chapter-release-time-error' : timeWindowHint ? ' chapter-release-window-hint' : nonexistentTime ? ' chapter-release-nonexistent-time' : ''}`}
                    onChange={event => {
                        const field = event.currentTarget;
                        const next = field.value;
                        if (next !== localValue) {
                            setConfirmed(false);
                            setError('');
                            setErrorDetail('');
                        }
                        setLocalValue(next);
                        setTimeError('');
                    }}
                    required
                    disabled={isSubmitting}
                />
                {timeError && <div ref={timeErrorNotice} id="chapter-release-time-error" className="ww-schedule-error" role="alert">{timeError}</div>}
                <small id="chapter-release-zone">Shown in {browserTimezoneLabel()}. Readers see the time in their own timezone.</small>
                <small id="chapter-release-window">Choose a time at least {(2).toLocaleString()} minutes from now and within the next year.</small>
                {selectedTime && <p id="chapter-release-selected" className="text-sm">Selected local time: <time dateTime={selectedTime.iso}>{selectedTime.label}</time>{selectedTime.offset && ` (${selectedTime.offset})`}</p>}
                {timeWindowHint && <small id="chapter-release-window-hint" role="status">{timeWindowHint}</small>}
                {nonexistentTime && !timeError && <small id="chapter-release-nonexistent-time" role="status">{nonexistentTimeMessage}</small>}
                {repeatedOffset && <small id="chapter-release-repeated-time" role="status">This time occurs twice when the clocks go back. WordWeft uses the first occurrence ({repeatedOffset}).</small>}
                {unchangedReleaseTime && <small id="chapter-release-unchanged">Choose a different date or time to update this schedule.</small>}
                {releaseSummary && <label className="ww-schedule-confirm"><input type="checkbox" aria-describedby="chapter-schedule-public-scope" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={isSubmitting || !!releaseSummary.blockedReason} />I approve this release, its content warnings, and confirm the artwork is mine or used with permission.</label>}

                {releaseSummary && !releaseSummary.blockedReason && !confirmed && !unchangedReleaseTime && <small id="chapter-release-confirm-hint">Confirm the release details above to enable scheduling.</small>}
                {isSubmitting && <p id="chapter-schedule-busy" role="status" className="text-sm">Waiting for WordWeft to confirm the schedule.</p>}
                {error && <div id="chapter-schedule-save-error" dir="auto" className="ww-schedule-error text-start [overflow-wrap:anywhere]" role="alert">{error}{errorDetail && <span dir="auto" className="mt-1 block text-start">{errorDetail}</span>}</div>}
                <div className="ww-schedule-actions">
                    <button type="button" onClick={onClose} disabled={isSubmitting}>Keep editing</button>
                    <button ref={scheduleAction} type="submit" aria-describedby={isSubmitting ? "chapter-schedule-busy" : releaseSummary && !releaseSummary.blockedReason && !confirmed && !unchangedReleaseTime ? "chapter-release-confirm-hint" : error ? "chapter-schedule-save-error" : undefined} disabled={unchangedReleaseTime || !!releaseSummary && (!confirmed || !!releaseSummary.blockedReason)} aria-disabled={isSubmitting || undefined} aria-busy={isSubmitting || undefined} className="aria-disabled:cursor-wait aria-disabled:opacity-70">{isSubmitting ? (isRescheduling ? 'Updating schedule…' : 'Scheduling…') : (isRescheduling ? 'Save new release time' : 'Schedule chapter')}</button>
                </div>
            </form>
        </div>
    );
};
