

import type { User, Book, Review, Shelf, LibraryBook, Chapter, ChapterRevision, ChapterContentResult, PassageBookmark, BookProgress, Author, Comment, Character, Scene, StoryBibleEntry, Note, AppNotification, NotificationPreferences, SearchAutocompleteResponse, SearchFullResponse, ContentReport, ReportTargetType, ReportCategory, WriterAnalytics, HookFeedResponse, ReadingChallenge, GenreEvent, FoundingWriterApplication, FoundingWriterApplicationStatus, FoundingWriterApplicationSubmission } from '../types';
import { invalidateAuthSession, JWT_STORAGE_KEY, shouldInvalidateAuthSession } from '../utils/authSession';
import type { DiscoveryHeroGroups } from '../utils/discoveryHero';
import { mergeReadingSnapshots, type ReadingSnapshot } from '../utils/readingJourney';

export { AUTH_SESSION_INVALID_EVENT } from '../utils/authSession';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';


const JWT_KEY = JWT_STORAGE_KEY;
let verifiedSession: { authorization: string; userId: string } | null = null;
const DEFAULT_REQUEST_TIMEOUT_MS = 45_000;
const DEFAULT_JSON_TIMEOUT_MS = 30_000;
const inFlightReads = new Map<string, Promise<Response>>();
let inFlightSessionToken: string | null | undefined;
let requestSessionVersion = 0;
const responseSessions = new WeakMap<Response, { token: string | null; version: number }>();

// --- Helper Functions ---

const getHeaders = () => {
    const token = localStorage.getItem(JWT_KEY);
    return {
        'Content-Type': 'application/json',
        'Authorization': token ? `Bearer ${token}` : ''
    };
};

export class ApiError extends Error {
    constructor(message: string, public readonly status: number, public readonly code?: string) {
        super(message);
        this.name = 'ApiError';
    }
}

const performFetchWithTimeout = async (input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = DEFAULT_JSON_TIMEOUT_MS) => {
    const session = { token: localStorage.getItem(JWT_KEY), version: requestSessionVersion };
    if (init.signal) {
        const response = await globalThis.fetch(input, init);
        responseSessions.set(response, session);
        return response;
    }
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await globalThis.fetch(input, { ...init, signal: controller.signal });
        responseSessions.set(response, session);
        return response;
    } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
            throw new ApiError('The server took too long to respond. Check your connection and retry.', 408, 'request_timeout');
        }
        throw error;
    } finally {
        window.clearTimeout(timeoutId);
    }
};

// Share only overlapping metadata reads. Completed responses are never cached,
// and book details, chapter content, progress and views get their own request.
const fetchWithTimeout = async (input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = DEFAULT_JSON_TIMEOUT_MS): Promise<Response> => {
    const token = localStorage.getItem(JWT_KEY);
    if (inFlightSessionToken !== token) {
        inFlightReads.clear();
        inFlightSessionToken = token;
        requestSessionVersion++;
    }
    if ((init.method ?? 'GET').toUpperCase() !== 'GET') {
        inFlightReads.clear();
        try { return await performFetchWithTimeout(input, init, timeoutMs); }
        finally { inFlightReads.clear(); }
    }
    const path = typeof input === 'string' && input.startsWith(API_BASE_URL) ? input.slice(API_BASE_URL.length) : '';
    const metadataRead = /^\/books(?:\?.*)?$|^\/books\/(?:genres(?:\/ranked)?|hero|home-genres)(?:\?.*)?$|^\/books\/(?:genre|author)\/[^/]+(?:\?.*)?$|^\/books\/[^/?]+\/reviews$|^\/users\/me$|^\/users\/[^/]+\/profile$/.test(path);
    if (!metadataRead || init.signal) return performFetchWithTimeout(input, init, timeoutMs);
    const key = JSON.stringify([input, token, init.headers ?? null, init.cache ?? null, init.credentials ?? null, init.mode ?? null, timeoutMs]);
    let pending = inFlightReads.get(key);
    if (!pending) {
        pending = performFetchWithTimeout(input, init, timeoutMs);
        inFlightReads.set(key, pending);
    }
    try {
        const response = await pending;
        const copy = response.clone();
        responseSessions.set(copy, responseSessions.get(response)!);
        return copy;
    }
    finally { if (inFlightReads.get(key) === pending) inFlightReads.delete(key); }
};

// Keep every API request bounded without repeating timeout plumbing at each call site.
const fetch = fetchWithTimeout;

const handleResponse = async (response: Response, options: {
    allowEmpty?: boolean;
    allowNull?: boolean;
    format?: 'json' | 'text';
    requireArray?: boolean;
} = {}) => {
    if (!response.ok) {
        const errorText = await response.text();
        let message = errorText || response.statusText;
        let errorCode: string | undefined;
        try {
            const parsed = JSON.parse(errorText);
            if (parsed && typeof parsed === 'object') {
                if (typeof parsed.message === 'string' && parsed.message.trim()) {
                    message = parsed.message;
                } else if (typeof parsed.error === 'string' && parsed.error.trim()) {
                    message = parsed.error;
                }
                if (typeof parsed.errorCode === 'string') {
                    errorCode = parsed.errorCode;
                }
            }
        } catch {
            // Non-JSON response, keep errorText
        }
        const session = responseSessions.get(response);
        if (shouldInvalidateAuthSession(response.status, errorCode) && session?.token === localStorage.getItem(JWT_KEY) && session?.version === requestSessionVersion) {
            inFlightReads.clear();
            invalidateAuthSession();
        }
        throw new ApiError(message, response.status, errorCode);
    }
    try {
        const responseText = await response.text();
        if (!responseText.trim() && options.allowEmpty) return null;
        if (options.format === 'text' && responseText.trim()) return responseText;
        const data = JSON.parse(responseText);
        if (data === null && !options.allowNull) throw new Error('Expected response data.');
        if (options.requireArray && !Array.isArray(data)) throw new Error('Expected a response array.');
        return data;
    } catch {
        throw new ApiError('The server returned an unreadable response. Please try again.', response.status, 'invalid_response');
    }
};

type UploadError = Error & { status?: number; diagnostic?: string };

const createUploadError = (message: string, status?: number, diagnostic?: string): UploadError => {
    const error = new Error(message) as UploadError;
    error.status = status;
    error.diagnostic = diagnostic;
    return error;
};

const parseErrorPayload = (responseText: string, fallback: string): { message: string; errorCode?: string } => {
    if (!responseText) return { message: fallback };
    try {
        const parsed = JSON.parse(responseText);
        const errorCode = typeof parsed?.errorCode === 'string' ? parsed.errorCode : undefined;
        if (typeof parsed?.message === 'string' && parsed.message.trim()) return { message: parsed.message, errorCode };
        if (typeof parsed?.error === 'string' && parsed.error.trim()) return { message: parsed.error, errorCode };
        if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) return { message: parsed.error.message, errorCode };
    } catch {
        // Some upload providers return plain text errors.
    }
    return { message: responseText.trim() || fallback };
};

const uploadFormData = <T>(
    url: string,
    formData: FormData,
    options: {
        authorization?: string;
        onProgress?: (percent: number) => void;
        timeoutMs?: number;
        networkErrorMessage?: string;
        timeoutErrorMessage?: string;
        cancelledErrorMessage?: string;
    } = {},
): Promise<T> => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    if (options.authorization) xhr.setRequestHeader('Authorization', options.authorization);

    xhr.upload.addEventListener('progress', (event) => {
        if (!event.lengthComputable || event.total <= 0) return;
        options.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
    });

    xhr.addEventListener('load', () => {
        const { message, errorCode } = parseErrorPayload(xhr.responseText, 'The upload could not be completed.');
        if (xhr.status < 200 || xhr.status >= 300) {
            if (shouldInvalidateAuthSession(xhr.status, errorCode)) invalidateAuthSession();
            reject(createUploadError(message, xhr.status, errorCode || message));
            return;
        }
        try {
            resolve(JSON.parse(xhr.responseText) as T);
        } catch {
            reject(createUploadError('The upload service returned an unreadable response.', xhr.status, 'invalid_upload_response'));
        }
    });
    xhr.addEventListener('error', () => reject(createUploadError(
        options.networkErrorMessage || 'The upload could not reach the image service. Check your connection and retry.',
        undefined,
        'network_error',
    )));
    xhr.addEventListener('timeout', () => reject(createUploadError(
        options.timeoutErrorMessage || 'The image upload took too long. Check your connection and retry.',
        408,
        'upload_timeout',
    )));
    xhr.addEventListener('abort', () => reject(createUploadError(
        options.cancelledErrorMessage || 'The image upload was cancelled.',
        499,
        'upload_cancelled',
    )));
    xhr.send(formData);
});

// --- Auth & User API ---

async function establishSession(token: string): Promise<User> {
    inFlightReads.clear();
    inFlightSessionToken = token;
    requestSessionVersion++;
    localStorage.setItem(JWT_KEY, token);
    const user = await getMe();
    if (!user) {
        throw new Error('Sign-in completed, but the session could not be verified. Please sign in again.');
    }
    return user;
}

export async function login(email: string, password_used: string): Promise<User> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: password_used })
    });

    const data = await handleResponse(response);

    if (data && data.token) {
        return establishSession(data.token);
    }
    throw new Error('Sign in failed. Please try again.');
}

export async function signup(username: string, email: string, password: string, dateOfBirth: string): Promise<{ requiresOtp: boolean; message: string; user?: User }> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, email, password, dateOfBirth })
    });

    const data = await handleResponse(response);

    // If it requires OTP, return that info
    if (data && data.requiresOtp) {
        return { requiresOtp: true, message: data.message };
    }

    // Fallback for immediate login (e.g. if OTP is disabled later)
    if (data && data.token) {
        return { requiresOtp: false, message: "Signup successful", user: await establishSession(data.token) };
    }
    throw new Error("Signup failed");
}

