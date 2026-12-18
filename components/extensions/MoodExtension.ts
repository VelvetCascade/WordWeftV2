import { Node, mergeAttributes } from '@tiptap/core';
import { isMood } from '../../utils/atmosphere';
import { TextSelection } from '@tiptap/pm/state';
import { atmosphereTransaction } from '../../utils/editorAtmosphere';
import { closeHistory } from '@tiptap/pm/history';

/**
 * Mood Block Extension — wraps content in an atmosphere/mood container.
 * 
 * Writers tag sections with moods: romantic, tense, melancholy, triumphant, eerie, serene.
 * Readers experience subtle background/color shifts that match the mood.
 *
 * HTML output: <div data-mood="tense" class="mood-block">content</div>
 */
export const MoodBlock = Node.create({
    name: 'moodBlock',
    group: 'block',
    content: 'block+',
    defining: false,
    isolating: false,
    allowGapCursor: true,

    addAttributes() {
        return {
            mood: {
                default: 'serene',
                parseHTML: (element) => element.getAttribute('data-mood') || 'serene',
                renderHTML: (attributes) => ({
                    'data-mood': attributes.mood,
                }),
            },
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-mood]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            mergeAttributes(HTMLAttributes, {
                class: `mood-block mood-${HTMLAttributes['data-mood'] || 'serene'}`,
            }),
            0,
        ];
    },

    addKeyboardShortcuts() {
        return {
            // Enter at end of last child → create paragraph after the mood block
            'Enter': ({ editor }) => {
                const { state } = editor;
                const { $from, empty } = state.selection;

                if (!empty) return false;

                // Check if we're in a mood block
                let moodDepth = -1;
                for (let d = $from.depth; d > 0; d--) {
                    if ($from.node(d).type.name === this.name) {
                        moodDepth = d;
                        break;
                    }
                }
                if (moodDepth < 0) return false;

                // Only handle if at the end of the block and current paragraph is empty
                const parentNode = $from.parent;
                if ($from.depth === moodDepth + 1 && parentNode.content.size === 0 && parentNode.type.name === 'paragraph' && $from.index(moodDepth) === $from.node(moodDepth).childCount - 1) {
                    if ($from.node(moodDepth).childCount === 1) return editor.commands.unsetMoodBlock();
                    // Delete the empty paragraph and insert one after the mood block
                    const endPos = $from.end(moodDepth) + 1;
                    const { tr } = state;
                    // Delete current empty paragraph
                    tr.delete($from.before($from.depth), $from.after($from.depth));
                    // Continue in the empty paragraph already outside the mood,
                    // if one is present, rather than adding a second blank line.
                    const newEndPos = tr.mapping.map(endPos);
                    const next = tr.doc.nodeAt(newEndPos);
                    if (!next || next.type !== state.schema.nodes.paragraph || next.content.size > 0) {
                        tr.insert(newEndPos, state.schema.nodes.paragraph.create());
                    }
                    tr.setSelection(TextSelection.near(tr.doc.resolve(newEndPos + 1)));
                    editor.view.dispatch(tr);
                    return true;
                }

                return false;
            },

            // Backspace at start of first child → lift content out
            'Backspace': ({ editor }) => {
                const { state } = editor;
                const { $from, empty } = state.selection;

                if (!empty) return false;

                // Check if we're at the very start of content inside a mood block
                let moodDepth = -1;
                for (let d = $from.depth; d > 0; d--) {
                    if ($from.node(d).type.name === this.name) {
                        moodDepth = d;
                        break;
                    }
                }
                if (moodDepth < 0) return false;

                // Only act if cursor is at the very beginning of the mood block's content
                if ($from.parentOffset === 0 && $from.index(moodDepth) === 0 && $from.index(moodDepth + 1) === 0) {
                    return editor.commands.unsetMoodBlock();
                }

                return false;
            },
        };
    },

    addCommands() {
        return {
            unsetMoodBlock: () => ({ state, dispatch }) => {
                const tr = atmosphereTransaction(state, null);
                if (!tr) return false;
                if (dispatch) dispatch(tr);
                return true;
            },
            endMoodBlock: () => ({ state, dispatch }) => {
                const { $from } = state.selection;
                for (let depth = 1; depth <= $from.depth; depth++) {
                    if ($from.node(depth).type.name !== this.name) continue;
                    const position = $from.after(depth);
                    if (dispatch) {
                        const next = state.doc.nodeAt(position);
                        const tr = closeHistory(state.tr);
                        if (!next || next.type.name !== 'paragraph' || next.content.size !== 0) tr.insert(position, state.schema.nodes.paragraph.create());
                        tr.setSelection(TextSelection.near(tr.doc.resolve(position + 1)));
                        dispatch(tr.scrollIntoView());
                    }
                    return true;
                }
                return false;
            },
            setMoodBlock: (mood: string) => ({ state, dispatch }) => {
                if (!isMood(mood)) return false;
                const tr = atmosphereTransaction(state, mood);
                if (!tr) return false;
                if (dispatch) dispatch(tr);
                return true;
            },
            insertMoodBlock: (mood: string) => ({ commands }) => {
                if (!isMood(mood)) return false;
                return commands.insertContent({
                    type: this.name,
                    attrs: { mood },
                    content: [{ type: 'paragraph' }],
                });
            },
        };
    },
});
