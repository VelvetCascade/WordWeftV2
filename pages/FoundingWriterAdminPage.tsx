import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { flushHistoryState } from '../utils/historyEntryState';
import { navigatePath } from '../utils/navigation';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, RefreshCw, ShieldAlert } from 'lucide-react';
import { ApiError, downloadFoundingWriterChapters, getFoundingWriterApplications, updateFoundingWriterApplication } from '../api/client';
import type { FoundingWriterApplication, FoundingWriterApplicationStatus } from '../types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { closeDisclosureAndRevealSummary } from '../utils/disclosureFocus';
import '../styles/founding-writers.css';
import '../styles/support-v2.css';

const statusLabels: Record<FoundingWriterApplicationStatus, string> = {
  PENDING: 'Pending', ACCEPTED: 'Accepted', REJECTED: 'Rejected',
};

const completionLabels: Record<FoundingWriterApplication['expectedCompletionPeriod'], string> = {
  LESS_THAN_2_MONTHS: 'Less than 2 months',
  TWO_TO_FOUR_MONTHS: '2–4 months',
  FOUR_TO_SIX_MONTHS: '4–6 months',
  MORE_THAN_6_MONTHS: 'More than 6 months',
};

const confirmationFields = [
  ['ageConfirmed', 'Age requirement'],
  ['rightsConfirmed', 'Publication rights'],
  ['completionCommitted', 'Commitment to finish'],
  ['weeklyPublishingCommitted', 'Weekly publishing'],
  ['earningsDisclaimerConfirmed', 'Earnings disclaimer'],
  ['termsConfirmed', 'Terms and Privacy'],
  ['chaptersConfirmed', 'Minimum drafted chapters'],
] as const;

const submissionDate = (value: unknown) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/.test(text)) {
    return { date: new Date(`${text}-01T00:00:00Z`), dateTime: text, precision: "month" } as const;
  }
  const day = /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0];
  if (!day) return null;
  const calendar = new Date(day);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return null;
  if (day === text) return { date: calendar, dateTime: day, precision: "day" } as const;
  if (/^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/u.test(text)) {
    return { date: calendar, dateTime: day, precision: "zone-less" } as const;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(text)) return null;
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? { date, dateTime: date.toISOString(), precision: "instant" } as const : null;
};

const applicationStoryTitle = (title: unknown) =>
  (typeof title === 'string' ? title.trim() : '') || 'Story title unavailable';

const chapterTotalLabel = (total: unknown) => typeof total === "number" && Number.isSafeInteger(total) && total >= 0 ? total.toLocaleString() : "Not available";

const chapterFileSizeLabel = (size?: number) => {
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) return "File size unavailable";
  if (size < 1024) return `${size.toLocaleString()} ${size === 1 ? "byte" : "bytes"}`;
  if (size < 1024 * 1024) return `${(size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`;
  return `${(size / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: 2 })} MB`;
};

const ExternalLink: React.FC<{ href?: string; children: React.ReactNode }> = ({ href, children }) => href
  ? <a href={href} target="_blank" rel="noopener noreferrer">{children}<span className="sr-only"> (opens in a new tab)</span></a>
  : <>Not provided</>;