export async function verifyOtp(email: string, otp: string): Promise<User> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp })
    });

    const data = await handleResponse(response);

    if (data && data.token) {
        return establishSession(data.token);
    }
    throw new Error("OTP Verification failed");
}

export async function resendOtp(email: string): Promise<string> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/auth/resend-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
    });
    return await handleResponse(response, { format: 'text' });
}

export async function forgotPassword(email: string): Promise<string> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
    });
    return await handleResponse(response, { format: 'text' });
}

export async function resetPassword(token: string, newPassword: string): Promise<string> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword })
    });
    return await handleResponse(response, { format: 'text' });
}

export async function googleLogin(idToken: string): Promise<{ user: User; needsProfileCompletion: boolean } | null> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
    });

    const data = await handleResponse(response);

    if (data && data.token) {
        const user = await establishSession(data.token);
        return { user, needsProfileCompletion: !!data.needsProfileCompletion };
    }
    return null;
}

export async function logout(): Promise<void> {
    inFlightReads.clear();
    inFlightSessionToken = null;
    requestSessionVersion++;
    verifiedSession = null;
    localStorage.removeItem(JWT_KEY);
}

export async function getMe(): Promise<User | null> {
    const token = localStorage.getItem(JWT_KEY);
    if (!token) return null;

    try {
        const response = await fetchWithTimeout(`${API_BASE_URL}/users/me`, { headers: getHeaders() });
        if (localStorage.getItem(JWT_KEY) !== token) return null;
        const backendUser = await handleResponse(response);
        if (localStorage.getItem(JWT_KEY) !== token) return null;
        verifiedSession = { authorization: `Bearer ${token}`, userId: backendUser.id };
        return mapBackendUserToFrontend(backendUser);
    } catch (e) {
        if (e instanceof ApiError && e.code === 'SESSION_INVALID') return null;
        // Network and server failures are not proof that the session is invalid.
        // Preserve the token and let callers display/retry the actual failure.
        console.error("Error fetching user profile (kept session):", e);
        throw e;
    }
}

export async function updateUserProfile(userId: string, updatedData: Partial<User>): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/users/profile`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(updatedData)
    });
    const profile = await handleResponse(response);
    const updated = mapBackendUserToFrontend(profile);
    if (updated.id !== userId) {
        throw new Error('WordWeft didn’t confirm this profile save. Your changes are still in the form.');
    }
    if (typeof updatedData.name === 'string' && updated.name?.trim() !== updatedData.name.trim()) {
        throw new Error('WordWeft didn’t confirm the new display name. The name you entered is still here.');
    }
    if (typeof updatedData.publicReadingStats === 'boolean' && profile?.publicReadingStats !== updatedData.publicReadingStats) {
        throw new Error(updatedData.publicReadingStats
            ? 'WordWeft didn’t confirm the visibility change. Your reading statistics may still be private.'
            : 'WordWeft didn’t confirm the visibility change. Your reading statistics may still be visible on your public profile.');
    }
    if (Array.isArray(updatedData.favoriteGenres)) {
        const genreKeys = (value: unknown): string[] | null =>
            Array.isArray(value) && value.every(genre => typeof genre === 'string' && genre.trim())
                ? [...new Set(value.map(genre => genre.trim().normalize('NFC').toLowerCase()))].sort()
                : null;
        const confirmed = genreKeys(profile?.favoriteGenres);
        const requested = genreKeys(updatedData.favoriteGenres);
        if (!confirmed || !requested || confirmed.length !== requested.length
            || confirmed.some((genre, index) => genre !== requested[index])) {
            throw new Error('WordWeft didn’t confirm your favorite genres. Your choices are still here.');
        }
    }
    return updated;
}

export async function changePassword(userId: string, oldPassword_unused: string, newPassword_unused: string): Promise<User | null> {
    const response = await fetch(`${API_BASE_URL}/users/me/password`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ oldPassword: oldPassword_unused, newPassword: newPassword_unused })
    });
    const receipt = await handleResponse(response, { format: 'text', allowEmpty: true });
    if (typeof receipt !== 'string' || receipt.trim() !== 'Password updated successfully.') {
        throw new ApiError('WordWeft couldn’t confirm the password change. Check whether the new password works in a separate session before trying again.', response.status, 'invalid_response');
    }
    // The acknowledgement is authoritative. A later profile read is optional
    // and cannot turn a completed password change into a failed one.
    return await getMe().catch(() => null);
}

export async function markWritingDemoSeen(): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/users/me/writing-demo`, {
        method: 'PUT',
        headers: getHeaders()
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

// --- Support API ---

export interface GrievanceData {
    name: string;
    email: string;
    category: string;
    subject: string;
    message: string;
}

export async function submitGrievance(data: GrievanceData): Promise<{ success: boolean; message: string; grievanceId: string }> {
    const response = await fetch(`${API_BASE_URL}/support/grievances`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data)
    });
    return await handleResponse(response);
}

// --- Follow API ---

export async function followUser(userId: string): Promise<Author> {
    const response = await fetch(`${API_BASE_URL}/users/${userId}/follow`, {
        method: 'POST',
        headers: getHeaders()
    });
    return await handleResponse(response);
}

export async function unfollowUser(userId: string): Promise<Author> {
    const response = await fetch(`${API_BASE_URL}/users/${userId}/unfollow`, {
        method: 'POST',
        headers: getHeaders()
    });
    return await handleResponse(response);
}

export async function getUserFollowers(userId: string): Promise<Author[]> {
    const response = await fetch(`${API_BASE_URL}/users/${userId}/followers`, { headers: getHeaders() });
    return await handleResponse(response);
}

export async function getUserFollowing(userId: string): Promise<Author[]> {
    const response = await fetch(`${API_BASE_URL}/users/${userId}/following`, { headers: getHeaders() });
    return await handleResponse(response);
}

// --- Content API ---

export async function getGenres(): Promise<string[]> {
    const response = await fetch(`${API_BASE_URL}/books/genres`);
    return await handleResponse(response, { requireArray: true });
}

export async function getGenresRanked(): Promise<{ name: string; bookCount: number; readCount: number }[]> {
    const response = await fetch(`${API_BASE_URL}/books/genres/ranked`, { headers: getHeaders() });
    return await handleResponse(response, { requireArray: true });
}

export async function getDiscoveryHero(): Promise<DiscoveryHeroGroups> {
    const response = await fetch(`${API_BASE_URL}/books/hero`, { headers: getHeaders() });
    return handleResponse(response);
}

export type ListedBook = Book & { chapterListAvailable: boolean; chapterListIncomplete: boolean };

export async function getBooks(filters: {
    sort?: 'most_read' | 'most_viewed' | 'recent_update' | 'new';
    genre?: string;
    page?: number;
    size?: number;
}): Promise<{ content: ListedBook[]; hasMore: boolean; totalElements: number; page: number }> {
    const params = new URLSearchParams();
    if (filters.sort) params.append('sort', filters.sort);
    if (filters.genre) params.append('genre', filters.genre);
    params.append('page', String(filters.page ?? 0));
    params.append('size', String(filters.size ?? 12));
    const response = await fetch(`${API_BASE_URL}/books?${params.toString()}`, { headers: getHeaders() });
    const data = await handleResponse(response);
    if (data && data.content) data.content = data.content.map((row: Book | null) => {
        if (!row) return row;
        const chapterListAvailable = Array.isArray(row.chapters);
        return {
            ...mapBackendBookToFrontend(chapterListAvailable ? row : { ...row, chapters: [] }),
            chapterListAvailable,
            chapterListIncomplete: chapterListAvailable && row.chapters.some(chapter =>
                typeof chapter?.id !== 'string' || !chapter.id.trim()),
        };
    });
    return data;
}

export async function getHomeGenres(): Promise<{ shelves: Record<string, Book[]>; emptyShelves: string[]; incomplete: boolean }> {
    const response = await fetch(`${API_BASE_URL}/books/home-genres`, { headers: getHeaders() });
    const data = await handleResponse(response);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Genre shelves could not be loaded.');
    let incomplete = false;
    const valid: Array<[string, Book[]]> = [];
    const emptyShelves: string[] = [];
    for (const [name, value] of Object.entries(data)) {
        if (!name.trim() || !Array.isArray(value)) { incomplete = true; continue; }
        if (value.length === 0) emptyShelves.push(name);
        const books: Book[] = [];
        for (const item of value) {
            if (!item || typeof item.id !== 'string' || !item.id.trim()) { incomplete = true; continue; }
            if (item.chapters != null && !Array.isArray(item.chapters)) { incomplete = true; continue; }
            books.push(mapBackendBookToFrontend(item));
        }
        valid.push([name, books]);
    }
    if (incomplete && !emptyShelves.length && !valid.some(([, books]) => books.length)) throw new Error('Genre shelves could not be loaded.');
    return { shelves: Object.fromEntries(valid), emptyShelves, incomplete };
}

export async function getBooksByGenre(genre: string, filters: {
    sort?: 'most_read' | 'most_viewed' | 'recent_update' | 'new';
    page?: number;
    size?: number;
}): Promise<{ content: Book[]; hasMore: boolean; totalElements: number; page: number }> {
    const params = new URLSearchParams();
    if (filters.sort) params.append('sort', filters.sort);
    params.append('page', String(filters.page ?? 0));
    params.append('size', String(filters.size ?? 12));
    const response = await fetch(`${API_BASE_URL}/books/genre/${encodeURIComponent(genre)}?${params.toString()}`, { headers: getHeaders() });
    const data = await handleResponse(response);
    if (data && data.content) data.content = data.content.map(mapBackendBookToFrontend);
    return data;
}

