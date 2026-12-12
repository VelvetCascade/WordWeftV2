import { Node, mergeAttributes } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { insertStructuredBlock } from '../../utils/editorStructuredBlocks';

/**
 * Custom Details node - wraps content in a collapsible <details> element.
 * Renders: <details><summary>…</summary><div data-details-content>…</div></details>
 */

// ─── DetailsSummary Node ────────────────────────────────────────────
export const DetailsSummary = Node.create({
    name: 'detailsSummary',
    content: 'inline*',
    defining: true,
    selectable: false,
    isolating: true,

    parseHTML() {
        return [{ tag: 'summary' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['summary', mergeAttributes(HTMLAttributes), 0];
    },
});

// ─── DetailsContent Node ────────────────────────────────────────────
export const DetailsContent = Node.create({
    name: 'detailsContent',
    content: 'block+',
    defining: true,
    selectable: false,

    parseHTML() {
        return [{ tag: 'div[data-details-content]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { 'data-details-content': '' }), 0];
    },
});

// ─── Details Node ───────────────────────────────────────────────────
let editorDetailsSequence = 0;
export const Details = Node.create({
    name: 'details',
    group: 'block',
    content: 'detailsSummary detailsContent',
    defining: true,

    addAttributes() {
        return {
            open: {
                default: true,
                parseHTML: (element) => element.hasAttribute('open'),
                renderHTML: (attributes) => {
                    if (!attributes.open) return {};
                    return { open: 'open' };
                },
            },
        };
    },

    parseHTML() {
        return [{ tag: 'details' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['details', mergeAttributes(HTMLAttributes), 0];
    },

    addNodeView() {
        return ({ node, view, getPos }) => {
            const details = document.createElement('details');
            if (node.attrs.open || !view.editable) {
                details.open = !!node.attrs.open;
                return { dom: details, contentDOM: details };
            }

            const wrapper = document.createElement('div');
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.contentEditable = 'false';
            toggle.className = 'mb-2 min-h-11 rounded-md border border-border px-3 py-2 text-sm font-semibold text-text-rich dark:border-dark-border dark:text-dark-text-rich focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
            details.id = `ww-editor-details-${++editorDetailsSequence}`;
            toggle.setAttribute('aria-controls', details.id);
            const updateButton = () => {
                toggle.textContent = details.open ? 'Close section in editor' : 'Open section for editing';
                toggle.setAttribute('aria-expanded', String(details.open));
            };
            updateButton();
            const toggleEditing = () => {
                if (!view.editable) return;
                if (details.open) {
                    const position = getPos();
                    if (typeof position === 'number') {
                        const current = view.state.doc.nodeAt(position);
                        const summary = current?.firstChild;
                        if (summary && current?.type.name === this.name) {
                            const bodyStart = position + 1 + summary.nodeSize;
                            const bodyEnd = position + current.nodeSize;
                            const { from, to } = view.state.selection;
                            if ((from >= bodyStart && from < bodyEnd) || (to >= bodyStart && to < bodyEnd)) {
                                // Do not leave a writing caret in a newly hidden body.
                                view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position + 2)).setMeta('addToHistory', false));
                            }
                        }
                    }
                }
                details.open = !details.open;
                updateButton();
            };
            toggle.addEventListener('click', toggleEditing);
            details.addEventListener('toggle', updateButton);
            wrapper.append(toggle, details);
            return {
                dom: wrapper,
                contentDOM: details,
                stopEvent: event => event.target instanceof HTMLElement && toggle.contains(event.target),
                // Only this local open state and private control are outside
                // the manuscript. Keep observing every actual content edit.
                ignoreMutation: mutation => mutation.type !== 'selection' &&
                    ((mutation.type === 'attributes' && mutation.target === details && mutation.attributeName === 'open') ||
                        toggle.contains(mutation.target)),
                destroy: () => {
                    toggle.removeEventListener('click', toggleEditing);
                    details.removeEventListener('toggle', updateButton);
                },
            };
        };
    },

    addCommands() {
        return {
            setDetails: () => ({ state, dispatch }) => {
                const tr = insertStructuredBlock(state, 'details');
                if (!tr) return false;
                if (dispatch) dispatch(tr);
                return true;
            },
            unsetDetails: () => ({ commands }) => {
                return commands.lift(this.name);
            },
        };
    },
});
