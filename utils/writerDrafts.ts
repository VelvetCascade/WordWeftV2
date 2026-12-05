import type { Chapter } from '../types';

export function findResumableChapter<T extends Pick<Chapter, 'id' | 'status' | 'hasUnpublishedChanges'>>(
    chapters: readonly T[],
    preferredChapterId?: string,
): T | undefined {
    let latest: T | undefined;
    for (const chapter of chapters) {
        const hasPrivateWork = chapter.status === 'draft' || !!chapter.hasUnpublishedChanges;
        // Resume a known scheduled chapter without making schedules the default suggestion.
        if (chapter.id === preferredChapterId && (hasPrivateWork || chapter.status === 'scheduled')) return chapter;
        if (!hasPrivateWork) continue;
        latest = chapter;
    }
    return latest;
}