export async function getBookById(id: string): Promise<(Book & { chapterRosterIncomplete: boolean }) | null> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/books/${encodeURIComponent(id)}`, {
        headers: getHeaders(),
        cache: 'no-store',
    });
    if (response.status === 404) return null;
    const payload = await handleResponse(response);
    if (payload == null) return null;
    const roster = Array.isArray(payload.chapters) ? payload.chapters : null;
    const chapterRosterIncomplete = !roster || roster.some((row: unknown) => !row || typeof row !== 'object'
        || !('id' in row) || typeof row.id !== 'string' || !row.id.trim());
    return {
        // A malformed chapter list shouldn't hide the otherwise readable story page.
        ...mapBackendBookToFrontend({ ...payload, chapters: roster ?? [] }),
        // Preserve the missing display value without changing access or legacy age gating.
        ageRatingUnavailable: payload.ageRating == null && !(payload.isMature ?? payload.mature),
        chapterRosterIncomplete,
    };
}

export async function getAuthorById(id: string, fresh = false): Promise<Author | null> {
    const response = await fetchWithTimeout(`${API_BASE_URL}/users/${id}/profile`, { headers: getHeaders(), ...(fresh ? { cache: 'no-store' } : {}) });
    if (response.status === 404) return null;
    const data = await handleResponse(response);
    if (!data) return null;

    const knownConnectionCount = (value: unknown): number | undefined => {
        const count = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
        return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
    };

    // Map backend fields to the Author type (backend sends `username`, not `name`)
    let safeJoinDate = typeof data.joinDate === 'string' ? data.joinDate : undefined;
    if (Array.isArray(data.joinDate)) {
        const [year, month, day] = data.joinDate;
        if ([year, month, day].every(Number.isInteger) && year >= 1 && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            const storedDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const parsed = new Date(storedDate + 'T00:00:00Z');
            if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === storedDate) safeJoinDate = storedDate;
        }
    }

    return {
        id: data.id,
        name: data.username || data.name || 'Unknown',
        avatarUrl: data.avatarUrl,
        bio: data.bio || '',
        location: data.location,
        website: data.website,
        joinDate: safeJoinDate,
        stats: data.stats || undefined,
        publicReadingStats: data.publicReadingStats === true,
        publicShelfListComplete: Array.isArray(data.publicShelves) && data.publicShelves.every(shelf => shelf && typeof shelf.id === 'string' && shelf.id.trim()),
        publicShelves: Array.isArray(data.publicShelves) ? data.publicShelves.filter(shelf => shelf && typeof shelf.id === 'string').map(shelf => ({
            ...shelf,
            books: Array.isArray(shelf.books) ? shelf.books.map(book =>
                mapBackendBookToFrontend(book && !Array.isArray(book.chapters) ? { ...book, chapters: [] } : book),
            ) : [],
            booksUnavailable: !Array.isArray(shelf.books),
        })) : undefined,
        socials: data.socials || {},
        favoriteGenres: data.favoriteGenres || [],
        followersCount: knownConnectionCount(data.followersCount),
        followingCount: knownConnectionCount(data.followingCount),
        isFollowing: data.isFollowing === true || data.isFollowing === 'true',
        communityInterests: data.communityInterests || [],
        communityBadges: data.communityBadges || [],
    };
}

export async function getBooksByAuthor(authorId: string, excludeBookId?: string): Promise<Book[]> {
    const response = await fetch(`${API_BASE_URL}/books/author/${authorId}`, { headers: getHeaders() });
    let books: Book[] = (await handleResponse(response) || []).map(mapBackendBookToFrontend);
    if (excludeBookId) {
        books = books.filter(b => b?.id !== excludeBookId);
    }
    return books;
}

export async function toggleBookLike(bookId: string): Promise<Book> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/like`, {
        method: 'POST',
        headers: getHeaders()
    });
    return mapBackendBookToFrontend(await handleResponse(response));
}

export async function toggleChapterLike(bookId: string, chapterId: string): Promise<Book> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/like`, {
        method: 'POST',
        headers: getHeaders()
    });
    return mapBackendBookToFrontend(await handleResponse(response));
}

export async function recordChapterView(bookId: string, chapterId: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/view`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
            sessionId: getOrCreateReaderSession(),
            referrer: document.referrer || ''
        })
    });
    await handleResponse(response, { allowEmpty: true, allowNull: true });
}

