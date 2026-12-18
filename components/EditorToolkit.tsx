import React, { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey, TextSelection, NodeSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Search, ListTree, Link as LinkIcon, NotebookPen, X, ChevronUp, ChevronDown } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { revealPlanningFieldFeedback } from '../utils/planningTools';
import { ConfirmDialog } from './ConfirmDialog';
import { editorOutline, findEditorMatches, replaceEditorMatches, removeEditorBlockFormatting, continueAfterEditorBlock } from '../utils/editorTools';
import { useWriterEditorState } from '../hooks/useWriterEditorState';
import { mapEditorEntryTarget, type EditorEntryTarget } from '../utils/editorEntryTarget';

const editorSignals = new WeakMap<Editor, EventTarget>();
function signalsFor(editor: Editor) {
    if (!editorSignals.has(editor)) editorSignals.set(editor, new EventTarget());
    return editorSignals.get(editor)!;
}

/** Prevent a pointer press on formatting controls from collapsing the manuscript
 * selection before the click, including touch and pen input. Keyboard remains native. */
export const preserveEditorSelection = (event: React.PointerEvent) => { if (event.button === 0) event.preventDefault(); };

export function EditorBlockActions({ editor }: { editor: Editor }) {
    const context = useWriterEditorState(editor);
    const options = [{ name: 'table', label: 'Table' }, { name: 'details', label: 'Collapsible section' }, { name: 'pullQuote', label: 'Pull quote' }, { name: 'codeBlock', label: 'Code block' }, { name: 'blockquote', label: 'Blockquote' }];
    const active = options.find(option => context?.block === option.name);
    if (!active) return null;
    const run = (remove: boolean) => {
        const transaction = remove ? removeEditorBlockFormatting(editor.state, active.name) : continueAfterEditorBlock(editor.state, active.name);
        if (transaction) editor.view.dispatch(transaction);
        editor.commands.focus();
    };
    return <div className="rte-atmosphere-context rte-block-context" role="group" aria-label={`${active.label} actions`}>
        <span>{active.label}</span>
        <button type="button" onPointerDown={preserveEditorSelection} onClick={() => run(false)}>Continue after block</button>
        <button type="button" onPointerDown={preserveEditorSelection} onClick={() => run(true)}>Remove block formatting</button>
        <small>Your words stay unchanged</small>
    </div>;
}

function selectionSupportsLinks(editor: Editor, from: number, to: number): boolean {
    let linkableText = false;
    editor.state.doc.nodesBetween(from, to, (node, _position, parent) => {
        if (node.isText && parent?.type.allowsMarkType(editor.schema.marks.link)) linkableText = true;
    });
    return linkableText;
}

