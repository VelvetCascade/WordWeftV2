import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { isCurrentHistoryTraversal, navigatePath } from '../utils/navigation';
import { readHistoryState, updateHistoryState } from '../utils/historyEntryState';
import { decodeDisplayEntities } from '../utils/storyDisplayTitle';
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Activity, ArrowDownRight, ArrowRight, ArrowUpRight, BookOpen, CheckCircle2, ClipboardList,
  FileText, History, LayoutDashboard, LockKeyhole, RefreshCw, Search, Settings2,
  ShieldAlert, ShieldCheck, Users, XCircle } from 'lucide-react';
import {
  getAdminOverview, getAdminReports, getAdminStories, getAdminUsers, getAdminAudit, resolveAdminReport,
  type AdminOverview, type AdminPage, type AdminReport, type AdminStory, type AdminUser, type AdminAuditPage, type AdminModerationResult,
} from '../api/adminConsole';
import { AdminDecisionModal, type AdminActionTarget } from '../components/admin/AdminDecisionModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import '../styles/admin-console.css';

const REPORT_REASON_MAX = 1000;
const DIRECTORY_QUERY_MAX = 80;
const identitySegments = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function memberInitial(identity: string) {
  const visibleIdentity = identity.normalize('NFC').replace(/^[\p{Cf}\s]+/u, '');
  const firstCharacter = identitySegments?.segment(visibleIdentity).containing(0)?.segment ?? Array.from(visibleIdentity)[0];
  return firstCharacter?.toLocaleUpperCase() || '?';
}

type Section = 'overview' | 'members' | 'stories' | 'reports' | 'audit' | 'settings';

const sections: { key: Section; label: string; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'members', label: 'Members', icon: Users },
  { key: 'stories', label: 'Stories', icon: BookOpen },
  { key: 'reports', label: 'Reports', icon: ShieldAlert },
  { key: 'audit', label: 'Activity log', icon: History },
  { key: 'settings', label: 'Operations', icon: Settings2 },
];

const adminSectionFromLocation = (): Section => {
  const requested = new URLSearchParams(window.location.search).get('section');
  return sections.find(item => item.key === requested)?.key ?? 'overview';
};

const adminNumberFormat = new Intl.NumberFormat();
const number = (value: number | null | undefined) => adminNumberFormat.format(value ?? 0);
const isKnownCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const storyCount = (value: unknown) => isKnownCount(value) ? number(value) : 'Unavailable';
const reportTicketLabel = (report?: AdminReport) => typeof report?.ticketNumber === 'string' ? report.ticketNumber.trim() : '';
const reportCategoryLabels = new Map([
  ['SPAM', 'Spam or scam'], ['HARASSMENT', 'Harassment'], ['PLAGIARISM', 'Plagiarism'],
  ['COPYRIGHT', 'Copyright violation'], ['SEXUAL_CONTENT', 'Undisclosed sexual content'],
  ['VIOLENCE', 'Graphic violence'], ['HATE_SPEECH', 'Hate speech'],
  ['MISINFORMATION', 'Dangerous misinformation'], ['OTHER', 'Something else'],
]);
const reportCategoryLabel = (value: unknown) => {
  const category = typeof value === 'string' ? decodeDisplayEntities(value).trim() : '';
  return (reportCategoryLabels.get(category) ?? category) || 'Report category unavailable';
};
const untitledReportTargets = new Map([
  ['BOOK', 'Reported story · title unavailable'],
  ['CHAPTER', 'Reported chapter · title unavailable'],
  ['COMMENT', 'Reported comment · title unavailable'],
  ['USER', 'Reported account · name unavailable'],
  ['COMMUNITY_POST', 'Reported Community post · title unavailable'],
  ['COMMUNITY_COMMENT', 'Reported Community comment · title unavailable'],
]);
const calendarOnlyDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
const recordedDate = (value: unknown) => {
  const text = typeof value === 'string' ? value.trim() : '';
  // Do not let Date.parse invent a day from a bare year or year/month value.
  if (!text || /^\d+(?:[-/]\d{1,2})?$/u.test(text)) return null;
  const day = /^\d{4}-\d{2}-\d{2}(?=$|[Tt ])/u.exec(text)?.[0];
  if (day) {
    const calendar = new Date(`${day}T00:00:00Z`);
    if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== day) return null;
  }
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
};
const date = (value?: string | null) =>
  recordedDate(value)?.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric',
    timeZone: calendarOnlyDate(value) ? 'UTC' : undefined,
  }) ?? 'Not recorded';

const auditText = (value: unknown) => typeof value === 'string' ? value.trim() : '';
function auditActivityLabels(targetType: string, action: string) {
  if (targetType === 'ADMIN_USER') return {
    target: 'Account',
    action: action === 'SUSPEND' ? 'Account suspended' : action === 'REINSTATE' ? 'Account reinstated' : action,
  };
  if (targetType === 'ADMIN_BOOK') return {
    target: 'Story',
    action: action === 'REMOVE' ? 'Story removed' : action === 'RESTORE' ? 'Story restored' : action,
  };
  return { target: targetType, action };
}

const AuditTime = ({ value }: { value: string }) => {
  const text = typeof value === 'string' ? value.trim() : '';
  const unzoned = /^(\d{4}-\d{2}-\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/iu.exec(text);
  if (unzoned) {
    const day = unzoned[1];
    if (!recordedDate(day)) return <>Not recorded</>;
    return <><time dateTime={day}>{date(day)}</time> · Time zone not recorded</>;
  }
  const timestamp = recordedDate(value);
  if (!timestamp) return <>Not recorded</>;
  if (calendarOnlyDate(value)) return <><time dateTime={value.trim()}>{date(value)}</time> · Time not recorded</>;
  return <time dateTime={timestamp.toISOString()}>{timestamp.toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'longOffset',
  })}</time>;
};

const Loading = () => <div className="ac-state" role="status"><RefreshCw className="ac-spin" size={22} /><p>Loading live data…</p></div>;
const ErrorState = ({ message, retry }: { message: string; retry: React.MouseEventHandler<HTMLButtonElement> }) =>
  <div className="ac-state" role="alert"><ShieldAlert size={25} /><h3>Couldn't load this section</h3><p>{message}</p><button onClick={retry} type="button" data-admin-section-retry>Try again</button></div>;
const Badge = ({ text, tone }: { text: string; tone?: string }) => <span className={`ac-badge ${tone || text.toLowerCase()}`}>{text}</span>;
const AdminStoryCover = ({ source }: { source: unknown }) => {
  const [failed, setFailed] = useState(false);
  const image = typeof source === 'string' ? source.trim() : '';
  return <span className="ac-story-cover" aria-hidden="true">{image && !failed
    ? <img src={image} alt="" loading="lazy" onError={() => setFailed(true)} />
    : <BookOpen size={20} aria-hidden="true" />}</span>;
};
const isPastLastAdminPage = (page: number, size: number, total: number) => page > 0 && page * size >= total;

const Pager = ({ page, total, size, onChange, countSummary }: { page: number; total: number; size: number; onChange: (value: number, event: React.MouseEvent<HTMLButtonElement>) => void; countSummary?: string }) => {
  const pastLastPage = isPastLastAdminPage(page, size, total);
  return <nav className="ac-pager" aria-label="Table pages">
    <span>{pastLastPage ? 'No results on this page' : total === 0 ? 'No results' : countSummary ?? `${number(page * size + 1)}–${number(Math.min((page + 1) * size, total))} of ${number(total)}`}</span>
    {pastLastPage && <button type="button" onClick={event => onChange(0, event)}>First page</button>}
    <button type="button" disabled={page === 0} onClick={event => onChange(page - 1, event)}>Previous</button>
    <button type="button" disabled={(page + 1) * size >= total} onClick={event => onChange(page + 1, event)}>Next</button>
  </nav>;
};

const overviewCount = (value: unknown) => {
  const count = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
};
const overviewCountText = (value: unknown) => {
  const count = overviewCount(value);
  return count === null ? 'Unavailable' : number(count);
};

