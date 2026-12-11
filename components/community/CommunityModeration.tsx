import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import * as api from '../../api/community';
import type { ModerationReport } from '../../types/community';
import { communityError } from '../../utils/community';
import { CommunityEmpty, CommunityLoading, CommunityModal } from './CommunityShared';

export const CommunityModeration = () => {
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [queueError, setQueueError] = useState('');
  const [decisionError, setDecisionError] = useState('');
  const [retry, setRetry] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstReport = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!retrying || loading) return;
    if (!queueError && document.activeElement === retryButton.current) (firstReport.current || heading.current)?.focus();
    setRetrying(false);
  }, [retrying, loading, queueError]);
  const [selection, setSelection] = useState<{ report: ModerationReport; resolution: 'DISMISS' | 'REMOVE' } | null>(null);
  const [reason, setReason] = useState('');
  const [reasonPasteWarning, setReasonPasteWarning] = useState(false);
  const reasonLimitId = useId();
  const reasonLabelId = useId();
  const decisionErrorId = useId();
  const reasonLimit = 1000;
  const [receipt, setReceipt] = useState<{ ticket: string; resolution: 'DISMISS' | 'REMOVE'; keyboard: boolean } | null>(null);
  const receiptRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!receipt?.keyboard) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) receiptRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [receipt]);
  const [pending, setPending] = useState(false);
  useEffect(() => { const controller = new AbortController(); setLoading(true); setQueueError(''); api.getReports(controller.signal).then(setReports).catch(err => { if (!controller.signal.aborted) setQueueError(communityError(err)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); }); return () => controller.abort(); }, [retry]);
  const closeDecision = () => { setSelection(null); setDecisionError(''); };
  const resolve = async (event: React.FormEvent) => {
    event.preventDefault(); if (!selection || !reason.trim() || pending) return; setPending(true); setDecisionError('');
    const keyboard = (event.nativeEvent as SubmitEvent).submitter?.matches(':focus-visible') ?? false;
    try { await api.resolveReport(selection.report.id, selection.resolution, reason.trim()); setReports(previous => previous.filter(report => report.id !== selection.report.id)); setReceipt({ ticket: selection.report.ticketNumber, resolution: selection.resolution, keyboard }); setSelection(null); } catch (err) { setDecisionError(communityError(err)); } finally { setPending(false); }
  };
  return <section className="community-moderation"><h2 ref={heading} tabIndex={-1}>Moderation desk</h2><p className="community-muted">Pending community reports · Reporter identities stay private.</p>
    {receipt && <p ref={receiptRef} role="status" tabIndex={-1} className="community-publish-audience focus-visible:outline focus-visible:outline-2">
      {receipt.resolution === 'DISMISS' ? 'Report dismissed:' : 'Reported content removed:'} <bdi>{receipt.ticket}</bdi>
    </p>}{loading ? <CommunityLoading /> : reports.map((report, index) => <article className="community-report" key={report.id}><small><bdi>{report.ticketNumber}</bdi> · {typeof report.category === 'string' && report.category.trim() ? report.category.replaceAll('_', ' ') : 'Category unavailable'} · {report.targetType === 'COMMUNITY_COMMENT' ? 'Reported comment' : 'Reported post'}</small><h3 ref={index === 0 ? firstReport : undefined} tabIndex={-1} dir="auto" className="text-start">{report.targetTitle}</h3>{Number.isFinite(Date.parse(report.createdAt)) && <p className="community-muted">Reported <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></p>}
    <p className="community-post-body text-start [unicode-bidi:plaintext] whitespace-pre-wrap">{report.description || 'No additional context supplied.'}</p><div className="community-dialog-actions">{typeof report.postId === 'string' && report.postId.trim()
      ? <a className="community-button" href={`/community/post/${encodeURIComponent(report.postId.trim())}${report.targetType === 'COMMUNITY_COMMENT' && typeof report.targetId === 'string' && report.targetId.trim() ? `#comment-${encodeURIComponent(report.targetId.trim())}` : ''}`}>View discussion</a>
      : <span className="community-muted">Discussion link unavailable</span>}<button className="community-button" onClick={() => { setReason(''); setReasonPasteWarning(false); setDecisionError(''); setSelection({ report, resolution: 'DISMISS' }); }}>Dismiss</button><button className="community-button" onClick={() => { setReason(''); setReasonPasteWarning(false); setDecisionError(''); setSelection({ report, resolution: 'REMOVE' }); }}>Remove content</button></div></article>)}{!loading && !reports.length && !queueError && <CommunityEmpty title="The queue is clear.">There are no pending community reports.</CommunityEmpty>}{(queueError || retrying) && !selection && <div className="community-error">
    {queueError && <p role="alert">{queueError}</p>}
    <button ref={retryButton} type="button" className="community-button" aria-disabled={retrying || undefined} aria-busy={retrying || undefined}
      onClick={() => { if (!retrying) { setRetrying(true); setLoading(true); setRetry(value => value + 1); } }}>
      {retrying ? 'Trying again…' : 'Try again'}
    </button>
  </div>}{selection && <CommunityModal title={selection.resolution === 'DISMISS' ? 'Dismiss report' : 'Remove reported content'} onClose={closeDecision} busy={pending}><form className="community-dialog-body" onSubmit={resolve}><p dir="auto" className="text-start [overflow-wrap:anywhere]">{selection.report.targetTitle}</p>
    <p className="community-muted">{selection.resolution === 'DISMISS' ? 'Dismiss this report without removing the content.' : 'Remove the reported content and resolve this report.'}</p><label className="community-field"><span id={reasonLabelId}>Resolution reason</span><textarea dir="auto" aria-labelledby={reasonLabelId} required maxLength={reasonLimit} readOnly={pending}
      aria-describedby={pending ? `${reasonLimitId} community-resolution-pending` : reasonLimitId} value={reason}
      onChange={event => { setReasonPasteWarning(false); setDecisionError(''); setReason(event.target.value); }}
      onPaste={event => {
        const { selectionStart, selectionEnd } = event.currentTarget;
        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
        if (reason.length - (selectionEnd - selectionStart) + text.length > reasonLimit) { event.preventDefault(); setReasonPasteWarning(true); }
      }} />
      <small id={reasonLimitId} role={reasonPasteWarning ? 'status' : undefined} className={reasonPasteWarning ? 'community-field-error' : 'community-muted'}>
        {reasonPasteWarning ? 'Nothing was pasted. The reason can have up to 1,000 characters.' : `${reason.length.toLocaleString()} of ${reasonLimit.toLocaleString()} characters`}
      </small></label>{pending && <p id="community-resolution-pending" className="community-muted" role="status">Sending this reason. You can edit it again if the decision fails.</p>}{decisionError && <p id={decisionErrorId} className="community-error" role="alert">{decisionError}</p>}<div className="community-dialog-actions"><button type="button" className="community-button" disabled={pending} onClick={closeDecision}>Cancel</button><button className="community-button primary" aria-describedby={decisionError ? decisionErrorId : pending ? 'community-resolution-pending' : undefined} disabled={!reason.trim()} aria-disabled={pending || undefined} aria-busy={pending || undefined}>{pending ? 'Resolving…' : 'Confirm resolution'}</button></div></form></CommunityModal>}</section>;
};
