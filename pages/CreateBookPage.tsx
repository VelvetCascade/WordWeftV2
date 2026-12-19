
import '../styles/planning.css';
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import type { User, AgeRating, ContentWarning } from '../types';
import { ArrowLeftIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { ImageUpload } from '../components/ImageUpload';
import { getReturnNavigation, goBackOrReplace, replaceHash, routePath } from '../utils/navigation';
import { ArrowRight, Check, LockKeyhole } from 'lucide-react';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { isCompatibleForm } from '../utils/formDrafts';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormDraftNotice } from '../components/FormDraftNotice';
import { readerPassageExcerpt } from '../utils/readingTools';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';

interface CreateBookPageProps {
    currentUser: User;
    onUserUpdate: (user: User) => void;
}


const revealStoryFieldNotice = (field: HTMLElement, noticeId: string, aboveField = false) => {
    requestAnimationFrame(() => {
        const notice = document.getElementById(noticeId);
        if (!notice || document.activeElement !== field) return;
        const viewport = window.visualViewport;
        const offset = viewport?.offsetTop ?? 0;
        const viewportEnd = offset + (viewport?.height ?? window.innerHeight);
        const dock = document.querySelector('.v2-bottom-nav');
        const header = document.querySelector('.v2-nav-wrap');
        const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? offset) + 8;
        const bottom = Math.min(viewportEnd, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportEnd) - 8;
        const fieldBox = field.getBoundingClientRect();
        const noticeBox = notice.getBoundingClientRect();
        // For a tall textarea, keep its warning and the start of the field visible.
        const start = aboveField ? noticeBox.top : fieldBox.top;
        const end = aboveField ? Math.min(fieldBox.bottom, fieldBox.top + 56) : noticeBox.bottom;
        const shift = start < top || end - start > bottom - top
            ? start - top : Math.max(0, end - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    });
};

const SYNOPSIS_LIMIT = 50_000;

const STORY_TITLE_LIMIT = 100;
const STORY_SUMMARY_LIMIT = 200;

const emptyStoryDetails = {
    title: '', description: '', summary: '', tags: '', selectedGenres: [] as string[], category: '',
    ageRating: 'TEEN_13' as AgeRating, contentWarnings: [] as ContentWarning[], customDisclaimer: '',
    isAIGenerated: false, coverUrl: '', coverFileId: null as string | null, customCategory: '',
};
type StoryDetailsDraft = typeof emptyStoryDetails;
const validStoryDraft = (value: unknown): value is StoryDetailsDraft => isCompatibleForm(emptyStoryDetails, value)
    && ['ALL_AGES', 'TEEN_13', 'MATURE_18', 'ADULT_21'].includes(value.ageRating);

const createGenreLabel = (value: string) => decodeDisplayEntities(value).trim() || value.trim();
const normalizeCreateGenreSearch = (value: string) => createGenreLabel(value)
    .replace(/[\u3000\uFF01-\uFF9F]+/gu, chunk => chunk.normalize('NFKC')).toLocaleLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC');