const ReviewCard: React.FC<{
  application: FoundingWriterApplication;
  onUpdated: (application: FoundingWriterApplication) => void;
  onDirty: (id: string, dirty: boolean) => void;
}> = ({ application, onUpdated, onDirty }) => {
  const [status, setStatus] = useState(application.status);
  const [notes, setNotes] = useState(application.adminNotes || '');
  const reviewNotesId = React.useId();
  const reviewNotesLimit = 3000;
  const [notesPasteWarning, setNotesPasteWarning] = useState(false);
  const lastConfirmed = useRef({ status: application.status, notes: application.adminNotes || '' });
  useEffect(() => {
    const previous = lastConfirmed.current;
    const latest = { status: application.status, notes: application.adminNotes || '' };
    lastConfirmed.current = latest;
    // Refresh clean fields normally, but don't overwrite an in-progress edit.
    setStatus(local => local === previous.status ? latest.status : local);
    setNotes(local => local === previous.notes ? latest.notes : local);
  }, [application.status, application.adminNotes]);
  const [savedVersion, setSavedVersion] = useState<{ status: FoundingWriterApplicationStatus; notes: string } | null>(null);
  const isDirty = status !== (savedVersion?.status ?? application.status) || notes !== (savedVersion?.notes ?? application.adminNotes ?? '');
  useEffect(() => {
    onDirty(application.id, isDirty);
    return () => onDirty(application.id, false);
  }, [application.id, isDirty, onDirty]);
  const [saving, setSaving] = useState(false);
  const [needsSaveCheck, setNeedsSaveCheck] = useState(false);
  const savingReview = useRef(false);
  const [message, setMessage] = useState('');
  React.useLayoutEffect(() => {
    if (!isDirty && !saving && !needsSaveCheck) {
      // A failure describes the draft we sent, not the confirmed values
      // after the reviewer has undone all of their edits.
      setMessage(current => current === 'Review saved.' ? current : '');
    }
  }, [isDirty, needsSaveCheck, saving]);
  const saveFeedback = useRef<HTMLParagraphElement>(null);
  const saveControl = useRef<HTMLButtonElement>(null);
  const saveStatusId = `${reviewNotesId}-save-status`;
  const saveErrorId = `${reviewNotesId}-save-error`;
  const hasSaveStatus = saving || message === 'Review saved.';
  React.useLayoutEffect(() => {
    const button = saveControl.current;
    if (hasSaveStatus && button) revealPlanningFieldFeedback(button, saveStatusId);
    if (!saving && message && message !== 'Review saved.' && button && !keyboardSaveTrigger.current) {
      revealPlanningFieldFeedback(button, saveErrorId);
    }
  }, [hasSaveStatus, message, saving, saveErrorId, saveStatusId]);
  const keyboardSaveTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (saving || !message || !keyboardSaveTrigger.current) return;
    const trigger = keyboardSaveTrigger.current;
    keyboardSaveTrigger.current = null;
    if (message === 'Review saved.' || document.activeElement !== trigger) return;
    if (needsSaveCheck) {
      revealPlanningFieldFeedback(trigger, saveErrorId);
      return;
    }
    const feedback = saveFeedback.current;
    feedback?.focus({ preventScroll: true });
    feedback?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [message, needsSaveCheck, saveErrorId, saving]);
  const clearSaveReceipt = () => setMessage(previous => previous === 'Review saved.' ? '' : previous);
  const [downloading, setDownloading] = useState(false);
  const downloadingFile = useRef(false);
  const [downloadError, setDownloadError] = useState('');
  const downloadButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (downloadError && document.activeElement === downloadButton.current) {
      downloadButton.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [downloadError]);
  const download = async () => {
    if (application.fileUploaded !== true || downloadingFile.current) return;
    downloadingFile.current = true;
    setDownloading(true);
    setDownloadError('');
    try { await downloadFoundingWriterChapters(application.id); }
    catch (error) { setDownloadError(error instanceof Error ? error.message : 'Download failed. Please try again.'); }
    finally { downloadingFile.current = false; setDownloading(false); }
  };

  const saveOrCheck = async () => {
    if (savingReview.current || (!isDirty && !needsSaveCheck)) return;
    savingReview.current = true;
    setSaving(true);
    setMessage('');
    try {
      let updated: FoundingWriterApplication;
      if (needsSaveCheck) {
        // A review may have moved into a different status after the write.
        // Read the existing review, rather than issuing the write again.
        const rows = await getFoundingWriterApplications();
        const matches = Array.isArray(rows) ? rows.filter(row => row?.id === application.id) : [];
        const match = matches.length === 1 ? matches[0] : undefined;
        if (!match || !Object.prototype.hasOwnProperty.call(statusLabels, match.status)
            || !('adminNotes' in match) || (match.adminNotes !== null && typeof match.adminNotes !== 'string')) {
          setMessage('WordWeft still couldn’t confirm what’s saved. Your edits are still here. Check the saved review again.');
          return;
        }
        updated = match;
        if (updated.status !== status || (updated.adminNotes || '').trim() !== notes.trim()) {
          setSavedVersion({ status: updated.status, notes: updated.adminNotes || '' });
          setMessage('The saved review differs from your edits. Compare the saved version below before choosing to save again.');
          setNeedsSaveCheck(false);
          return;
        }
      } else {
        updated = await updateFoundingWriterApplication(application.id, status, notes);
        if (!updated || updated.id !== application.id || updated.status !== status
            || (updated.adminNotes != null && typeof updated.adminNotes !== 'string')
            || (updated.adminNotes || '').trim() !== notes.trim()) {
          setNeedsSaveCheck(true);
          setMessage('WordWeft couldn’t confirm the save. Check the saved review before trying again.');
          return;
        }
      }
      setNeedsSaveCheck(false);
      setSavedVersion(null);
      onUpdated(updated);
      setStatus(updated.status);
      setNotes(updated.adminNotes || '');
      setMessage('Review saved.');
    } catch (error) {
      if (needsSaveCheck) {
        setMessage('WordWeft still couldn’t confirm what’s saved. Your edits are still here. Check the saved review again.');
      } else if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        setMessage('The review could not be saved. Please try again.');
      } else {
        setNeedsSaveCheck(true);
        setMessage('WordWeft couldn’t confirm the save. Check the saved review before trying again.');
      }
    } finally {
      savingReview.current = false;
      setSaving(false);
    }
  };

  const submittedAt = submissionDate(application.createdAt);
  const applicantEmail = typeof application.email === 'string' ? application.email.trim() : '';
  const estimate = Object.prototype.hasOwnProperty.call(completionLabels, application.expectedCompletionPeriod)
    ? completionLabels[application.expectedCompletionPeriod] : 'Completion estimate unavailable';
  return (
    <details className="fw-admin-card" onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open
        || (event.target instanceof HTMLElement && event.target.closest('select'))) return;
      event.preventDefault();
      event.stopPropagation();
      // Holding Escape must not close another layer after clearing a note warning.
      if (event.repeat) return;
      if (notesPasteWarning && event.target instanceof HTMLTextAreaElement) {
        setNotesPasteWarning(false);
        return;
      }
      closeDisclosureAndRevealSummary(event.currentTarget);
    }}>
      <summary>
        <div>
          <span className="fw-eyebrow">{application.genre} · {submittedAt ? <>Submitted <time dateTime={submittedAt.dateTime}>{new Intl.DateTimeFormat(undefined, submittedAt.precision === "month"
            ? { year: "numeric", month: "long", timeZone: "UTC" }
            : submittedAt.precision !== "instant" ? { dateStyle: "medium", timeZone: "UTC" }
            : { dateStyle: "medium", timeStyle: "short" }).format(submittedAt.date)}</time>{submittedAt.precision === "month" ? <> · Day and time not recorded</> : submittedAt.precision === "day" ? <> · Time not recorded</> : submittedAt.precision === "zone-less" ? <> · Time zone not recorded</> : null}</> : "Submission date unavailable"}</span>
          <h2 id={`${reviewNotesId}-story`} dir="auto" className="[overflow-wrap:anywhere]">{applicationStoryTitle(application.storyTitle)}</h2>
          <p><bdi dir="auto">{application.fullName}</bdi>{application.penName ? <> · writing as <bdi dir="auto">{application.penName}</bdi></> : null}{applicantEmail && <> · <bdi dir="ltr">{applicantEmail}</bdi></>}</p>
        </div>
        <span className={`fw-admin-status ${application.status.toLowerCase()}`}>{statusLabels[application.status]}</span>
        <ChevronDown className="fw-admin-expand" size={18} aria-hidden="true" />
      </summary>
      <div className="fw-admin-body">
        <dl className="fw-admin-details">
          <div className="fw-admin-detail fw-admin-detail-wide"><dt>Uploaded chapters</dt><dd>{application.fileUploaded === true ? <><p id={`${reviewNotesId}-file`}><bdi dir="auto">{application.chapterFileName?.trim() || 'Chapter file name unavailable'}</bdi> · {chapterFileSizeLabel(application.chapterFileSize)}</p><button ref={downloadButton} className="fw-secondary-button scroll-mt-[96px] aria-disabled:cursor-wait aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2" type="button" aria-disabled={downloading || undefined} aria-busy={downloading || undefined} aria-describedby={`${reviewNotesId}-file`} onClick={download}>{downloading ? 'Downloading…' : 'Download chapter file'}</button>{downloadError && <p className="fw-form-error" role="alert">{downloadError}</p>}<p>Open the downloaded file to review it and verify that it contains at least three chapters.</p></> : application.fileUploaded === false
            ? application.chapterFileName?.trim() ? 'Chapter file upload is pending.' : 'No chapter file is recorded.'
            : 'Chapter file upload status unavailable.'}</dd></div>
          <div className="fw-admin-detail"><dt>Applicant</dt><dd><bdi dir="auto">{application.fullName}</bdi></dd></div>
          <div className="fw-admin-detail"><dt>Pen name</dt><dd><bdi dir="auto">{application.penName || 'Not provided'}</bdi></dd></div>
          <div className="fw-admin-detail"><dt>Country</dt><dd><bdi dir="auto">{application.country}</bdi></dd></div>
          <div className="fw-admin-detail"><dt>Email</dt><dd>{applicantEmail ? <a href={`mailto:${applicantEmail}`}><bdi dir="ltr">{applicantEmail}</bdi></a> : "Email address unavailable"}</dd></div>
          <div className="fw-admin-detail"><dt>Public profile</dt><dd><ExternalLink href={application.instagramProfileUrl}>{application.instagramProfileUrl || 'Not provided'}</ExternalLink></dd></div>
          <div className="fw-admin-detail"><dt>Currently publishes</dt><dd><bdi dir="auto">{application.existingPublishingPlatform || 'Not provided'}</bdi></dd></div>
          <div className="fw-admin-detail"><dt>Genre</dt><dd><bdi dir="auto">{application.genre}</bdi></dd></div>
          <div className="fw-admin-detail"><dt>Drafted chapters</dt><dd>{chapterTotalLabel(application.draftedChapterCount)}</dd></div>
          <div className="fw-admin-detail"><dt>Planned chapters</dt><dd>{chapterTotalLabel(application.plannedChapterCount)}</dd></div>
          <div className="fw-admin-detail"><dt>Expected completion</dt><dd>{estimate}</dd></div>
          <div className="fw-admin-detail"><dt>Writing sample link</dt><dd><ExternalLink href={application.writingSampleUrl}>{application.writingSampleUrl || 'Not provided'}</ExternalLink></dd></div>
          <div className="fw-admin-detail fw-admin-detail-wide"><dt>Confirmations</dt><dd><ul role="list" className="m-0 grid list-none gap-x-4 gap-y-1 p-0 sm:grid-cols-2">
            {confirmationFields.map(([field, label]) => <li key={field}>{label}: <strong>{application[field] === true ? 'Confirmed' : application[field] === false ? 'Not confirmed' : 'Not recorded'}</strong></li>)}
          </ul></dd></div>
          <div className="fw-admin-detail fw-admin-detail-wide"><dt>Story description</dt><dd dir="auto" className="[unicode-bidi:plaintext]">{application.storyDescription}</dd></div>
          <div className="fw-admin-detail fw-admin-detail-wide"><dt>Pasted writing sample</dt><dd dir="auto" className="[unicode-bidi:plaintext]">{application.pastedWritingSample || 'Not provided'}</dd></div>
        </dl>
        <div className="fw-admin-review">
          <label className="fw-field">Application status<select aria-describedby={`${reviewNotesId}-story`} disabled={saving} value={status} onChange={event => { setStatus(event.target.value as FoundingWriterApplicationStatus); clearSaveReceipt(); }}>{Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
          <label className="fw-field">Admin notes <small>Private</small><textarea dir="auto" className="[unicode-bidi:plaintext]" readOnly={saving} maxLength={reviewNotesLimit} value={notes}
              aria-describedby={notesPasteWarning ? `${reviewNotesId}-count ${reviewNotesId}-paste` : `${reviewNotesId}-count`}
              onChange={event => { setNotes(event.target.value); setNotesPasteWarning(false); clearSaveReceipt(); }}
              onPaste={event => {
                if (saving) return;
                const field = event.currentTarget;
                const pasted = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
                const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
                const exceeds = field.value.length - selected + pasted.length > reviewNotesLimit;
                setNotesPasteWarning(exceeds);
                if (!exceeds) return;
                event.preventDefault();
                requestAnimationFrame(() => {
                  if (!field.isConnected || document.activeElement !== field) return;
                  const notice = document.getElementById(`${reviewNotesId}-paste`);
                  if (!notice) return;
                  const viewport = window.visualViewport;
                  const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
                  const visibleBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
                  const dock = document.querySelector('.v2-bottom-nav');
                  const bottom = (dock?.getClientRects().length ? Math.min(visibleBottom, dock.getBoundingClientRect().top) : visibleBottom) - 8;
                  const fieldTop = field.getBoundingClientRect().top;
                  const noticeBottom = notice.getBoundingClientRect().bottom;
                  if (noticeBottom - fieldTop <= bottom - top) {
                    const shift = fieldTop < top ? fieldTop - top : Math.max(0, noticeBottom - bottom);
                    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
                  } else if (notice.getBoundingClientRect().top < top || noticeBottom > bottom) {
                    notice.scrollIntoView({ block: 'center', behavior: 'instant' });
                  }
                });
              }} /></label>
          <p id={`${reviewNotesId}-count`} className="text-xs">{notes.length.toLocaleString()} of {reviewNotesLimit.toLocaleString()} characters</p>
          {notesPasteWarning && <p id={`${reviewNotesId}-paste`} role="status" className="text-sm text-danger dark:text-red-300">Nothing was pasted. Shorten the text or make room in your notes first.</p>}
          <button ref={saveControl} className="fw-primary-button aria-disabled:cursor-not-allowed aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2" type="button" aria-disabled={saving || (!isDirty && !needsSaveCheck) || undefined} aria-busy={saving || undefined} aria-describedby={`${reviewNotesId}-story${hasSaveStatus ? ` ${saveStatusId}` : needsSaveCheck && message ? ` ${saveErrorId}` : !isDirty && !needsSaveCheck ? ` ${reviewNotesId}-unchanged` : ""}`} onClick={event => {
          if (savingReview.current || (!isDirty && !needsSaveCheck)) return;
          keyboardSaveTrigger.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
          void saveOrCheck();
        }}>{saving ? needsSaveCheck ? 'Checking…' : 'Saving…' : needsSaveCheck ? 'Check saved review' : 'Save review'} {!saving && <Check size={17} />}</button>
        </div>
        {isDirty && !saving && <p className="mt-2 text-sm text-text-body dark:text-dark-text-body">Unsaved review changes</p>}
        {!isDirty && !needsSaveCheck && !hasSaveStatus && <p id={`${reviewNotesId}-unchanged`} className="mt-2 text-sm text-text-body dark:text-dark-text-body">No review changes to save.</p>}
        {saving && <p id={saveStatusId} role="status" className="text-sm text-text-body dark:text-dark-text-body">{needsSaveCheck ? 'Checking the saved review without changing it.' : 'Saving this decision and its notes. You can edit them again if saving fails.'}</p>}
        {message && <p id={message === 'Review saved.' ? saveStatusId : saveErrorId} ref={saveFeedback} tabIndex={message === 'Review saved.' ? undefined : -1} className={message === 'Review saved.' ? 'fw-admin-save-success' : 'fw-form-error rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'} role={message === "Review saved." ? "status" : "alert"}>{message}</p>}
        {savedVersion && <div className="mt-2 rounded-md border border-current p-3 [overflow-wrap:anywhere]">
          <p><strong>Saved decision:</strong> {statusLabels[savedVersion.status]}</p>
          <p className="mb-1"><strong>Saved private notes:</strong></p>
          <p dir="auto" className="whitespace-pre-wrap [unicode-bidi:plaintext]">{savedVersion.notes || 'No notes saved.'}</p>
        </div>}
      </div>
    </details>
  );
};