export async function submitFoundingWriterApplication(
    data: FoundingWriterApplicationSubmission,
    file: File,
    onProgress?: (percent: number) => void
): Promise<{ success: boolean | undefined; message?: string }> {
    return new Promise((resolve, reject) => {
        const body = new FormData();
        body.append('application', new Blob([JSON.stringify(data)], { type: 'application/json' }));
        body.append('file', file);

        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${API_BASE_URL}/public/founding-writer-applications`);
        xhr.timeout = 120_000;

        if (xhr.upload && onProgress) {
            xhr.upload.addEventListener('progress', (event) => {
                if (event.lengthComputable && event.total > 0) {
                    // Rounding a nearly finished upload up to 100 would tell the
                    // writer we are recording the application before its file arrives.
                    const percent = event.loaded >= event.total ? 100
                        : Math.min(99, Math.round((event.loaded / event.total) * 100));
                    onProgress(percent);
                }
            });
        }

        xhr.onload = () => {
            let result: any = null;
            try {
                result = JSON.parse(xhr.responseText);
            } catch {}

            if (xhr.status >= 200 && xhr.status < 300) {
                resolve({
                    success: typeof result?.success === "boolean" ? result.success : undefined,
                    message: typeof result?.message === 'string' ? result.message : undefined,
                });
            } else {
                let errMsg = result?.message || result?.error;
                if (!errMsg && result && typeof result === 'object') {
                    const entries = Object.entries(result);
                    if (entries.length > 0 && typeof entries[0][1] === 'string') {
                        errMsg = `${entries[0][1]}`;
                    }
                }
                if (!errMsg && xhr.status === 429) {
                    errMsg = 'You have submitted too many requests recently. Please wait a bit before trying again.';
                }
                reject(new Error(errMsg || "We couldn't submit your application right now. Please try again shortly."));
            }
        };

        xhr.onerror = () => {
            reject(new Error("Network connection error. Please check your internet connection and try again."));
        };
        xhr.ontimeout = () => {
            reject(new Error('The manuscript upload took too long. Check your connection and try again.'));
        };

        xhr.send(body);
    });
}

export async function getFoundingWriterApplications(status?: FoundingWriterApplicationStatus): Promise<FoundingWriterApplication[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    const response = await fetch(`${API_BASE_URL}/admin/founding-writer-applications${query}`, { headers: getHeaders(), cache: 'no-store' });
    return await handleResponse(response);
}

export async function downloadFoundingWriterChapters(id: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/admin/founding-writer-applications/${encodeURIComponent(id)}/chapter-file`, {
        headers: getHeaders(), cache: 'no-store'
    });
    if (!response.ok) throw new Error('The chapter file could not be downloaded. Check your admin access and try again.');
    const result = await response.json();
    const downloadUrl = result.downloadUrl;
    if (!downloadUrl) throw new Error('Download URL not available.');
    window.open(downloadUrl, '_blank');
}

export async function updateFoundingWriterApplication(
    id: string,
    status: FoundingWriterApplicationStatus,
    adminNotes: string
): Promise<FoundingWriterApplication> {
    const response = await fetch(`${API_BASE_URL}/admin/founding-writer-applications/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: getHeaders(),
        body: JSON.stringify({ status, adminNotes })
    });
    return await handleResponse(response);
}

export async function getChapterContent(bookId: string, chapterId: string, mode: 'read' | 'edit' = 'read'): Promise<ChapterContentResult> {
    const query = mode === 'edit' ? '?mode=edit' : '';
    const response = await fetch(
        `${API_BASE_URL}/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(chapterId)}/content${query}`,
        {
            headers: getHeaders(),
            // The same URL returns PREVIEW for a guest and FULL after sign-in.
            // Never reuse the anonymous response for an authenticated request.
            cache: 'no-store',
        },
    );
    if (response.status === 401) {
        let errorCode = '';
        let message = 'Sign in is required to read this chapter.';
        try {
            const payload = await response.json();
            errorCode = payload?.errorCode || '';
            message = payload?.message || message;
        } catch {
            // Keep the response as a non-destructive sign-in requirement.
        }
        if (errorCode === 'AUTH_REQUIRED') {
            return {
                bookId,
                bookTitle: '',
                chapterId,
                chapterTitle: '',
                chapterIndex: -1,
                access: 'AUTH_REQUIRED',
                content: '',
                previewWordCount: 0,
                fullWordCount: 0,
            };
        }
        if (shouldInvalidateAuthSession(response.status, errorCode)) invalidateAuthSession();
        throw new ApiError(message, response.status, errorCode || undefined);
    }
    return await handleResponse(response) as ChapterContentResult;
}

export async function getHookFeed(excludedBookIds: string[] = [], genres: string[] = [], limit = 10): Promise<HookFeedResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (excludedBookIds.length) params.set('exclude', excludedBookIds.join(','));
    if (genres.length) params.set('genres', genres.join(','));
    const response = await fetch(`${API_BASE_URL}/discovery/hooks?${params}`, { headers: getHeaders() });
    return handleResponse(response);
}

export async function saveReaderTaste(favoriteGenres: string[]): Promise<string[]> {
    const response = await fetch(`${API_BASE_URL}/discovery/taste`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ favoriteGenres }),
    });
    const result = await handleResponse(response);
    return result.favoriteGenres || [];
}

export async function getReadingChallenges(): Promise<ReadingChallenge[]> {
    const response = await fetch(`${API_BASE_URL}/growth/challenges`, { headers: getHeaders() });
    return handleResponse(response);
}

export async function joinReadingChallenge(challengeId: string): Promise<ReadingChallenge> {
    const response = await fetch(`${API_BASE_URL}/growth/challenges/${encodeURIComponent(challengeId)}/join`, {
        method: 'POST', headers: getHeaders(),
    });
    return handleResponse(response);
}

export async function getGenreEvents(): Promise<GenreEvent[]> {
    const response = await fetch(`${API_BASE_URL}/growth/events`, { headers: getHeaders() });
    return handleResponse(response);
}

export async function submitStoryToGenreEvent(eventId: string, bookId: string): Promise<GenreEvent> {
    const response = await fetch(`${API_BASE_URL}/growth/events/${encodeURIComponent(eventId)}/submissions/${encodeURIComponent(bookId)}`, {
        method: 'POST', headers: getHeaders(),
    });
    return handleResponse(response);
}

// --- Library & Progress API ---

type ProgressState = {
    pending: Map<string, ReadingSnapshot>;
    failed: Set<string>;
    chapters?: { id: string; status: string }[];
    server: BookProgress | null;
    queue: Promise<void>;
    inFlight: Map<number, Promise<void>>;
    clearing: boolean;
    version: number;
};
const progressStates = new Map<string, ProgressState>();
const pendingProgressKey = (userId: string, bookId: string) => `ww_reading_pending_v1:${userId}:${bookId}`;
export const READING_PROGRESS_UPDATED_EVENT = 'ww-reading-progress-updated';
let snapshotTime = 0;

function progressState(userId: string, bookId: string): ProgressState {
    const key = pendingProgressKey(userId, bookId);
    let state = progressStates.get(key);
    if (!state) {
        state = { pending: new Map(), failed: new Set(), server: null, queue: Promise.resolve(), inFlight: new Map(), clearing: false, version: 0 };
        try {
            const saved = JSON.parse(localStorage.getItem(key) || 'null');
            if (Array.isArray(saved?.snapshots)) for (const item of saved.snapshots) {
                if (typeof item.chapterId === 'string' && Number.isInteger(item.chapterIndex) && item.chapterIndex >= 0
                    && Number.isFinite(item.progress) && item.progress >= 0 && item.progress <= 100
                    && Number.isFinite(item.scrollPosition) && item.scrollPosition >= 0 && Number.isFinite(item.timestamp)) {
                    state.pending.set(item.chapterId, item);
                }
            }
            if (Array.isArray(saved?.chapters)) state.chapters = saved.chapters.filter((item: any) => typeof item.id === 'string' && typeof item.status === 'string');
        } catch { /* Storage is optional; in-memory progress still survives app navigation. */ }
        progressStates.set(key, state);
    }
    return state;
}

function persistPendingProgress(userId: string, bookId: string, state: ProgressState) {
    try {
        const key = pendingProgressKey(userId, bookId);
        if (state.pending.size) localStorage.setItem(key, JSON.stringify({ snapshots: [...state.pending.values()], chapters: state.chapters }));
        else localStorage.removeItem(key);
    } catch { /* A full or restricted browser store must not interrupt reading. */ }
}

function readingSessionHeaders(userId: string) {
    const headers = getHeaders();
    if (!headers.Authorization || (verifiedSession && (verifiedSession.authorization !== headers.Authorization || verifiedSession.userId !== userId))) {
        throw new ApiError('Your account changed. Reopen the story in your current account.', 409, 'session_changed');
    }
    return headers;
}

function enqueueProgress(userId: string, bookId: string, state: ProgressState, snapshot: ReadingSnapshot): Promise<void> {
    const inFlight = state.inFlight.get(snapshot.timestamp);
    if (inFlight) return inFlight;
    // Capture the session before queueing so an account switch cannot write another reader's progress.
    const headers = readingSessionHeaders(userId);
    state.failed.delete(snapshot.chapterId);
    const write = state.queue.catch(() => {}).then(async () => {
        if (headers.Authorization !== getHeaders().Authorization) throw new ApiError('Your account changed. Reopen the story in your current account.', 409, 'session_changed');
        const response = await fetch(`${API_BASE_URL}/reading/progress`, {
            method: 'POST', headers, keepalive: true,
            body: JSON.stringify({ bookId, chapterIndex: snapshot.chapterIndex, scrollPosition: snapshot.scrollPosition,
                chapterData: { id: snapshot.chapterId, progress: snapshot.progress, scroll: snapshot.scrollPosition } }),
        });
        if (headers.Authorization !== getHeaders().Authorization) throw new ApiError('Your account changed. Reopen the story in your current account.', 409, 'session_changed');
        // Older progress acknowledgements return JSON null; merge the saved snapshot.
        const saved = await handleResponse(response, { allowNull: true });
        state.version++;
        state.server = saved || mergeReadingSnapshots(state.server, [snapshot], state.chapters);
        if (state.server) state.server = { ...state.server, pendingSync: false };
        if (state.pending.get(snapshot.chapterId)?.timestamp === snapshot.timestamp) state.pending.delete(snapshot.chapterId);
        state.failed.delete(snapshot.chapterId);
        persistPendingProgress(userId, bookId, state);
        window.dispatchEvent(new CustomEvent(READING_PROGRESS_UPDATED_EVENT, { detail: { userId, bookId, status: state.failed.size ? 'error' : 'saved', progress: visibleReadingProgress(state) } }));
    }).catch(error => {
        state.failed.add(snapshot.chapterId);
        window.dispatchEvent(new CustomEvent(READING_PROGRESS_UPDATED_EVENT, { detail: { userId, bookId, status: 'error', progress: visibleReadingProgress(state) } }));
        throw error;
    }).finally(() => { state.inFlight.delete(snapshot.timestamp); });
    state.inFlight.set(snapshot.timestamp, write);
    state.queue = write;
    return write;
}

function retryPendingProgress(userId: string, bookId: string, state: ProgressState, authorization: string) {
    if (state.clearing) return;
    if (authorization !== getHeaders().Authorization) return;
    for (const snapshot of state.pending.values()) {
        if (!state.inFlight.has(snapshot.timestamp)) void enqueueProgress(userId, bookId, state, snapshot).catch(() => {});
    }
}

function visibleReadingProgress(state: ProgressState): BookProgress | null {
    const merged = mergeReadingSnapshots(state.server, [...state.pending.values()], state.chapters);
    return merged ? { ...merged, pendingSync: state.pending.size > 0, syncError: state.failed.size > 0 } : null;
}

export async function getReadingProgressForBook(userId: string, bookId: string): Promise<BookProgress | null> {
    const state = progressState(userId, bookId);
    const headers = readingSessionHeaders(userId);
    const version = state.version;
    try {
        const response = await fetch(`${API_BASE_URL}/reading/progress/${bookId}`, { headers });
        if (headers.Authorization !== getHeaders().Authorization) return null;
        const saved = await handleResponse(response, { allowEmpty: true, allowNull: true });
        if (headers.Authorization !== getHeaders().Authorization) return null;
        if (state.version === version && !state.clearing) state.server = saved;
    } catch (error) {
        if (headers.Authorization !== getHeaders().Authorization) return null;
        if (!state.pending.size || (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429)) throw error;
    }
    const merged = visibleReadingProgress(state);
    retryPendingProgress(userId, bookId, state, headers.Authorization);
    return merged;
}

export async function getAllReadingProgress(userId: string): Promise<Record<string, BookProgress>> {
    const headers = readingSessionHeaders(userId);
    const versions = new Map([...progressStates].map(([key, state]) => [key, state.version]));
    const response = await fetch(`${API_BASE_URL}/reading/progress`, { headers });
    if (headers.Authorization !== getHeaders().Authorization) return {};
    const result: Record<string, BookProgress> = await handleResponse(response);
    if (headers.Authorization !== getHeaders().Authorization) return {};
    const prefix = pendingProgressKey(userId, '');
    const bookIds = new Set(Object.keys(result));
    for (const key of progressStates.keys()) if (key.startsWith(prefix)) bookIds.add(key.slice(prefix.length));
    try {
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key?.startsWith(prefix)) bookIds.add(key.slice(prefix.length));
        }
    } catch { /* Fall back to known in-memory observations. */ }
    for (const bookId of bookIds) {
        const state = progressState(userId, bookId);
        if (!state.clearing && state.version === (versions.get(pendingProgressKey(userId, bookId)) ?? 0)) state.server = result[bookId] || null;
        const merged = visibleReadingProgress(state);
        if (merged) result[bookId] = merged;
        else delete result[bookId];
        retryPendingProgress(userId, bookId, state, headers.Authorization);
    }
    return result;
}

export async function saveReadingProgress(userId: string, book: Book, chapterIndex: number, scrollPosition: number, progressPercentage: number): Promise<void> {
    const chapter = book.chapters[chapterIndex];
    if (!chapter || chapter.status !== 'published' || !Number.isFinite(progressPercentage) || !Number.isFinite(scrollPosition)) return;
    const state = progressState(userId, book.id);
    if (state.clearing) return;
    readingSessionHeaders(userId);
    state.version++;
    state.chapters = book.chapters.map(({ id, status }) => ({ id, status }));
    const snapshot: ReadingSnapshot = {
        chapterId: chapter.id, chapterIndex,
        progress: Math.min(100, Math.max(0, Math.round(progressPercentage), state.pending.get(chapter.id)?.progress ?? 0, state.server?.chapters?.[chapter.id]?.progress ?? 0)),
        scrollPosition: Math.max(0, Math.round(scrollPosition)),
        timestamp: snapshotTime = Math.max(Date.now(), snapshotTime + 1),
    };
    state.pending.set(chapter.id, snapshot);
    for (const id of state.pending.keys()) {
        if (!state.chapters.some(chapter => chapter.id === id && chapter.status === 'published')) { state.pending.delete(id); state.failed.delete(id); }
    }
    persistPendingProgress(userId, book.id, state);
    // Retry the whole book, including observations left behind by an earlier offline chapter.
    const attempts = [...state.pending.values()].sort((left, right) => left.timestamp - right.timestamp)
        .map(item => enqueueProgress(userId, book.id, state, item));
    await Promise.all(attempts);
}

export async function clearReadingProgress(userId: string, bookId: string): Promise<void> {
    const state = progressState(userId, bookId);
    const headers = readingSessionHeaders(userId);
    state.clearing = true;
    state.version++;
    try {
        await state.queue.catch(() => {});
        if (headers.Authorization !== getHeaders().Authorization) throw new ApiError('Your account changed. Reopen the library in your current account.', 409, 'session_changed');
        const response = await fetch(`${API_BASE_URL}/reading/progress/${bookId}`, { method: 'DELETE', headers });
        if (headers.Authorization !== getHeaders().Authorization) throw new ApiError('Your account changed. Reopen the library in your current account.', 409, 'session_changed');
        const receipt = await handleResponse(response, { allowEmpty: true, allowNull: true });
        // This endpoint acknowledges with an empty body (or a null receipt).
        // An unrelated successful response must not erase the displayed reading place.
        if (receipt !== null) {
            throw new ApiError('The response did not confirm the reading progress reset.', response.status, 'invalid_response');
        }
        state.version++;
        state.server = null;
        state.pending.clear();
        state.failed.clear();
        persistPendingProgress(userId, bookId, state);
    } finally { state.clearing = false; }
}

export async function toggleBookInLibrary(userId: string, book: Book): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/library/toggle`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ bookId: book.id })
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

