import { decodeDisplayEntities } from '../../utils/storyDisplayTitle';
import { revealPlanningFieldFeedback } from '../../utils/planningTools';
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../../api/community';
import type { ModerationReport } from '../../types/community';
import { communityError } from '../../utils/community';
import { CommunityEmpty, CommunityLoading, CommunityModal, useCommunitySession } from './CommunityShared';
import { isCurrentHistoryTraversal } from '../../utils/navigation';
import { flushHistoryState, readHistoryState, updateHistoryState } from '../../utils/historyEntryState';
import { reportCategoryLabel } from '../ReportModal';

const reportTitle = (report: ModerationReport) => {
  const title = typeof report.targetTitle === 'string' ? decodeDisplayEntities(report.targetTitle).trim() : '';
  return title || 'Untitled reported item';
};
const reportTicket = (report: ModerationReport) =>
  typeof report.ticketNumber === 'string' ? report.ticketNumber.trim() : '';
const reportDiscussionHref = (report: ModerationReport) => {
  const explicitPost = typeof report.postId === 'string' ? report.postId.trim() : '';
  const target = typeof report.targetId === 'string' ? report.targetId.trim() : '';
  const post = explicitPost || (report.targetType === 'COMMUNITY_POST' ? target : '');
  return post ? `/community/post/${encodeURIComponent(post)}${report.targetType === 'COMMUNITY_COMMENT' && target ? `#comment-${encodeURIComponent(target)}` : ''}` : null;
};
const reportContext = (report: ModerationReport) => {
  const value = report.description;
  if (typeof value === 'string') return value.trim() ? value : 'No additional context supplied.';
  return value == null ? 'No additional context supplied.' : 'Report context unavailable.';
};
function ReportDate({ value }: { value: unknown }) {
  const source = typeof value === 'string' ? value.trim() : '';
  if (/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u.test(source)) {
    const month = new Date(`${source}-01T00:00:00Z`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', timeZone: 'UTC' });
    return <p className="community-muted">Reported <time dateTime={source}>{month}</time> · Day unavailable</p>;
  }
  const calendarDay = /^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/u.exec(source)?.[0];
  const midnight = calendarDay ? new Date(`${calendarDay}T00:00:00Z`) : null;
  const calendarValid = !midnight || (Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === calendarDay);
  const date = new Date(source);
  if (!calendarValid || /^\d+$/u.test(source) || !Number.isFinite(date.getTime())) {
    return <p className="community-muted">Report date unavailable</p>;
  }
  if (calendarDay && midnight && /^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/iu.test(source)) {
    return <p className="community-muted">Reported <time dateTime={calendarDay}>{midnight.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })}</time> · Time zone unavailable</p>;
  }
  const format: Intl.DateTimeFormatOptions = source === calendarDay
    ? { dateStyle: 'medium', timeZone: 'UTC' }
    : { dateStyle: 'medium', timeStyle: 'short' };
  return <p className="community-muted">Reported <time dateTime={source}>{date.toLocaleString(undefined, format)}</time></p>;
}