export const FoundingWriterAdminPage: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [filter, setFilter] = useState<'ALL' | FoundingWriterApplicationStatus>(() => {
    const status = new URLSearchParams(window.location.search).get('status');
    return status === 'PENDING' || status === 'ACCEPTED' || status === 'REJECTED' ? status : 'ALL';
  });
  const [requestedChange, setRequestedChange] = useState<{ kind: 'filter'; value: typeof filter } | { kind: 'refresh' } | { kind: 'leave' } | null>(null);
  const dirtyReviews = useRef(new Set<string>());
  const onDirty = useCallback((id: string, dirty: boolean) => {
    if (dirty) dirtyReviews.current.add(id);
    else dirtyReviews.current.delete(id);
  }, []);
  const [applications, setApplications] = useState<FoundingWriterApplication[]>([]);
  const [partialApplications, setPartialApplications] = useState(false);
  const [loadedFilter, setLoadedFilter] = useState<typeof filter | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const refreshPending = useRef(false);
  const [refreshingFromHeader, setRefreshingFromHeader] = useState(false);
  const [retryingList, setRetryingList] = useState(false);
  const focusAfterRetry = useRef(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const refreshFocusOrigin = useRef<HTMLButtonElement | null>(null);
  const listErrorId = React.useId();
  React.useLayoutEffect(() => {
    const retry = retryButton.current;
    if (retryingList && retry) revealPlanningFieldFeedback(retry, listErrorId);
  }, [listErrorId, retryingList]);
  React.useLayoutEffect(() => {
    if (loading || refreshingFromHeader || !refreshFocusOrigin.current) return;
    const origin = refreshFocusOrigin.current;
    refreshFocusOrigin.current = null;
    if (!error || document.activeElement !== origin) return;
    const retry = retryButton.current;
    retry?.focus({ preventScroll: true });
    if (retry) revealPlanningFieldFeedback(retry, listErrorId);
  }, [error, listErrorId, loading, refreshingFromHeader]);
  const applicationCount = useRef<HTMLParagraphElement>(null);
  const emptyHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (loading || !focusAfterRetry.current) return;
    focusAfterRetry.current = false;
    if (document.activeElement !== document.body) return;
    const target = error ? retryButton.current : applicationCount.current ?? emptyHeading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [loading, error]);
  const keyboardReviewResults = useRef<FoundingWriterApplicationStatus | null>(null);
  useEffect(() => {
    if (loading || keyboardReviewResults.current !== filter || (!error && loadedFilter !== filter)) return;
    keyboardReviewResults.current = null;
    if (document.activeElement !== document.body) return;
    const target = error ? retryButton.current : applicationCount.current ?? emptyHeading.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const bounds = target.getBoundingClientRect();
    if (bounds.top < 90 || bounds.bottom > window.innerHeight - 68) {
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [filter, loadedFilter, loading, error]);
  const [movedReview, setMovedReview] = useState<Pick<FoundingWriterApplication, 'storyTitle' | 'status'> | null>(null);
  const applyFilter = (value: typeof filter) => {
    setFilter(value);
    setMovedReview(null);
    const url = new URL(window.location.href);
    if (value === 'ALL') url.searchParams.delete('status');
    else url.searchParams.set('status', value);
    // Keep reload and copied links consistent without remounting this dashboard.
    flushHistoryState();
    try { window.history.replaceState(window.history.state, '', url); }
    catch { /* The chosen filter still applies if history updates are unavailable. */ }
  };
  const refreshApplications = () => {
    if (loading || refreshPending.current) return;
    refreshPending.current = true;
    setRefreshingFromHeader(true);
    setReload(value => value + 1);
  };
  const chooseRefresh = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (loading || refreshPending.current) return;
    if (dirtyReviews.current.size > 0) setRequestedChange({ kind: 'refresh' });
    else {
      refreshFocusOrigin.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
      refreshApplications();
    }
  };
  const chooseFilter = (value: typeof filter) => {
    if (value === filter) return;
    if (dirtyReviews.current.size > 0) setRequestedChange({ kind: 'filter', value });
    else applyFilter(value);
  };
  const currentFilter = useRef(filter);
  currentFilter.current = filter;
  const movedReviewRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const receipt = movedReviewRef.current;
    if (!movedReview || !receipt || document.activeElement !== document.body) return;
    receipt.focus({ preventScroll: true });
    receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [movedReview]);
  const onUpdated = (updated: FoundingWriterApplication) => {
    if (currentFilter.current !== filter) return;
    setApplications(current => current.map(item => item.id === updated.id ? updated : item).filter(item => filter === 'ALL' || item.status === filter));
    if (filter !== 'ALL' && filter !== updated.status) setMovedReview({ storyTitle: updated.storyTitle, status: updated.status });
  };

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setLoading(true);
    setError('');
    setPartialApplications(false);
    getFoundingWriterApplications(filter === 'ALL' ? undefined : filter)
      .then(result => {
        if (!active) return;
        if (!Array.isArray(result)) throw new Error('The application list was incomplete.');
        const idCounts = new Map<string, number>();
        for (const entry of result) {
          const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
          if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
        }
        // A review must not target an ID associated with two visible records.
        const usable = result.filter(entry => entry && typeof entry.id === 'string' && idCounts.get(entry.id.trim()) === 1 &&
          typeof entry.status === 'string' && Object.prototype.hasOwnProperty.call(statusLabels, entry.status) &&
          (filter === 'ALL' || entry.status === filter));
        if (result.length && !usable.length) throw new Error('The application list was incomplete.');
        setPartialApplications(usable.length < result.length);
        setApplications(usable);
        setLoadedFilter(filter);
      })
      .catch(reason => {
        if (!active) return;
        if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
          setApplications([]);
          setLoadedFilter(null);
        }
        setError('The application list could not be loaded. Please try again.');
      })
      .finally(() => { if (active) { refreshPending.current = false; setRefreshingFromHeader(false); setRetryingList(false); setLoading(false); } });
    return () => { active = false; };
  }, [filter, isAdmin, reload]);

  if (!isAdmin) {
    return <section className="fw-admin-page wv-support" aria-labelledby="founding-review-access-title">
      <div className="fw-shell fw-admin-message fw-admin-access-notice">
        <ShieldAlert size={34} aria-hidden="true" />
        <h1 id="founding-review-access-title" className="mb-3 text-2xl font-semibold">Administrator access required</h1>
        <p>This review desk is only available to WordWeft administrators.</p>
        <a href="/category" className="fw-secondary-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Browse stories</a>
      </div>
    </section>;
  }

  return (
    <section className="fw-admin-page wv-support">
      <div className="fw-shell">
        <a href="/admin" className="fw-secondary-button mb-4 max-w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={event => {
          if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (dirtyReviews.current.size > 0) {
            event.preventDefault();
            setRequestedChange({ kind: 'leave' });
          }
        }}><ArrowLeft size={16} aria-hidden="true" />Back to admin workspace</a>
        <header className="fw-admin-header">
          <div><p className="fw-eyebrow">WordWeft administration</p><h1>Founding Writer applications</h1><p>Review each story proposal, keep private notes and move the application to Pending, Accepted or Rejected.</p></div>
          <button className="fw-secondary-button aria-disabled:cursor-wait aria-disabled:opacity-70 focus-visible:outline focus-visible:outline-2" type="button" aria-disabled={loading || refreshingFromHeader || undefined} aria-busy={loading || refreshingFromHeader || undefined} onClick={chooseRefresh}><RefreshCw size={16} aria-hidden="true" /> {refreshingFromHeader ? 'Refreshing…' : 'Refresh'}</button>
        </header>
        <nav className="fw-admin-filters" aria-label="Filter applications by status">
          {(['ALL', 'PENDING', 'ACCEPTED', 'REJECTED'] as const).map(value => <button type="button" className={filter === value ? 'active' : ''} aria-pressed={filter === value} onClick={() => chooseFilter(value)} key={value}>{value === 'ALL' ? 'All applications' : statusLabels[value]}</button>)}
        </nav>
        {movedReview && <div className="fw-admin-message mb-4 rounded-lg">
          <p ref={movedReviewRef} tabIndex={-1} role="status" className="rounded-sm font-semibold [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Review saved. Application is now {statusLabels[movedReview.status].toLowerCase()}.</p>
          <p className="[overflow-wrap:anywhere]">Story: <bdi dir="auto">{applicationStoryTitle(movedReview.storyTitle)}</bdi></p>
          <button type="button" className="fw-secondary-button" onClick={event => {
            if (event.detail === 0 && document.activeElement === event.currentTarget && dirtyReviews.current.size === 0) {
              keyboardReviewResults.current = movedReview.status;
            }
            chooseFilter(movedReview.status);
          }}>View {statusLabels[movedReview.status].toLowerCase()} applications</button>
        </div>}
        {loading && !retryingList && <div className="fw-admin-message" role="status">Loading applications…</div>}
        {(error || retryingList) && <div className="fw-admin-message" role={retryingList ? undefined : 'alert'}>
          <p id={listErrorId} role={retryingList ? 'status' : undefined}>{retryingList ? 'Trying to load the application list again.' : error}</p>
          <button ref={retryButton} aria-describedby={listErrorId} className="fw-secondary-button scroll-mt-[112px] aria-disabled:cursor-wait aria-disabled:opacity-70" type="button"
            aria-disabled={retryingList || undefined} aria-busy={retryingList || undefined} onClick={event => {
              if (refreshPending.current) return;
              refreshPending.current = true;
              focusAfterRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
              setRetryingList(true);
              setReload(value => value + 1);
            }}>{retryingList ? 'Trying again…' : 'Try again'}</button>
        </div>}
        {!loading && !error && partialApplications && applications.length > 0 && <p role="status">Some applications couldn’t be shown for this filter. You can refresh to try again.</p>}
        {!loading && !error && loadedFilter === filter && applications.length > 0 && <p ref={applicationCount} tabIndex={-1} className="scroll-mt-[112px] focus-visible:outline focus-visible:outline-2" role="status">{applications.length.toLocaleString()} {applications.length === 1 ? "application" : "applications"} shown</p>}
        {!loading && !error && applications.length === 0 && <div className="fw-admin-message fw-admin-empty"><h2 ref={emptyHeading} tabIndex={-1} className="scroll-mt-[112px] focus-visible:outline focus-visible:outline-2">{partialApplications ? 'Couldn’t confirm the remaining applications' : 'No applications here yet'}</h2>
          {partialApplications ? <><p>Some applications couldn’t be shown. Refresh to check this filter again.</p><button type="button" className="fw-secondary-button min-h-11 focus-visible:outline focus-visible:outline-2" onClick={event => {
            if (loading || refreshPending.current) return;
            focusAfterRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
            chooseRefresh(event);
          }}>Refresh this filter</button></> : <p>{filter === 'ALL' ? 'Submitted applications will appear here.' : `There are no ${statusLabels[filter].toLowerCase()} applications.`}</p>}</div>}
        {loadedFilter === filter && <div style={{ display: loading || error ? 'none' : undefined }}>
          <div className="fw-admin-list">{applications.map(application => <ReviewCard key={application.id} application={application} onUpdated={onUpdated} onDirty={onDirty} />)}</div>
        </div>}
        <ConfirmDialog isOpen={requestedChange !== null}
          title={requestedChange?.kind === 'refresh' ? 'Refresh with unsaved review edits?'
            : requestedChange?.kind === 'leave' ? 'Leave with unsaved review edits?' : 'Discard unsaved review edits?'}
          message={requestedChange?.kind === 'refresh'
            ? 'If a review is no longer in this list after refreshing, its unsaved edits will be lost. Keep editing if you want to save first.'
            : requestedChange?.kind === 'leave' ? 'Returning to the admin workspace will discard unsaved review notes and status selections. Keep editing if you want to save first.'
            : `Changing the filter will discard unsaved notes and status selections in this list. ${dirtyReviews.current.size.toLocaleString()} ${dirtyReviews.current.size === 1 ? "review has" : "reviews have"} unsaved changes. Save a review first if you want to keep those changes.`}
          cancelLabel="Keep editing" confirmLabel={requestedChange?.kind === 'refresh' ? 'Refresh anyway' : requestedChange?.kind === 'leave' ? 'Discard and leave' : 'Discard and switch'} tone={requestedChange?.kind === 'refresh' ? 'primary' : 'warning'}
          onCancel={() => setRequestedChange(null)} onConfirm={() => {
            if (requestedChange?.kind === 'filter') applyFilter(requestedChange.value);
            else if (requestedChange?.kind === 'refresh') refreshApplications();
            else if (requestedChange?.kind === 'leave') navigatePath('/admin');
            setRequestedChange(null);
          }} />
      </div>
    </section>
  );
};
