import { revealPlanningFieldFeedback } from '../utils/planningTools';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Check, ChevronDown, Upload } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ResilientImage } from '../components/ResilientImage';
import { submitFoundingWriterApplication } from '../api/client';
import { analytics } from '../utils/analyticsService';
import type { User, FoundingWriterApplicationSubmission, FoundingWriterCompletionPeriod } from '../types';
import '../styles/founding-writers.css';
import '../styles/support-v2.css';
import { useRecoverableForm } from '../hooks/useRecoverableForm';
import { isCompatibleForm } from '../utils/formDrafts';
import { FormDraftNotice } from '../components/FormDraftNotice';
import '../styles/quality.css';

function revealFoundingFormFeedback(field: HTMLElement, noticeId: string, allowBodyFocus = false) {
    requestAnimationFrame(() => {
      if (!field.isConnected || (document.activeElement !== field && (!allowBodyFocus || document.activeElement !== document.body))) return;
      const notice = document.getElementById(noticeId);
      if (!notice) return;
      const top = Math.max(0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
      const height = window.visualViewport?.height ?? window.innerHeight;
      const dock = document.querySelector('.v2-bottom-nav');
      const bottom = (dock?.getClientRects().length ? Math.min(height, dock.getBoundingClientRect().top) : height) - 8;
      const input = field.getBoundingClientRect();
      const feedback = notice.getBoundingClientRect();
      if (feedback.bottom - input.top <= bottom - top) {
        const shift = input.top < top ? input.top - top : Math.max(0, feedback.bottom - bottom);
        if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
      } else if (feedback.top < top || feedback.bottom > bottom) {
        notice.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
}

const benefits = [
  'A permanent Founding Writer badge on your profile',
  'Personal help setting up your profile and first story',
  'A dedicated Founding Writer spotlight and early-launch placement',
  'Early access to new writer features',
  'A direct channel for feedback on the tools we build for writers',
];

const eligibilityPolicyLinkClass = "text-accent underline underline-offset-4 focus-visible:outline focus-visible:outline-2";
const eligibility = [
  ['age', 'You are at least 18 years old.'],
  ['original-story', 'The story is your original work and is not plagiarized or AI-generated.'],
  ['cover-rights', 'Any proposed book cover is original or properly licensed and is not AI-generated.'],
  ['sample', 'You can submit at least the first three chapters in one PDF, DOCX or TXT file under 5 MB.'],
  ['policies', <>The story and cover comply with WordWeft’s <a className={eligibilityPolicyLinkClass} href="/terms">Terms</a> and <a className={eligibilityPolicyLinkClass} href="/safety">Safety &amp; Content Rules</a>, including age ratings and content warnings.</>],
  ['completion', 'You genuinely intend to complete the story and provide honest feedback about publishing on WordWeft.'],
] as const;

const STORY_TITLE_LIMIT = 200;

const genres = [
  'Fantasy', 'Romance', 'Mystery', 'Thriller', 'Science Fiction', 'Horror',
  'Historical Fiction', 'Contemporary Fiction', 'Adventure', 'Young Adult',
  'Literary Fiction', 'Comedy', 'Drama', 'Fan Fiction', 'Other',
];

const completionPeriods: Array<{ value: FoundingWriterCompletionPeriod; label: string }> = [
  { value: 'LESS_THAN_2_MONTHS', label: 'Less than 2 months' },
  { value: 'TWO_TO_FOUR_MONTHS', label: '2–4 months' },
  { value: 'FOUR_TO_SIX_MONTHS', label: '4–6 months' },
  { value: 'MORE_THAN_6_MONTHS', label: 'More than 6 months' },
];

const confirmations = [
  ['ageConfirmed', 'I confirm that I am at least 18 years old.'],
  ['rightsConfirmed', 'I confirm that the submitted story is my original, non-AI-generated work and that I have the right to publish it.'],
  ['completionCommitted', 'I genuinely intend to complete this story.'],
  ['weeklyPublishingCommitted', 'If accepted, I can normally publish at least one chapter per week for the first four weeks and will communicate if I need flexibility.'],
  ['earningsDisclaimerConfirmed', 'I understand that paid publishing is not live and WordWeft does not guarantee readers or earnings.'],
] as const;

type ApplicationAcknowledgement = (typeof confirmations)[number][0] | 'termsConfirmed';

const textFieldLabels = {
  fullName: 'full name',
  country: 'country',
  storyTitle: 'story title',
  storyDescription: 'synopsis',
} as const;
type RequiredTextField = keyof typeof textFieldLabels;
const requiredTextFields = Object.keys(textFieldLabels) as RequiredTextField[];

type FormState = Omit<FoundingWriterApplicationSubmission, 'draftedChapterCount' | 'plannedChapterCount' | 'expectedCompletionPeriod'> & {
  draftedChapterCount: string;
  plannedChapterCount: string;
  expectedCompletionPeriod: FoundingWriterCompletionPeriod | '';
};

const initialForm: FormState = {
  fullName: '', penName: '', email: '', country: '', instagramProfileUrl: '', genre: '',
  storyTitle: '', storyDescription: '', writingSampleUrl: '', pastedWritingSample: '',
  existingPublishingPlatform: '', draftedChapterCount: '', plannedChapterCount: '',
  expectedCompletionPeriod: '', ageConfirmed: false, rightsConfirmed: false,
  completionCommitted: false, weeklyPublishingCommitted: false,
  earningsDisclaimerConfirmed: false, termsConfirmed: false, organizationName: '', website_ref_hp: '', chaptersConfirmed: false,
};

const chapterFileSizeLabel = (bytes: number) => {
  if (bytes < 1024) return `${bytes.toLocaleString()} B`;
  const units = bytes < 1024 * 1024 ? {name: 'KB', size: 1024} : {name: 'MB', size: 1024 * 1024};
  return `${(bytes / units.size).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units.name}`;
};

export const FoundingWritersPage: React.FC<{ currentUser?: User | null; staticOnly?: boolean }> = ({ currentUser, staticOnly = false }) => {
  const formSection = useRef<HTMLElement>(null);
  const defaults = { ...initialForm, fullName: currentUser?.name || '', email: currentUser?.email || '' };
  const recovery = useRecoverableForm(currentUser?.id || 'guest', 'founding-writer-application', defaults,
    (value): value is FormState => isCompatibleForm(initialForm, value));
  const form = recovery.value;
  const setForm = recovery.setValue;
  const [reviewing, setReviewing] = useState(false);
  const [timeframeMissing, setTimeframeMissing] = useState(false);
  const [genreMissing, setGenreMissing] = useState(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const receiptHeading = useRef<HTMLHeadingElement>(null);
  const keyboardConfirmation = useRef<HTMLButtonElement | null>(null);
  const [chapterFile, setChapterFile] = useState<File | null>(null);
  // Like the file itself, its confirmation belongs to this page, not the recovered text.
  const [confirmedFile, setConfirmedFile] = useState<File | null>(null);
  const chapterFileConfirmed = !!chapterFile && confirmedFile === chapterFile;
  const [chapterFileError, setChapterFileError] = useState('');
  const [chapterConfirmationMissing, setChapterConfirmationMissing] = useState(false);
  const chapterFileInput = useRef<HTMLInputElement>(null);
  const draftedChapters = Number(form.draftedChapterCount);
  const plannedChapters = Number(form.plannedChapterCount);
  const validChapterCount = (value: number) => Number.isInteger(value) && value >= 3 && value <= 10000;
  const countsEntered = validChapterCount(draftedChapters) && validChapterCount(plannedChapters);
  const chapterPlanTooShort = countsEntered && plannedChapters < draftedChapters;
  const synopsisLimit = 1000;
  const synopsisTooLong = form.storyDescription.length > synopsisLimit;
  const applicantEmailRef = useRef<HTMLInputElement>(null);
  const publicProfileRef = useRef<HTMLInputElement>(null);
  const [publicProfileValid, setPublicProfileValid] = useState(true);
  React.useLayoutEffect(() => {
    const field = publicProfileRef.current;
    if (!field) return;
    const value = field.value.trim();
    let webLink = !value;
    if (/^https?:\/\//i.test(value)) {
      try { webLink = Boolean(new URL(value).hostname); } catch { webLink = false; }
    }
    field.setCustomValidity(webLink ? '' : 'Use a full web link, like https://example.com, or leave blank.');
    setPublicProfileValid(field.validity.valid);
  }, [form.instagramProfileUrl]);
  const [applicantEmailValid, setApplicantEmailValid] = useState(false);
  const [applicantEmailChecked, setApplicantEmailChecked] = useState(false);
  const [applicantEmailMissing, setApplicantEmailMissing] = useState(false);
  const [emailPasteBlocked, setEmailPasteBlocked] = useState(false);
  const applicantEmailMalformed = applicantEmailChecked && Boolean(form.email.trim()) && !applicantEmailValid;
  React.useLayoutEffect(() => {
    setApplicantEmailValid(applicantEmailRef.current?.validity.valid === true);
  }, [form.email, currentUser?.id]);
  const [missingAcknowledgement, setMissingAcknowledgement] = useState<ApplicationAcknowledgement | null>(null);
  const acknowledgementProps = (name: ApplicationAcknowledgement) => ({
    'aria-invalid': missingAcknowledgement === name || undefined,
    'aria-describedby': missingAcknowledgement === name ? `fw-${name}-required` : undefined,
    onInvalid: (event: React.InvalidEvent<HTMLInputElement>) => {
      const field = event.currentTarget;
      if (!field.validity.valueMissing || field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
      event.preventDefault();
      setMissingAcknowledgement(name);
      requestAnimationFrame(() => {
        if (!field.isConnected || field.checked) return;
        field.focus({ preventScroll: true });
        revealFoundingFormFeedback(field, `fw-${name}-required`);
      });
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      if (missingAcknowledgement === name) setMissingAcknowledgement(null);
      setField(name, event.target.checked);
    },
  });
  const acknowledgementWarning = (name: ApplicationAcknowledgement) => missingAcknowledgement === name &&
    <p id={`fw-${name}-required`} className="fw-form-error fw-field-error" role="alert">Complete this required confirmation before reviewing your application.</p>;
  const storyTitleTooLong = form.storyTitle.length > STORY_TITLE_LIMIT;
  const completedSections = [
    !!(form.fullName.trim() && applicantEmailValid && publicProfileValid && form.country.trim()),
    !!(form.genre && form.storyTitle.trim() && !storyTitleTooLong && form.storyDescription.trim() && !synopsisTooLong),
    !!(chapterFileConfirmed && countsEntered && !chapterPlanTooShort && form.expectedCompletionPeriod),
    confirmations.every(([field]) => form[field]) && form.termsConfirmed,
  ];
  const [submitting, setSubmitting] = useState(false);
  const uploadProgressCard = useRef<HTMLDivElement>(null);
  const keyboardUploadTrigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!submitting) return;
    const trigger = keyboardUploadTrigger.current;
    keyboardUploadTrigger.current = null;
    const card = uploadProgressCard.current;
    if (!trigger || !card || (document.activeElement !== trigger && document.activeElement !== document.body)) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [submitting]);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const submissionError = useRef<HTMLParagraphElement>(null);
  const failedKeyboardConfirmation = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const trigger = failedKeyboardConfirmation.current;
    if (submitting || !error || !trigger) return;
    failedKeyboardConfirmation.current = null;
    if (document.activeElement === document.body || document.activeElement === trigger) {
      const alert = submissionError.current;
      if (alert) {
        alert.focus({ preventScroll: true });
        revealPlanningFieldFeedback(alert, 'fw-application-confirm');
      }
    }
  }, [error, submitting]);
  const [plannedChapterCountError, setPlannedChapterCountError] = useState(false);
  const showChapterPlanError = chapterPlanTooShort || plannedChapterCountError;
  const [chapterCountRangeErrors, setChapterCountRangeErrors] = useState({draftedChapterCount: '', plannedChapterCount: ''});
  const chapterCountRangeMessage = (input: HTMLInputElement) =>
    input.validity.badInput || input.validity.stepMismatch ? 'Enter a whole number without a decimal.'
      : input.validity.rangeUnderflow ? 'Enter at least 3 chapters.'
      : input.validity.rangeOverflow ? 'Enter no more than 10,000 chapters.' : '';
  const showChapterCountRange = (field: keyof typeof chapterCountRangeErrors, input: HTMLInputElement) => {
    const message = chapterCountRangeMessage(input);
    setChapterCountRangeErrors(previous => previous[field] === message ? previous : { ...previous, [field]: message });
  };
  const [profileLinkInvalid, setProfileLinkInvalid] = useState(false);
  const [fullNamePasteBlocked, setFullNamePasteBlocked] = useState(false);
  const [penNamePasteBlocked, setPenNamePasteBlocked] = useState(false);
  const [storyTitlePasteBlocked, setStoryTitlePasteBlocked] = useState(false);
  const [blankField, setBlankField] = useState<RequiredTextField | null>(null);
  const blankText = (field: RequiredTextField) => blankField === field && <span id={`fw-${field}-blank`} className="fw-form-error fw-field-error" role="alert">Enter a {textFieldLabels[field]}, not just spaces.</span>;
  const blankProps = (field: RequiredTextField) => ({
    id: `fw-${field}`,
    'aria-invalid': blankField === field || undefined,
    'aria-describedby': blankField === field ? `fw-${field}-blank` : undefined,
  });
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);

  const setField = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm(previous => ({ ...previous, [field]: value }));
    setReviewing(false);
    if (error) setError('');
    if (blankField === field) setBlankField(null);
    if (field === 'storyTitle') setStoryTitlePasteBlocked(false);
    if (field === 'draftedChapterCount' || field === 'plannedChapterCount') setPlannedChapterCountError(false);
  };

  const updateChapterCount = (kind: 'draftedChapterCount' | 'plannedChapterCount', input: HTMLInputElement) => {
    const next = Number(input.value);
    const drafted = kind === 'draftedChapterCount' ? next : draftedChapters;
    const planned = kind === 'plannedChapterCount' ? next : plannedChapters;
    setField(kind, input.value);
    if (chapterCountRangeErrors[kind]) showChapterCountRange(kind, input);
    if (!showChapterPlanError && validChapterCount(drafted) && validChapterCount(planned) && planned < drafted) {
      revealFoundingFormFeedback(input, 'fw-planned-count-error');
    }
  };

  const changeChapterConfirmation = (file: File | null) => {
    setConfirmedFile(file);
    setChapterConfirmationMissing(false);
    setReviewing(false);
    setError('');
  };
  const applicantNameRef = useRef<HTMLInputElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);

  const scrollToForm = () => formSection.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const closeProgramDetails = (details: HTMLDetailsElement | null) => {
    if (!details?.open) return;
    details.open = false;
    const summary = details.querySelector<HTMLElement>(':scope > summary');
    summary?.focus({ preventScroll: true });
    summary?.scrollIntoView({ block: 'center', behavior: 'instant' });
  };

  const jumpToApplication = () => {
    const heading = formHeading.current;
    if (!heading) return;
    heading.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const header = document.querySelector('.v2-nav-wrap');
    const dock = document.querySelector('.v2-bottom-nav');
    const top = Math.max(viewportTop, header?.getClientRects().length ? header.getBoundingClientRect().bottom : viewportTop) + 8;
    const bottom = Math.min(viewportBottom, dock?.getClientRects().length ? dock.getBoundingClientRect().top : viewportBottom) - 8;
    const bounds = heading.getBoundingClientRect();
    const targetTop = Math.max(top, Math.min(viewportTop + 115, bottom - bounds.height));
    window.scrollBy({ top: bounds.top - targetTop, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };

  useEffect(() => {
    analytics.trackEvent('founding_writers', 'page_view', 'Founding Writers Application Page');
  }, []);

  const explicitConfirmation = useRef(false);
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || (reviewing && !explicitConfirmation.current)) return;
    const confirmationTrigger = keyboardConfirmation.current;
    keyboardConfirmation.current = null;
    if (storyTitleTooLong) {
      const title = document.getElementById('fw-storyTitle');
      if (title instanceof HTMLInputElement) {
        title.focus({ preventScroll: true });
        revealFoundingFormFeedback(title, 'fw-story-title-overflow');
      }
      return;
    }
    if (synopsisTooLong) {
      const synopsis = document.getElementById('fw-storyDescription');
      synopsis?.focus({ preventScroll: true });
      synopsis?.scrollIntoView({ block: 'center', behavior: 'instant' });
      return;
    }
    const missingText = requiredTextFields.find(field => !form[field].trim());
    if (missingText) {
      setError('');
      setBlankField(missingText);
      const input = document.getElementById(`fw-${missingText}`);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: 'center', behavior: 'instant' });
      return;
    }
    setBlankField(null);
    if (!chapterFile || chapterFile.size === 0 || chapterFile.size > 5 * 1024 * 1024 || !/\.(pdf|docx|txt)$/i.test(chapterFile.name)) {
      setError('Upload a non-empty PDF, DOCX or TXT file, up to 5 MB, containing at least three chapters.');
      document.getElementById('fw-chapter-file')?.focus();
      return;
    }

    if (!chapterFileConfirmed) {
      setError('Confirm that the selected file contains at least three chapters.');
      document.getElementById('fw-confirm-chapter-file')?.focus();
      return;
    }

    if (Number(form.plannedChapterCount) < Number(form.draftedChapterCount)) {
      setError('');
      setPlannedChapterCountError(true);
      requestAnimationFrame(() => {
        const field = document.getElementById('fw-planned-count');
        field?.scrollIntoView({ block: 'center', behavior: 'instant' });
        field?.focus({ preventScroll: true });
      });
      return;
    }
    if (!reviewing) {
      setReviewing(true);
      requestAnimationFrame(() => {
        const heading = reviewHeading.current;
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
      return;
    }
    keyboardUploadTrigger.current = confirmationTrigger;
    setSubmitting(true);
    setUploadPercent(null);
    setError('');

    analytics.trackEvent('founding_writers', 'submit_attempt', 'Application');

    try {
      const result = await submitFoundingWriterApplication({
        ...form,
        chaptersConfirmed: chapterFileConfirmed,
        expectedCompletionPeriod: form.expectedCompletionPeriod as FoundingWriterCompletionPeriod,
        draftedChapterCount: Number(form.draftedChapterCount),
        plannedChapterCount: Number(form.plannedChapterCount),
      }, chapterFile, setUploadPercent);
      if (result.success === undefined) {
        throw new Error('We couldn’t confirm whether your application was received. Your draft and manuscript are still here. Check with WordWeft before sending again.');
      }
      if (result.success === false) {
        const reason = typeof result?.message === 'string' ? result.message.trim() : '';
        throw new Error(reason || 'The application was not accepted. Your draft and manuscript are still here.');
      }
      analytics.trackEvent('founding_writers', 'submit_success', 'Application');
      recovery.clear();
      setSubmitted(true);
      requestAnimationFrame(() => {
        if (confirmationTrigger && document.activeElement !== confirmationTrigger && document.activeElement !== document.body) return;
        const receipt = receiptHeading.current;
        if (confirmationTrigger && receipt) {
          receipt.focus({ preventScroll: true });
          receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
        } else scrollToForm();
      });
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'We couldn\'t submit your application right now. Please try again shortly.';
      failedKeyboardConfirmation.current = confirmationTrigger;
      setError(message);
      analytics.trackEvent('founding_writers', 'submit_error', 'Application submission failed');
    } finally {
      setSubmitting(false);
      setUploadPercent(null);
    }
  };

  return (
    <div className="fw-page wv-support">
      <div className="fw-main">
        <header className="fw-page-header">
          <div className="fw-content-shell">
            <p className="fw-eyebrow">Founding writers · Applications are open</p>
            <h1>Help shape a new<br />home for stories.</h1>
            <p className="fw-page-intro">We are inviting original storytellers to help build WordWeft with us.</p>
            <div className="fw-intro-point"><h2>Your story stays yours.</h2><p>Publishing is non-exclusive. You keep ownership of your work and can publish elsewhere.</p></div>
            <div className="fw-intro-point"><h2>Start with three chapters.</h2><p>Send us a sample, tell us what you are writing, and share honest feedback as the platform grows.</p></div>
            <p className="fw-intro-note">Stories are free to read at this stage. Paid publishing has not launched and readers or earnings are not guaranteed.</p>
            {staticOnly ? <a className="fw-secondary-button fw-mobile-apply" href="#founding-application-requirements">How to apply <ArrowRight size={17} aria-hidden="true" /></a>
              : <button className="fw-secondary-button fw-mobile-apply" type="button" onClick={jumpToApplication}>Go to application <ArrowRight size={17} /></button>}
            <ResilientImage className="fw-founder-art" variant="cover" fallbackMessage="Artwork unavailable" loading="eager" src="/design-v2/assets/met-45294.jpg" alt="A Japanese woodblock print of boats beneath a bridge at sunset" />
          </div>
        </header>

        <section className="fw-program-section" aria-labelledby="founding-program-details">
          <div className="fw-content-shell">
            <details className="fw-program-details" onKeyDown={event => {
              if (event.key !== 'Escape' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
                  event.nativeEvent.isComposing || !event.currentTarget.open) return;
              event.preventDefault();
              closeProgramDetails(event.currentTarget);
            }}>
            <summary id="founding-program-details" className={staticOnly ? "scroll-mt-24 focus-visible:outline focus-visible:outline-2" : undefined}>Read before applying <ChevronDown size={18} /></summary>

            <section className="fw-program-block">
              <h3>What WordWeft is building</h3>
              <p>Writers can publish stories chapter by chapter, receive reader feedback and build an audience over time. WordWeft is currently focused on growing its writer and reader community. All stories are free to read, and paid publishing has not launched.</p>
            </section>

            <section className="fw-program-block">
              <h3 id={staticOnly ? "founding-application-requirements" : undefined} tabIndex={staticOnly ? -1 : undefined} className={staticOnly ? "scroll-mt-28" : undefined}>What you need to apply</h3>
              <ul>{eligibility.map(([id, requirement]) => <li key={id}>{requirement}</li>)}</ul>
              <p>The application asks for your basic information, story title, genre, description, current draft progress and expected completion period. We will notify you by email after review.</p>
            </section>

            <section className="fw-program-block">
              <h3>Publishing schedule</h3>
              <p>Accepted Founding Writers are expected to publish at least one new chapter per week for the first four weeks. We recommend having several chapters drafted before publishing begins.</p>
              <p>After those first four weeks, missing two consecutive weekly releases may lead to a notice from our team. If the gap continues for four consecutive weeks, the writer may be removed from the Founding Writers Programme. Removal from the programme does not remove the writer’s account or story; they may continue publishing as a regular WordWeft writer and keep the benefits available to regular writers.</p>
              <p>Emergencies and genuine delays happen. Contact us in advance whenever possible. We can discuss reasonable flexibility case by case.</p>
            </section>

            <section className="fw-program-block">
              <h3>Ownership, manuscript review and exclusivity</h3>
              <p>You keep ownership of your original work. Applying does not transfer ownership to WordWeft, and publishing is non-exclusive—you may publish the same story elsewhere.</p>
              <p>The first three chapters are collected only to review your application and are available only to authorised WordWeft administrators. If the upload does not work, email the file with your name, story title and synopsis so we can match it to your application.</p>
              <a className="block w-fit max-w-full min-h-[44px] content-center [overflow-wrap:anywhere]" href="mailto:wordweftstudio@gmail.com">wordweftstudio@gmail.com<span className="sr-only"> (manuscript upload help)</span></a>
            </section>

            <section className="fw-program-block">
              <h3>What accepted Founding Writers receive</h3>
              <ul>{benefits.map(item => <li key={item}>{item}</li>)}</ul>
            </section>

            <section className="fw-program-block">
              <h3>Future platform commission</h3>
              <p>Paid publishing is not live. If it launches, the founding commission benefit will be based on the order in which writers are accepted:</p>
              <div className="fw-table-wrap">
                <table className="fw-commission-table">
                  <thead><tr><th scope="col">Accepted group</th><th scope="col">Commission</th><th scope="col">Benefit period</th></tr></thead>
                  <tbody>
                    <tr><td>First 10 Founding Writers</td><td>0%</td><td rowSpan={3}>On the first ₹50,000 (or $500) of eligible net earnings, or for 12 months after paid publishing launches—whichever comes first</td></tr>
                    <tr><td>Next 15 Founding Writers</td><td>5%</td></tr>
                    <tr><td>Next 25 Founding Writers</td><td>10%</td></tr>
                  </tbody>
                </table>
              </div>
              <p>The ₹50,000 (or $500) is not a payment from WordWeft. It is the writer’s eligible net earnings from reader payments to which the stated platform commission applies. Payment-processing charges, taxes, refunds and legally required deductions may still apply. Payment and payout terms will be provided before monetization starts. WordWeft does not guarantee readers or earnings.</p>
            </section>

            <section className="fw-program-block">
              <h3>Promotion of accepted stories</h3>
              <p>WordWeft may feature selected books, excerpts, story descriptions or covers on the platform and WordWeft social channels to introduce writers and stories to readers. The writer keeps ownership. If you have a concern about a particular promotional use, contact us so we can discuss it.</p>
            </section>
            <div className="fw-program-block">
              {staticOnly
                ? <a href="#founding-program-details" className="fw-secondary-button min-h-11">Back to program summary</a>
                : <button type="button" className="fw-secondary-button min-h-11" onClick={event => closeProgramDetails(event.currentTarget.closest('details'))}>Close program details</button>}
            </div>
            </details>
          </div>
        </section>

        <section className="fw-application-section" ref={formSection} aria-labelledby="founding-application-heading">
          <div className="fw-content-shell">
            <div className="fw-section-heading fw-form-heading">
              <h2 id="founding-application-heading" ref={formHeading} tabIndex={-1} className="scroll-mt-24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Share your story with us.</h2>
              {!staticOnly && <p>Complete the form below. Fields marked <span aria-hidden="true">*</span><span className="sr-only">with an asterisk</span> are required.</p>}
            </div>

            {staticOnly ? <div><p>Enable JavaScript to fill in, review and send your application.</p><a className="fw-secondary-button mt-3" href="#founding-writers-questions">Get help with applying</a></div> : submitted ? (
              <div className="fw-success" role="status" aria-live="polite">
                <span className="fw-success-icon"><Check size={26} /></span>
                <h3 ref={receiptHeading} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Application received</h3>
                <p>We’ll review it and normally respond within 3–4 business days using the email address you provided.</p>
                <div className="fw-success-actions">
                  {!currentUser && <a className="fw-primary-button" href="/auth?view=signup">Create a WordWeft account</a>}
                  <a className="fw-secondary-button" href="/">Return to WordWeft</a>
                </div>
              </div>
            ) : (
              <form className="fw-form" onSubmit={handleSubmit} aria-busy={submitting}>
                <fieldset className="ww-pending-fields" disabled={submitting} aria-label="Application details">
                <p className="ww-form-progress" role="status">{completedSections.filter(Boolean).length.toLocaleString()} of {(4).toLocaleString()} sections complete · {chapterPlanTooShort ? "Estimated total is below the chapters already drafted." : "Review everything before sending"}</p>
                <fieldset>
                  <legend>Personal information</legend>
                  <div className="fw-field-grid">
                    <label className="fw-field"><span id="fw-full-name-label">Full name</span> <b aria-hidden="true">*</b><input aria-labelledby="fw-full-name-label" dir="auto" {...blankProps('fullName')} ref={applicantNameRef} required maxLength={120} autoComplete="name" value={form.fullName}
                      aria-describedby={[blankField === 'fullName' && 'fw-fullName-blank', fullNamePasteBlocked && 'fw-fullName-paste'].filter(Boolean).join(' ') || undefined}
                      onChange={event => { setFullNamePasteBlocked(false); setField('fullName', event.target.value); }}
                      onPaste={event => {
                        const field = event.currentTarget;
                        const text = event.clipboardData.getData('text/plain').replace(/[\r\n]+/g, ' ');
                        const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                        const overLimit = field.value.length - selected + text.length > field.maxLength;
                        setFullNamePasteBlocked(overLimit);
                        if (overLimit) {
                          event.preventDefault();
                          revealFoundingFormFeedback(field, 'fw-fullName-paste');
                        }
                      }} />{blankText('fullName')}{fullNamePasteBlocked && <span id="fw-fullName-paste" className="fw-form-error fw-field-error" role="status">Nothing was pasted. Use { (120).toLocaleString() } characters or fewer for your full name.</span>}</label>
                    <label className="fw-field">Pen name <small>Optional</small><input dir="auto" maxLength={120} value={form.penName}
                      aria-describedby={penNamePasteBlocked ? 'fw-pen-name-paste' : undefined}
                      onChange={event => { setPenNamePasteBlocked(false); setField('penName', event.target.value); }}
                      onPaste={event => {
                        const field = event.currentTarget;
                        const text = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '');
                        const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                        const overLimit = field.value.length - selected + text.length > field.maxLength;
                        setPenNamePasteBlocked(overLimit);
                        if (overLimit) {
                          event.preventDefault();
                          revealFoundingFormFeedback(field, 'fw-pen-name-paste');
                        }
                      }} />{penNamePasteBlocked && <span id="fw-pen-name-paste" className="fw-form-error fw-field-error" role="status">Nothing was pasted. Use {(120).toLocaleString()} characters or fewer for your pen name.</span>}</label>
                    <label className="fw-field"><span id="fw-applicant-email-label">Email address</span> <b aria-hidden="true">*</b><input ref={applicantEmailRef} required type="email" maxLength={254} autoComplete="email" value={form.email} aria-labelledby="fw-applicant-email-label" aria-invalid={applicantEmailMissing || applicantEmailMalformed || undefined} aria-describedby={[applicantEmailMissing && 'fw-applicant-email-required', applicantEmailMalformed && 'fw-applicant-email-error', emailPasteBlocked && 'fw-applicant-email-paste'].filter(Boolean).join(' ') || undefined}
                      onInvalid={event => {
                        const field = event.currentTarget;
                        if (!field.validity.valueMissing || field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
                        event.preventDefault();
                        setApplicantEmailMissing(true);
                        requestAnimationFrame(() => {
                          if (!field.isConnected || !field.validity.valueMissing) return;
                          field.focus({ preventScroll: true });
                          revealFoundingFormFeedback(field, 'fw-applicant-email-required');
                        });
                      }} onPaste={event => {
                      const field = event.currentTarget;
                      const pasted = event.clipboardData.getData('text/plain').replace(/[\r\n]/g, '').trim();
                      if (pasted.length <= field.maxLength) return;
                      event.preventDefault();
                      setEmailPasteBlocked(true);
                      revealFoundingFormFeedback(field, 'fw-applicant-email-paste');
                    }} onChange={event => { setEmailPasteBlocked(false); if (event.currentTarget.value) setApplicantEmailMissing(false); else setApplicantEmailChecked(false); setField('email', event.target.value); }} onBlur={event => { if (event.currentTarget.value) setApplicantEmailChecked(true); }} />{applicantEmailMissing && <span id="fw-applicant-email-required" className="fw-form-error fw-field-error" role="alert">Enter an email address where we can reply.</span>}{applicantEmailMalformed && <span id="fw-applicant-email-error" className="fw-form-error fw-field-error" role="status">Enter an email address in the format name@example.com.</span>}{emailPasteBlocked && <span id="fw-applicant-email-paste" className="fw-form-error fw-field-error" role="status">Nothing was pasted. Use an address of up to {(254).toLocaleString()} characters.</span>}</label>
                    <label className="fw-field">Country <b>*</b><input dir="auto" {...blankProps('country')} required maxLength={120} autoComplete="country-name" value={form.country} onChange={event => setField('country', event.target.value)} />{blankText('country')}</label>
                    <label className="fw-field fw-field-wide">Instagram or public writing profile <small>Optional</small><input ref={publicProfileRef} type="url" maxLength={500} placeholder="https://"
                      aria-invalid={profileLinkInvalid || undefined} aria-describedby={profileLinkInvalid ? 'fw-public-profile-error' : undefined}
                      value={form.instagramProfileUrl}
                      onBlur={event => setProfileLinkInvalid(!event.currentTarget.validity.valid)}
                      onFocus={event => {
                        if (profileLinkInvalid) revealFoundingFormFeedback(event.currentTarget, 'fw-public-profile-error');
                      }}
                      onInvalid={event => {
                        const field = event.currentTarget;
                        setProfileLinkInvalid(!field.validity.valid);
                        if (!field.validity.valid) revealFoundingFormFeedback(field, 'fw-public-profile-error');
                      }}
                      onChange={event => {
                        setField('instagramProfileUrl', event.currentTarget.value);
                        setProfileLinkInvalid(false);
                      }} />
                      {profileLinkInvalid && <span id="fw-public-profile-error" className="fw-form-error fw-field-error !py-1" role="status">Use a full web link, like https://example.com, or leave blank.</span>}
                    </label>
                  </div>
                </fieldset>

                <fieldset>
                  <legend>Story information</legend>
                  <div className="fw-field-grid">
                    <label className="fw-field"><span id="fw-genre-label">Primary genre</span> <b aria-hidden="true">*</b><select required value={form.genre}
                      aria-labelledby="fw-genre-label" aria-invalid={genreMissing || undefined} aria-describedby={genreMissing ? 'fw-genre-required' : undefined}
                      onInvalid={event => {
                        const field = event.currentTarget;
                        if (!field.validity.valueMissing || field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
                        event.preventDefault();
                        setGenreMissing(true);
                        field.focus({ preventScroll: true });
                        revealFoundingFormFeedback(field, 'fw-genre-required');
                      }}
                      onChange={event => { setGenreMissing(false); setField('genre', event.target.value); }}><option value="">Choose a genre</option>{genres.map(genre => <option key={genre}>{genre}</option>)}</select>
                      {genreMissing && <span id="fw-genre-required" className="fw-form-error fw-field-error" role="alert">Choose a primary genre before reviewing your application.</span>}
                    </label>
                    <label className="fw-field">Story title <b>*</b><input {...blankProps('storyTitle')} dir="auto" required maxLength={STORY_TITLE_LIMIT}
                      aria-invalid={storyTitleTooLong || blankField === 'storyTitle' || undefined}
                      aria-describedby={['fw-story-title-length', storyTitleTooLong ? 'fw-story-title-overflow' : '', storyTitlePasteBlocked ? 'fw-story-title-paste' : '', blankField === 'storyTitle' ? 'fw-storyTitle-blank' : ''].filter(Boolean).join(' ')}
                      value={form.storyTitle} onChange={event => setField('storyTitle', event.target.value)}
                      onKeyDown={event => {
                        if (event.key !== 'Escape' || !storyTitlePasteBlocked || event.defaultPrevented
                          || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                          || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const field = event.currentTarget;
                        setStoryTitlePasteBlocked(false);
                        requestAnimationFrame(() => {
                          if (!field.isConnected || document.activeElement !== field) return;
                          const bounds = field.getBoundingClientRect();
                          const top = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0;
                          const dock = document.querySelector('.v2-bottom-nav');
                          const height = window.visualViewport?.height ?? window.innerHeight;
                          const bottom = dock?.getClientRects().length ? Math.min(height, dock.getBoundingClientRect().top) : height;
                          if (bounds.top < top || bounds.bottom > bottom) field.scrollIntoView({ block: 'center', behavior: 'instant' });
                        });
                      }}
                      onPaste={event => {
                        const field = event.currentTarget;
                        const clipboardTitle = event.clipboardData.getData('text/plain');
                        const pasted = clipboardTitle.replace(/[\r\n]+/g, ' ');
                        const start = field.selectionStart ?? 0;
                        const end = field.selectionEnd ?? start;
                        if (field.value.length - (end - start) + pasted.length <= STORY_TITLE_LIMIT) {
                          if (pasted !== clipboardTitle) {
                            event.preventDefault();
                            field.setRangeText(pasted, start, end, 'end');
                            setField('storyTitle', field.value);
                          }
                          return;
                        }
                        event.preventDefault();
                        setStoryTitlePasteBlocked(true);
                        requestAnimationFrame(() => {
                          if (!field.isConnected || document.activeElement !== field) return;
                          const feedback = document.getElementById('fw-story-title-paste');
                          if (!feedback) return;
                          const top = Math.max(0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
                          const height = window.visualViewport?.height ?? window.innerHeight;
                          const dock = document.querySelector('.v2-bottom-nav');
                          const bottom = (dock?.getClientRects().length ? Math.min(height, dock.getBoundingClientRect().top) : height) - 8;
                          const input = field.getBoundingClientRect();
                          const notice = feedback.getBoundingClientRect();
                          if (notice.bottom - input.top <= bottom - top) {
                            const shift = input.top < top ? input.top - top : notice.bottom > bottom ? notice.bottom - bottom : 0;
                            if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                          } else if (notice.top < top || notice.bottom > bottom) {
                            feedback.scrollIntoView({ block: 'center', behavior: 'instant' });
                          }
                        });
                      }} />
                      <em id="fw-story-title-length">{form.storyTitle.length.toLocaleString()} / {STORY_TITLE_LIMIT.toLocaleString()} characters</em>
                      {storyTitlePasteBlocked && <span id="fw-story-title-paste" className="fw-form-error fw-field-error" role="status">Nothing was pasted. Story titles can be up to 200 characters.</span>}
                      {storyTitleTooLong && <span id="fw-story-title-overflow" className="fw-form-error fw-field-error" role="status">Your full title is still here. Shorten it to 200 characters before reviewing.</span>}
                      {blankText('storyTitle')}</label>
                    <label className="fw-field fw-field-wide">Synopsis <b>*</b><textarea {...blankProps('storyDescription')} dir="auto" className="text-start [unicode-bidi:plaintext]" required rows={5} aria-invalid={synopsisTooLong || blankField === 'storyDescription' || undefined} aria-describedby={['fw-synopsis-length', synopsisTooLong ? 'fw-synopsis-overflow' : '', blankField === 'storyDescription' ? 'fw-storyDescription-blank' : ''].filter(Boolean).join(' ')} value={form.storyDescription} onChange={event => {
                      const field = event.currentTarget;
                      const highlightLimit = !synopsisTooLong && field.value.length > synopsisLimit;
                      setField('storyDescription', field.value);
                      if (!highlightLimit) return;
                      revealFoundingFormFeedback(field, 'fw-synopsis-overflow');
                    }} /><em id="fw-synopsis-length">{form.storyDescription.length.toLocaleString()} / {synopsisLimit.toLocaleString()} characters</em>{synopsisTooLong && <span id="fw-synopsis-overflow" className="fw-form-error fw-field-error" role="status">Your full synopsis is still here. Shorten it to 1,000 characters before reviewing.</span>}{blankText('storyDescription')}</label>
                    <div className="fw-sample-group fw-field-wide">
                      <div><strong><Upload size={17} aria-hidden="true" /> First three chapters <b>*</b></strong><p>Upload one PDF, DOCX or TXT file under 5 MB. Clearly label each chapter. The file is private and used only to review this application.</p></div>
                      <label className="fw-field">Chapter file <b>*</b><input id="fw-chapter-file" className="scroll-mt-[112px]" ref={chapterFileInput} required={!chapterFile} type="file" accept=".pdf,.docx,.txt" aria-invalid={!!chapterFileError && !chapterFile || undefined} aria-describedby={chapterFileError ? 'fw-upload-error fw-upload-help' : 'fw-upload-help'} onInvalid={event => {
                        const field = event.currentTarget;
                        if (!field.validity.valueMissing || field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
                        event.preventDefault();
                        setChapterFileError(previous => previous || 'Choose your chapter file before reviewing the application.');
                        requestAnimationFrame(() => {
                          if (!field.isConnected || !field.validity.valueMissing) return;
                          field.focus({ preventScroll: true });
                          revealFoundingFormFeedback(field, 'fw-upload-error');
                        });
                      }} onChange={event => {
                        const file = event.currentTarget.files?.[0] ?? null;
                        const error = !file ? '' : file.size === 0 ? 'This chapter file is empty. Choose a file with your chapters.'
                          : file.size > 5 * 1024 * 1024 ? 'This chapter file is over 5 MB. Choose a smaller file.'
                            : file.name.length > 180 ? 'Use a filename of 180 characters or fewer. Rename the chapter file and choose it again.'
                              : !/\.(pdf|docx|txt)$/i.test(file.name) ? 'Choose a PDF, DOCX or TXT file.' : '';
                        if (error) {
                          const field = event.currentTarget;
                          field.value = '';
                          let restoredPicker = false;
                          if (chapterFile) {
                            try {
                              const priorSelection = new DataTransfer();
                              priorSelection.items.add(chapterFile);
                              field.files = priorSelection.files;
                              restoredPicker = field.files?.length === 1 && field.files[0].name === chapterFile.name;
                            } catch {
                              // Some browsers only accept a file from their native picker.
                            }
                          }
                          const errorMessage = chapterFile
                            ? `${error} ${restoredPicker ? 'Your previous file is still selected.' : 'Your prior file is still attached to this form and is listed below.'}`
                            : error;
                          setChapterFileError(errorMessage);
                          requestAnimationFrame(() => {
                            if (!field.isConnected || (document.activeElement !== field && document.activeElement !== document.body)) return;
                            const notice = document.getElementById('fw-upload-error');
                            if (!notice || notice.textContent !== errorMessage) return;
                            const input = field.getBoundingClientRect();
                            const message = notice.getBoundingClientRect();
                            const top = (document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 12;
                            const bottom = (window.visualViewport?.height ?? window.innerHeight) - (window.matchMedia('(max-width: 767px)').matches ? 68 : 16);
                            if (message.bottom - input.top <= bottom - top) {
                              const shift = input.top < top ? input.top - top : message.bottom > bottom ? message.bottom - bottom : 0;
                              if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                            } else if (message.top < top || message.bottom > bottom) {
                              notice.scrollIntoView({ block: 'center', behavior: 'instant' });
                            }
                          });
                          return;
                        }
                        setChapterFileError('');
                        setChapterFile(file);
                        changeChapterConfirmation(null);
                        if (file) revealFoundingFormFeedback(event.currentTarget, 'fw-upload-help', true);
                      }} /></label>
                      {chapterFileError && <p id="fw-upload-error" className="fw-form-error fw-field-error" role="alert">{chapterFileError}</p>}
                      <p id="fw-upload-help" role="status">{chapterFile ? <><bdi className="fw-upload-filename">{chapterFile.name}</bdi> · {chapterFileSizeLabel(chapterFile.size)} selected. Uploaded when you submit.</> : recovery.restored ? 'Your form is restored. Please choose your manuscript again; files are not saved in browser drafts.' : 'Choose one file containing at least three chapters.'}</p>
                      {chapterFile && <button type="button" className="fw-secondary-button w-fit" onClick={event => {
                        setChapterFile(null);
                        setChapterFileError('');
                        changeChapterConfirmation(null);
                        if (chapterFileInput.current) {
                          chapterFileInput.current.value = '';
                          if (event.detail === 0 && document.activeElement === event.currentTarget) {
                            const field = chapterFileInput.current;
                            field.focus({ preventScroll: true });
                            revealFoundingFormFeedback(field, 'fw-upload-help');
                          }
                        }
                      }}>Remove selected chapter file</button>}
                      <div className="fw-confirmations"><label><input id="fw-confirm-chapter-file" required type="checkbox" checked={chapterFileConfirmed} disabled={!chapterFile}
                        aria-invalid={chapterConfirmationMissing || undefined}
                        aria-describedby={!chapterFile ? 'fw-upload-help' : chapterConfirmationMissing ? 'fw-confirm-chapter-file-error' : undefined}
                        onInvalid={event => {
                          const field = event.currentTarget;
                          if (field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
                          event.preventDefault();
                          setChapterConfirmationMissing(true);
                          field.focus({ preventScroll: true });
                          revealFoundingFormFeedback(field, 'fw-confirm-chapter-file-error');
                        }}
                        onChange={event => changeChapterConfirmation(event.target.checked ? chapterFile : null)} /><span>{chapterFile ? 'I confirm that this file contains at least three chapters.' : 'Choose a file, then confirm it contains at least three chapters.'}</span></label>
                        {chapterConfirmationMissing && <p id="fw-confirm-chapter-file-error" className="fw-form-error fw-field-error" role="alert">Confirm that the selected file contains at least three chapters before reviewing.</p>}
                      </div>
                    </div>
                    <label className="fw-field fw-field-wide">Where do you currently publish? <small>Optional</small><input dir="auto" maxLength={300} placeholder="Platform, publication or website" value={form.existingPublishingPlatform} onChange={event => setField('existingPublishingPlatform', event.target.value)} /></label>
                    <label className="fw-field"><span id="fw-drafted-count-label">Chapters already drafted</span> <b aria-hidden="true">*</b><input aria-labelledby="fw-drafted-count-label" required type="number" aria-invalid={!!chapterCountRangeErrors.draftedChapterCount || undefined} aria-describedby={chapterCountRangeErrors.draftedChapterCount ? 'fw-drafted-count-range-error' : showChapterPlanError ? 'fw-count-range fw-planned-count-error' : 'fw-count-range'} onBlur={event => showChapterCountRange('draftedChapterCount', event.currentTarget)} min={3} max={10000} inputMode="numeric" value={form.draftedChapterCount} onChange={event => updateChapterCount('draftedChapterCount', event.currentTarget)} />{chapterCountRangeErrors.draftedChapterCount && <span id="fw-drafted-count-range-error" className="fw-form-error fw-field-error" role="status">{chapterCountRangeErrors.draftedChapterCount}</span>}</label>
                    <label className="fw-field"><span id="fw-planned-count-label">Estimated total chapters</span> <b aria-hidden="true">*</b><input aria-labelledby="fw-planned-count-label" id="fw-planned-count" required type="number" min={3} max={10000} inputMode="numeric" value={form.plannedChapterCount} aria-invalid={!!chapterCountRangeErrors.plannedChapterCount || showChapterPlanError || undefined} onBlur={event => showChapterCountRange('plannedChapterCount', event.currentTarget)} aria-describedby={chapterCountRangeErrors.plannedChapterCount ? 'fw-planned-count-range-error' : showChapterPlanError ? 'fw-count-range fw-planned-count-error' : 'fw-count-range'} onChange={event => updateChapterCount('plannedChapterCount', event.currentTarget)} />{chapterCountRangeErrors.plannedChapterCount && <span id="fw-planned-count-range-error" className="fw-form-error fw-field-error" role="status">{chapterCountRangeErrors.plannedChapterCount}</span>}{showChapterPlanError && <span id="fw-planned-count-error" className="fw-form-error fw-field-error" role={plannedChapterCountError ? "alert" : undefined}>Estimated total chapters must include the chapters you have already drafted.</span>}</label>
                    <p id="fw-count-range" className="fw-field-wide text-sm">Use a whole number from 3 to 10,000 in each chapter count.</p>
                    <label className="fw-field fw-field-wide"><span id="fw-timeframe-label">Expected time to complete the story</span> <b aria-hidden="true">*</b><select required value={form.expectedCompletionPeriod}
                      aria-labelledby="fw-timeframe-label" aria-invalid={timeframeMissing || undefined} aria-describedby={timeframeMissing ? 'fw-timeframe-required' : undefined}
                      onInvalid={event => {
                        const field = event.currentTarget;
                        if (!field.validity.valueMissing || field.form?.querySelector('input:invalid, select:invalid, textarea:invalid') !== field) return;
                        event.preventDefault();
                        setTimeframeMissing(true);
                        requestAnimationFrame(() => {
                          if (!field.isConnected || !field.validity.valueMissing) return;
                          field.focus({ preventScroll: true });
                          revealFoundingFormFeedback(field, 'fw-timeframe-required');
                        });
                      }}
                      onChange={event => { setTimeframeMissing(false); setField('expectedCompletionPeriod', event.target.value as FoundingWriterCompletionPeriod); }}><option value="">Choose a timeframe</option>{completionPeriods.map(period => <option value={period.value} key={period.value}>{period.label}</option>)}</select>
                      {timeframeMissing && <span id="fw-timeframe-required" className="fw-form-error fw-field-error" role="alert">Choose an expected timeframe before reviewing your application.</span>}
                    </label>
                  </div>
                </fieldset>

                <fieldset>
                  <legend>Confirmations</legend>
                  <div className="fw-confirmations">
                    {confirmations.map(([field, label]) => (
                      <React.Fragment key={field}><label className={form[field] ? 'is-checked' : ''}><input required type="checkbox" checked={form[field]} {...acknowledgementProps(field)} /><span>{label}</span></label>{acknowledgementWarning(field)}</React.Fragment>
                    ))}
                    <label className={form.termsConfirmed ? 'is-checked' : ''}><input required type="checkbox" checked={form.termsConfirmed} {...acknowledgementProps('termsConfirmed')} /><span>I agree to the WordWeft Terms of Service, Privacy Policy and Safety &amp; Content Rules.</span></label>
                    {acknowledgementWarning('termsConfirmed')}
                    <p id="fw-policy-new-tab" className="ml-7 text-sm">Policy links open in a new tab. Your application stays here.</p>
                    <nav aria-label="Application policies" aria-describedby="fw-policy-new-tab" className="ml-7 flex flex-wrap gap-x-4 gap-y-1">
                      {[['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy'], ['/safety', 'Safety & Content Rules']].map(([href, name]) => (
                        <a key={href} href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 rounded-sm text-xs font-semibold text-text-body focus-visible:outline focus-visible:outline-2 dark:text-dark-text-body">{name}<ArrowUpRight size={13} className="shrink-0" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a>
                      ))}
                    </nav>
                  </div>
                </fieldset>

                <div className="fw-honeypot" aria-hidden="true">
                  <label>Leave this field empty<input type="text" name="website_ref_hp" tabIndex={-1} autoComplete="new-password" value={form.website_ref_hp || ''} onChange={event => setField('website_ref_hp', event.target.value)} /></label>
                </div>

                <FormDraftNotice {...recovery} discardDetails={chapterFile ? <>This also detaches <bdi dir="auto">{chapterFile.name}</bdi> from the form. The file on your device won’t be deleted.</> : undefined}
                  switchDraftDetails={chapterFile ? <>Switching to the other tab’s draft will detach <bdi dir="auto">{chapterFile.name}</bdi>. If that file belongs with the other draft, choose it again after switching.</> : undefined} useStored={() => {
                  if (!recovery.useStored()) return false;
                  // The other tab's draft contains answers, never its local manuscript.
                  setChapterFile(null);
                  setChapterFileError('');
                  if (chapterFileInput.current) chapterFileInput.current.value = '';
                  changeChapterConfirmation(null);
                  setReviewing(false);
                  setChapterCountRangeErrors({draftedChapterCount: '', plannedChapterCount: ''});
                  setPlannedChapterCountError(false);
                  setStoryTitlePasteBlocked(false);
                  setFullNamePasteBlocked(false);
                  setPenNamePasteBlocked(false);
                  setProfileLinkInvalid(false);
                  setApplicantEmailChecked(false);
                  setApplicantEmailMissing(false);
                  setEmailPasteBlocked(false);
                  setTimeframeMissing(false);
                  setMissingAcknowledgement(null);
                  setGenreMissing(false);
                  setBlankField(null);
                }} onDiscard={() => {
                  recovery.discard();
                  setChapterFile(null);
                  changeChapterConfirmation(null);
                  setChapterFileError('');
                  if (chapterFileInput.current) chapterFileInput.current.value = '';
                  setChapterCountRangeErrors({draftedChapterCount: '', plannedChapterCount: ''});
                  setPlannedChapterCountError(false);
                  setStoryTitlePasteBlocked(false);
                  setFullNamePasteBlocked(false);
                  setPenNamePasteBlocked(false);
                  setProfileLinkInvalid(false);
                  setApplicantEmailChecked(false);
                  setApplicantEmailMissing(false);
                  setEmailPasteBlocked(false);
                  setTimeframeMissing(false);
                  setMissingAcknowledgement(null);
                  setGenreMissing(false);
                  setBlankField(null);
                }} guest={!currentUser} />
                {reviewing && <div className="ww-form-review">
                  <h3 id="fw-review-heading" ref={reviewHeading} tabIndex={-1} className="scroll-mt-[112px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Review your application</h3>
                  <dl><dt>Writer</dt><dd><bdi dir="auto">{form.fullName}</bdi>{form.penName && <> · <bdi dir="auto">{form.penName}</bdi></>}</dd><dt>Reply email</dt><dd>{form.email}</dd>
                    <dt>Country</dt><dd><bdi dir="auto">{form.country}</bdi></dd>
                    {form.instagramProfileUrl.trim() && <><dt>Public writing profile</dt><dd>{form.instagramProfileUrl}</dd></>}
                    {form.existingPublishingPlatform.trim() && <><dt>Current publishing platform</dt><dd><bdi dir="auto">{form.existingPublishingPlatform}</bdi></dd></>}
                    <dt>Story</dt><dd><bdi dir="auto">{form.storyTitle}</bdi> · <bdi dir="auto">{form.genre}</bdi></dd><dt>Synopsis</dt><dd dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{form.storyDescription}</dd><dt>Progress</dt><dd>{Number(form.draftedChapterCount).toLocaleString()} of {Number(form.plannedChapterCount).toLocaleString()} chapters drafted</dd><dt>Completion</dt><dd>{completionPeriods.find(period => period.value === form.expectedCompletionPeriod)?.label}</dd><dt>Manuscript</dt><dd>{chapterFile ? <><bdi>{chapterFile.name}</bdi> · {chapterFileSizeLabel(chapterFile.size)}</> : "No file selected"}</dd></dl>
                  <p>Your manuscript is private. Sending this application does not publish your story.</p>
                  <button type="button" className="fw-secondary-button" onClick={() => { setReviewing(false); requestAnimationFrame(() => {
                    applicantNameRef.current?.focus({ preventScroll: true });
                    applicantNameRef.current?.scrollIntoView({ block: 'center' });
                  }); }}>Edit application</button>
                </div>}


                {submitting ? (
                  <div ref={uploadProgressCard} tabIndex={-1} className="fw-upload-progress-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status" aria-label="Application upload progress" aria-live="polite">
                    <div className="fw-upload-progress-header">
                      <div className="fw-upload-progress-status"><span className="fw-upload-spinner" aria-hidden="true" /><span>{uploadPercent === 100 ? 'Recording your application…' : 'Uploading manuscript…'}</span></div>
                      {uploadPercent !== null && <span className="fw-upload-progress-percent" aria-hidden="true">{new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(uploadPercent / 100)}</span>}
                    </div>
                    <div className="fw-upload-track" role="progressbar" aria-label="Manuscript upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadPercent ?? undefined} aria-valuetext={uploadPercent === null ? 'Upload percentage not yet available' : undefined}>
                      {uploadPercent !== null && <div className="fw-upload-fill" style={{ width: `${uploadPercent}%` }} />}
                    </div>
                    <div className="fw-upload-progress-footer"><span className="fw-upload-filename"><bdi dir="auto">{chapterFile?.name}</bdi> {chapterFile?.size ? `(${chapterFileSizeLabel(chapterFile.size)})` : ''}</span><span>Please keep this page open until complete.</span></div>
                  </div>
                ) : (
                  <div className="fw-submit-row max-[260px]:grid-cols-[minmax(0,1fr)]">
                    <p>We use this information only to review and respond to your application.</p>
                    {error && <p id="fw-application-error" ref={submissionError} tabIndex={-1} className="fw-form-error [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="alert">{error}</p>}
                    <button id="fw-application-confirm" aria-describedby={error ? "fw-application-error" : undefined} className="fw-primary-button max-[260px]:!gap-1 max-[260px]:!px-2" type={reviewing ? 'button' : 'submit'} onClick={event => {
                      if (!reviewing || !event.currentTarget.form) return;
                      keyboardConfirmation.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
                      explicitConfirmation.current = true;
                      try { event.currentTarget.form.requestSubmit(); }
                      finally { explicitConfirmation.current = false; keyboardConfirmation.current = null; }
                    }}><span className="min-w-0 [overflow-wrap:anywhere]">{reviewing ? 'Confirm and send application' : 'Review application'}</span> <ArrowRight size={17} className="shrink-0 max-[260px]:hidden" aria-hidden="true" /></button>
                  </div>
                )}
                </fieldset>
              </form>
            )}
          </div>
        </section>

        <section className="fw-contact-section">
          <div className="fw-content-shell">
            <h2 id="founding-writers-questions" tabIndex={-1} className="scroll-mt-24 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Questions or writer referrals</h2>
            <p>Email us if you have a question or know another writer who may be interested. Suggestions about the platform are welcome.</p>
            <a className="block w-fit max-w-full min-h-[44px] content-center [overflow-wrap:anywhere]" href="mailto:wordweftstudio@gmail.com">wordweftstudio@gmail.com<span className="sr-only"> (Founding Writers questions)</span></a>
          </div>
        </section>
      </div>
      <Footer />
    </div>
  );
};
