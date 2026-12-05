import type { User } from '../types';

export interface ProfileDraft {
    name: string;
    avatarUrl: string;
    avatarFileId: string | null;
    bio: string;
    location: string;
    website: string;
    dateOfBirth: string;
    allowMatureContent: boolean;
    publicReadingStats: boolean;
    twitter: string;
    instagram: string;
    threads: string;
    selectedGenres: string[];
}

export function profileDraftFromUser(user: User): ProfileDraft {
    return {
        name: user.name, avatarUrl: user.avatarUrl ?? '', avatarFileId: user.avatarFileId ?? null,
        bio: user.bio ?? '', location: user.location ?? '', website: user.website ?? '',
        dateOfBirth: user.dateOfBirth ?? '', allowMatureContent: user.allowMatureContent === true,
        publicReadingStats: user.publicReadingStats === true,
        twitter: user.socials?.twitter ?? '', instagram: user.socials?.instagram ?? '', threads: user.socials?.threads ?? '',
        selectedGenres: user.favoriteGenres ?? [],
    };
}

function sameField(left: unknown, right: unknown): boolean {
    if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((value, index) => value === right[index]);
    return left === right;
}

function validField(key: keyof ProfileDraft, value: unknown, reference: ProfileDraft): boolean {
    if (key === 'avatarFileId') return value === null || typeof value === 'string';
    if (key === 'selectedGenres') return Array.isArray(value) && value.every(item => typeof item === 'string');
    return typeof value === typeof reference[key];
}

/** Restore only actual edits, never the old server values carried alongside them. */
export function restoreProfileDraft(server: ProfileDraft, savedBaseline?: string, savedDraft?: Partial<ProfileDraft>): ProfileDraft {
    if (!savedBaseline || !savedDraft) return server;
    let baseline: Partial<ProfileDraft>;
    try {
        baseline = JSON.parse(savedBaseline);
    } catch {
        return server;
    }
    if (!baseline || typeof baseline !== 'object') return server;
    const changes = (Object.keys(server) as (keyof ProfileDraft)[]).filter(key =>
        validField(key, baseline[key], server) && validField(key, savedDraft[key], server) && !sameField(baseline[key], savedDraft[key]));
    const avatarFields = ['avatarUrl', 'avatarFileId'] as const;
    const editingAvatar = avatarFields.some(field => changes.includes(field));
    const validAvatar = avatarFields.every(field => validField(field, savedDraft[field], server));
    const restoredKeys: (keyof ProfileDraft)[] = changes.filter(field => field !== 'avatarUrl' && field !== 'avatarFileId');
    if (editingAvatar && validAvatar) restoredKeys.push(...avatarFields);
    return { ...server, ...Object.fromEntries(restoredKeys.map(key => [key, savedDraft[key]])) };
}

/** Do not replace untouched preferences if a different tab changed them. */
export function profileDraftPatch(baseline: ProfileDraft, draft: ProfileDraft): Partial<User> {
    const patch: Partial<User> = {};
    for (const field of ['name', 'bio', 'location', 'website', 'dateOfBirth'] as const) {
        if (baseline[field] !== draft[field]) patch[field] = draft[field];
    }
    for (const field of ['allowMatureContent', 'publicReadingStats'] as const) {
        if (baseline[field] !== draft[field]) patch[field] = draft[field];
    }
    if (baseline.avatarUrl !== draft.avatarUrl || baseline.avatarFileId !== draft.avatarFileId) {
        patch.avatarUrl = draft.avatarUrl;
        patch.avatarFileId = draft.avatarFileId;
    }
    if (baseline.twitter !== draft.twitter || baseline.instagram !== draft.instagram || baseline.threads !== draft.threads) {
        patch.socials = { twitter: draft.twitter, instagram: draft.instagram, threads: draft.threads };
    }
    if (!sameField(baseline.selectedGenres, draft.selectedGenres)) patch.favoriteGenres = draft.selectedGenres;
    return patch;
}