const Metric = ({ label, value, detail }: { label: string; value: unknown; detail: string }) => {
  const count = overviewCount(value);
  const formatted = count === null ? 'Unavailable' : number(count);
  const wide = count !== null && Array.from(formatted).length >= 9;
  return <div className="ac-metric">
    <span>{label}</span>
    <strong className={count === null ? 'ac-metric-unavailable' : wide ? 'ac-metric-wide' : undefined}>
      {wide && count !== null ? adminNumberFormat.formatToParts(count).map((part, index) => <React.Fragment key={index}>{part.value}{part.type === 'group' && <wbr />}</React.Fragment>) : formatted}
    </strong>
    <small>{detail}</small>
  </div>;
};

function Overview({ data, navigate }: { data: AdminOverview; navigate: (section: Section, keyboardTrigger?: HTMLButtonElement) => void }) {
  const verifiedAccounts = overviewCount(data.verifiedUsers);
  const applicationCount = overviewCount(data.applications);
  const rawActivity = Array.isArray(data.activity) ? data.activity : null;
  const validActivity = rawActivity?.filter(item =>
    item && typeof item.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.day)
    && recordedDate(item.day + 'T12:00:00')
    && Number.isSafeInteger(item.signups) && item.signups >= 0
    && Number.isSafeInteger(item.stories) && item.stories >= 0) ?? [];
  const activityByDay = new Map<string, (typeof validActivity)[number]>();
  const conflictingDays = new Set<string>();
  for (const day of validActivity) {
    const expected = activityByDay.get(day.day);
    if (!expected) activityByDay.set(day.day, day);
    else if (expected.signups !== day.signups || expected.stories !== day.stories) conflictingDays.add(day.day);
  }
  const activity = Array.from(activityByDay.values())
    .filter(day => !conflictingDays.has(day.day))
    .sort((left, right) => left.day < right.day ? -1 : left.day > right.day ? 1 : 0);
  const incompleteActivity = Boolean(conflictingDays.size || (rawActivity && validActivity.length < rawActivity.length));
  const maximum = activity.reduce((max, item) => Math.max(max, item.signups, item.stories), 1);
  const countPhrase = (count: number, singular: string, plural: string) => `${number(count)} ${count === 1 ? singular : plural}`;
  const signupLabel = (count: number) => countPhrase(count, 'signup', 'signups');
  const storyLabel = (count: number) => countPhrase(count, 'story', 'stories');
  const dayLabel = (day: string) => recordedDate(day + 'T12:00:00')?.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
  }) ?? day;
  return <>
    <div className="ac-metrics">
      <Metric label="Total members" value={data.users} detail={overviewCount(data.newUsers7d) === null ? 'New member count unavailable.' : `+${overviewCountText(data.newUsers7d)} in the last 7 days`} />
      <Metric label="Active authors" value={data.authors} detail="With at least one published story" />
      <Metric label="Published stories" value={data.publishedStories} detail={overviewCount(data.draftStories) === null ? 'Draft count unavailable.' : `${overviewCountText(data.draftStories)} drafts across the platform`} />
      <Metric label="Published chapters" value={data.publishedChapters} detail="Currently visible chapters" />
      <Metric label="Total story reads" value={data.totalReads} detail="Recorded book read count" />
      <Metric label="New stories" value={data.newStories7d} detail="Created in the last 7 days" />
    </div>
    <div className="ac-panels">
      <section className="ac-panel ac-activity">
        <div className="ac-panel-heading"><div><span className="ac-kicker">Last seven days</span><h2>Platform activity</h2></div><Activity size={19} /></div>
        {activity.length === 0 ? <p className="ac-muted" role="status">{rawActivity?.length === 0 ? 'No daily activity has been recorded.' : 'Activity chart unavailable.'}</p> : <>
          <div className="ac-chart-legend"><span><i className="ac-dot signups" /> Signups</span><span><i className="ac-dot stories" /> New stories</span></div>
          {incompleteActivity && <p className="ac-muted" role="status">Some days could not be shown.</p>}
          <div className="ac-chart" role="img" aria-label={activity.map(item => `${dayLabel(item.day)}: ${signupLabel(item.signups)}, ${storyLabel(item.stories)}`).join('; ')}>
            {activity.map(item => <div className="ac-chart-day" key={item.day}>
              <div className="ac-chart-bars">
                <div className="ac-bar signups" style={{ height: `${item.signups === 0 ? 0 : Math.max(3, item.signups / maximum * 100)}%`, minHeight: item.signups === 0 ? 0 : undefined }} title={signupLabel(item.signups)} />
                <div className="ac-bar stories" style={{ height: `${item.stories === 0 ? 0 : Math.max(3, item.stories / maximum * 100)}%`, minHeight: item.stories === 0 ? 0 : undefined }} title={storyLabel(item.stories)} />
              </div>
              <span>{recordedDate(item.day + 'T12:00:00')?.toLocaleDateString(undefined, { weekday: 'short' })}</span>
            </div>)}
          </div>
          <details className="ac-activity-counts">
            <summary className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">View daily counts</summary>
            <ul>{activity.map(item => <li key={item.day}>
              <time dateTime={item.day}>{dayLabel(item.day)}</time>
              <span>{signupLabel(item.signups)} · {storyLabel(item.stories)}</span>
            </li>)}</ul>
          </details>
        </>}
      </section>
      <section className="ac-panel">
        <div className="ac-panel-heading"><div><span className="ac-kicker">Action required</span><h2>Review queue</h2></div><ClipboardList size={19} /></div>
        <button className="ac-queue-row" type="button" onClick={event => navigate('reports', event.detail === 0 ? event.currentTarget : undefined)}>
          <span className="ac-queue-icon"><ShieldAlert size={20} /></span><span><strong>Content reports</strong><small>Review member-submitted reports</small></span>
          <b>{overviewCountText(data.pendingReports)}</b><ArrowRight size={17} />
        </button>
        <a className="ac-queue-row" href="/admin/founding-writers?status=PENDING">
          <span className="ac-queue-icon"><FileText size={20} /></span><span><strong>Founding Writer applications</strong><small>Open pending applications</small></span>
          <b>{overviewCountText(data.pendingApplications)}</b><ArrowRight size={17} />
        </a>
        <div className="ac-quiet-summary"><CheckCircle2 size={18} /><span>{verifiedAccounts === null ? 'Verified account count unavailable' : `${number(verifiedAccounts)} verified ${verifiedAccounts === 1 ? 'account' : 'accounts'}`} · {applicationCount === null ? 'Writer application count unavailable' : `${number(applicationCount)} writer ${applicationCount === 1 ? 'application' : 'applications'} received`}</span></div>
      </section>
    </div>
    <section className="ac-panel ac-summary">
      <div><span className="ac-kicker">Catalog snapshot</span><h2>What's on WordWeft</h2><p>Live counts from the production database, not sample traffic or analytics estimates.</p></div>
      <div className="ac-breakdown"><div><strong className={overviewCount(data.stories) === null ? 'ac-metric-unavailable' : undefined}>{overviewCountText(data.stories)}</strong><span>All stories</span></div><div><strong className={overviewCount(data.publishedStories) === null ? 'ac-metric-unavailable' : undefined}>{overviewCountText(data.publishedStories)}</strong><span>Published</span></div><div><strong className={overviewCount(data.draftStories) === null ? 'ac-metric-unavailable' : undefined}>{overviewCountText(data.draftStories)}</strong><span>Drafts</span></div></div>
      <button type="button" className="ac-text-button" onClick={event => navigate('stories', event.detail === 0 ? event.currentTarget : undefined)}>Browse story directory <ArrowRight size={17} /></button>
    </section>
  </>;
}

