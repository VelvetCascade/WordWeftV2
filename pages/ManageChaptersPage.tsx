import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';
import { useReleaseClock } from '../hooks/useReleaseClock';
import { chapterSearchNumber } from '../utils/chapterSearchNumber';
import { plainText } from '../seo/metadata.mjs';
import { storyUnpublishScheduleNotice } from '../utils/publishing';
import { ReleaseImpactDialog } from '../components/ReleaseImpactDialog';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { User, Chapter, Book, AgeRating, ContentWarning, StoryStatus } from '../types';
import { displayContentWarning } from '../components/ChapterDisclaimerModal';
import { ArrowLeftIcon, PlusIcon, PencilIcon, CheckCircleIcon, XMarkIcon, Cog6ToothIcon, TrashIcon, ShareIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { CharacterList } from '../components/CharacterList';
import { SceneList } from '../components/SceneList';
import { StoryBible } from '../components/StoryBible';
import { NoteList } from '../components/NoteList';
import { ImageUpload } from '../components/ImageUpload';
import { ShareModal } from '../components/ShareModal';
import { DisclosureMenu } from '../components/DisclosureMenu';
import { useDialog } from '../hooks/useDialog';
import { validateManuscriptFile } from '../utils/manuscriptImport';
import { importProgressCopy, type ImportProgressPhase } from '../utils/importProgress';
import { lockNavigation, navigatePath } from '../utils/navigation';
import { ArrowRight, ExternalLink, Plus, Search, Upload } from 'lucide-react';
import '../styles/writer-experience.css';
import { movePrivateChapter, parseImportUndo } from '../utils/writerExperience';
import { readOptionalSessionValue, writeOptionalSessionValue } from '../utils/optionalStorage';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
interface ManageChaptersPageProps {
    currentUser: User;
    bookId: string;
    onUserUpdate: (user: User) => void;
}

const genreSelectionKey = (value: string) => value.trim().normalize('NFC').toLocaleLowerCase();
const displayStoryGenre = (value: string) => decodeDisplayEntities(value).trim() || value;
const foldGenreSearch = (value: string) => displayStoryGenre(value).trim().toLocaleLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');

type Tab = 'chapters' | 'characters' | 'scenes' | 'notes' | 'bible';
const readableReleaseChapterTitle = (title: unknown) => {
    const decoded = typeof title === 'string' ? decodeDisplayEntities(title).trim() : '';
    // Invisible formatting can accompany a valid title, but it is not a title by itself.
    return decoded.replace(/[\s\u00AD\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu, '') ? decoded : '';
};
const releaseChapterTitle = (title: unknown) => readableReleaseChapterTitle(title) || 'Untitled chapter';
const chapterFilters = ['all', 'draft', 'published', 'scheduled', 'unknown'] as const;
type ChapterFilter = typeof chapterFilters[number];
const isManageChapterRoute = (bookId: string) => window.location.pathname === `/write/book/${bookId}/manage` && !['characters', 'scenes', 'notes', 'bible'].includes(new URLSearchParams(window.location.search).get('tab') || '');
function readChapterControls(bookId: string, ownerId: string): { search: string; filter: ChapterFilter } {
    const saved = readHistoryState().wordWeftStudioChapterControls;
    if (!isManageChapterRoute(bookId) || saved?.bookId !== bookId || saved?.ownerId !== ownerId) return { search: '', filter: 'all' };
    return { search: typeof saved.search === 'string' ? saved.search : '', filter: chapterFilters.includes(saved.filter) ? saved.filter : 'all' };
}

const RATING_SEVERITY: Record<AgeRating, number> = {
    'ALL_AGES': 0,
    'TEEN_13': 1,
    'MATURE_18': 2,
    'ADULT_21': 3,
};

const BOOK_CATEGORIES = [
    'Novel', 'Novella', 'Short Story', 'Poetry', 'Essay',
    'Anthology', 'Memoir', 'Biography', 'Self-Help', 'Graphic Novel',
    'Light Novel', 'Web Novel', 'Fan Fiction', 'Screenplay', 'Play',
    'Journal', 'Guide', 'Other'
];

const FINISH_STORY_GENRE_COMPOSITION = 'Finish typing the genre search before saving.';
const STORY_DETAILS_NAVIGATION_LOCK = 'Save or discard your story detail changes before leaving.';
const editableStoryStatus = (value: unknown): StoryStatus | '' =>
    value === 'Ongoing' || value === 'Hiatus' || value === 'Completed' ? value : '';

const EditBookModal: React.FC<{ isOpen: boolean; onClose: () => void; book: Book; currentUserDateOfBirth?: string; onUpdate: (updates: Partial<Book>) => Promise<void> }> = ({ isOpen, onClose, book, currentUserDateOfBirth, onUpdate }) => {
    const savedTitle = typeof book.title === 'string' ? book.title : '';
    const [title, setTitle] = useState(savedTitle);
    const [titleError, setTitleError] = useState(false);
    const storyTitleLimit = 100;
    const titleOverLimit = title.trim() !== savedTitle.trim() && title.trim().length > storyTitleLimit;
    const titleInput = useRef<HTMLInputElement>(null);
    const [description, setDescription] = useState(book.description || '');
    const [summary, setSummary] = useState(book.summary || '');
    const [summaryPasteWarning, setSummaryPasteWarning] = useState(0);
    const summaryPasteWarningRef = useRef<HTMLParagraphElement>(null);
    const summaryLimit = 200;
    const rawBookTags: unknown = book.tags;
    const savedStoryTags = Array.isArray(rawBookTags) ? rawBookTags.filter((tag): tag is string => typeof tag === 'string' && Boolean(tag.trim()))
        : typeof rawBookTags === 'string' ? rawBookTags.split(/[,،，、]/u).map(tag => tag.trim()).filter(Boolean) : [];
    const savedStoryTagsText = savedStoryTags.join(', ');
    const [tags, setTags] = useState(savedStoryTagsText);
    const [showAllTagPreviews, setShowAllTagPreviews] = useState(false);
    const firstExpandedTag = useRef<HTMLLIElement>(null);
    const tagPreviewLimit = 8;
    const [coverUrl, setCoverUrl] = useState(book.coverUrl);
    const [coverFileId, setCoverFileId] = useState<string | null>(book.coverFileId || null);
    const savedCategory = typeof book.category === 'string' ? book.category.trim() : '';
    const savedCustomCategory = savedCategory && !BOOK_CATEGORIES.includes(savedCategory) ? savedCategory : '';
    const [category, setCategory] = useState(savedCustomCategory ? 'Other' : savedCategory);
    const [customCategory, setCustomCategory] = useState(savedCustomCategory);
    const [customCategoryError, setCustomCategoryError] = useState(false);
    const customCategoryInput = useRef<HTMLInputElement>(null);
    const needsCustomCategory = category === 'Other' && savedCategory !== 'Other';
    const categoryForSave = category === 'Other' ? customCategory.trim() || (savedCategory === 'Other' ? 'Other' : '') : category;
    const savedReadingStatus = editableStoryStatus(book.readingStatus);
    const [readingStatus, setReadingStatus] = useState<StoryStatus | ''>(savedReadingStatus);
    const readingStatusKnown = readingStatus !== '';
    const readingStatusPicker = useRef<HTMLSelectElement>(null);
    const rawDisclosure: unknown = book.isAIGenerated;
    const savedDisclosure = rawDisclosure === true || rawDisclosure === 'true';
    const [isAIGenerated, setIsAIGenerated] = useState(savedDisclosure);
    const [genres, setGenres] = useState<string[]>(book.genres || []);
    const [allGenres, setAllGenres] = useState<string[]>([]);
    const [genreSearch, setGenreSearch] = useState('');
    const composingGenreSearch = useRef(false);
    const [genreSearchDraft, setGenreSearchDraft] = useState<string | null>(null);
    const genreSearchInput = useRef<HTMLInputElement>(null);
    const genreRetryControl = useRef<HTMLButtonElement>(null);
    const [genreAttempt, setGenreAttempt] = useState(0);
    const [genreStatus, setGenreStatus] = useState<'loading' | 'ready' | 'partial' | 'failed'>('loading');
    const savedAgeRating: AgeRating | '' = book.ageRatingUnavailable ? '' : book.ageRating || 'ALL_AGES';
    const [ageRating, setAgeRating] = useState<AgeRating | ''>(savedAgeRating);
    const ageRatingChanged = ageRating !== '' && ageRating !== savedAgeRating;
    const [contentWarnings, setContentWarnings] = useState<ContentWarning[]>(book.contentWarnings || []);
    const contentNoteLimit = 1000;
    const [notePasteWarning, setNotePasteWarning] = useState(0);
    const [customDisclaimer, setCustomDisclaimer] = useState(book.customDisclaimer || '');
    const [isSaving, setIsSaving] = useState(false);
    const savingDetails = useRef(false);
    const [isCoverUploading, setIsCoverUploading] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [discardDestination, setDiscardDestination] = useState<'close' | 'profile' | null>(null);
    const unlockDetails = useRef<(() => void) | null>(null);
    const [navigationReminder, setNavigationReminder] = useState(false);
    const editedTagKeys = new Set<string>();
    const parsedTags = tags === savedStoryTagsText ? savedStoryTags : tags.split(/[,،，、]/u).map(tag => tag.trim().normalize('NFC')).filter(tag => {
        if (!tag) return false;
        const key = tag.toLocaleLowerCase();
        if (editedTagKeys.has(key)) return false;
        editedTagKeys.add(key);
        return true;
    });
    const draftDetails = { title, description, summary, tags: parsedTags, coverUrl, coverFileId, category: categoryForSave, readingStatus, genres, ageRating, contentWarnings, customDisclaimer, isAIGenerated };
    const initialDetails = { title: savedTitle, description: book.description || '', summary: book.summary || '', tags: savedStoryTags, coverUrl: book.coverUrl, coverFileId: book.coverFileId || null, category: savedCategory, readingStatus: editableStoryStatus(book.readingStatus), genres: book.genres || [], ageRating: savedAgeRating, contentWarnings: book.contentWarnings || [], customDisclaimer: book.customDisclaimer || '', isAIGenerated: savedDisclosure };
    const isDirty = (needsCustomCategory && !customCategory.trim()) || JSON.stringify(draftDetails) !== JSON.stringify(initialDetails);
    const requestClose = () => { if (isSaving || isCoverUploading) return; if (isDirty) setDiscardDestination('close'); else onClose(); };
    const dialogRef = useDialog(isOpen, requestClose, !isSaving && !isCoverUploading);
    useEffect(() => {
        if (!isOpen || !isDirty) return;
        const unlock = lockNavigation(STORY_DETAILS_NAVIGATION_LOCK);
        unlockDetails.current = unlock;
        const explain = (event: Event) => {
            if ((event as CustomEvent<string>).detail === STORY_DETAILS_NAVIGATION_LOCK) setNavigationReminder(true);
        };
        window.addEventListener('wordweft:navigation-blocked', explain);
        return () => {
            window.removeEventListener('wordweft:navigation-blocked', explain);
            if (unlockDetails.current === unlock) {
                unlockDetails.current = null;
                unlock();
            }
        };
    }, [isOpen, isDirty]);
    useEffect(() => { if (!isOpen || !isDirty) setNavigationReminder(false); }, [isOpen, isDirty]);
    const openProfileSettings = () => {
        const unlock = unlockDetails.current;
        unlockDetails.current = null;
        unlock?.();
        onClose();
        navigatePath('/edit-profile?section=preferences&focus=birthday');
    };

    useEffect(() => {
        if (isOpen) {
            setTitle(savedTitle);
            setTitleError(false);
            setDescription(book.description || '');
            setSummary(book.summary || '');
            setSummaryPasteWarning(0);
            setTags(savedStoryTagsText);
            setShowAllTagPreviews(false);
            setDiscardDestination(null);
            setCoverUrl(book.coverUrl);
            setCoverFileId(book.coverFileId || null);
            setCategory(savedCustomCategory ? 'Other' : savedCategory);
            setCustomCategory(savedCustomCategory);
            setCustomCategoryError(false);
            setReadingStatus(editableStoryStatus(book.readingStatus));
            setGenres(book.genres || []);
            setAllGenres([]);
            setGenreSearch('');
            composingGenreSearch.current = false;
            setGenreSearchDraft(null);
            setAgeRating(savedAgeRating);
            setContentWarnings(book.contentWarnings || []);
            setCustomDisclaimer(book.customDisclaimer || '');
            setNotePasteWarning(0);
            setIsAIGenerated(savedDisclosure);
            setSaveError('');
            setIsSaving(false);
        }
    }, [isOpen, book.id]);

    useEffect(() => {
        if (!isOpen) return;
        let active = true;
        setGenreStatus('loading');
        api.getGenres().then(items => {
            if (!active) return;
            const validChoices = items.filter(item => typeof item === 'string' && item.trim().length > 0);
            if (validChoices.length || items.length === 0) setAllGenres(validChoices);
            setGenreStatus(validChoices.length === items.length ? 'ready' : validChoices.length ? 'partial' : 'failed');
        }).catch(() => { if (active) setGenreStatus('failed'); });
        return () => { active = false; };
    }, [isOpen, book.id, genreAttempt]);

    const minRequiredRating: AgeRating = useMemo(() => {
        let minimum: AgeRating = 'ALL_AGES';
        // Mirrors ContentAccessService.requiredRatingForWarnings. Other
        // warnings can still be visible to readers without raising this floor.
        for (const chapter of book.chapters || []) {
            for (const warning of chapter.contentWarnings || []) {
                const code = typeof warning === 'string' ? warning.trim().toUpperCase() : '';
                if (['GORE', 'SEXUAL_CONTENT', 'ABUSE', 'SELF_HARM'].includes(code)) return 'MATURE_18';
                if (['VIOLENCE', 'STRONG_LANGUAGE', 'SUBSTANCE_USE', 'DISCRIMINATION'].includes(code)) minimum = 'TEEN_13';
            }
        }
        return minimum;
    }, [book.chapters]);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (savingDetails.current || isSaving || isCoverUploading || !isDirty) return;
        if (composingGenreSearch.current) {
            setSaveError(FINISH_STORY_GENRE_COMPOSITION);
            genreSearchInput.current?.focus();
            return;
        }
        setSaveError('');
        if (titleOverLimit) {
            titleInput.current?.focus({ preventScroll: true });
            titleInput.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        if (!title.trim()) {
            setTitleError(true);
            titleInput.current?.focus({ preventScroll: true });
            titleInput.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        if (needsCustomCategory && !customCategory.trim()) {
            setCustomCategoryError(true);
            customCategoryInput.current?.focus();
            return;
        }
        if (ageRating !== '' && ageRatingChanged && RATING_SEVERITY[ageRating] < RATING_SEVERITY[minRequiredRating]) {
            setSaveError(`This story contains chapters requiring at least ${minRequiredRating === 'MATURE_18' ? 'Mature (18+)' : 'Teen (13+)'}. Choose that rating or higher.`);
            return;
        }
        if (ageRatingChanged && (ageRating === 'MATURE_18' || ageRating === 'ADULT_21') && !currentUserDateOfBirth) {
            setSaveError('Add your date of birth in Profile Settings before choosing an 18+ or 21+ rating.');
            return;
        }
        try {
            savingDetails.current = true;
            setIsSaving(true);
            await onUpdate({
                title: title.trim(),
                description,
                summary,
                tags: parsedTags,
                coverUrl,
                coverFileId,
                category: categoryForSave,
                ...(readingStatus ? { readingStatus } : {}),
                genres,
                ...(ageRating !== '' && ageRatingChanged ? { ageRating } : {}),
                contentWarnings,
                customDisclaimer,
                isAIGenerated
            });
            onClose();
        } catch (error) {
            setSaveError(error instanceof Error ? error.message : 'Story details could not be saved. Please try again.');
        } finally {
            savingDetails.current = false;
            setIsSaving(false);
        }
    };

    const selectedGenreKeys = new Set(genres.map(genreSelectionKey));
    const toggleGenre = (g: string) => {
        const key = genreSelectionKey(g);
        setGenres(previous => previous.some(genre => genreSelectionKey(genre) === key)
            ? previous.filter(genre => genreSelectionKey(genre) !== key) : [...previous, g]);
    };

    if (!isOpen) return null;

    const genreQuery = foldGenreSearch(genreSearch);
    const filteredGenres = allGenres.filter(genre => foldGenreSearch(genre).includes(genreQuery));
    const noMatchInPartialGenres = (genreStatus === 'failed' || genreStatus === 'partial') &&
        genreSearchDraft === null && !!genreQuery && filteredGenres.length === 0;
    const clearGenreSearch = () => {
        setGenreSearch('');
        genreSearchInput.current?.focus({ preventScroll: true });
    };
    const dismissGenreSearch = (event: React.KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (composingGenreSearch.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
            event.stopPropagation();
            return;
        }
        if (!genreSearch && !event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) clearGenreSearch();
    };

    return (
        <div className="ww-studio-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onMouseDown={event => { if (event.target === event.currentTarget && !isSaving && !isCoverUploading) requestClose(); }}>
            <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="story-details-title" aria-busy={isSaving || isCoverUploading} className="ww-story-details-dialog bg-white dark:bg-dark-surface w-full max-w-2xl rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
                <div className="ww-story-details-header p-6 border-b dark:border-dark-border flex justify-between items-center">
                    <h3 id="story-details-title" tabIndex={-1} data-dialog-focus className="text-xl font-bold dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Story details</h3>
                    <button onClick={requestClose} disabled={isSaving || isCoverUploading} aria-label="Close story details"><XMarkIcon className="w-6 h-6 text-gray-500 dark:text-gray-300" /></button>
                </div>
                <div className="ww-story-details-scroll p-6 overflow-y-auto">
                    {isDirty && navigationReminder && <p className="ww-planning-help mb-4 font-semibold" role="status">Story details stayed open to protect your edits. Save your changes, or close this window and choose whether to discard them.</p>}
                    <form id="edit-book-form" onSubmit={handleSave}><fieldset disabled={isSaving} className="ww-pending-fields space-y-4">
                        <div>
                            <label htmlFor="story-details-name" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Title</label>
                            <input id="story-details-name" dir="auto" ref={titleInput} value={title} aria-invalid={titleError || titleOverLimit || undefined} aria-describedby={titleError ? 'story-details-title-error' : 'story-details-title-length'} onChange={event => { setTitle(event.target.value); if (event.target.value.trim()) setTitleError(false); }} className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border" required />
                            <p id="story-details-title-length" role={titleOverLimit ? 'status' : undefined} className="mt-1 text-xs text-text-body dark:text-dark-text-body">{title.trim().length.toLocaleString()}/{storyTitleLimit.toLocaleString()} characters{titleOverLimit ? ' · Shorten the title to save changes.' : ''}</p>
                            {titleError && <p id="story-details-title-error" role="alert" className="mt-1 text-sm font-semibold text-danger dark:text-red-300">Give your story a title.</p>}
                        </div>
                        <ImageUpload 
                            value={coverUrl}
                            onChange={(url, fileId) => {
                                setCoverUrl(url);
                                setCoverFileId(fileId);
                            }}
                            label="Book Cover"
                            fallbackUrl="/images/unchosen-story-cover.svg"
                            disclosePreviewFailure
                            aspectRatio={2/3}
                            cropShape="rect"
                            onBusyChange={setIsCoverUploading}
                            disabled={isSaving}
                        />
                        <div>
                            <label htmlFor="story-details-summary" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Short introduction (optional)</label>
                            <input id="story-details-summary" dir="auto" value={summary} maxLength={summaryLimit} aria-describedby={summaryPasteWarning ? 'story-details-summary-limit story-details-summary-paste' : 'story-details-summary-limit'} onChange={event => {
                                setSummary(event.target.value);
                                setSummaryPasteWarning(0);
                            }} onKeyDown={event => {
                                if (event.key !== 'Escape' || !summaryPasteWarning || event.defaultPrevented ||
                                    event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                                    event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (!event.repeat) setSummaryPasteWarning(0);
                            }} onPaste={event => {
                                const field = event.currentTarget;
                                const raw = event.clipboardData.getData('text/plain');
                                const pasted = raw.replace(/[\r\n]+/g, ' ');
                                const start = field.selectionStart ?? field.value.length;
                                const end = field.selectionEnd ?? start;
                                const excess = Math.max(0, field.value.length - (end - start) + pasted.length - summaryLimit);
                                setSummaryPasteWarning(excess);
                                if (excess > 0 || pasted !== raw) event.preventDefault();
                                if (excess > 0) requestAnimationFrame(() => {
                                    const warning = summaryPasteWarningRef.current;
                                    const scrollArea = warning?.closest('.ww-story-details-scroll');
                                    if (document.activeElement !== field || !warning || !scrollArea) return;
                                    const view = scrollArea.getBoundingClientRect();
                                    // Reveal the warning without scrolling the text field out of reach.
                                    const shift = Math.min(warning.getBoundingClientRect().bottom - view.bottom + 6,
                                        field.getBoundingClientRect().top - view.top - 6);
                                    if (shift > 0) scrollArea.scrollTop += shift;
                                });
                                if (excess === 0 && pasted !== raw) {
                                    field.setRangeText(pasted, start, end, 'end');
                                    setSummary(field.value);
                                }
                            }} className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border" />
                            <p id="story-details-summary-limit" className="mt-1 text-xs text-text-body dark:text-dark-text-body">{summary.length.toLocaleString()}/{summaryLimit.toLocaleString()} characters</p>
                            {summaryPasteWarning > 0 && <p ref={summaryPasteWarningRef} id="story-details-summary-paste" role="status" className="mt-1 text-sm font-semibold text-danger dark:text-red-300">Nothing was pasted. Shorten the introduction by {summaryPasteWarning.toLocaleString()} {summaryPasteWarning === 1 ? 'character' : 'characters'} to fit.</p>}
                        </div>
                        <div>
                            <label htmlFor="story-details-tags" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Tags (optional)</label>
                            <input id="story-details-tags" dir="auto" value={tags} onKeyDown={event => {
                                // Editing a tag should not submit all story details.
                                if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.preventDefault();
                            }} onChange={event => setTags(event.target.value)} className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border" aria-describedby={parsedTags.length ? "story-details-tags-help story-details-tags-count" : "story-details-tags-help"} />
                            <p id="story-details-tags-help" className="mt-1 text-xs text-text-body dark:text-dark-text-body">Separate tags with commas.</p>
                            {parsedTags.length > 0 && <div className="mt-2">
                                <p id="story-details-tags-count" role="status" className="text-xs text-text-body dark:text-dark-text-body">{parsedTags.length.toLocaleString()} {parsedTags.length === 1 ? 'tag' : 'tags'} ready to save</p>
                                <ul id="story-details-tag-preview" aria-label="Tag preview" className="mt-1 flex list-none flex-wrap gap-1.5 p-0">{(showAllTagPreviews ? parsedTags : parsedTags.slice(0, tagPreviewLimit)).map((tag, index) => <li key={index} ref={index === tagPreviewLimit ? firstExpandedTag : undefined} tabIndex={index === tagPreviewLimit ? -1 : undefined} className="max-w-full rounded-full border px-2 py-1 text-xs [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2"><bdi dir="auto">{tag}</bdi></li>)}</ul>
                                {parsedTags.length > tagPreviewLimit && <button type="button" className="mt-1 min-h-11 font-semibold underline focus-visible:outline focus-visible:outline-2" aria-expanded={showAllTagPreviews} aria-controls="story-details-tag-preview" onClick={event => {
                                    const expand = !showAllTagPreviews;
                                    const trigger = event.currentTarget;
                                    const keyboard = event.detail === 0 && document.activeElement === trigger;
                                    setShowAllTagPreviews(expand);
                                    if (keyboard) requestAnimationFrame(() => {
                                        if (!trigger.isConnected || document.activeElement !== trigger) return;
                                        const target = expand ? firstExpandedTag.current : trigger;
                                        target?.focus({ preventScroll: true });
                                        target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                                    });
                                }}>{showAllTagPreviews ? 'Show fewer tags' : `Show all ${parsedTags.length.toLocaleString()} tags`}</button>}
                            </div>}
                        </div>
                        <div>
                            <label htmlFor="story-details-description" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Description</label>
                            <textarea id="story-details-description" dir="auto" value={description} onChange={e => setDescription(e.target.value)} rows={4} className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border" />
                        </div>
                        <div>
                            <label htmlFor="story-details-category" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Category</label>
                            <select
                                id="story-details-category"
                                value={category}
                                onChange={event => {
                                    const select = event.currentTarget;
                                    setCategory(select.value);
                                    setCustomCategoryError(false);
                                    const pane = select.closest<HTMLElement>('.ww-story-details-scroll');
                                    if (select.value === 'Other' && pane) {
                                        revealPlanningFieldFeedback(select, 'story-details-custom-category', { element: pane });
                                    }
                                }}
                                className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich appearance-none bg-[url('data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2020%2020%22%20fill%3D%22%236b7280%22%3E%3Cpath%20fill-rule%3D%22evenodd%22%20d%3D%22M5.293%207.293a1%201%200%20011.414%200L10%2010.586l3.293-3.293a1%201%200%20111.414%201.414l-4%204a1%201%200%2001-1.414%200l-4-4a1%201%200%20010-1.414z%22%20clip-rule%3D%22evenodd%22%2F%3E%3C%2Fsvg%3E')] bg-[length:1.25rem] bg-[right_0.5rem_center] bg-no-repeat"
                            >
                                <option value="">Select a category...</option>
                                {BOOK_CATEGORIES.map(cat => (
                                    <option key={cat} value={cat}>{cat}</option>
                                ))}
                            </select>
                            {category === 'Other' && <div className="mt-3">
                                <label htmlFor="story-details-custom-category" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Custom format</label>
                                <input id="story-details-custom-category" ref={customCategoryInput} dir="auto" value={customCategory} required={needsCustomCategory}
                                    aria-invalid={customCategoryError || undefined} aria-describedby={customCategoryError ? 'story-details-custom-hint story-details-custom-error' : 'story-details-custom-hint'}
                                    onInvalid={() => setCustomCategoryError(true)} onChange={event => { setCustomCategory(event.target.value); setCustomCategoryError(false); }}
                                    className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border" placeholder="e.g., Verse serial" />
                                <p id="story-details-custom-hint" className="mt-1 text-xs text-text-body dark:text-dark-text-body">Enter the name of the format readers should see.</p>
                                {customCategoryError && <p id="story-details-custom-error" className="mt-1 text-xs font-semibold text-danger dark:text-red-300" role="alert">Enter a custom format name.</p>}
                            </div>}
                        </div>
                        <div>
                            <label htmlFor="story-details-status" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Story status</label>
                            <select ref={readingStatusPicker} id="story-details-status" aria-describedby="story-details-status-help" value={readingStatus} onChange={e => setReadingStatus(editableStoryStatus(e.target.value))} className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border">
                                {!readingStatusKnown && <option value={readingStatus}>Current status unavailable</option>}
                                <option value="Ongoing">Ongoing</option>
                                <option value="Hiatus">On hiatus</option>
                                <option value="Completed">Completed</option>
                            </select>
                            <p id="story-details-status-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                {readingStatusKnown ? <>{readingStatus === 'Hiatus' ? 'Updates are paused.' : readingStatus === 'Completed' ? 'The story is finished.' : 'New chapters are expected.'} Readers can see this status. You can change it any time.</> : 'WordWeft couldn’t identify the saved status. Choose one if you want to update it.'}
                            </p>
                            {!savedReadingStatus && readingStatusKnown && <button type="button"
                                className="min-h-11 font-semibold underline focus-visible:outline focus-visible:outline-2"
                                onClick={() => { setReadingStatus(''); readingStatusPicker.current?.focus({ preventScroll: true }); }}>
                                Leave saved status unchanged
                            </button>}
                        </div>
                        <div>
                            <label htmlFor="story-details-genres" className="block text-sm font-bold mb-2 dark:text-dark-text-body">Genres</label>
                            {genres.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 mb-3">
                                    {genres.map(g => (
                                        <button key={g} type="button" aria-label={`Remove ${displayStoryGenre(g)}`} onClick={event => {
                                            const chip = event.currentTarget;
                                            if (event.detail === 0 && document.activeElement === chip) {
                                                const sibling = chip.nextElementSibling ?? chip.previousElementSibling;
                                                const target = sibling instanceof HTMLButtonElement ? sibling : genreSearchInput.current;
                                                target?.focus({ preventScroll: true });
                                                requestAnimationFrame(() => {
                                                    if (target?.isConnected && document.activeElement === target) target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                                                });
                                            }
                                            toggleGenre(g);
                                        }} className="inline-flex min-w-0 max-w-full items-center gap-1 px-2.5 py-1 rounded-full text-start text-xs font-bold bg-primary text-white cursor-pointer hover:bg-primary/80 transition-colors">
                                            <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{displayStoryGenre(g)}</span> <span className="shrink-0 text-white/70" aria-hidden="true">×</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                            <input
                                id="story-details-genres"
                                ref={genreSearchInput}
                                type="text"
                                dir="auto"
                                placeholder="Search genres..."
                                value={genreSearchDraft ?? genreSearch}
                                onCompositionStart={event => {
                                    composingGenreSearch.current = true;
                                    setGenreSearchDraft(event.currentTarget.value);
                                }}
                                onCompositionEnd={event => {
                                    if (!composingGenreSearch.current) return;
                                    composingGenreSearch.current = false;
                                    setSaveError(previous => previous === FINISH_STORY_GENRE_COMPOSITION ? '' : previous);
                                    setGenreSearch(event.currentTarget.value);
                                    setGenreSearchDraft(null);
                                }}
                                onChange={event => {
                                    if (composingGenreSearch.current) setGenreSearchDraft(event.currentTarget.value);
                                    else setGenreSearch(event.currentTarget.value);
                                }}
                                onKeyDown={event => {
                                    dismissGenreSearch(event);
                                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                                        event.preventDefault();
                                        if (noMatchInPartialGenres && !composingGenreSearch.current && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                                            const retry = genreRetryControl.current;
                                            retry?.focus({ preventScroll: true });
                                            retry?.scrollIntoView({ block: 'center', behavior: 'instant' });
                                        }
                                    }
                                }}
                                aria-keyshortcuts={genreSearchDraft === null && genreSearch ? noMatchInPartialGenres ? 'Enter Escape' : 'Escape' : undefined}
                                aria-describedby={noMatchInPartialGenres ? 'story-details-partial-genre-matches' : undefined}
                                className="w-full p-2 mb-2 rounded-lg border text-sm dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich focus:ring-1 focus:ring-accent focus:border-accent"
                            />
                            {genreSearchDraft === null && genreSearch && <button type="button" className="mb-2 min-h-11 rounded-lg border px-3 text-sm font-semibold text-text-body hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-dark-text-body dark:hover:bg-white/10" onClick={clearGenreSearch} onKeyDown={dismissGenreSearch}>Clear genre search</button>}
                            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto pr-1">
                                {filteredGenres.map(g => (
                                    <button key={g} type="button" aria-pressed={selectedGenreKeys.has(genreSelectionKey(g))} onClick={() => toggleGenre(g)} dir="auto" className={`inline-flex min-w-0 max-w-full items-center gap-1 px-3 py-1 rounded-full text-start text-xs font-bold transition-colors ${selectedGenreKeys.has(genreSelectionKey(g)) ? 'bg-primary text-white' : 'bg-gray-100 dark:bg-dark-surface-alt dark:text-dark-text-body hover:bg-gray-200 dark:hover:bg-dark-border'}`}>
                                        {selectedGenreKeys.has(genreSelectionKey(g)) && <span aria-hidden="true" data-genre-selected-mark className="shrink-0">✓</span>}
                                        <bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{displayStoryGenre(g)}</bdi>
                                    </button>
                                ))}
                                {genreStatus === 'loading' && <p className="text-sm text-text-body dark:text-dark-text-body" role="status">Loading genre choices…</p>}
                                {(genreStatus === 'failed' || genreStatus === 'partial') && <div className="text-sm text-text-body dark:text-dark-text-body">
                                    <p role="alert">{genreStatus === 'partial' ? 'Some genre choices couldn’t be shown.' : 'Genre choices could not load.'} Your selected genres are kept.{genreStatus === 'failed' && allGenres.length > 0 && ' The choices already loaded are still available.'}</p>
                                    {noMatchInPartialGenres && <p id="story-details-partial-genre-matches" role="status" className="mt-1">No matches in the genres loaded so far. Press Enter in the search field to go to Retry loading genres.</p>}
                                    <button ref={genreRetryControl} type="button" className="min-h-11 font-semibold underline" onKeyDown={event => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }} onClick={event => {
                                        if (event.detail === 0) genreSearchInput.current?.focus({ preventScroll: true });
                                        setGenreAttempt(value => value + 1);
                                    }}>Retry loading genres</button>
                                </div>}
                                {genreStatus === 'ready' && filteredGenres.length === 0 && <p className="text-xs text-text-body dark:text-dark-text-body py-2">{genreSearch.trim() ? 'No genres match your search.' : 'No genre choices are available right now.'}</p>}
                            </div>
                        </div>
                        <div className="pt-2 border-t dark:border-dark-border mt-4">
                            <label htmlFor="story-details-rating" className="block text-sm font-bold mb-1 dark:text-dark-text-body">Age rating</label>
                            <select id="story-details-rating" value={ageRating} aria-describedby={!ageRating ? 'story-details-rating-unavailable' : undefined} onChange={e => setAgeRating(e.target.value as AgeRating | '')} className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border">
                                {savedAgeRating === '' && <option value="">Saved rating unavailable</option>}
                                <option value="ALL_AGES" disabled={RATING_SEVERITY[minRequiredRating] > RATING_SEVERITY['ALL_AGES']}>Everyone</option>
                                <option value="TEEN_13" disabled={RATING_SEVERITY[minRequiredRating] > RATING_SEVERITY['TEEN_13']}>Teen 13+</option>
                                <option value="MATURE_18">Mature 18+</option>
                                <option value="ADULT_21">Adult 21+</option>
                            </select>
                            {!ageRating && <p id="story-details-rating-unavailable" className="mt-1 text-xs text-text-body dark:text-dark-text-body">
                                No saved rating was returned. You can leave it unchanged or choose a rating.
                            </p>}
                            {RATING_SEVERITY[minRequiredRating] > RATING_SEVERITY['ALL_AGES'] && (
                                <p className="text-xs text-amber-800 dark:text-amber-400 mt-1 font-medium">
                                    ⚠️ Chapters in this story contain content warnings requiring at least {minRequiredRating === 'MATURE_18' ? 'Mature (18+)' : 'Teen (13+)'}.
                                </p>
                            )}
                            {ageRatingChanged && (ageRating === 'MATURE_18' || ageRating === 'ADULT_21') && !currentUserDateOfBirth && (
                                <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-semibold">
                                    Date of birth is required before setting this rating. Add it in <a href="/edit-profile?section=preferences&focus=birthday" className="inline-flex min-h-11 items-center underline" onClick={event => {
                                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                                        event.preventDefault();
                                        if (isSaving || isCoverUploading) return;
                                        if (isDirty) setDiscardDestination('profile');
                                        else openProfileSettings();
                                    }}>Profile Settings</a>.
                                </p>
                            )}
                            <p id="story-details-content-warnings" className="block text-sm font-bold mt-4 mb-2 dark:text-dark-text-body">Content warnings</p>
                            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="story-details-content-warnings" aria-describedby="story-details-warning-count">
                                {(['VIOLENCE','GORE','STRONG_LANGUAGE','SEXUAL_CONTENT','ABUSE','SELF_HARM','SUBSTANCE_USE','GRIEF','DISCRIMINATION','FLASHING_IMAGES','OTHER'] as ContentWarning[]).map(w => <button key={w} type="button" aria-pressed={contentWarnings.includes(w)} onClick={() => setContentWarnings(prev => prev.includes(w) ? prev.filter(x => x !== w) : [...prev, w])} className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs ${contentWarnings.includes(w) ? 'bg-primary text-white' : 'bg-gray-100 dark:bg-dark-surface-alt'}`}>{contentWarnings.includes(w) && <span aria-hidden="true" data-warning-selected>✓</span>}{displayContentWarning(w)}</button>)}
                            </div>
                            <p id="story-details-warning-count" role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">{contentWarnings.length.toLocaleString()} {contentWarnings.length === 1 ? 'warning' : 'warnings'} selected.</p>
                            <label htmlFor="story-details-note" className="block text-sm font-bold mt-4 mb-1 dark:text-dark-text-body">Author’s content note</label>
                            <textarea id="story-details-note" dir="auto" value={customDisclaimer} aria-describedby={notePasteWarning ? 'story-details-note-audience story-details-note-limit story-details-note-paste' : 'story-details-note-audience story-details-note-limit'} onChange={event => {
                                setCustomDisclaimer(event.target.value);
                                setNotePasteWarning(0);
                            }} onKeyDown={event => {
                                if (event.key !== 'Escape' || !notePasteWarning || event.defaultPrevented ||
                                    event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
                                    event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (!event.repeat) setNotePasteWarning(0);
                            }} onPaste={event => {
                                const field = event.currentTarget;
                                const pasted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
                                const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                                const excess = Math.max(0, field.value.length - selected + pasted.length - contentNoteLimit);
                                setNotePasteWarning(excess);
                                if (excess > 0) {
                                    event.preventDefault();
                                    const pane = field.closest<HTMLElement>('.ww-story-details-scroll');
                                    if (pane) revealPlanningFieldFeedback(field, 'story-details-note-paste', { element: pane });
                                }
                            }} maxLength={contentNoteLimit} rows={3} className="w-full p-2 rounded-lg border dark:bg-dark-surface-alt dark:border-dark-border" placeholder="Optional context for readers" />
                            <p id="story-details-note-audience" className="mt-1 text-xs text-text-body dark:text-dark-text-body">Readers can see this note with the story’s content guidance. Use it for context you want to share publicly.</p>
                            <p id="story-details-note-limit" className="mt-1 text-xs text-text-body dark:text-dark-text-body">{customDisclaimer.length.toLocaleString()}/{contentNoteLimit.toLocaleString()} characters</p>
                            {notePasteWarning > 0 && <p id="story-details-note-paste" role="status" className="mt-1 text-sm font-semibold text-danger dark:text-red-300">Nothing was pasted. Shorten the copied text by {notePasteWarning.toLocaleString()} {notePasteWarning === 1 ? 'character' : 'characters'} to fit.</p>}
                        </div>
                        <div className="pt-2 border-t dark:border-dark-border mt-4">
                            <label htmlFor="editIsAIGenerated" className="flex items-center gap-3 cursor-pointer py-2 max-[240px]:flex-col max-[240px]:items-start">
                                <div className="relative shrink-0">
                                    <input type="checkbox" id="editIsAIGenerated" className="sr-only" aria-labelledby="story-details-disclosure-label" aria-describedby="story-details-disclosure-help" checked={isAIGenerated} onChange={e => setIsAIGenerated(e.target.checked)} />
                                    <div className={`block w-10 h-6 rounded-full transition-colors ${isAIGenerated ? 'bg-accent' : 'bg-gray-200 dark:bg-dark-surface-alt'}`}></div>
                                    <div className={`dot absolute left-1 top-1 w-4 h-4 rounded-full transition-transform ${isAIGenerated ? 'translate-x-4' : ''}`}></div>
                                </div>
                                <div className="min-w-0 text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]">
                                    <p id="story-details-disclosure-label" className="font-sans font-bold text-sm flex items-center gap-1.5"><span aria-hidden="true" className="shrink-0">✨</span><span className="min-w-0">AI Generated Content</span></p>
                                    <p id="story-details-disclosure-help" className="text-xs text-text-body dark:text-dark-text-body">Flag this book as containing AI-generated text or structure. This only labels the story; it does not change your writing.</p>
                                </div>
                            </label>
                        </div>
                    </fieldset></form>
                </div>
                <div className="ww-story-details-footer p-6 border-t dark:border-dark-border flex justify-end gap-3">
                    {!isDirty && <p id="story-details-no-edits" className="mr-auto text-xs text-text-body dark:text-dark-text-body">No unsaved story detail changes.</p>}
                    {saveError && <p id="story-details-save-error" dir="auto" className="mr-auto min-w-0 max-w-sm text-xs font-semibold text-red-600 dark:text-red-400 [overflow-wrap:anywhere]" role="alert">{saveError}</p>}
                    <button onClick={requestClose} disabled={isSaving || isCoverUploading} className="px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100 rounded-lg disabled:opacity-50">Cancel</button>
                    <button form="edit-book-form" type="submit" aria-describedby={saveError ? "story-details-save-error" : !isDirty ? "story-details-no-edits" : undefined} disabled={isCoverUploading || !isDirty} aria-disabled={isSaving || isCoverUploading || !isDirty} className="px-4 py-2 text-sm font-bold text-white bg-accent hover:bg-primary rounded-lg disabled:opacity-50 aria-disabled:opacity-50">
                        {isCoverUploading ? 'Uploading cover…' : isSaving ? 'Saving…' : 'Save Changes'}
                    </button>
                </div>
            </div>
            <ConfirmDialog isOpen={!!discardDestination} title="Discard story detail changes?" cancelLabel="Keep editing" message={discardDestination === 'profile' ? 'Your story details have not been saved. Keep editing to retain them, or discard them and open Profile Settings.' : 'Your changes have not been saved. Keep editing to save them, or discard them to close story details.'} confirmLabel={discardDestination === 'profile' ? 'Discard and open Profile Settings' : 'Discard changes'} processingLabel="Discarding…" onConfirm={discardDestination === 'profile' ? openProfileSettings : onClose} onCancel={() => setDiscardDestination(null)} />
        </div>
    );
};

// --- Confirmation Dialog ---
const ConfirmDialog: React.FC<{
    isOpen: boolean;
    title: string;
    message: React.ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    processingLabel?: string;
    isProcessing?: boolean;
    tone?: 'danger' | 'warning' | 'primary';
    error?: string;
    onConfirm: () => void;
    onCancel: () => void;
}> = ({ isOpen, title, message, confirmLabel = 'Delete', cancelLabel = 'Cancel', processingLabel = 'Deleting…', isProcessing = false, tone = 'danger', error, onConfirm, onCancel }) => {
    const dialogRef = useDialog(isOpen, onCancel, !isProcessing);
    const descriptionId = React.useId();
    const errorId = React.useId();
    if (!isOpen) return null;
    return (
        <div className="ww-studio-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onMouseDown={event => { if (event.target === event.currentTarget && !isProcessing) onCancel(); }}>
            <div ref={dialogRef} tabIndex={-1} className="ww-studio-dialog bg-white dark:bg-dark-surface w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl shadow-2xl p-6 max-[270px]:px-3" role="alertdialog" aria-label={title} aria-describedby={descriptionId} aria-modal="true" aria-busy={isProcessing}>
                <h3 className="text-lg font-bold text-text-rich dark:text-dark-text-rich mb-2">{title}</h3>
                <p id={descriptionId} className="text-sm text-text-body dark:text-dark-text-body mb-6">{message}</p>
                {error && <p id={errorId} role="alert" dir="auto" className="ww-studio-alert [overflow-wrap:anywhere]">{error}</p>}
                <div className="sticky bottom-0 z-10 flex justify-end gap-3 border-t border-border bg-white py-2 dark:border-dark-border dark:bg-dark-surface max-[270px]:flex-col max-[270px]:gap-1.5">
                    <button onClick={onCancel} disabled={isProcessing} className="px-4 py-2 text-sm font-bold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-dark-surface-alt rounded-lg transition-colors disabled:opacity-50 max-[270px]:px-1 max-[270px]:[overflow-wrap:anywhere]">{cancelLabel}</button>
                    <button
                        type="button"
                        onClick={() => { if (!isProcessing) onConfirm(); }}
                        aria-disabled={isProcessing || undefined}
                        aria-busy={isProcessing || undefined}
                        aria-describedby={error ? errorId : undefined}
                        className={`min-w-28 rounded-lg px-4 py-2 text-sm font-bold text-white transition-colors aria-disabled:cursor-wait aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[270px]:min-w-0 max-[270px]:px-1 max-[270px]:[overflow-wrap:anywhere] ${
                            tone === 'primary'
                                ? 'bg-primary hover:bg-primary/90'
                                : tone === 'warning'
                                    ? 'bg-amber-800 hover:bg-amber-900'
                                    : 'bg-red-600 hover:bg-red-700'
                        }`}
                    >
                        {isProcessing ? processingLabel : confirmLabel}
                    </button>
                </div>
            </div>
        </div>
    );
};

const PublishStoryDialog: React.FC<{
    isOpen: boolean;
    chapters: Chapter[];
    chapterRosterIncomplete: boolean;
    onReturnToChapterList: () => void;
    isPublishing: boolean;
    onClose: () => void;
    onPublish: (chapterIds: string[]) => void;
    resumeSelection?: string[];
}> = ({ isOpen, chapters, chapterRosterIncomplete, onReturnToChapterList, isPublishing, onClose, onPublish, resumeSelection }) => {
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const dialogRef = useDialog(isOpen, onClose, !isPublishing);

    const hasKnownStatus = (chapter: Chapter) => chapter.status === 'draft' || chapter.status === 'scheduled' || chapter.status === 'published';
    const isComplete = (chapter: Chapter) => Boolean(hasKnownStatus(chapter) && (
        readableReleaseChapterTitle(chapter.title)
        && (typeof chapter.content === 'string' && plainText(chapter.content.replace(/&#(?:160|x[aA]0);/gi, ' ')).replace(/[\u200B-\u200D\uFEFF]/g, '').trim() || chapter.wordCount > 0)
    ));

    useEffect(() => {
        if (!isOpen) return;
        if (chapterRosterIncomplete) { setSelectedIds([]); return; }
        const contiguous: string[] = [];
        for (const chapter of chapters) {
            if (!isComplete(chapter)) break;
            contiguous.push(chapter.id);
        }
        // An unavailable cutoff must never silently widen the reviewed release.
        const exactPrefix = resumeSelection?.every((id, index) => contiguous[index] === id);
        setSelectedIds(resumeSelection ? (exactPrefix ? resumeSelection : []) : contiguous);
    }, [isOpen, chapters, chapterRosterIncomplete, resumeSelection]);

    if (!isOpen) return null;

    const firstIncompleteIndex = chapters.findIndex(chapter => !isComplete(chapter));
    const selectedLast = chapters[selectedIds.length - 1];
    const toggleThrough = (index: number, checked: boolean) => {
        if (checked) {
            setSelectedIds(chapters.slice(0, index + 1).map(chapter => chapter.id));
        } else {
            setSelectedIds(chapters.slice(0, index).map(chapter => chapter.id));
        }
    };

    return (
        <div className="ww-studio-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onMouseDown={event => { if (event.target === event.currentTarget && !isPublishing) onClose(); }}>
            <section ref={dialogRef} tabIndex={-1} className="ww-studio-dialog w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-dark-surface" role="dialog" aria-modal="true" aria-labelledby="publish-story-title">
                <header className="border-b p-5 dark:border-dark-border">
                    <h3 id="publish-story-title" tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 text-xl font-bold text-text-rich dark:text-dark-text-rich">Publish story</h3>
                </header>
                <div role="region" aria-label="Release instructions and chapters" tabIndex={0} className="ww-publish-story-chapters max-h-[55vh] space-y-2 overflow-y-auto p-5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2">
                    {chapterRosterIncomplete ? <div role="status" className="space-y-2 text-sm text-text-body dark:text-dark-text-body">
                        <p className="font-semibold">Full chapter list unavailable</p>
                        <p>WordWeft can’t verify which chapters belong in this release. Return to Chapters and use Retry chapter list.</p>
                    </div> : <>
                    {chapters.length > 0 && <p className="mt-1 text-sm text-text-body dark:text-dark-text-body">Choose the last chapter in this release. New chapters and saved updates to earlier published chapters are reviewed together. Later drafts stay private.</p>}
                    <p role="status" className={selectedIds.length === 0 && chapters.length > 0 ? "mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body" : "sr-only"}>{selectedIds.length === 0 && chapters.length > 0 ? firstIncompleteIndex === 0 ? (hasKnownStatus(chapters[0]) ? "Finish the first chapter before reviewing a release." : "Confirm the first chapter’s status before reviewing a release.") : "Select a chapter to review what will be released." : ""}</p>
                    <p role="status" className={selectedLast ? "pb-2 text-sm font-semibold text-text-body dark:text-dark-text-body [overflow-wrap:anywhere]" : "sr-only"}>{selectedLast && <>Release ends with Chapter {selectedIds.length.toLocaleString()}: <bdi dir="auto">{releaseChapterTitle(selectedLast.title)}</bdi></>}</p>
                    {chapters.length === 0 && <p className="text-sm font-semibold text-text-body dark:text-dark-text-body">Create a chapter before publishing this story.</p>}
                    {chapters.map((chapter, index) => {
                        const complete = isComplete(chapter);
                        const prefixComplete = firstIncompleteIndex < 0 || index < firstIncompleteIndex;
                        const checked = selectedIds.includes(chapter.id);
                        const rowId = `publish-story-chapter-${encodeURIComponent(chapter.id)}`;
                        return (
                            <label key={chapter.id} className={`flex items-start gap-3 rounded-xl border p-3 ${prefixComplete ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'} dark:border-dark-border`}>
                                <input
                                    type="checkbox"
                                    className="mt-1 h-4 w-4 accent-primary"
                                    aria-labelledby={`${rowId}-title`}
                                    aria-describedby={`${rowId}-details${complete && !prefixComplete ? ` ${rowId}-blocked` : ''}`}
                                    checked={checked}
                                    disabled={!prefixComplete || isPublishing}
                                    onChange={event => toggleThrough(index, event.target.checked)}
                                />
                                <span className="min-w-0">
                                    <strong id={`${rowId}-title`} className="block truncate text-sm text-text-rich dark:text-dark-text-rich">{(index + 1).toLocaleString()}. <bdi dir="auto">{releaseChapterTitle(chapter.title)}</bdi></strong>
                                    <small id={`${rowId}-details`} className="text-text-body dark:text-dark-text-body">{complete ? `${chapterWords(chapter.wordCount)} · ${chapter.status === 'published' ? chapter.hasUnpublishedChanges ? 'Saved updates' : 'Published' : chapter.status === 'scheduled' ? 'Scheduled' : 'Private draft'}` : hasKnownStatus(chapter) ? !readableReleaseChapterTitle(chapter.title) ? 'Add a visible chapter title before publishing.' : 'Add chapter content before publishing.' : 'Publication status unavailable. Refresh before including this chapter.'}</small>
                                    {complete && !prefixComplete && <small id={`${rowId}-blocked`} className="mt-1 block font-semibold text-text-body dark:text-dark-text-body">{hasKnownStatus(chapters[firstIncompleteIndex]) ? 'Finish' : 'Confirm the status of'} Chapter {(firstIncompleteIndex + 1).toLocaleString()} before including this one.</small>}
                                </span>
                            </label>
                        );
                    })}
                    </>}
                </div>
                <footer className="flex items-center justify-end gap-3 border-t p-5 dark:border-dark-border">
                    <button type="button" onClick={chapterRosterIncomplete ? onReturnToChapterList : onClose} disabled={isPublishing} className="rounded-lg px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-dark-surface-alt">{chapterRosterIncomplete ? "Back to chapter list" : "Cancel"}</button>
                    <button type="button" onClick={() => onPublish(selectedIds)} disabled={isPublishing || chapterRosterIncomplete || selectedIds.length === 0} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                        {isPublishing ? 'Publishing…' : 'Review selected release'}
                    </button>
                </footer>
            </section>
        </div>
    );
};

function importedImageSummary(embeddedImages: number, uploadedImages: number): string {
    if (!embeddedImages) return '';
    const placed = `${uploadedImages} of ${embeddedImages} embedded ${embeddedImages === 1 ? 'image' : 'images'} added.`;
    return uploadedImages < embeddedImages ? `${placed} You can add missing images in the chapter editor.` : placed;
}

const ImportCharacterReviewDialog: React.FC<{
    candidates: string[];
    embeddedImages: number;
    uploadedImages: number;
    retryNotice?: string;
    isSaving: boolean;
    onClose: () => void;
    onCreate: (names: string[]) => void;
}> = ({ candidates, embeddedImages, uploadedImages, retryNotice, isSaving, onClose, onCreate }) => {
    const [selected, setSelected] = useState<string[]>([]);
    const dialogRef = useDialog(true, onClose, !isSaving);
    useEffect(() => setSelected(previous => retryNotice ? previous.filter(name => candidates.includes(name)) : []), [candidates, retryNotice]);
    return (
        <div className="ww-studio-dialog-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={event => { if (event.target === event.currentTarget && !isSaving) onClose(); }}>
            <section ref={dialogRef} tabIndex={-1} className="ww-studio-dialog w-full max-w-lg rounded-t-3xl bg-white p-5 shadow-2xl dark:bg-dark-surface sm:rounded-2xl" role="dialog" aria-modal="true" aria-labelledby="import-review-title">
                <h3 id="import-review-title" className="text-xl font-bold text-text-rich dark:text-dark-text-rich">Import complete</h3>
                <p className="mt-1 text-sm text-text-body dark:text-dark-text-body">
                    {retryNotice ? 'Choose which remaining names to retry. Your imported chapters are already saved.' : 'We also found names that may be characters. Choose any you want to add to the story bible.'}
                </p>
                {embeddedImages > 0 && <p className="mt-2 text-sm text-text-body dark:text-dark-text-body">{importedImageSummary(embeddedImages, uploadedImages)}</p>}
                {retryNotice && <p id="import-review-retry" role="alert" className="ww-studio-alert mt-3">{retryNotice}</p>}
                <div className="ww-import-review-candidates my-5 max-h-64 space-y-2 overflow-y-auto">
                    {candidates.map(name => (
                        <label key={name} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 dark:border-dark-border">
                            <input type="checkbox" disabled={isSaving} checked={selected.includes(name)} onChange={() => setSelected(current => current.includes(name) ? current.filter(value => value !== name) : [...current, name])} className="h-4 w-4 accent-primary" />
                            <span className="font-semibold text-text-rich dark:text-dark-text-rich">{name}</span>
                        </label>
                    ))}
                </div>
                <div className="flex justify-end gap-3">
                    <button type="button" onClick={onClose} disabled={isSaving} className="rounded-lg px-4 py-2 text-sm font-bold text-gray-600">Not now</button>
                    <button type="button" onClick={() => { if (!isSaving) onCreate(selected); }} disabled={selected.length === 0} aria-disabled={isSaving || undefined} aria-describedby={retryNotice ? "import-review-retry" : undefined} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-50 aria-disabled:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:focus-visible:outline-white">{isSaving ? 'Adding…' : `Add ${selected.length || ''} ${selected.length === 1 ? 'character' : 'characters'}`.trim()}</button>
                </div>
            </section>
        </div>
    );
};

type RejectedManuscriptReplacement = { name: string; reason: string };
const ManuscriptPreflightDialog: React.FC<{ file: File; preview: api.ManuscriptPreflight | null; error: string; replacementError?: RejectedManuscriptReplacement; needsAnotherFile: boolean; onClose: () => void; onConfirm: () => void; onRetry: () => void; onChooseFile: () => void }> = ({ file, preview, error, replacementError, needsAnotherFile, onClose, onConfirm, onRetry, onChooseFile }) => {
    const dialogRef = useDialog(true, onClose);
    const headingRef = React.useRef<HTMLHeadingElement>(null);
    const currentFile = React.useRef(file);
    const replacementPicker = React.useRef<HTMLButtonElement>(null);
    React.useLayoutEffect(() => {
        const picker = replacementPicker.current;
        if (replacementError && picker && dialogRef.current) {
            revealPlanningFieldFeedback(picker, 'import-preview-replacement-error', {
                element: dialogRef.current, stickyEnd: '.ww-import-preview-actions',
            });
        }
    }, [replacementError, dialogRef]);
    React.useLayoutEffect(() => {
        const replacedFile = currentFile.current !== file;
        currentFile.current = file;
        if (replacedFile && document.activeElement === document.body) {
            headingRef.current?.focus({ preventScroll: true });
            headingRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }, [file]);
    const retryFocus = React.useRef(false);
    const retryButton = React.useRef<HTMLButtonElement>(null);
    React.useEffect(() => {
        if (!retryFocus.current || (!error && !preview)) return;
        retryFocus.current = false;
        if (error && document.activeElement === headingRef.current) retryButton.current?.focus();
    }, [error, preview]);
    const retryCheck = (event: React.MouseEvent<HTMLButtonElement>) => {
        retryFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
        headingRef.current?.focus();
        onRetry();
    };
    const knownWordCounts = preview?.chapters.flatMap(chapter => {
        const count = knownChapterMetric(chapter.wordCount);
        return count === null ? [] : [count];
    }) ?? [];
    const wordCount = knownWordCounts.reduce((sum, count) => sum + count, 0);
    const embeddedImageCount = knownChapterMetric(preview?.embeddedImages);
    const visibleImportWarnings = [...new Set(preview?.warnings.map(warning => warning.trim()).filter(Boolean) ?? [])];
    const wordCountLabel = preview?.chapters.length && (!knownWordCounts.length || !Number.isSafeInteger(wordCount))
        ? 'Word count unavailable'
        : `${wordCount.toLocaleString()} ${knownWordCounts.length < (preview?.chapters.length ?? 0) ? 'known ' : ''}${wordCount === 1 ? 'word' : 'words'}`;
    return (
        <div className="ww-studio-dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
            <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="import-preview-title" className="ww-import-preview bg-white dark:bg-dark-surface rounded-2xl p-6 max-w-xl w-full max-h-[90vh] overflow-y-auto">
                <h2 ref={headingRef} id="import-preview-title" tabIndex={-1} data-dialog-focus aria-describedby="import-preview-file" className="text-xl font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Review manuscript import</h2>
                <p id="import-preview-file" className="[overflow-wrap:anywhere]"><bdi dir="auto">{file.name}</bdi> · {file.size < 1024 ? `${file.size.toLocaleString()} ${file.size === 1 ? 'byte' : 'bytes'}`
                    : `${(file.size / 1024).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB`}</p>
                {!preview && !error && <p role="status">Checking chapter boundaries and images…</p>}
                {error && <div>
                    <p id="import-preview-error" role="alert" dir="auto" className="[overflow-wrap:anywhere]">{error}</p>
                    <div className="flex flex-wrap items-center gap-x-4">
                        {!needsAnotherFile && <button ref={retryButton} type="button" className="ww-studio-text-link min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            aria-describedby="import-preview-error import-preview-file" onClick={retryCheck}>Check manuscript again</button>}
                        <button ref={needsAnotherFile ? retryButton : undefined} type="button" className="ww-studio-text-link min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            aria-describedby="import-preview-error" onClick={onChooseFile}>Choose another manuscript</button>
                    </div>
                </div>}
                {preview && <>
                    {replacementError && <p id="import-preview-replacement-error" role="alert" className="ww-studio-alert !block [overflow-wrap:anywhere]">Couldn’t switch to <bdi dir="auto">{replacementError.name}</bdi>. <span dir="auto">{replacementError.reason}</span> Still reviewing <bdi dir="auto">{file.name}</bdi>.</p>}
                    <button ref={replacementPicker} type="button" aria-describedby={replacementError ? 'import-preview-replacement-error' : undefined} onClick={onChooseFile} className="ww-studio-text-link min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Choose another manuscript</button>
                    <p id="import-preview-chapter-total">{preview.chapters.length.toLocaleString()} {preview.chapters.length === 1 ? 'chapter' : 'chapters'} · {wordCountLabel}{preview.embeddedImages == null || embeddedImageCount === 0 ? '' : embeddedImageCount !== null
                        ? ` · ${embeddedImageCount.toLocaleString()} embedded ${embeddedImageCount === 1 ? 'image' : 'images'}` : ' · Image count unavailable'}</p>
                    {preview.chapters.length > 0 ? <p id="import-preview-draft-scope">These chapters will be added after your existing manuscript as private drafts. Your current chapters stay saved.</p> : <p role="status">No chapters were found. Choose another manuscript to continue; your current chapters stay saved.</p>}
                    {visibleImportWarnings.length > 0 && <section aria-labelledby="import-warning-heading">
                        <h3 id="import-warning-heading" className="font-semibold">Import warnings</h3>
                        <ul className="ww-import-preview-warnings [overflow-wrap:anywhere]">{visibleImportWarnings.map(warning => <li key={warning} dir="auto" className="text-start">{warning}</li>)}</ul>
                    </section>}
                    {preview.chapters.length > 8 && <div className="my-2 flex flex-wrap gap-2">
                        {(['first', 'last'] as const).map(which => <button key={which} type="button" className="ww-studio-text-link min-h-11 focus-visible:outline focus-visible:outline-2" onClick={() => {
                            const dialog = dialogRef.current;
                            const item = dialog?.querySelector<HTMLElement>(`.ww-import-preview-chapters li:${which}-child`);
                            if (!dialog || !item) return;
                            item.focus({ preventScroll: true });
                            item.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                            const actions = dialog.querySelector<HTMLElement>('.ww-import-preview-actions');
                            const bottom = item.getBoundingClientRect().bottom;
                            if (actions && bottom + 8 > actions.getBoundingClientRect().top) {
                                dialog.scrollBy({ top: bottom + 8 - actions.getBoundingClientRect().top, behavior: 'instant' });
                            }
                        }}>Jump to {which} chapter</button>)}
                    </div>}
                    {preview.chapters.length > 0 && <ol tabIndex={0} aria-label="Chapters in this manuscript" className="ww-import-preview-chapters focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{preview.chapters.map((chapter, index) => <li key={index} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2"><span>{(index + 1).toLocaleString()}. <bdi dir="auto">{releaseChapterTitle(chapter.title)}</bdi></span><small>{chapterWords(chapter.wordCount)}</small></li>)}</ol>}
                    {preview.chapters.length > 0 && <p>You can undo the whole imported chapter batch while every imported chapter is unchanged and private.</p>}
                </>}
                <div className="ww-import-preview-actions sticky bottom-0 z-10 mt-6 flex flex-wrap justify-end gap-3 border-t border-gray-200 bg-white py-3 dark:border-dark-border dark:bg-dark-surface">
                    <button className="min-h-11 px-4 py-2" onClick={onClose}>Cancel import</button>
                    <button className="ww-studio-primary" disabled={!preview || preview.chapters.length === 0} aria-describedby={preview && preview.chapters.length > 0 ? `import-preview-file import-preview-chapter-total import-preview-draft-scope${replacementError ? ' import-preview-replacement-error' : ''}` : undefined} onClick={onConfirm}>{preview?.chapters.length ? `Import ${preview.chapters.length.toLocaleString()} private ${preview.chapters.length === 1 ? 'draft' : 'drafts'}` : 'Import private drafts'}</button>
                </div>
            </div>
        </div>
    );
};

const confirmedNewPrivateDrafts = (chapters: Chapter[] | undefined, prior: ReadonlySet<string>): Chapter[] | null => {
    if (!Array.isArray(chapters)) return null;
    const byId = new Map<string, Chapter>();
    for (const chapter of chapters) {
        const id = typeof chapter?.id === 'string' ? chapter.id.trim() : '';
        if (!id || byId.has(id)) return null;
        byId.set(id, chapter);
    }
    if ([...prior].some(id => !byId.has(id))) return null;
    const added = [...byId.entries()].filter(([id]) => !prior.has(id)).map(([, chapter]) => chapter);
    return added.every(chapter => chapter.status === 'draft' && !chapter.publishedAt) ? added : null;
};

function hasUniqueChapterAddresses(chapters: readonly Chapter[]): boolean {
    const ids = new Set<string>();
    for (const chapter of chapters) {
        const address = typeof chapter?.id === 'string' ? chapter.id.trim() : '';
        if (!address || ids.has(address)) return false;
        ids.add(address);
    }
    return true;
}

const chapterRowTitle = (chapter: Chapter, index: number, chapterNumbersUnconfirmed = false) =>
    (typeof chapter.title === 'string' ? decodeDisplayEntities(chapter.title).trim() : '') || (chapterNumbersUnconfirmed ? 'Untitled chapter' : `Chapter ${(index + 1).toLocaleString()}`);

const ManagedChapterReleaseTime: React.FC<{ value?: string | null }> = ({ value }) => {
    const timestamp = typeof value === 'string' ? value.trim() : '';
    const hasFullReleaseTime = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?: ?[+-]\d{2}:?\d{2}|Z)$/iu.test(timestamp);
    const when = hasFullReleaseTime ? Date.parse(timestamp) : NaN;
    const prefix = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/iu.exec(timestamp)?.[0];
    const calendar = prefix ? new Date(prefix + 'T00:00:00Z') : null;
    const validCalendar = !calendar || (Number.isFinite(calendar.getTime()) && calendar.toISOString().slice(0, 10) === prefix);
    const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
    const floatingTime = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value.trim());
    const month = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(timestamp) ? new Date(`${timestamp}-01T00:00:00Z`) : null;
    const nextMonth = month ? new Date(month) : null;
    if (nextMonth) nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    // A date without a known time zone has passed only once it has ended even in UTC−12.
    const dateWithoutZone = (dateOnly || floatingTime) && validCalendar ? calendar : null;
    const cutoff = nextMonth ? nextMonth.getTime() + 12 * 3_600_000
        : dateWithoutZone ? dateWithoutZone.getTime() + 36 * 3_600_000 : validCalendar ? when : NaN;
    const clock = useReleaseClock(cutoff);
    const passed = cutoff <= clock;
    if (month) {
        return <span className="ww-manage-scheduled-time">{passed && <>Scheduled month passed: </>}<time dateTime={timestamp}>{month.toLocaleDateString(undefined, {
            year: 'numeric', month: 'long', timeZone: 'UTC',
        })}</time> · {passed ? 'Publication not confirmed' : 'Release day and time unavailable'}</span>;
    }
    if (dateWithoutZone && prefix) return <span className="ww-manage-scheduled-time">
        {passed && <>Scheduled date passed: </>}<time dateTime={prefix}>{dateWithoutZone.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })}</time> · {passed ? 'Publication not confirmed' : floatingTime ? 'Release time zone unavailable' : 'Release time unavailable'}
    </span>;
    if (!validCalendar || !Number.isFinite(when)) return <span className="ww-manage-scheduled-time">Release time unavailable</span>;
    return <span className="ww-manage-scheduled-time">{passed && <>Scheduled time passed: </>}<time dateTime={new Date(when).toISOString()}>{new Date(when).toLocaleString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset',
    })}</time>{passed && ' · Publication not confirmed'}</span>;
};

