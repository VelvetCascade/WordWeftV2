/** Do not convert an announced date or a zone-less time to the visitor's clock. */
export function storyReleasePresentation(savedReleaseDate: unknown) {
    const hasReleaseAnnouncement = typeof savedReleaseDate === 'string' ? !!savedReleaseDate.trim() : savedReleaseDate != null;
    const releaseValue = typeof savedReleaseDate === 'string' ? savedReleaseDate.trim() : '';
    const floatingRelease = /^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(releaseValue);
    const dateOnlyRelease = /^\d{4}-\d{2}-\d{2}$/.test(releaseValue);
    const releaseDayKey = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/iu.exec(releaseValue)?.[0];
    const releaseDay = releaseDayKey ? new Date(`${releaseDayKey}T00:00:00Z`) : null;
    const validReleaseDay = !releaseDay || (Number.isFinite(releaseDay.getTime()) && releaseDay.toISOString().slice(0, 10) === releaseDayKey);
    const releaseCalendarDate = (dateOnlyRelease || floatingRelease) && validReleaseDay ? releaseDay : null;
    const hasAbsoluteReleaseTime = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: ?[+-]\d{2}:?\d{2}|Z)$/iu.test(releaseValue);
    const nextReleaseTime = hasAbsoluteReleaseTime && validReleaseDay ? Date.parse(releaseValue) : NaN;
    const releaseDateUnavailable = hasReleaseAnnouncement && !releaseCalendarDate && !Number.isFinite(nextReleaseTime);
    return { hasReleaseAnnouncement, floatingRelease, releaseDayKey, releaseCalendarDate, nextReleaseTime, releaseDateUnavailable };
}
