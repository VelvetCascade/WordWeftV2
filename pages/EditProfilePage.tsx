import { matureStoryAgeEligibility, profileSocialLink, profileWebsiteLink } from '../utils/profilePresentation';
import { searchGenreCatalog } from '../utils/discoveryFilters';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import { formatAuthorBio } from '../utils/authorBio';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import '../styles/account-v2.css';

import React, { useState, useEffect, useMemo, useRef, useLayoutEffect } from 'react';
import type { User } from '../types';
import { ArrowLeftIcon, CheckCircleIcon, TwitterIcon, InstagramIcon, ThreadsIcon, XMarkIcon, PlusIcon } from '../components/icons/Icons';
import * as api from '../api/client';
import { useAnalytics } from '../contexts/AnalyticsContext';
import { ImageUpload } from '../components/ImageUpload';
import { ResilientImage } from '../components/ResilientImage';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { getReturnNavigation, goBackOrReplace, isCurrentHistoryTraversal } from '../utils/navigation';
import '../styles/quality.css';
import { MAX_FAVORITE_GENRES } from '../utils/onboarding';
import { revealPlanningFieldFeedback } from '../utils/planningTools';

interface EditProfilePageProps {
  user: User;
  onUpdateProfile: (updatedData: Partial<User>) => Promise<void>;
  onConfirmedReadingVisibility: (viewerId: string, prior: boolean | undefined, saved: boolean) => void;
  onChangePassword: (oldPassword_unused: string, newPassword_unused: string) => Promise<void>;
}

type SettingsSection = 'profile' | 'preferences' | 'security';
const favoriteGenreIdentity = (value: unknown) =>
    typeof value === 'string' ? decodeDisplayEntities(value).trim().normalize('NFC').toLocaleLowerCase() : '';

const uniqueFavoriteGenres = (values: unknown): string[] => {
  if (!Array.isArray(values)) return [];
  const identities = new Set<string>();
  return values.filter((value): value is string => {
    const identity = favoriteGenreIdentity(value);
    if (!identity || identities.has(identity)) return false;
    identities.add(identity);
    return true;
  });
};

