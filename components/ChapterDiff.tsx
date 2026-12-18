import React, { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { chapterDiff, chapterMetadataChanges, changedWords, diffGroups, manuscriptLines, type ChapterSnapshot, type DiffRow } from '../utils/chapterComparison';
import '../styles/chapter-comparison.css';

function revealManuscriptFocus(target: HTMLElement, block: ScrollLogicalPosition = 'nearest') {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block, behavior: 'instant' });
    const manuscript = target.closest<HTMLElement>('.ww-diff-manuscript');
    const labels = manuscript?.querySelector('.ww-diff-column-labels');
    if (manuscript && labels) {
        const covered = labels.getBoundingClientRect().bottom - target.getBoundingClientRect().top;
        if (covered > 0) manuscript.scrollTop -= covered + 2;
    }
}

function UnchangedLines({ rows, render }: { rows: DiffRow[]; render: (rows: DiffRow[], focusRow?: number) => React.ReactNode }) {
    const [open, setOpen] = useState(false), [limit, setLimit] = useState(100);
    const [focusRow, setFocusRow] = useState<number>();
    const details = useRef<HTMLDetailsElement>(null);
    useLayoutEffect(() => {
        if (focusRow === undefined || !open) return;
        const row = details.current?.querySelector<HTMLElement>('.ww-diff-row[tabindex="-1"]');
        if (row) revealManuscriptFocus(row);
    }, [focusRow]);
    const nextCount = Math.min(100, rows.length - limit);
    return <details ref={details} className="ww-diff-context" onToggle={event => setOpen(event.currentTarget.open)} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        const summary = event.currentTarget.querySelector('summary');
        if (!summary) return;
        revealManuscriptFocus(summary, 'center');
    }}><summary>{open ? "Hide" : "Show"} {rows.length.toLocaleString()} unchanged {rows.length === 1 ? 'line' : 'lines'}</summary>
        {open && <>{render(rows.slice(0, limit), focusRow)}{limit < rows.length && <button type="button" className="ww-release-comparison-button" onClick={event => { if (event.detail === 0) setFocusRow(limit); setLimit(value => value + 100); }}>Show next {nextCount.toLocaleString()} unchanged {nextCount === 1 ? 'line' : 'lines'}</button>}</>}
    </details>;
}

function CompleteVersionText({ value, label }: { value: ChapterSnapshot | null; label: string }) {
    const ref = useRef<HTMLDivElement>(null);
    const hint = useId();
    const [canScroll, setCanScroll] = useState(false);
    const lines = useMemo(() => {
        if (!value) return [{ text: 'Not previously published.', direction: 'auto' as const }];
        const manuscript = manuscriptLines(value.content);
        return manuscript.some(line => line.text.trim()) ? manuscript : [{ text: 'No manuscript text in this version.', direction: 'auto' as const }];
    }, [value]);
    useLayoutEffect(() => {
        const area = ref.current;
        if (!area) return;
        const measure = () => setCanScroll(area.clientHeight > 0 && area.scrollHeight > area.clientHeight + 1);
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(area);
        return () => observer.disconnect();
    }, [lines]);
    return <>{canScroll && <p id={hint} className="mb-1 text-xs">Scroll to read the rest of this version.</p>}<div ref={ref} role="region" aria-label={`${label} manuscript`} dir="auto" className="text-start focus-visible:outline focus-visible:outline-2" tabIndex={canScroll ? 0 : undefined} aria-describedby={canScroll ? hint : undefined}>{lines.map((line, index) => <p key={index} dir={line.direction ?? "auto"} className="text-start">{line.text || "\u00a0"}</p>)}</div></>;
}

