import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Clock, RotateCcw, Trash2 } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import '../styles/quality.css';

export const FormDraftNotice: React.FC<{ restored: boolean; location: 'browser' | 'tab' | 'none'; dirty: boolean; onDiscard: () => void; guest?: boolean; conflict?: boolean; useStored?: () => boolean | void; keepCurrent?: () => void; notice?: string; discardDetails?: React.ReactNode; switchDraftDetails?: React.ReactNode }> = ({ restored, location, dirty, onDiscard, guest, conflict, useStored, keepCurrent, notice, discardDetails, switchDraftDetails }) => {
    const switchDraftHelp = useId();
    const [confirm, setConfirm] = useState(false);
    const [discarded, setDiscarded] = useState(false);
    const [otherDraftUnavailable, setOtherDraftUnavailable] = useState(false);
    const [resolvedDraft, setResolvedDraft] = useState<'stored' | 'current' | null>(null);
    const discardReceipt = useRef<HTMLParagraphElement>(null);
    const discardMessage = useRef<HTMLSpanElement>(null);
    const discardMessageId = useId();
    const status = useRef<HTMLSpanElement>(null);
    const statusMessage = useRef<HTMLSpanElement>(null);
    const statusMessageId = useId();
    const returnToStatus = useRef(false);
    useEffect(() => {
        if (!conflict && returnToStatus.current) {
            returnToStatus.current = false;
            const receipt = status.current;
            const message = statusMessage.current;
            if (document.activeElement === document.body && receipt && message) {
                receipt.focus({ preventScroll: true });
                revealPlanningFieldFeedback(message, statusMessageId, undefined, receipt);
            }
        }
    }, [conflict, dirty, statusMessageId]);
    const resolveConflict = (action: () => boolean | void, resolution: 'stored' | 'current') => (event: React.MouseEvent<HTMLButtonElement>) => {
        const trigger = event.currentTarget;
        returnToStatus.current = event.detail === 0 && document.activeElement === trigger;
        if (action() === false) {
            returnToStatus.current = false;
            setOtherDraftUnavailable(true);
            if (statusMessage.current && document.activeElement === trigger) {
                revealPlanningFieldFeedback(statusMessage.current, statusMessageId, undefined, trigger);
            }
            return;
        }
        setOtherDraftUnavailable(false);
        setResolvedDraft(resolution);
    };
    const pending = location === 'none' && !conflict;
    useEffect(() => {
        if (dirty && discarded) setDiscarded(false);
        else if (!dirty && discarded && document.activeElement === document.body) {
            const receipt = discardReceipt.current;
            const message = discardMessage.current;
            if (receipt && message) {
                receipt.focus({ preventScroll: true });
                // Reveal the words themselves: the padded card can be taller
                // than the gap between the fixed navigation bars.
                revealPlanningFieldFeedback(message, discardMessageId, undefined, receipt);
            }
        }
    }, [dirty, discarded, discardMessageId]);
    if (!dirty && !conflict) {
        if (discarded) return <p ref={discardReceipt} tabIndex={-1} className="ww-draft-notice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status"><span ref={discardMessage} id={discardMessageId}>{notice || 'Draft discarded from this browser. Published work is unchanged.'}</span></p>;
        return notice ? <p className="ww-draft-notice" role="status">{notice}</p> : null;
    }
    return <><div className="ww-draft-notice"><span>{pending ? <Clock size={17} /> : restored ? <RotateCcw size={17} /> : <Check size={17} />}<span ref={status} tabIndex={-1} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status"><span ref={statusMessage} id={statusMessageId}>{conflict ? otherDraftUnavailable ? 'The other tab’s draft is no longer available. Your current version is still here.' : 'Another tab changed this draft. Your version is kept separately.' : pending ? 'Your draft is not saved to this browser yet.' : resolvedDraft === 'stored' ? 'Using the other tab’s draft.' : resolvedDraft === 'current' ? 'Kept this tab’s draft.' : restored ? 'Your unsent draft is restored.' : 'Your draft is kept here.'}</span><small>{pending ? 'Keep this tab open until the browser saves it.' : location === 'tab' ? 'Browser storage is unavailable. Keep this tab open or copy your work before closing it.' : guest ? 'Kept in this browser tab. Nothing is submitted until you choose to send it.' : 'Saved on this browser, separate from your published work.'}</small>{conflict && useStored && keepCurrent && <>{switchDraftDetails && <small id={switchDraftHelp} className="[overflow-wrap:anywhere]">{switchDraftDetails}</small>}<span className="ww-draft-conflict-actions"><button type="button" aria-describedby={switchDraftDetails ? switchDraftHelp : undefined} onClick={resolveConflict(useStored, 'stored')}>Use the other tab’s version</button><button type="button" onClick={resolveConflict(keepCurrent, 'current')}>Keep this version</button></span></>}</span></span><button type="button" onClick={() => setConfirm(true)}><Trash2 size={15} />Discard draft</button></div>{confirm && <ConfirmDialog isOpen title="Discard this draft?" message={<>This removes the unsent form draft from this browser. Published work is unchanged.{discardDetails && <span className="mt-2 block">{discardDetails}</span>}</>} confirmLabel="Discard draft" onConfirm={() => { onDiscard(); setResolvedDraft(null); setDiscarded(true); setConfirm(false); }} onCancel={() => setConfirm(false)} />}</>;
};