export async function removeBookFromLibrary(userId: string, bookId: string): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/library/${bookId}`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

export const createShelf = async (userId: string, name: string, visibility: 'PUBLIC' | 'PRIVATE' = 'PRIVATE'): Promise<User> => {
    const response = await fetch(`${API_BASE_URL}/library/shelves`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ name, visibility }),
    });
    return mapBackendUserToFrontend(await handleResponse(response));
};

export const toggleShelfVisibility = async (shelfId: string, visibility: 'PUBLIC' | 'PRIVATE'): Promise<User> => {
    const response = await fetch(`${API_BASE_URL}/library/shelves/${shelfId}/visibility`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ visibility }),
    });
    return mapBackendUserToFrontend(await handleResponse(response));
};

export const deleteShelf = async (shelfId: string): Promise<User> => {
    const response = await fetch(`${API_BASE_URL}/library/shelves/${shelfId}`, {
        method: 'DELETE',
        headers: getHeaders(),
    });
    if (!response.ok) throw new Error('Failed to delete shelf');
    return mapBackendUserToFrontend(await response.json());
};

export async function updateBookShelves(userId: string, bookId: string, shelfIds: string[]): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/library/books/${bookId}/shelves`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ shelfIds })
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

// --- Writer/Review API ---

export async function createBook(userId: string, bookData: any): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/books`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(bookData)
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

export async function updateBookDetails(userId: string, bookId: string, updates: Partial<Book>): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}`, {
        method: 'PATCH',
        headers: getHeaders(),
        body: JSON.stringify(updates)
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

export type ManuscriptWriteResult = User & { savedChapterRevision?: number };
async function manuscriptWriteResponse(response: Response): Promise<ManuscriptWriteResult> {
    const user = mapBackendUserToFrontend(await handleResponse(response));
    const header = response.headers.get('X-Chapter-Revision');
    return { ...user, ...(header !== null && Number.isSafeInteger(Number(header)) ? { savedChapterRevision: Number(header) } : {}) };
}

export async function saveChapter(userId: string, bookId: string, chapterId: any, data: any, status: any, expectedRevision?: number, preserveServerRevision = false): Promise<ManuscriptWriteResult> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}`, {
        method: 'PATCH',
        headers: getHeaders(),
        body: JSON.stringify({ data, status, expectedRevision, preserveServerRevision, contentWarnings: data.contentWarnings || [], disclaimerNote: data.disclaimerNote || '' })
    });
    const saved = await manuscriptWriteResponse(response);
    const draft = saved.writtenBooks?.find(book => book.id === bookId)?.chapters.find(chapter => chapter.id === chapterId);
    if (saved.id !== userId || !draft) {
        throw new Error('WordWeft didn’t confirm this draft save. Your text is still in the editor.');
    }
    return saved;
}

export async function setBookStatus(userId: string, bookId: string, status: 'draft' | 'published', chapterIds?: string[]): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/status`, {
        method: 'PATCH',
        headers: getHeaders(),
        body: JSON.stringify({ status, ...(chapterIds ? { chapterIds } : {}) })
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

export async function unpublishBook(userId: string, bookId: string): Promise<User> {
    return setBookStatus(userId, bookId, 'draft');
}

export async function toggleChapterPublication(userId: string, bookId: string, chapterId: any): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/status`, {
        method: 'PATCH',
        headers: getHeaders()
    });
    return mapBackendUserToFrontend(await handleResponse(response));
}

export interface ManuscriptPreflight {
    chapters: { title: string; wordCount: number }[];
    warnings: string[];
    embeddedImages?: number;
}

export async function preflightManuscript(bookId: string, file: File): Promise<ManuscriptPreflight> {
    const formData = new FormData(); formData.append('file', file);
    return uploadFormData<ManuscriptPreflight>(`${API_BASE_URL}/books/${bookId}/import/preflight`, formData, {
        authorization: getHeaders().Authorization, timeoutMs: 180_000,
        networkErrorMessage: 'The manuscript could not reach WordWeft. Check your connection and retry.',
        timeoutErrorMessage: 'The manuscript preview took too long. Please retry.',
        cancelledErrorMessage: 'The manuscript preview was cancelled.',
    });
}

export async function undoManuscriptImport(bookId: string, importId: string, expectedCount: number): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/import/undo`, {
        method: 'POST', headers: getHeaders(), body: JSON.stringify({ importId }),
    });
    const result = await handleResponse(response);
    if (result?.removedChapters !== expectedCount) {
        throw new Error('WordWeft didn’t confirm the imported chapters were removed. Check the chapter list before trying again.');
    }
    return mapBackendUserToFrontend(result.user);
}

export async function duplicateChapter(bookId: string, chapterId: string): Promise<{ user: User; chapterId: string | null }> {
    const result = await handleResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/duplicate`, { method: 'POST', headers: getHeaders() }));
    return { user: mapBackendUserToFrontend(result.user), chapterId: typeof result.chapterId === 'string' ? result.chapterId : null };
}

export async function reorderChapters(bookId: string, chapterIds: string[]): Promise<User> {
    return mapBackendUserToFrontend(await handleResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/order`, { method: 'PUT', headers: getHeaders(), body: JSON.stringify({ chapterIds }) })));
}

export async function importManuscript(bookId: string, file: File, onProgress?: (phase: 'uploading' | 'processing', percent: number) => void): Promise<{ user: User; importedChapters: number; totalChapters: number; embeddedImages: number; uploadedImages: number; characterCandidates: string[]; importId?: string; chapterIds?: string[] }> {
    const formData = new FormData();
    formData.append('file', file);
    onProgress?.('uploading', 0);
    const data = await uploadFormData<any>(`${API_BASE_URL}/books/${bookId}/import`, formData, {
        authorization: getHeaders().Authorization,
        timeoutMs: 180_000,
        networkErrorMessage: 'The manuscript could not reach WordWeft. Check your connection and retry.',
        timeoutErrorMessage: 'The manuscript import took too long. Check your connection and retry.',
        cancelledErrorMessage: 'The manuscript import was cancelled.',
        onProgress: percent => {
            onProgress?.('uploading', percent);
            if (percent >= 100) onProgress?.('processing', 100);
        },
    });
    return {
        user: mapBackendUserToFrontend(data.user),
        importedChapters: data.result.importedChapters,
        totalChapters: data.result.totalChapters,
        embeddedImages: data.result.embeddedImages || 0,
        uploadedImages: data.result.uploadedImages || 0,
        characterCandidates: data.result.characterCandidates || [],
        importId: data.result.importId,
        chapterIds: data.result.chapterIds,
    };
}

export async function scheduleChapter(bookId: string, chapterId: string, scheduledAt: string, expectedRevision?: number): Promise<ManuscriptWriteResult> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/schedule`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ scheduledAt, expectedRevision })
    });
    const saved = await manuscriptWriteResponse(response);
    const chapter = saved.writtenBooks?.find(book => book.id === bookId)?.chapters.find(item => item.id === chapterId);
    const confirmedTime = Date.parse(chapter?.scheduledAt ?? '');
    if (chapter?.status !== 'scheduled' || !Number.isFinite(confirmedTime) || confirmedTime !== Date.parse(scheduledAt)) {
        throw new Error('Check the chapter’s scheduled time before trying again.');
    }
    return saved;
}

export async function cancelChapterSchedule(bookId: string, chapterId: string, expectedRevision?: number): Promise<ManuscriptWriteResult> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/schedule${expectedRevision === undefined ? '' : `?expectedRevision=${expectedRevision}`}`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    const saved = await manuscriptWriteResponse(response);
    const chapter = saved.writtenBooks?.find(book => book.id === bookId)?.chapters.find(item => item.id === chapterId);
    if (chapter?.status !== 'draft' || chapter.scheduledAt) {
        throw new Error('WordWeft didn’t confirm the cancellation. The chapter may still be scheduled. Check its status before trying again.');
    }
    return saved;
}