interface ProfileDraft {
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
type RemovedAvatarDraft = { url: string; fileId: string | null };

interface SettingsHistory {
  userId: string;
  activeSection: SettingsSection;
  routeSearch?: string;
  genreSearch: string;
  draft: ProfileDraft;
  removedAvatar?: RemovedAvatarDraft | null;
  lastSavedState: string;
  checkedVisibility?: boolean;
  visibilityChoice?: boolean | null;
}

const PasswordRequirements: React.FC<{ password: string; isVisible: boolean }> = ({ password, isVisible }) => {
  if (!isVisible) return null;

  const requirements = [
    { label: "8-64 characters", valid: password.length >= 8 && password.length <= 64 },
    { label: "One uppercase letter", valid: /[A-Z]/.test(password) },
    { label: "One lowercase letter", valid: /[a-z]/.test(password) },
    { label: "One number", valid: /\d/.test(password) },
    { label: "One special char (@ $ ! % * ? &)", valid: /[@$!%*?&]/.test(password) },
  ];

  return (
    <div id="new-password-requirements" className="mt-2 rounded-lg border border-gray-200 bg-surface-alt p-3 dark:border-dark-border dark:bg-dark-surface-alt">
      <h4 className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Password Requirements</h4>
      <ul className="space-y-1.5">
        {requirements.map((req, i) => (
          <li key={i} className={`text-xs flex items-center gap-2 transition-colors duration-200 ${req.valid ? 'text-success dark:text-green-300 font-medium' : 'text-text-body dark:text-dark-text-body'}`}>
            {req.valid ? (
              <CheckCircleIcon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            ) : (
              <div className="w-4 h-4 rounded-full border border-current flex-shrink-0" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">{req.label}</span>
            <span className="shrink-0">{req.valid ? 'Met' : 'Not met'}</span>
          </li>
        ))}
      </ul>
      <div className="absolute top-full left-6 -mt-[6px] w-3 h-3 bg-white dark:bg-dark-surface border-b border-r border-gray-200 dark:border-dark-border transform rotate-45"></div>
    </div>
  );
};


// Copy profile links can include share metadata. Keep the verified profile URL only.
const cleanTwitterProfile = (link: string) => profileSocialLink('twitter', link.split(/[?#]/, 1)[0]);
const cleanThreadsProfile = (link: string) => profileSocialLink('threads', link.split(/[?#]/, 1)[0]);
const validateUrl = (url: string, type: 'twitter' | 'instagram' | 'threads') => {
  if (!url) return '';
  const examples = {
    twitter: 'Use an X or Twitter profile link, such as https://x.com/username.',
    instagram: 'Use an Instagram profile link, such as https://instagram.com/username.',
    threads: 'Use a Threads profile link with @ before the username, such as https://threads.com/@username.',
  };
  return (type === 'twitter' ? cleanTwitterProfile(url) : type === 'threads' ? cleanThreadsProfile(url) : profileSocialLink(type, url)) ? '' : examples[type];
};

export const EditProfilePage: React.FC<EditProfilePageProps> = ({ user, onUpdateProfile, onChangePassword, onConfirmedReadingVisibility }) => {
    const { trackEvent } = useAnalytics();
  const [savedSettings] = useState<SettingsHistory | null>(() => {
    const saved = readHistoryState()?.wordWeftSettings as SettingsHistory | undefined;
    return saved?.userId === user.id && saved.draft ? saved : null;
  });
  const draft = savedSettings?.draft;
  const [name, setName] = useState(draft?.name ?? user.name);
  const [avatarUrl, setAvatarUrl] = useState(draft?.avatarUrl ?? user.avatarUrl);
  const [avatarFileId, setAvatarFileId] = useState<string | null>(draft ? draft.avatarFileId : user.avatarFileId || null);
  const [removedAvatar, setRemovedAvatar] = useState<RemovedAvatarDraft | null>(savedSettings?.removedAvatar ?? null);
  const [bio, setBio] = useState(draft?.bio ?? user.bio ?? '');
  const [location, setLocation] = useState(draft?.location ?? user.location ?? '');
  const [website, setWebsite] = useState(draft?.website ?? user.website ?? '');
  const websiteField = useRef<HTMLInputElement>(null);
  const websiteWarning = useRef<HTMLParagraphElement>(null);
  const focusWebsiteCorrection = () => {
    const field = websiteField.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      const notice = websiteWarning.current;
      if (!notice || document.activeElement !== field) return;
      const label = (field.labels?.[0] ?? field).getBoundingClientRect();
      const input = field.getBoundingClientRect();
      const error = notice.getBoundingClientRect();
      const viewport = window.visualViewport;
      const mobile = window.matchMedia('(max-width: 767px)').matches;
      const top = (viewport?.offsetTop ?? 0) + (mobile ? 78 : 96);
      const viewportBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - (mobile ? 65 : 12);
      const bar = field.form?.querySelector<HTMLElement>('.ww-settings-savebar.is-dirty');
      const stickyBar = bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect() : null;
      const bottom = stickyBar && stickyBar.left < input.right && stickyBar.right > input.left
        ? Math.min(viewportBottom, stickyBar.top - 8) : viewportBottom;
      const first = error.bottom - label.top <= bottom - top ? label.top : input.top;
      const shift = first < top || error.bottom - first > bottom - top ? first - top : Math.max(0, error.bottom - bottom);
      if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    });
  };
  const normalizedWebsite = profileWebsiteLink(website)?.href ?? '';
  const websiteInvalid = Boolean(website.trim() && !normalizedWebsite);
  const [dateOfBirth, setDateOfBirth] = useState(draft?.dateOfBirth ?? user.dateOfBirth ?? '');
  const [birthDateError, setBirthDateError] = useState(false);
  const birthDateInput = useRef<HTMLInputElement>(null);
  const birthdaySettingsHeading = useRef<HTMLHeadingElement>(null);
  const initialBirthdayFocus = useRef(false);
  const [allowMatureContent, setAllowMatureContent] = useState(draft?.allowMatureContent ?? user.allowMatureContent ?? false);
  const [maturePreferenceReset, setMaturePreferenceReset] = useState(false);

  const [checkedVisibility, setCheckedVisibility] = useState(typeof savedSettings?.checkedVisibility === 'boolean' ? savedSettings.checkedVisibility : undefined);
  const [publicReadingStats, setPublicReadingStats] = useState(draft?.publicReadingStats ?? checkedVisibility ?? user.publicReadingStats ?? false);
  const savedVisibilityChoice = savedSettings?.visibilityChoice;
  const hasExplicitVisibilityDraft = typeof savedVisibilityChoice === 'boolean';
  const visibilityEdited = useRef(hasExplicitVisibilityDraft || (draft?.publicReadingStats !== undefined &&
    draft.publicReadingStats !== (checkedVisibility ?? user.publicReadingStats ?? false)));

  const [visibilityChoice, setVisibilityChoice] = useState<boolean | null>(() =>
    typeof savedVisibilityChoice === 'boolean' ? savedVisibilityChoice : visibilityEdited.current ? publicReadingStats : null,
  );

  // Socials
  const [twitter, setTwitter] = useState(draft?.twitter ?? user.socials?.twitter ?? '');
  const [instagram, setInstagram] = useState(draft?.instagram ?? user.socials?.instagram ?? '');
  const [threads, setThreads] = useState(draft?.threads ?? user.socials?.threads ?? '');
  const [socialErrors, setSocialErrors] = useState<{ twitter?: string, instagram?: string, threads?: string }>(() => ({
    twitter: validateUrl(twitter, 'twitter'),
    instagram: validateUrl(instagram, 'instagram'),
    threads: validateUrl(threads, 'threads'),
  }));

  const [saveFailure, setSaveFailure] = useState<{ section: 'profile' | 'preferences'; message: string } | null>(null);
  const [saveSucceeded, setSaveSucceeded] = useState<'profile' | 'preferences' | null>(null);
  const settingsSaveButton = useRef<HTMLButtonElement>(null);
  const settingsSaveReceipt = useRef<HTMLParagraphElement>(null);
  const revealSettingsSaveReceipt = useRef(false);
  const [visibilityFailure, setVisibilityFailure] = useState<{ viewerId: string; requested: boolean; message: string } | null>(null);
  const visibilityError = visibilityFailure?.viewerId === user.id ? visibilityFailure.message : '';
  const [visibilitySaved, setVisibilitySaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savingSection, setSavingSection] = useState<'profile' | 'preferences' | 'visibility' | null>(null);
  const [isAvatarUploading, setIsAvatarUploading] = useState(false);

  // Genres
  const [selectedGenres, setSelectedGenres] = useState<string[]>(() => uniqueFavoriteGenres(draft?.selectedGenres ?? user.favoriteGenres));
  const genresToRemoveBeforeAdding = selectedGenres.length - MAX_FAVORITE_GENRES + 1;
  const genreLimitRecovery = genresToRemoveBeforeAdding > 1
    ? `Remove ${genresToRemoveBeforeAdding.toLocaleString()} genres to add a new one.`
    : 'Remove one to add another.';
  const [allGenres, setAllGenres] = useState<string[]>([]);
  const [genreLoad, setGenreLoad] = useState<'loading' | 'ready' | 'partial' | 'error'>('loading');
  const checkingMoreGenres = genreLoad === 'loading' && allGenres.length > 0;
  const failedMoreGenres = genreLoad === 'error' && allGenres.length > 0;
  const genreChoicesReady = genreLoad === 'ready' || genreLoad === 'partial' || checkingMoreGenres || failedMoreGenres;
  const [genreLoadAttempt, setGenreLoadAttempt] = useState(0);
  const [genreSearch, setGenreSearch] = useState(savedSettings?.genreSearch ?? '');
  const [genreSearchDraft, setGenreSearchDraft] = useState<string | null>(null);
  const genreSearchComposing = useRef(false);
  const [genreError, setGenreError] = useState<string | null>(null);
  const genreHeading = useRef<HTMLHeadingElement>(null);
  const genreSearchInput = useRef<HTMLInputElement>(null);
  const genreRetryButton = useRef<HTMLButtonElement>(null);
  const genreRemovalButtons = useRef(new Map<string, HTMLButtonElement>());
  const pendingGenreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!pendingGenreFocus.current || genreLoad === 'loading') return;
    pendingGenreFocus.current = false;
    if (!genreHeading.current || document.activeElement !== genreHeading.current) return;
    (genreChoicesReady ? genreSearchInput.current : genreRetryButton.current)?.focus();
  }, [genreLoad]);


  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmPasswordChecked, setConfirmPasswordChecked] = useState(false);
  const [capsLockPasswordField, setCapsLockPasswordField] = useState<'currentPassword' | 'newPassword' | 'confirmPassword' | null>(null);
  const [copiedEmailStatus, setCopiedEmailStatus] = useState<{ owner: string; outcome: "copying" | "copied" | "selected" | "manual" } | null>(null);
  const selectedEmailForManualCopy = copiedEmailStatus?.owner === user.id && copiedEmailStatus.outcome === 'selected';
  const finishManualEmailSelection = () => {
    setCopiedEmailStatus(status => status?.owner === user.id && status.outcome === 'selected'
      ? { owner: user.id, outcome: 'manual' } : status);
  };
  const copyingAccountEmail = useRef(false);
  const accountEmailCopyPending = copiedEmailStatus?.owner === user.id && copiedEmailStatus.outcome === "copying";
  const accountEmail = typeof user.email === 'string' ? user.email.trim() : '';
  const accountEmailInput = useRef<HTMLTextAreaElement>(null);
  const accountEmailCopy = useRef<HTMLButtonElement>(null);
  const copyAccountEmail = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const email = accountEmail;
    if (!email || copyingAccountEmail.current) return;
    const trigger = event.currentTarget;
    const origin = document.activeElement;
    copyingAccountEmail.current = true;
    setCopiedEmailStatus({ owner: user.id, outcome: "copying" });
    try {
      await navigator.clipboard.writeText(email);
      setCopiedEmailStatus({ owner: user.id, outcome: "copied" });
      revealPlanningFieldFeedback(trigger, "settings-email-copy-status");
    } catch {
      const field = accountEmailInput.current;
      const canSelect = field && field.value === email && trigger.isConnected
        && document.activeElement === origin && (origin === trigger || origin === document.body);
      if (canSelect) {
        field.focus();
        field.select();
      }
      setCopiedEmailStatus({ owner: user.id, outcome: canSelect ? "selected" : "manual" });
      revealPlanningFieldFeedback(canSelect ? field : trigger, "settings-email-copy-status");
    } finally {
      copyingAccountEmail.current = false;
    }
  };
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [passwordPasteLimitField, setPasswordPasteLimitField] = useState<'newPassword' | 'confirmPassword' | null>(null);
  const guardNewPasswordPaste = (event: React.ClipboardEvent<HTMLInputElement>, field: 'newPassword' | 'confirmPassword') => {
    const input = event.currentTarget;
    const pasted = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
    const selected = (input.selectionEnd ?? 0) - (input.selectionStart ?? 0);
    if (input.value.length - selected + pasted.length <= 64) { setPasswordPasteLimitField(null); return; }
    event.preventDefault();
    setPasswordPasteLimitField(field);
    revealPlanningFieldFeedback(input, `${field}-paste-limit`);
  };
  const passwordPasteLimitNotice = (field: 'newPassword' | 'confirmPassword') => passwordPasteLimitField === field &&
    <p id={`${field}-paste-limit`} role="status" className="mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body">Nothing was pasted. Use up to 64 characters.</p>;
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  useEffect(() => {
    const hideRevealed = () => {
      if (!document.hidden) return;
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
    };
    document.addEventListener('visibilitychange', hideRevealed);
    return () => document.removeEventListener('visibilitychange', hideRevealed);
  }, []);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordFieldError, setPasswordFieldError] = useState<{ field: 'currentPassword' | 'newPassword' | 'confirmPassword'; message: string } | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);
  const [isPasswordSaving, setIsPasswordSaving] = useState(false);
  const [isNewPasswordFocused, setIsNewPasswordFocused] = useState(false);
  const canChooseMatureStories = matureStoryAgeEligibility(dateOfBirth);
  const today = new Date();
  const localDateMaximum = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const futureBirthday = dateOfBirth > localDateMaximum;
  const settingsSectionHeading = useRef<HTMLHeadingElement>(null);
  const revealNewSection = useRef<'keyboard' | 'pointer' | null>(null);
  const [activeSection, setActiveSection] = useState<SettingsSection>(() => {
    const routeSearch = typeof window !== 'undefined' ? window.location.search : '';
    const section = new URLSearchParams(routeSearch).get('section');
    const restored = savedSettings?.activeSection;
    // Keep the latest selection when this same settings entry reloads.
    // A fresh entry still follows the section in its link.
    if ((restored === 'profile' || restored === 'preferences' || restored === 'security')
      && (savedSettings?.routeSearch === routeSearch || isCurrentHistoryTraversal())) return restored;
    return section === 'security' || section === 'preferences' ? section : restored ?? 'profile';
  });
  const showMaturePreferenceReset = canChooseMatureStories === true && maturePreferenceReset;
  useLayoutEffect(() => {
    const field = birthDateInput.current;
    if (activeSection !== 'preferences' || (!futureBirthday && !showMaturePreferenceReset) || !field || document.activeElement !== field) return;
    let settledFrame = 0;
    const reveal = () => {
      const notice = document.getElementById(futureBirthday ? 'future-birthday-error' : 'mature-preference-reset');
      if (!field.isConnected || document.activeElement !== field || !notice) return;
      const viewport = window.visualViewport;
      const viewportTop = viewport?.offsetTop ?? 0;
      const top = Math.max(viewportTop, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? viewportTop) + 8;
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
      const dock = document.querySelector('.v2-bottom-nav');
      const saveBar = field.form?.querySelector('.ww-settings-savebar.is-dirty');
      const bottom = Math.min(viewportBottom,
        dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom,
        saveBar?.getClientRects().length ? saveBar.getBoundingClientRect().top : viewportBottom) - 8;
      const groupTop = field.getBoundingClientRect().top;
      const message = notice.getBoundingClientRect();
      const shift = message.bottom - groupTop <= bottom - top
        ? groupTop < top ? groupTop - top : Math.max(0, message.bottom - bottom)
        : message.top < top || message.bottom > bottom ? (message.top + message.bottom - top - bottom) / 2 : 0;
      if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    };
    const frame = requestAnimationFrame(() => {
      reveal();
      if (futureBirthday) settledFrame = requestAnimationFrame(reveal);
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(settledFrame); };
  }, [activeSection, futureBirthday, showMaturePreferenceReset]);
  useEffect(() => {
    if (activeSection !== 'preferences' || initialBirthdayFocus.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('section') !== 'preferences' || params.get('focus') !== 'birthday') return;
    const frame = requestAnimationFrame(() => {
      const heading = birthdaySettingsHeading.current;
      if (!heading) return;
      initialBirthdayFocus.current = true;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeSection]);
  useEffect(() => {
    genreSearchComposing.current = false;
    setGenreSearchDraft(null);
  }, [activeSection, user.id]);
  useLayoutEffect(() => {
    const activation = revealNewSection.current;
    revealNewSection.current = null;
    if (!activation) return;
    const heading = settingsSectionHeading.current;
    if (activation === 'keyboard' && activeSection !== 'profile') {
      heading?.focus();
      return;
    }
    if (activation === 'keyboard') heading?.focus({ preventScroll: true });
    const bounds = heading?.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    if (bounds && (bounds.top < 82 || bounds.bottom > height - 68)) {
      heading?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [activeSection]);
  useEffect(() => {
    if (activeSection === 'security') return;
    setPasswordPasteLimitField(null);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setConfirmPasswordChecked(false);
    setPasswordFieldError(null);
    setShowCurrentPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setIsNewPasswordFocused(false);
    setCapsLockPasswordField(null);
    setPasswordError(null);
    setPasswordSuccess(null);
  }, [activeSection]);

  const initialProfileState = useMemo(() => JSON.stringify({
    name: user.name, avatarUrl: user.avatarUrl, avatarFileId: user.avatarFileId || null,
    bio: user.bio || '', location: user.location || '', website: user.website || '',
    dateOfBirth: user.dateOfBirth || '', allowMatureContent: user.allowMatureContent || false, publicReadingStats: user.publicReadingStats || false,
    twitter: user.socials?.twitter || '', instagram: user.socials?.instagram || '', threads: user.socials?.threads || '',
    selectedGenres: uniqueFavoriteGenres(user.favoriteGenres),
  }), [user]);
  const [lastSavedState, setLastSavedState] = useState(savedSettings?.lastSavedState ?? initialProfileState);
  const profileFields = { name, avatarUrl, avatarFileId, bio, location, website, twitter, instagram, threads };
  const preferenceFields = { dateOfBirth, allowMatureContent, selectedGenres };
  const currentProfileState = JSON.stringify({ ...profileFields, ...preferenceFields, publicReadingStats });
  const verifiedVisibility = checkedVisibility ?? user.publicReadingStats;
  const savedVisibility = verifiedVisibility ?? false;
  const visibilityKnown = typeof verifiedVisibility === 'boolean';
  const visibilityDirty = visibilityKnown ? publicReadingStats !== savedVisibility : visibilityChoice !== null;
  const canSaveVisibility = visibilityDirty;
  const chooseReadingVisibility = (value: boolean) => {
    visibilityEdited.current = true;
    setVisibilityChoice(value);
    setPublicReadingStats(value);
    setVisibilityFailure(null);
    setVisibilitySaved(false);
  };
  const savedDraft = useMemo(() => {
    try {
      const saved = JSON.parse(lastSavedState) as ProfileDraft;
      return { ...saved, selectedGenres: uniqueFavoriteGenres(saved.selectedGenres) };
    }
    catch { return JSON.parse(initialProfileState) as ProfileDraft; }
  }, [lastSavedState, initialProfileState]);
  const sectionChanged = (fields: Partial<ProfileDraft>) => (Object.keys(fields) as Array<keyof ProfileDraft>).some(key => JSON.stringify(fields[key]) !== JSON.stringify(savedDraft[key]));
  const profileDirty = sectionChanged(profileFields);
  const preferencesDirty = sectionChanged(preferenceFields);
  const isDirty = activeSection === 'preferences' ? preferencesDirty : profileDirty;
  const otherUnsavedSections = [
    activeSection !== 'profile' && profileDirty ? 'Public profile' : '',
    activeSection !== 'preferences' && preferencesDirty ? 'Story preferences' : '',
    activeSection !== 'security' && visibilityDirty ? 'Privacy and security' : '',
  ].filter(Boolean);
  const saveError = saveFailure?.section === activeSection ? saveFailure.message : null;
  const saveSuccess = saveSucceeded === activeSection ? isDirty ? 'Earlier changes saved. You still have unsaved edits.' : activeSection === 'preferences' ? 'Story preferences saved.' : 'Profile updated successfully!' : '';
  useLayoutEffect(() => {
    if (!revealSettingsSaveReceipt.current || isSaving) return;
    revealSettingsSaveReceipt.current = false;
    const receipt = settingsSaveReceipt.current;
    const focused = document.activeElement;
    if (!saveSuccess || !receipt || (focused !== settingsSaveButton.current && focused !== document.body)) return;
    receipt.focus({ preventScroll: true });
    const { top, bottom } = receipt.getBoundingClientRect();
    const height = window.visualViewport?.height ?? window.innerHeight;
    if (top < 90 || bottom > height - 68) receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [isSaving, saveSuccess]);
  useEffect(() => {
    if (!saveSucceeded) return;
    const timer = window.setTimeout(() => {
      if (document.activeElement !== settingsSaveReceipt.current) setSaveSucceeded(null);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [saveSucceeded]);

  // Keep this history entry's section and draft when visiting activity or policies.
  // Password fields remain local to the form and are never written to history.
  useEffect(() => {
    if (window.location.pathname !== '/edit-profile') return;
    updateHistoryState({
      wordWeftSettings: {
        userId: user.id, activeSection, routeSearch: window.location.search, genreSearch, lastSavedState, checkedVisibility, visibilityChoice,
        draft: JSON.parse(currentProfileState) as ProfileDraft, removedAvatar,
      } satisfies SettingsHistory,
    });
  }, [user.id, activeSection, genreSearch, lastSavedState, currentProfileState, checkedVisibility, visibilityChoice, removedAvatar]);

  useEffect(() => {
    let active = true;
    setGenreLoad('loading');
    api.getGenres().then(genres => {
      if (!active) return;
      const readable = genres.filter((genre): genre is string => typeof genre === 'string' && genre.trim().length > 0);
      // The catalog always starts with predefined genres. An empty reply cannot confirm their removal.
      if (readable.length === 0) {
        setGenreLoad('error');
        return;
      }
      const incomplete = readable.length < genres.length;
      // An incomplete reply does not confirm that earlier choices were removed.
      setAllGenres(previous => incomplete ? [...new Set([...previous, ...readable])] : readable);
      setGenreLoad(incomplete ? 'partial' : 'ready');
    }).catch(() => { if (active) setGenreLoad('error'); });
    return () => { active = false; };
  }, [genreLoadAttempt]);

  const socialFields = useRef<Record<'twitter' | 'instagram' | 'threads', HTMLInputElement | null>>({
    twitter: null, instagram: null, threads: null,
  });
  const { twitter: twitterError, instagram: instagramError, threads: threadsError } = socialErrors;
  useLayoutEffect(() => {
    if (activeSection !== 'profile') return;
    const errors = { twitter: twitterError, instagram: instagramError, threads: threadsError };
    const active = (['twitter', 'instagram', 'threads'] as const).find(key => errors[key] && document.activeElement === socialFields.current[key]);
    if (!active) return;
    const field = socialFields.current[active];
    if (field) revealPlanningFieldFeedback(field, `ww-settings-social-${active}-error`);
  }, [activeSection, twitterError, instagramError, threadsError]);
  const focusSocialError = (errors: Partial<Record<'twitter' | 'instagram' | 'threads', string>>) => {
    const first = (['twitter', 'instagram', 'threads'] as const).find(field => errors[field]);
    if (!first) return;
    const field = socialFields.current[first];
    if (field) focusProfileFieldIssue(field, `ww-settings-social-${first}-error`);
  };
  const profileHasLinkErrors = activeSection === 'profile' && Boolean(socialErrors.twitter || socialErrors.instagram || socialErrors.threads);

  const handleSocialChange = (val: string, type: 'twitter' | 'instagram' | 'threads') => {
    if (type === 'twitter') setTwitter(val);
    if (type === 'instagram') setInstagram(val);
    if (type === 'threads') setThreads(val);

    setSocialErrors(prev => ({
      ...prev,
      [type]: validateUrl(val, type)
    }));
  };

  const isFavoriteGenre = (genre: string) =>
    selectedGenres.some(value => favoriteGenreIdentity(value) === favoriteGenreIdentity(genre));

  const toggleGenre = (genre: string) => {
    if (isFavoriteGenre(genre)) {
      const identity = favoriteGenreIdentity(genre);
      setSelectedGenres(prev => prev.filter(value => favoriteGenreIdentity(value) !== identity));
      setGenreError(null);
    } else {
      if (selectedGenres.length >= MAX_FAVORITE_GENRES) {
        setGenreError(`Choose up to ${MAX_FAVORITE_GENRES.toLocaleString()} favorite genres. ${genreLimitRecovery}`);
        return;
      }
      setSelectedGenres(prev => [...prev, genre]);
      setGenreError(null);
    }
  };

  const nameField = useRef<HTMLInputElement>(null);
  const [nameError, setNameError] = useState(false);
  const bioField = useRef<HTMLTextAreaElement>(null);
  const nameLengthLimit = 50;
  const nameLengthExcess = name.length - nameLengthLimit;
  const nameTooLong = nameLengthExcess > 0;

  const locationTooLong = location.length > 100;
  const bioLimit = 500;
  const excessBio = bio.length - bioLimit;
  const bioTooLong = excessBio > 0;
  const profileLengthIssue = activeSection !== 'profile' ? null
    : nameTooLong ? { field: 'name', notice: 'settings-name-length', label: 'Shorten display name' }
    : bioTooLong ? { field: 'bio', notice: 'settings-bio-limit', label: 'Shorten bio' }
    : locationTooLong ? { field: 'location', notice: 'settings-location-limit', label: 'Shorten location' } : null;
  useLayoutEffect(() => {
    const field = bioField.current;
    if (activeSection === 'profile' && bioTooLong && field && document.activeElement === field) {
      focusProfileFieldIssue(field, 'settings-bio-limit');
    }
  }, [activeSection, bioTooLong]);
  const focusProfileLengthIssue = () => {
    if (!profileLengthIssue) return;
    const field = document.getElementById(profileLengthIssue.field);
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      focusProfileFieldIssue(field, profileLengthIssue.notice);
    }
  };
  const focusProfileFieldIssue = (field: HTMLInputElement | HTMLTextAreaElement, noticeId: string) => {
    field.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (!field.isConnected || document.activeElement !== field) return;
      const notice = document.getElementById(noticeId);
      if (!notice) return;
      const viewport = window.visualViewport;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
      const nav = document.querySelector('.v2-nav-wrap');
      const dock = document.querySelector('.v2-bottom-nav');
      const saveBar = field.form?.querySelector('.ww-settings-savebar.is-dirty');
      const top = Math.max(viewportTop, nav?.getClientRects().length ? nav.getBoundingClientRect().bottom : viewportTop) + 8;
      const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom,
        saveBar?.getClientRects().length ? saveBar.getBoundingClientRect().top : viewportBottom) - 8;
      const box = field.getBoundingClientRect();
      const message = notice.getBoundingClientRect();
      const shift = message.bottom - box.top <= bottom - top
        ? box.top < top ? box.top - top : Math.max(0, message.bottom - bottom)
        : box.top - top;
      if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
    });
  };

  const revealFieldAboveSaveBar = (event: React.FocusEvent<HTMLFormElement>) => {
    const form = event.currentTarget;
    const field = event.target;
    if (!(field instanceof HTMLElement) || !field.matches(':focus-visible') || field.closest('.ww-settings-savebar')) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== field || !field.isConnected) return;
      const bar = form.querySelector<HTMLElement>('.ww-settings-savebar.is-dirty');
      if (!bar || getComputedStyle(bar).position !== 'sticky') return;
      const panel = bar.getBoundingClientRect();
      const target = field.getBoundingClientRect();
      if (target.left >= panel.right || target.right <= panel.left || target.top >= panel.bottom || target.bottom <= panel.top) return;
      const viewportTop = window.visualViewport?.offsetTop ?? 0;
      const top = Math.max(viewportTop, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? viewportTop) + 8;
      const bottom = panel.top - 8;
      if (bottom <= top) return;
      const delta = target.height > bottom - top ? target.top - top : target.bottom - bottom;
      if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
    });
  };
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activeSection === 'security' || !isDirty || isSaving || (activeSection === 'profile' && isAvatarUploading)) return;
    const section = activeSection;

    // Story preferences do not validate or submit another tab’s unfinished profile.
    if (section === 'profile' && (locationTooLong || bioTooLong || nameTooLong)) return;

    const twErr = validateUrl(twitter, 'twitter');
    const igErr = validateUrl(instagram, 'instagram');
    const thErr = validateUrl(threads, 'threads');

    setSaveFailure(null);
    setSaveSucceeded(null);

    if (section === 'preferences' && savedDraft.dateOfBirth && !dateOfBirth) {
      setBirthDateError(true);
      const field = birthDateInput.current;
      field?.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        if (field && document.activeElement === field) field.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
      return;
    }

    if (section === 'profile' && !name.trim()) {
      setNameError(true);
      nameField.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
      nameField.current?.focus({ preventScroll: true });
      return;
    }

    if (section === 'profile' && websiteInvalid) {
      focusWebsiteCorrection();
      return;
    }
    if (section === 'profile' && (twErr || igErr || thErr)) {
      const errors = { twitter: twErr, instagram: igErr, threads: thErr };
      setSocialErrors(errors);
      focusSocialError(errors);
      return;
    }

    try {
      const saveButton = settingsSaveButton.current;
      const keyboardSave = !!saveButton && document.activeElement === saveButton && saveButton.matches(':focus-visible');
      setIsSaving(true);
      setSavingSection(section);
      const twitterProfile = cleanTwitterProfile(twitter) ?? twitter;
      const instagramProfile = profileSocialLink('instagram', instagram) ?? instagram;
      const threadsProfile = cleanThreadsProfile(threads) ?? threads;
      const submitted = section === 'preferences' ? preferenceFields : { ...profileFields, website: normalizedWebsite, twitter: twitterProfile, instagram: instagramProfile, threads: threadsProfile };
      const payload = section === 'preferences'
        ? { dateOfBirth, allowMatureContent, favoriteGenres: selectedGenres }
        : { name, avatarUrl, avatarFileId, bio, location, website: normalizedWebsite, socials: { twitter: twitterProfile, instagram: instagramProfile, threads: threadsProfile } };
      await onUpdateProfile(payload);
      if (section === 'profile') {
        setTwitter(current => current === twitter ? twitterProfile : current);
        setInstagram(current => current === instagram ? instagramProfile : current);
        setThreads(current => current === threads ? threadsProfile : current);
        setWebsite(current => current === website ? normalizedWebsite : current);
      }
      revealSettingsSaveReceipt.current = keyboardSave && document.activeElement === saveButton;
      setLastSavedState(previous => {
        try { return JSON.stringify({ ...JSON.parse(previous), ...submitted }); }
        catch { return JSON.stringify({ ...savedDraft, ...submitted }); }
      });
      setSaveSucceeded(section);
      if (section === 'profile' && !avatarUrl) setRemovedAvatar(previous => previous === removedAvatar ? null : previous);
      if (section === 'preferences') setMaturePreferenceReset(false);
    } catch (err: any) {
      setSaveFailure({ section, message: err.message || "Could not save these settings." });
    } finally {
      setIsSaving(false);
      setSavingSection(null);
    }
  };