export function EditorEntryButton({ editor, kind, children, shortcut = false }: { editor: Editor; kind: 'link' | 'footnote'; children?: React.ReactNode; shortcut?: boolean }) {
    const context = useWriterEditorState(editor);
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState('');
    const [feedback, setFeedback] = useState<{ kind: 'input' | 'selection'; message: string } | null>(null);
    const error = feedback?.message;
    const updateValue = (next: string) => {
        setValue(next);
        setFeedback(current => current?.kind === 'input' ? null : current);
    };
    const selection = useRef<EditorEntryTarget>({ from: 0, to: 0, notePosition: null, deleted: false });
    const formOpen = useRef(false);
    const [editingNote, setEditingNote] = useState(false);
    const [editingLink, setEditingLink] = useState(false);
    const [linkSelectionProblem, setLinkSelectionProblem] = useState<'empty' | 'unsupported' | null>(null);
    const id = useId();
    const close = () => { formOpen.current = false; setOpen(false); };
    const dialog = useDialog(open, close);
    useLayoutEffect(() => {
        if (open && feedback?.kind === 'input') {
            const pane = dialog.current;
            const input = pane?.querySelector<HTMLElement>('[aria-invalid="true"]');
            input?.focus();
            if (pane && input) revealPlanningFieldFeedback(input, `${id}-error`, { element: pane, stickyStart: ':scope > header', inset: 4 });
        }
    }, [dialog, feedback, id, kind, open]);
    const start = () => {
        const selected = editor.state.selection;
        const note = kind === 'footnote' && selected instanceof NodeSelection && selected.node.type.name === 'footnote' ? selected.node : null;
        selection.current = { from: selected.from, to: selected.to, notePosition: note ? selected.from : null, deleted: false };
        setEditingNote(!!note);
        const existingLink = kind === 'link' ? editor.getAttributes('link').href || '' : '';
        setEditingLink(Boolean(existingLink));
        setLinkSelectionProblem(kind !== 'link' || existingLink ? null : selected.empty ? 'empty'
            : !selectionSupportsLinks(editor, selected.from, selected.to) ? 'unsupported' : null);
        setValue(kind === 'link' ? existingLink : note?.attrs.note || '');
        setFeedback(null); formOpen.current = true; setOpen(true);
    };
    useEffect(() => {
        const followTarget = ({ transaction }: { transaction: import('@tiptap/pm/state').Transaction }) => {
            if (formOpen.current) selection.current = mapEditorEntryTarget(selection.current, transaction);
        };
        editor.on('transaction', followTarget);
        return () => { editor.off('transaction', followTarget); formOpen.current = false; };
    }, [editor]);
    useEffect(() => {
        if (kind !== 'link' || !shortcut) return;
        const listener = () => start();
        const signals = signalsFor(editor);
        signals.addEventListener('add-link', listener);
        return () => signals.removeEventListener('add-link', listener);
    }, [editor, kind, shortcut]);
    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (selection.current.deleted) { setFeedback({ kind: 'selection', message: 'The selected content changed while this form was open. Close it and select the content again.' }); return; }
        const input = value.trim();
        if (kind === 'link' && input) {
            if (!editingLink && selection.current.from === selection.current.to) {
                setFeedback({ kind: 'selection', message: 'No link was added. Close this form and select the words you want to link.' });
                return;
            }
            if (/^[a-z][a-z\d+.-]*:\/\//i.test(input) && !/^https?:/i.test(input)) {
                setFeedback({ kind: 'input', message: 'This link type isn’t supported. Use an HTTP or HTTPS address, or enter an email link, phone link, or page anchor.' });
                return;
            }
            if (input === '#') {
                setFeedback({ kind: 'input', message: 'Add a section name after #, such as #next-section. A number sign by itself does not point to a section.' });
                return;
            }
            const bareEmail = /^[a-z\d.!'+_-]+@(?:[a-z\d-]+\.)+[a-z\d-]+$/i.test(input);
            const candidate = /^(https?:|mailto:|tel:|\/|#)/i.test(input) ? input
                : bareEmail ? `mailto:${input}` : `https://${input}`;
            if (/^tel:/i.test(candidate) && !/\d/u.test(candidate.slice(4))) {
                setFeedback({ kind: 'input', message: 'Enter a phone number with at least one digit after tel:.' });
                return;
            }
            if (!/^(https?:\/\/[^\s/]+[^\s]*|mailto:[^\s@]+@[^\s@]+|tel:[+\d\s()-]+|\/[^\s]*|#[^\s]*)$/i.test(candidate)) {
                setFeedback({ kind: 'input', message: 'Enter a valid web address, email link, or page anchor.' }); return;
            }
            if (/^https?:/i.test(candidate)) {
                try { new URL(candidate); } catch {
                    setFeedback({ kind: 'input', message: 'Enter a valid web address, email link, or page anchor.' }); return;
                }
            }
            if (!editingLink) {
                const { from, to } = selection.current;
                if (!selectionSupportsLinks(editor, from, to)) {
                    setFeedback({ kind: 'selection', message: 'No link was added. This selection doesn’t support links. Select regular manuscript text instead.' });
                    return;
                }
            }
            const chain = editor.chain().focus().setTextSelection(selection.current);
            // Expand a caret to its existing link, but respect an explicit text selection.
            if (selection.current.from === selection.current.to) chain.extendMarkRange('link');
            chain.setLink({ href: candidate }).run();
        } else if (kind === 'link') {
            if (!editingLink) return;
            const chain = editor.chain().focus().setTextSelection(selection.current);
            if (selection.current.from === selection.current.to) chain.extendMarkRange('link');
            chain.unsetLink().run();
        } else {
            if (!input) { setFeedback({ kind: 'input', message: 'Write a note before adding it.' }); return; }
            if (selection.current.notePosition !== null) {
                const position = selection.current.notePosition;
                if (editor.state.doc.nodeAt(position)?.type.name !== 'footnote') { setFeedback({ kind: 'selection', message: 'This note moved. Close this form and select it again.' }); return; }
                editor.chain().focus().setNodeSelection(position).command(({ tr }) => { closeHistory(tr); return true; }).updateAttributes('footnote', { note: input }).setNodeSelection(position).run();
            } else {
                // A footnote belongs after the selected words; it never replaces them.
                const end = editor.state.doc.resolve(selection.current.to);
                const marker = editor.schema.nodes.footnote;
                if (!marker || !end.parent.canReplaceWith(end.index(), end.index(), marker)) {
                    setFeedback({ kind: 'selection', message: 'No footnote was added. This part of the manuscript doesn’t support footnotes. Copy your note, then choose regular manuscript text.' });
                    return;
                }
                const added = editor.chain().focus().setTextSelection(selection.current.to)
                    .command(({ tr }) => { closeHistory(tr); return true; })
                    .insertFootnote({ note: input }).run();
                // Keep the next typed words separate as well, so Undo does not remove the note.
                if (added) editor.view.dispatch(closeHistory(editor.state.tr));
            }
        }
        close(); requestAnimationFrame(() => editor.commands.focus());
    };
    return <>
        <button type="button" className={`rte-toolbar-btn ${kind === 'link' && editor.isActive('link') ? 'rte-toolbar-btn-active' : ''}`}
            data-tool-label={kind === 'link' ? 'Link' : 'Footnote'}
            onPointerDown={preserveEditorSelection} onClick={start} aria-label={kind === 'link' ? 'Add or edit link' : context?.footnote ? 'Edit footnote' : 'Add footnote'}
            title={kind === 'link' ? 'Add or edit link (Ctrl/Cmd+K)' : context?.footnote ? 'Edit footnote' : 'Add footnote'} aria-haspopup="dialog" aria-expanded={open}>
            {children || (kind === 'link' ? <LinkIcon size={16} /> : <NotebookPen size={16} />)}
        </button>
        {open && createPortal(<div className="rte-mood-backdrop" onMouseDown={event => event.target === event.currentTarget && close()}>
            <div ref={dialog} className={`rte-mood-dialog rte-entry-dialog${kind === 'link' ? ' rte-link-entry-dialog' : ''}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1}>
                <header><h2 id={`${id}-title`}>{kind === 'link' ? editingLink ? 'Edit link' : 'Add a link' : editingNote ? 'Edit footnote' : 'Add a footnote'}</h2><button type="button" onClick={close} aria-label="Close"><X size={20} /></button></header>
                {linkSelectionProblem ? <>
                    <p>{linkSelectionProblem === 'unsupported' ? 'This selection doesn’t support links. Select regular manuscript text instead.' : 'Select the words you want to link before adding an address.'}</p>
                    <div className="rte-entry-actions"><button type="button" data-dialog-focus onClick={() => {
                        close();
                        requestAnimationFrame(() => { if (!editor.isDestroyed) editor.commands.focus(); });
                    }}>Back to manuscript</button></div>
                </> : <>
                <p>{kind === 'link' ? (editingLink ? 'Link the selected words. Leave the address empty to remove the existing link.' : 'Enter an address to link the selected words.') : editingNote ? 'Update this note in place. The surrounding words stay unchanged.' : selection.current.from === selection.current.to ? 'Your note appears at the writing cursor and opens when a reader selects its marker.' : 'Your note appears after the selected words and opens when a reader selects its marker.'}</p>
                <form onSubmit={submit}>
                    <label htmlFor={`${id}-value`}>{kind === 'link' ? 'Web address' : 'Note text'}</label>
                    {kind === 'link' ? <input id={`${id}-value`} data-dialog-focus value={value} onChange={event => updateValue(event.target.value)} placeholder="https://example.com" inputMode="url" autoComplete="url" aria-describedby={error ? `${id}-error` : undefined} aria-invalid={feedback?.kind === 'input'} />
                        : <textarea id={`${id}-value`} data-dialog-focus dir="auto" rows={4} value={value} onChange={event => updateValue(event.target.value)} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={feedback?.kind === 'input'} />}
                    {error && <p id={`${id}-error`} role="alert" className="rte-tool-error">{error}</p>}
                    <div className="rte-entry-actions"><button type="button" onClick={close}>Cancel</button><button type="submit" disabled={kind === 'link' && !editingLink && !value.trim()}>{kind === 'link' ? editingLink && !value.trim() ? 'Remove link' : 'Save link' : editingNote ? 'Save note' : 'Add note'}</button></div>
                </form>
                </>}
            </div>
        </div>, document.body)}
    </>;
}

export function EditorFootnoteActions({ editor }: { editor: Editor }) {
    const context = useWriterEditorState(editor);
    const [removeTarget, setRemoveTarget] = useState<{ doc: typeof editor.state.doc; position: number; index: number } | null>(null);
    const [removeError, setRemoveError] = useState('');
    const openRemove = () => {
        const { selection, doc } = editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'footnote') return;
        setRemoveError('');
        setRemoveTarget({ doc, position: selection.from, index: selection.node.attrs.index });
    };
    const remove = () => {
        const { selection, doc } = editor.state;
        if (!removeTarget || editor.isDestroyed || !editor.isEditable || doc !== removeTarget.doc ||
            !(selection instanceof NodeSelection) || selection.from !== removeTarget.position || selection.node.type.name !== 'footnote') {
            setRemoveError('The selected footnote changed. Keep it, then select the footnote again.');
            return;
        }
        editor.view.dispatch(closeHistory(editor.state.tr).deleteSelection());
        setRemoveTarget(null);
        requestAnimationFrame(() => { if (!editor.isDestroyed) editor.commands.focus(); });
    };
    return <>
        {context?.footnote && <div className="rte-atmosphere-context rte-footnote-context" role="group" aria-label="Selected footnote">
            <span>Footnote {context.footnote.index}</span>
            <EditorEntryButton editor={editor} kind="footnote">Edit footnote</EditorEntryButton>
            <button type="button" onPointerDown={preserveEditorSelection} onClick={openRemove}>Remove footnote</button>
            <small>Your words stay unchanged</small>
        </div>}
        {removeTarget && createPortal(
            <ConfirmDialog isOpen title={`Remove footnote ${removeTarget.index}?`} message="This removes its marker and note text. The words in your chapter stay unchanged." confirmLabel="Remove footnote" cancelLabel="Keep footnote" error={removeError} onConfirm={remove} onCancel={() => setRemoveTarget(null)} />,
            document.body
        )}
    </>;
}

function collapsedEditorSummary(editor: Editor, position: number) {
    const node = editor.view.domAtPos(position).node;
    const origin = node instanceof Element ? node : node.parentElement;
    let summary: Element | null = null;
    for (let element = origin; element && editor.view.dom.contains(element); element = element.parentElement) {
        if (!(element instanceof HTMLDetailsElement) || element.open) continue;
        const candidate = element.querySelector(':scope > summary');
        // A closed section's summary is still visible unless another outer section hides it.
        if (candidate && !candidate.contains(origin)) summary = candidate;
    }
    return summary;
}

function openableEditorSection(summary: Element) {
    const details = summary.parentElement;
    const toggle = details?.previousElementSibling;
    return details instanceof HTMLDetailsElement && !details.open && details.id
        && toggle instanceof HTMLButtonElement && toggle.getAttribute('aria-controls') === details.id ? toggle : null;
}

export function EditorNavigation({ editor }: { editor: Editor }) {
    const [panel, setPanel] = useState<'find' | 'outline' | null>(null);
    const [query, setQuery] = useState('');
    const [composingQuery, setComposingQuery] = useState<string | null>(null);
    const queryCompositionActive = useRef(false);
    const applyQuery = (value: string) => { setQuery(value); setCurrent(0); setConfirmAll(false); setMessage(''); };
    const [replacement, setReplacement] = useState('');
    const [caseSensitive, setCaseSensitive] = useState(false);
    const [revision, setRevision] = useState(0);
    const describedFindRevision = useRef(revision);
    const [current, setCurrent] = useState(0);
    const [confirmAll, setConfirmAll] = useState(false);
    const [collapsedReplacementCount, setCollapsedReplacementCount] = useState(0);
    const [message, setMessage] = useState('');
    const [outlineNotice, setOutlineNotice] = useState('');
    const [findNotice, setFindNotice] = useState('');
    const [canOpenFindSection, setCanOpenFindSection] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const replaceAllButton = useRef<HTMLButtonElement>(null);
    const replacementMessage = useRef<HTMLParagraphElement>(null);
    const singleReplaceTrigger = useRef<HTMLButtonElement>(null);
    const confirmCancelButton = useRef<HTMLButtonElement>(null);
    const focusConfirmation = useRef(false);
    useLayoutEffect(() => {
        if (panel === 'find') return;
        focusConfirmation.current = false;
        queryCompositionActive.current = false;
        setComposingQuery(null);
        setConfirmAll(false);
    }, [panel]);
    useEffect(() => {
        if (!confirmAll || !focusConfirmation.current) return;
        focusConfirmation.current = false;
        confirmCancelButton.current?.focus();
    }, [confirmAll]);
    const region = useRef<HTMLDivElement>(null);
    const id = useId();
    const highlightKey = useMemo(() => new PluginKey('manuscriptFind'), []);
    const lastHighlights = useRef('');
    const matches = useMemo(() => findEditorMatches(editor.state.doc, query, caseSensitive), [editor, query, caseSensitive, revision]);
    const replaceableMatches = useMemo(() => {
        if (caseSensitive && query === replacement) return [];
        return matches.filter(({ from, to }) => {
            // Find ranges stay inside one textblock. Avoid walking the entire
            // chapter for each match when replacement text changes.
            const start = editor.state.doc.resolve(from);
            return start.parent.textBetween(start.parentOffset, start.parentOffset + to - from, '', '\uFFFC') !== replacement;
        });
    }, [caseSensitive, editor, matches, query, replacement]);
    const countCollapsedReplacements = useCallback(() => editor.view.dom.querySelector('details:not([open])')
        ? replaceableMatches.filter(match => collapsedEditorSummary(editor, match.from)).length : 0,
    [editor, replaceableMatches]);
    const outline = useMemo(() => editorOutline(editor.state.doc), [editor, revision]);
    useLayoutEffect(() => {
        const trigger = singleReplaceTrigger.current;
        singleReplaceTrigger.current = null;
        if (!trigger || panel !== 'find' || matches.length) return;
        if (document.activeElement === trigger || document.activeElement === document.body) input.current?.focus();
    }, [matches.length, panel, revision]);

    useEffect(() => {
        const listener = ({ transaction }: { transaction: { docChanged: boolean } }) => { if (transaction.docChanged) { setRevision(value => value + 1); setConfirmAll(false); setMessage(''); } };
        editor.on('transaction', listener);
        const register = () => {
            lastHighlights.current = '';
            editor.unregisterPlugin(highlightKey);
            editor.registerPlugin(new Plugin({ key: highlightKey, state: {
            init: () => DecorationSet.empty,
            apply: (tr, previous) => tr.getMeta(highlightKey) || previous.map(tr.mapping, tr.doc),
            }, props: { decorations: state => highlightKey.getState(state) } }));
        };
        editor.on('mount', register);
        if (!editor.isDestroyed) register();
        return () => { editor.off('mount', register); editor.off('transaction', listener); editor.unregisterPlugin(highlightKey); };
    }, [editor, highlightKey]);
    useEffect(() => {
        const index = Math.min(current, Math.max(0, matches.length - 1));
        const signature = panel === 'find' && matches.length ? `${index}:${matches.map(match => `${match.from}-${match.to}`).join(',')}` : '';
        // An initial empty metadata transaction can trigger document-normalizing
        // plugins. Unopened/empty Find has nothing to render and must stay inert.
        if (editor.isDestroyed || signature === lastHighlights.current) return;
        lastHighlights.current = signature;
        const decorations = panel === 'find' ? matches.map((match, i) => Decoration.inline(match.from, match.to, { class: i === index ? 'rte-find-match rte-find-current' : 'rte-find-match' })) : [];
        editor.view.dispatch(editor.state.tr.setMeta(highlightKey, DecorationSet.create(editor.state.doc, decorations)).setMeta('addToHistory', false));
        if (panel !== 'find' || !matches.length) return;
        const frame = requestAnimationFrame(() => {
            if (editor.isDestroyed) return;
            const stage = editor.view.dom.closest<HTMLElement>('.ww-editor-stage');
            const match = editor.view.dom.querySelector<HTMLElement>('.rte-find-current');
            if (!stage || !match?.getClientRects().length) return;
            const viewport = stage.getBoundingClientRect();
            const bounds = match.getBoundingClientRect();
            const top = Math.max(viewport.top, region.current?.getBoundingClientRect().bottom ?? viewport.top) + 8;
            const dock = stage.closest('.ww-editor-shell')?.querySelector<HTMLElement>('.ww-editor-mobile-tools');
            const dockTop = dock?.getClientRects().length ? dock.getBoundingClientRect().top : Infinity;
            const bottom = Math.min(viewport.bottom, window.innerHeight, dockTop) - 8;
            if (bottom <= top) return;
            const shift = bounds.top < top ? bounds.top - top : Math.max(0, bounds.bottom - bottom);
            if (shift) stage.scrollBy({ top: shift, behavior: 'instant' });
        });
        return () => cancelAnimationFrame(frame);
    }, [editor, highlightKey, matches, current, panel]);
    const describeFindSection = useCallback((summary: Element | null, movedCursor: boolean) => {
        setCanOpenFindSection(Boolean(summary && openableEditorSection(summary)));
        setFindNotice(summary
            ? `This match is inside the collapsed section “${summary.textContent?.trim() || 'Untitled section'}”.${movedCursor ? '' : ' Your writing cursor hasn’t moved.'}`
            : '');
    }, []);
    useLayoutEffect(() => {
        if (describedFindRevision.current === revision) return;
        describedFindRevision.current = revision;
        if (panel !== 'find' || editor.isDestroyed) return;
        const match = matches[Math.min(current, matches.length - 1)];
        describeFindSection(match ? collapsedEditorSummary(editor, match.from) : null, false);
    }, [revision, panel, editor, matches, current, describeFindSection]);
    const showFindMatch = useCallback((match: ReturnType<typeof findEditorMatches>[number]) => {
        const summary = collapsedEditorSummary(editor, match.from);
        describeFindSection(summary, false);
        if (summary) {
            summary.scrollIntoView({ block: 'nearest' });
            return;
        }
        editor.commands.setTextSelection(match);
        editor.view.dispatch(editor.state.tr.scrollIntoView());
    }, [editor, describeFindSection]);
    useEffect(() => {
        if (panel !== 'find' || editor.isDestroyed) return;
        const manuscript = editor.view.dom;
        const checkFindSection = (event: Event) => {
            if (!(event.target instanceof HTMLDetailsElement)) return;
            if (confirmAll) setCollapsedReplacementCount(countCollapsedReplacements());
            const match = matches[Math.min(current, matches.length - 1)];
            if (match && event.target.contains(editor.view.domAtPos(match.from).node)) {
                describeFindSection(collapsedEditorSummary(editor, match.from), true);
            }
        };
        manuscript.addEventListener('toggle', checkFindSection, true);
        return () => manuscript.removeEventListener('toggle', checkFindSection, true);
    }, [confirmAll, countCollapsedReplacements, current, describeFindSection, editor, matches, panel]);
    useEffect(() => {
        if (editor.isDestroyed || panel !== 'find') return;
        setCurrent(0);
        const first = findEditorMatches(editor.state.doc, query, caseSensitive)[0];
        if (first) showFindMatch(first);
        else { setFindNotice(''); setCanOpenFindSection(false); }
    }, [editor, query, caseSensitive, panel, showFindMatch]);
    useEffect(() => {
        if (panel === 'find') input.current?.focus();
        else setConfirmAll(false);
        if (panel === 'outline') region.current?.querySelector<HTMLButtonElement>('button')?.focus();
        else setOutlineNotice('');
    }, [panel]);
    useEffect(() => {
        const keydown = (event: KeyboardEvent) => {
            if (editor.isDestroyed || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
            const target = event.target as HTMLElement;
            if (!editor.view.dom.closest('.rte-wrapper')?.contains(target)) return;
            if ((event.ctrlKey || event.metaKey) && !event.altKey) {
                const key = event.key.toLowerCase();
                if (!event.shiftKey && (key === 'f' || key === 'h')) { event.preventDefault(); setPanel('find'); requestAnimationFrame(() => input.current?.focus()); }
                if (!event.shiftKey && key === 'k') {
                    const outsideManuscriptField = target.closest('input, textarea, select, [contenteditable="true"]') && !editor.view.dom.contains(target);
                    if (outsideManuscriptField) return;
                    event.preventDefault();
                    signalsFor(editor).dispatchEvent(new Event('add-link'));
                }
            }
        };
        document.addEventListener('keydown', keydown);
        return () => document.removeEventListener('keydown', keydown);
    }, [editor]);
    const close = () => { setPanel(null); editor.commands.focus(); };
    const cancelReplaceAll = (keyboard: boolean) => {
        setConfirmAll(false);
        if (keyboard) replaceAllButton.current?.focus();
    };
    const navigate = (step: number) => {
        if (!matches.length) return;
        const index = (Math.min(current, matches.length - 1) + step + matches.length) % matches.length;
        setCurrent(index);
        showFindMatch(matches[index]);
    };
    const openFindMatchSection = () => {
        const match = matches[Math.min(current, matches.length - 1)];
        if (!match) return;
        const summary = collapsedEditorSummary(editor, match.from);
        const toggle = summary ? openableEditorSection(summary) : null;
        // Only open one level at a time, and only in Studio. This does not
        // change how the section is saved or shown to readers.
        toggle?.click();
        showFindMatch(match);
        input.current?.focus({ preventScroll: true });
    };
    const jumpToOutlineEntry = (item: (typeof outline)[number], keyboard: boolean) => {
        const node = editor.view.domAtPos(item.position).node;
        let element = node instanceof Element ? node : node.parentElement;
        let collapsed: HTMLDetailsElement | null = null;
        while (element && editor.view.dom.contains(element)) {
            if (element instanceof HTMLDetailsElement && !element.open) collapsed = element;
            element = element.parentElement;
        }
        const summary = collapsed?.querySelector(':scope > summary');
        if (summary) {
            const toggle = openableEditorSection(summary);
            if (toggle) {
                // Uncover the editing control without expanding or changing the saved section.
                setOutlineNotice('');
                setPanel(null);
                requestAnimationFrame(() => {
                    if (!toggle.isConnected) return;
                    toggle.scrollIntoView({ block: 'center', behavior: 'instant' });
                    if (keyboard && (document.activeElement === document.body || !document.activeElement?.isConnected)) {
                        toggle.focus({ preventScroll: true });
                    }
                });
                return;
            }
            setOutlineNotice(`“${item.label}” is inside the collapsed section “${summary.textContent?.trim() || 'Untitled section'}”. Its section start is shown in the editor.`);
            summary.scrollIntoView({ block: keyboard ? 'center' : 'nearest' });
            if (keyboard && summary instanceof HTMLElement) summary.focus({ preventScroll: true });
            return;
        }
        // Once the jump succeeds, uncover the destination and return to writing.
        setOutlineNotice('');
        setPanel(null);
        const selection = TextSelection.near(editor.state.doc.resolve(item.position));
        editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
        editor.commands.focus();
    };
    const revealReplacementReceipt = (focusFrom?: HTMLElement | null) => {
        requestAnimationFrame(() => {
            const tools = region.current;
            const notice = replacementMessage.current;
            if (!tools || !notice || !tools.contains(notice)) return;
            if (focusFrom && document.activeElement !== focusFrom) return;
            if (focusFrom) notice.focus({ preventScroll: true });
            const clipped = notice.getBoundingClientRect().bottom - tools.getBoundingClientRect().bottom + 8;
            if (clipped > 0) tools.scrollBy({ top: clipped, behavior: 'instant' });
        });
    };
    const replace = (all: boolean, keyboardTrigger?: HTMLButtonElement, receiptOrigin?: HTMLElement | null) => {
        const activeMatch = matches[Math.min(current, matches.length - 1)];
        const selected = all ? replaceableMatches : activeMatch && replaceableMatches.includes(activeMatch) ? [activeMatch] : [];
        if (!selected.length) {
            setConfirmAll(false);
            setMessage('No text changed. The replacement is already an exact match.');
            revealReplacementReceipt();
            return;
        }
        if (keyboardTrigger) singleReplaceTrigger.current = keyboardTrigger;
        editor.view.dispatch(replaceEditorMatches(editor.state, selected, replacement));
        setMessage(`${selected.length} ${selected.length === 1 ? 'match' : 'matches'} replaced. Undo restores your words.`);
        setConfirmAll(false);
        if (!all || receiptOrigin !== undefined) revealReplacementReceipt(receiptOrigin);
    };
    return <div className="rte-navigation" onKeyDown={event => {
        if (panel === 'find' && event.key === 'Escape' && !event.defaultPrevented
            && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
            && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229
            && event.target instanceof HTMLElement && event.target.closest('.rte-navigation-buttons')) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
                if (confirmAll) cancelReplaceAll(true);
                else close();
            }
            return;
        }
        if (panel !== 'outline' || event.key !== 'Tab' || event.defaultPrevented) return;
        const navigation = event.currentTarget;
        // Let the browser move focus normally, then uncover the manuscript.
        requestAnimationFrame(() => {
            if (!navigation.contains(document.activeElement)) {
                setPanel(current => current === 'outline' ? null : current);
            }
        });
    }}>
        <div className="rte-navigation-buttons" role="group" aria-label="Manuscript navigation">
            <button type="button" onPointerDown={preserveEditorSelection} onClick={() => setPanel(panel === 'find' ? null : 'find')} aria-label="Find and replace" aria-expanded={panel === 'find'} aria-controls={`${id}-panel`} title="Find and replace (Ctrl/Cmd+F)"><Search size={16} /><span>Find</span></button>
            <button type="button" onPointerDown={preserveEditorSelection} onClick={() => setPanel(panel === 'outline' ? null : 'outline')} aria-label="Outline" aria-expanded={panel === 'outline'} aria-controls={`${id}-panel`}><ListTree size={16} /><span>Outline</span></button>
        </div>
        {panel && <div id={`${id}-panel`} ref={region} className="rte-tool-panel" role="region" aria-label={panel === 'find' ? 'Find and replace' : 'Chapter outline'} onKeyDown={event => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            event.stopPropagation();
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            if (event.repeat) return;
            if (panel === 'find' && confirmAll) cancelReplaceAll(true);
            else close();
        }}>
            <header><strong>{panel === 'find' ? 'Find and replace' : 'Chapter outline'}</strong><button type="button" onClick={close} aria-label={`Close ${panel === 'find' ? 'find and replace' : 'outline'}`}><X size={18} /></button></header>
            {panel === 'find' ? <>
                <div className="rte-find-row"><label htmlFor={`${id}-query`}>Find</label><input ref={input} id={`${id}-query`} dir="auto" className="text-start" value={composingQuery ?? query}
                    onCompositionStart={event => { queryCompositionActive.current = true; setComposingQuery(event.currentTarget.value); }}
                    onCompositionEnd={event => {
                        if (!queryCompositionActive.current) return;
                        queryCompositionActive.current = false;
                        setComposingQuery(null);
                        applyQuery(event.currentTarget.value);
                    }}
                    onChange={event => {
                        if (queryCompositionActive.current) setComposingQuery(event.currentTarget.value);
                        else applyQuery(event.currentTarget.value);
                    }}
                    onKeyDown={event => { if (event.key === 'Enter' && !queryCompositionActive.current && !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); navigate(event.shiftKey ? -1 : 1); } }} placeholder="Word or phrase" />
                    <button type="button" onClick={() => navigate(-1)} disabled={!matches.length} aria-label="Previous match"><ChevronUp size={18} /></button><button type="button" onClick={() => navigate(1)} disabled={!matches.length} aria-label="Next match"><ChevronDown size={18} /></button>
                </div>
                <div className="rte-find-options"><span role="status" aria-live="polite">{query ? matches.length ? `${Math.min(current + 1, matches.length)} of ${matches.length} matches` : 'No matches' : 'Search this chapter'}</span><label><input type="checkbox" checked={caseSensitive} onChange={event => { setCaseSensitive(event.target.checked); setCurrent(0); setConfirmAll(false); }} /> Match case</label></div>
                {findNotice && matches.length > 0 && <div>
                    <p role="status">{findNotice}</p>
                    {canOpenFindSection && <button type="button" className="mt-2 min-h-11" onClick={openFindMatchSection}>Open matching section</button>}
                </div>}
                <div className="rte-find-row"><label htmlFor={`${id}-replacement`}>Replace</label><input id={`${id}-replacement`} dir="auto" className="text-start" value={replacement} onChange={event => { setReplacement(event.target.value); setConfirmAll(false); setMessage(''); }} placeholder="Replacement text" /><button type="button" disabled={!matches.length} onClick={event => replace(false, event.detail === 0 ? event.currentTarget : undefined)}>Replace</button><button type="button" disabled={!matches.length} ref={replaceAllButton} onClick={event => { if (replaceableMatches.length) {
                    setMessage('');
                    setCollapsedReplacementCount(countCollapsedReplacements());
                    focusConfirmation.current = event.detail === 0;
                    setConfirmAll(true);
                } else replace(true); }}>Replace all</button></div>
                {confirmAll && <div className="rte-replace-confirm" role="group" aria-label="Confirm replace all"><span>Replace {replaceableMatches.length === matches.length ? 'all ' : ''}{replaceableMatches.length} {replaceableMatches.length === 1 ? 'match' : 'matches'}{replacement ? replacement.length > 160 ? ' with the replacement text below' : <> with “<bdi dir="auto">{replacement}</bdi>”</> : ' with empty text'}?</span>{replacement.length > 160 && <div className="basis-full min-w-0">
                    <p id={`${id}-full-replacement-label`} className="mb-1 font-semibold">Full replacement text (scroll to read)</p>
                    <div role="region" aria-labelledby={`${id}-full-replacement-label`} tabIndex={0} dir="auto" style={{ maxBlockSize: '6rem', overflow: 'auto' }} className="rounded border border-current p-2 text-start whitespace-pre-wrap [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2">{replacement}</div>
                </div>}{collapsedReplacementCount > 0 && <span id={`${id}-collapsed-replace-scope`} className="basis-full text-sm">Includes {collapsedReplacementCount.toLocaleString()} {collapsedReplacementCount === 1 ? 'match' : 'matches'} inside collapsed sections. Those replacements happen even if the sections stay closed.</span>}<button type="button" ref={confirmCancelButton} onClick={event => cancelReplaceAll(event.detail === 0)}>Cancel</button><button type="button" aria-describedby={collapsedReplacementCount > 0 ? `${id}-collapsed-replace-scope` : undefined} onClick={event => {
                    const origin = event.detail === 0 ? input.current : null;
                    origin?.focus();
                    replace(true, undefined, origin);
                }}>Confirm replace all</button></div>}
                {message && <p ref={replacementMessage} role="status" tabIndex={-1} className="focus-visible:outline focus-visible:outline-2">{message}</p>}
            </> : <>{outline.length ? <ol className="rte-outline-list">{outline.map(item => <li key={item.position}><button type="button" style={{ paddingLeft: item.kind === 'heading' ? `${Math.max(0, (item.level || 1) - 1) * 12 + 10}px` : '10px' }} onClick={event => jumpToOutlineEntry(item, event.detail === 0)}><span dir="auto" className="text-start">{item.kind === 'scene' ? '— ' : ''}{item.label}</span><small>{item.kind === 'heading' ? `H${item.level}` : 'Scene break'}</small></button></li>)}</ol> : <p>Add headings or scene breaks to navigate your chapter here.</p>}{outlineNotice && <p role="status">{outlineNotice}</p>}</>}
        </div>}
    </div>;
}
