
import '../styles/planning.css';
import React, { useState, useEffect, useRef } from 'react';
import type { User, AgeRating, ContentWarning } from '../types';
import { ArrowLeftIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { ImageUpload } from '../components/ImageUpload';
import { goBackOrReplace, replaceHash } from '../utils/navigation';
import { ArrowRight, Check, LockKeyhole } from 'lucide-react';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { isCompatibleForm } from '../utils/formDrafts';
import { FormDraftNotice } from '../components/FormDraftNotice';

interface CreateBookPageProps {
    currentUser: User;
    onUserUpdate: (user: User) => void;
}

const emptyStoryDetails = {
    title: '', description: '', summary: '', tags: '', selectedGenres: [] as string[], category: '',
    ageRating: 'TEEN_13' as AgeRating, contentWarnings: [] as ContentWarning[], customDisclaimer: '',
    isAIGenerated: false, coverUrl: '', coverFileId: null as string | null, customCategory: '',
};
type StoryDetailsDraft = typeof emptyStoryDetails;
const validStoryDraft = (value: unknown): value is StoryDetailsDraft => isCompatibleForm(emptyStoryDetails, value)
    && ['ALL_AGES', 'TEEN_13', 'MATURE_18', 'ADULT_21'].includes(value.ageRating);

function writerRatingIssue(rating: AgeRating, birthDate: string | undefined): string {
    if (rating !== 'MATURE_18' && rating !== 'ADULT_21') return '';
    const parts = typeof birthDate === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate) : null;
    if (!parts) return 'Add your date of birth in Profile Settings before creating an 18+ or 21+ story.';
    const [, y, m, d] = parts;
    const year = Number(y), month = Number(m), day = Number(d);
    const birthday = new Date(year, month - 1, day);
    if (birthday.getFullYear() !== year || birthday.getMonth() !== month - 1 || birthday.getDate() !== day) {
        return 'Add your date of birth in Profile Settings before creating an 18+ or 21+ story.';
    }
    const today = new Date();
    const hasHadBirthday = today.getMonth() > month - 1 || (today.getMonth() === month - 1 && today.getDate() >= day);
    const age = today.getFullYear() - year - (hasHadBirthday ? 0 : 1);
    return age < 18 ? 'You must be at least 18 to create a Mature or Adult story.' : '';
}