/** One readable comparison for recovery points, current edits and release review. */
export function ChapterDiff({ before, after, beforeLabel, afterLabel, compareReaderDetails = true }: {
    before: ChapterSnapshot | null; after: ChapterSnapshot; beforeLabel: string; afterLabel: string; compareReaderDetails?: boolean;
}) {
    const diff = useMemo(() => chapterDiff(before?.content || '', after.content), [before?.content, after.content]);
    const metadata = useMemo(() => chapterMetadataChanges(before || { title: '', content: '' }, after).filter(change => compareReaderDetails || change.label === 'Title'), [before, after, compareReaderDetails]);
    const groups = useMemo(() => diffGroups(diff.rows), [diff.rows]);
    const formattingLineCount = useMemo(() => {
        if (!diff.added || diff.added !== diff.deleted || diff.simplified) return 0;
        const oldLines = diff.rows.filter(row => row.kind !== 'add');
        const newLines = diff.rows.filter(row => row.kind !== 'delete');
        // Compare the entire wording in order, so a moved sentence is not mistaken for formatting.
        if (oldLines.length !== newLines.length || oldLines.some((row, index) => row.line.text !== newLines[index].line.text)) return 0;
        return oldLines.filter((row, index) => row.line.signature !== newLines[index].line.signature).length;
    }, [diff]);
    const manuscriptRef = useRef<HTMLDivElement>(null);
    const highlights = useMemo(() => {
        const result = new Map<DiffRow, ReturnType<typeof changedWords>['before']>();
        // Pair changed paragraphs in each edit run, never across unchanged prose.
        for (let start = 0; start < diff.rows.length;) {
            if (diff.rows[start].kind === 'equal') { start++; continue; }
            let end = start;
            while (end < diff.rows.length && diff.rows[end].kind !== 'equal') end++;
            const deleted = diff.rows.slice(start, end).filter(row => row.kind === 'delete');
            const added = diff.rows.slice(start, end).filter(row => row.kind === 'add');
            if (deleted.length <= 100 && added.length <= 100) deleted.slice(0, added.length).forEach((row, index) => {
                const words = changedWords(row.line.text, added[index].line.text);
                result.set(row, words.before); result.set(added[index], words.after);
            });
            start = end;
        }
        return result;
    }, [diff.rows]);
    const lineNumber = new Intl.NumberFormat(undefined, { useGrouping: false });
    const renderRows = (rows: DiffRow[], focusRow?: number) => rows.map((row, index) => <div tabIndex={index === focusRow || row.kind !== "equal" ? -1 : undefined} className={`ww-diff-row ww-diff-${row.kind}`} key={`${row.before || '-'}:${row.after || '-'}:${index}`}>
        <span className="ww-diff-number">{row.before ? <><span className="sr-only">{beforeLabel} line {lineNumber.format(row.before)}</span><span aria-hidden="true">{lineNumber.format(row.before)}</span></> : null}</span>
        <span className="ww-diff-number">{row.after ? <><span className="sr-only">{afterLabel} line {lineNumber.format(row.after)}</span><span aria-hidden="true">{lineNumber.format(row.after)}</span></> : null}</span>
        <span className="ww-diff-sign"><span className="sr-only">{row.kind === 'add' ? (formattingLineCount ? 'New formatting: ' : 'Added: ') : row.kind === 'delete' ? (formattingLineCount ? 'Previous formatting: ' : 'Deleted: ') : 'Unchanged: '}</span><span aria-hidden="true">{row.kind === 'add' ? '+' : row.kind === 'delete' ? '−' : ' '}</span></span>
        <div className="ww-diff-prose">{row.line.annotations.length > 0 && <small>{row.line.annotations.join(' · ')}</small>}
            <span dir={row.line.direction ?? 'auto'} className={`block text-start${!row.line.direction || row.line.direction === 'auto' ? ' [unicode-bidi:plaintext]' : ''}`}>{highlights.has(row) ? highlights.get(row)!.map((part, i) => part.changed ? <mark key={i}>{part.text}</mark> : part.text) : row.line.text.trim() ? row.line.text : <em>Empty paragraph</em>}</span>
        </div>
    </div>);
    return <section className="ww-chapter-diff" aria-label="Chapter differences">
        <header className="ww-diff-heading"><div><strong>{beforeLabel}</strong><span aria-hidden="true"> → </span><strong>{afterLabel}</strong></div><div className="ww-diff-counts">{formattingLineCount ? <span>Formatting changed on {formattingLineCount.toLocaleString()} {formattingLineCount === 1 ? "line" : "lines"}</span> : <><span className="ww-diff-added">+{diff.added.toLocaleString()} added</span><span className="ww-diff-deleted">−{diff.deleted.toLocaleString()} deleted</span></>}</div></header>
        <p className="ww-diff-help">{formattingLineCount ? "The manuscript wording is unchanged." : "Paragraphs and story elements are numbered as lines."} Formatting changes appear beside the passage.</p>
        {metadata.length > 0 && <details className="ww-diff-details" open={!diff.added && !diff.deleted} onKeyDown={event => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            const summary = event.currentTarget.querySelector('summary');
            summary?.focus({ preventScroll: true });
            summary?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }}><summary>{metadata.length.toLocaleString()} chapter {metadata.length === 1 ? 'detail' : 'details'} changed · {metadata.map(change => change.label.toLowerCase()).join(', ')}</summary><dl className="ww-diff-metadata">{metadata.map(change => <div key={change.label}><dt>{change.label}</dt><dd>{before && <div className="ww-diff-delete"><span className="ww-diff-sign" aria-label="Deleted">−</span><bdi dir="auto" className="[overflow-wrap:anywhere]">{change.before}</bdi></div>}<div className="ww-diff-add"><span className="ww-diff-sign" aria-label="Added">+</span><bdi dir="auto" className="[overflow-wrap:anywhere]">{change.after}</bdi></div></dd></div>)}</dl></details>}
        {!diff.added && !diff.deleted && <p className="ww-diff-empty">{metadata.length ? 'Chapter text and formatting are unchanged.' : compareReaderDetails ? 'No changes between these versions.' : 'No title or manuscript changes between these versions.'}</p>}
        {diff.simplified && <p className="ww-diff-help" role="status">Large rewrite: the changed portion is shown as a complete replacement.</p>}
        {(diff.added > 0 || diff.deleted > 0) && <button type="button" className="my-2 min-h-11 rounded font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={() => {
            const manuscript = manuscriptRef.current;
            const first = manuscript?.querySelector<HTMLElement>('.ww-diff-row:not(.ww-diff-equal)');
            if (!manuscript || !first) return;
            revealManuscriptFocus(first);
        }}>Go to first change</button>}
        {diff.rows.length > 0 && <div ref={manuscriptRef} className="ww-diff-manuscript" role="region" aria-label="Manuscript changes" tabIndex={0}>
            <div className="ww-diff-column-labels" aria-hidden="true"><span>Old</span><span>New</span><span /><span>Manuscript</span></div>
            {groups.map((group, index) => group.kind === 'context' ? <UnchangedLines key={index} rows={group.rows} render={renderRows} /> : <React.Fragment key={index}>{renderRows(group.rows)}</React.Fragment>)}
        </div>}
        <details className="ww-diff-complete" onKeyDown={event => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.open) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            const summary = event.currentTarget.querySelector('summary');
            summary?.focus({ preventScroll: true });
            summary?.scrollIntoView({ block: 'nearest' });
        }}><summary onClick={event => {
            const summary = event.currentTarget;
            if (summary.closest('details')?.open) return;
            const keyboard = event.detail === 0;
            requestAnimationFrame(() => {
                const details = summary.closest('details');
                const firstHeading = details?.querySelector<HTMLElement>('.ww-diff-copies h4');
                if (!details?.open || !firstHeading || (keyboard && document.activeElement !== summary)) return;
                const pane = summary.closest<HTMLElement>('.ww-release-review-body, .ww-editor-publish-review, .ww-version-dialog');
                if (!pane) return;
                const view = window.visualViewport;
                const frame = pane.getBoundingClientRect();
                const header = pane.querySelector(':scope > header');
                const stickyEdge = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
                const top = Math.max(frame.top + pane.clientTop, stickyEdge, view?.offsetTop ?? 0) + 4;
                const bottom = Math.min(frame.top + pane.clientTop + pane.clientHeight, (view?.offsetTop ?? 0) + (view?.height ?? window.innerHeight)) - 4;
                const heading = firstHeading.getBoundingClientRect();
                const firstLine = firstHeading.parentElement?.querySelector('p');
                const lineBox = firstLine?.getBoundingClientRect();
                const lineHeight = firstLine ? Number.parseFloat(getComputedStyle(firstLine).lineHeight) || 0 : 0;
                const opening = lineBox ? lineBox.top + Math.min(lineHeight || lineBox.height, lineBox.height) : heading.bottom;
                const control = summary.getBoundingClientRect();
                if (opening > bottom || control.top < top) {
                    const wanted = Math.max(0, opening - bottom);
                    const shift = opening - control.top > bottom - top ? control.top - top
                        : control.top < top ? control.top - top : Math.min(wanted, control.top - top);
                    if (shift) pane.scrollBy({ top: shift, behavior: 'instant' });
                }
            });
        }}>{before ? 'Read complete versions' : `Read complete ${afterLabel.toLocaleLowerCase()}`}</summary><div className={`ww-diff-copies${before ? '' : ' !grid-cols-1'}`}>{[...(before ? [{ value: before, label: beforeLabel }] : []), { value: after, label: afterLabel }].map(({ value, label }) => <section key={label}><h4>{label}</h4><CompleteVersionText value={value} label={label} /></section>)}</div></details>
    </section>;
}
