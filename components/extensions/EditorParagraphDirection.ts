import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const direction = (value: unknown) => value === 'ltr' || value === 'rtl' || value === 'auto' ? value : null;
const paragraphDirection = new PluginKey<DecorationSet>('wordweftParagraphDirection');

function inferDirectionInEditor(doc: Node): DecorationSet {
    const paragraphs: Decoration[] = [];
    doc.descendants((node, from) => {
        if (node.type.name === 'paragraph' && !node.attrs.dir) {
            // Native first-strong direction follows the live text. A decoration
            // changes the editor DOM without injecting a direction into saved prose.
            paragraphs.push(Decoration.node(from, from + node.nodeSize, { dir: 'auto' }));
        }
    });
    return DecorationSet.create(doc, paragraphs);
}

export const EditorParagraphDirection = Extension.create({
    name: 'wordweftEditorParagraphDirection',
    addGlobalAttributes() {
        return [{
            types: ['paragraph'],
            attributes: {
                dir: {
                    default: null,
                    parseHTML: element => direction(element.getAttribute('dir')),
                    renderHTML: attributes => {
                        const dir = direction(attributes.dir);
                        return dir ? { dir } : {};
                    },
                },
            },
        }];
    },
    addProseMirrorPlugins() {
        return [new Plugin({
            key: paragraphDirection,
            state: {
                init: (_, state) => inferDirectionInEditor(state.doc),
                apply: (transaction, previous) => transaction.docChanged ? inferDirectionInEditor(transaction.doc) : previous,
            },
            props: { decorations: state => paragraphDirection.getState(state) },
        })];
    },
});
