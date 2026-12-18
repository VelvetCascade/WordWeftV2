import { sceneDisplayTitle } from './storyTimeline.ts';
import type { Character, Chapter, Note, Scene } from '../types';
import { chapterSearchNumber } from './chapterSearchNumber.ts';
import { decodeDisplayEntities } from './storyDisplayTitle.ts';

export function parseCharacterAliases(value: string): string[] {
    const seen = new Set<string>();
    return value.split(/[,،，、]/u).map(alias => alias.trim()).filter(alias => {
        const key = alias.toLocaleLowerCase().normalize('NFC');
        if (!alias || seen.has(key)) return false;
        seen.add(key); return true;
    });
}
const matches = (query: string, values: unknown[]) => normalizePlanningSearchText(values.filter(Boolean).join(' ')).includes(normalizePlanningSearchText(query.trim()));
export const normalizePlanningSearchText = (value: string) => value.toLocaleLowerCase().normalize('NFC')
    // Treat a smart apostrophe like the keyboard character in search, not in the note itself.
    .replace(/’/gu, "'")
    .replace(/\p{Script=Latin}\p{M}*/gu, chunk => chunk.normalize('NFD').replace(/\p{M}/gu, ''));
const normalizePlanningPhrase = (value: string) => normalizePlanningSearchText(value).replace(/\s+/gu, ' ');

export function filterPlanningCharacters(characters: (Character & { aliases?: string[] })[], query: string, visibility = 'all') {
    const castQuery = normalizePlanningPhrase(query.trim());
    return characters.filter(character => {
        if (castQuery && !normalizePlanningPhrase([decodeDisplayEntities(character.name), decodeDisplayEntities(character.role ?? ''), character.description, character.goal, ...(character.aliases || []).map(decodeDisplayEntities)].filter(Boolean).join(' ')).includes(castQuery)) return false;
        if (visibility === 'all') return true;
        const hasBackground = Boolean(character.description?.trim());
        const hasGoal = Boolean(character.goal?.trim());
        const publicBackground = character.descriptionVisibility !== 'PRIVATE';
        const publicGoal = character.goalVisibility === 'PUBLIC';
        return visibility === 'public'
            ? (hasBackground && publicBackground) || (hasGoal && publicGoal)
            : (hasBackground && !publicBackground) || (hasGoal && !publicGoal);
    });
}
export function planningSceneChapterLabel(chapter: Chapter, index: number) {
    const fallback = `Chapter ${index + 1}`;
    const title = typeof chapter.title === 'string' ? decodeDisplayEntities(chapter.title).trim() : '';
    return title && title !== fallback ? `${fallback}: ${title}` : fallback;
}
export function filterPlanningScenes(scenes: Scene[], query: string, chapterId: string, characterId: string, chapters: Chapter[], characters: Character[]) {
    const chapterIndex = new Map(chapters.map((chapter, index) => [chapter.id, { chapter, index }]));
    const chapterQuery = query.trim().toLocaleLowerCase();
    const ordinalOnly = /^(?:chapter\s+|#\s*)/.test(chapterQuery) ? chapterSearchNumber(chapterQuery) : NaN;
    return scenes.filter(scene => {
        if ((chapterId && (chapterId === 'unlinked' ? !!scene.chapterId : scene.chapterId !== chapterId))
            || (characterId && !scene.characterIds?.includes(characterId))) return false;
        const linked = scene.chapterId ? chapterIndex.get(scene.chapterId) : undefined;
        // An explicit chapter number is exact, even when stored titles repeat the number.
        if (Number.isFinite(ordinalOnly)) return linked?.index === ordinalOnly - 1;
        if (matches(query, [sceneDisplayTitle(scene.title), scene.description, sceneDisplayTitle(scene.setting), sceneDisplayTitle(scene.time),
            linked?.chapter.title, ...(scene.characterIds || []).map(id => characters.find(character => character.id === id)?.name)])) return true;
        return !!linked && matches(query, [planningSceneChapterLabel(linked.chapter, linked.index)]);
    });
}
// Search the words of a note regardless of how the author laid out its lines.
export const normalizeNoteSearchText = normalizePlanningPhrase;

export function filterPlanningNotes(notes: Note[], query: string, chapterId?: string) {
    const needle = normalizeNoteSearchText(query.trim());
    return notes.filter(note => (chapterId ? note.chapterId === chapterId : !note.chapterId)
        && (!needle || [note.title, note.content].some(value =>
            typeof value === 'string' && normalizeNoteSearchText(value).includes(needle))));
}