const isChapterMetric = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const knownChapterMetric = (raw: unknown) => {
    const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
    return isChapterMetric(value) ? value : null;
};
const chapterWords = (raw: unknown) => {
    const count = knownChapterMetric(raw);
    return count !== null ? `${count.toLocaleString()} ${count === 1 ? 'word' : 'words'}` : 'Word count unavailable';
};
const chapterViews = (count: unknown) => {
    const value = typeof count === 'string' && /^\d+$/.test(count.trim()) ? Number(count) : count;
    return isChapterMetric(value) ? `${value.toLocaleString()} ${value === 1 ? 'view' : 'views'}` : 'Views unavailable';
};

const ChapterListItem: React.FC<{ chapter: Chapter, bookId: string, index: number, chapterTitleShared?: boolean, chapterNumbersUnconfirmed?: boolean, hasAmbiguousAddress?: boolean, canSharePublicly: boolean, isBusy?: boolean, duplicating?: boolean, checkingCopy?: boolean, copyNeedsCheck?: boolean, moving?: boolean, rowActionError?: string, rowActionErrorTitle?: string, movedPosition?: number, onPublishToggle: () => void, onCancelSchedule: () => void, onDelete: () => void, onShare: () => void, onDuplicate: React.MouseEventHandler<HTMLButtonElement>, onMove: (direction: -1 | 1, origin?: HTMLElement | null) => void, canMoveUp: boolean, canMoveDown: boolean, previousChapterTitle?: string, nextChapterTitle?: string, chapterCount: number }> = ({ chapter, bookId, index, chapterTitleShared = false, chapterNumbersUnconfirmed = false, hasAmbiguousAddress = false, canSharePublicly, isBusy = false, duplicating = false, checkingCopy = false, copyNeedsCheck = false, moving = false, rowActionError, rowActionErrorTitle, movedPosition, onPublishToggle, onCancelSchedule, onDelete, onShare, onDuplicate, onMove, canMoveUp, canMoveDown, previousChapterTitle, nextChapterTitle, chapterCount }) => (
    hasAmbiguousAddress || typeof chapter.id !== 'string' || !chapter.id.trim() ? <div className="ww-manage-chapter-card rounded-lg border p-4">
        <p className="text-xs text-text-body dark:text-dark-text-body">{chapterNumbersUnconfirmed ? 'Chapter number unavailable' : `Chapter ${(index + 1).toLocaleString()}`}</p>
        <h4 dir="auto" tabIndex={-1} data-unopenable-chapter-result aria-describedby={`studio-chapter-no-address-${index}`} className="my-1 rounded-sm font-semibold [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]">{chapterRowTitle(chapter, index, chapterNumbersUnconfirmed)}</h4>
        <p id={`studio-chapter-no-address-${index}`} className="text-sm text-text-body dark:text-dark-text-body">{hasAmbiguousAddress ? 'More than one chapter uses this address. This chapter can’t be opened or changed here.' : 'Chapter address unavailable. This chapter can’t be opened or changed here.'}</p>
    </div> :
    <div className="ww-manage-chapter-card ww-arrive-quiet flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-white dark:bg-dark-surface rounded-lg border dark:border-dark-border group hover:border-accent/30 transition-colors gap-4">
        <div className="ww-manage-chapter-main flex items-center gap-4">
            <span id={`studio-chapter-number-${encodeURIComponent(chapter.id)}`} className="font-sans font-bold text-gray-400 dark:text-gray-500 w-6 text-center">{chapterNumbersUnconfirmed ? <><span className="sr-only">Chapter number unavailable</span><span aria-hidden="true">—</span></> : <><span className="sr-only">Chapter </span>{(index + 1).toLocaleString()}</>}</span>
            <div className="ww-manage-chapter-copy">
                <a data-studio-chapter-link aria-describedby={`studio-chapter-number-${encodeURIComponent(chapter.id)}`} href={`/write/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(chapter.id.trim())}/edit`}><h4 tabIndex={-1} id={`studio-chapter-title-${encodeURIComponent(chapter.id)}`} aria-describedby={movedPosition ? `studio-chapter-moved-${encodeURIComponent(chapter.id)}` : undefined} dir="auto" className="text-left font-sans font-semibold text-text-rich dark:text-dark-text-rich">{chapterRowTitle(chapter, index, chapterNumbersUnconfirmed)}</h4></a>
                <div className="ww-manage-chapter-meta flex items-center gap-2 mt-1">
                    <span className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-sm flex-shrink-0 ${chapter.status === 'published' ? 'bg-green-100 text-green-800' : chapter.status === 'scheduled' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-600 dark:bg-dark-surface-alt dark:text-gray-400'}`}>
                        {chapter.status === 'draft' ? 'Private draft' : chapter.status === 'published' ? 'Published' : chapter.status === 'scheduled' ? 'Scheduled' : 'Status unavailable'}
                    </span>
                    <p className="min-w-0 text-xs text-gray-500 dark:text-gray-400 truncate max-[240px]:whitespace-normal max-[240px]:[overflow-wrap:anywhere] max-[240px]:text-clip">{chapterWords(chapter.wordCount)}</p>
                    {chapter.status === 'published' && <p className="ww-manage-chapter-mobile-reads">{chapterViews(chapter.viewCount)}</p>}
                    {chapter.status === 'scheduled' && <ManagedChapterReleaseTime value={chapter.scheduledAt} />}
                    {chapter.hasUnpublishedChanges === true && <p className="min-w-0 text-xs font-semibold text-amber-700 max-[240px]:[overflow-wrap:anywhere]">Unpublished changes</p>}
                </div>
                {movedPosition && <p id={`studio-chapter-moved-${encodeURIComponent(chapter.id)}`} role="status" className="mt-2 text-sm font-semibold [overflow-wrap:anywhere]">“<bdi dir="auto">{chapterRowTitle(chapter, index, chapterNumbersUnconfirmed)}</bdi>” moved to chapter {movedPosition.toLocaleString()}.</p>}
                {duplicating && <p role="status" className="mt-2 text-sm [overflow-wrap:anywhere]">Creating a private copy of <bdi dir="auto">{chapterRowTitle(chapter, index, chapterNumbersUnconfirmed)}</bdi>…</p>}
                {checkingCopy && <p role="status" className="mt-2 text-sm">Checking the saved chapter list…</p>}
                {moving && <p role="status" className="mt-2 text-sm [overflow-wrap:anywhere]">Moving <bdi dir="auto">{chapterRowTitle(chapter, index, chapterNumbersUnconfirmed)}</bdi>…</p>}
                {rowActionError && <p role="alert" className="ww-studio-alert mt-2 text-sm">{rowActionErrorTitle && <>Could not move <bdi dir="auto">{rowActionErrorTitle}</bdi>. </>}<bdi dir="auto" className="[overflow-wrap:anywhere]">{rowActionError}</bdi></p>}
            </div>
        </div>
        <span className="ww-manage-chapter-reads">{chapter.status === 'published' ? chapterViews(chapter.viewCount) : chapter.status === 'draft' || chapter.status === 'scheduled' ? 'Private' : 'Visibility unavailable'}</span>
        <DisclosureMenu className="ww-manage-chapter-menu" contentClassName="ww-manage-chapter-actions" label={`Actions for ${chapterTitleShared ? `Chapter ${(index + 1).toLocaleString()}: ` : ''}${chapterRowTitle(chapter, index, chapterNumbersUnconfirmed)}`}>
            {chapterTitleShared && <p className="rounded-sm border-b px-3 py-2 text-xs font-semibold text-[var(--studio-ink)] [overflow-wrap:anywhere]">Chapter {(index + 1).toLocaleString()}: <bdi dir="auto">{chapterRowTitle(chapter, index, chapterNumbersUnconfirmed)}</bdi></p>}
            <a
                href={`/write/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(chapter.id.trim())}/edit`}
                className="flex items-center justify-center flex-1 sm:flex-none gap-2 px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-gray-100 dark:hover:bg-dark-surface-alt transition-colors text-text-body dark:text-dark-text-body"
            >
                <PencilIcon className="w-4 h-4" aria-hidden="true" /> Edit
            </a>
            {(chapter.status === 'draft' || chapter.status === 'published' || chapter.status === 'scheduled') && <button
                onClick={chapter.status === 'scheduled' ? onCancelSchedule : onPublishToggle}
                disabled={isBusy}
                className={`flex items-center justify-center flex-1 sm:flex-none gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-60 disabled:cursor-wait ${chapter.status === 'published' ? 'bg-amber-50 text-amber-700 hover:bg-amber-100' : 'bg-green-50 text-green-700 hover:bg-green-100'}`}
            >
                {isBusy ? 'Working…' : chapter.status === 'published' ? 'Unpublish' : chapter.status === 'scheduled' ? 'Cancel schedule' : 'Review release'}
            </button>}
            {canSharePublicly && chapter.status === 'published' && (
                <button
                    onClick={onShare}
                    className="flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors"
                    title="Share chapter"
                >
                    <ShareIcon className="w-4 h-4" /> Share
                </button>
            )}
            <button onClick={onDuplicate} disabled={isBusy}>{copyNeedsCheck ? 'Check for private copy' : 'Duplicate as private draft'}</button>
            {chapter.status === 'draft' && !chapter.publishedAt && <>{chapterNumbersUnconfirmed
                ? <p className="px-3 py-2 text-xs text-text-muted dark:text-dark-text-muted whitespace-normal">Chapter order couldn’t be confirmed. Reload the chapter list to check it.</p>
                : <>{(index === 0 || index + 1 === chapterCount) && <p className="px-3 py-2 text-xs text-text-muted dark:text-dark-text-muted whitespace-normal">{chapterCount === 1 ? 'This is the only chapter. Add another draft to change the order.' : index === 0 ? 'This chapter is already first.' : 'This chapter is already last.'}</p>}{((index > 0 && !canMoveUp) || (index + 1 < chapterCount && !canMoveDown)) && <p className="px-3 py-2 text-xs text-text-muted dark:text-dark-text-muted whitespace-normal">Only neighboring drafts that have never been published can trade places.</p>}</>}<button onClick={event => onMove(-1, event.detail === 0 ? event.currentTarget.closest('details')?.querySelector('summary') : undefined)} disabled={isBusy || !canMoveUp}>{canMoveUp && previousChapterTitle ? <>Move above <bdi dir="auto">{previousChapterTitle}</bdi></> : 'Move up'}</button><button onClick={event => onMove(1, event.detail === 0 ? event.currentTarget.closest('details')?.querySelector('summary') : undefined)} disabled={isBusy || !canMoveDown}>{canMoveDown && nextChapterTitle ? <>Move below <bdi dir="auto">{nextChapterTitle}</bdi></> : 'Move down'}</button></>}
            <button
                onClick={onDelete}
                disabled={isBusy}
                className="flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium bg-red-50 text-red-600 hover:bg-red-100 transition-colors disabled:opacity-50"
                aria-describedby={`studio-chapter-title-${encodeURIComponent(chapter.id)}`}
            >
                <TrashIcon className="w-4 h-4" aria-hidden="true" /> Delete chapter
            </button>
        </DisclosureMenu>
    </div>
);


export const ManageChaptersPage: React.FC<ManageChaptersPageProps> = ({ currentUser, bookId, onUserUpdate }) => {
    const { trackEvent } = useAnalytics();
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const readTab = (): Tab => { const value = new URLSearchParams(window.location.search).get('tab'); return value === 'characters' || value === 'scenes' || value === 'notes' || value === 'bible' ? value : 'chapters'; };
    const [activeTab, setActiveTab] = useState<Tab>(readTab);
    const notebookEntry = readHistoryState().wordWeftEntryId;
    const notebookEntryId = typeof notebookEntry === 'string' ? notebookEntry : undefined;
    useEffect(() => { const sync = () => setActiveTab(readTab()); window.addEventListener('wordweft:navigate', sync); window.addEventListener('popstate', sync); return () => { window.removeEventListener('wordweft:navigate', sync); window.removeEventListener('popstate', sync); }; }, [bookId]);
    const [deleteChapterTarget, setDeleteChapterTarget] = useState<{ id: string; title: string; readerHistory: 'live' | 'previous' | 'none' } | null>(null);
    const [deleteChapterError, setDeleteChapterError] = useState('');
    const [showDeleteBookConfirm, setShowDeleteBookConfirm] = useState(false);
    const [deleteBookError, setDeleteBookError] = useState('');
    // W4: Chapter share state
    const [shareChapter, setShareChapter] = useState<Chapter | null>(null);
    // W2: Book publish celebration state
    const [showPublishCelebration, setShowPublishCelebration] = useState(false);
    const [bookShareOpen, setBookShareOpen] = useState(false);
    const [isImporting, setIsImporting] = useState(false);
    const importProgressDialog = useDialog(isImporting, () => {}, false);
    const importReturnHeading = useRef<HTMLHeadingElement>(null);
    const closePublishCelebration = () => {
        setShowPublishCelebration(false);
        requestAnimationFrame(() => {
            if (document.activeElement === document.body) importReturnHeading.current?.focus();
        });
    };
    const publishCelebrationDialog = useDialog(showPublishCelebration, closePublishCelebration);
    const importHadProgress = useRef(false);
    const isImportingRef = useRef(false);
    const releaseImportNavigationLockRef = useRef<null | (() => void)>(null);
    const [importFileName, setImportFileName] = useState('');
    const [importPhase, setImportPhase] = useState<ImportProgressPhase>('uploading');
    const [importPercent, setImportPercent] = useState(0);
    const [importElapsedSeconds, setImportElapsedSeconds] = useState(0);
    const [importNotice, setImportNotice] = useState('');
    const [importImageNotice, setImportImageNotice] = useState('');
    const [importReview, setImportReview] = useState<{ candidates: string[]; embeddedImages: number; uploadedImages: number; retryNotice?: string; addedSoFar?: number } | null>(null);
    useEffect(() => {
        if (isImporting) {
            importHadProgress.current = true;
            return;
        }
        if (!importHadProgress.current) return;
        importHadProgress.current = false;
        if (!importReview) importReturnHeading.current?.focus({ preventScroll: true });
    }, [isImporting, importReview]);
    const [isCreatingImportedCharacters, setIsCreatingImportedCharacters] = useState(false);
    const importInputRef = useRef<HTMLInputElement>(null);
    const [stagedImport, setStagedImport] = useState<{ file: File; preview: api.ManuscriptPreflight | null; error: string; replacementError?: RejectedManuscriptReplacement; needsAnotherFile: boolean } | null>(null);
    const [failedImport, setFailedImport] = useState<{ scope: string; file: File; reason: string; priorChapterIds?: Set<string> } | null>(null);
    const [checkingFailedImport, setCheckingFailedImport] = useState(false);
    const importCheckInFlight = useRef(false);
    const importStatusRef = useRef<HTMLDivElement>(null);
    const preflightSequence = useRef(0);
    const importUndoKey = `ww:import-undo:${currentUser.id}:${bookId}`;
    const [undoImport, setUndoImport] = useState<{ importId: string; count: number } | null>(() => { try { return parseImportUndo(JSON.parse(readOptionalSessionValue(importUndoKey) || 'null')); } catch { return null; } });
    const [showUndoImport, setShowUndoImport] = useState(false);
    const [undoImportError, setUndoImportError] = useState('');
    useEffect(() => { try { const value = JSON.parse(readOptionalSessionValue(importUndoKey) || 'null'); setUndoImport(parseImportUndo(value)); } catch { setUndoImport(null); } setShowUndoImport(false); setStagedImport(null); setImportImageNotice(''); }, [importUndoKey]);
    const importFailureScope = `${importUndoKey}:${activeTab}`;
    const currentImportFailureScope = useRef(importFailureScope);
    currentImportFailureScope.current = importFailureScope;
    useEffect(() => { setFailedImport(null); }, [importFailureScope]);
    const [pendingAction, setPendingAction] = useState<string | null>(null);
    const [chapterActionError, setChapterActionError] = useState<{ bookId: string; ownerId: string; chapterId: string; text: string; failedMoveTitle?: string } | null>(null);
    useEffect(() => { setChapterActionError(null); }, [bookId, currentUser.id, activeTab]);
    const [chapterOrderNotice, setChapterOrderNotice] = useState<{ bookId: string; title: string; chapterId: string; position: number } | null>(null);
    const copyRequestInFlight = useRef(false);
    const copyScope = JSON.stringify([currentUser.id, bookId]);
    const activeCopyScope = useRef(copyScope);
    activeCopyScope.current = copyScope;
    const copyKey = (chapterId: string) => JSON.stringify([copyScope, chapterId]);
    const [uncertainCopies, setUncertainCopies] = useState<Record<string, { priorIds: Set<string>; expectedTitle: string }>>({});
    const [copyCheckNotice, setCopyCheckNotice] = useState<{ scope: string; text: string } | null>(null);
    const [copiedChapter, setCopiedChapter] = useState<{ bookId: string; chapterId: string | null; title?: string; matchedAfterCheck?: boolean } | null>(null);
    const copiedChapterLink = useRef<HTMLAnchorElement>(null);
    const pendingCopyFocus = useRef<{ ownerId: string; bookId: string; chapterId: string; origin: HTMLElement } | null>(null);
    React.useLayoutEffect(() => {
        const pending = pendingCopyFocus.current;
        if (!pending || pending.ownerId !== currentUser.id || copiedChapter?.bookId !== pending.bookId || copiedChapter.chapterId !== pending.chapterId) return;
        pendingCopyFocus.current = null;
        if (document.activeElement === pending.origin || document.activeElement === document.body) copiedChapterLink.current?.focus();
    }, [copiedChapter, currentUser.id]);
    const [{ search: chapterSearch, filter: chapterFilter }, setChapterControls] = useState(() => readChapterControls(bookId, currentUser.id));
    const chapterSearchInput = useRef<HTMLInputElement>(null);
    const revealChapterSearch = (selectQuery = false) => {
        const field = chapterSearchInput.current;
        if (!field) return;
        field.focus({ preventScroll: true });
        if (selectQuery) field.select();
        const bounds = field.getBoundingClientRect();
        const mobile = window.matchMedia('(max-width: 767px)').matches;
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - (mobile ? 68 : 12)) {
            field.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    };
    const managedChapterListRef = useRef<HTMLDivElement>(null);
    const pendingMoveFocus = useRef<{ ownerId: string; bookId: string; chapterId: string; origin: HTMLElement } | null>(null);
    React.useLayoutEffect(() => {
        const request = pendingMoveFocus.current;
        if (!request || chapterOrderNotice?.chapterId !== request.chapterId || chapterOrderNotice.bookId !== request.bookId) return;
        pendingMoveFocus.current = null;
        if (request.bookId !== bookId || request.ownerId !== currentUser.id
            || (document.activeElement !== request.origin && document.activeElement !== document.body)) return;
        const heading = document.getElementById(`studio-chapter-title-${encodeURIComponent(request.chapterId)}`);
        if (!heading || !managedChapterListRef.current?.contains(heading)) return;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [bookId, chapterOrderNotice, currentUser.id]);

    const chapterSearchEmptyHeading = useRef<HTMLHeadingElement>(null);
    const composingChapterSearch = useRef(false);
    const [chapterSearchDraft, setChapterSearchDraft] = useState<string | null>(null);
    const [chapterSearchPasteWarning, setChapterSearchPasteWarning] = useState(false);
    const chapterSearchLimit = 200;
    useEffect(() => {
        const restore = () => {
            composingChapterSearch.current = false;
            setChapterSearchDraft(null);
            if (isManageChapterRoute(bookId)) setChapterControls(readChapterControls(bookId, currentUser.id));
        };
        restore();
        window.addEventListener('wordweft:navigate', restore);
        window.addEventListener('popstate', restore);
        return () => {
            window.removeEventListener('wordweft:navigate', restore);
            window.removeEventListener('popstate', restore);
        };
    }, [bookId, currentUser.id]);
    const changeChapterControls = (search: string, filter: ChapterFilter) => {
        setChapterControls({ search, filter });
        if (isManageChapterRoute(bookId)) updateHistoryState({ wordWeftStudioChapterControls: { bookId, ownerId: currentUser.id, search, filter } });
    };
    const [showPublishStoryDialog, setShowPublishStoryDialog] = useState(false);
    const [resumeReleaseSelection, setResumeReleaseSelection] = useState<string[]>();
    const reviewedChapterIds = useRef<string[]>([]);
    const [releaseTarget, setReleaseTarget] = useState<string | null>(null);
    const [reviewStoryUpdates, setReviewStoryUpdates] = useState(false);
    const [showReturnDraftConfirm, setShowReturnDraftConfirm] = useState(false);
    const [returnDraftError, setReturnDraftError] = useState('');
    const [scheduleCancelTarget, setScheduleCancelTarget] = useState<{ id: string; title: string } | null>(null);
    const [scheduleCancelError, setScheduleCancelError] = useState('');
    const [chapterStatusError, setChapterStatusError] = useState('');
    const [chapterStatusChecks, setChapterStatusChecks] = useState<Set<string>>(() => new Set());
    const [chapterStatusNotice, setChapterStatusNotice] = useState<{ scope: string; text: string } | null>(null);
    const chapterStatusScope = JSON.stringify([currentUser.id, bookId]);
    const activeChapterStatusScope = useRef(chapterStatusScope);
    activeChapterStatusScope.current = chapterStatusScope;
    const chapterStatusKey = (id: string) => JSON.stringify([currentUser.id, bookId, id]);
    const [chapterStatusTarget, setChapterStatusTarget] = useState<{ id: string; title: string; mode: 'publish-story' | 'unpublish-single' | 'unpublish-cascade'; laterCount: number; laterReleaseLabels?: { ordinal: string; title: string; status: string }[]; hasLaterSchedule?: boolean } | null>(null);

    useEffect(() => {
        if (!isImporting) return;
        const startedAt = Date.now();
        document.body.style.overflow = 'hidden';
        const timer = window.setInterval(() => setImportElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
        return () => {
            window.clearInterval(timer);
            document.body.style.overflow = '';
        };
    }, [isImporting]);

    useEffect(() => () => releaseImportNavigationLockRef.current?.(), []);

    const newChapterHref = `/write/book/${encodeURIComponent(bookId)}/chapter/new/edit`;

    const book = currentUser.writtenBooks?.find(b => b?.id === bookId);

    const ambiguousChapterRoster = !!book && !hasUniqueChapterAddresses(book.chapters);
    const chapterRosterIncomplete = book?.studioChapterRosterIncomplete === true || ambiguousChapterRoster;
    const latestChapterRosterContext = useRef({ currentUser, bookId });
    latestChapterRosterContext.current = { currentUser, bookId };
    const chapterRosterRequest = useRef<object | null>(null);
    const chapterRosterRecoveryFocus = useRef<{ trigger: HTMLButtonElement; fromSearch: boolean } | null>(null);
    const chapterRosterRetryButton = useRef<HTMLButtonElement>(null);
    const [checkingChapterRoster, setCheckingChapterRoster] = useState(false);
    const [chapterRosterError, setChapterRosterError] = useState('');
    useEffect(() => {
        setCheckingChapterRoster(false);
        setChapterRosterError('');
        return () => {
            chapterRosterRequest.current = null;
            chapterRosterRecoveryFocus.current = null;
        };
    }, [currentUser.id, bookId, activeTab]);
    useEffect(() => {
        const recovery = chapterRosterRecoveryFocus.current;
        if (chapterRosterIncomplete || !recovery) return;
        chapterRosterRecoveryFocus.current = null;
        if (document.activeElement !== document.body && document.activeElement !== recovery.trigger) return;
        if (recovery.fromSearch) {
            const target = managedChapterListRef.current?.querySelector<HTMLElement>('a[data-studio-chapter-link] h4')
                ?? chapterSearchEmptyHeading.current ?? chapterSearchInput.current;
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: 'center', behavior: 'instant' });
        } else importReturnHeading.current?.focus();
    }, [chapterRosterIncomplete]);

    const retryChapterRoster = async (event: React.MouseEvent<HTMLButtonElement>, fromSearch = false) => {
        if (!chapterRosterIncomplete || chapterRosterRequest.current || pendingAction || isImporting) return;
        const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
        const request = {};
        chapterRosterRequest.current = request;
        setCheckingChapterRoster(true);
        setChapterRosterError('');
        try {
            const snapshot = await api.getMe();
            if (chapterRosterRequest.current !== request) return;
            const latest = latestChapterRosterContext.current;
            if (latest.currentUser !== currentUser || latest.bookId !== bookId) {
                setChapterRosterError('The story changed while checking. Try again to get its latest chapter list.');
                return;
            }
            const recovered = snapshot?.writtenBooks?.find(story => story?.id === bookId);
            if (snapshot?.id !== currentUser.id || !recovered || recovered.studioChapterRosterIncomplete || !hasUniqueChapterAddresses(recovered.chapters)) {
                setChapterRosterError('The full chapter list is still unavailable. Try again in a moment.');
                return;
            }
            chapterRosterRecoveryFocus.current = trigger && document.activeElement === trigger ? { trigger, fromSearch } : null;
            onUserUpdate({
                ...currentUser,
                writtenBooks: currentUser.writtenBooks?.map(story => story?.id === bookId
                    ? { ...story, chapters: recovered.chapters, studioChapterRosterIncomplete: false }
                    : story),
            });
        } catch {
            if (chapterRosterRequest.current === request) setChapterRosterError('Couldn’t check the chapter list. Try again.');
        } finally {
            if (chapterRosterRequest.current === request) {
                chapterRosterRequest.current = null;
                setCheckingChapterRoster(false);
            }
        }
    };

    const [releaseListStatus, setReleaseListStatus] = useState<'idle' | 'checking' | 'retrying' | 'ready' | 'error'>('idle');
    const releaseListRequest = useRef<object | null>(null);
    const releaseListNotice = useRef<HTMLParagraphElement>(null);
    useEffect(() => {
        setReleaseListStatus('idle');
        return () => { releaseListRequest.current = null; };
    }, [bookId, currentUser.id]);
    useEffect(() => {
        if (releaseListStatus !== 'ready' && releaseListStatus !== 'error') return;
        const active = document.activeElement;
        if (active === document.body || active === importReturnHeading.current || active?.closest('[data-release-recovery]')) {
            releaseListNotice.current?.focus();
        }
    }, [releaseListStatus]);

    const refreshReleaseList = async (retry = false) => {
        if (releaseListRequest.current) return;
        const request = {};
        releaseListRequest.current = request;
        setReleaseListStatus(retry ? 'retrying' : 'checking');
        try {
            const snapshot = await api.getMe();
            if (releaseListRequest.current !== request) return;
            const latest = latestChapterRosterContext.current;
            const recovered = snapshot?.writtenBooks?.find(story => story?.id === bookId);
            if (latest.currentUser !== currentUser || latest.bookId !== bookId || snapshot?.id !== currentUser.id
                || !recovered || recovered.studioChapterRosterIncomplete || !Array.isArray(recovered.chapters)) {
                setReleaseListStatus('error');
                return;
            }
            onUserUpdate({
                ...currentUser,
                writtenBooks: currentUser.writtenBooks?.map(story => story?.id === bookId
                    ? { ...story, publicationStatus: recovered.publicationStatus, chapters: recovered.chapters, studioChapterRosterIncomplete: false }
                    : story),
            });
            setReleaseListStatus('ready');
        } catch {
            if (releaseListRequest.current === request) setReleaseListStatus('error');
        } finally {
            if (releaseListRequest.current === request) releaseListRequest.current = null;
        }
    };

    // Derived state
    const listedChapterAddresses = book?.chapters.map(chapter => typeof chapter.id === 'string' ? chapter.id.trim() : '') ?? [];
    const seenChapterAddresses = new Set<string>();
    const duplicateChapterAddresses = new Set<string>();
    for (const address of listedChapterAddresses) {
        if (!address) continue;
        if (seenChapterAddresses.has(address)) duplicateChapterAddresses.add(address);
        seenChapterAddresses.add(address);
    }
    const canVerifyChapterOrder = !chapterRosterIncomplete && listedChapterAddresses.every(Boolean) && duplicateChapterAddresses.size === 0;
    const publishedChapterCount = book?.chapters.filter(c => c.status === 'published').length || 0;
    const isBookPublished = book?.publicationStatus === 'published';
    const hasConfirmedStoryStatus = isBookPublished || book?.publicationStatus === 'draft';
    const normalizeChapterSearchText = (text: string) => text.trim().replace(/[\u3000\uFF01-\uFF9F]+/gu, chunk => chunk.normalize('NFKC')).toLocaleLowerCase().normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/[‘’]/gu, "'").replace(/[‐‑‒–−]/gu, '-');
    const chapterQuery = normalizeChapterSearchText(chapterSearch);
    const searchedChapterNumber = chapterSearchNumber(chapterQuery);
    // Explicit chapter ordinals refer to the draft at that position, not
    // an earlier draft whose title happens to include the same phrase.
    const explicitChapterNumber = canVerifyChapterOrder && Number.isFinite(searchedChapterNumber)
        && /^(?:chapter\s+|#\s*)/u.test(chapterQuery);
    const chaptersMatchingSearch = (book?.chapters || []).filter((chapter, index) =>
        explicitChapterNumber ? searchedChapterNumber === index + 1
            : normalizeChapterSearchText(chapterRowTitle(chapter, index, !canVerifyChapterOrder)).includes(chapterQuery)
                || (canVerifyChapterOrder && searchedChapterNumber === index + 1));
    const chapterStatusUnavailable = (chapter: Chapter) => chapter.status !== 'draft' && chapter.status !== 'published' && chapter.status !== 'scheduled';
    const visibleChapters = chapterFilter === 'all' ? chaptersMatchingSearch : chaptersMatchingSearch.filter(chapter => chapterFilter === 'unknown' ? chapterStatusUnavailable(chapter) : chapter.status === chapterFilter);
    const firstSearchResultAddress = typeof visibleChapters[0]?.id === 'string' ? visibleChapters[0].id.trim() : '';
    const firstSearchResultCanOpen = !!firstSearchResultAddress && !duplicateChapterAddresses.has(firstSearchResultAddress);
    const chapterTitleKey = (chapter: Chapter, index: number) => chapterRowTitle(chapter, index, false).normalize('NFC').toLowerCase();
    const chapterTitleCounts = new Map<string, number>();
    if (canVerifyChapterOrder) {
        book?.chapters.forEach((chapter, index) => {
            const key = chapterTitleKey(chapter, index);
            chapterTitleCounts.set(key, (chapterTitleCounts.get(key) ?? 0) + 1);
        });
    }
    const canExpandChapterSearch = !!chapterQuery && chapterFilter !== 'all' && chaptersMatchingSearch.length > 0;
    useEffect(() => {
        if (!book || activeTab !== 'chapters' || !isManageChapterRoute(bookId)) return;
        const state = readHistoryState();
        const saved = state.wordWeftStudioChapterReturn;
        if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.bookId !== bookId
            || saved.ownerId !== currentUser.id || typeof saved.href !== 'string'
            || saved.search !== chapterSearch || saved.filter !== chapterFilter) return;
        const frame = requestAnimationFrame(() => {
            updateHistoryState({ wordWeftStudioChapterReturn: null });
            const active = document.activeElement;
            if (active !== document.body && active?.id !== 'main-content' && !active?.matches('main h1')) return;
            const matching = managedChapterListRef.current?.querySelector<HTMLAnchorElement>(
                `a[data-studio-chapter-link][href="${CSS.escape(saved.href)}"]`,
            );
            const keyboard = saved.keyboard !== false;
            const target = matching ?? (keyboard ? chapterSearchInput.current : null);
            if (!target) return;
            if (keyboard) target.focus({ preventScroll: true });
            const bounds = target.getBoundingClientRect();
            if (bounds.top < 96 || bounds.bottom > window.innerHeight - 68) {
                target.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [activeTab, book, bookId, chapterFilter, chapterSearch, currentUser.id]);
    const countedChapters = book?.chapters.flatMap(chapter => {
        const count = knownChapterMetric(chapter.wordCount);
        return count === null ? [] : [count];
    }) ?? [];
    const totalWords = countedChapters.reduce((sum, count) => sum + count, 0);
    const wordTotalLabel = countedChapters.length === (book?.chapters.length ?? 0) ? chapterWords(totalWords)
        : countedChapters.length ? `${chapterWords(totalWords)} counted · Some word counts unavailable` : 'Word counts unavailable';

    const checkingChapterStatus = !!chapterStatusTarget && chapterStatusChecks.has(chapterStatusKey(chapterStatusTarget.id));
    const performChapterPublishToggle = async (chapterId: string) => {
        const action = `chapter-status:${chapterId}`;
        if (!book || pendingAction) return;
        const index = book.chapters.findIndex(chapter => chapter.id === chapterId);
        if (index < 0) return;
        const affected = book.chapters.slice(index)
            .filter(chapter => chapter.status === 'published' || chapter.status === 'scheduled').map(chapter => chapter.id);
        const key = chapterStatusKey(chapterId);
        const checking = chapterStatusChecks.has(key);
        const requireCheck = () => {
            setChapterStatusChecks(previous => new Set(previous).add(key));
            setChapterStatusError(checking ? 'WordWeft still couldn’t check these chapters. No new unpublish request was sent.'
                : 'WordWeft couldn’t confirm these chapters returned to draft. Check their status before trying again.');
        };
        setPendingAction(action);
        setChapterStatusError('');
        setChapterStatusNotice(null);
        try {
            const updatedUser = checking ? await api.getMe() : await api.toggleChapterPublication(currentUser.id, bookId, chapterId);
            if (activeChapterStatusScope.current !== chapterStatusScope) return;
            const updatedStory = updatedUser?.id === currentUser.id && updatedUser?.writtenBooks?.find(story => story.id === bookId);
            const matches = affected.map(id => updatedStory && updatedStory.chapters?.filter(chapter => chapter.id === id));
            if (!updatedUser || !updatedStory || !matches.length || matches.some(items => !items || items.length !== 1
                || !['draft', 'published', 'scheduled'].includes(items[0].status))) {
                requireCheck();
                return;
            }
            const allDraft = matches.every(items => items && items[0].status === 'draft');
            if (!checking && !allDraft) { requireCheck(); return; }
            setChapterStatusChecks(previous => {
                if (!previous.has(key)) return previous;
                const next = new Set(previous);
                next.delete(key);
                return next;
            });
            if (checking) setChapterStatusNotice({ scope: chapterStatusScope, text: allDraft
                ? 'Checked the chapter list and confirmed the affected chapters are private drafts.'
                : 'Chapter status checked. Some release statuses haven’t returned to draft. Review the updated list before making another change.' });
            onUserUpdate(updatedUser);
            setErrorMsg(null);
            setChapterStatusTarget(null);
        } catch (error) {
            if (activeChapterStatusScope.current !== chapterStatusScope) return;
            const refused = !checking && error instanceof api.ApiError && error.status >= 400 && error.status < 500
                && ![404, 408, 409].includes(error.status);
            if (refused) setChapterStatusError(error.message || 'The chapter could not be unpublished.');
            else requireCheck();
        } finally {
            if (activeChapterStatusScope.current === chapterStatusScope) setPendingAction(null);
        }
    };

    const handlePublishChapterToggle = (chapterId: string) => {
        if (!book || pendingAction) return;
        const index = book.chapters.findIndex(chapter => chapter.id === chapterId);
        const chapter = book.chapters[index];
        if (!chapter) return;
        if (chapter.status === 'published') {
            const laterReleases = book.chapters.slice(index + 1).flatMap((item, offset) => {
                if (item.status !== 'published' && item.status !== 'scheduled') return [];
                const ordinal = `Chapter ${(index + offset + 2).toLocaleString()}`;
                const titlePoints = Array.from(readableReleaseChapterTitle(item.title));
                const title = titlePoints.slice(0, 64).join('') + (titlePoints.length > 64 ? '…' : '');
                return [{ ordinal, title: title === ordinal ? '' : title, status: item.status }];
            });
            const laterCount = laterReleases.length;
            setChapterStatusError('');
            setChapterStatusTarget({
                id: chapter.id,
                title: chapterRowTitle(chapter, index),
                mode: laterCount > 0 ? 'unpublish-cascade' : 'unpublish-single',
                laterCount,
                laterReleaseLabels: laterReleases.slice(0, 3),
                hasLaterSchedule: laterReleases.some(item => item.status === 'scheduled'),
            });
        } else {
            setReviewStoryUpdates(false);
            setReleaseTarget(chapterId);
        }
    };

    const handleCancelSchedule = async (chapterId: string) => {
        const action = `chapter-status:${chapterId}`;
        if (pendingAction) return;
        setPendingAction(action);
        setScheduleCancelError('');
        try {
            const updatedUser = await api.cancelChapterSchedule(bookId, chapterId);
            if (updatedUser.id !== currentUser.id) {
                setScheduleCancelError('WordWeft didn’t confirm the cancellation. The chapter may still be scheduled.');
                return;
            }
            onUserUpdate(updatedUser);
            setScheduleCancelTarget(null);
            setErrorMsg(null);
        } catch (error) {
            setScheduleCancelError(error instanceof Error ? error.message : 'Could not cancel this schedule.');
        } finally {
            setPendingAction(null);
        }
    };

    const handleDeleteChapter = async (chapterId: string) => {
        const action = `delete-chapter:${chapterId}`;
        if (pendingAction) return;
        setPendingAction(action);
        setDeleteChapterError('');
        try {
            const updatedUser = await api.deleteChapter(bookId, chapterId);
            if (updatedUser.id !== currentUser.id) {
                setDeleteChapterError('WordWeft didn’t confirm the chapter was deleted. Check the story before trying again.');
                return;
            }
            onUserUpdate(updatedUser);
            setCopiedChapter(current => current?.bookId === bookId && current?.chapterId === chapterId ? null : current);
            setDeleteChapterTarget(null);
            setErrorMsg(null);
        } catch (e: any) {
            setDeleteChapterError(e.message || 'The chapter could not be deleted. Please try again.');
        } finally {
            setPendingAction(null);
        }
    };

    const handleDeleteBook = async () => {
        if (pendingAction) return;
        setPendingAction('delete-book');
        setDeleteBookError('');
        try {
            const updatedUser = await api.deleteBook(bookId);
            if (updatedUser.id !== currentUser.id) {
                setDeleteBookError('WordWeft didn’t confirm the story was deleted. Check Studio before trying again.');
                return;
            }
            setShowDeleteBookConfirm(false);
            onUserUpdate(updatedUser);
            window.location.hash = '/write';
        } catch (failure) {
            setDeleteBookError(failure instanceof Error && failure.message ? failure.message : 'The story could not be deleted. Please try again.');
        } finally {
            setPendingAction(null);
        }
    };

    const handleBookPublishToggle = async () => {
        if (!book || pendingAction || !hasConfirmedStoryStatus) return;
        if (!isBookPublished) {
            setResumeReleaseSelection(undefined);
            setShowPublishStoryDialog(true);
            return;
        }
        setReturnDraftError('');
        setShowReturnDraftConfirm(true);
    };

    const confirmReturnStoryToDraft = async () => {
        if (!book || pendingAction) return;
        try {
            setPendingAction('book-status');
            setReturnDraftError('');
            const updatedUser = await api.setBookStatus(currentUser.id, bookId, 'draft');
            const updatedStory = updatedUser.writtenBooks?.find(story => story.id === bookId);
            if (updatedUser.id !== currentUser.id || updatedStory?.publicationStatus !== 'draft') {
                setReturnDraftError('WordWeft didn’t confirm the return to draft. This story may still be public. Check its status before trying again.');
                return;
            }
            onUserUpdate(updatedUser);
            setShowReturnDraftConfirm(false);
            setErrorMsg(null);
        } catch (error) {
            setReturnDraftError(error instanceof Error && error.message ? error.message : 'Could not return this story to draft.');
        } finally {
            setPendingAction(null);
        }
    };

    const confirmStoryPublication = (chapterIds: string[]) => {
        if (!book || chapterRosterIncomplete || pendingAction || chapterIds.length === 0) return;
        const target = book.chapters.filter(chapter => chapterIds.includes(chapter.id)).at(-1);
        if (!target) return;
        reviewedChapterIds.current = chapterIds;
        setShowPublishStoryDialog(false);
        setReviewStoryUpdates(true);
        setReleaseTarget(target.id);
    };

    const handleBookUpdate = async (updates: Partial<Book>) => {
        const updatedUser = await api.updateBookDetails(currentUser.id, bookId, updates);
        const updatedBook = updatedUser.writtenBooks?.find(story => story.id === bookId);
        if (updatedUser.id !== currentUser.id || !updatedBook) {
            throw new Error('WordWeft didn’t confirm this story-details save. Your edits are still here.');
        }
        if (typeof updates.title === 'string' && updatedBook.title?.trim() !== updates.title.trim()) {
            throw new Error('WordWeft didn’t confirm the new story title. Your edits are still here.');
        }
        if (updates.readingStatus && updates.readingStatus !== book?.readingStatus && updatedBook.readingStatus !== updates.readingStatus) {
            throw new Error('WordWeft didn’t confirm the new reading status. Your edits are still here.');
        }
        onUserUpdate(updatedUser);
    };

    const prepareManuscriptImport = async (file?: File) => {
        if (!file || isImportingRef.current) return;
        setErrorMsg(null);
        if (importInputRef.current) importInputRef.current.value = '';
        const sequence = ++preflightSequence.current;
        try {
            validateManuscriptFile(file.name, file.size);
        } catch (failure) {
            const error = failure instanceof Error ? failure.message : 'Choose a supported manuscript.';
            setStagedImport(current => current?.preview?.chapters.length
                ? { ...current, replacementError: { name: file.name, reason: error } }
                : { file, preview: null, error, needsAnotherFile: true });
            return;
        }
        const previousReview = stagedImport?.preview?.chapters.length ? stagedImport : null;
        setStagedImport({ file, preview: null, error: '', needsAnotherFile: false });
        try {
            const preview = await api.preflightManuscript(bookId, file);
            if (!preview || !Array.isArray(preview.chapters) || !Array.isArray(preview.warnings)
                || preview.chapters.some(chapter => !chapter || typeof chapter !== 'object'
                    || ((typeof chapter.title !== 'string' || !chapter.title.trim()) && knownChapterMetric(chapter.wordCount) === null))
                || preview.warnings.some(warning => typeof warning !== 'string')) {
                throw new Error('The manuscript preview couldn’t be confirmed. Your current chapters are unchanged.');
            }
            if (sequence === preflightSequence.current) setStagedImport({ file, preview, error: '', needsAnotherFile: false });
        }
        catch (failure) {
            if (sequence !== preflightSequence.current) return;
            const error = failure instanceof Error && failure.message ? failure.message : 'Could not check this manuscript.';
            if (previousReview) {
                setStagedImport({ ...previousReview, replacementError: { name: file.name, reason: error } });
                return;
            }
            setStagedImport({ file, preview: null, error, needsAnotherFile: failure instanceof Error && 'status' in failure
                && (failure.status === 400 || failure.status === 413 || failure.status === 415) });
        }
    };
    const cancelPreflight = () => { preflightSequence.current++; setStagedImport(null); };
    useEffect(() => () => { preflightSequence.current++; }, [bookId]);
    const performChapterAction = async (chapterId: string, direction?: -1 | 1, keyboardOrigin?: HTMLElement | null) => {
        if (!book || pendingAction || copyRequestInFlight.current || (direction && !canVerifyChapterOrder)) return;
        const key = copyKey(chapterId);
        const previous = direction ? null : uncertainCopies[key];
        const original = book.chapters.find(chapter => chapter.id === chapterId);
        if (!direction && !original) return;
        const history = previous ?? { priorIds: new Set(book.chapters.map(chapter => chapter.id)), expectedTitle: `${original?.title ?? 'Untitled chapter'} (copy)` };
        const forgetCheck = () => setUncertainCopies(checks => { const next = { ...checks }; delete next[key]; return next; });
        const chapterIds = direction ? movePrivateChapter(book.chapters, chapterId, direction) : null;
        if (direction && !chapterIds) return;
        copyRequestInFlight.current = true;
        setPendingAction(direction ? `reorder-chapter:${chapterId}` : previous ? `check-copy:${chapterId}` : `duplicate-chapter:${chapterId}`);
        if (!direction) { setCopyCheckNotice(null); setCopiedChapter(null); }
        setErrorMsg(null);
        setChapterOrderNotice(null);
        setChapterActionError(null);
        try {
            if (previous) {
                const snapshot = await api.getMe();
                if (activeCopyScope.current !== copyScope) return;
                const currentChapters = snapshot?.writtenBooks?.find(story => story.id === bookId)?.chapters;
                if (!snapshot || snapshot.id !== currentUser.id || !Array.isArray(currentChapters)
                    || currentChapters.some(chapter => typeof chapter?.id !== 'string' || !chapter.id)
                    || new Set(currentChapters.map(chapter => chapter.id)).size !== currentChapters.length
                    || ![...previous.priorIds].every(id => currentChapters.some(chapter => chapter.id === id))) {
                    throw new Error('Unconfirmed draft copy');
                }
                const added = currentChapters.filter(chapter => !previous.priorIds.has(chapter.id));
                const matches = added.filter(chapter => chapter.status === 'draft' && !chapter.publishedAt && chapter.title === previous.expectedTitle);
                if (matches.length === 1) {
                    const copy = matches[0];
                    pendingCopyFocus.current = keyboardOrigin ? { ownerId: currentUser.id, bookId, chapterId: copy.id, origin: keyboardOrigin } : null;
                    setCopiedChapter({ bookId, chapterId: copy.id, title: copy.title, matchedAfterCheck: true });
                } else if (added.length === 0) {
                    setCopyCheckNotice({ scope: copyScope, text: 'No new private draft was found. You can make a copy now.' });
                } else throw new Error('Unconfirmed draft copy');
                forgetCheck();
                onUserUpdate(snapshot);
                return;
            }
            const duplicate = direction ? null : await api.duplicateChapter(bookId, chapterId);
            const updatedUser = duplicate ? duplicate.user : await api.reorderChapters(bookId, chapterIds!);
            if (activeCopyScope.current !== copyScope) return;
            if (direction) {
                const ordered = updatedUser.writtenBooks?.find(story => story.id === bookId)?.chapters;
                if (updatedUser.id !== currentUser.id || !chapterIds || !ordered
                    || ordered.length !== chapterIds.length || ordered.some((chapter, index) => chapter.id !== chapterIds[index])) {
                    throw new Error('WordWeft didn’t confirm the chapter order. Check the list before trying again.');
                }
                const chapterIndex = book.chapters.findIndex(chapter => chapter.id === chapterId);
                const newIndex = ordered.findIndex(chapter => chapter.id === chapterId);
                if (newIndex >= 0 && newIndex !== chapterIndex) {
                    const title = chapterRowTitle(book.chapters[chapterIndex], chapterIndex);
                    pendingMoveFocus.current = keyboardOrigin ? { ownerId: currentUser.id, bookId, chapterId, origin: keyboardOrigin } : null;
                    setChapterOrderNotice({ bookId, chapterId, title, position: newIndex + 1 });
                }
            } else if (duplicate) {
                const copy = updatedUser.writtenBooks?.find(story => story.id === bookId)?.chapters.find(chapter =>
                    chapter.id === duplicate.chapterId && chapter.status === 'draft' && !chapter.publishedAt);
                if (updatedUser.id !== currentUser.id || !copy?.id || book.chapters.some(chapter => chapter.id === copy.id)) {
                    throw new Error('WordWeft didn’t confirm the new private draft. Check the chapter list before trying again.');
                }
                pendingCopyFocus.current = keyboardOrigin ? { ownerId: currentUser.id, bookId, chapterId: copy.id, origin: keyboardOrigin } : null;
                setCopiedChapter({ bookId, chapterId: copy.id, title: copy.title || '' });
            }
            onUserUpdate(updatedUser);
        }
        catch (failure) {
            if (activeCopyScope.current !== copyScope) return;
            const detail = failure instanceof Error ? failure.message : '';
            if (direction) {
                setChapterActionError({ bookId, ownerId: currentUser.id, chapterId, text: detail || 'The chapter order was not confirmed. Check the list before trying again.', failedMoveTitle: chapterRowTitle(book.chapters[book.chapters.findIndex(chapter => chapter.id === chapterId)], book.chapters.findIndex(chapter => chapter.id === chapterId)) });
            } else {
                const refused = !previous && failure instanceof api.ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408;
                if (!refused) setUncertainCopies(checks => ({ ...checks, [key]: history }));
                setChapterActionError({ bookId, ownerId: currentUser.id, chapterId, text: previous ? 'WordWeft still couldn’t confirm the private copy. You can check again.'
                    : refused ? `Could not duplicate this chapter.${detail ? ` ${detail}` : ''}` : 'WordWeft couldn’t confirm the private copy. Check before making another.' });
            }
        }
        finally { copyRequestInFlight.current = false; setPendingAction(null); }
    };
    const undoManuscript = async () => {
        if (!undoImport || pendingAction) return;
        setPendingAction('undo-import');
        setUndoImportError('');
        try {
            const updated = await api.undoManuscriptImport(bookId, undoImport.importId, undoImport.count);
            if (updated.id !== currentUser.id) throw new Error('WordWeft didn’t confirm the imported chapters were removed.');
            onUserUpdate(updated); setUndoImport(null); writeOptionalSessionValue(importUndoKey, 'null'); setShowUndoImport(false); setImportReview(null); setImportImageNotice(''); setImportNotice('The imported chapter batch was removed. Your previous manuscript stays saved.'); setErrorMsg(null); }
        catch (failure) { setUndoImportError(failure instanceof Error ? failure.message : 'The import could not be undone.'); }
        finally { setPendingAction(null); }
    };
    const handleManuscriptImport = async (file?: File) => {
        if (!file || isImportingRef.current) return;
        isImportingRef.current = true;
        setFailedImport(null);
        setErrorMsg(null);
        setImportNotice('');
        setImportImageNotice('');
        let uploadStarted = false;
        const priorChapterIds = new Set(book?.chapters.map(chapter => typeof chapter?.id === 'string' ? chapter.id.trim() : ''));
        const requestScope = importFailureScope;
        try {
            validateManuscriptFile(file.name, file.size);
            setImportFileName(file.name);
            setImportPhase('uploading');
            setImportPercent(0);
            setImportElapsedSeconds(0);
            releaseImportNavigationLockRef.current = lockNavigation('Your manuscript is still being imported.');
            setIsImporting(true);
            uploadStarted = true;
            const result = await api.importManuscript(bookId, file, (phase, percent) => {
                setImportPhase(phase);
                setImportPercent(percent);
            });
            if (currentImportFailureScope.current !== requestScope) return;
            const savedBook = result.user?.writtenBooks?.find(story => story.id === bookId);
            const added = confirmedNewPrivateDrafts(savedBook?.chapters, priorChapterIds);
            const addedIds = new Set(added?.map(chapter => chapter.id.trim()));
            const declared = Array.isArray(result.chapterIds) ? result.chapterIds.map(id => typeof id === 'string' ? id.trim() : '') : [];
            const declaredIdsMatch = result.chapterIds == null || (Array.isArray(result.chapterIds)
                && declared.length === addedIds.size && new Set(declared).size === declared.length
                && declared.every(id => addedIds.has(id)));
            if (result.user?.id !== currentUser.id || !added || !Number.isSafeInteger(result.importedChapters) || result.importedChapters < 1
                || added.length !== result.importedChapters || !declaredIdsMatch) {
                throw new Error('WordWeft couldn’t confirm the new private draft chapters. Check the chapter list before trying again.');
            }
            onUserUpdate(result.user);
            if (result.importId) { const undo = { importId: result.importId, count: result.importedChapters }; setUndoImport(undo); writeOptionalSessionValue(importUndoKey, JSON.stringify(undo)); }
            setImportImageNotice(importedImageSummary(result.embeddedImages, result.uploadedImages));
            setImportNotice(`${result.importedChapters.toLocaleString()} ${result.importedChapters === 1 ? 'chapter' : 'chapters'} imported as private drafts.`);
            if (result.characterCandidates.length > 0) {
                try {
                    const existing = await api.getCharactersByBookId(bookId);
                    const existingNames = new Set(existing.map(character => character.name.toLowerCase()));
                    const candidates = result.characterCandidates.filter(name => !existingNames.has(name.toLowerCase()));
                    if (candidates.length > 0) setImportReview({ candidates, embeddedImages: result.embeddedImages, uploadedImages: result.uploadedImages });
                } catch {
                    setImportReview({ candidates: result.characterCandidates, embeddedImages: result.embeddedImages, uploadedImages: result.uploadedImages });
                }
            }
        } catch (error) {
            if (currentImportFailureScope.current !== requestScope) return;
            const refused = error instanceof api.ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
            setFailedImport({
                scope: requestScope, file,
                reason: error instanceof Error && error.message ? error.message : 'WordWeft could not confirm the manuscript import.',
                priorChapterIds: uploadStarted && !refused ? priorChapterIds : undefined,
            });
        } finally {
            releaseImportNavigationLockRef.current?.();
            releaseImportNavigationLockRef.current = null;
            setIsImporting(false);
            isImportingRef.current = false;
            if (importInputRef.current) importInputRef.current.value = '';
        }
    };

    const checkFailedManuscriptImport = async (event: React.MouseEvent<HTMLButtonElement>) => {
        const recovery = failedImport;
        if (!recovery?.priorChapterIds || recovery.scope !== importFailureScope || importCheckInFlight.current) return;
        const trigger = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
        importCheckInFlight.current = true;
        setCheckingFailedImport(true);
        try {
            const snapshot = await api.getMe();
            if (currentImportFailureScope.current !== recovery.scope) return;
            const saved = snapshot?.writtenBooks?.find(story => story.id === bookId)?.chapters;
            const added = confirmedNewPrivateDrafts(saved, recovery.priorChapterIds);
            if (!snapshot || snapshot.id !== currentUser.id || !added) throw new Error('Unchecked chapter list');
            onUserUpdate(snapshot);
            if (added.length === 0) {
                setFailedImport({ ...recovery, priorChapterIds: undefined, reason: 'No new chapters were found in the saved list. Review the file to try again.' });
            } else {
                const count = added.length.toLocaleString();
                setFailedImport(null);
                setImportNotice(`${count} new private ${added.length === 1 ? 'draft is' : 'drafts are'} in the saved chapter list. Review them before importing again.`);
                if (trigger) requestAnimationFrame(() => {
                    if (currentImportFailureScope.current === recovery.scope && (document.activeElement === document.body || document.activeElement === trigger)) {
                        importStatusRef.current?.focus({ preventScroll: true });
                        importStatusRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
                    }
                });
            }
        } catch {
            if (currentImportFailureScope.current === recovery.scope) {
                setFailedImport({ ...recovery, reason: 'WordWeft still couldn’t confirm the saved chapter list. Check again before reimporting.' });
            }
        } finally {
            importCheckInFlight.current = false;
            setCheckingFailedImport(false);
        }
    };

    const createImportedCharacters = async (names: string[]) => {
        if (isCreatingImportedCharacters || !importReview) return;
        const requested = names.filter(name => importReview.candidates.includes(name));
        if (requested.length === 0) return;
        setIsCreatingImportedCharacters(true);
        const results = await Promise.allSettled(requested.map(name => api.createCharacter({ bookId, name, role: 'Secondary' })));
        const failedNames = requested.filter((_, index) => results[index].status === 'rejected');
        const addedSoFar = (importReview.addedSoFar ?? 0) + requested.length - failedNames.length;
        const addedCopy = `${addedSoFar} ${addedSoFar === 1 ? 'character' : 'characters'} added to the story bible.`;
        if (failedNames.length) {
            setImportReview({ ...importReview, candidates: failedNames, addedSoFar, retryNotice: `${addedCopy} ${failedNames.length} could not be added.` });
            setImportNotice(`${addedCopy} ${failedNames.length} could not be added; you can also add them from Characters.`);
        } else {
            setImportReview(null);
            setImportNotice(addedCopy);
        }
        setIsCreatingImportedCharacters(false);
    };

    if (!book) {
        return <section className="ww-manage-book-page ww-manage-empty" aria-labelledby="ww-missing-manuscript-title">
            <h1 id="ww-missing-manuscript-title">This story isn’t available in Studio.</h1>
            <p>Check that you’re using the right account, or open another manuscript from your stories.</p>
            <a href="/write?view=stories" className="ww-studio-primary">Open all your stories</a>
        </section>;
    }

    const progressCopy = importProgressCopy({ phase: importPhase, percent: importPercent, elapsedSeconds: importElapsedSeconds });
    const privateChapterCount = book.chapters.filter(chapter => chapter.status === 'draft').length;
    const scheduledChapterCount = book.chapters.filter(chapter => chapter.status === 'scheduled').length;
    const unavailableChapterStatusCount = book.chapters.length - publishedChapterCount - privateChapterCount - scheduledChapterCount;
    const workspaceStoryTitle = getStoryDisplayTitle(book);
    const workspaceTitle = { chapters: workspaceStoryTitle, characters: 'Characters', scenes: 'Scenes & timeline', notes: 'Private notes', bible: 'Story Bible' }[activeTab];
    const workspaceDescription = {
        chapters: chapterRosterIncomplete
            ? book.chapters.length > 0 ? 'Some chapters are unavailable' : 'Chapter list unavailable'
            : `${publishedChapterCount.toLocaleString()} published ${publishedChapterCount === 1 ? 'chapter' : 'chapters'} · ${privateChapterCount.toLocaleString()} private ${privateChapterCount === 1 ? 'draft' : 'drafts'}${scheduledChapterCount ? ` · ${scheduledChapterCount.toLocaleString()} scheduled` : ''}${unavailableChapterStatusCount ? ` · Status unavailable for ${unavailableChapterStatusCount.toLocaleString()} ${unavailableChapterStatusCount === 1 ? 'chapter' : 'chapters'}` : ''} · ${wordTotalLabel}`,
        characters: 'Build your cast and link character details to your manuscript.',
        scenes: 'Connect your chapters, scenes, and story chronology.',
        bible: 'Build a living world, with chapter-aware reveals for your readers.',
        notes: 'A private space for ideas, research, and reminders.',
    }[activeTab];

    return (
        <div className="ww-manage-book-page">
            <header className="ww-studio-pagehead ww-manage-heading">
                <span className="ww-studio-eyebrow">{activeTab === 'chapters' ? 'Your story' : <bdi dir="auto" className="[overflow-wrap:anywhere]">{workspaceStoryTitle}</bdi>}</span>
                <div><div><h1 ref={importReturnHeading} tabIndex={-1} dir="auto" className="[overflow-wrap:anywhere]">{workspaceTitle}</h1><p>{workspaceDescription}</p></div>{activeTab === 'chapters' && <a className="ww-studio-primary" href={newChapterHref}>New chapter <Plus size={19} aria-hidden="true" /></a>}</div>
            </header>
            {errorMsg && <div className="ww-manage-error" role="alert">{errorMsg}</div>}
            {failedImport?.scope === importFailureScope && <div className="ww-manage-error">
                <p role="alert" id="manuscript-import-failure" className="[overflow-wrap:anywhere]">Import was not confirmed for “<bdi dir="auto">{failedImport.file.name}</bdi>”. <bdi dir="auto">{failedImport.reason}</bdi></p>
                <p>{failedImport.priorChapterIds ? 'Check the saved chapter list first so you don’t import the same chapters twice.' : 'Reviewing this file again won’t import it.'}</p>
                <div className="flex flex-wrap gap-3">
                    <button type="button" className="ww-studio-text-link" aria-describedby="manuscript-import-failure" aria-disabled={checkingFailedImport || undefined} aria-busy={checkingFailedImport || undefined} onClick={event => failedImport.priorChapterIds ? void checkFailedManuscriptImport(event) : void prepareManuscriptImport(failedImport.file)}>{checkingFailedImport ? 'Checking chapter list…' : failedImport.priorChapterIds ? 'Check chapter list' : 'Review this file again'}</button>
                    <button type="button" className="ww-studio-text-link" disabled={checkingFailedImport} onClick={event => { if (event.detail === 0 && document.activeElement === event.currentTarget) importReturnHeading.current?.focus(); setFailedImport(null); }}>Dismiss</button>
                </div>
            </div>}
            {(importNotice || importImageNotice) && <div ref={importStatusRef} tabIndex={-1} className="ww-manage-import-notice focus-visible:outline focus-visible:outline-2" role="status">{importNotice}{importNotice && importImageNotice ? ' ' : ''}{importImageNotice}</div>}
            {chapterStatusNotice?.scope === chapterStatusScope && <p className="ww-manage-import-notice" role="status">{chapterStatusNotice.text}</p>}
            {undoImport && <div className="ww-manage-import-notice">{undoImport.count.toLocaleString()} imported {undoImport.count === 1 ? 'chapter' : 'chapters'} in your latest batch. <button className="ww-studio-text-link" onClick={() => { setUndoImportError(''); setShowUndoImport(true); }} disabled={pendingAction !== null}>Undo chapter import</button><small>Available while all imported chapters are unchanged and private.</small></div>}

            <div className="ww-manage-workspace">
                <nav className="ww-manage-tabs" aria-label="Story workspace">
                    {(['chapters', 'characters', 'bible', 'scenes', 'notes'] as Tab[]).map((tab) => (
                        <a key={tab} aria-current={activeTab === tab ? 'page' : undefined} href={`/write/book/${encodeURIComponent(bookId)}/manage${tab === 'chapters' ? '' : `?tab=${tab}`}`} className={activeTab === tab ? 'active' : ''}>
                            <span>{tab === 'notes' ? 'Private notes' : tab === 'bible' ? 'Story Bible' : tab === 'scenes' ? 'Scenes & timeline' : tab.charAt(0).toUpperCase() + tab.slice(1)}</span>
                            {tab === 'chapters' && !chapterRosterIncomplete && <small>{book.chapters.length.toLocaleString()}</small>}
                        </a>
                    ))}
                    <button onClick={() => setIsEditModalOpen(true)}>Story details</button>
                    <a href={`/write/analytics?book=${encodeURIComponent(bookId)}`}>Statistics</a>
                </nav>
                <div className="ww-manage-workspace-toolbar"><span className={`ww-studio-status ${hasConfirmedStoryStatus ? book.publicationStatus : "unknown"}`}>{isBookPublished ? 'Published' : hasConfirmedStoryStatus ? 'Private story' : 'Publication status unavailable'}</span>{hasConfirmedStoryStatus && <a className="ww-studio-text-link" href={`/book/${encodeURIComponent(book.id)}`} target="_blank" rel="noopener">{isBookPublished ? 'Preview story' : 'Preview private story'}<span className="sr-only"> (opens in a new tab)</span> <ExternalLink size={16} aria-hidden="true" /></a>}<DisclosureMenu label="Story actions">{isBookPublished && <button onClick={() => { setResumeReleaseSelection(undefined); setShowPublishStoryDialog(true); }} disabled={pendingAction !== null}>Review story release</button>}<button onClick={() => importInputRef.current?.click()} disabled={isImporting}><Upload size={16} />{isImporting ? 'Importing…' : 'Import manuscript'}</button>{hasConfirmedStoryStatus && <button onClick={handleBookPublishToggle} disabled={pendingAction !== null}>{pendingAction === 'book-status' ? 'Updating…' : isBookPublished ? 'Return to draft' : 'Publish story'}</button>}<button onClick={() => setIsEditModalOpen(true)}>Edit story details</button><button className="danger" onClick={() => setShowDeleteBookConfirm(true)} disabled={pendingAction !== null}>Delete story</button></DisclosureMenu><input ref={importInputRef} className="sr-only" type="file" tabIndex={-1} aria-label="Import manuscript file" accept=".txt,.md,.markdown,.docx" disabled={isImporting} onChange={event => prepareManuscriptImport(event.target.files?.[0])} /></div>
                {activeTab !== 'chapters' && <div className="ww-manage-guide-note">Private notes stay visible only to you. Public character fields linked in your manuscript appear in the reader’s story guide. Private fields stay hidden; spoiler details follow their reveal rules.</div>}
                {activeTab === 'chapters' && (
                    <section className="ww-manage-chapters">
                        <div className="ww-manage-section-head">
                            <div><span>Manuscript</span><h2>Chapters</h2></div>
                            <p>{chapterRosterIncomplete ? 'Full chapter count unavailable' : `${publishedChapterCount.toLocaleString()} of ${book.chapters.length.toLocaleString()} published`}</p>
                        </div>
                        {releaseListStatus !== 'idle' && <div data-release-recovery className="mb-4">
                            <p id="studio-release-list-notice" ref={releaseListNotice} tabIndex={-1} role="status" className="ww-planning-help">
                                {releaseListStatus === 'checking' || releaseListStatus === 'retrying' ? 'Checking the latest chapter list…'
                                    : releaseListStatus === 'ready' ? 'A fresh chapter list is loaded.'
                                    : 'Couldn’t refresh the chapter list. Check again before retrying the release.'}
                            </p>
                            {(releaseListStatus === 'error' || releaseListStatus === 'retrying') && (
                                <button type="button" className="ww-studio-text-link min-h-11 aria-disabled:cursor-wait aria-disabled:opacity-70"
                                    aria-describedby="studio-release-list-notice" aria-disabled={releaseListStatus === 'retrying' || undefined}
                                    aria-busy={releaseListStatus === 'retrying' || undefined} onClick={() => void refreshReleaseList(true)}>
                                    {releaseListStatus === 'retrying' ? 'Checking chapter list…' : 'Check chapter list again'}
                                </button>
                            )}
                        </div>}
                        {chapterRosterIncomplete && <div className="ww-manage-empty ww-manage-empty-search">
                            <h3>{book.chapters.length > 0 ? 'Showing the chapters WordWeft could load.' : 'WordWeft couldn’t load your chapter list.'}</h3>
                            <p>{ambiguousChapterRoster ? 'Some chapter addresses couldn’t be verified. Check the saved list before reviewing a release.' : 'This doesn’t mean any chapters were deleted. Check again for the saved list.'}</p>
                            {chapterRosterError && <p role="status">{chapterRosterError}</p>}
                            <button ref={chapterRosterRetryButton} type="button" aria-disabled={checkingChapterRoster || !!pendingAction || isImporting || undefined} aria-busy={checkingChapterRoster || undefined}
                                onClick={event => void retryChapterRoster(event)}>{checkingChapterRoster ? 'Checking chapter list…' : 'Retry chapter list'}</button>
                        </div>}
                        {book.chapters.length > 0 && <div className="ww-manage-chapter-filters"><div className="flex min-w-0 grow basis-[200px] items-center gap-2 max-[640px]:basis-full"><Search size={17} aria-hidden="true" className="shrink-0" /><input ref={chapterSearchInput} type="search" dir="auto" className="min-w-0 [&::-webkit-search-cancel-button]:appearance-none" aria-label="Search chapters" maxLength={chapterSearchLimit} aria-describedby={[chapterSearch.trim() && visibleChapters.length && "studio-chapter-search-keys",
                            chapterSearchPasteWarning && "studio-chapter-paste-limit"].filter(Boolean).join(" ") || undefined} placeholder={canVerifyChapterOrder ? 'Title or chapter #' : 'Chapter title'} value={chapterSearchDraft ?? chapterSearch}
                            onPaste={event => {
                                const field = event.currentTarget;
                                const raw = event.clipboardData.getData('text/plain');
                                const text = raw.replace(/[\r\n]+/g, ' ');
                                const start = field.selectionStart ?? 0;
                                const end = field.selectionEnd ?? start;
                                if (field.value.length - (end - start) + text.length > chapterSearchLimit) {
                                    event.preventDefault();
                                    setChapterSearchPasteWarning(true);
                                    requestAnimationFrame(() => {
                                        const notice = document.getElementById('studio-chapter-paste-limit');
                                        if (!notice || document.activeElement !== field) return;
                                        const viewport = window.visualViewport;
                                        const offset = viewport?.offsetTop ?? 0;
                                        const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
                                        const dock = document.querySelector('.v2-bottom-nav');
                                        const header = document.querySelector('.v2-nav-wrap');
                                        const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
                                        const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
                                        const fieldTop = field.getBoundingClientRect().top;
                                        const noticeEnd = notice.getBoundingClientRect().bottom;
                                        const shift = fieldTop < top || noticeEnd - fieldTop > bottom - top
                                            ? fieldTop - top : Math.max(0, noticeEnd - bottom);
                                        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                                    });
                                } else if (text !== raw) {
                                    event.preventDefault();
                                    field.setRangeText(text, start, end, 'end');
                                    setChapterSearchPasteWarning(false);
                                    if (composingChapterSearch.current) setChapterSearchDraft(field.value);
                                    else changeChapterControls(field.value, chapterFilter);
                                }
                            }}
                            onKeyDown={event => {
                                if (event.key === 'Escape' && (chapterSearch || chapterSearchPasteWarning) && !event.defaultPrevented && !event.nativeEvent.isComposing
                                    && event.nativeEvent.keyCode !== 229 && !composingChapterSearch.current
                                    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    if (event.repeat) return;
                                    if (chapterSearchPasteWarning) setChapterSearchPasteWarning(false);
                                    else changeChapterControls('', chapterFilter);
                                    return;
                                }
                                if ((event.key !== 'Enter' && event.key !== 'ArrowDown') || !chapterSearch.trim() || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composingChapterSearch.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                const section = event.currentTarget.closest('section');
                                const chapter = section?.querySelector<HTMLElement>('.ww-manage-chapter-list :is([data-studio-chapter-link], [data-unopenable-chapter-result])');
                                const destination = chapter ?? (event.key === 'Enter' ? chapterSearchEmptyHeading.current : null);
                                if (!destination) return;
                                event.preventDefault();
                                destination.focus({ preventScroll: true });
                                destination.scrollIntoView({ block: 'center' });
                            }}
                            onCompositionStart={event => {
                                composingChapterSearch.current = true;
                                setChapterSearchDraft(event.currentTarget.value);
                            }}
                            onCompositionEnd={event => {
                                if (!composingChapterSearch.current) { event.currentTarget.value = chapterSearch; return; }
                                composingChapterSearch.current = false;
                                setChapterSearchDraft(null);
                                changeChapterControls(event.currentTarget.value, chapterFilter);
                            }}
                            onChange={event => {
                                setChapterSearchPasteWarning(false);
                                if (composingChapterSearch.current) setChapterSearchDraft(event.currentTarget.value);
                                else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = chapterSearch;
                                else changeChapterControls(event.currentTarget.value, chapterFilter);
                            }} />{(chapterSearchDraft ?? chapterSearch) && <button type="button" aria-label="Clear chapter search" className="min-h-11 min-w-11 shrink-0 rounded-sm px-2 text-xs font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => {
                                composingChapterSearch.current = false;
                                setChapterSearchDraft(null);
                                setChapterSearchPasteWarning(false);
                                changeChapterControls('', chapterFilter);
                                chapterSearchInput.current?.focus();
                            }}>Clear</button>}</div><label>Status<select aria-label="Chapter status"  value={chapterFilter} onChange={event => changeChapterControls(chapterSearch, event.target.value as ChapterFilter)}><option value="all">All chapters</option><option value="draft">Private drafts</option><option value="published">Published</option><option value="scheduled">Scheduled</option>{(unavailableChapterStatusCount > 0 || chapterFilter === "unknown") && <option value="unknown">Status unavailable</option>}</select></label><span role="status">{visibleChapters.length === book.chapters.length
                                ? `${book.chapters.length.toLocaleString()} ${book.chapters.length === 1 ? 'chapter' : 'chapters'}`
                                : `${visibleChapters.length.toLocaleString()} of ${book.chapters.length.toLocaleString()} ${book.chapters.length === 1 ? 'chapter' : 'chapters'}`}{chapterRosterIncomplete ? ' shown' : ''}</span></div>}
                        {chapterSearchPasteWarning && <p id="studio-chapter-paste-limit" role="status" className="ww-planning-help">Nothing was pasted. Chapter search supports up to {chapterSearchLimit.toLocaleString()} characters.</p>}
                        {chapterSearch.trim() && visibleChapters.length > 0 && <p id="studio-chapter-search-keys" className="ww-planning-help">{firstSearchResultCanOpen
                            ? 'Press Enter or Down Arrow to focus the first matching chapter.'
                            : 'The first match can’t open in the editor. Press Enter or Down Arrow to see why.'}</p>}
                        {chapterOrderNotice?.bookId === bookId && <div className="ww-planning-help mb-3">
                            {visibleChapters.some(chapter => chapter.id === chapterOrderNotice.chapterId) ? <button type="button" className="ww-studio-text-link min-h-11 underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                                const destination = document.getElementById(`studio-chapter-title-${encodeURIComponent(chapterOrderNotice.chapterId)}`);
                                destination?.scrollIntoView({ block: 'center', behavior: 'instant' });
                                destination?.focus({ preventScroll: true });
                            }}>Show moved chapter</button> : <p className="font-semibold" role="status">“<bdi dir="auto">{chapterOrderNotice.title}</bdi>” moved to chapter {chapterOrderNotice.position.toLocaleString()}.</p>}
                        </div>}
                        {copyCheckNotice?.scope === copyScope && <p className="ww-planning-help mb-3" role="status">{copyCheckNotice.text}</p>}
                        {copiedChapter?.bookId === bookId && <div className="ww-planning-help mb-3"><p role="status">{copiedChapter.title ? <>{copiedChapter.matchedAfterCheck ? 'Found a matching private draft: ' : 'Private draft created: '}“<bdi dir="auto">{copiedChapter.title}</bdi>”.</> : 'Private draft created.'}</p>{copiedChapter.chapterId && <a ref={copiedChapterLink} className="ww-studio-text-link focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" href={`/write/book/${encodeURIComponent(bookId)}/chapter/${encodeURIComponent(copiedChapter.chapterId)}/edit`}>Open copied draft</a>}</div>}
                        {!canVerifyChapterOrder && !chapterRosterIncomplete && <p className="ww-planning-help mb-3" role="status">Reordering is unavailable because WordWeft couldn’t verify every chapter address. Your manuscript stays where it is.</p>}
                        <div ref={managedChapterListRef} className="ww-manage-chapter-list" onClickCapture={event => {
                            if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                            const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href$="/edit"]') : null;
                            if (!link) return;
                            const entryId = readHistoryState().wordWeftEntryId;
                            updateHistoryState({ wordWeftStudioChapterReturn:
                                entryId
                                    ? { entryId, bookId, ownerId: currentUser.id, href: link.getAttribute('href'), search: chapterSearch, filter: chapterFilter, keyboard: event.detail === 0 && document.activeElement === link }
                                    : null });
                        }}>
                            {book.chapters.length > 0 ? visibleChapters.map((chapter) => {
                                const index = book.chapters.indexOf(chapter);
                                const hasAmbiguousAddress = duplicateChapterAddresses.has(listedChapterAddresses[index]);
                                return (
                                <ChapterListItem
                                    key={hasAmbiguousAddress ? `ambiguous:${index}` : `chapter:${chapter.id}`}
                                    chapter={chapter}
                                    hasAmbiguousAddress={hasAmbiguousAddress}
                                    bookId={book.id}
                                    canSharePublicly={isBookPublished}
                                    index={index} chapterNumbersUnconfirmed={!canVerifyChapterOrder}
                                    chapterTitleShared={canVerifyChapterOrder && (chapterTitleCounts.get(chapterTitleKey(chapter, index)) ?? 0) > 1}
                                    previousChapterTitle={index > 0 ? chapterRowTitle(book.chapters[index - 1], index - 1) : undefined}
                                    nextChapterTitle={index + 1 < book.chapters.length ? chapterRowTitle(book.chapters[index + 1], index + 1) : undefined}
                                    isBusy={pendingAction !== null}
                                    duplicating={pendingAction === `duplicate-chapter:${chapter.id}`}
                                    checkingCopy={pendingAction === `check-copy:${chapter.id}`}
                                    copyNeedsCheck={!!uncertainCopies[copyKey(chapter.id)]}
                                    moving={pendingAction === `reorder-chapter:${chapter.id}`}
                                    rowActionError={chapterActionError?.bookId === book.id && chapterActionError.ownerId === currentUser.id && chapterActionError.chapterId === chapter.id ? chapterActionError.text : undefined}
                                    movedPosition={chapterOrderNotice?.bookId === book.id && chapterOrderNotice.chapterId === chapter.id ? chapterOrderNotice.position : undefined}
                                    rowActionErrorTitle={chapterActionError?.bookId === book.id && chapterActionError.ownerId === currentUser.id && chapterActionError.chapterId === chapter.id ? chapterActionError.failedMoveTitle : undefined}
                                    onPublishToggle={() => handlePublishChapterToggle(chapter.id)}
                                    onCancelSchedule={() => { setScheduleCancelError(''); setScheduleCancelTarget({ id: chapter.id, title: chapterRowTitle(chapter, index, !canVerifyChapterOrder) }); }}
                                    onDelete={() => { setDeleteChapterError(''); setDeleteChapterTarget({ id: chapter.id, title: chapterRowTitle(chapter, index, !canVerifyChapterOrder),
                                        readerHistory: isBookPublished && chapter.status === 'published' ? 'live'
                                            : chapter.publishedAt || chapter.status === 'published' || chapter.commentCount > 0 ? 'previous' : 'none',
                                    }); }}
                                    onShare={() => setShareChapter(chapter)}
                                    onDuplicate={event => performChapterAction(chapter.id, undefined, event.detail === 0 ? event.currentTarget.closest('details')?.querySelector('summary') : undefined)}
                                    onMove={(direction, origin) => performChapterAction(chapter.id, direction, origin)}
                                    chapterCount={book.chapters.length}
                                    canMoveUp={canVerifyChapterOrder && !!movePrivateChapter(book.chapters, chapter.id, -1)}
                                    canMoveDown={canVerifyChapterOrder && !!movePrivateChapter(book.chapters, chapter.id, 1)}
                                />
                                );
                            }) : !chapterRosterIncomplete && (
                                <div className="ww-manage-empty">
                                    <span>01</span>
                                    <h3>Every story starts with a blank page.</h3>
                                    <p>Create the opening chapter. It stays private until you decide to publish it.</p>
                                    <a className="ww-studio-primary" href={newChapterHref}>
                                        Start the first chapter <span aria-hidden="true">→</span>
                                    </a>
                                </div>
                            )}
                        </div>
                        {book.chapters.length > 0 && visibleChapters.length === 0 && <div className="ww-manage-empty ww-manage-empty-search"><h3 ref={chapterSearchEmptyHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{chapterRosterIncomplete ? "No matches in the chapters loaded so far." : "No chapters match."}</h3>{chapterSearch.trim() && <p className="[overflow-wrap:anywhere]">Searched for <bdi dir="auto">“{chapterSearch.trim()}”</bdi>.</p>}<p>{canExpandChapterSearch ? 'Matching chapters have a different status.' : !canVerifyChapterOrder ? Number.isFinite(searchedChapterNumber) ? 'Chapter numbers couldn’t be confirmed. Search by title or reload the chapter list.' : 'Try another title or status.' : 'Try another title, chapter number, or status.'}</p>{chapterRosterIncomplete && <>
                            {chapterRosterError && <p id="studio-chapter-search-roster-error" className="text-sm">{chapterRosterError}</p>}
                            <button type="button" className="min-h-11 underline focus-visible:outline focus-visible:outline-2" aria-disabled={checkingChapterRoster || !!pendingAction || isImporting || undefined} aria-busy={checkingChapterRoster || undefined}
                                aria-describedby={chapterRosterError ? "studio-chapter-search-roster-error" : undefined}
                                onClick={event => void retryChapterRoster(event, true)}>{checkingChapterRoster ? "Checking chapter list…" : "Check remaining chapters"}</button>
                        </>}{chapterSearch.trim() && <p id="studio-chapter-filter-recovery" className="text-sm">{canExpandChapterSearch
                            ? 'Search all statuses keeps the same chapter query and removes the status filter.'
                            : 'Show all chapters clears the chapter search and removes the status filter.'}</p>}<button type="button" aria-describedby={chapterSearch.trim() ? "studio-chapter-filter-recovery" : undefined} onClick={event => {
                            changeChapterControls(canExpandChapterSearch ? chapterSearch : '', 'all');
                            if (event.detail === 0 && document.activeElement === event.currentTarget) revealChapterSearch();
                        }}>{canExpandChapterSearch ? 'Search all statuses' : 'Show all chapters'}</button>{chapterSearch.trim() && <button type="button" className="ml-2 min-h-11 underline focus-visible:outline focus-visible:outline-2" onClick={() => revealChapterSearch(true)}>Edit chapter search</button>}</div>}
                    </section>
                )}

                {activeTab === 'characters' && <CharacterList bookId={bookId} ownerId={currentUser.id} compact />}
                {activeTab === 'scenes' && <SceneList key={bookId} bookId={bookId} ownerId={currentUser.id} chapters={book.chapters} chapterOrderKnown={canVerifyChapterOrder} compact />}
                {activeTab === 'bible' && <StoryBible key={bookId} bookId={bookId} ownerId={currentUser.id} chapters={book.chapters} chapterOrderKnown={canVerifyChapterOrder} />}
                {activeTab === 'notes' && <NoteList key={notebookEntryId} searchEntryId={notebookEntryId} bookId={bookId} ownerId={currentUser.id} compact />}
            </div>

            <EditBookModal
                isOpen={isEditModalOpen}
                onClose={() => setIsEditModalOpen(false)}
                book={book}
                currentUserDateOfBirth={currentUser.dateOfBirth}
                onUpdate={handleBookUpdate}
            />

            {releaseTarget && <ReleaseImpactDialog includePublishedUpdates={reviewStoryUpdates} bookId={bookId} chapterId={releaseTarget} bookTitle={workspaceStoryTitle} onBack={reviewStoryUpdates ? () => {
                setResumeReleaseSelection(reviewedChapterIds.current);
                setReleaseTarget(null);
                setShowPublishStoryDialog(true);
            } : undefined} onClose={() => setReleaseTarget(null)} onReturnUnconfirmed={() => {
                setReleaseTarget(null);
                requestAnimationFrame(() => importReturnHeading.current?.focus({ preventScroll: true }));
                void refreshReleaseList();
            }} onPublished={(updatedUser, storyBecomesPublic) => { onUserUpdate(updatedUser); setErrorMsg(null); if (storyBecomesPublic) setShowPublishCelebration(true); }} />}
            <PublishStoryDialog
                isOpen={showPublishStoryDialog}
                chapters={book.chapters}
                chapterRosterIncomplete={chapterRosterIncomplete}
                onReturnToChapterList={() => {
                    setShowPublishStoryDialog(false);
                    if (activeTab !== 'chapters') navigatePath(`/write/book/${encodeURIComponent(bookId)}/manage`);
                    requestAnimationFrame(() => {
                        const retry = chapterRosterRetryButton.current;
                        if (!retry) return;
                        retry.focus({ preventScroll: true });
                        retry.scrollIntoView({ block: 'center', behavior: 'instant' });
                    });
                }}
                resumeSelection={resumeReleaseSelection}
                isPublishing={pendingAction === 'book-status'}
                onClose={() => setShowPublishStoryDialog(false)}
                onPublish={confirmStoryPublication}
            />

            {stagedImport && <ManuscriptPreflightDialog file={stagedImport.file} preview={stagedImport.preview} error={stagedImport.error} replacementError={stagedImport.replacementError} needsAnotherFile={stagedImport.needsAnotherFile} onChooseFile={() => importInputRef.current?.click()} onClose={cancelPreflight} onRetry={() => prepareManuscriptImport(stagedImport.file)} onConfirm={() => { const file = stagedImport.file; cancelPreflight(); void handleManuscriptImport(file); }} />}
            <ConfirmDialog isOpen={showUndoImport} title="Undo imported chapters?" message={`Remove ${(undoImport?.count ?? 0).toLocaleString()} imported ${undoImport?.count === 1 ? 'chapter' : 'chapters'}? This only succeeds while every imported chapter is unchanged and private. Characters you added separately stay in your story bible.`} confirmLabel="Undo chapter import" processingLabel="Undoing import…" isProcessing={pendingAction === 'undo-import'} error={undoImportError} onConfirm={undoManuscript} onCancel={() => { setUndoImportError(''); setShowUndoImport(false); }} />
            {importReview && (
                <ImportCharacterReviewDialog
                    candidates={importReview.candidates}
                    embeddedImages={importReview.embeddedImages}
                    uploadedImages={importReview.uploadedImages}
                    retryNotice={importReview.retryNotice}
                    isSaving={isCreatingImportedCharacters}
                    onClose={() => setImportReview(null)}
                    onCreate={createImportedCharacters}
                />
            )}

            {isImporting && (
                <div className="ww-import-progress-overlay">
                    <div ref={importProgressDialog} tabIndex={-1} className="ww-import-progress-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white" role="dialog" aria-modal="true" aria-labelledby="import-progress-title" aria-describedby="import-progress-detail" aria-busy="true">
                        <div className="ww-import-progress-mark" aria-hidden="true">
                            <span /><span /><span />
                        </div>
                        <p className="ww-import-progress-eyebrow">Importing <bdi dir="auto">{importFileName}</bdi></p>
                        <h2 id="import-progress-title">{progressCopy.title}</h2>
                        <p id="import-progress-detail">{progressCopy.detail}</p>
                        <div className={`ww-import-progress-track ${progressCopy.determinate ? '' : 'indeterminate'}`} aria-hidden="true">
                            <i style={progressCopy.determinate ? { width: `${progressCopy.percent}%` } : undefined} />
                        </div>
                        <p className="ww-import-progress-note">Keep this page open. You can continue when every chapter and embedded image is safely saved.</p>
                    </div>
                </div>
            )}

            <ConfirmDialog
                isOpen={showReturnDraftConfirm}
                title="Return story to draft?"
                message={`The story and every chapter will be removed from public reading. Your writing stays saved and can be published again later. ${storyUnpublishScheduleNotice(book.chapters)}`}
                confirmLabel="Return to draft"
                processingLabel="Updating story…"
                tone="warning"
                isProcessing={pendingAction === 'book-status'}
                error={returnDraftError}
                onConfirm={confirmReturnStoryToDraft}
                onCancel={() => { setReturnDraftError(''); setShowReturnDraftConfirm(false); }}
            />

            <ConfirmDialog
                isOpen={!!chapterStatusTarget}
                title={checkingChapterStatus ? 'Check chapter status' : chapterStatusTarget?.mode === 'publish-story' ? 'Publish story with this chapter?' : chapterStatusTarget?.mode === 'unpublish-single' ? 'Unpublish this chapter?' : 'Unpublish this chapter and later chapters?'}
                message={checkingChapterStatus ? 'Check the saved chapter list. This won’t publish or unpublish any chapters.' : chapterStatusTarget?.mode === 'publish-story'
                    ? `“${chapterStatusTarget?.title}” belongs to a private story. Publishing it will also publish the story and ${chapterStatusTarget?.laterCount ? `${chapterStatusTarget.laterCount} preceding ${chapterStatusTarget.laterCount === 1 ? 'chapter' : 'chapters'}` : 'make this its first public chapter'}.`
                    : chapterStatusTarget?.mode === 'unpublish-single'
                        ? <>Readers will no longer be able to open “<bdi dir="auto">{chapterStatusTarget.title}</bdi>”. Your writing stays saved as a private draft.</>
                        : <>To keep the reading order intact, “<bdi dir="auto">{chapterStatusTarget?.title}</bdi>” and {chapterStatusTarget?.laterCount.toLocaleString()} later {chapterStatusTarget?.laterCount === 1 ? 'chapter' : 'chapters'} will return to draft.{chapterStatusTarget?.laterReleaseLabels?.length ? <> Affected releases in your current chapter list: {chapterStatusTarget.laterReleaseLabels.map(({ ordinal, title, status }, index) => <React.Fragment key={ordinal}>{index > 0 && '; '}{ordinal}{title && <>: “<bdi dir="auto">{title}</bdi>”</>} ({status})</React.Fragment>)}{chapterStatusTarget.laterCount > 3 ? `; and ${(chapterStatusTarget.laterCount - 3).toLocaleString()} more` : ''}.</> : ''}{chapterStatusTarget?.hasLaterSchedule ? ' Any affected scheduled releases will be cancelled.' : ''}</>}
                confirmLabel={checkingChapterStatus ? 'Check chapter status' : chapterStatusTarget?.mode === 'publish-story' ? 'Publish story' : chapterStatusTarget?.mode === 'unpublish-single' ? 'Unpublish chapter' : 'Unpublish chapters'}
                processingLabel={checkingChapterStatus ? 'Checking chapters…' : 'Updating chapters…'}
                tone={checkingChapterStatus ? 'primary' : chapterStatusTarget?.mode === 'publish-story' ? 'primary' : chapterStatusTarget?.mode === 'unpublish-single' ? 'danger' : 'warning'}
                isProcessing={!!chapterStatusTarget && pendingAction === `chapter-status:${chapterStatusTarget.id}`}
                error={chapterStatusError}
                onConfirm={() => {
                    if (chapterStatusTarget) void performChapterPublishToggle(chapterStatusTarget.id);
                }}
                onCancel={() => { setChapterStatusError(''); setChapterStatusTarget(null); }}
            />

            {/* Delete Chapter Confirmation */}
            <ConfirmDialog
                isOpen={!!deleteChapterTarget}
                title="Delete Chapter"
                message={<>Deleting “<bdi dir="auto">{deleteChapterTarget?.title}</bdi>” permanently removes its manuscript and version history.{
                    deleteChapterTarget?.readerHistory === 'live'
                        ? ' Readers will lose access to this chapter. Its comments and saved reading progress will also be removed.'
                        : deleteChapterTarget?.readerHistory === 'previous'
                            ? ' Any comments and saved reading progress from the previous release will also be removed.'
                            : ''
                } This cannot be undone.</>}
                confirmLabel="Delete chapter"
                onConfirm={() => deleteChapterTarget && handleDeleteChapter(deleteChapterTarget.id)}
                onCancel={() => { setDeleteChapterTarget(null); setDeleteChapterError(''); }}
                error={deleteChapterError}
                isProcessing={!!deleteChapterTarget && pendingAction === `delete-chapter:${deleteChapterTarget.id}`}
                processingLabel="Deleting chapter…"
            />

            <ConfirmDialog
                isOpen={!!scheduleCancelTarget}
                title="Cancel this chapter’s release?"
                message={<>“<bdi dir="auto" className="[overflow-wrap:anywhere]">{scheduleCancelTarget?.title || 'This chapter'}</bdi>” returns to a private draft. Its text stays saved and you can choose a new release time later.</>}
                cancelLabel="Keep schedule"
                confirmLabel="Cancel scheduled release"
                processingLabel="Cancelling release…"
                isProcessing={!!scheduleCancelTarget && pendingAction === `chapter-status:${scheduleCancelTarget.id}`}
                error={scheduleCancelError}
                onConfirm={() => { if (scheduleCancelTarget) void handleCancelSchedule(scheduleCancelTarget.id); }}
                onCancel={() => { setScheduleCancelTarget(null); setScheduleCancelError(''); }}
            />

            {/* Delete Book Confirmation */}
            <ConfirmDialog
                isOpen={showDeleteBookConfirm}
                title="Delete story?"
                message={<>Deleting “<bdi dir="auto">{workspaceStoryTitle}</bdi>” permanently removes the story, all its chapters, and its reviews, comments, and reading progress. This action cannot be undone.</>}
                confirmLabel="Delete story"
                processingLabel="Deleting story…"
                isProcessing={pendingAction === 'delete-book'}
                error={deleteBookError}
                onConfirm={handleDeleteBook}
                onCancel={() => { setShowDeleteBookConfirm(false); setDeleteBookError(''); }}
            />

            {/* W4: Chapter-level share modal */}
            {shareChapter && (
            <ShareModal
                    isOpen={!!shareChapter}
                    onClose={() => setShareChapter(null)}
                    book={book}
                    chapter={shareChapter.hasUnpublishedChanges === true
                        ? { ...shareChapter, title: 'Published chapter', content: '' }
                        : shareChapter}
                    shareTextOverride={shareChapter.hasUnpublishedChanges === true
                        ? `Read the published chapter from '${workspaceStoryTitle}' on WordWeft.`
                        : `New chapter alert: '${releaseChapterTitle(shareChapter.title)}' from '${workspaceStoryTitle}'. Read it on WordWeft!`}
                />
            )}

            {/* W2: Book publish celebration */}
            {showPublishCelebration && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div ref={publishCelebrationDialog} role="dialog" aria-modal="true" aria-labelledby="studio-publish-success-title" aria-describedby="studio-publish-success-detail" tabIndex={-1} className="bg-white dark:bg-dark-surface w-full max-w-md rounded-2xl shadow-2xl p-8 text-center overflow-y-auto">
                        <div className="w-16 h-16 mx-auto mb-4 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center">
                            <CheckCircleIcon className="w-10 h-10 text-green-600" aria-hidden="true" />
                        </div>
                        <h3 id="studio-publish-success-title" className="text-2xl font-bold text-text-rich dark:text-dark-text-rich mb-2">Your book is published!</h3>
                        <p id="studio-publish-success-detail" className="text-text-body dark:text-dark-text-body mb-6 [overflow-wrap:anywhere]">
                            <bdi dir="auto">{book.title}</bdi> is now live. Let the world discover your story.
                        </p>
                        <div className="flex flex-col gap-3">
                            <button
                                type="button"
                                onClick={() => { setShowPublishCelebration(false); setBookShareOpen(true); }}
                                className="w-full py-3 rounded-xl font-bold text-white bg-accent hover:bg-primary transition-colors flex items-center justify-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                <ShareIcon className="w-5 h-5" /> Share Your Book
                            </button>
                            <button
                                type="button"
                                data-dialog-focus
                                onClick={closePublishCelebration}
                                className="w-full py-2.5 rounded-xl font-semibold text-gray-500 dark:text-gray-400 hover:text-text-rich dark:hover:text-dark-text-rich transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                            >
                                Later
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* W2: Book-level share modal */}
            {bookShareOpen && (
                <ShareModal
                    isOpen={bookShareOpen}
                    onClose={() => setBookShareOpen(false)}
                    book={book}
                    shareTextOverride={`I just published '${workspaceStoryTitle}' on WordWeft! Check it out.`}
                />
            )}
        </div>
    );
};