export async function getChapterRevisions(bookId: string, chapterId: string): Promise<ChapterRevision[]> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/revisions`, {
        headers: getHeaders()
    });
    return await handleResponse(response);
}

export async function getChapterRevision(bookId: string, chapterId: string, revisionId: string): Promise<ChapterRevision> {
    return handleResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/revisions/${revisionId}`, { headers: getHeaders(), cache: 'no-store' }));
}

export async function createChapterCheckpoint(bookId: string, chapterId: string, label: string, expectedRevision?: number): Promise<ChapterRevision> {
    const revision: ChapterRevision = await handleResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/revisions`, { method: 'POST', headers: getHeaders(), body: JSON.stringify({ label, expectedRevision }) }));
    if (!revision || typeof revision.id !== 'string' || !revision.id.trim() || revision.bookId !== bookId || revision.chapterId !== chapterId || !Number.isFinite(revision.wordCount)) {
        throw new Error('WordWeft didn’t confirm this checkpoint. Your checkpoint name is still here.');
    }
    return revision;
}

export async function restoreChapterRevision(bookId: string, chapterId: string, revisionId: string, expectedRevision?: number, mode: 'working-draft' | 'withdraw' = 'withdraw'): Promise<ManuscriptWriteResult> {
    const params = new URLSearchParams({ mode });
    if (expectedRevision !== undefined) params.set('expectedRevision', String(expectedRevision));
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/revisions/${revisionId}/restore?${params}`, {
        method: 'POST',
        headers: getHeaders()
    });
    const restored = await manuscriptWriteResponse(response);
    const chapter = restored.writtenBooks?.find(book => book.id === bookId)?.chapters.find(item => item.id === chapterId);
    if (!chapter || (mode === 'withdraw' && (chapter.status !== 'draft' || chapter.scheduledAt))
        || restored.savedChapterRevision === undefined
        || (expectedRevision !== undefined && restored.savedChapterRevision <= expectedRevision)) {
        throw new Error('WordWeft didn’t confirm this restore. Check the current draft and release before trying again.');
    }
    return restored;
}

export async function getWriterAnalytics(bookId?: string): Promise<WriterAnalytics> {
    const query = bookId ? `?bookId=${encodeURIComponent(bookId)}` : '';
    const response = await fetch(`${API_BASE_URL}/writer/analytics${query}`, { headers: getHeaders() });
    return await handleResponse(response);
}

export async function getWriterQuickStart(): Promise<{ characters: boolean; mentions: boolean; atmosphere: boolean; planning: boolean }> {
    return handleResponse(await fetch(`${API_BASE_URL}/writer/quickstart`, { headers: getHeaders(), cache: 'no-store' }));
}

export async function deleteBook(bookId: string): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    const data = await handleResponse(response);
    if (!Array.isArray(data?.writtenBooks) || data.writtenBooks.some((item: { id?: string } | null) => typeof item?.id !== 'string' || item.id === bookId)) {
        throw new Error('WordWeft didn’t confirm the story was deleted. It may still be in Studio. Check before trying again.');
    }
    return mapBackendUserToFrontend(data);
}

export async function deleteChapter(bookId: string, chapterId: string): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    const data = await handleResponse(response);
    const book = Array.isArray(data?.writtenBooks) ? data.writtenBooks.find((item: { id?: string } | null) => item?.id === bookId) : null;
    if (!Array.isArray(book?.chapters) || book.chapters.some((item: { id?: string } | null) => typeof item?.id !== 'string' || item.id === chapterId)) {
        throw new Error('WordWeft didn’t confirm the chapter was deleted. It may still be in this story. Check before trying again.');
    }
    return mapBackendUserToFrontend(data);
}

export async function getBookReviews(bookId: string, fresh = false): Promise<Review[]> {
    const response = await fetch(`${API_BASE_URL}/books/${encodeURIComponent(bookId)}/reviews`, fresh ? { cache: 'no-store' } : undefined);
    return await handleResponse(response, { requireArray: true });
}

export async function submitReview(userId: string, bookId: string, rating: number, comment: string): Promise<Review[]> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/reviews`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ rating, comment })
    });
    return await handleResponse(response);
}

export async function replyToReview(userId: string, bookId: string, reviewId: string, content: string): Promise<Review[]> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/reviews/${reviewId}/reply`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ content })
    });
    return await handleResponse(response);
}

export async function deleteReview(userId: string, bookId: string): Promise<Review[]> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/reviews`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    return await handleResponse(response);
}

// --- Comments API ---

export async function getChapterComments(bookId: string, chapterId: string, fresh = false): Promise<Comment[]> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/comments`, fresh ? { cache: 'no-store' } : undefined);
    return await handleResponse(response, { requireArray: true });
}

export async function addChapterComment(bookId: string, chapterId: string, paragraphIndex: number | null, content: string, parentId: string | null = null): Promise<Comment> {
    const response = await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/comments`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ paragraphIndex, content, parentId })
    });
    return await handleResponse(response);
}


// --- Character API ---

export async function getCharactersByBookId(bookId: string, chapterId?: string): Promise<Character[]> {
    const response = await fetch(`${API_BASE_URL}/characters/book/${encodeURIComponent(bookId)}${chapterId ? `?chapterId=${encodeURIComponent(chapterId)}` : ''}`, { headers: getHeaders() });
    return await handleResponse(response);
}

export async function createCharacter(character: any): Promise<Character> {
    const response = await fetch(`${API_BASE_URL}/characters`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(character)
    });
    return await handleResponse(response);
}

export async function updateCharacter(id: string, character: any): Promise<Character> {
    const response = await fetch(`${API_BASE_URL}/characters/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(character)
    });
    return await handleResponse(response);
}

export async function deleteCharacter(id: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/characters/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    await handleResponse(response, { allowEmpty: true, allowNull: true });
}

// --- Scene API ---

export async function getScenesByBookId(bookId: string): Promise<Scene[]> {
    const response = await fetch(`${API_BASE_URL}/scenes/book/${bookId}`, { headers: getHeaders() });
    return await handleResponse(response);
}

export async function getScenesByChapterId(chapterId: string): Promise<Scene[]> {
    const response = await fetch(`${API_BASE_URL}/scenes/chapter/${chapterId}`, { headers: getHeaders() });
    return await handleResponse(response);
}

export async function createScene(scene: any): Promise<Scene> {
    const response = await fetch(`${API_BASE_URL}/scenes`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(scene)
    });
    return await handleResponse(response);
}

export async function updateScene(id: string, scene: any): Promise<Scene> {
    const response = await fetch(`${API_BASE_URL}/scenes/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(scene)
    });
    return await handleResponse(response);
}

export async function deleteScene(id: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/scenes/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    await handleResponse(response, { allowEmpty: true, allowNull: true });
}

// --- Note API ---

export async function getNotesByBookId(bookId: string): Promise<Note[]> {
    const response = await fetch(`${API_BASE_URL}/notes/book/${bookId}`, { headers: getHeaders() });
    return await handleResponse(response);
}

export async function getNotesByChapterId(chapterId: string): Promise<Note[]> {
    const response = await fetch(`${API_BASE_URL}/notes/chapter/${chapterId}`, { headers: getHeaders() });
    return await handleResponse(response);
}

export async function createNote(note: any): Promise<Note> {
    const response = await fetch(`${API_BASE_URL}/notes`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(note)
    });
    return await handleResponse(response);
}

export async function updateNote(id: string, note: any): Promise<Note> {
    const response = await fetch(`${API_BASE_URL}/notes/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(note)
    });
    return await handleResponse(response);
}

export async function deleteNote(id: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/notes/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
    });
    await handleResponse(response, { allowEmpty: true, allowNull: true });
}



// --- File API ---

export async function uploadFile(formData: FormData, onProgress?: (percent: number) => void): Promise<{ filename: string, url: string }> {
    return uploadFormData(`${API_BASE_URL}/files/upload`, formData, {
        authorization: getHeaders()['Authorization'],
        onProgress,
    });
}

export async function uploadChapterImage(bookId: string, file: File, onProgress?: (percent: number) => void): Promise<{ filename: string, url: string }> {
    const formData = new FormData();
    formData.append('file', file);
    return uploadFormData(`${API_BASE_URL}/books/${encodeURIComponent(bookId)}/chapters/images`, formData, {
        authorization: getHeaders()['Authorization'],
        onProgress,
    });
}

// --- ImageKit API ---

export async function getImageKitAuth(uploadId?: string): Promise<{ token: string, expire: number, signature: string, publicKey: string }> {
    const suffix = uploadId ? `?uploadId=${encodeURIComponent(uploadId)}` : '';
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
    try {
        const response = await fetch(`${API_BASE_URL}/imagekit/auth${suffix}`, {
            headers: getHeaders(),
            signal: controller.signal,
            cache: 'no-store',
        });
        const auth = await handleResponse(response);
        if (!auth?.token || !auth?.signature || !auth?.expire || !auth?.publicKey) {
            throw createUploadError('The secure upload session could not be created.', response.status, 'missing_imagekit_auth_fields');
        }
        return auth;
    } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
            throw createUploadError('The secure upload service took too long to respond. Please retry.', 408, 'auth_timeout');
        }
        throw error;
    } finally {
        window.clearTimeout(timeoutId);
    }
}

