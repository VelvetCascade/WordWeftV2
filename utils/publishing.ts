import { storyReleasePresentation } from './storyReleasePresentation.ts';

export const MINIMUM_LEAD_MS = 2 * 60 * 1000;
const MAXIMUM_LEAD_MS = 365 * 24 * 60 * 60 * 1000;

export function toUtcSchedule(localValue: string, now = new Date()): string {
    const release = new Date(localValue);
    if (!localValue || Number.isNaN(release.getTime())) {
        throw new Error('Choose a valid release time.');
    }
    const lead = release.getTime() - now.getTime();
    if (lead < MINIMUM_LEAD_MS) {
        throw new Error('Choose a release time at least two minutes from now.');
    }
    if (lead > MAXIMUM_LEAD_MS) {
        throw new Error('Choose a release time within the next year.');
    }
    return release.toISOString();
}

export function localScheduleInputValue(date = new Date(Date.now() + 60 * 60 * 1000)): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function browserTimezoneLabel(): string {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local timezone';
}

/** Show local times only when the saved release identifies an exact instant. */
export function publicationStatusLabel(chapter?: { status: string; scheduledAt?: string | null; publishedAt?: string | null } | null, now = new Date()): string {
    const label = chapter?.status === 'scheduled' ? 'Scheduled' : chapter?.status === 'published' ? 'Published' : 'Private draft';
    const instant = chapter?.status === 'scheduled' ? chapter.scheduledAt : chapter?.status === 'published' ? chapter.publishedAt : null;
    if (!instant) return label;
    const { floatingRelease, releaseCalendarDate, nextReleaseTime } = storyReleasePresentation(instant);
    if (releaseCalendarDate) {
        const calendarLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(releaseCalendarDate);
        return `${label} · ${calendarLabel} · ${floatingRelease ? 'Time zone unavailable' : 'Time unavailable'}`;
    }
    if (!Number.isFinite(nextReleaseTime)) return label;
    const date = new Date(nextReleaseTime);
    const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
    const seconds = (date.getTime() - now.getTime()) / 1000;
    const unit = Math.abs(seconds) >= 86400 ? 'day' : Math.abs(seconds) >= 3600 ? 'hour' : 'minute';
    const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(Math.round(seconds / (unit === 'day' ? 86400 : unit === 'hour' ? 3600 : 60)), unit);
    return `${label} · ${absolute} ${browserTimezoneLabel()} · ${relative}`;
}

/** Unpublishing the entire story clears all of its release times. */
export function storyUnpublishScheduleNotice(chapters?: { status: string }[]): string {
    const scheduled = chapters?.filter(chapter => chapter.status === 'scheduled').length ?? 0;
    if (scheduled === 1) return 'The scheduled chapter release will be canceled.';
    if (scheduled > 1) return `All scheduled chapter releases will be canceled (${scheduled} currently scheduled).`;
    return 'Any scheduled chapter releases will be canceled.';
}

/** Display the public product label without changing the server’s rating. */
export function releaseRatingLabel(rating: string): string {
    switch (rating) {
        case 'ALL_AGES': return 'Everyone';
        case 'TEEN_13': return 'Teen 13+';
        case 'MATURE_18': return 'Mature 18+';
        case 'ADULT_21': return 'Adult 21+';
        default: return rating.replaceAll('_', ' ').toLowerCase();
    }
}

export function releaseNotificationSummary(impact: { storyBecomesPublic: boolean; chapters: { changeType?: string; status: string }[] }): string {
    const includesNewRelease = impact.storyBecomesPublic || impact.chapters.some(chapter =>
        chapter.changeType === 'NEW' || (!chapter.changeType && chapter.status !== 'published'));
    return includesNewRelease
        ? 'This includes a new story or chapter and can trigger a release notification for followers.'
        : 'This release has no new chapters, so it won’t send followers a new release notification.';
}
