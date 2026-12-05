import type { Chapter } from '../types';

export function findResumableChapter<T extends Pick<Chapter, 'id' | 'status' | 'hasUnpublishedChanges'>>(
    chapters: readonly T[],
    preferredChapterId?: string,
): T | undefined {
    let latest: T | undefined;
    for (const chapter of chapters) {
        if (chapter.status !== 'draft' && !chapter.hasUnpublishedChanges) continue;
        if (chapter.id === preferredChapterId) return chapter;
        latest = chapter;
    }
    return latest;
}