  const [visibilityCheckMessage, setVisibilityCheckMessage] = useState('');
  const [checkingVisibility, setCheckingVisibility] = useState(false);
  const visibilityCheckButton = useRef<HTMLButtonElement>(null);
  const visibilitySaveButton = useRef<HTMLButtonElement>(null);
  const visibilitySaveReceipt = useRef<HTMLParagraphElement>(null);
  const visibilitySaveOrigin = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (isSaving || !visibilitySaved) return;
    const origin = visibilitySaveOrigin.current;
    visibilitySaveOrigin.current = null;
    const receipt = visibilitySaveReceipt.current;
    if (activeSection !== 'security' || !origin || !receipt || (document.activeElement !== origin && document.activeElement !== document.body)) return;
    receipt.focus({ preventScroll: true });
    const bounds = receipt.getBoundingClientRect();
    const viewport = window.visualViewport;
    const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
    const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0);
    const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
    if (bounds.top < top || bounds.bottom > Math.min(bottom, dock && dock.height > 0 ? dock.top : bottom)) {
      receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [activeSection, isSaving, visibilitySaved]);
  const settledVisibilityCheckbox = useRef<HTMLInputElement>(null);
  const restoreVisibilityChoiceFocus = useRef(false);
  useLayoutEffect(() => {
    if (!visibilityKnown || !restoreVisibilityChoiceFocus.current) return;
    restoreVisibilityChoiceFocus.current = false;
    const field = settledVisibilityCheckbox.current;
    if (activeSection !== 'security' || !field || document.activeElement !== document.body) return;
    field.focus({ preventScroll: true });
    const bounds = field.getBoundingClientRect();
    if (!field.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2))) {
      field.closest('label')?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [activeSection, visibilityKnown]);
  useLayoutEffect(() => {
    const button = visibilitySaveButton.current;
    if (activeSection === 'security' && visibilityError && !isSaving && button) {
      revealPlanningFieldFeedback(button, 'settings-visibility-error');
    }
  }, [activeSection, visibilityError, isSaving]);
  const visibilityCheckNotice = useRef<HTMLParagraphElement>(null);
  React.useLayoutEffect(() => {
    const button = visibilityCheckButton.current;
    const notice = visibilityCheckNotice.current;
    if (activeSection !== 'security' || !visibilityCheckMessage || !button || !notice || document.activeElement !== button) return;
    const viewport = window.visualViewport;
    const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
    const visibleBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
    const dock = document.querySelector('.v2-bottom-nav');
    const bottom = (dock?.getClientRects().length ? Math.min(visibleBottom, dock.getBoundingClientRect().top) : visibleBottom) - 8;
    const buttonTop = button.getBoundingClientRect().top;
    const noticeBottom = notice.getBoundingClientRect().bottom;
    if (noticeBottom - buttonTop > bottom - top) return;
    const shift = buttonTop < top ? buttonTop - top : Math.max(0, noticeBottom - bottom);
    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
  }, [activeSection, visibilityCheckMessage]);
  const visibilityCheckInFlight = useRef(false);
  const visibilityReadMounted = useRef(true);
  useEffect(() => {
    visibilityReadMounted.current = true;
    return () => { visibilityReadMounted.current = false; };
  }, []);
  const currentVisibilityViewer = useRef(user.id);
  currentVisibilityViewer.current = user.id;
  const checkSavedVisibility = async () => {
    if (isSaving || visibilityCheckInFlight.current) return;
    const viewerId = user.id;
    visibilityCheckInFlight.current = true;
    setCheckingVisibility(true);
    setVisibilityCheckMessage('');
    try {
      const refreshed = await api.getMe();
      if (!visibilityReadMounted.current || currentVisibilityViewer.current !== viewerId) return;
      if (refreshed?.id !== viewerId || typeof refreshed.publicReadingStats !== 'boolean') throw new Error('Visibility unavailable.');
      const saved = refreshed.publicReadingStats;
      onConfirmedReadingVisibility(viewerId, user.publicReadingStats, saved);
      const active = document.activeElement;
      restoreVisibilityChoiceFocus.current = active instanceof HTMLInputElement && active.name === 'reading-statistics-visibility'
        && active.form === visibilityCheckButton.current?.form;
      setVisibilityFailure(previous => previous?.viewerId === viewerId && previous.requested === saved ? null : previous);
      setCheckedVisibility(saved);
      if (!visibilityEdited.current) setPublicReadingStats(saved);
      setLastSavedState(previous => {
        try { return JSON.stringify({ ...JSON.parse(previous), publicReadingStats: saved }); }
        catch { return JSON.stringify({ ...savedDraft, publicReadingStats: saved }); }
      });
      setVisibilityCheckMessage(saved
        ? 'Checked: reading statistics are visible on your public profile.'
        : 'Checked: reading statistics are not visible on your public profile.');
    } catch {
      if (visibilityReadMounted.current && currentVisibilityViewer.current === viewerId) setVisibilityCheckMessage('Saved reading visibility still couldn’t be checked. No settings were changed.');
    } finally {
      visibilityCheckInFlight.current = false;
      if (visibilityReadMounted.current) setCheckingVisibility(false);
    }
  };

  const saveVisibility = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSaveVisibility || isSaving || visibilityCheckInFlight.current) return;
    const visibility = publicReadingStats;
    const active = document.activeElement;
    const keyboardOrigin = active instanceof HTMLElement && event.currentTarget.contains(active) && active.matches(':focus-visible') ? active : null;
    setVisibilityCheckMessage('');
    setVisibilityFailure(null);
    setVisibilitySaved(false);
    setIsSaving(true);
    setSavingSection('visibility');
    try {
      await onUpdateProfile({ publicReadingStats: visibility });
      setCheckedVisibility(visibility);
      visibilityEdited.current = false;
      setVisibilityChoice(null);
      setLastSavedState(previous => {
        try { return JSON.stringify({ ...JSON.parse(previous), publicReadingStats: visibility }); }
        catch { return JSON.stringify({ ...JSON.parse(initialProfileState), publicReadingStats: visibility }); }
      });
      visibilitySaveOrigin.current = keyboardOrigin;
      setVisibilitySaved(true);
    } catch (error) {
      setVisibilityFailure({ viewerId: user.id, requested: visibility,
        message: error instanceof Error ? error.message : 'Profile visibility could not be saved.' });
    } finally {
      setIsSaving(false);
      setSavingSection(null);
    }
  };

  const validatePassword = (pw: string) => {
    const hasLength = pw.length >= 8 && pw.length <= 64;
    const hasUpper = /[A-Z]/.test(pw);
    const hasLower = /[a-z]/.test(pw);
    const hasNumber = /\d/.test(pw);
    const hasSpecial = /[@$!%*?&]/.test(pw);
    return hasLength && hasUpper && hasLower && hasNumber && hasSpecial;
  };

  const passwordFormRef = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (!capsLockPasswordField) return;
    const field = passwordFormRef.current?.querySelector<HTMLInputElement>(`#${capsLockPasswordField}`);
    if (field) revealPlanningFieldFeedback(field, `${capsLockPasswordField}-caps-lock`);
  }, [capsLockPasswordField]);
  useLayoutEffect(() => {
    if (!passwordFieldError) return;
    const field = passwordFormRef.current?.querySelector<HTMLInputElement>(`#${passwordFieldError.field}`);
    if (field) revealPlanningFieldFeedback(field, `${field.id}-error`);
  }, [passwordFieldError]);
  const passwordSubmitRef = useRef<HTMLButtonElement>(null);
  const passwordReceiptRef = useRef<HTMLParagraphElement>(null);
  const returnToCurrentPassword = useRef(false);
  useLayoutEffect(() => {
    if (isPasswordSaving || !returnToCurrentPassword.current) return;
    returnToCurrentPassword.current = false;
    if (document.activeElement !== passwordSubmitRef.current && document.activeElement !== document.body) return;
    const field = passwordFormRef.current?.querySelector<HTMLInputElement>('#currentPassword');
    if (!field) return;
    setPasswordError(null);
    setPasswordFieldError({ field: 'currentPassword', message: 'That current password didn’t match. Check it and try again.' });
    field.focus({ preventScroll: true });
  }, [isPasswordSaving]);
  const revealPasswordReceipt = useRef(false);
  useLayoutEffect(() => {
    const button = passwordSubmitRef.current;
    if (activeSection === 'security' && passwordError && !isPasswordSaving && button) {
      revealPlanningFieldFeedback(button, 'settings-password-update-error');
    }
  }, [activeSection, passwordError, isPasswordSaving]);
  useLayoutEffect(() => {
    if (!passwordSuccess || isPasswordSaving || !revealPasswordReceipt.current) return;
    revealPasswordReceipt.current = false;
    const receipt = passwordReceiptRef.current;
    if (!receipt || document.activeElement !== passwordSubmitRef.current) return;
    receipt.focus({ preventScroll: true });
    const box = receipt.getBoundingClientRect();
    window.scrollBy({ top: (box.top + box.bottom - window.innerHeight) / 2, behavior: 'instant' });
  }, [isPasswordSaving, passwordSuccess]);
  function showPasswordFieldError(field: 'currentPassword' | 'newPassword' | 'confirmPassword', message: string) {
    setPasswordFieldError({ field, message });
    passwordFormRef.current?.querySelector<HTMLInputElement>(`#${field}`)?.focus();
  }
  const reusedPasswordError = 'Choose a new password different from your current password.';
  function clearPasswordFieldError(field: 'currentPassword' | 'newPassword' | 'confirmPassword') {
    setPasswordSuccess(null);
    setPasswordFieldError(error => error && (error.field === field
      || (field === 'newPassword' && error.field === 'confirmPassword')
      || (field === 'currentPassword' && error.field === 'newPassword' && error.message === reusedPasswordError)) ? null : error);
  }
  function passwordFieldMessage(field: 'currentPassword' | 'newPassword' | 'confirmPassword') {
    return passwordFieldError?.field === field && <p id={`${field}-error`} role="alert" className="mt-2 text-sm text-danger">{passwordFieldError.message}</p>;
  }

  function passwordCapsNotice(field: 'currentPassword' | 'newPassword' | 'confirmPassword') {
    return capsLockPasswordField === field && <p id={`${field}-caps-lock`} role="status" className="mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body">Caps Lock is on.</p>;
  }

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPasswordSaving) return;
    setPasswordError(null);
    setPasswordSuccess(null);
    setPasswordFieldError(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      if (!currentPassword) showPasswordFieldError('currentPassword', 'Enter your current password.');
      else if (!newPassword) showPasswordFieldError('newPassword', 'Enter a new password.');
      else showPasswordFieldError('confirmPassword', 'Enter your new password again.');
      return;
    }

    if (!validatePassword(newPassword)) {
      showPasswordFieldError('newPassword', 'Your new password does not meet the requirements.');
      return;
    }

    if (newPassword === currentPassword) {
      showPasswordFieldError('newPassword', reusedPasswordError);
      return;
    }

    if (newPassword !== confirmPassword) {
      showPasswordFieldError('confirmPassword', 'This does not match your new password.');
      return;
    }

    const active = document.activeElement;
    const keyboardSubmission = active?.matches(':focus-visible') && passwordFormRef.current?.contains(active);
    try {
      if (active instanceof HTMLInputElement && passwordFormRef.current?.contains(active)) {
        passwordSubmitRef.current?.focus({ preventScroll: true });
      }
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setIsPasswordSaving(true);
      await onChangePassword(currentPassword, newPassword);
      revealPasswordReceipt.current = !!keyboardSubmission && document.activeElement === passwordSubmitRef.current;
      setPasswordSuccess("Password updated successfully!");
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setConfirmPasswordChecked(false);
    } catch (err: any) {
      returnToCurrentPassword.current = err instanceof api.ApiError && err.status === 400
        && /^(?:Error:\s*)?Old password does not match\.?$/i.test(err.message.trim());
      setPasswordError(err.message || "Failed to update password.");
    } finally {
      setIsPasswordSaving(false);
    }
  };


  const shelfSettingsLink = useRef<HTMLAnchorElement>(null);
  const rememberShelfSettingsLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.detail !== 0 || event.button !== 0 || event.altKey || event.ctrlKey
      || event.metaKey || event.shiftKey || document.activeElement !== event.currentTarget) return;
    const entryId = readHistoryState().wordWeftEntryId;
    if (!entryId) return;
    updateHistoryState({ wordWeftSettingsShelfReturn: { entryId, userId: user.id } });
    flushHistoryState();
  };
  useLayoutEffect(() => {
    if (activeSection !== 'security' || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const returnTo = state.wordWeftSettingsShelfReturn;
    if (!returnTo?.entryId || returnTo.entryId !== state.wordWeftEntryId || returnTo.userId !== user.id) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftSettingsShelfReturn: undefined });
      const link = shelfSettingsLink.current;
      const active = document.activeElement;
      if (!link || (active !== document.body && active?.id !== 'main-content')) return;
      link.focus({ preventScroll: true });
      const bounds = link.getBoundingClientRect();
      if (bounds.top < 72 || bounds.bottom > window.innerHeight - 64) {
        link.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activeSection, user.id]);
  const settingsShortcuts = useRef<HTMLElement>(null);
  const settingsContext = useRef<HTMLElement>(null);
  const settingsReadingNote = useRef<HTMLParagraphElement>(null);
  const rememberSettingsShortcut = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const entryId = readHistoryState().wordWeftEntryId;
    const href = event.currentTarget.getAttribute('href');
    const context = settingsContext.current?.contains(event.currentTarget) === true;
    const readingNote = settingsReadingNote.current?.contains(event.currentTarget) === true;
    updateHistoryState({ wordWeftSettingsShortcutReturn: event.detail === 0 && entryId && href ? { entryId, userId: user.id, href, context, readingNote } : undefined });
  };
  useLayoutEffect(() => {
    if (!isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftSettingsShortcutReturn;
    if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.userId !== user.id) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftSettingsShortcutReturn: undefined });
      const container = saved.href === '/auth?view=forgot' ? passwordFormRef.current
        : saved.readingNote ? settingsReadingNote.current : saved.context ? settingsContext.current : settingsShortcuts.current;
      const link = Array.from(container?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []).find(node => node.getAttribute('href') === saved.href);
      const active = document.activeElement;
      if (!link || active !== document.body && active?.id !== 'main-content' && active !== link) return;
      link.focus({ preventScroll: true });
      const bounds = link.getBoundingClientRect();
      const top = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 68;
      const dock = document.querySelector('.v2-bottom-nav')?.getBoundingClientRect();
      if (bounds.top < top || bounds.bottom > (dock && dock.height > 0 ? dock.top : window.innerHeight)) {
        link.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [user.id]);
  const [confirmCancelSettings, setConfirmCancelSettings] = useState(false);
  const backLabel = getReturnNavigation('/profile', 'Back to your profile').label;
  const discardSettingsAndLeave = () => {
    setConfirmCancelSettings(false);
    updateHistoryState({ wordWeftSettings: undefined });
    goBackOrReplace('/profile');
  };
  const settingsExitBusy = isSaving || isAvatarUploading || isPasswordSaving;
  const settingsBusyNotice = isPasswordSaving ? 'settings-password-section-pending' : settingsExitBusy ? 'settings-exit-pending' : undefined;
  const handleSettingsSidebarLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (settingsBusyNotice) {
      event.preventDefault();
      revealPlanningFieldFeedback(event.currentTarget, settingsBusyNotice);
      return;
    }
    rememberSettingsShortcut(event);
  };
  const handleCancel = () => {
    if (settingsExitBusy) return;
    if (profileDirty || preferencesDirty || visibilityDirty) { setConfirmCancelSettings(true); return; }
    discardSettingsAndLeave();
  };

  const previewName = decodeDisplayEntities(name).trim();
  const previewLocation = decodeDisplayEntities(location).trim();
  const favoriteGenreLabel = (genre: string) => decodeDisplayEntities(genre).trim() || genre;
  const filteredGenres = searchGenreCatalog(allGenres, [], genreSearch, { foldLatinAccents: true, displayLabel: favoriteGenreLabel });
  const favoritesFull = selectedGenres.length >= MAX_FAVORITE_GENRES;
  const noLoadedGenreMatch = Boolean(genreSearch.trim()) && filteredGenres.length === 0 && (genreLoad === 'partial' || genreLoad === 'error');
  const showNewPasswordRequirements = isNewPasswordFocused || newPassword.length > 0;
  const showConfirmationMismatch = confirmPasswordChecked && !!newPassword && !!confirmPassword && newPassword !== confirmPassword && passwordFieldError?.field !== 'confirmPassword';
  const confirmPasswordInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const field = confirmPasswordInput.current;
    if (showConfirmationMismatch && field && document.activeElement === field) {
      revealPlanningFieldFeedback(field, 'settings-confirm-password-mismatch');
    }
  }, [showConfirmationMismatch]);


  return (
    <div className="account-v2-settings ww-profile-settings min-h-screen bg-gray-50 dark:bg-dark-background" onKeyDown={event => {
      if (activeSection !== 'security' || confirmCancelSettings || event.key !== 'Escape' || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
        || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || !(showCurrentPassword || showNewPassword || showConfirmPassword)) return;
      event.preventDefault();
      event.stopPropagation();
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
    }}>
      <div className="container mx-auto px-4 sm:px-6 py-8 max-w-5xl">
        <div className="flex items-center gap-4 mb-3">
          <button
            type="button"
            onClick={handleCancel}
            aria-label={backLabel}
            title={settingsExitBusy ? undefined : backLabel}
            aria-disabled={settingsExitBusy || undefined}
            aria-describedby={isPasswordSaving ? "settings-password-section-pending" : settingsExitBusy ? "settings-exit-pending" : undefined}
            className="group/back relative shrink-0 p-2 aria-disabled:cursor-wait aria-disabled:opacity-60 rounded-full hover:bg-gray-200 dark:hover:bg-dark-surface-alt transition-colors"
          >
            <ArrowLeftIcon aria-hidden="true" className="w-6 h-6" />
            <span hidden={settingsExitBusy} aria-hidden="true" className="pointer-events-none invisible absolute bottom-full start-0 z-30 mb-1 w-max max-w-[calc(100vw-3rem)] rounded-md bg-text-rich px-2 py-1 text-sm font-semibold text-background group-hover/back:visible group-focus-visible/back:visible dark:bg-dark-text-rich dark:text-dark-background max-[760px]:bottom-auto max-[760px]:top-full max-[760px]:start-auto max-[760px]:end-0 max-[760px]:mb-0 max-[760px]:mt-1">{backLabel}</span>
          </button>
          <div><p className="ww-page-eyebrow">Your settings</p><h1 className="font-sans text-3xl font-bold text-text-rich dark:text-dark-text-rich">{activeSection === 'profile' ? 'Profile settings' : activeSection === 'preferences' ? 'Story preferences' : 'Privacy & security'}</h1></div>
        </div>
        <p className="ml-14 mb-7 text-sm text-text-body dark:text-dark-text-body">{activeSection === 'profile' ? 'Choose how you appear to readers and writers.' : activeSection === 'preferences' ? 'Choose the stories you find and the content you see.' : 'Manage sign-in details and account access.'}</p>

          {(isSaving || isAvatarUploading) && <p id="settings-exit-pending" role="status" className="mb-4 rounded-lg border border-border bg-surface-alt px-4 py-3 text-sm text-text-body dark:border-dark-border dark:bg-dark-surface-alt dark:text-dark-text-body">{isSaving ? `Saving settings: ${savingSection === 'profile' ? 'public profile' : savingSection === 'preferences' ? 'story preferences' : 'reading visibility'}. You can go back once the save finishes.` : 'Uploading your profile photo. You can go back once the upload finishes.'}</p>}
          {otherUnsavedSections.length > 0 && <p role="status" className="ww-settings-other-unsaved mb-5 rounded-lg border border-border bg-surface-alt px-4 py-3 text-sm text-text-body dark:border-dark-border dark:bg-dark-surface-alt dark:text-dark-text-body">
            <strong>Unsaved changes in {otherUnsavedSections.join(' and ')}.</strong>{' '}Saving in this section won’t save those edits.
          </p>}

        {isPasswordSaving && <p id="settings-password-section-pending" role="status" className="mb-4 rounded-lg border border-border bg-surface-alt px-4 py-3 text-sm text-text-body dark:border-dark-border dark:bg-dark-surface-alt dark:text-dark-text-body">Updating your password. You can go back or switch sections once the update finishes.</p>}
        <div className="ww-settings-layout" data-section={activeSection}>
          <nav ref={settingsShortcuts} className="ww-settings-nav" aria-label="Profile settings">
            {([
              ['profile', 'Public profile', 'Photo, bio and links'],
              ['preferences', 'Story preferences', 'Genres and content access'],
              ['security', 'Privacy and security', 'Email and password'],
            ] as const).map(([id, label, description]) => (
              <button type="button" key={id} aria-labelledby={`settings-shortcut-${id}`} aria-current={activeSection === id ? 'true' : undefined}
                aria-disabled={isPasswordSaving && activeSection !== id || undefined}
                aria-describedby={isPasswordSaving && activeSection !== id ? 'settings-password-section-pending' : undefined}
                onClick={event => {
                if (activeSection === id || isPasswordSaving) return;
                if (activeSection === 'security') setPasswordSuccess(null);
                if (activeSection === saveSucceeded) setSaveSucceeded(null);
                revealNewSection.current = event.detail === 0 ? 'keyboard' : 'pointer';
                setActiveSection(id);
              }} className={activeSection === id ? 'active' : 'aria-disabled:cursor-wait aria-disabled:opacity-65'}>
                <strong id={`settings-shortcut-${id}`}>{label}</strong><span>{description}</span>
              </button>
            ))}
            <a href="/notifications" aria-disabled={settingsExitBusy || undefined} aria-describedby={settingsBusyNotice} className="aria-disabled:cursor-wait aria-disabled:opacity-65" onClick={handleSettingsSidebarLink}>Notifications</a>
            <a href="/privacy" aria-disabled={settingsExitBusy || undefined} aria-describedby={settingsBusyNotice} className="aria-disabled:cursor-wait aria-disabled:opacity-65" onClick={handleSettingsSidebarLink}>Privacy policy</a>
          </nav>

        <div className="ww-settings-panel bg-white dark:bg-dark-surface rounded-2xl border dark:border-dark-border">



          {activeSection !== 'security' && <form onSubmit={handleSave} onFocusCapture={revealFieldAboveSaveBar} className={`space-y-6 ${activeSection === 'profile' ? 'ww-settings-profile-form' : ''}`}>
            <header className="ww-settings-panel-head">
              <div><h2 ref={activeSection === 'preferences' ? settingsSectionHeading : undefined} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">{activeSection === 'profile' ? 'Public profile' : 'Story preferences'}</h2><p>{activeSection === 'profile' ? 'This is how your author portfolio appears to readers.' : 'Choose what helps WordWeft shape your library.'}</p></div>
              {isDirty && <span>Unsaved changes</span>}
            </header>
            {activeSection === 'profile' && <>
            <div className="mb-2">
            <div className="mb-4 min-[1500px]:hidden">
              <p id="compact-profile-preview-state" className="text-sm text-text-body dark:text-dark-text-body">The preview shows your saved profile, not unsaved edits.</p>
              <a href={`/author/${encodeURIComponent(user.id)}`} target="_blank" rel="noopener"
                aria-describedby="compact-profile-preview-state" className="inline-flex min-h-11 max-w-full items-center rounded-sm text-sm font-semibold text-accent underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2">
                Preview saved public profile (opens in a new tab)
              </a>
            </div>
              <h2 ref={settingsSectionHeading} tabIndex={-1} className="rounded-sm font-sans text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0">Profile photo</h2>
              <p className="text-sm text-text-body dark:text-dark-text-body">This photo appears on your public profile.</p>
              {!avatarUrl && (removedAvatar || savedDraft.avatarUrl) && <div className="mt-2 text-sm">
                <p role="status">{savedDraft.avatarUrl ? 'The photo is removed from this draft. Save changes to update your public profile.' : 'The new photo was removed from this draft.'}</p>
                <button type="button" className="min-h-11 font-semibold text-accent dark:text-dark-text-rich underline underline-offset-4"
                  onClick={event => {
                    const previous = removedAvatar ?? (savedDraft.avatarUrl ? { url: savedDraft.avatarUrl, fileId: savedDraft.avatarFileId } : null);
                    if (!previous) return;
                    setAvatarUrl(previous.url);
                    setAvatarFileId(previous.fileId);
                    setRemovedAvatar(null);
                    if (event.detail === 0) settingsSectionHeading.current?.focus();
                  }}>Undo photo removal</button>
              </div>}
            </div>
            <div className={`ww-settings-photo ${avatarUrl ? '' : 'no-photo'}`}>
            {!avatarUrl && <ResilientImage alt="" fallbackLabel={name || 'Writer'} className="ww-settings-photo-initials" />}
            <ImageUpload
              value={avatarUrl}
              onChange={(url, fileId) => {
                  setRemovedAvatar(!url && avatarUrl ? { url: avatarUrl, fileId: avatarFileId } : null);
                  setAvatarUrl(url);
                  setAvatarFileId(fileId);
              }}
              fallbackUrl="/logo.svg"
              label=""
              className="ww-settings-upload"
              disclosePreviewFailure
              emptySelectionDescription="No photo selected. Your initials are shown instead."
              cropContextLabel="profile photo"
              removeButtonLabel="Remove photo"
              aspectRatio={1}
              cropShape="circle"
              onBusyChange={setIsAvatarUploading}
            />
            </div>

            <div>
              <label htmlFor="name" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                Display Name <span aria-hidden="true" className="text-xs font-normal text-text-muted dark:text-dark-text-muted">(required)</span>
              </label>
              <input
                type="text"
                id="name"
                dir="auto"
                ref={nameField}
                value={name}
                aria-invalid={nameError || nameTooLong || undefined}
                aria-describedby={nameTooLong ? 'settings-name-length' : nameError ? 'ww-settings-name-error' : undefined}
                onInvalid={() => setNameError(true)}
                onChange={e => {
                  setName(e.target.value);
                  if (e.target.value.trim()) setNameError(false);
                }}
                placeholder="Your display name"
                className="w-full h-11 px-4 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                required
              />
              {nameTooLong ? <p id="settings-name-length" role="status" className="mt-1 text-sm text-danger dark:text-red-300">Display names can be up to {nameLengthLimit.toLocaleString()} characters. Remove {nameLengthExcess.toLocaleString()} {nameLengthExcess === 1 ? 'character' : 'characters'} before saving.</p> : nameError && <p id="ww-settings-name-error" role="alert" className="mt-1 text-sm text-danger">Enter a display name.</p>}
            </div>

            <div>
              <label htmlFor="bio" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                Bio
              </label>
              <textarea
                id="bio"
                ref={bioField}
                dir="auto"
                aria-invalid={bioTooLong || undefined}
                aria-describedby={bioTooLong ? 'settings-bio-count settings-bio-limit' : 'settings-bio-count'}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Tell us a bit about yourself..."
                rows={3}
                className="w-full p-4 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich resize-none text-start [unicode-bidi:plaintext]"
              />
              <p id="settings-bio-count" className="mt-1 text-xs text-text-body dark:text-dark-text-body">{bio.length.toLocaleString()} / {bioLimit.toLocaleString()} characters</p>
              {bioTooLong && <p id="settings-bio-limit" role="status" className="mt-1 text-sm text-danger dark:text-red-300">Your bio is still here. Remove {excessBio.toLocaleString()} {excessBio === 1 ? 'character' : 'characters'} before saving.</p>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="location" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                  Location
                </label>
                <input
                  type="text"
                  id="location"
                  dir="auto"
                  aria-invalid={locationTooLong || undefined}
                  aria-describedby={locationTooLong ? "settings-location-limit" : undefined}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. New York, USA"
                  className="w-full h-11 px-4 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                />
                {locationTooLong && <p id="settings-location-limit" role="status" className="mt-1 text-sm text-danger">Location can be up to {(100).toLocaleString()} characters. Shorten it by {(location.length - 100).toLocaleString()} {location.length - 100 === 1 ? 'character' : 'characters'} before saving.</p>}
              </div>
              <div>
                <label htmlFor="website" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                  Website
                </label>
                <input
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  id="website"
                  ref={websiteField}
                  aria-invalid={websiteInvalid || undefined}
                  aria-describedby={websiteInvalid ? 'ww-settings-website-error' : undefined}
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://yoursite.com"
                  className="w-full h-11 px-4 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                />
                {websiteInvalid && <p id="ww-settings-website-error" ref={websiteWarning} className="mt-1 text-xs text-danger">Enter a website address like example.com or https://example.com.</p>}
              </div>
            </div>

            {/* Socials Section */}
            <div>
              <h2 className="font-sans text-sm font-bold uppercase tracking-wider text-text-rich dark:text-dark-text-rich mb-3 mt-4">Social Media Links</h2><p id="profile-social-public-scope" className="mb-3 text-sm text-text-body dark:text-dark-text-body">Saved links appear on your public profile. Clear a field and save to remove its link.</p>
              <div className="space-y-4">
                <div><label htmlFor="ww-settings-social-twitter" className="mb-1 block text-sm font-medium">X or Twitter</label><div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none" aria-hidden="true">
                    <TwitterIcon className="w-5 h-5 text-gray-400" />
                  </div>
                  <input
                    id="ww-settings-social-twitter"
                    ref={field => { socialFields.current.twitter = field; }}
                    aria-label="X or Twitter profile URL"
                    type="url"
                    aria-invalid={!!socialErrors.twitter || undefined}
                    aria-describedby={socialErrors.twitter ? 'profile-social-public-scope ww-settings-social-twitter-error' : 'profile-social-public-scope'}
                    value={twitter}
                    onChange={(e) => handleSocialChange(e.target.value, 'twitter')}
                    onBlur={event => {
                      const link = cleanTwitterProfile(event.currentTarget.value);
                      if (link && link !== event.currentTarget.value) handleSocialChange(link, 'twitter');
                    }}
                    placeholder="https://x.com/username"
                    className={`w-full h-11 pl-10 pr-4 rounded-xl font-sans text-base shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:text-dark-text-rich ${socialErrors.twitter ? 'border-danger' : 'border-gray-300 dark:border-dark-border'}`}
                  />
                  </div>{socialErrors.twitter && <p id="ww-settings-social-twitter-error" className="text-xs text-danger mt-1 [overflow-wrap:anywhere]">{socialErrors.twitter}</p>}
                </div>

                <div><label htmlFor="ww-settings-social-instagram" className="mb-1 block text-sm font-medium">Instagram</label><div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none" aria-hidden="true">
                    <InstagramIcon className="w-5 h-5 text-gray-400" />
                  </div>
                  <input
                    id="ww-settings-social-instagram"
                    ref={field => { socialFields.current.instagram = field; }}
                    aria-label="Instagram profile URL"
                    type="url"
                    aria-invalid={!!socialErrors.instagram || undefined}
                    aria-describedby={socialErrors.instagram ? 'profile-social-public-scope ww-settings-social-instagram-error' : 'profile-social-public-scope'}
                    value={instagram}
                    onChange={(e) => handleSocialChange(e.target.value, 'instagram')}
                    onBlur={event => {
                      const link = profileSocialLink('instagram', event.currentTarget.value);
                      if (link && link !== event.currentTarget.value) handleSocialChange(link, 'instagram');
                    }}
                    placeholder="https://instagram.com/username"
                    className={`w-full h-11 pl-10 pr-4 rounded-xl font-sans text-base shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:text-dark-text-rich ${socialErrors.instagram ? 'border-danger' : 'border-gray-300 dark:border-dark-border'}`}
                  />
                  </div>{socialErrors.instagram && <p id="ww-settings-social-instagram-error" className="text-xs text-danger mt-1 [overflow-wrap:anywhere]">{socialErrors.instagram}</p>}
                </div>

                <div><label htmlFor="ww-settings-social-threads" className="mb-1 block text-sm font-medium">Threads</label><div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none" aria-hidden="true">
                    <ThreadsIcon className="w-5 h-5 text-gray-400" />
                  </div>
                  <input
                    id="ww-settings-social-threads"
                    ref={field => { socialFields.current.threads = field; }}
                    aria-label="Threads profile URL"
                    type="url"
                    aria-invalid={!!socialErrors.threads || undefined}
                    aria-describedby={socialErrors.threads ? 'profile-social-public-scope ww-settings-social-threads-error' : 'profile-social-public-scope'}
                    value={threads}
                    onChange={(e) => handleSocialChange(e.target.value, 'threads')}
                    onBlur={event => {
                      const link = cleanThreadsProfile(event.currentTarget.value);
                      if (link && link !== event.currentTarget.value) handleSocialChange(link, 'threads');
                    }}
                    placeholder="https://threads.com/@username"
                    className={`w-full h-11 pl-10 pr-4 rounded-xl font-sans text-base shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:text-dark-text-rich ${socialErrors.threads ? 'border-danger' : 'border-gray-300 dark:border-dark-border'}`}
                  />
                  </div>{socialErrors.threads && <p id="ww-settings-social-threads-error" className="text-xs text-danger mt-1 [overflow-wrap:anywhere]">{socialErrors.threads}</p>}
                </div>
              </div>
            </div>

            </>}

            {/* Favorite Genres */}
            {activeSection === 'preferences' && <><p ref={settingsReadingNote} className="ww-account-security-note ww-settings-reading-note">For font, theme and spacing, open a chapter and choose <strong>Reading appearance</strong>. Your appearance choices stay in the reader. <a href="/library" onClick={rememberSettingsShortcut}>Choose a story from your library →</a></p><div>
              <h3 ref={genreHeading} tabIndex={-1} className="text-sm font-bold uppercase tracking-wider text-gray-400 mb-3 mt-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Favorite genres · {selectedGenres.length.toLocaleString()}/{MAX_FAVORITE_GENRES.toLocaleString()}</h3>
              {genreError && <p role="alert" className="mb-3 text-sm text-danger">{genreError}</p>}
              {selectedGenres.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {selectedGenres.map((genre, index) => (
                    <button type="button" aria-label={`Remove ${favoriteGenreLabel(genre)} from favorites`} key={genre} ref={node => {
                      if (node) genreRemovalButtons.current.set(genre, node);
                      else genreRemovalButtons.current.delete(genre);
                    }} onClick={event => {
                      if (event.detail === 0 && document.activeElement === event.currentTarget) {
                        const neighbor = selectedGenres[index + 1] ?? selectedGenres[index - 1];
                        const fallback = genreChoicesReady ? genreSearchInput.current : genreRetryButton.current ?? genreHeading.current;
                        (genreRemovalButtons.current.get(neighbor) ?? fallback)?.focus();
                      }
                      toggleGenre(genre);
                    }} className="inline-flex min-w-0 max-w-full items-center gap-1 px-3 py-1.5 [@media(pointer:coarse)]:min-h-11 rounded-full text-left text-sm font-sans font-medium bg-primary text-white dark:text-[#17241f] cursor-pointer hover:bg-primary/80 transition-colors shadow-sm">
                      <bdi dir="auto" className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{favoriteGenreLabel(genre)}</bdi><XMarkIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
              <div className="mb-2 flex min-w-0 items-center gap-2">
                <input
                  type="search"
                  ref={genreSearchInput}
                  aria-label="Search favorite genres"
                  aria-describedby={[checkingMoreGenres ? "settings-genre-retry-progress" : failedMoreGenres ? "settings-genre-retry-error" : "", noLoadedGenreMatch && "settings-genre-search-retry-shortcut"].filter(Boolean).join(" ") || undefined}
                  dir="auto"
                  placeholder="Search genres..."
                  value={genreSearchDraft ?? genreSearch}
                  disabled={!genreChoicesReady}
                  onCompositionStart={event => { genreSearchComposing.current = true; setGenreSearchDraft(event.currentTarget.value); }}
                  onCompositionEnd={event => {
                    if (!genreSearchComposing.current) return;
                    genreSearchComposing.current = false;
                    setGenreSearchDraft(null);
                    setGenreSearch(event.currentTarget.value);
                  }}
                  onKeyDown={event => {
                    if (event.key !== "Enter" || genreSearchComposing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                    event.preventDefault();
                    if (!genreSearch.trim() || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const form = event.currentTarget.form;
                    const options = form?.querySelector('#profile-favorite-genre-options');
                    const target = options?.querySelector<HTMLElement>('[data-profile-genre-choice]:not(:disabled):not([aria-disabled="true"])')
                      ?? (noLoadedGenreMatch ? genreRetryButton.current : null)
                      ?? options?.querySelector<HTMLElement>('[data-profile-genre-no-match]')
                      ?? form?.querySelector<HTMLElement>('#favorite-genre-limit');
                    if (!target) return;
                    target.focus({ preventScroll: true });
                    if (options?.contains(target)) {
                      const optionBounds = target.getBoundingClientRect();
                      const paneStart = options.getBoundingClientRect().top + options.clientTop;
                      const paneEnd = paneStart + options.clientHeight;
                      const shift = optionBounds.top < paneStart ? optionBounds.top - paneStart
                        : Math.max(0, optionBounds.bottom - paneEnd);
                      if (shift) options.scrollBy({ top: shift, behavior: 'instant' });
                    }
                    const rect = target.getBoundingClientRect();
                    const height = window.visualViewport?.height ?? window.innerHeight;
                    if (rect.top < 96 || rect.bottom > height - 68) target.scrollIntoView({ block: 'center', behavior: 'instant' });
                  }}
                  onChange={event => {
                    if (genreSearchComposing.current) setGenreSearchDraft(event.currentTarget.value);
                    else setGenreSearch(event.currentTarget.value);
                  }}
                  className="min-w-0 flex-1 h-10 px-4 rounded-xl text-sm font-sans border-gray-300 shadow-sm focus:ring-accent focus:border-accent dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich [&::-webkit-search-cancel-button]:appearance-none"
                />
                {genreChoicesReady && (genreSearchDraft ?? genreSearch) && <button type="button" aria-label="Clear genre search" className="min-h-11 shrink-0 rounded-md px-2 text-sm font-semibold text-accent underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => {
                  genreSearchComposing.current = false;
                  setGenreSearchDraft(null);
                  setGenreSearch('');
                  genreSearchInput.current?.focus({ preventScroll: true });
                }}>Clear</button>}
              </div>
              {genreChoicesReady && genreSearch.trim() && !genreSearchComposing.current && filteredGenres.length > 0 && <p role="status" className="mb-2 text-sm text-text-body dark:text-dark-text-body">{filteredGenres.length.toLocaleString()} {filteredGenres.length === 1 ? 'match' : 'matches'} in the genres shown.</p>}
              {noLoadedGenreMatch && genreSearchDraft === null && <p id="settings-genre-search-retry-shortcut" className="mb-2 text-sm">Press Enter in search to go to Retry genres.</p>}
              <p id={favoritesFull ? "favorite-genre-limit" : undefined} tabIndex={favoritesFull ? -1 : undefined} role="status" className="mb-2 text-xs font-medium text-text-body dark:text-dark-text-body focus-visible:outline focus-visible:outline-2">{selectedGenres.length.toLocaleString()} of {MAX_FAVORITE_GENRES.toLocaleString()} favorites selected.{favoritesFull && ` ${genreLimitRecovery}`}</p>
              <div id="profile-favorite-genre-options" className="flex flex-wrap gap-2 max-h-44 overflow-y-auto pr-1">
                {filteredGenres.map(genre => (
                  <button
                    key={genre}
                    type="button"
                    data-profile-genre-choice
                    onClick={() => { if (!favoritesFull || isFavoriteGenre(genre)) toggleGenre(genre); }}
                    aria-pressed={isFavoriteGenre(genre)}
                    aria-disabled={favoritesFull && !isFavoriteGenre(genre) || undefined}
                    aria-describedby={favoritesFull && !isFavoriteGenre(genre) ? 'favorite-genre-limit' : undefined}
                    className={`inline-flex max-w-full items-center gap-1.5 whitespace-normal [overflow-wrap:anywhere] px-3 py-1.5 [@media(pointer:coarse)]:min-h-11 rounded-full text-left text-sm font-sans font-medium transition-all aria-disabled:cursor-not-allowed aria-disabled:opacity-70 ${isFavoriteGenre(genre)
                        ? 'bg-primary text-white dark:text-[#17241f] shadow-md'
                        : 'bg-gray-100 dark:bg-dark-surface-alt text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-dark-border'
                      }`}
                  >
                    {isFavoriteGenre(genre) && <CheckCircleIcon className="size-4 shrink-0" aria-hidden="true" />}
                    <bdi dir="auto" className="min-w-0">{favoriteGenreLabel(genre)}</bdi>
                  </button>
                ))}
                {genreLoad === 'loading' && <p id="settings-genre-retry-progress" role="status" className="text-sm py-2">{checkingMoreGenres ? 'Checking for more genres. You can keep searching the genres shown.' : 'Loading genres…'}</p>}
                {(genreLoad === 'error' || genreLoad === 'partial') && <div className="flex flex-wrap items-center gap-2 text-sm py-2"><p id={failedMoreGenres ? "settings-genre-retry-error" : undefined} role="alert" className="text-danger">{genreLoad === 'partial' ? 'Some genres are unavailable. You can keep using the choices shown here.' : failedMoreGenres ? 'More genres could not be loaded. You can keep using the choices shown here.' : 'Genres could not be loaded.'}</p><button type="button" className="inline-flex min-h-11 items-center rounded-md px-2 font-semibold text-accent underline focus-visible:outline focus-visible:outline-2" ref={genreRetryButton} onClick={event => {
                  if (event.detail === 0 && document.activeElement === event.currentTarget) {
                    pendingGenreFocus.current = true;
                    const heading = genreHeading.current;
                    heading?.focus({ preventScroll: true });
                    if (heading) {
                      const viewport = window.visualViewport;
                      const offset = viewport?.offsetTop ?? 0;
                      const end = offset + (viewport?.height ?? window.innerHeight);
                      const nav = document.querySelector('.v2-nav-wrap');
                      const dock = document.querySelector('.v2-bottom-nav');
                      const top = Math.max(offset, nav?.getClientRects().length ? nav.getBoundingClientRect().bottom : offset);
                      const bottom = Math.min(end, dock?.getClientRects().length ? dock.getBoundingClientRect().top : end);
                      const bounds = heading.getBoundingClientRect();
                      if (bounds.top < top || bounds.bottom > bottom) heading.scrollIntoView({ block: 'center', behavior: 'instant' });
                    }
                  }
                  setGenreLoadAttempt(attempt => attempt + 1);
                }}>Retry genres</button></div>}
                {genreChoicesReady && genreSearchDraft === null && filteredGenres.length === 0 && <div><p data-profile-genre-no-match tabIndex={-1} role="status" className="text-xs text-text-body dark:text-dark-text-body py-2 focus-visible:outline focus-visible:outline-2">{genreSearch.trim()
                  ? genreLoad !== 'ready' ? 'No matches in the genres loaded so far.' : 'No genres match your search.'
                  : 'No genres are available.'}</p>{genreSearch.trim() && <button type="button" className="min-h-11 font-semibold text-accent underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                  genreSearchInput.current?.focus();
                  genreSearchInput.current?.select();
                }}>Edit genre search</button>}</div>}
              </div>
            </div>

            <section className="ww-account-content-preferences rounded-2xl border border-gray-200 dark:border-dark-border p-5 bg-gray-50 dark:bg-dark-surface-alt/40">
              <h3 ref={birthdaySettingsHeading} tabIndex={-1} className="rounded-sm font-sans font-bold text-text-rich dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Content preferences</h3>
              <p id="birthday-privacy-help" className="text-sm text-text-body dark:text-dark-text-body mt-1 mb-4">Your birthday is private and is used to enforce age-appropriate access.</p>
              <label htmlFor="dateOfBirth" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">Date of birth</label>
              <input type="date" max={localDateMaximum} id="dateOfBirth" ref={birthDateInput} value={dateOfBirth} aria-invalid={birthDateError || futureBirthday || undefined} aria-describedby={futureBirthday ? 'birthday-privacy-help future-birthday-error' : birthDateError ? 'birthday-privacy-help saved-birthday-error' : showMaturePreferenceReset ? 'birthday-privacy-help mature-preference-reset' : 'birthday-privacy-help'} onChange={e => {
                const nextBirthday = e.target.value;
                if (nextBirthday === dateOfBirth) return;
                const restoreSavedOptIn = maturePreferenceReset && nextBirthday === savedDraft.dateOfBirth
                  && savedDraft.allowMatureContent === true && matureStoryAgeEligibility(nextBirthday) === true;
                if (restoreSavedOptIn) setMaturePreferenceReset(false);
                else if (allowMatureContent) setMaturePreferenceReset(true);
                setDateOfBirth(nextBirthday);
                setBirthDateError(false);
                setAllowMatureContent(restoreSavedOptIn);
              }} className="w-full h-11 scroll-mt-[80px] px-4 rounded-xl border-gray-300 dark:bg-dark-surface dark:border-dark-border" />
              {futureBirthday && <p id="future-birthday-error" role="alert" className="mt-2 text-sm text-danger">Date of birth can’t be in the future.</p>}
              {(birthDateError || futureBirthday && savedDraft.dateOfBirth) && <div className="mt-2 text-sm">{birthDateError && <p id="saved-birthday-error" role="alert" className="text-danger">Date required.</p>}<button type="button" className="min-h-11 font-semibold text-accent underline" onClick={() => {
                const savedBirthday = savedDraft.dateOfBirth;
                setDateOfBirth(savedBirthday);
                // Restore only a saved opt-in that the temporary date edit
                // cleared automatically, not a preference the reader turned off.
                if (maturePreferenceReset && savedDraft.allowMatureContent === true && matureStoryAgeEligibility(savedBirthday) === true) {
                  setAllowMatureContent(true);
                }
                setMaturePreferenceReset(false);
                setBirthDateError(false);
                birthDateInput.current?.focus();
              }}>Use saved date</button></div>}
              <label className="ww-account-mature-choice mt-4 flex items-start gap-3 cursor-pointer">
                <input type="checkbox" className="mt-1" checked={allowMatureContent} disabled={canChooseMatureStories !== true} aria-describedby={canChooseMatureStories !== true ? 'mature-preference-eligibility' : maturePreferenceReset ? 'mature-preference-reset' : undefined} onChange={e => { setAllowMatureContent(e.target.checked); setMaturePreferenceReset(false); }} />
                <span><strong className="block text-sm text-text-rich dark:text-dark-text-rich">Include mature stories</strong><small className="text-xs text-text-body dark:text-dark-text-body">Show 18+/21+ stories in discovery when your age permits. You’ll still see chapter-specific warnings.</small></span>
              </label>
              {showMaturePreferenceReset && <p id="mature-preference-reset" role="status" className="mt-2 text-sm text-text-body dark:text-dark-text-body">Changing your date of birth turned this off. Turn it on again if you still want to include mature stories.</p>}
              {canChooseMatureStories !== true && <p id="mature-preference-eligibility" className="mt-2 text-sm text-text-body dark:text-dark-text-body">{canChooseMatureStories === null ? 'Enter a valid date of birth to check this setting.' : 'Available from your 18th birthday.'}</p>}
            </section>
            </>}

            <div className={`ww-settings-savebar flex justify-between items-center w-full ${isDirty ? 'is-dirty' : ''}`}>
              <div>
                <p role="status" aria-atomic="true">{isDirty && !saveError && !saveSuccess && (activeSection === 'preferences' ? 'Unsaved story preferences' : 'Unsaved profile changes')}</p>
                {profileLengthIssue && <button type="button" aria-describedby={profileLengthIssue.notice} className="px-2 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={focusProfileLengthIssue}>{profileLengthIssue.label}</button>}
                {activeSection === "profile" && websiteInvalid && <button type="button" className="min-h-11 text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={focusWebsiteCorrection}>Review website address</button>}
                {profileHasLinkErrors && <button type="button" className="min-h-11 text-sm font-semibold text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2" onClick={() => focusSocialError(socialErrors)}>Review link errors</button>}
                {saveError && <p id="settings-profile-save-error" dir="auto" role="alert" className="text-sm text-danger font-sans [overflow-wrap:anywhere]">{saveError}</p>}
                {saveSuccess && <p ref={settingsSaveReceipt} tabIndex={-1} role="status" className="text-sm text-success dark:text-green-300 font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{saveSuccess}</p>}
              </div>
              <div className="flex justify-end gap-4">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isSaving || isAvatarUploading}
                  className="bg-gray-200 dark:bg-dark-surface-alt dark:text-dark-text-body font-sans font-semibold px-6 py-2.5 rounded-xl hover:bg-gray-300 dark:hover:bg-dark-border transition-colors"
                >
                  Cancel
                </button>
                <button
                  ref={settingsSaveButton}
                  type="submit"
                  aria-disabled={isSaving || undefined}
                  aria-busy={isSaving && savingSection === activeSection || undefined}
                  aria-describedby={[activeSection === 'profile' && locationTooLong ? "settings-location-limit" : '', activeSection === 'profile' && bioTooLong ? "settings-bio-limit" : '', activeSection === 'profile' && nameTooLong ? "settings-name-length" : '', saveError ? "settings-profile-save-error" : ''].filter(Boolean).join(' ') || undefined}
                  disabled={!isDirty || (activeSection === 'profile' && (isAvatarUploading || profileHasLinkErrors || locationTooLong || bioTooLong || nameTooLong))}
                  className="bg-accent text-white font-sans font-semibold px-6 py-2.5 rounded-xl hover:bg-primary transition-colors disabled:opacity-50 disabled:cursor-not-allowed aria-disabled:cursor-wait aria-disabled:opacity-70"
                >
                  {activeSection === 'profile' && isAvatarUploading ? 'Uploading avatar…' : isSaving && savingSection === activeSection ? 'Saving…' : activeSection === 'preferences' ? 'Save story preferences' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>}

          {activeSection === 'security' && <form onSubmit={saveVisibility} className="space-y-4 mb-8"><header className="ww-settings-panel-head"><div><h2 ref={settingsSectionHeading} tabIndex={-1} className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Profile visibility</h2><p>Choose the reading information visitors see.</p></div></header>{!visibilityKnown && <p role="status" className="text-sm text-text-body dark:text-dark-text-body">Your saved reading visibility is unavailable. Choose a setting below and save it to confirm.</p>}{(!visibilityKnown || visibilityError || checkingVisibility || visibilityCheckMessage) && <div><button ref={visibilityCheckButton} type="button" aria-describedby={visibilityCheckMessage ? 'settings-visibility-check-message' : undefined} aria-disabled={checkingVisibility || isSaving || undefined} aria-busy={checkingVisibility || undefined} className="min-h-11 rounded px-2 font-semibold text-accent dark:text-dark-text-rich underline focus-visible:outline focus-visible:outline-2" onClick={() => void checkSavedVisibility()}>{checkingVisibility ? 'Checking saved visibility…' : 'Check saved visibility'}</button>{visibilityCheckMessage && <p id="settings-visibility-check-message" ref={visibilityCheckNotice} role="status" className="mt-1 text-sm">{visibilityCheckMessage}</p>}</div>}{visibilityKnown ? <label className="flex items-start gap-3"><input ref={settledVisibilityCheckbox} type="checkbox" checked={publicReadingStats} aria-labelledby="settings-public-stats-label" aria-describedby="settings-public-stats-privacy" disabled={isSaving} onChange={event => chooseReadingVisibility(event.target.checked)} className="mt-1" /><span><strong id="settings-public-stats-label">Show reading statistics on my public profile</strong><span id="settings-public-stats-privacy" className="block text-sm mt-1">Share aggregate words, chapters, stories, estimated reading time and reader rank. Individual reading history and progress remain private.</span></span></label> : <fieldset aria-describedby="settings-public-stats-privacy" className="space-y-1">
            <legend className="font-semibold">Choose a reading statistics setting</legend>
            <label className="flex min-h-11 items-center gap-3"><input type="radio" name="reading-statistics-visibility" checked={visibilityChoice === false} disabled={isSaving} onChange={() => chooseReadingVisibility(false)} />Keep reading statistics private</label>
            <label className="flex min-h-11 items-center gap-3"><input type="radio" name="reading-statistics-visibility" checked={visibilityChoice === true} disabled={isSaving} onChange={() => chooseReadingVisibility(true)} />Show reading statistics on my public profile</label>
            <p id="settings-public-stats-privacy" className="text-sm">If you choose to show statistics, visitors see totals only. Individual reading history and progress remain private.</p>
          </fieldset>}<p className="text-sm">Your name, photo, bio, links, favorite genres and publications are public. Custom shelves are private unless you choose Public in your library. <a ref={shelfSettingsLink} href="/library" onClick={rememberShelfSettingsLink} className="inline-flex min-h-11 items-center text-accent underline underline-offset-2 focus-visible:outline focus-visible:outline-2">Manage shelf visibility</a>.</p><a href={`/author/${encodeURIComponent(user.id)}`} target="_blank" rel="noopener" aria-describedby={visibilityDirty ? "settings-public-preview-not-saved" : undefined} className="flex min-h-11 max-w-full items-center gap-1 rounded-sm text-accent underline [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2">Preview saved public profile (opens in a new tab) <span className="shrink-0" aria-hidden="true">→</span></a>{visibilityDirty && <p id="settings-public-preview-not-saved" className="text-sm text-text-body dark:text-dark-text-body">The preview uses your saved visibility. Save visibility to see this change there.</p>}<p className="text-sm">Saves only your reading-statistics visibility. Other edits stay in their own forms.</p>{visibilityKnown && !visibilityDirty && !visibilitySaved && !isSaving && <p id="settings-visibility-no-edits" role="status" className="text-sm text-text-body dark:text-dark-text-body">No visibility changes to save.</p>}{visibilityError && <p id="settings-visibility-error" dir="auto" role="alert" className="text-danger [overflow-wrap:anywhere]">{visibilityError}</p>}{visibilitySaved && !visibilityDirty && <p ref={visibilitySaveReceipt} tabIndex={-1} role="status" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{publicReadingStats ? "Reading statistics are now visible on your public profile." : "Reading statistics are now hidden on your public profile."}</p>}<button ref={visibilitySaveButton} type="submit" aria-disabled={!canSaveVisibility || isSaving || checkingVisibility || undefined} aria-describedby={visibilityError ? "settings-visibility-error" : undefined} aria-busy={isSaving || checkingVisibility || undefined} tabIndex={canSaveVisibility || isSaving || checkingVisibility ? 0 : -1} className="bg-accent text-white px-5 py-3 rounded-xl aria-disabled:opacity-60 aria-busy:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{isSaving && savingSection === 'visibility' ? 'Saving…' : checkingVisibility ? 'Checking saved visibility before saving…' : 'Save visibility'}</button></form>}
          {activeSection === 'security' && <form ref={passwordFormRef} onSubmit={handlePasswordChange} className="space-y-6">
            <header className="ww-settings-panel-head"><div><h2>Security</h2><p>Your sign-in email and password.</p></div></header>
            <div>
              <label htmlFor="email" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">Email</label>
              <textarea id="email" ref={accountEmailInput} onSelect={event => {
                const field = event.currentTarget;
                if (field.selectionStart !== 0 || field.selectionEnd !== field.value.length) finishManualEmailSelection();
              }} onBlur={finishManualEmailSelection} onKeyDown={event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                    || copiedEmailStatus?.owner !== user.id || copiedEmailStatus.outcome !== 'selected') return;
                event.preventDefault();
                event.stopPropagation();
                if (event.repeat) return;
                event.currentTarget.setSelectionRange(0, 0);
                setCopiedEmailStatus(null);
                const copy = accountEmailCopy.current;
                copy?.focus({ preventScroll: true });
                copy?.scrollIntoView({ block: 'center', behavior: 'instant' });
              }} dir="ltr" rows={1} wrap="soft" value={accountEmail} placeholder={accountEmail ? undefined : "Account email unavailable"} readOnly aria-describedby={selectedEmailForManualCopy ? "settings-email-copy-status settings-email-note" : "settings-email-note"} className="block w-full !min-h-11 !resize-none px-4 py-3 rounded-xl font-sans text-base border border-gray-300 shadow-sm bg-gray-100 dark:bg-dark-surface-alt/50 dark:border-dark-border dark:text-dark-text-body cursor-text [field-sizing:content] [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" />
              {selectedEmailForManualCopy && <p id="settings-email-copy-status" role="status" className="mt-1 text-sm">Copy isn’t available here. The email is selected so you can copy it manually.</p>}
              <p id="settings-email-note" className="mt-1.5 text-xs text-gray-500">{accountEmail ? "You can copy this email, but you can’t change it here." : "Your sign-in email isn’t available here right now."}</p>
              {accountEmail && <button ref={accountEmailCopy} type="button" className="min-h-11 text-sm font-semibold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 aria-disabled:cursor-wait" aria-disabled={accountEmailCopyPending || undefined} aria-busy={accountEmailCopyPending || undefined} aria-describedby={copiedEmailStatus?.owner === user.id ? "settings-email-copy-status" : undefined} onClick={event => void copyAccountEmail(event)}>Copy email</button>}
              {copiedEmailStatus?.owner === user.id && !selectedEmailForManualCopy && <p id="settings-email-copy-status" role="status" className="text-sm">{copiedEmailStatus.outcome === "copying" ? "Copying account email…" : copiedEmailStatus.outcome === "copied" ? "Account email copied." : "Copy isn’t available here. You can copy the email from the field above."}</p>}
            </div>
            <div className="border-t border-gray-200 dark:border-dark-border pt-6"><h3 className="font-sans text-lg font-bold text-text-rich dark:text-dark-text-rich max-[145px]:text-[15px]">Change password</h3><p className="mt-1 text-xs text-text-muted dark:text-dark-text-muted">Switching sections clears any unsaved password fields.</p><p className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-text-body dark:text-dark-text-body">Don’t know your current password? <a href="/auth?view=forgot" aria-disabled={isPasswordSaving || undefined} className="inline-flex min-h-11 items-center rounded-sm font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" onClick={event => {
              if (isPasswordSaving) { event.preventDefault(); return; }
              rememberSettingsShortcut(event);
            }}>Request a reset link</a></p></div>
            <fieldset aria-label="Password fields" onKeyUp={event => {
              if (!(event.target instanceof HTMLInputElement)) return;
              const field = event.target.id;
              if (field === 'currentPassword' || field === 'newPassword' || field === 'confirmPassword') {
                setCapsLockPasswordField(event.getModifierState('CapsLock') ? field : null);
              }
            }} onBlur={event => {
              if (event.target instanceof HTMLInputElement || !event.currentTarget.contains(event.relatedTarget)) setCapsLockPasswordField(null);
            }} disabled={isPasswordSaving} className="m-0 min-w-0 space-y-6 border-0 p-0 disabled:opacity-70">
              <div>
                <label htmlFor="currentPassword" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                  Current Password
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? "text" : "password"}
                    id="currentPassword" aria-keyshortcuts={showCurrentPassword ? "Escape" : undefined} autoComplete="current-password" name="current-password"
                    value={currentPassword}
                    onChange={e => { setCurrentPassword(e.target.value); clearPasswordFieldError('currentPassword'); }}
                    aria-invalid={passwordFieldError?.field === 'currentPassword' || undefined}
                    aria-describedby={[passwordFieldError?.field === 'currentPassword' && 'currentPassword-error', capsLockPasswordField === 'currentPassword' && 'currentPassword-caps-lock'].filter(Boolean).join(' ') || undefined}
                    placeholder="Enter current password"
                    className="w-full h-11 px-4 pr-16 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-11 min-w-11 rounded-lg px-2 text-xs font-semibold text-text-body hover:underline dark:text-dark-text-body"

                    aria-controls="currentPassword" aria-keyshortcuts={showCurrentPassword ? "Escape" : undefined}
                    aria-label={showCurrentPassword ? "Hide current password" : "Show current password"}
                  >
                    {showCurrentPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {passwordCapsNotice('currentPassword')}
                {passwordFieldMessage('currentPassword')}
              </div>
              <div className="relative">
                <label htmlFor="newPassword" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? "text" : "password"}
                    id="newPassword" aria-keyshortcuts={showNewPassword ? "Escape" : undefined} autoComplete="new-password" name="new-password"
                    value={newPassword}
                    onPaste={event => guardNewPasswordPaste(event, 'newPassword')}
                    onChange={e => { setPasswordPasteLimitField(null); setNewPassword(e.target.value); clearPasswordFieldError('newPassword'); }}
                    aria-invalid={passwordFieldError?.field === 'newPassword' || undefined}
                    aria-describedby={[
                      passwordFieldError?.field === 'newPassword' ? 'newPassword-error' : '',
                      showNewPasswordRequirements ? 'new-password-requirements' : '',
                      capsLockPasswordField === 'newPassword' ? 'newPassword-caps-lock' : '',
                      passwordPasteLimitField === 'newPassword' ? 'newPassword-paste-limit' : '',
                    ].filter(Boolean).join(' ') || undefined}
                    onFocus={() => setIsNewPasswordFocused(true)}
                    onBlur={() => setIsNewPasswordFocused(false)}
                    placeholder="Enter new password"
                    className="w-full h-11 px-4 pr-16 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-11 min-w-11 rounded-lg px-2 text-xs font-semibold text-text-body hover:underline dark:text-dark-text-body"

                    aria-controls="newPassword" aria-keyshortcuts={showNewPassword ? "Escape" : undefined}
                    aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                  >
                    {showNewPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {passwordCapsNotice('newPassword')}
                {passwordFieldMessage('newPassword')}
                {passwordPasteLimitNotice('newPassword')}
                <PasswordRequirements password={newPassword} isVisible={showNewPasswordRequirements} />
              </div>
              <div onBlur={event => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                  setConfirmPasswordChecked(true);
                }
              }}>
                <label htmlFor="confirmPassword" className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body mb-1">
                  Confirm New Password
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? "text" : "password"}
                    id="confirmPassword" aria-keyshortcuts={showConfirmPassword ? "Escape" : undefined} ref={confirmPasswordInput} autoComplete="new-password" name="confirm-new-password"
                    value={confirmPassword}
                    onPaste={event => guardNewPasswordPaste(event, 'confirmPassword')}
                    onChange={e => { setPasswordPasteLimitField(null); setConfirmPassword(e.target.value); clearPasswordFieldError('confirmPassword'); }}
                    aria-invalid={passwordFieldError?.field === 'confirmPassword' || showConfirmationMismatch || undefined}
                    aria-describedby={[passwordFieldError?.field === 'confirmPassword' ? 'confirmPassword-error' : showConfirmationMismatch ? 'settings-confirm-password-mismatch' : '', capsLockPasswordField === 'confirmPassword' && 'confirmPassword-caps-lock', passwordPasteLimitField === 'confirmPassword' && 'confirmPassword-paste-limit'].filter(Boolean).join(' ') || undefined}
                    placeholder="Confirm new password"
                    className="w-full h-11 px-4 pr-16 rounded-xl font-sans text-base border-gray-300 shadow-sm focus:ring-accent focus:border-accent transition-all duration-300 dark:bg-dark-surface-alt dark:border-dark-border dark:text-dark-text-rich"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-11 min-w-11 rounded-lg px-2 text-xs font-semibold text-text-body hover:underline dark:text-dark-text-body"

                    aria-controls="confirmPassword" aria-keyshortcuts={showConfirmPassword ? "Escape" : undefined}
                    aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}
                  >
                    {showConfirmPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {passwordCapsNotice('confirmPassword')}
                {passwordFieldMessage('confirmPassword')}
                {passwordPasteLimitNotice('confirmPassword')}
                {showConfirmationMismatch && <p id="settings-confirm-password-mismatch" role="status" className="text-sm text-danger">The confirmation doesn’t match your new password yet.</p>}
              </div>
            </fieldset>

            {passwordSuccess && <p ref={passwordReceiptRef} tabIndex={-1} role="status" className="text-sm text-success dark:text-green-300 font-sans focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{passwordSuccess}</p>}

            <p className="ww-account-security-note">Your email, birthday, private library and drafts are never shown on your public profile. <a href="/privacy">Read our privacy policy</a>.</p>
            <div className="flex flex-col items-end gap-2">
              {passwordError && <p id="settings-password-update-error" role="alert" dir="auto" className="self-stretch text-sm text-danger dark:text-red-300 font-sans [overflow-wrap:anywhere]">{passwordError}</p>}
              {isPasswordSaving && <p id="settings-password-update-pending" className="text-sm text-text-muted dark:text-dark-text-muted" role="status">Updating your password. The fields will unlock if it doesn’t go through.</p>}
              <button
                ref={passwordSubmitRef}
                type="submit"
                aria-disabled={isPasswordSaving || undefined}
                aria-describedby={isPasswordSaving ? "settings-password-update-pending" : passwordError ? "settings-password-update-error" : undefined}
                aria-busy={isPasswordSaving || undefined}
                className="bg-accent text-white font-sans font-semibold px-6 py-2.5 rounded-xl hover:bg-primary transition-colors aria-disabled:opacity-50 aria-disabled:cursor-wait focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {isPasswordSaving ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          </form>}
        </div>
        <aside ref={settingsContext} tabIndex={0} className="ww-settings-context focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2" aria-label={activeSection === 'profile' ? 'Public profile preview' : 'Account information'}>
          {activeSection === 'profile' ? <><span className="ww-page-eyebrow">Profile preview</span><ResilientImage src={avatarUrl} alt="Your profile photo" fallbackLabel={previewName || 'Writer'} className="ww-settings-preview-avatar" /><h2 dir="auto">{previewName || 'Your name'}</h2>{previewLocation && <span dir="auto" className="ww-settings-preview-location [overflow-wrap:anywhere]">{previewLocation}</span>}<p dir="auto" className="whitespace-pre-wrap [unicode-bidi:plaintext]">{formatAuthorBio(bio).trim() || 'Your bio introduces you to the people reading your work.'}</p><small id="profile-preview-saved-state">Changes appear in your public portfolio after you save.</small><a href={`/author/${encodeURIComponent(user.id)}`} target="_blank" rel="noopener" aria-describedby="profile-preview-saved-state">Preview saved public profile (opens in a new tab) <span aria-hidden="true">→</span></a></> : <><span className="ww-page-eyebrow">Your account</span><h2>{activeSection === 'security' ? 'Keep your account yours.' : 'Make room for your next read.'}</h2><p>{activeSection === 'security' ? 'Use a unique password. WordWeft will never ask you to share it in a comment or message.' : 'Story preferences help shape discovery. Your library and reading progress stay with your account.'}</p><a href={activeSection === 'security' ? '/contact' : '/library'} onClick={rememberSettingsShortcut}>{activeSection === 'security' ? 'Get account help →' : 'Open your library →'}</a><a href="/privacy" onClick={rememberSettingsShortcut}>Read our privacy policy →</a></>}
        </aside>
        <ConfirmDialog isOpen={confirmCancelSettings} title="Discard unsaved settings?" message="Your saved settings will stay as they are. Any unsaved profile, story preference, or visibility edits will be discarded if you leave." confirmLabel="Discard and leave" cancelLabel="Keep editing" processingLabel="Leaving…" onConfirm={discardSettingsAndLeave} onCancel={() => setConfirmCancelSettings(false)} />
        </div>
      </div>
    </div>
  );
};