export async function uploadImageToImageKit(
    file: File,
    auth: { token: string; expire: number; signature: string; publicKey: string },
    fileName: string,
    onProgress?: (percent: number) => void,
): Promise<{ url: string; fileId: string }> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('publicKey', auth.publicKey);
    formData.append('signature', auth.signature);
    formData.append('expire', String(auth.expire));
    formData.append('token', auth.token);
    formData.append('fileName', fileName || file.name || 'upload.jpg');

    const result = await uploadFormData<{ url?: string; fileId?: string }>(
        'https://upload.imagekit.io/api/v1/files/upload',
        formData,
        { onProgress, timeoutMs: 60_000 },
    );
    if (!result?.url || !result?.fileId) {
        throw createUploadError('The image service completed without returning a usable image.', 502, 'missing_image_result');
    }
    return { url: result.url, fileId: result.fileId };
}

export interface ImageUploadDiagnostic {
    uploadId: string;
    event: 'selected' | 'auth_ready' | 'uploaded' | 'failed';
    contentType?: string;
    sizeBytes?: number;
    httpStatus?: number;
    message?: string;
}

export async function reportImageUploadDiagnostic(event: ImageUploadDiagnostic): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/imagekit/events`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(event),
    });
    await handleResponse(response, { allowEmpty: true, allowNull: true });
}

function mapBackendUserToFrontend(backendData: any): User {
    const storedJoinDate = backendData.joinDate;
    let safeJoinDate = typeof storedJoinDate === 'string' ? storedJoinDate.trim() : '';
    if (Array.isArray(storedJoinDate)) {
        const [year, month, day] = storedJoinDate;
        if ([year, month, day].every(Number.isInteger) && year > 0 && year <= 9999 && month > 0 && month <= 12 && day > 0 && day <= 31) {
            const calendarDay = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const parsed = new Date(`${calendarDay}T00:00:00.000Z`);
            if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === calendarDay) safeJoinDate = calendarDay;
        }
    } else if (safeJoinDate) {
        const calendarDay = safeJoinDate.match(/^\d{4}-\d{2}-\d{2}(?=$|[T ])/u)?.[0];
        const parsed = calendarDay ? new Date(`${calendarDay}T00:00:00.000Z`) : new Date(safeJoinDate);
        if (!Number.isFinite(parsed.getTime()) || (calendarDay && parsed.toISOString().slice(0, 10) !== calendarDay)) safeJoinDate = '';
    }

    return {
        id: backendData.id,
        name: backendData.username || backendData.name,
        email: backendData.email,
        avatarUrl: backendData.avatarUrl,
        bio: backendData.bio,
        location: backendData.location,
        website: backendData.website,
        joinDate: safeJoinDate,
        isEmailVerified: backendData.isEmailVerified ?? true,
        publicReadingStats: typeof backendData.publicReadingStats === 'boolean' ? backendData.publicReadingStats : undefined,
        stats: backendData.stats && typeof backendData.stats === 'object' && !Array.isArray(backendData.stats) ? backendData.stats : undefined,
        socials: backendData.socials || {},
        favoriteGenres: backendData.favoriteGenres || [],
        communityInterests: backendData.communityInterests || [],
        communityBadges: backendData.communityBadges || [],
        following: backendData.following || [], // Should be list of IDs
        followersCount: backendData.followersCount ?? undefined,
        followingCount: backendData.followingCount ?? undefined,
        library: (backendData.library || []).map((shelf: any) => ({
            ...shelf,
            books: (shelf.books || []).map((book: any) => {
                const mappedBook = mapBackendBookToFrontend(book);
                return {
                    ...mappedBook,
                    progress: book.progress ?? 0,
                    addedDate: book.addedDate
                };
            })
        })),
        writtenBooks: (backendData.writtenBooks || []).map((book: any) => {
            if (!book) return book;
            const hasRoster = Array.isArray(book.chapters);
            const studioChapterRosterIncomplete = !hasRoster || book.chapters.some((chapter: any) =>
                typeof chapter?.id !== 'string' || !chapter.id.trim());
            return {
                ...mapBackendBookToFrontend(hasRoster ? book : { ...book, chapters: [] }),
                // Owners should not mistake a legacy fallback for a confirmed rating.
                ageRatingUnavailable: book.ageRating == null && !(book.isMature ?? book.mature),
                studioChapterRosterIncomplete,
            };
        }),
        hasSeenWritingDemo: backendData.hasSeenWritingDemo ?? false,
        notificationPreferences: backendData.notificationPreferences,
        dateOfBirth: backendData.dateOfBirth,
        allowMatureContent: backendData.allowMatureContent ?? false,
        roles: backendData.roles || []
    };
}

function normalizeBookWarnings(value: unknown): Book['contentWarnings'] {
    const values: unknown[] = Array.isArray(value) ? value : [value];
    return values.filter((warning): warning is string => typeof warning === 'string')
        .map(warning => warning.trim())
        .filter((warning): warning is Book['contentWarnings'][number] => Boolean(warning));
}

function mapBackendBookToFrontend(backendBook: any): Book {
    if (!backendBook) return backendBook;
    return {
        ...backendBook,
        genres: Array.isArray(backendBook.genres) ? backendBook.genres.filter((genre: unknown) => typeof genre === 'string' && genre.trim()) : [],
        isAIGenerated: backendBook.isAIGenerated ?? backendBook.aIGenerated ?? backendBook.aigenerated ?? backendBook.aiGenerated ?? false,
        isMature: backendBook.isMature ?? backendBook.mature ?? false,
        ageRating: backendBook.ageRating ?? ((backendBook.isMature ?? backendBook.mature) ? 'MATURE_18' : 'ALL_AGES'),
        readingStatus: typeof backendBook.readingStatus === 'string' && backendBook.readingStatus.trim() ? backendBook.readingStatus : undefined,
        contentWarnings: normalizeBookWarnings(backendBook.contentWarnings),
        chapters: (backendBook.chapters || []).filter((chapter: unknown) => chapter != null).map((chapter: any) => ({
            ...chapter,
            content: chapter.content || '',
            contentWarnings: normalizeBookWarnings(chapter.contentWarnings),
        })),
    };
}

function getOrCreateReaderSession(): string {
    const key = 'wordweft_reader_session';
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const sessionId = crypto.randomUUID();
    localStorage.setItem(key, sessionId);
    return sessionId;
}

export async function submitReport(data: { targetType: ReportTargetType; targetId: string; category: ReportCategory; description: string }): Promise<ContentReport> {
    const response = await fetch(`${API_BASE_URL}/reports`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(data) });
    return await handleResponse(response);
}

export async function getMyReports(): Promise<ContentReport[]> {
    const response = await fetch(`${API_BASE_URL}/reports/mine`, { headers: getHeaders() });
    return await handleResponse(response);
}


// --- Feedback ---

export const submitFeedback = async (feedbackData: Record<string, unknown>): Promise<{ message: string; id: string }> => {
    const response = await fetch(`${API_BASE_URL}/feedback`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(feedbackData),
    });
    if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Failed to submit feedback' }));
        throw new ApiError(err.error || 'Failed to submit feedback', response.status);
    }
    return response.json();
};

export const submitQuickFeedback = async (data: {
    feedbackType: string;
    rating?: number;
    shortResponse?: string;
    longResponse?: string;
    page?: string;
    feature?: string;
    sessionId?: string;
    contextData?: Record<string, unknown>;
}): Promise<{ message: string; id: string }> => {
    const response = await fetch(`${API_BASE_URL}/feedback/quick`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data),
    });
    if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Failed to submit feedback' }));
        throw new Error(err.error || 'Failed to submit feedback');
    }
    return response.json();
};

// --- Notifications API ---

export const getNotifications = async (page = 0, size = 20, type?: string): Promise<{
    notifications: AppNotification[];
    totalPages: number;
    totalElements: number;
    currentPage: number;
    hasNext: boolean;
}> => {
    const params = new URLSearchParams({ page: String(page), size: String(size) });
    if (type) params.append('type', type);
    const response = await fetch(`${API_BASE_URL}/notifications?${params}`, {
        headers: getHeaders(),
    });
    return handleResponse(response);
};

export const readUnreadNotificationCount = (rawCount: unknown): number | null => {
    const count = typeof rawCount === 'string' && /^\d+$/.test(rawCount.trim()) ? Number(rawCount) : rawCount;
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
};

export const getUnreadNotificationCount = async (fresh = false): Promise<number> => {
    const response = await fetch(`${API_BASE_URL}/notifications/unread-count`, {
        headers: getHeaders(),
        ...(fresh ? { cache: 'no-store' as const } : {}),
    });
    const data = await handleResponse(response);
    const count = readUnreadNotificationCount(data?.count);
    if (count === null) throw new Error('Unread notification count is unavailable.');
    return count;
};

const confirmNotificationRead = async (response: Response): Promise<void> => {
    const receipt = await handleResponse(response);
    if (receipt?.success !== true) {
        throw new ApiError('WordWeft couldn’t confirm that notifications were marked as read.', response.status, 'invalid_response');
    }
};

export const markNotificationRead = async (id: string): Promise<void> => {
    const response = await fetch(`${API_BASE_URL}/notifications/${id}/read`, {
        method: 'POST',
        headers: getHeaders(),
    });
    await confirmNotificationRead(response);
};

export const markAllNotificationsRead = async (): Promise<void> => {
    const response = await fetch(`${API_BASE_URL}/notifications/read-all`, {
        method: 'POST',
        headers: getHeaders(),
    });
    await confirmNotificationRead(response);
};

export const updateNotificationPreferences = async (prefs: NotificationPreferences): Promise<NotificationPreferences> => {
    const response = await fetch(`${API_BASE_URL}/users/preferences`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(prefs),
    });
    return handleResponse(response);
};

export const getNotificationStreamUrl = (): string => {
    const token = localStorage.getItem(JWT_KEY);
    return `${API_BASE_URL}/notifications/stream?token=${token}`;
};

// --- Search API ---

// Search cards omit unrated stories; normalize decimal strings without making up a rating.
const normalizeSearchBookDisplay = <T extends { title: string; rating: number; genres: unknown }>(book: T) => {
    const raw: unknown = book.rating;
    const value = typeof raw === 'number' ? raw
        : typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : NaN;
    const title = typeof book.title === 'string' && book.title.trim() ? book.title : 'Untitled story';
    const genres = Array.isArray(book.genres)
        ? book.genres.filter((genre): genre is string => typeof genre === 'string' && !!genre.trim())
        : [];
    return { ...book, title, genres, rating: Number.isFinite(value) && value >= 0 && value <= 5 ? value : 0 };
};

const normalizeSearchAuthorDisplay = <T extends { name: string }>(author: T) => ({
    ...author,
    name: typeof author.name === 'string' && author.name.trim() ? author.name : 'Unnamed author',
});

export const searchAutocomplete = async (query: string): Promise<SearchAutocompleteResponse> => {
    const response = await fetch(`${API_BASE_URL}/search/autocomplete?q=${encodeURIComponent(query)}`, { headers: getHeaders(), cache: 'no-store' });
    const result: SearchAutocompleteResponse = await handleResponse(response);
    const books = Array.isArray(result?.books)
        ? normalizeSearchPageItems(result.books, normalizeSearchBookDisplay) : { items: [], incompleteItems: true };
    const authors = Array.isArray(result?.authors)
        ? normalizeSearchPageItems(result.authors, normalizeSearchAuthorDisplay) : { items: [], incompleteItems: true };
    return {
        books: books.items, authors: authors.items,
        incompleteResults: books.incompleteItems || authors.incompleteItems || undefined,
        booksIncomplete: books.incompleteItems || undefined, authorsIncomplete: authors.incompleteItems || undefined,
    };
};

function normalizeSearchPageItems<T extends { id: string }>(items: T[], normalizer: (item: T) => T) {
    const valid = items.filter(item => item && typeof item.id === 'string' && item.id.trim());
    return { items: valid.map(normalizer), incompleteItems: valid.length !== items.length };
}

export const searchFull = async (
    query: string,
    type: 'all' | 'books' | 'authors' = 'all',
    page = 0,
    size = 12
): Promise<SearchFullResponse> => {
    const params = new URLSearchParams({
        q: query,
        type,
        page: String(page),
        size: String(size),
    });
    const response = await fetch(`${API_BASE_URL}/search?${params}`, { headers: getHeaders(), cache: 'no-store' });
    const result: SearchFullResponse = await handleResponse(response);
    if (!result) return result;
    return {
        ...result,
        ...(Array.isArray(result?.books?.items) ? { books: { ...result.books, ...normalizeSearchPageItems(result.books.items, normalizeSearchBookDisplay) } } : {}),
        ...(Array.isArray(result?.authors?.items) ? { authors: { ...result.authors, ...normalizeSearchPageItems(result.authors.items, normalizeSearchAuthorDisplay) } } : {}),
    };
};


export interface PublicationImpact {
    reviewToken: string;
    storyBecomesPublic: boolean;
    resultingAgeRating: string;
    chapters: { id: string; number: number; title: string; status: 'draft' | 'scheduled' | 'published'; scheduledAt?: string | null; contentWarnings: string[]; wordCount: number; disclaimerNote?: string; complete: boolean; changeType?: 'NEW' | 'UPDATE' | 'UNCHANGED' }[];
    privateUpdatesRemaining?: number;
}
export interface ChapterComparisonResult {
    baseline: import('../utils/chapterComparison').ChapterSnapshot | null;
    draft: import('../utils/chapterComparison').ChapterSnapshot;
    live: boolean; publishedAt?: string | null; editRevision: number;
}
export async function getChapterComparison(bookId: string, chapterId: string, review?: { releaseChapterId: string; reviewToken: string; includePublishedUpdates?: boolean }): Promise<ChapterComparisonResult> {
    const params = new URLSearchParams();
    if (review) { params.set('releaseChapterId', review.releaseChapterId); params.set('reviewToken', review.reviewToken); params.set('includePublishedUpdates', String(!!review.includePublishedUpdates)); }
    return handleResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/comparison${params.size ? `?${params}` : ''}`, { headers: getHeaders(), cache: 'no-store' }));
}
export async function getChapterEditSession(bookId: string, chapterId: string): Promise<import('../types').Chapter> {
    return handleResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/edit-session`, { headers: getHeaders(), cache: 'no-store' }));
}
export async function getPublicationImpact(bookId: string, chapterId: string, includePublishedUpdates = false): Promise<PublicationImpact> {
    const result: PublicationImpact = await handleResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/publication-impact?includePublishedUpdates=${includePublishedUpdates}`, { headers: getHeaders(), cache: 'no-store' }));
    if (!result || typeof result.reviewToken !== 'string' || !result.reviewToken.trim()
        || typeof result.storyBecomesPublic !== 'boolean'
        || typeof result.resultingAgeRating !== 'string' || !result.resultingAgeRating.trim()
        || !Array.isArray(result.chapters) || result.chapters.length === 0
        || result.chapters.some(chapter => !chapter || typeof chapter.id !== 'string' || !chapter.id.trim()
            || !Number.isSafeInteger(chapter.number) || chapter.number < 1 || typeof chapter.title !== 'string'
            || !['draft', 'scheduled', 'published'].includes(chapter.status) || typeof chapter.complete !== 'boolean'
            || !Array.isArray(chapter.contentWarnings) || chapter.contentWarnings.some(warning => typeof warning !== 'string'))
        || new Set(result.chapters.map(chapter => chapter.id)).size !== result.chapters.length) {
        throw new Error('WordWeft couldn’t verify the release review. Your manuscript is still here. Refresh the review before publishing.');
    }
    if (includePublishedUpdates && result.privateUpdatesRemaining === undefined) throw new Error('The publishing service needs an update before it can review a complete story release. Try again after the update.');
    return result;
}
export class UnconfirmedReleaseError extends Error {
    constructor() {
        super('WordWeft didn’t confirm the release. Check the story’s public status before reviewing and trying again.');
    }
}

