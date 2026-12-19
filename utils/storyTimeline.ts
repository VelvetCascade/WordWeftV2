import type { Chapter, Scene, StoryBibleEntry } from '../types';
import { decodeDisplayEntities } from './storyDisplayTitle.ts';
export const timelineTitle = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
export const sceneDisplayTitle = (value: unknown): string => decodeDisplayEntities(timelineTitle(value)).trim();

export function chapterTimeline(scenes: Scene[], chapters: Chapter[], entries: StoryBibleEntry[] = []) {
    const ids = new Set(chapters.map(chapter => chapter.id));
    return [{ id: 'initial', title: 'Before the first chapter', chapter: null, index: -1, scenes: [] as Scene[], entries: entries.filter(entry => !entry.revealChapterId) }, ...chapters.map((chapter, index) => ({ id: chapter.id, title: chapter.title, chapter, index,
        scenes: scenes.filter(scene => scene.chapterId === chapter.id), entries: entries.filter(entry => entry.revealChapterId === chapter.id) })),
        { id: 'unlinked', title: 'Not linked to an available chapter', chapter: null, index: -1,
            scenes: scenes.filter(scene => !scene.chapterId || !ids.has(scene.chapterId)), entries: entries.filter(entry => !!entry.revealChapterId && !ids.has(entry.revealChapterId)) }];
}
export function storyChronologyPosition(value: unknown): number | null {
    const position = typeof value === 'number' ? value
        : typeof value === 'string' && /^-?\d+$/u.test(value.trim()) ? Number(value.trim()) : NaN;
    return Number.isInteger(position) && position >= -100000 && position <= 100000 ? position : null;
}

export function chronologyTimeline(scenes: Scene[]) {
    const placed: { scene: Scene; position: number }[] = [];
    const unplaced: Scene[] = [];
    for (const scene of scenes) {
        const position = storyChronologyPosition(scene.chronologyOrder);
        if (position === null) unplaced.push(scene);
        else placed.push({ scene, position });
    }
    placed.sort((a, b) => a.position - b.position || sceneDisplayTitle(a.scene.title).localeCompare(sceneDisplayTitle(b.scene.title)) || a.scene.id.localeCompare(b.scene.id));
    return { ordered: placed.map(({ scene }) => scene), unplaced };
}
