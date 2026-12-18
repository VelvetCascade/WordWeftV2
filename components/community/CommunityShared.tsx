import { useDialog } from '../../hooks/useDialog';
import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, MessageCircle, BadgeCheck } from 'lucide-react';
import type { User } from '../../types';
import type { Page } from '../../App';
import type { AuthorSummary } from '../../types/community';
import { knownCommunityBadges } from '../../utils/community';
import { manuscriptPlainText } from '../../utils/manuscriptText';
import { ResilientImage } from '../ResilientImage';
import '../../styles/community.css';

export const CommunityModal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; busy?: boolean; focusHeading?: boolean }> = ({ title, onClose, children, busy = false, focusHeading = false }) => {
  const titleId = useId();
  const panel = useDialog(true, onClose, !busy);
  return createPortal(<div className="community-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={panel} tabIndex={-1} className="community-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header className="community-modal-header"><h2 id={titleId} tabIndex={focusHeading ? -1 : undefined} data-dialog-focus={focusHeading || undefined} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{title}</h2><button type="button" className="community-icon-button" disabled={busy} onClick={onClose} aria-label="Close dialog"><X size={20} /></button></header>
      {children}
    </div>
  </div>, document.body);
};
const SessionContext = createContext<{ user: User | null; requireAuth: () => boolean; requireAuthWithReturn: (remember: () => Page | void, onDismiss?: () => void) => boolean }>({ user: null, requireAuth: () => false, requireAuthWithReturn: () => false });
export const useCommunitySession = () => useContext(SessionContext);
export const CommunitySession: React.FC<{ user: User | null; onSignIn: (destination?: Page) => void; children: React.ReactNode }> = ({ user, onSignIn, children }) => {
  const [signInOpen, setSignInOpen] = useState(false);
  const afterConfirmation = useRef<(() => Page | void) | undefined>(undefined);
  const afterDismissal = useRef<(() => void) | undefined>(undefined);
  const openSignIn = (remember?: () => Page | void, onDismiss?: () => void) => {
    if (user) return true;
    afterConfirmation.current = remember;
    afterDismissal.current = onDismiss;
    setSignInOpen(true);
    return false;
  };
  const clearSignIn = () => {
    afterConfirmation.current = undefined;
    afterDismissal.current = undefined;
    setSignInOpen(false);
  };
  const closeSignIn = () => {
    const dismiss = afterDismissal.current;
    clearSignIn();
    dismiss?.();
  };
  return <SessionContext.Provider value={{ user, requireAuth: () => openSignIn(), requireAuthWithReturn: openSignIn }}>
    {children}
    {signInOpen && <CommunityModal title="A good story starts a conversation." onClose={closeSignIn}><div className="community-dialog-body ww-community-signin-prompt"><p>Sign in to join circles, share your writing, and talk with the people behind your next favorite story.</p><div className="community-dialog-actions"><button className="community-button" onClick={closeSignIn}>Keep exploring</button><button className="community-button primary" onClick={() => { const remember = afterConfirmation.current; clearSignIn(); onSignIn(remember?.() || undefined); }}>Sign in to WordWeft</button></div></div></CommunityModal>}
  </SessionContext.Provider>;
};
export const CommunityAuthor: React.FC<{ author?: AuthorSummary | null; date?: string }> = ({ author, date }) => {
  const dateSource = typeof date === 'string' ? date.trim() : '';
  const yearOnly = /^\d{4}$/u.test(dateSource) && dateSource !== '0000';
  const monthMatch = /^((?!0000)\d{4})[-/](0?[1-9]|1[0-2])$/u.exec(dateSource);
  const monthKey = monthMatch ? `${monthMatch[1]}-${monthMatch[2].padStart(2, '0')}` : null;
  const partialCalendar = yearOnly || monthKey
    ? new Date(`${monthKey ?? dateSource}${yearOnly ? '-01-01' : '-01'}T00:00:00Z`) : null;
  const partialCalendarLabel = partialCalendar?.toLocaleDateString(undefined, {
    year: 'numeric', ...(monthKey ? { month: 'short' } : {}), timeZone: 'UTC',
  });
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(dateSource);
  const datePrefix = /^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/.exec(dateSource)?.[0];
  // An old timestamp without an offset is not an exact instant. An assumed
  // local zone can even silently shift the clock time across a DST gap.
  const floatingDay = /^(\d{4}-\d{2}-\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/i.exec(dateSource)?.[1];
  const dayOnly = dateOnly ? dateSource : floatingDay;
  const invalidUnzonedClock = datePrefix && !dateOnly && !floatingDay && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(dateSource);
  // Numeric fragments can make Date guess a month, day, or even a different year.
  const ambiguousCalendar = /^\d+(?:[-/]\d{1,2})?$/u.test(dateSource);
  const formattedDate = dateSource && !invalidUnzonedClock && !ambiguousCalendar ? new Date(dayOnly ? `${dayOnly}T00:00:00Z` : dateSource) : null;
  const calendarDate = datePrefix ? new Date(datePrefix + 'T00:00:00Z') : null;
  const calendarValid = !calendarDate || (Number.isFinite(calendarDate.getTime()) && calendarDate.toISOString().slice(0, 10) === datePrefix);
  const dateYear = dayOnly ? formattedDate?.getUTCFullYear() : formattedDate?.getFullYear();
  const currentYear = dayOnly ? new Date().getUTCFullYear() : new Date().getFullYear();
  const savedAuthorName = typeof author?.name === 'string' ? author.name.trim() : '';
  const readableAuthorName = /&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(savedAuthorName)
    ? manuscriptPlainText(savedAuthorName.replaceAll('<', '&lt;')) : savedAuthorName;
  const authorName = readableAuthorName || 'Author unavailable';
  const authorId = typeof author?.id === 'string' && author.id.trim() ? author.id.trim() : null;
  const identity = <><span className="community-avatar absolute start-0 top-1/2 -translate-y-1/2" aria-hidden="true"><ResilientImage src={author?.avatarUrl} alt="" fallbackLabel={authorName} className="community-avatar-image" /></span><bdi dir="auto">{authorName}</bdi></>;
  return <div className="community-author relative !block min-h-[38px] ps-12">
  {authorId ? <a href={`/author/${encodeURIComponent(authorId)}`} className="community-author-name">{identity}</a> : <span className="community-author-name">{identity}</span>}<span className="community-badges">{knownCommunityBadges(author?.badges).map(badge => <span key={badge} title={badge.replaceAll('_', ' ').toLowerCase()}><BadgeCheck size={13} aria-hidden="true" /><span>{badge === 'VERIFIED_CREATOR' ? 'Creator' : badge === 'EDITORIAL_STAFF' ? 'Editorial' : 'Moderator'}</span></span>)}</span>{date != null && (partialCalendarLabel
    ? (monthKey ? <time dateTime={monthKey}>{partialCalendarLabel} · Day unavailable</time>
      : <span className="community-muted text-xs">{partialCalendarLabel} · Month and day unavailable</span>)
    : calendarValid && formattedDate && Number.isFinite(formattedDate.getTime())
    ? <time dateTime={dayOnly ?? dateSource}>{formattedDate.toLocaleString(undefined, { month: 'short', day: 'numeric', year: dateYear === currentYear ? undefined : 'numeric', ...(dayOnly ? { timeZone: 'UTC' } : { hour: 'numeric', minute: '2-digit' }) })}{floatingDay && ' · Time zone unavailable'}</time>
    : <span className="community-muted text-xs">Date unavailable</span>)}
</div>;
};
export const CommunityEmpty: React.FC<{ title: string; children: React.ReactNode; headingRef?: React.Ref<HTMLHeadingElement> }> = ({ title, children, headingRef }) => <div className="community-empty"><MessageCircle size={30} strokeWidth={1.3} aria-hidden="true" /><h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={headingRef ? "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" : undefined}>{title}</h3><p>{children}</p></div>;
export const CommunityLoading = () => <div className="community-loading" role="status" aria-label="Loading community"><span /><span /><span /><p>Gathering the conversation…</p></div>;
export const CommunityError: React.FC<{ message: string; onRetry?: React.MouseEventHandler<HTMLButtonElement>; retryPending?: boolean; retryLabel?: string }> = ({ message, onRetry, retryPending, retryLabel = "Try again" }) => { const messageId = React.useId(); return <div className="community-error" role="alert"><p id={messageId} dir="auto" className="[overflow-wrap:anywhere]">{message}</p>{onRetry && <button type="button" className="community-button" aria-describedby={messageId} aria-disabled={retryPending || undefined} aria-busy={retryPending || undefined} onClick={retryPending ? undefined : onRetry}>{retryPending ? 'Trying again…' : retryLabel}</button>}</div>; };