export const CreateBookPage: React.FC<CreateBookPageProps> = ({ currentUser, onUserUpdate }) => {
    const { trackEvent } = useAnalytics();
    const recovery = useRecoverableForm(currentUser.id, 'new-story', emptyStoryDetails, validStoryDraft);
    const { title, description, summary, tags, selectedGenres, category, ageRating, contentWarnings,
        customDisclaimer, isAIGenerated, coverUrl, coverFileId, customCategory } = recovery.value;
    const ratingIssue = writerRatingIssue(ageRating, currentUser.dateOfBirth);
    const field = <K extends keyof StoryDetailsDraft,>(name: K) => (next: React.SetStateAction<StoryDetailsDraft[K]>) =>
        recovery.setValue(previous => ({ ...previous, [name]: typeof next === 'function' ? (next as (value: StoryDetailsDraft[K]) => StoryDetailsDraft[K])(previous[name]) : next }));
    const setTitle = field('title'), setDescription = field('description'), setSummary = field('summary'),
        setTags = field('tags'), setSelectedGenres = field('selectedGenres'), setCategory = field('category'),
        setAgeRating = field('ageRating'), setContentWarnings = field('contentWarnings'),
        setCustomDisclaimer = field('customDisclaimer'), setIsAIGenerated = field('isAIGenerated'),
        setCoverUrl = field('coverUrl'), setCoverFileId = field('coverFileId'), setCustomCategory = field('customCategory');
    const [genresError, setGenresError] = useState('');
    const [allGenres, setAllGenres] = useState<string[]>([]);
    const [isLoadingGenres, setIsLoadingGenres] = useState(true);
    const [genreSearch, setGenreSearch] = useState('');
    const [isCoverUploading, setIsCoverUploading] = useState(false);
    const [submitError, setSubmitError] = useState('');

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
        { value: 'DISCRIMINATION', label: 'Discrimination' }, { value: 'OTHER', label: 'Other' },
    ];

    useEffect(() => {
        api.getGenres().then(fetchedGenres => {
            setAllGenres(fetchedGenres);
            setIsLoadingGenres(false);
        }).catch(() => { setGenresError('Genres could not load. You can add them from story details later.'); setIsLoadingGenres(false); });
    }, []);

    const toggleGenre = (genre: string) => {
        setSelectedGenres(prev =>
            prev.includes(genre) ? prev.filter(g => g !== genre) : [...prev, genre]
        );
    };

    const [isSubmitting, setIsSubmitting] = useState(false);
    const isSubmittingRef = useRef(false);
    const draftRequest = useRef<{ snapshot: string; id: string } | null>(null);
    const isFormMounted = useRef(false);
    useEffect(() => {
        isFormMounted.current = true;
        return () => { isFormMounted.current = false; };
    }, []);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmittingRef.current || isCoverUploading) return;
        setSubmitError('');
        if (!title.trim()) { setSubmitError('Give your story a title.'); return; }

        if (ratingIssue) { setSubmitError(ratingIssue); return; }

        const submittedPath = window.location.pathname;
        isSubmittingRef.current = true;
        setIsSubmitting(true);

        const finalCategory = category === 'Other' ? customCategory : category;

        const newBookData = {
            title: title.trim(),
            description,
            summary: summary.trim() || description.substring(0, 150) + (description.length > 150 ? '...' : ''),
            coverUrl: coverUrl.trim(),
            coverFileId,
            genres: selectedGenres,
            category: finalCategory,
            tags: tags.trim() ? tags.split(',').map(tag => tag.trim()).filter(Boolean) : selectedGenres,
            ageRating,
            contentWarnings,
            customDisclaimer,
            isAIGenerated,
        };

        try {
            const existingBookIds = new Set((currentUser.writtenBooks || []).map(book => book.id));
            const snapshot = JSON.stringify(newBookData);
            if (draftRequest.current?.snapshot !== snapshot) {
                const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
                draftRequest.current = { snapshot, id };
            }
            const { user: updatedUser, createdBookId } = await api.createBook(currentUser.id, newBookData, draftRequest.current.id);
            recovery.clear();
            onUserUpdate(updatedUser);
            // The server still saved it, but an older request no longer owns navigation.
            if (!isFormMounted.current || window.location.pathname !== submittedPath) return;

            // During a rolling deploy, older API responses may not carry the exact created ID.
            // Never open another tab's draft if several newly listed books share this title.
            const compatibleDrafts = (updatedUser.writtenBooks ?? []).filter(book =>
                !existingBookIds.has(book.id) && book.title.trim() === newBookData.title && book.publicationStatus === 'draft');
            const newBookId = createdBookId || (compatibleDrafts.length === 1 ? compatibleDrafts[0].id : undefined);
            if (newBookId) {
                replaceHash(`/write/book/${encodeURIComponent(newBookId)}/manage`);
            } else {
                replaceHash('/write');
            }
        } catch (error) {
            console.error("Failed to create story:", error);
            if (isFormMounted.current) setSubmitError(error instanceof Error ? error.message : 'The story could not be created. Please try again.');
        } finally {
            setIsSubmitting(false);
            isSubmittingRef.current = false;
        }
    };

    const filteredGenres = allGenres.filter(g => g.toLowerCase().includes(genreSearch.toLowerCase()));

    return (
        <div className="ww-create-book-page">
            <div className="ww-create-book-shell">
                <header className="ww-create-book-heading">
                    <button onClick={() => goBackOrReplace('/write')} className="ww-create-back" aria-label="Back to my books">
                        <ArrowLeftIcon className="w-5 h-5" />
                    </button>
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
                                <label htmlFor="title">Story title</label>
                                <input type="text" id="title" value={title} maxLength={100} onChange={e => setTitle(e.target.value)} required placeholder="The Last Sky-Sailor" autoFocus />
                            </div>
                            <div className="ww-create-field">
                                <label htmlFor="category">Format</label>
                                <select id="category" value={category} onChange={e => setCategory(e.target.value)}>
                                    <option value="">Select a format</option>
                                    {BOOK_CATEGORIES.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                                </select>
                            </div>
                            {category === 'Other' && (
                                <div className="ww-create-field">
                                    <label htmlFor="customCategory">Custom format</label>
                                    <input type="text" id="customCategory" value={customCategory} onChange={e => setCustomCategory(e.target.value)} required placeholder="e.g., LitRPG" />
                                </div>
                            )}
                            <div className="ww-create-field">
                                <label htmlFor="story-summary">A short introduction <small>(optional)</small></label>
                                <input id="story-summary" type="text" maxLength={200} value={summary} onChange={event => setSummary(event.target.value)} placeholder="One line that invites the reader in." />
                            </div>
                            <div className="ww-create-field">
                                <div className="ww-create-label-row"><label htmlFor="description">Synopsis <small>(optional)</small></label><span>{description.length} characters</span></div>
                                <textarea id="description" aria-label="Synopsis" value={description} onChange={e => setDescription(e.target.value)} rows={6} placeholder="What makes this story impossible to put down?" />
                            </div>
                        </section>

                        <section className="ww-create-section">
                            <div className="ww-create-section-heading">
                                <span>02</span>
                                <div><h2>Place it on the shelf</h2><p>Help the right readers discover it.</p></div>
                            </div>
                            <div className="ww-create-field">
                                <div className="ww-create-label-row"><label htmlFor="genre-search">Genres</label><span>{selectedGenres.length} selected</span></div>
                                <input id="genre-search" type="search" placeholder="Search genres" value={genreSearch} onChange={e => setGenreSearch(e.target.value)} />
                                <div className="ww-create-genres">
                                    {genresError && <p role="alert">{genresError}</p>}
                                    {isLoadingGenres ? <p>Loading genres…</p> : filteredGenres.map(g => (
                                        <button key={g} type="button" aria-pressed={selectedGenres.includes(g)} onClick={() => toggleGenre(g)} className={selectedGenres.includes(g) ? 'selected' : ''}>
                                            {selectedGenres.includes(g) && <Check size={13} />}{g}
                                        </button>
                                    ))}
                                    {!isLoadingGenres && filteredGenres.length === 0 && <p>No genres match your search.</p>}
                                </div>
                            </div>
                            <div className="ww-create-field"><label htmlFor="story-tags">Tags <small>(optional)</small></label><input id="story-tags" value={tags} onChange={event => setTags(event.target.value)} placeholder="Homecoming, family, slow burn" /><small>Separate tags with commas to help readers find your story.</small></div>
                        </section>

                        <section className="ww-create-section">
                            <div className="ww-create-section-heading">
                                <span>03</span>
                                <div><h2>Reader guidance</h2><p>Set an honest rating and flag sensitive material.</p></div>
                            </div>
                            <div className="ww-create-field">
                                <label htmlFor="ageRating">Age rating</label>
                                <select id="ageRating" value={ageRating} aria-describedby={ratingIssue ? "writer-rating-note" : undefined} onChange={e => { setAgeRating(e.target.value as AgeRating); setSubmitError(current => current === ratingIssue ? '' : current); }}>
                                    <option value="ALL_AGES">Everyone — suitable for all ages</option>
                                    <option value="TEEN_13">Teen 13+ — moderate themes</option>
                                    <option value="MATURE_18">Mature 18+ — explicit adult themes</option>
                                    <option value="ADULT_21">Adult 21+ — highly explicit material</option>
                                </select>
                                <small>Choose based on the strongest material anywhere in the story. Mature stories are hidden unless an eligible reader opts in.</small>
                                {ratingIssue && <p id="writer-rating-note" className="mt-2 text-sm font-semibold text-danger">{ratingIssue}
                                    {ratingIssue.startsWith('Add your date of birth') && <> <a href="/edit-profile" className="underline">Open Profile Settings</a></>}
                                </p>}
                            </div>
                            <div className="ww-create-field">
                                <label>Content warnings</label>
                                <div className="ww-create-genres">
                                    {WARNING_OPTIONS.map(item => <button key={item.value} type="button" aria-pressed={contentWarnings.includes(item.value)} className={contentWarnings.includes(item.value) ? 'selected' : ''} onClick={() => setContentWarnings(prev => prev.includes(item.value) ? prev.filter(w => w !== item.value) : [...prev, item.value])}>{contentWarnings.includes(item.value) && <span>✓</span>}{item.label}</button>)}
                                </div>
                            </div>
                            <div className="ww-create-field">
                                <label htmlFor="customDisclaimer">Author’s content note <span className="text-gray-400">(optional)</span></label>
                                <textarea id="customDisclaimer" rows={3} maxLength={1000} value={customDisclaimer} onChange={e => setCustomDisclaimer(e.target.value)} placeholder="Add context without spoiling the story." />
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
                                aspectRatio={2/3}
                                cropShape="rect"
                                onBusyChange={setIsCoverUploading}
                            />
                        </section>

                        <div className="ww-create-guidance"><label htmlFor="isAIGenerated" className="ww-create-disclosure">
                            <input type="checkbox" id="isAIGenerated" checked={isAIGenerated} onChange={e => setIsAIGenerated(e.target.checked)} />
                            <span className="ww-create-check" />
                            <span><strong>AI-assisted content</strong><small>Disclose if generation tools shaped the text or structure.</small></span>
                        </label>

                        <div className="ww-create-preview-note">
                            <span>Next step</span>
                            <p><LockKeyhole size={15} />Your story starts as a private draft. Add a chapter before publishing.</p>
                        </div>
                        </div>
                    </aside>

                    <FormDraftNotice restored={recovery.restored} location={recovery.location} dirty={recovery.dirty} onDiscard={recovery.discard} />
                    <footer className="ww-create-actions">
                        {submitError && (
                            <p className="ww-create-submit-error" role="alert">
                                {submitError}{' '}
                                {submitError.startsWith('Add your date of birth') && (
                                    <button type="button" onClick={() => replaceHash('/edit-profile')}>Open Profile Settings</button>
                                )}
                            </p>
                        )}
                        <button className="ww-create-cancel" type="button" onClick={() => goBackOrReplace('/write')} disabled={isSubmitting || isCoverUploading}>Cancel</button>
                        <button className="ww-create-submit" type="submit" disabled={!title.trim() || isSubmitting || isCoverUploading}>
                            {isCoverUploading ? 'Uploading cover…' : isSubmitting ? 'Creating story…' : 'Save as draft'} <ArrowRight size={18} />
                        </button>
                    </footer>
                    </fieldset>
                </form>
            </div>
        </div>
    );
};