export async function publishReviewed(bookId: string, chapterId: string, reviewToken: string, includePublishedUpdates = false): Promise<ManuscriptWriteResult> {
    const saved = await manuscriptWriteResponse(await fetch(`${API_BASE_URL}/books/${bookId}/chapters/${chapterId}/publish-reviewed`, {
        method: 'POST', headers: getHeaders(), body: JSON.stringify({ reviewToken, includePublishedUpdates }),
    }));
    const story = saved.writtenBooks?.find(book => book.id === bookId);
    const chapter = story?.chapters.find(item => item.id === chapterId);
    if (story?.publicationStatus !== 'published' || chapter?.status !== 'published' || chapter.hasUnpublishedChanges === true) {
        throw new UnconfirmedReleaseError();
    }
    return saved;
}

// Private passage tools are account-scoped by the server, never part of public story data.
export async function getPassageBookmarks(bookId: string): Promise<PassageBookmark[]> {
    const response = await fetch(`${API_BASE_URL}/reading/passages/${encodeURIComponent(bookId)}`, { headers: getHeaders(), cache: 'no-store' });
    return handleResponse(response);
}
export async function savePassageBookmark(bookId: string, chapterId: string, paragraphIndex: number, note: string): Promise<PassageBookmark> {
    const response = await fetch(`${API_BASE_URL}/reading/passages/${encodeURIComponent(bookId)}/${encodeURIComponent(chapterId)}/${paragraphIndex}`, { method: 'PUT', headers: getHeaders(), body: JSON.stringify({ note }) });
    return handleResponse(response);
}
export async function deletePassageBookmark(id: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/reading/passages/${encodeURIComponent(id)}`, { method: 'DELETE', headers: getHeaders() });
    if (!response.ok) await handleResponse(response);
}

export async function organizeLibraryBooks(bookIds: string[], shelfId: string, operation: 'ADD'|'REMOVE'): Promise<User> {
    const response = await fetch(`${API_BASE_URL}/library/books/shelves`, { method: 'POST', headers: getHeaders(), body: JSON.stringify({ bookIds, shelfId, operation }) });
    return mapBackendUserToFrontend(await handleResponse(response));
}

// Story Bible views are access-aware and never shared or persistently cached.
export async function getStoryBibleEntries(bookId: string, options: { chapterId?: string; characterId?: string; readerView?: boolean } = {}): Promise<StoryBibleEntry[]> {
    const params = new URLSearchParams();
    if (options.chapterId) params.set('chapterId', options.chapterId);
    if (options.characterId) params.set('characterId', options.characterId);
    if (options.readerView) params.set('readerView', 'true');
    const response = await fetch(`${API_BASE_URL}/story-bible/book/${encodeURIComponent(bookId)}?${params}`, { headers: getHeaders(), cache: 'no-store' });
    return handleResponse(response);
}
export async function saveStoryBibleEntry(entry: Omit<StoryBibleEntry, 'id'>, id?: string): Promise<StoryBibleEntry> {
    const response = await fetch(`${API_BASE_URL}/story-bible${id ? `/${encodeURIComponent(id)}` : ''}`, { method: id ? 'PUT' : 'POST', headers: getHeaders(), body: JSON.stringify(entry) });
    return handleResponse(response);
}
export async function deleteStoryBibleEntry(id: string): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/story-bible/${encodeURIComponent(id)}`, { method: 'DELETE', headers: getHeaders() });
    await handleResponse(response, { allowEmpty: response.status === 204 });
}
