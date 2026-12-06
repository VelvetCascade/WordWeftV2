import type { Character, Chapter, Note, Scene } from '../types';

export function parseCharacterAliases(value: string): string[] {
    const seen = new Set<string>();
    return value.split(',').map(alias => alias.trim()).filter(alias => {
        const key = alias.toLocaleLowerCase().normalize('NFC');
        if (!alias || seen.has(key)) return false;
        seen.add(key); return true;
    });
}
const matches = (query: string, values: unknown[]) => values.filter(Boolean).join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
export function filterPlanningCharacters(characters: (Character & { aliases?: string[] })[], query: string, visibility = 'all') {
    const castQuery = query.trim().toLocaleLowerCase().normalize('NFC');
    return characters.filter(character => {
        if (castQuery && ![character.name, character.role, character.description, character.goal, ...(character.aliases || [])].filter(Boolean).join(' ').toLocaleLowerCase().normalize('NFC').includes(castQuery)) return false;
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
export function filterPlanningScenes(scenes: Scene[], query: string, chapterId: string, characterId: string, chapters: Chapter[], characters: Character[]) {
    return scenes.filter(scene => (!chapterId || (chapterId === 'unlinked' ? !scene.chapterId : scene.chapterId === chapterId)) &&
        (!characterId || scene.characterIds?.includes(characterId)) && matches(query, [scene.title, scene.description, scene.setting, scene.time,
            chapters.find(chapter => chapter.id === scene.chapterId)?.title, ...(scene.characterIds || []).map(id => characters.find(character => character.id === id)?.name)]));
}
export function filterPlanningNotes(notes: Note[], query: string, chapterId?: string) {
    return notes.filter(note => (chapterId ? note.chapterId === chapterId : !note.chapterId) && matches(query, [note.title, note.content]));
}