export const CreateBookPage: React.FC<CreateBookPageProps> = ({ currentUser, onUserUpdate }) => {
    const { trackEvent } = useAnalytics();
    const recovery = useRecoverableForm(currentUser.id, 'new-story', emptyStoryDetails, validStoryDraft);
    const { title, description, summary, tags, selectedGenres, category, ageRating, contentWarnings,
        customDisclaimer, isAIGenerated, coverUrl, coverFileId, customCategory } = recovery.value;
    const field = <K extends keyof StoryDetailsDraft,>(name: K) => (next: React.SetStateAction<StoryDetailsDraft[K]>) =>
        recovery.setValue(previous => ({ ...previous, [name]: typeof next === 'function' ? (next as (value: StoryDetailsDraft[K]) => StoryDetailsDraft[K])(previous[name]) : next }));
    const setTitle = field('title'), setDescription = field('description'), setSummary = field('summary'),
        setTags = field('tags'), setSelectedGenres = field('selectedGenres'), setCategory = field('category'),
        setAgeRating = field('ageRating'), setContentWarnings = field('contentWarnings'),
        setCustomDisclaimer = field('customDisclaimer'), setIsAIGenerated = field('isAIGenerated'),
        setCoverUrl = field('coverUrl'), setCoverFileId = field('coverFileId'), setCustomCategory = field('customCategory');
    const [genresError, setGenresError] = useState('');
    const [genresIncomplete, setGenresIncomplete] = useState(false);
    const genreRetryOrigin = useRef<HTMLButtonElement | null>(null);
    const [allGenres, setAllGenres] = useState<string[]>([]);
    const [isLoadingGenres, setIsLoadingGenres] = useState(true);
    const [genreAttempt, setGenreAttempt] = useState(0);
    const ageRatingInput = useRef<HTMLSelectElement>(null);
    const [genreSearch, setGenreSearch] = useState('');
    const composingGenreSearch = useRef(false);
    const [genreSearchDraft, setGenreSearchDraft] = useState<string | null>(null);
    const genreSearchInput = useRef<HTMLInputElement>(null);
    const genreMatches = useRef<HTMLDivElement>(null);
    const genreNoMatches = useRef<HTMLParagraphElement>(null);
    const genreRetryControl = useRef<HTMLButtonElement>(null);
    const focusGenreSearch = React.useCallback(() => {
        const field = genreSearchInput.current;
        if (!field) return;
        field.focus({ preventScroll: true });
        requestAnimationFrame(() => {
            if (!field.isConnected || document.activeElement !== field) return;
            const bounds = field.getBoundingClientRect();
            const height = window.visualViewport?.height ?? window.innerHeight;
            if (bounds.top < 96 || bounds.bottom > height - 68) field.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
    }, []);
    const [isCoverUploading, setIsCoverUploading] = useState(false);
    const [submitError, setSubmitError] = useState('');
    const titleOnlySpaces = title.length > 0 && !title.trim();
    const keyboardDraftSubmit = useRef(false);
    const saveDraftButton = useRef<HTMLButtonElement>(null);
    const recoveryFocusOrigin = useRef<HTMLElement | null>(null);
    const draftSaveFeedback = useRef<HTMLParagraphElement>(null);
    const [notePasteWarning, setNotePasteWarning] = useState(0);
    const contentNoteLimit = 1000;
    const contentNoteInput = useRef<HTMLTextAreaElement>(null);
    const [titlePasteWarning, setTitlePasteWarning] = useState(0);
    const titleInput = useRef<HTMLInputElement>(null);
    const titleOverLimit = title.length > STORY_TITLE_LIMIT;
    const [customFormatError, setCustomFormatError] = useState(false);
    const customFormatInput = useRef<HTMLInputElement>(null);
    const summaryInput = useRef<HTMLInputElement>(null);
    const summaryOverLimit = summary.length > STORY_SUMMARY_LIMIT;
    const synopsisInput = useRef<HTMLTextAreaElement>(null);
    const synopsisOverLimit = description.length > SYNOPSIS_LIMIT;
    const introductionSource = description.trim();
    const draftIntroBase = readerPassageExcerpt(introductionSource, 150);
    const fallbackIntroduction = draftIntroBase + (introductionSource.length > draftIntroBase.length ? '…' : '');

    const BOOK_CATEGORIES = [
        'Novel', 'Novella', 'Short Story', 'Poetry', 'Essay',
        'Anthology', 'Memoir', 'Biography', 'Self-Help', 'Graphic Novel',
        'Light Novel', 'Web Novel', 'Fan Fiction', 'Screenplay', 'Play',
        'Journal', 'Guide', 'Other'
    ];
    const WARNING_OPTIONS: { value: ContentWarning; label: string }[] = [
        { value: 'VIOLENCE', label: 'Violence' }, { value: 'GORE', label: 'Gore' },
        { value: 'STRONG_LANGUAGE', label: 'Strong language' }, { value: 'SEXUAL_CONTENT', label: 'Sexual content' },
        { value: 'ABUSE', label: 'Abuse' }, { value: 'SELF_HARM', label: 'Self-harm' },
        { value: 'SUBSTANCE_USE', label: 'Substance use' }, { value: 'GRIEF', label: 'Grief' },
        { value: 'DISCRIMINATION', label: 'Discrimination' }, { value: 'FLASHING_IMAGES', label: 'Flashing images' }, { value: 'OTHER', label: 'Other' },
    ];

    useEffect(() => {
        let active = true;
        api.getGenres()
            .then(fetchedGenres => {
                if (!active) return;
                const usable = fetchedGenres.filter(genre => typeof genre === 'string' && genre.trim());
                if (fetchedGenres.length > 0 && !usable.length) throw new Error('Genres unavailable');
                const seen = new Set<string>();
                setAllGenres(usable.map(genre => genre.trim()).filter(genre => {
                    const key = genre.normalize('NFC').toLowerCase();
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                }));
                setGenresIncomplete(usable.length !== fetchedGenres.length);
            })
            .catch(() => { if (active) setGenresError('Genres could not load. You can also add them from story details later.'); })
            .finally(() => { if (active) setIsLoadingGenres(false); });
        return () => { active = false; };
    }, [genreAttempt]);

    useEffect(() => {
        const origin = genreRetryOrigin.current;
        if (!origin || isLoadingGenres) return;
        genreRetryOrigin.current = null;
        if (!genresError && (document.activeElement === document.body || document.activeElement === origin)) {
            focusGenreSearch();
        }
    }, [genresError, isLoadingGenres, focusGenreSearch]);

    const retryGenres = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (isLoadingGenres) return;
        genreRetryOrigin.current = event.detail === 0 && event.currentTarget === document.activeElement ? event.currentTarget : null;
        setGenresError('');
        setIsLoadingGenres(true);
        setGenreAttempt(attempt => attempt + 1);
    };

    const toggleGenre = (genre: string) => {
        setSelectedGenres(prev =>
            prev.includes(genre) ? prev.filter(g => g !== genre) : [...prev, genre]
        );
    };

    const [isSubmitting, setIsSubmitting] = useState(false);
    useLayoutEffect(() => {
        const origin = recoveryFocusOrigin.current;
        if (!origin || isSubmitting) return;
        recoveryFocusOrigin.current = null;
        if (document.activeElement !== origin || !draftSaveFeedback.current) return;
        draftSaveFeedback.current.focus({ preventScroll: true });
        draftSaveFeedback.current.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, [isSubmitting, submitError]);
    const isSubmittingRef = useRef(false);
    const activeCreateView = useRef<symbol | null>(null);
    useLayoutEffect(() => {
        const view = Symbol();
        activeCreateView.current = view;
        return () => { if (activeCreateView.current === view) activeCreateView.current = null; };
    }, [currentUser.id]);

    const [showAllTagPreviews, setShowAllTagPreviews] = useState(false);
    const tagPreviewToggle = useRef<HTMLButtonElement>(null);
    const firstNewTag = useRef<HTMLLIElement>(null);
    const revealTagPreviewFromKeyboard = useRef(false);
    useLayoutEffect(() => {
        if (!revealTagPreviewFromKeyboard.current) return;
        revealTagPreviewFromKeyboard.current = false;
        if (document.activeElement !== tagPreviewToggle.current) return;
        const target = showAllTagPreviews ? firstNewTag.current : tagPreviewToggle.current;
        if (!target) return;
        target.focus({ preventScroll: true });
        const bounds = target.getBoundingClientRect();
        const mobile = window.matchMedia('(max-width: 767px)').matches;
        if (bounds.top < 96 || bounds.bottom > window.innerHeight - (mobile ? 68 : 12)) {
            target.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
    }, [showAllTagPreviews]);
    const enteredTags = tags.split(/[,،，、]/u).map(tag => tag.trim()).filter(Boolean);
    const tagKeys = new Set<string>();
    const parsedTags = enteredTags.filter(tag => {
        const key = tag.normalize('NFC').toLocaleLowerCase();
        if (tagKeys.has(key)) return false;
        tagKeys.add(key);
        return true;
    });
    const repeatedTagCount = enteredTags.length - parsedTags.length;
    const unconfirmedCreate = 'WordWeft didn’t confirm this new story. Your draft is still here.';
    const createNeedsCheck = submitError === unconfirmedCreate;
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const keyboardOrigin = keyboardDraftSubmit.current && document.activeElement instanceof HTMLElement ? document.activeElement : null;
        keyboardDraftSubmit.current = false;
        if (isSubmittingRef.current || createNeedsCheck || isCoverUploading || composingGenreSearch.current) return;
        setSubmitError('');
        if (!title.trim()) { setSubmitError('Give your story a title.'); return; }
        if (titleOverLimit) { titleInput.current?.focus(); return; }
        if (category === 'Other' && !customCategory.trim()) {
            setCustomFormatError(true);
            const field = customFormatInput.current;
            field?.focus({ preventScroll: true });
            field?.scrollIntoView({ block: 'center' });
            return;
        }

        if (summaryOverLimit) {
            summaryInput.current?.focus({ preventScroll: true });
            summaryInput.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        if (synopsisOverLimit) {
            synopsisInput.current?.focus({ preventScroll: true });
            synopsisInput.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
            return;
        }
        if (ageRating === 'MATURE_18' || ageRating === 'ADULT_21') {
            if (!currentUser.dateOfBirth) {
                setSubmitError('Add your date of birth in Profile Settings before creating an 18+ or 21+ story.');
                ageRatingInput.current?.focus({ preventScroll: true });
                ageRatingInput.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
                return;
            }
        }

        const createView = activeCreateView.current;
        const createUrl = routePath() + window.location.hash;
        isSubmittingRef.current = true;
        setIsSubmitting(true);

        const finalCategory = category === 'Other' ? customCategory.trim() : category;

        const newBookData = {
            title: title.trim(),
            description,
            summary: summary.trim() || fallbackIntroduction,
            coverUrl: coverUrl.trim(),
            coverFileId,
            genres: selectedGenres,
            category: finalCategory,
            tags: parsedTags.length ? parsedTags : selectedGenres,
            ageRating,
            contentWarnings,
            customDisclaimer,
            isAIGenerated,
        };

        try {
            const existingBookIds = new Set((currentUser.writtenBooks ?? []).flatMap(book => typeof book?.id === 'string' && book.id.trim() ? [book.id] : []));
            const updatedUser = await api.createBook(currentUser.id, newBookData);
            const matches = updatedUser.id === currentUser.id ? (updatedUser.writtenBooks ?? []).filter(book =>
                typeof book?.id === 'string' && !!book.id.trim() && !existingBookIds.has(book.id)
                && book.publicationStatus === 'draft' && typeof book.title === 'string' && book.title.trim() === newBookData.title) : [];
            if (matches.length !== 1) {
                throw new Error(unconfirmedCreate);
            }
            const [createdBook] = matches;
            recovery.clear();
            onUserUpdate(updatedUser);

            // The story was created, but a different current view is no longer
            // part of this operation. Do not interrupt deliberate navigation.
            if (createView === null || activeCreateView.current !== createView ||
                routePath() + window.location.hash !== createUrl) return;
            replaceHash(`/write/book/${encodeURIComponent(createdBook.id)}/manage`);
        } catch (error) {
            console.error("Failed to create story:", error);
            const refused = error instanceof api.ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
            if (!refused && keyboardOrigin && activeCreateView.current === createView &&
                createView !== null && routePath() + window.location.hash === createUrl) recoveryFocusOrigin.current = keyboardOrigin;
            setSubmitError(refused ? error.message : unconfirmedCreate);
        } finally {
            setIsSubmitting(false);
            isSubmittingRef.current = false;
        }
    };

    const returnTo = getReturnNavigation('/write', 'Back to Writer Studio');
    const [leaveStoryAction, setLeaveStoryAction] = useState<(() => void) | null>(null);
    const draftOnlyInTab = recovery.dirty && recovery.location !== 'browser';
    const leaveStory = (navigate: () => void) => {
        if (draftOnlyInTab) setLeaveStoryAction(() => navigate);
        else navigate();
    };
    const genreTerm = normalizeCreateGenreSearch(genreSearch);
    const filteredGenres = allGenres.filter(genre => normalizeCreateGenreSearch(genre).includes(genreTerm));
    const genreSearchNeedsRetry = !isLoadingGenres && filteredGenres.length === 0 && (!!genresError || genresIncomplete);
    const canEditEmptyGenreSearch = !!genreSearch.trim() && filteredGenres.length === 0 && !isLoadingGenres && !genresError && !genresIncomplete;
    const hiddenSelectedGenres = selectedGenres.filter(genre => !filteredGenres.includes(genre));

    return (
        <div className="ww-create-book-page">
            <div className="ww-create-book-shell">
                <header className="ww-create-book-heading">
                    <a href={returnTo.href} className="ww-create-back" aria-label={returnTo.label} onClick={event => {
                        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
                        event.preventDefault();
                        leaveStory(() => returnTo.onClick());
                    }}>
                        <ArrowLeftIcon className="w-5 h-5" aria-hidden="true" />
                    </a>
                    <div>
                        <span className="ww-create-eyebrow">New story</span>
                        <h1>Story details</h1>
                        <p>Start with a title. Add your introduction and artwork whenever you’re ready.</p>
                    </div>
                </header>

                <form onSubmit={handleSubmit} className="ww-create-form" aria-busy={isSubmitting}>
                    <fieldset className="ww-pending-fields" disabled={isSubmitting} aria-label="Story details">
                    <div className="ww-create-main">
                        <section className="ww-create-section">
                            <div className="ww-create-section-heading">
                                <span>01</span>
                                <div><h2>Story essentials</h2><p>The title and promise readers see first.</p></div>
                            </div>
                            <div className="ww-create-field">
                                <label htmlFor="title">Story title <small aria-hidden="true">(required)</small></label>
                                <input type="text" id="title" dir="auto" ref={titleInput} value={title} aria-keyshortcuts={titlePasteWarning > 0 ? "Escape" : undefined} onKeyDown={event => {
                                    if (event.key !== 'Escape' || !titlePasteWarning || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                    event.preventDefault();
                                    event.stopPropagation();
                                    setTitlePasteWarning(0);
                                }} aria-invalid={titleOverLimit || titleOnlySpaces || undefined} aria-describedby={['create-story-title-limit', titlePasteWarning && 'create-story-title-paste', titleOnlySpaces && 'create-story-title-spaces'].filter(Boolean).join(' ')} onChange={event => { setTitlePasteWarning(0); setTitle(event.target.value); }} onPaste={event => {
                                    const field = event.currentTarget;
                                    const raw = event.clipboardData.getData('text/plain');
                                    const pasted = raw.replace(/[\r\n]+/g, ' ');
                                    const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                                    const excess = Math.max(0, field.value.length - selected + pasted.length - STORY_TITLE_LIMIT);
                                    setTitlePasteWarning(excess);
                                    if (excess > 0) {
                                        event.preventDefault();
                                        revealStoryFieldNotice(field, 'create-story-title-paste');
                                    } else if (pasted !== raw) {
                                        event.preventDefault();
                                        const start = field.selectionStart ?? field.value.length;
                                        const end = field.selectionEnd ?? start;
                                        field.setRangeText(pasted, start, end, 'end');
                                        setTitle(field.value);
                                    }
                                }} required placeholder="The Last Sky-Sailor" autoFocus={typeof window !== 'undefined' && !window.matchMedia('(pointer: coarse)').matches} />
                                <p id="create-story-title-limit" role={titleOverLimit ? "status" : undefined} className="mt-1 text-xs text-text-body dark:text-dark-text-body">{title.length.toLocaleString()}/{STORY_TITLE_LIMIT.toLocaleString()} characters{titleOverLimit && <span className="ml-1 font-semibold text-danger dark:text-red-300">Remove {(title.length - STORY_TITLE_LIMIT).toLocaleString()} {title.length - STORY_TITLE_LIMIT === 1 ? 'character' : 'characters'} to save.</span>}</p>
                                {titleOnlySpaces && <p id="create-story-title-spaces" role="status" className="text-sm font-semibold text-danger dark:text-red-300">Enter a story title, not just spaces.</p>}
                                {titlePasteWarning > 0 && <p id="create-story-title-paste" className="text-sm font-semibold text-danger dark:text-red-300" role="status">Nothing was pasted. Remove {titlePasteWarning.toLocaleString()} {titlePasteWarning === 1 ? 'character' : 'characters'} from the copied text or make that much room in your title.</p>}
                                {titlePasteWarning > 0 && <button type="button" aria-label="Dismiss story title paste warning" className="w-fit min-h-11 rounded-sm px-2 text-sm font-semibold text-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                    setTitlePasteWarning(0);
                                    const field = titleInput.current;
                                    if (event.detail === 0 && field) {
                                        field.focus({ preventScroll: true });
                                        revealStoryFieldNotice(field, 'create-story-title-limit');
                                    }
                                }}>Dismiss warning</button>}
                            </div>
                            <div className="ww-create-field">
                                <label htmlFor="category">Format <small>(optional)</small></label>
                                <select id="category" value={category} onChange={e => { setCategory(e.target.value); setCustomFormatError(false); }}>
                                    <option value="">No format selected</option>
                                    {BOOK_CATEGORIES.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                                </select>
                            </div>
                            {category === 'Other' && (
                                <div className="ww-create-field">
                                    <label htmlFor="customCategory">Custom format <small>(required for Other)</small></label>
                                    <input type="text" id="customCategory" dir="auto" ref={customFormatInput} value={customCategory} onChange={e => { setCustomCategory(e.target.value); if (e.target.value.trim()) setCustomFormatError(false); }} onInvalid={event => {
                                        if (!event.currentTarget.validity.valueMissing) return;
                                        event.preventDefault();
                                        setCustomFormatError(true);
                                        const field = event.currentTarget;
                                        field.focus({ preventScroll: true });
                                        revealStoryFieldNotice(field, 'custom-format-error');
                                    }} required placeholder="e.g., LitRPG" aria-invalid={customFormatError || undefined} aria-describedby={customFormatError ? 'custom-format-hint custom-format-error' : 'custom-format-hint'} />
                                    <small id="custom-format-hint">Enter the name of the format you want readers to see.</small>
                                    {customFormatError && <p id="custom-format-error" role="alert" className="text-sm font-semibold text-danger dark:text-red-300">{customCategory ? 'Enter the custom format, not just spaces.' : 'Enter a custom format for your story.'}</p>}
                                </div>
                            )}
                            <div className="ww-create-field">
                                <div className="ww-create-label-row"><label htmlFor="story-summary">A short introduction <small>(optional)</small></label><span id="story-summary-count">{summary.length.toLocaleString()} / {STORY_SUMMARY_LIMIT.toLocaleString()} characters</span></div>
                                <input ref={summaryInput} id="story-summary" dir="auto" type="text" value={summary} aria-invalid={summaryOverLimit || undefined} aria-describedby={summaryOverLimit ? 'story-summary-count story-summary-over-limit' : !summary.trim() && fallbackIntroduction ? 'story-summary-count story-summary-preview' : 'story-summary-count'} onChange={event => {
                                    const field = event.currentTarget;
                                    setSummary(field.value);
                                    if (!summaryOverLimit && field.value.length > STORY_SUMMARY_LIMIT) revealStoryFieldNotice(field, 'story-summary-over-limit');
                                }} placeholder="One line that invites the reader in." />
                                {!summary.trim() && fallbackIntroduction && <div id="story-summary-preview" className="rounded-lg border border-current/25 p-2 text-sm">
                                    <p className="font-semibold">Introduction preview from your synopsis</p>
                                    <p dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">{fallbackIntroduction}</p>
                                </div>}
                                {summaryOverLimit && <p id="story-summary-over-limit" className="text-sm font-semibold text-danger dark:text-red-300" role="status">Your full introduction is still here. Remove {(summary.length - STORY_SUMMARY_LIMIT).toLocaleString()} {summary.length - STORY_SUMMARY_LIMIT === 1 ? 'character' : 'characters'} to save.</p>}
                            </div>
                            <div className="ww-create-field">
                                <div className="ww-create-label-row"><label htmlFor="description">Synopsis <small>(optional)</small></label><span id="synopsis-count">{description.length.toLocaleString()} / {SYNOPSIS_LIMIT.toLocaleString()} characters</span></div>
                                {synopsisOverLimit && <p id="synopsis-limit" className="text-sm font-semibold text-danger dark:text-red-300" role="status">Your full synopsis is still here. Remove {(description.length - SYNOPSIS_LIMIT).toLocaleString()} {description.length - SYNOPSIS_LIMIT === 1 ? 'character' : 'characters'} to save.</p>}
                                <textarea id="description" dir="auto" ref={synopsisInput} aria-label="Synopsis" aria-invalid={synopsisOverLimit || undefined} aria-describedby={synopsisOverLimit ? 'synopsis-count synopsis-limit' : 'synopsis-count'} value={description} onChange={event => {
                                    const field = event.currentTarget;
                                    setDescription(field.value);
                                    if (!synopsisOverLimit && field.value.length > SYNOPSIS_LIMIT) revealStoryFieldNotice(field, 'synopsis-limit', true);
                                }} rows={6} placeholder="What makes this story impossible to put down?" />
                            </div>
                        </section>

                        <section className="ww-create-section">
                            <div className="ww-create-section-heading">
                                <span>02</span>
                                <div><h2>Place it on the shelf</h2><p>Help the right readers discover it.</p></div>
                            </div>
                            <div className="ww-create-field">
                                <div className="ww-create-label-row"><label htmlFor="genre-search">Genres</label><span role="status" aria-atomic="true">{selectedGenres.length.toLocaleString()} {selectedGenres.length === 1 ? "genre" : "genres"} selected</span></div>
                                <div className="flex flex-wrap items-center gap-2">
                                <input className="flex-1 min-w-[12ch] [&::-webkit-search-cancel-button]:appearance-none" id="genre-search" ref={genreSearchInput} type="search" dir="auto" placeholder="Search genres" value={genreSearchDraft ?? genreSearch}
                                    aria-describedby={genreSearch.trim() && (filteredGenres.length || genreSearchNeedsRetry || canEditEmptyGenreSearch) ? "create-story-genre-keyboard" : undefined}
                                    onCompositionStart={event => { composingGenreSearch.current = true; setGenreSearchDraft(event.currentTarget.value); }}
                                    onCompositionEnd={event => { if (!composingGenreSearch.current) { event.currentTarget.value = genreSearch; return; } composingGenreSearch.current = false; setGenreSearch(event.currentTarget.value); setGenreSearchDraft(null); }}
                                    onChange={event => {
                                        const next = event.currentTarget.value;
                                        if (composingGenreSearch.current) setGenreSearchDraft(next);
                                        else if ((event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = genreSearch;
                                        else setGenreSearch(next);
                                    }} onKeyDown={event => {
                                        if (event.key !== 'Enter' || composingGenreSearch.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
                                        event.preventDefault();
                                        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !genreSearch.trim()) return;
                                        const target = genreMatches.current?.querySelector<HTMLElement>('[data-create-genre-match]')
                                            ?? (genreSearchNeedsRetry ? genreRetryControl.current : null) ?? genreNoMatches.current;
                                        target?.focus({ preventScroll: true });
                                        target?.scrollIntoView({ block: 'center', behavior: 'instant' });
                                    }} />
                                    {(genreSearchDraft ?? genreSearch) && <button
                                        type="button"
                                        aria-label="Clear genre search"
                                        className="min-h-[44px] min-w-[44px] shrink-0 rounded-md border border-current px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                                        onClick={() => {
                                            composingGenreSearch.current = false;
                                            setGenreSearchDraft(null);
                                            setGenreSearch('');
                                            focusGenreSearch();
                                        }}
                                    >Clear</button>}
                                </div>
                                <p role="status" aria-atomic="true" className="text-sm text-text-body dark:text-dark-text-body">
                                    {(!isLoadingGenres && !genresError || allGenres.length > 0) && genreSearch.trim() ? `${filteredGenres.length.toLocaleString()} matching ${genresIncomplete ? 'available ' : ''}${filteredGenres.length === 1 ? 'genre' : 'genres'}` : ''}
                                </p>
                                {genreSearch.trim() && (filteredGenres.length > 0 || genreSearchNeedsRetry || canEditEmptyGenreSearch) && <p id="create-story-genre-keyboard" className="text-sm">
                                    {genreSearchNeedsRetry ? 'Press Enter to go to Retry loading genres.' : canEditEmptyGenreSearch ? 'Press Enter to go to the results message.' : 'Press Enter to go to the first match.'}
                                </p>}
                                <div ref={genreMatches} className="ww-create-genres">
                                    <div className={isLoadingGenres || genresError || genresIncomplete ? 'w-full' : 'hidden'}>
                                        {isLoadingGenres ? <p role="status">Loading genres…</p> : genresError ? <p role="alert">{allGenres.length > 0 ? 'More genres couldn’t be loaded. You can keep using the choices shown below.' : genresError}</p> : genresIncomplete ? <p role="status">Some genres couldn’t be shown.</p> : null}
                                        {(genreAttempt > 0 && isLoadingGenres || genresError || genresIncomplete) && <button
                                            type="button" ref={genreRetryControl} onClick={retryGenres} aria-disabled={isLoadingGenres || undefined}
                                            aria-busy={isLoadingGenres || undefined}
                                            className="aria-disabled:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                                        >{isLoadingGenres ? 'Retrying genres…' : 'Retry loading genres'}</button>}
                                    </div>
                                    {(allGenres.length > 0 || !isLoadingGenres && !genresError) && <>
                                        {filteredGenres.length ? filteredGenres.map(g => (
                                        <button key={g} type="button" data-create-genre-match aria-pressed={selectedGenres.includes(g)} onClick={() => toggleGenre(g)} className={`max-w-full min-w-0 text-start ${selectedGenres.includes(g) ? 'selected' : ''}`}>
                                            {selectedGenres.includes(g) && <Check size={13} className="shrink-0" aria-hidden="true" />}<bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{createGenreLabel(g)}</bdi>
                                        </button>
                                        )) : <div className="w-full"><p ref={genreNoMatches} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2">{genreSearch.trim() ? genresIncomplete ? 'No matches in the genres that loaded. Retry to check the rest.' : 'No genres match your search.' : 'No genres are available right now.'}</p>
                                            {canEditEmptyGenreSearch && <button type="button" className="mt-2 min-h-11 rounded-sm underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                                                focusGenreSearch();
                                                genreSearchInput.current?.select();
                                            }}>Edit genre search</button>}
                                        </div>}
                                    </>}
                                </div>
                                {hiddenSelectedGenres.length > 0 && <div>
                                    <small>Selected genres outside these results</small>
                                    <div className="ww-create-genres" role="group" aria-label="Selected genres outside these results">
                                        {hiddenSelectedGenres.map(genre => <button key={genre} type="button" className="selected max-w-full min-w-0 text-start" aria-label={`Remove ${createGenreLabel(genre)}`} onClick={event => {
                                            toggleGenre(genre);
                                            if (event.detail === 0) focusGenreSearch();
                                        }}><Check size={13} className="shrink-0" aria-hidden="true" /><bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{createGenreLabel(genre)}</bdi></button>)}
                                    </div>
                                </div>}
                            </div>
                            <div className="ww-create-field"><label htmlFor="story-tags">Tags <small>(optional)</small></label><input id="story-tags" dir="auto" value={tags} aria-describedby="story-tags-help" onKeyDown={event => {
                                if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.preventDefault();
                            }} onChange={event => setTags(event.target.value)} placeholder="Homecoming, family, slow burn" />
                            <small id="story-tags-help">Separate tags with commas. Use Save as draft when you’re ready.</small>
                            {repeatedTagCount > 0 && <p role="status" className="text-sm">{repeatedTagCount.toLocaleString()} repeated {repeatedTagCount === 1 ? 'tag will' : 'tags will'} only be used once.</p>}
                            {parsedTags.length > 0 && <ul id="create-story-tag-preview" aria-label="Tag preview" className="mt-2 flex flex-wrap gap-2">
                                {(showAllTagPreviews ? parsedTags : parsedTags.slice(0, 8)).map((tag, index) => <li key={index} ref={index === 8 ? firstNewTag : undefined} tabIndex={index === 8 ? -1 : undefined} className="max-w-full rounded-full border border-current px-2 py-1 text-xs [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><bdi dir="auto">{tag}</bdi></li>)}
                            </ul>}{parsedTags.length > 8 && <button type="button" ref={tagPreviewToggle} aria-expanded={showAllTagPreviews} aria-controls="create-story-tag-preview" onClick={event => {
                                revealTagPreviewFromKeyboard.current = event.detail === 0 && document.activeElement === event.currentTarget;
                                setShowAllTagPreviews(value => !value);
                            }} className="mt-1 min-h-11 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2">{showAllTagPreviews ? 'Show fewer tags' : `Show all ${parsedTags.length.toLocaleString()} tags`}</button>}{!parsedTags.length && selectedGenres.length > 0 && <small>Your selected genres will be used as tags if you leave this blank.</small>}</div>
                        </section>

                        <section className="ww-create-section">
                            <div className="ww-create-section-heading">
                                <span>03</span>
                                <div><h2>Reader guidance</h2><p>Set an honest rating and flag sensitive material.</p></div>
                            </div>
                            <div className="ww-create-field">
                                <label htmlFor="ageRating">Age rating</label>
                                <select id="ageRating" ref={ageRatingInput} value={ageRating}
                                    aria-invalid={submitError.startsWith('Add your date of birth') || undefined}
                                    aria-describedby={!currentUser.dateOfBirth && (ageRating === 'MATURE_18' || ageRating === 'ADULT_21') ? 'create-story-age-guidance create-story-birthday-guidance' : 'create-story-age-guidance'}
                                    onChange={event => {
                                        const rating = event.currentTarget.value as AgeRating;
                                        setAgeRating(rating);
                                        if (!currentUser.dateOfBirth && (rating === 'MATURE_18' || rating === 'ADULT_21')) {
                                            revealStoryFieldNotice(event.currentTarget, 'create-story-birthday-guidance');
                                        }
                                        if (submitError.startsWith('Add your date of birth')) setSubmitError('');
                                    }}>
                                    <option value="ALL_AGES">Everyone — suitable for all ages</option>
                                    <option value="TEEN_13">Teen 13+ — moderate themes</option>
                                    <option value="MATURE_18">Mature 18+ — explicit adult themes</option>
                                    <option value="ADULT_21">Adult 21+ — highly explicit material</option>
                                </select>
                                <small id="create-story-age-guidance">Choose based on the strongest material anywhere in the story. Mature stories are hidden unless an eligible reader opts in.</small>
                                {(ageRating === 'MATURE_18' || ageRating === 'ADULT_21') && !currentUser.dateOfBirth && (
                                    <p id="create-story-birthday-guidance" style={{ marginTop: '0.4rem', fontSize: '0.8rem', color: '#c53030', fontWeight: 600 }}>
                                        Date of birth is required before creating a Mature (18+) or Adult (21+) story. <br />Add it in <a href="/edit-profile?section=preferences&focus=birthday" className="inline-flex min-h-11 items-center underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Profile Settings</a>.
                                    </p>
                                )}
                            </div>
                            <div className="ww-create-field">
                                <p id="create-content-warnings-label" className="text-sm font-medium">Content warnings</p>
                                <div className="ww-create-genres" role="group" aria-labelledby="create-content-warnings-label">
                                    <p role="status" aria-atomic="true" className="basis-full text-sm text-text-body dark:text-dark-text-body">
                                        {contentWarnings.length.toLocaleString()} {contentWarnings.length === 1 ? 'warning' : 'warnings'} selected
                                    </p>
                                    {WARNING_OPTIONS.map(item => <button key={item.value} type="button" aria-pressed={contentWarnings.includes(item.value)} className={contentWarnings.includes(item.value) ? 'selected' : ''} onClick={() => setContentWarnings(prev => prev.includes(item.value) ? prev.filter(w => w !== item.value) : [...prev, item.value])}>{contentWarnings.includes(item.value) && <span aria-hidden="true">✓</span>}{item.label}</button>)}
                                </div>
                            </div>
                            <div className="ww-create-field">
                                <label htmlFor="customDisclaimer">Author’s content note <span className="text-text-body dark:text-dark-text-body">(optional)</span></label>
                                <textarea id="customDisclaimer" ref={contentNoteInput} dir="auto" aria-keyshortcuts={notePasteWarning > 0 ? "Escape" : undefined} onKeyDown={event => {
                                    if (event.key !== 'Escape' || !notePasteWarning || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                    event.preventDefault();
                                    event.stopPropagation();
                                    setNotePasteWarning(0);
                                }} rows={3} maxLength={contentNoteLimit} value={customDisclaimer} aria-describedby={notePasteWarning ? 'content-note-limit content-note-paste' : 'content-note-limit'} onChange={event => { setNotePasteWarning(0); setCustomDisclaimer(event.target.value); }} onPaste={event => {
                                    const field = event.currentTarget;
                                    const pasted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
                                    const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                                    const excess = Math.max(0, field.value.length - selected + pasted.length - contentNoteLimit);
                                    setNotePasteWarning(excess);
                                    if (excess > 0) {
                                        event.preventDefault();
                                        revealStoryFieldNotice(field, 'content-note-paste');
                                    }
                                }} placeholder="Add context without spoiling the story." />
                                <p id="content-note-limit" className="mt-1 text-xs text-text-body dark:text-dark-text-body">{customDisclaimer.length.toLocaleString()}/{contentNoteLimit.toLocaleString()} characters</p>
                                {notePasteWarning > 0 && <p id="content-note-paste" className="text-sm font-semibold text-danger dark:text-red-300" role="status">Nothing was pasted. Remove {notePasteWarning.toLocaleString()} {notePasteWarning === 1 ? 'character' : 'characters'} from the copied text or make that much room in your content note.</p>}
                                {notePasteWarning > 0 && <button type="button" aria-label="Dismiss content note paste warning" className="w-fit min-h-11 rounded-sm px-2 text-sm font-semibold text-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={event => {
                                    setNotePasteWarning(0);
                                    const field = contentNoteInput.current;
                                    if (event.detail === 0 && field) {
                                        field.focus({ preventScroll: true });
                                        revealStoryFieldNotice(field, 'content-note-limit');
                                    }
                                }}>Dismiss paste warning</button>}
                            </div>
                        </section>
                    </div>

                    <aside className="ww-create-aside">
                        <section className="ww-create-cover">
                            <div className="ww-create-section-heading compact">
                                <span>04</span>
                                <div><h2>Cover <small>(optional)</small></h2><p>Add artwork now or from story details later.</p></div>
                            </div>
                            <ImageUpload
                                value={coverUrl}
                                onChange={(url, fileId) => { setCoverUrl(url); setCoverFileId(fileId); }}
                                label="Story cover (optional)"
                                fallbackUrl="/images/unchosen-story-cover.svg"
                                emptySelectionDescription="No cover selected."
                                disclosePreviewFailure
                                aspectRatio={2/3}
                                cropShape="rect"
                                onBusyChange={setIsCoverUploading}
                            />
                        </section>

                        <div className="ww-create-guidance"><label htmlFor="isAIGenerated" className="ww-create-disclosure">
                            <input type="checkbox" id="isAIGenerated" aria-labelledby="create-disclosure-label" aria-describedby="create-disclosure-note" checked={isAIGenerated} onChange={e => setIsAIGenerated(e.target.checked)} />
                            <span className="ww-create-check" />
                            <span><strong id="create-disclosure-label">AI-assisted content</strong><small id="create-disclosure-note">Disclose if generation tools shaped the text or structure.</small></span>
                        </label>

                        <div className="ww-create-preview-note">
                            <span>Next step</span>
                            <p><LockKeyhole size={15} />Your story starts as a private draft. Add a chapter before publishing.</p>
                        </div>
                        </div>
                    </aside>

                    <FormDraftNotice notice={recovery.notice} restored={recovery.restored} location={recovery.location} dirty={recovery.dirty} conflict={recovery.conflict} useStored={recovery.useStored} keepCurrent={recovery.keepCurrent} onDiscard={recovery.discard} />
                    </fieldset>
                    <footer className="ww-create-actions">
                        {submitError && (
                            <p ref={draftSaveFeedback} id="create-story-submit-error" tabIndex={-1} dir="auto" className="ww-create-submit-error [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="alert">
                                {submitError}{' '}
                                {submitError === unconfirmedCreate && (
                                    <>Before trying again, <a href="/write?view=stories" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center underline focus-visible:outline focus-visible:outline-2">Check My Stories (opens in a new tab)</a>.{' '}
                                        <button type="button" className="inline-flex min-h-11 items-center font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                                            setSubmitError('');
                                            saveDraftButton.current?.focus({ preventScroll: true });
                                        }}>I checked: no draft</button>
                                    </>
                                )}
                                {submitError.startsWith('Add your date of birth') && (
                                    <a href="/edit-profile?section=preferences&amp;focus=birthday" className="inline-flex min-h-11 min-w-11 max-w-full items-center rounded-sm underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Open Profile Settings</a>
                                )}
                            </p>
                        )}
                        {titleOnlySpaces && <button type="button" className="ww-create-cancel focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => {
                            const field = titleInput.current;
                            if (!field) return;
                            field.focus({ preventScroll: true });
                            field.select();
                            revealStoryFieldNotice(field, 'create-story-title-spaces');
                        }}>Edit title to save</button>}
                        <button ref={saveDraftButton} className={`ww-create-submit focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${isSubmitting ? "cursor-wait" : createNeedsCheck ? "cursor-not-allowed opacity-60" : ""}`} type="submit" onClick={event => { keyboardDraftSubmit.current = event.detail === 0; }} disabled={!title.trim() || titleOverLimit || isCoverUploading} aria-describedby={submitError ? "create-story-submit-error" : undefined} aria-disabled={isSubmitting || createNeedsCheck || undefined} aria-busy={isSubmitting || undefined}>
                            {isCoverUploading ? 'Uploading cover…' : isSubmitting ? 'Creating story…' : 'Save as draft'} <ArrowRight size={18} />
                        </button>
                        <button className="ww-create-cancel" type="button" onClick={() => leaveStory(() => goBackOrReplace('/write'))} disabled={isSubmitting || isCoverUploading}>{draftOnlyInTab ? "Leave page" : recovery.dirty ? "Keep draft and leave" : "Cancel"}</button>
                    </footer>
                </form>
                <ConfirmDialog isOpen={!!leaveStoryAction} title="Leave this story draft?"
                    message="This draft isn’t saved in your browser. It may be lost if you reload or close this tab. Keep editing to save it in Studio before leaving."
                    confirmLabel="Leave page" cancelLabel="Keep editing" tone="warning"
                    onCancel={() => setLeaveStoryAction(null)} onConfirm={() => { setLeaveStoryAction(null); leaveStoryAction?.(); }} />
            </div>
        </div>
    );
};