export const CommunityModeration = () => {
  const { user } = useCommunitySession();
  const viewerId = user?.id;
  const queue = useRef<HTMLElement>(null);
  const returnedReportNotice = useRef<HTMLParagraphElement>(null);
  const [returnedReportMissing, setReturnedReportMissing] = useState(false);
  const rememberDiscussion = (event: React.MouseEvent<HTMLAnchorElement>, reportId: string) => {
    if (!viewerId || event.detail !== 0 || event.button !== 0 || event.defaultPrevented
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || document.activeElement !== event.currentTarget) return;
    const entryId = readHistoryState().wordWeftEntryId;
    if (!entryId) return;
    setReturnedReportMissing(false);
    updateHistoryState({ wordWeftModerationReportReviewReturn: {
      entryId, viewerId, url: window.location.href, reportId, href: event.currentTarget.getAttribute('href'),
    } });
    flushHistoryState();
  };
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [partialQueue, setPartialQueue] = useState(false);
  const [loading, setLoading] = useState(true);
  const [queueError, setQueueError] = useState('');
  const [decisionError, setDecisionError] = useState('');
  const [retry, setRetry] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstReport = useRef<HTMLHeadingElement>(null);
  const recoverPartialFocus = useRef(false);
  useLayoutEffect(() => {
    if (!viewerId || loading || queueError || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const saved = state.wordWeftModerationReportReviewReturn;
    if (!saved?.entryId || saved.entryId !== state.wordWeftEntryId || saved.viewerId !== viewerId
        || saved.url !== window.location.href || typeof saved.reportId !== 'string' || typeof saved.href !== 'string') return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      updateHistoryState({ wordWeftModerationReportReviewReturn: undefined });
      if (active !== document.body && !active?.matches('h1')) return;
      const target = Array.from(queue.current?.querySelectorAll<HTMLAnchorElement>('a[data-report-review]') ?? [])
        .find(link => link.dataset.reportReview === saved.reportId && link.getAttribute('href') === saved.href);
      if (!target) {
        setReturnedReportMissing(true);
        return;
      }
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [viewerId, loading, queueError, reports]);
  useLayoutEffect(() => {
    const notice = returnedReportNotice.current;
    if (!returnedReportMissing || !notice) return;
    if (document.activeElement !== document.body && !document.activeElement?.matches('h1')) return;
    notice.focus({ preventScroll: true });
    notice.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [returnedReportMissing]);
  useLayoutEffect(() => {
    if (loading || !recoverPartialFocus.current) return;
    recoverPartialFocus.current = false;
    if (document.activeElement !== heading.current) return;
    const target = queueError ? retryButton.current : firstReport.current ?? heading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [loading, queueError]);
  useLayoutEffect(() => {
    if (!retrying || loading) return;
    if (!queueError && document.activeElement === retryButton.current) (firstReport.current || heading.current)?.focus();
    setRetrying(false);
  }, [retrying, loading, queueError]);
  const [selection, setSelection] = useState<{ report: ModerationReport; resolution: 'DISMISS' | 'REMOVE' } | null>(null);
  const [reason, setReason] = useState('');
  const [discardReason, setDiscardReason] = useState(false);
  const keepReasonButton = useRef<HTMLButtonElement>(null);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (discardReason) keepReasonButton.current?.focus();
  }, [discardReason]);
  const [reasonPasteWarning, setReasonPasteWarning] = useState(0);
  const reasonLimitId = useId();
  const reasonLabelId = useId();
  const decisionErrorId = useId();
  const reasonLimit = 1000;
  const [receipt, setReceipt] = useState<{ ticket: string; title: string; resolution: 'DISMISS' | 'REMOVE'; keyboard: boolean } | null>(null);
  const receiptRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!receipt?.keyboard) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) receiptRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [receipt]);
  const [pending, setPending] = useState(false);
  useEffect(() => { const controller = new AbortController(); setLoading(true); setQueueError(''); api.getReports(controller.signal).then(value => {
    if (controller.signal.aborted) return;
    if (!Array.isArray(value)) throw new Error("WordWeft couldn’t read the report queue.");
    const readable = value.filter(report => report && typeof report.id === 'string' && report.id.trim());
    setPartialQueue(readable.length !== value.length);
    setReports(readable);
  }).catch(err => { if (!controller.signal.aborted) setQueueError(communityError(err)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); }); return () => controller.abort(); }, [retry]);
  const closeDecision = () => { setSelection(null); setDecisionError(''); setDiscardReason(false); };
  const keepReason = () => {
    setDiscardReason(false);
    requestAnimationFrame(() => reasonField.current?.focus());
  };
  const requestCloseDecision = () => {
    if (pending) return;
    if (discardReason) keepReason();
    else if (reason.trim()) setDiscardReason(true);
    else closeDecision();
  };
  const resolve = async (event: React.FormEvent) => {
    event.preventDefault(); if (!selection || !reason.trim() || pending || discardReason) return; setPending(true); setDecisionError('');
    const keyboard = (event.nativeEvent as SubmitEvent).submitter?.matches(':focus-visible') ?? false;
    try { await api.resolveReport(selection.report.id, selection.resolution, reason.trim()); setReports(previous => previous.filter(report => report.id !== selection.report.id)); setReceipt({ ticket: reportTicket(selection.report), title: reportTitle(selection.report), resolution: selection.resolution, keyboard }); setSelection(null); } catch (err) { setDecisionError(communityError(err)); } finally { setPending(false); }
  };
  return <section ref={queue} className="community-moderation"><h2 ref={heading} tabIndex={-1}>Moderation desk</h2><p className="community-muted">Pending community reports · Reporter identities stay private.</p>
    {returnedReportMissing && <p ref={returnedReportNotice} role="status" tabIndex={-1} className="community-muted focus-visible:outline focus-visible:outline-2">The discussion link you opened isn’t in the queue shown now.</p>}
    {receipt && <p ref={receiptRef} role="status" tabIndex={-1} className="community-publish-audience focus-visible:outline focus-visible:outline-2">
      {receipt.resolution === 'DISMISS' ? 'Report dismissed:' : 'Reported content removed:'} <bdi dir="auto">{receipt.ticket || receipt.title}</bdi>{!receipt.ticket && <> · Report ticket unavailable</>}
    </p>}{loading ? <CommunityLoading /> : reports.map((report, index) => { const discussionHref = reportDiscussionHref(report); return <article className="community-report" key={report.id}><small className="[overflow-wrap:anywhere]"><bdi dir="auto">{reportTicket(report) || "Report ticket unavailable"}</bdi> · {reportCategoryLabel(report.category) ?? 'Category unavailable'} · {report.targetType === 'COMMUNITY_COMMENT' ? 'Reported comment' : report.targetType === 'COMMUNITY_POST' ? 'Reported post' : 'Report type unavailable'}</small><h3 ref={index === 0 ? firstReport : undefined} tabIndex={-1} dir="auto" className="text-start rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{reportTitle(report)}</h3><ReportDate value={report.createdAt} />
    <p className="community-post-body text-start [unicode-bidi:plaintext] whitespace-pre-wrap [overflow-wrap:anywhere]">{reportContext(report)}</p><div className="community-dialog-actions">{discussionHref
      ? <a className="community-button focus-visible:outline focus-visible:outline-2" href={discussionHref} data-report-review={report.id} onClick={event => rememberDiscussion(event, report.id)}>View discussion</a>
      : <span className="community-muted">Discussion link unavailable</span>}<button className="community-button" onClick={() => { setReason(''); setReasonPasteWarning(0); setDecisionError(''); setSelection({ report, resolution: 'DISMISS' }); }}>Dismiss</button><button className="community-button" disabled={report.targetType !== 'COMMUNITY_POST' && report.targetType !== 'COMMUNITY_COMMENT'} onClick={() => { setReason(''); setReasonPasteWarning(0); setDecisionError(''); setSelection({ report, resolution: 'REMOVE' }); }}>Remove content</button></div></article>; })}{partialQueue && !loading && !queueError && <div className="community-muted"><p role="status">Some reports couldn’t be shown. Refresh the queue to try again.</p><button type="button" className="community-button min-h-11" onClick={event => {
      recoverPartialFocus.current = event.detail === 0 && document.activeElement === event.currentTarget;
      if (recoverPartialFocus.current) heading.current?.focus({ preventScroll: true });
      setLoading(true);
      setRetry(value => value + 1);
    }}>Refresh report queue</button></div>}{!loading && !partialQueue && !reports.length && !queueError && <CommunityEmpty title="The queue is clear.">There are no pending community reports.</CommunityEmpty>}{(queueError || retrying) && !selection && <div className="community-error">
    {queueError && <p role="alert">{queueError}</p>}
    <button ref={retryButton} type="button" className="community-button" aria-disabled={retrying || undefined} aria-busy={retrying || undefined}
      onClick={() => { if (!retrying) { setRetrying(true); setLoading(true); setRetry(value => value + 1); } }}>
      {retrying ? 'Trying again…' : 'Try again'}
    </button>
  </div>}{selection && <CommunityModal title={selection.resolution === 'DISMISS' ? 'Dismiss report' : 'Remove reported content'} onClose={requestCloseDecision} busy={pending}>{discardReason && <div className="community-dialog-body">
    <p role="alert">Discard the reason you typed? Discarding it won’t send a moderation decision.</p>
    <div className="community-dialog-actions">
      <button ref={keepReasonButton} type="button" className="community-button min-h-11" onClick={keepReason}>Keep editing</button>
      <button type="button" className="community-button min-h-11" onClick={closeDecision}>Discard reason</button>
    </div>
  </div>}<form hidden={discardReason} className="community-dialog-body" onSubmit={resolve}><p dir="auto" className="text-start [overflow-wrap:anywhere]">{reportTitle(selection.report)}</p>
    <p className="community-muted [overflow-wrap:anywhere]">Report ticket: <bdi dir="auto">{reportTicket(selection.report) || 'Unavailable'}</bdi></p>
    <p className="community-muted">{selection.resolution === 'DISMISS' ? 'Dismiss this report without removing the content.' : 'Remove the reported content and resolve this report.'}</p><label className="community-field"><span id={reasonLabelId}>Resolution reason</span><textarea ref={reasonField} dir="auto" aria-labelledby={reasonLabelId} required maxLength={reasonLimit} readOnly={pending}
      aria-describedby={pending ? `${reasonLimitId} community-resolution-pending` : reasonLimitId} value={reason}
      aria-keyshortcuts={reasonPasteWarning > 0 ? 'Escape' : undefined}
      onChange={event => { setReasonPasteWarning(0); setDecisionError(''); setReason(event.target.value); }}
      onKeyDown={event => {
        if (!reasonPasteWarning || event.key !== 'Escape' || event.defaultPrevented || event.altKey || event.ctrlKey
          || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) setReasonPasteWarning(0);
      }}
      onPaste={event => {
        const field = event.currentTarget;
        const { selectionStart, selectionEnd } = field;
        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
        const excess = reason.length - (selectionEnd - selectionStart) + text.length - reasonLimit;
        if (excess > 0) {
          event.preventDefault();
          setReasonPasteWarning(excess);
          const pane = field.closest<HTMLElement>('.community-modal');
          if (pane) revealPlanningFieldFeedback(field, reasonLimitId, { element: pane, stickyStart: '.community-modal-header' });
        }
      }} />
      <small id={reasonLimitId} role={reasonPasteWarning ? 'status' : undefined} className={reasonPasteWarning ? 'community-field-error' : 'community-muted'}>
        {reasonPasteWarning ? `Nothing was pasted. Remove ${reasonPasteWarning.toLocaleString()} ${reasonPasteWarning === 1 ? "character" : "characters"} and try again. Press Escape to clear this warning without closing.` : `${reason.length.toLocaleString()} of ${reasonLimit.toLocaleString()} characters`}
      </small></label>{pending && <p id="community-resolution-pending" className="community-muted" role="status">Sending this reason. You can edit it again if the decision fails.</p>}{decisionError && <p id={decisionErrorId} className="community-error" role="alert">{decisionError}</p>}<div className="community-dialog-actions"><button type="button" className="community-button" disabled={pending} onClick={requestCloseDecision}>Cancel</button><button className="community-button primary" aria-describedby={decisionError ? decisionErrorId : pending ? 'community-resolution-pending' : undefined} disabled={!reason.trim()} aria-disabled={pending || undefined} aria-busy={pending || undefined}>{pending ? 'Resolving…' : 'Confirm resolution'}</button></div></form></CommunityModal>}</section>;
};