function AdminTableScroll({ title, children }: { title: string; children: React.ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setScrolls(element.scrollWidth > element.clientWidth + 1);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  return <>
    {scrolls && <p id={hintId} className="ac-table-hint">Scroll sideways to see more columns. On a keyboard, focus the table and use the arrow keys.</p>}
    <div ref={viewport} className="ac-table-scroll" role={scrolls ? 'region' : undefined}
      tabIndex={scrolls ? 0 : undefined} aria-label={scrolls ? `${title} table` : undefined}
      aria-describedby={scrolls ? hintId : undefined}>{children}</div>
  </>;
}

function Directory<T>({ heading, description, placeholder, filterOptions, filter, onFilter, query, onQuery,
  pageData, page, onPage, loading, searchChanging, error, onRetry, children }: {
    heading: string; description: string; placeholder: string;
    filterOptions: { value: string; label: string }[]; filter: string; onFilter: (value: string) => void;
    query: string; onQuery: (value: string) => void; pageData: AdminPage<T> | null;
    page: number; onPage: (page: number) => void; loading: boolean; searchChanging: boolean; error: string; onRetry: React.MouseEventHandler<HTMLButtonElement>;
    children: React.ReactNode;
  }) {
  const searchRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const pasteWarningId = useId();
  const [pasteWarning, setPasteWarning] = useState(false);
  const [draftQuery, setDraftQuery] = useState<string | null>(null);
  const pageSummaryRef = useRef<HTMLParagraphElement>(null);
  const pastLastPage = pageData && isPastLastAdminPage(page, pageData.size, pageData.total);
  const filteredEmpty = pageData?.total === 0 && (query.trim() !== '' || filter !== 'ALL');
  const goToPage = (nextPage: number, event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0 && document.activeElement === event.currentTarget) pageSummaryRef.current?.focus();
    onPage(nextPage);
  };
  const pageNumber = number(page + 1);
  const firstRow = pageData ? page * pageData.size + 1 : 0;
  const lastRow = pageData ? Math.min((page + 1) * pageData.size, pageData.total) : 0;
  const resultRange = firstRow === lastRow ? number(firstRow) : `${number(firstRow)}–${number(lastRow)}`;
  const recordsShown = Array.isArray(pageData?.items) ? pageData.items.length : null;
  const countSummary = pageData?.total && recordsShown !== null && recordsShown !== Math.max(0, lastRow - firstRow + 1)
    ? `${number(recordsShown)} ${recordsShown === 1 ? 'record' : 'records'} shown · ${number(pageData.total)} total reported` : undefined;
  const pageSummary = error ? `Page ${pageNumber} could not load.`
    : loading || searchChanging ? `Loading page ${pageNumber}…`
    : pastLastPage ? `Page ${pageNumber} is no longer available.`
    : countSummary ? `Page ${pageNumber} · ${countSummary}`
    : pageData?.total ? `Page ${pageNumber} · Showing ${resultRange} of ${number(pageData.total)}`
    : 'No matching results.';
  const clearFilters = () => {
    composing.current = false;
    setDraftQuery(null);
    setPasteWarning(false);
    onQuery('');
    onFilter('ALL');
    onPage(0);
    searchRef.current?.focus();
  };
  return <section className="ac-panel ac-directory">
    <div className="ac-panel-heading"><div><span className="ac-kicker">Directory</span><h2>{heading}</h2><p>{description}</p></div>{draftQuery === null && !searchChanging && !loading && !error && <span className="ac-count">{number(pageData?.total)}</span>}</div>
    <div className="ac-filters">
      <label className="ac-search"><Search size={18} /><input ref={searchRef} dir="auto" className="text-start" value={draftQuery ?? query}
        onPaste={event => {
          const field = event.currentTarget;
          const start = field.selectionStart ?? field.value.length;
          const end = field.selectionEnd ?? start;
          const pasted = event.clipboardData.getData('text/plain').replace(/[\r\n]+/g, '');
          const tooLong = field.value.length - (end - start) + pasted.length > DIRECTORY_QUERY_MAX;
          if (tooLong) event.preventDefault();
          setPasteWarning(tooLong);
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || !pasteWarning || event.defaultPrevented || composing.current
            || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          if (!event.repeat) setPasteWarning(false);
        }}
        onCompositionStart={event => { composing.current = true; setDraftQuery(event.currentTarget.value); }}
        onCompositionEnd={event => {
          if (!composing.current) return;
          composing.current = false;
          setDraftQuery(null);
          onQuery(event.currentTarget.value);
        }}
        onChange={event => {
          setPasteWarning(false);
          if (composing.current) setDraftQuery(event.currentTarget.value);
          else onQuery(event.currentTarget.value);
        }} placeholder={placeholder} maxLength={DIRECTORY_QUERY_MAX} aria-label={placeholder} aria-describedby={pasteWarning ? pasteWarningId : undefined} /></label>
      <label className="ac-select"><span>Filter</span><select value={filter} onChange={event => onFilter(event.target.value)}>{filterOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    </div>
    {pasteWarning && <p id={pasteWarningId} data-admin-directory-paste-warning role="status" className="ac-muted my-2 [overflow-wrap:anywhere]">Nothing was pasted. Search supports up to {number(DIRECTORY_QUERY_MAX)} characters.</p>}
    {pageData && draftQuery === null && <p ref={pageSummaryRef} tabIndex={-1} role="status" className="ac-muted my-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{pageSummary}</p>}
    {draftQuery !== null ? <div className="ac-state" role="status"><p>Finish typing to update search results.</p></div>
      : searchChanging ? <div className="ac-state" role="status"><RefreshCw className="ac-spin" size={22} aria-hidden="true" /><p>Updating search results…</p></div> : loading ? <Loading /> : error ? <ErrorState message={error} retry={onRetry} /> : pastLastPage ? (
      <div className="ac-directory-empty">
        <p>The list has changed. Go to the first page without changing your search or filters.</p>
        <Pager page={page} total={pageData.total} size={pageData.size} onChange={goToPage} />
      </div>
    ) : filteredEmpty ? (
      <div className="ac-directory-empty">
        <p>No results match this search or filter.</p>
        <button type="button" className="ac-outline" onClick={clearFilters}>Clear search and filters</button>
      </div>
    ) : <>
      <AdminTableScroll title={heading}>{children}</AdminTableScroll>
      {pageData && <Pager page={page} size={pageData.size} total={pageData.total} countSummary={countSummary} onChange={goToPage} />}
    </>}
  </section>;
}

export const AdminConsolePage: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [section, setSection] = useState<Section>(adminSectionFromLocation);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [pendingReportsCount, setPendingReportsCount] = useState<number | null>(null);
  const [users, setUsers] = useState<AdminPage<AdminUser> | null>(null);
  const [stories, setStories] = useState<AdminPage<AdminStory> | null>(null);
  const [reports, setReports] = useState<AdminPage<AdminReport> | null>(null);
  const [reportResultKey, setReportResultKey] = useState<string | null>(null);
  const [audit, setAudit] = useState<AdminAuditPage | null>(null);
  const [auditResultKey, setAuditResultKey] = useState<string | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<AdminActionTarget | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<string>(() => section === 'reports' ? 'PENDING' : 'ALL');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [directoryResultKey, setDirectoryResultKey] = useState<string | null>(null);
  const directoryKey = JSON.stringify([section, page, filter, debouncedQuery]);
  const searchChanging = query !== debouncedQuery || (!error && directoryResultKey !== directoryKey);
  const reportsPastEnd = !!reports && isPastLastAdminPage(page, reports.size, reports.total);
  const auditPastEnd = !!audit && isPastLastAdminPage(page, 30, audit.total);
  const reportedQueueTotal = overviewCount(reports?.total);
  const reportedAuditTotal = overviewCount(audit?.total);
  const reportPageIncomplete = !!reports && !reports.items.length && !reportsPastEnd && (reportedQueueTotal ?? 0) > 0;
  const auditPageIncomplete = !!audit && !audit.items.length && !auditPastEnd && (reportedAuditTotal ?? 0) > 0;
  const moderationCountSummary = (total: number | null, size: number, count: number | undefined, singular: string, plural: string) => {
    if (total === null || !total || count === undefined || !Number.isSafeInteger(size) || size <= 0) return undefined;
    return count === Math.max(0, Math.min(size, total - page * size)) ? undefined
      : `${number(count)} ${count === 1 ? singular : plural} shown · ${number(total)} total reported`;
  };
  const [moderationPageKey, setModerationPageKey] = useState<string | null>(null);
  const moderationPageNotice = useRef<HTMLParagraphElement>(null);
  const moderationPageTrigger = useRef<HTMLButtonElement | null>(null);
  const goToModerationPage = (nextPage: number, event: React.MouseEvent<HTMLButtonElement>) => {
    moderationPageTrigger.current = event.detail === 0 && document.activeElement === event.currentTarget ? event.currentTarget : null;
    setModerationPageKey(JSON.stringify([section, nextPage, filter, debouncedQuery]));
    setPage(nextPage);
  };
  useLayoutEffect(() => {
    const previous = moderationPageTrigger.current;
    moderationPageTrigger.current = null;
    const notice = moderationPageNotice.current;
    if (!previous || !notice || (document.activeElement !== previous && document.activeElement !== document.body)) return;
    notice.focus({ preventScroll: true });
    notice.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [moderationPageKey]);
  const moderationPageSummary = () => {
    if (moderationPageKey !== directoryKey) return null;
    const fresh = (section === 'reports' ? reportResultKey : auditResultKey) === directoryKey;
    const count = (section === 'reports' ? reports?.items : audit?.items)?.length ?? 0;
    const numberLabel = number(page + 1);
    return <p ref={moderationPageNotice} tabIndex={-1} role="status" aria-atomic="true"
      className="ac-muted rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">{error
        ? `Page ${numberLabel} could not load.`
        : loading || !fresh ? `Loading page ${numberLabel}…`
        : `Page ${numberLabel} · ${number(count)} ${count === 1 ? 'record' : 'records'} shown`}</p>;
  };
  const [reload, setReload] = useState(0);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [discardReviewId, setDiscardReviewId] = useState<string | null>(null);
  const reviewReasonField = useRef<HTMLTextAreaElement>(null);
  const reviewTriggers = useRef(new Map<string, HTMLButtonElement>());
  const pendingReviewFocus = useRef<{ id: string; target: 'reason' | 'trigger' } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingReviewFocus.current;
    pendingReviewFocus.current = null;
    if (!pending || section !== 'reports') return;
    if (pending.target === 'reason' && reviewId === pending.id) reviewReasonField.current?.focus();
    if (pending.target === 'trigger' && !reviewId) reviewTriggers.current.get(pending.id)?.focus();
  }, [reviewId, section]);
  const [reviewError, setReviewError] = useState('');
  // Reasons can contain sensitive moderation context. Keep each draft in
  // this viewer’s mounted console, not in shared browser storage or the URL.
  const [reasonDrafts, setReasonDrafts] = useState(() => new Map<string, string>());
  const reason = reviewId ? reasonDrafts.get(reviewId) ?? '' : '';
  const setReportReason = (id: string, value: string) => {
    setReasonDrafts(previous => {
      const next = new Map(previous);
      if (value) next.set(id, value);
      else next.delete(id);
      return next;
    });
  };
  const [reasonPasteBlocked, setReasonPasteBlocked] = useState(false);
  const [reasonPasteAttempt, setReasonPasteAttempt] = useState(0);
  const reasonPasteNotice = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const field = reviewReasonField.current;
    const notice = reasonPasteNotice.current;
    if (!reasonPasteBlocked || !field || !notice || document.activeElement !== field) return;
    const viewport = window.visualViewport;
    const top = (viewport?.offsetTop ?? 0) + 14;
    const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 14;
    const fieldTop = field.getBoundingClientRect().top;
    const noticeBottom = notice.getBoundingClientRect().bottom;
    const shift = fieldTop < top || noticeBottom - fieldTop > bottom - top
      ? fieldTop - top : Math.max(0, noticeBottom - bottom);
    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
  }, [reasonPasteBlocked, reasonPasteAttempt]);
  const [saving, setSaving] = useState(false);
  const activeReviewAction = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const action = activeReviewAction.current;
    if (!saving) activeReviewAction.current = null;
    const messageId = saving ? 'ac-review-progress' : reviewError ? 'ac-review-error' : null;
    if (section === 'reports' && action && messageId) revealPlanningFieldFeedback(action, messageId);
  }, [reviewError, saving, section]);
  const [actionMessage, setActionMessage] = useState('');
  const reportReceipt = useRef<HTMLParagraphElement>(null);
  const reportReceiptOrigin = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const origin = reportReceiptOrigin.current;
    if (!origin) return;
    reportReceiptOrigin.current = null;
    const receipt = reportReceipt.current;
    if (section !== 'reports' || !receipt || (document.activeElement !== origin && document.activeElement !== document.body)) return;
    receipt.focus({ preventScroll: true });
    receipt.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [actionMessage, section]);

  const sectionHeading = useRef<HTMLHeadingElement>(null);
  const sectionContent = useRef<HTMLDivElement>(null);
  const pendingKeyboardRetry = useRef<{ key: string; sawLoading: boolean } | null>(null);
  const retrySection: React.MouseEventHandler<HTMLButtonElement> = event => {
    const heading = sectionHeading.current;
    if (heading && event.detail === 0 && document.activeElement === event.currentTarget) {
      pendingKeyboardRetry.current = { key: directoryKey, sawLoading: false };
      heading.dataset.sectionEntry = 'true';
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
    setReload(value => value + 1);
  };
  useLayoutEffect(() => {
    const pending = pendingKeyboardRetry.current;
    if (!pending) return;
    if (!isAdmin || pending.key !== directoryKey) { pendingKeyboardRetry.current = null; return; }
    if (loading) { pending.sawLoading = true; return; }
    if (!pending.sawLoading) return;
    pendingKeyboardRetry.current = null;
    if (document.activeElement !== sectionHeading.current && document.activeElement !== document.body) return;
    if (error) {
      sectionContent.current?.querySelector<HTMLButtonElement>('[data-admin-section-retry]')?.focus();
    } else {
      const retry = sectionContent.current?.querySelector<HTMLButtonElement>('[data-admin-incomplete-retry]');
      retry?.focus({ preventScroll: true });
      retry?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [directoryKey, error, isAdmin, loading]);

  const sectionsNav = useRef<HTMLElement>(null);
  const writerSidebarLink = useRef<HTMLAnchorElement>(null);
  const writerOperationsLink = useRef<HTMLAnchorElement>(null);
  const rememberWriterShortcut = (event: React.MouseEvent<HTMLAnchorElement>, place: 'sidebar' | 'operations') => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const entryId = readHistoryState().wordWeftEntryId;
    updateHistoryState({ wordWeftAdminWriterReturn: event.detail === 0 && entryId ? { entryId, section, place } : undefined });
  };
  useLayoutEffect(() => {
    if (!isAdmin || !isCurrentHistoryTraversal()) return;
    const state = readHistoryState();
    const destination = state.wordWeftAdminWriterReturn;
    if (!destination?.entryId || destination.entryId !== state.wordWeftEntryId || destination.section !== section) return;
    const frame = requestAnimationFrame(() => {
      updateHistoryState({ wordWeftAdminWriterReturn: undefined });
      const link = destination.place === 'sidebar' ? writerSidebarLink.current : destination.place === 'operations' ? writerOperationsLink.current : null;
      const active = document.activeElement;
      if (!link || (active !== document.body && active?.id !== 'main-content' && active !== sectionHeading.current && active !== link)) return;
      link.focus({ preventScroll: true });
      link.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [isAdmin, section]);

  useLayoutEffect(() => {
    const list = sectionsNav.current;
    const selected = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !selected || list.scrollWidth <= list.clientWidth) return;
    const edge = list.getBoundingClientRect();
    const button = selected.getBoundingClientRect();
    const delta = button.left < edge.left ? button.left - edge.left - 4
      : button.right > edge.right ? button.right - edge.right + 4 : 0;
    if (delta) list.scrollBy({ left: delta, behavior: 'instant' });
  }, [section]);
  const pendingSectionFocus = useRef<{ target: Section; trigger: HTMLButtonElement } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingSectionFocus.current;
    pendingSectionFocus.current = null;
    if (!pending || pending.target !== section) return;
    if (document.activeElement !== pending.trigger && document.activeElement !== document.body) return;
    const heading = sectionHeading.current;
    if (!heading) return;
    heading.dataset.sectionEntry = 'true';
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [section]);
  const showSection = useCallback((target: Section, keyboardTrigger?: HTMLButtonElement) => {
    pendingSectionFocus.current = keyboardTrigger && target !== section ? { target, trigger: keyboardTrigger } : null;
    setSection(target); setPage(0); setFilter(target === 'reports' ? 'PENDING' : 'ALL');
    setQuery(''); setDebouncedQuery(''); setError(''); setActionMessage(''); setDiscardReviewId(null);
  }, [section]);
  const navigate = useCallback((target: Section, keyboardTrigger?: HTMLButtonElement) => {
    if (target === section) return;
    const url = new URL(window.location.href);
    if (target === 'overview') url.searchParams.delete('section');
    else url.searchParams.set('section', target);
    navigatePath(url.pathname + url.search + url.hash);
    showSection(target, keyboardTrigger);
  }, [section, showSection]);
  useEffect(() => {
    const restoreSection = () => {
      if (window.location.pathname !== '/admin') return;
      const target = adminSectionFromLocation();
      if (target !== section) showSection(target);
    };
    window.addEventListener('popstate', restoreSection);
    return () => window.removeEventListener('popstate', restoreSection);
  }, [section, showSection]);
  useEffect(() => {
    if (query === debouncedQuery) return;
    const timer = window.setTimeout(() => { setDebouncedQuery(query); setPage(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);
  useEffect(() => {
    if (!isAdmin || section === 'settings') return;
    let active = true;
    setLoading(true); setError('');
    const request: Promise<AdminOverview | AdminPage<AdminUser> | AdminPage<AdminStory> | AdminPage<AdminReport> | AdminAuditPage> = section === 'overview' ? getAdminOverview()
      : section === 'members' ? getAdminUsers(page, debouncedQuery, filter)
      : section === 'stories' ? getAdminStories(page, debouncedQuery, filter)
      : section === 'audit' ? getAdminAudit(page)
      : getAdminReports(page, filter);
    void request.then(result => {
      if (!active) return;
      if (section !== 'overview') {
        const directory = result as { items?: unknown; page?: unknown } | null;
        if (!Array.isArray(directory?.items) || directory.items.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
          throw new Error('WordWeft returned an unreadable list. Try again to load this section.');
        }
        const pageValue = directory?.page;
        const confirmedPage = typeof pageValue === 'string' && /^\d+$/.test(pageValue.trim()) ? Number(pageValue) : pageValue;
        if (pageValue !== undefined && confirmedPage !== page) {
          throw new Error(`WordWeft returned a different page. Try again to load page ${(page + 1).toLocaleString()}.`);
        }
      }
      if (section === 'overview') {
        const next = result as AdminOverview;
        setOverview(next);
        setPendingReportsCount(overviewCount(next?.pendingReports));
      }
      if (section === 'members') setUsers(result as AdminPage<AdminUser>);
      if (section === 'stories') setStories(result as AdminPage<AdminStory>);
      if (section === 'members' || section === 'stories') setDirectoryResultKey(directoryKey);
      if (section === 'reports') {
        const next = result as AdminPage<AdminReport>;
        setReports(next);
        setReportResultKey(directoryKey);
        // All or resolved reports are not a count of the pending queue.
        if (filter === 'PENDING') setPendingReportsCount(overviewCount(next.total));
      }
      if (section === 'audit') { setAudit(result as AdminAuditPage); setAuditResultKey(directoryKey); }
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load the data.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAdmin, section, page, filter, debouncedQuery, directoryKey, reload]);

  const review = async (id: string, status: 'RESOLVED' | 'DISMISSED', trigger: HTMLButtonElement, keyboard: boolean) => {
    if (reviewId !== id || reason.trim().length < 10 || saving) return;
    const ticket = reportTicketLabel(reports?.items.find(report => report.id === id));
    if (!window.confirm(`Mark ${ticket ? `report ${ticket}` : 'this report'} as ${status.toLowerCase()}? This action will be recorded.`)) return;
    activeReviewAction.current = trigger;
    setSaving(true); setActionMessage(''); setReviewError('');
    try {
      const recorded = await resolveAdminReport(id, status, reason.trim());
      if (recorded?.id !== id || recorded.status !== status) {
        throw new Error('WordWeft couldn’t confirm this decision. Your draft reason is still here.');
      }
      if (keyboard && document.activeElement === trigger) reportReceiptOrigin.current = trigger;
      setReportReason(id, ''); setReviewId(null); setActionMessage('The report has been reviewed and recorded.');
      setReload(value => value + 1);
    } catch (cause) {
      setReviewError(cause instanceof Error ? cause.message : 'Could not update report.');
    } finally { setSaving(false); }
  };

  const decisionComplete = (result: AdminModerationResult) => {
    setDecisionTarget(null);
    setActionMessage(`${result.action} completed. No email was sent.${result.auditRecorded ? '' : ' Warning: the audit-log write failed; contact engineering.'}`);
    setReload(value => value + 1);
  };

  if (!isAdmin) return <div className="ac-denied"><LockKeyhole size={32} /><h1>Administrator access required</h1><p>This private area is only available to WordWeft administrators.</p><a href="/">Return to WordWeft</a></div>;

  return <div className="ac-shell">
    <aside className="ac-sidebar" aria-label="Admin console navigation">
      <a className="ac-brand" href="/" aria-label="WordWeft public home"><span className="ac-brand-mark">W</span><span>WordWeft<small>Administration</small></span></a>
      <div className="ac-sidebar-label">WORKSPACE</div>
      <nav ref={sectionsNav} className="ac-sidebar-links" aria-label="Admin sections" onFocus={event => {
        const row = event.currentTarget;
        const target = event.target;
        if (!(target instanceof HTMLElement) || !target.matches(':focus-visible') || row.scrollWidth <= row.clientWidth) return;
        requestAnimationFrame(() => {
          if (document.activeElement !== target || !row.isConnected) return;
          // Native Tab can stop when only the first sliver of a section button is visible.
          const clip = row.getBoundingClientRect();
          const button = target.getBoundingClientRect();
          const inset = 4;
          const offset = button.left < clip.left + inset ? button.left - clip.left - inset
            : button.right > clip.right - inset ? button.right - clip.right + inset : 0;
          if (offset) row.scrollBy({ left: offset, behavior: 'instant' });
        });
      }}>
        {sections.map(item => <button key={item.key} type="button" className={section === item.key ? 'active' : ''} onClick={event => navigate(item.key, event.detail === 0 ? event.currentTarget : undefined)} aria-current={section === item.key ? 'page' : undefined}>
          <item.icon size={18} /> {item.label} {item.key === 'reports' && pendingReportsCount !== null && pendingReportsCount > 0 && <span className="ac-nav-count">{number(pendingReportsCount)}</span>}
        </button>)}
        <a ref={writerSidebarLink} href="/admin/founding-writers" onClick={event => rememberWriterShortcut(event, 'sidebar')}><FileText size={18} /> Writer applications <ArrowDownRight size={15} /></a>
      </nav>
      <div className="ac-sidebar-footer"><ShieldCheck size={18} /><span>Private workspace<small>Restricted to ROLE_ADMIN</small></span></div>
      <a className="ac-back" href="/">← Back to WordWeft</a>
    </aside>

    <div className="ac-main">
      <header className="ac-topbar"><span><ShieldCheck size={15} aria-hidden="true" /> Admin workspace</span><button type="button" aria-disabled={loading || undefined} aria-busy={loading || undefined} onClick={() => { if (!loading) setReload(value => value + 1); }}><RefreshCw size={16} aria-hidden="true" className={loading ? 'ac-spin' : ''} /> {loading ? 'Refreshing…' : 'Refresh'}</button></header>
      <div ref={sectionContent} className="ac-content">
        <div className="ac-intro"><div><p className="ac-kicker">WORDWEFT / ADMINISTRATION</p><h1 ref={sectionHeading} tabIndex={-1} onBlur={event => { delete event.currentTarget.dataset.sectionEntry; }}>{sections.find(item => item.key === section)?.label}</h1><p>{section === 'overview' ? 'A clear view of the people, stories and activity behind the platform.'
          : section === 'members' ? 'Find accounts, check verification and see publishing activity.'
          : section === 'stories' ? 'Inspect published work and drafts without opening private manuscripts.'
          : section === 'reports' ? 'Review safety reports with a recorded decision and reason.'
          : section === 'audit' ? 'See who performed moderation actions and why.'
          : 'Security, access and the tools running the platform.'}</p></div>
          {section === 'overview' && <span className="ac-as-of">{loading ? 'Loading overview…' : error ? 'Overview unavailable' : recordedDate(overview?.generatedAt) ? `Overview updated ${date(overview?.generatedAt)}` : 'Overview update time unavailable'}</span>}
        </div>

        {section === 'overview' && (loading && !overview ? <Loading /> : error ? <ErrorState message={error} retry={retrySection} /> : overview ? <Overview data={overview} navigate={navigate} /> : <Loading />)}

        {actionMessage && section !== 'reports' && <p className="ac-action-message" role="status">{actionMessage}</p>}

        {section === 'members' && <Directory heading="Member directory" description="Results show only operational account fields. Passwords and private profile data are never returned."
          placeholder="Search name or email" query={query} onQuery={setQuery} filter={filter} onFilter={value => { setFilter(value); setPage(0); }}
          filterOptions={[{ value: 'ALL', label: 'All members' }, { value: 'ROLE_ADMIN', label: 'Admins' }, { value: 'ROLE_MODERATOR', label: 'Moderators' }, { value: 'ROLE_USER', label: 'Regular members' }]}
          page={page} onPage={setPage} pageData={users} loading={loading} searchChanging={searchChanging} error={error} onRetry={retrySection}>
          <table className="ac-table"><thead><tr><th>Member</th><th>Access</th><th>Joined</th><th>Verification</th><th>Published</th><th>Account</th><th>Action</th></tr></thead><tbody>
            {users?.items.map(user => {
              const rawRoles = Array.isArray(user.roles) ? user.roles.map(role => typeof role === 'string' ? role.trim() : null) : null;
              const isAdmin = rawRoles?.includes('ROLE_ADMIN') === true;
              const roles = rawRoles?.every(role => role === 'ROLE_ADMIN' || role === 'ROLE_MODERATOR' || role === 'ROLE_USER') ? rawRoles : null;
              const suspended = typeof user.suspended === 'boolean' ? user.suspended : null;
              const memberName = typeof user.username === 'string' ? user.username.trim() : '';
              const memberEmail = typeof user.email === 'string' ? user.email.trim() : '';
              const memberLabel = memberName || memberEmail || `ID ${user.id}`;
              return <tr key={user.id}><td><div className="ac-person"><span className="ac-initial" aria-hidden="true">{memberInitial(memberName || memberEmail)}</span><div><strong dir="auto">{memberLabel}</strong>{memberName && memberEmail && <small dir="ltr">{memberEmail}</small>}{!memberName && <small>Username unavailable</small>}</div></div></td>
                <td><Badge text={isAdmin ? 'Admin' : !roles?.length ? 'Access unavailable' : roles.includes('ROLE_MODERATOR') ? 'Moderator' : 'Member'} /></td>
                <td>{date(user.joinedAt)}</td><td><Badge text={user.emailVerified === true ? 'Verified' : user.emailVerified === false ? 'Unverified' : 'Verification unavailable'} /></td>
                <td>{storyCount(user.publishedStories)}</td><td><Badge text={suspended === null ? 'Status unavailable' : suspended ? 'Suspended' : 'Active'} /></td>
                <td>{isAdmin ? <span className="ac-muted">Protected admin</span> : !roles?.length || suspended === null ? <span className="ac-muted">Action unavailable</span>
                  : <button className="ac-table-action" type="button" aria-label={`${suspended ? 'Reinstate' : 'Suspend'} ${memberLabel}`} onClick={() => setDecisionTarget({ kind: 'USER', id: user.id, label: memberLabel, memberEmail, action: suspended ? 'REINSTATE' : 'SUSPEND' })}>
                    {suspended ? 'Reinstate' : 'Suspend'}</button>}</td></tr>;
            })}
            {!users?.items.length && <tr><td colSpan={7} className="ac-empty">No members match your search.</td></tr>}
          </tbody></table>
        </Directory>}

        {section === 'stories' && <Directory heading="Story directory" description="Find titles, publishing state, chapters and readership. Private chapter text is not loaded."
          placeholder="Search story title" query={query} onQuery={setQuery} filter={filter} onFilter={value => { setFilter(value); setPage(0); }}
          filterOptions={[{ value: 'ALL', label: 'All stories' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Drafts' }, { value: 'removed', label: 'Removed by staff' }]}
          page={page} onPage={setPage} pageData={stories} loading={loading} searchChanging={searchChanging} error={error} onRetry={retrySection}>
          <table className="ac-table"><thead><tr><th>Story</th><th>Status</th><th>Chapters</th><th>Reads</th><th>Views</th><th>Created</th><th>Details</th><th>Action</th></tr></thead><tbody>
            {stories?.items.map(story => {
              const title = (typeof story.title === 'string' ? decodeDisplayEntities(story.title).trim() : '') || 'Untitled story';
              const authorName = typeof story.authorName === 'string' ? decodeDisplayEntities(story.authorName).trim() : '';
              const category = (typeof story.category === 'string' ? decodeDisplayEntities(story.category).trim() : '') || 'Uncategorized';
              const status = typeof story.status === 'string' ? story.status.trim() : '';
              const statusKey = status.toLowerCase();
              const removalDisagrees = statusKey === 'removed' && story.removed === false;
              const removed = typeof story.removed === 'boolean' && !removalDisagrees ? story.removed : null;
              return <tr key={story.id}>
              <td><div className="ac-story"><AdminStoryCover key={story.coverUrl ?? ""} source={story.coverUrl} /><div><strong><bdi dir="auto">{title}</bdi></strong><small>{authorName ? <>by <bdi dir="auto">{authorName}</bdi></> : 'Author unavailable'} · <bdi dir="auto">{category}</bdi></small></div></div></td>
              <td><Badge text={removalDisagrees ? 'Removal status unconfirmed' : removed === true ? 'Removed' : status || 'Status unavailable'} /></td>
              <td>{isKnownCount(story.publishedChapters) && isKnownCount(story.chapters) && story.publishedChapters <= story.chapters ? `${number(story.publishedChapters)}/${number(story.chapters)}` : 'Unavailable'}</td><td>{storyCount(story.reads)}</td><td>{storyCount(story.views)}</td><td>{date(story.createdAt)}</td>
              <td>{statusKey === 'published' && removed === false ? <a className="ac-table-link" href={`/book/${encodeURIComponent(story.id)}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${title} in a new tab`}>Open <span>(new tab)</span><ArrowRight size={15} aria-hidden="true" /></a> : <span className="ac-muted">{removed === null ? 'Public link unavailable' : removed ? 'Removed' : statusKey === 'draft' ? 'Private draft' : 'No public link'}</span>}</td>
              <td>{removed === null ? <span className="ac-muted">Action unavailable</span> : <button className="ac-table-action" type="button" aria-label={`${removed ? 'Restore' : 'Remove'} ${title}`} onClick={() => setDecisionTarget({ kind: 'BOOK', id: story.id, label: title, authorName, action: removed ? 'RESTORE' : 'REMOVE' })}>{removed ? 'Restore' : 'Remove'}</button>}</td>
            </tr>; })}
            {!stories?.items.length && <tr><td colSpan={8} className="ac-empty">No stories match your search.</td></tr>}
          </tbody></table>
        </Directory>}

        {section === 'reports' && <section className="ac-panel ac-directory">
          <div className="ac-panel-heading"><div><span className="ac-kicker">Trust and safety</span><h2>Content reports</h2><p>Review reports individually. Decisions are recorded with your administrator ID.</p></div><span className="ac-count" aria-live="polite">{error ? 'Count unavailable' : loading || reportResultKey !== directoryKey ? 'Counting…' : storyCount(reports?.total)}</span></div>
          <div className="ac-filters"><label className="ac-select"><span>Status</span><select value={filter} onChange={event => { setFilter(event.target.value); setPage(0); setReviewId(null); }}>
            {[['PENDING','Pending'],['ALL','All'],['RESOLVED','Resolved'],['DISMISSED','Dismissed']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select></label></div>
          {moderationPageSummary()}
          {actionMessage && <p ref={reportReceipt} tabIndex={-1} className="ac-action-message focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status">{actionMessage}</p>}
          {loading ? <Loading /> : error ? <ErrorState message={error} retry={retrySection} /> : <>
            <div className="ac-reports">{reports?.items.map(report => {
              const title = typeof report.targetTitle === 'string' ? decodeDisplayEntities(report.targetTitle).trim() : '';
              const reportedName = typeof report.reportedUsername === 'string' ? decodeDisplayEntities(report.reportedUsername).trim() : '';
              const reporterName = typeof report.reporterUsername === 'string' ? decodeDisplayEntities(report.reporterUsername).trim() : '';
              const ticket = reportTicketLabel(report);
              const reviewContextId = `ac-review-context-${encodeURIComponent(report.id)}`;
              const reportTargetKnown = typeof report.targetId === 'string' && Boolean(report.targetId.trim());
              const hasDirectTargetAction = report.targetType === 'BOOK' || report.targetType === 'USER';
              const decisionKnown = report.status === 'RESOLVED' || report.status === 'DISMISSED';
              const statusKnown = report.status === 'PENDING' || decisionKnown;
              return <article key={report.id} className="ac-report">
              <div className="ac-report-head"><span className="ac-kicker"><bdi dir="auto">{ticket || "Report reference unavailable"}</bdi> · {date(report.createdAt)}</span><Badge text={statusKnown ? report.status : 'Decision status unavailable'} tone={statusKnown ? undefined : 'neutral'} /></div>
              <h3 dir="auto" className="[overflow-wrap:anywhere]">{title || untitledReportTargets.get(report.targetType) || 'Report target unavailable'}</h3>
              <p className="[overflow-wrap:anywhere]"><bdi dir="auto">{reportCategoryLabel(report.category)}</bdi> · Reported member: <bdi dir="auto">{reportedName || 'Unknown'}</bdi> · Submitted by <bdi dir="auto">{reporterName || 'Unknown'}</bdi></p>
              <blockquote dir="auto" className="text-start [unicode-bidi:plaintext]">{report.description || 'No additional details provided.'}</blockquote>
              {report.status === 'PENDING' && (report.targetType === 'COMMUNITY_POST' || report.targetType === 'COMMUNITY_COMMENT') ? <div className="ac-community-handoff"><p>Community posts and comments are handled by the existing moderation workflow, which records content actions and audit history.</p><a className="ac-text-button" href="/community">Open Community, then select the Moderation desk shield icon <ArrowRight size={16} /></a></div> : report.status === 'PENDING' ? <>
                {hasDirectTargetAction && !reportTargetKnown && <p className="ac-muted">
                  {report.targetType === 'BOOK' ? 'This report does not identify a story to remove.' : 'This report does not identify an account to suspend.'} You can still review the report.
                </p>}
                {hasDirectTargetAction && reportTargetKnown && <button className="ac-outline ac-report-action" type="button" onClick={() => setDecisionTarget({
                  kind: report.targetType === 'BOOK' ? 'BOOK' : 'USER', id: report.targetId,
                  label: report.targetType === 'USER' ? reportedName || title || report.targetId : title || report.targetId,
                  action: report.targetType === 'BOOK' ? 'REMOVE' : 'SUSPEND', reportId: report.id,
                })}>{report.targetType === 'BOOK' ? 'Remove reported story' : 'Suspend reported account'} <ArrowRight size={15} /></button>}
                {reviewId === report.id ? <div className="ac-review-form"><p id={reviewContextId} className="mb-2 text-sm font-semibold [overflow-wrap:anywhere]">{ticket ? <>Reviewing report <bdi dir="auto">{ticket}</bdi></> : 'Reviewing this report'}{title && <> · <bdi dir="auto">{title}</bdi></>}</p><label htmlFor="ac-reason">Decision reason (required, minimum 10 characters)</label>
                  <textarea id="ac-reason" ref={reviewReasonField} dir="auto" className="text-start [unicode-bidi:plaintext]" disabled={saving} maxLength={REPORT_REASON_MAX} value={reason}
                    aria-describedby={[reviewContextId, 'ac-reason-count', reasonPasteBlocked ? 'ac-reason-paste' : '', reviewError ? 'ac-review-error' : ''].filter(Boolean).join(' ')}
                    onChange={event => { setReportReason(report.id, event.target.value); setReviewError(''); setReasonPasteBlocked(false); }}
                    onKeyDown={event => {
                      if (!reasonPasteBlocked || event.key !== 'Escape' || event.defaultPrevented || event.altKey || event.ctrlKey
                        || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                      event.preventDefault();
                      event.stopPropagation();
                      setReasonPasteBlocked(false);
                    }}
                    onPaste={event => {
                      const field = event.currentTarget;
                      const pasted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
                      if (field.value.length - (field.selectionEnd - field.selectionStart) + pasted.length <= REPORT_REASON_MAX) return;
                      event.preventDefault();
                      setReasonPasteBlocked(true);
                      setReasonPasteAttempt(value => value + 1);
                    }} placeholder="Write a specific reason for this decision." />
                  <p id="ac-reason-count" className="ac-muted">{number(reason.length)} / {number(REPORT_REASON_MAX)} characters</p>
                  {reasonPasteBlocked && <p ref={reasonPasteNotice} className="flex flex-wrap items-center gap-2">
                    <span id="ac-reason-paste" role="status">Nothing was pasted. Decision reasons can be up to {number(REPORT_REASON_MAX)} characters.</span>
                    <button type="button" disabled={saving} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => {
                      setReasonPasteBlocked(false);
                      const field = reviewReasonField.current;
                      field?.focus({ preventScroll: true });
                      if (field) requestAnimationFrame(() => {
                        if (!field.isConnected || document.activeElement !== field) return;
                        const box = field.getBoundingClientRect();
                        const viewport = window.visualViewport;
                        const top = (viewport?.offsetTop ?? 0) + 12;
                        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12;
                        if (box.top < top || box.bottom > bottom) field.scrollIntoView({ block: 'center', behavior: 'instant' });
                      });
                    }}>Dismiss paste warning</button>
                  </p>}
                  <div><button type="button" className="ac-primary aria-disabled:opacity-60 aria-disabled:cursor-wait" disabled={reason.trim().length < 10} aria-disabled={saving || undefined} aria-describedby={[reviewContextId, saving ? "ac-review-progress" : reviewError ? "ac-review-error" : ""].filter(Boolean).join(" ")} onClick={event => void review(report.id, 'RESOLVED', event.currentTarget, event.detail === 0)}><CheckCircle2 size={16} /> Resolve</button>
                  <button type="button" className="aria-disabled:opacity-60 aria-disabled:cursor-wait" disabled={reason.trim().length < 10} aria-disabled={saving || undefined} aria-describedby={[reviewContextId, saving ? "ac-review-progress" : reviewError ? "ac-review-error" : ""].filter(Boolean).join(" ")} onClick={event => void review(report.id, 'DISMISSED', event.currentTarget, event.detail === 0)}><XCircle size={16} /> Dismiss</button>
                  <button type="button" disabled={saving} onClick={event => {
                    if (event.detail === 0) pendingReviewFocus.current = { id: report.id, target: 'trigger' };
                    setReviewId(null); setReasonPasteBlocked(false);
                  }}>{reason.trim() ? 'Close and keep draft' : 'Cancel'}</button>
                  {reason.trim() && <button type="button" disabled={saving} onClick={() => setDiscardReviewId(report.id)}>Discard draft reason</button>}</div>
                  {reviewError && <p id="ac-review-error" dir="auto" className="ac-decision-error mt-3 [overflow-wrap:anywhere]" role="alert">{reviewError}</p>}
                  {saving && <p id="ac-review-progress" role="status">Recording this decision…</p>}</div>
                : <button className="ac-outline inline-flex min-h-11 max-w-full items-center gap-2 text-start" type="button" disabled={saving} ref={button => {
                    if (button) reviewTriggers.current.set(report.id, button);
                    else reviewTriggers.current.delete(report.id);
                  }} onClick={event => {
                    if (event.detail === 0) pendingReviewFocus.current = { id: report.id, target: 'reason' };
                    setReviewId(report.id); setReviewError(''); setReasonPasteBlocked(false);
                  }}><span className="min-w-0 [overflow-wrap:anywhere]">{reasonDrafts.get(report.id)?.trim() ? 'Resume draft review' : 'Review report'}</span><ArrowRight size={16} className="shrink-0" aria-hidden="true" /></button>}
              </> : decisionKnown ? <div className="ac-resolution"><CheckCircle2 size={16} className="shrink-0" aria-hidden="true" /><span dir="auto" className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{(typeof report.resolutionReason === 'string' ? decodeDisplayEntities(report.resolutionReason).trim() : '') || 'Decision recorded. Reason unavailable.'}</span></div> : <p className="ac-muted">WordWeft couldn’t confirm a decision for this report.</p>}
            </article>; })}
              {!reports?.items.length && <div className="ac-empty">
                <p role="status">{reportPageIncomplete ? 'This page didn’t return any reports, but the queue isn’t empty.'
                  : reportsPastEnd ? 'There are no reports on this page anymore.' : 'No reports in this queue.'}</p>
                {reportPageIncomplete && <button type="button" className="ac-outline mt-2" data-admin-incomplete-retry onClick={retrySection}>Retry this page</button>}
              </div>}
            </div>
            {reports && <Pager page={page} total={reports.total} size={reports.size} countSummary={moderationCountSummary(reportedQueueTotal, reports.size, reports.items.length, 'report', 'reports')} onChange={goToModerationPage} />}
          </>}
        </section>}

        {section === 'audit' && <section className="ac-panel ac-directory"><div className="ac-panel-heading"><div><span className="ac-kicker">Accountability</span><h2>Moderation history</h2><p>Staff actions recorded in the existing moderation audit collection. Decisions include the acting admin ID, time and reason.</p></div>{!loading && !error && auditResultKey === directoryKey && reportedAuditTotal !== null && <span className="ac-count">{number(reportedAuditTotal)}</span>}</div>
          {moderationPageSummary()}
          {loading ? <Loading /> : error ? <ErrorState message={error} retry={retrySection} /> : <><AdminTableScroll title="Moderation history"><table className="ac-table"><thead><tr><th>When</th><th>Action</th><th>Target</th><th>Actor</th><th>Reason / internal note</th></tr></thead><tbody>
            {audit?.items.map((row, index) => {
              const action = auditText(row.action);
              const labels = auditActivityLabels(auditText(row.targetType), action);
              return <tr key={`${auditText(row.targetId)}-${auditText(row.createdAt)}-${index}`}>
                <td><AuditTime value={row.createdAt} /></td>
                <td><Badge text={labels.action || 'Action unavailable'} tone={action ? action.toLowerCase() : 'neutral'} /></td>
                <td><bdi>{labels.target || 'Target type unavailable'}</bdi> · <bdi>{auditText(row.targetId) || 'Target ID unavailable'}</bdi></td>
                <td><bdi>{auditText(row.actorId) || 'Actor unavailable'}</bdi></td>
                <td dir="auto" className="ac-audit-reason text-start">{auditText(row.reason) ? row.reason : 'Reason unavailable'}</td>
              </tr>;
            })}
            {!audit?.items.length && <tr><td colSpan={5} className="ac-empty">
              <p role="status">{auditPageIncomplete ? 'This page didn’t return any activity, but the log isn’t empty.'
                : auditPastEnd ? 'There are no records on this page anymore.' : 'No moderation actions recorded.'}</p>
              {auditPageIncomplete && <button type="button" className="ac-outline mt-2" data-admin-incomplete-retry onClick={retrySection}>Retry this page</button>}
            </td></tr>}
          </tbody></table></AdminTableScroll>
          {audit && <Pager page={page} total={audit.total} size={30} countSummary={moderationCountSummary(reportedAuditTotal, 30, audit.items.length, 'record', 'records')} onChange={goToModerationPage} />}
          </>}
        </section>}

        {section === 'settings' && <div className="ac-settings-grid">
          <section className="ac-panel"><span className="ac-kicker">Account security</span><h2>Administrator access</h2><p>Only accounts with the server-assigned <code>ROLE_ADMIN</code> role can access the console APIs. No self-service role changes are available.</p><div className="ac-settings-foot"><LockKeyhole size={18} /> Access controlled by Spring Security</div></section>
          <section className="ac-panel"><span className="ac-kicker">Editorial workflow</span><h2>Founding Writers</h2><p>Review writer applications, download submitted manuscripts and manage application decisions in the existing review desk.</p><a ref={writerOperationsLink} className="ac-text-button focus-visible:outline focus-visible:outline-2" href="/admin/founding-writers" onClick={event => rememberWriterShortcut(event, 'operations')}>Open writer applications <ArrowRight size={17} /></a></section>
          <section className="ac-panel"><span className="ac-kicker">Platform moderation</span><h2>Report handling</h2><p>Each report can be resolved or dismissed once, with a reason and an admin audit ID. Content removal is a separate editorial action.</p><button className="ac-text-button" type="button" onClick={event => navigate('reports', event.detail === 0 ? event.currentTarget : undefined)}>Review report queue <ArrowRight size={17} /></button></section>
          <section className="ac-panel"><span className="ac-kicker">Deployment</span><h2>Operational configuration</h2><p>Infrastructure credentials, payment settings and secrets are intentionally not exposed or editable from the browser.</p><a className="ac-text-button flex-wrap" href="https://github.com/VelvetCascade/WordWeftV2/blob/production/docs/DEPLOYMENT.md" target="_blank" rel="noopener noreferrer" aria-label="Deployment instructions (opens GitHub in a new tab)">Deployment instructions <span className="inline-flex items-center gap-1 text-xs">(new tab)<ArrowUpRight size={15} aria-hidden="true" /></span></a></section>
        </div>}

        <footer className="ac-footer"><ShieldCheck size={15} /> Restricted administrative data · Do not share screenshots containing member emails.</footer>
      </div>
    </div>
    {discardReviewId !== null && <ConfirmDialog isOpen
      title="Discard this draft reason?"
      message="This removes the reason you typed for this report. The report remains pending and no decision is sent."
      cancelLabel="Keep draft"
      confirmLabel="Discard draft"
      tone="warning"
      onCancel={() => setDiscardReviewId(null)}
      onConfirm={() => {
        pendingReviewFocus.current = { id: discardReviewId, target: 'trigger' };
        setReviewId(null); setReportReason(discardReviewId, ''); setReasonPasteBlocked(false); setDiscardReviewId(null);
      }} />}
    {decisionTarget && <AdminDecisionModal target={decisionTarget}
      onClose={() => setDecisionTarget(null)} onComplete={decisionComplete} />}
  </div>;
};
