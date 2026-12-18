import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import Image from '@tiptap/extension-image';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Fragment } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import {
    imageOffsetForAlignment,
    imageLayoutStyle,
    normalizeImageOffset,
    normalizeImageWidth,
    resizeImageLayout,
    type EditorImageAlignment,
    type ImageResizeDirection,
} from '../../utils/editorImageLayout';

const alignmentChoices = ['left', 'center', 'right'] as const;
const alignmentLabel: Record<EditorImageAlignment, string> = {
    left: 'Align left',
    center: 'Align center',
    right: 'Align right',
};

const resizeHandles: Array<{ direction: ImageResizeDirection; label: string }> = [
    { direction: 'nw', label: 'Resize from top left' },
    { direction: 'n', label: 'Resize from top' },
    { direction: 'ne', label: 'Resize from top right' },
    { direction: 'e', label: 'Resize from right' },
    { direction: 'se', label: 'Resize from bottom right' },
    { direction: 's', label: 'Resize from bottom' },
    { direction: 'sw', label: 'Resize from bottom left' },
    { direction: 'w', label: 'Resize from left' },
];

const ResizableImageView: React.FC<NodeViewProps> = ({ node, getPos, updateAttributes, selected, editor }) => {
    const wrapperRef = useRef<HTMLElement | null>(null);
    const retryImageButton = useRef<HTMLButtonElement>(null);
    const keyboardImageRetry = useRef(false);
    const [failedImageSource, setFailedImageSource] = useState<string | null>(null);
    const imageSource = typeof node.attrs.src === 'string' ? node.attrs.src : '';
    const imageAlt = typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
    const [descriptionOpen, setDescriptionOpen] = useState(false);
    const [descriptionDraft, setDescriptionDraft] = useState('');
    const descriptionId = useId();
    const descriptionTrigger = useRef<HTMLButtonElement>(null);
    const descriptionInput = useRef<HTMLInputElement>(null);
    const descriptionCaption = useRef<HTMLElement>(null);
    const [descriptionLayout, setDescriptionLayout] = useState<{width: number; shift: number} | null>(null);
    useEffect(() => {
        if (!selected) setDescriptionOpen(false);
        else if (descriptionOpen) descriptionInput.current?.focus({ preventScroll: true });
    }, [descriptionOpen, selected]);

    const imageUnavailable = !imageSource || failedImageSource === imageSource;
    const sizeHint = useId();
    const moveHint = useId();
    const [imageMoveNotice, setImageMoveNotice] = useState('');
    const pointerResizing = useRef(false);
    const initialWidth = normalizeImageWidth(node.attrs.width);
    const initialAlignment = (['left', 'center', 'right'].includes(node.attrs.alignment)
        ? node.attrs.alignment
        : 'center') as EditorImageAlignment;
    const initialOffset = normalizeImageOffset(
        node.attrs.offset,
        initialWidth,
        imageOffsetForAlignment(initialWidth, initialAlignment),
    );
    const [previewWidth, setPreviewWidth] = useState(initialWidth);
    const [previewOffset, setPreviewOffset] = useState(initialOffset);
    const previewWidthRef = useRef(initialWidth);
    const previewOffsetRef = useRef(initialOffset);
    const resizeCleanupRef = useRef<() => void>(() => undefined);

    const alignment = (['left', 'center', 'right'].includes(node.attrs.alignment)
        ? node.attrs.alignment
        : 'center') as EditorImageAlignment;
    // At full width all three offsets are zero, but the chosen alignment
    // still controls how the image will be anchored at a narrower width.
    const activeAlignment = previewWidth === 100 ? alignment : alignmentChoices.find(item =>
        Math.abs(previewOffset - imageOffsetForAlignment(previewWidth, item)) < 0.01);

    useEffect(() => {
        const width = normalizeImageWidth(node.attrs.width);
        const offset = normalizeImageOffset(
            node.attrs.offset,
            width,
            imageOffsetForAlignment(width, alignment),
        );
        previewWidthRef.current = width;
        previewOffsetRef.current = offset;
        setPreviewWidth(width);
        setPreviewOffset(offset);
    }, [alignment, node.attrs.offset, node.attrs.width]);
    useEffect(() => () => resizeCleanupRef.current(), []);

    React.useLayoutEffect(() => {
        if (!selected || !editor.isEditable) return;
        const image = wrapperRef.current;
        const lookUp = image?.closest('.rte-wrapper');
        const controls = image?.querySelector<HTMLElement>('.rte-image-controls');
        const toolbar = lookUp?.querySelector('.rte-toolbar');
        if (!controls?.getClientRects().length || !toolbar) return;
        const top = Math.max(window.visualViewport?.offsetTop ?? 0, toolbar.getBoundingClientRect().bottom);
        if (controls.getBoundingClientRect().top < top + 4) {
            controls.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        }
    }, [editor, selected]);

    const applyLayout = (width: number, offset: number, nextAlignment = alignment) => {
        const normalizedWidth = normalizeImageWidth(width);
        const normalizedOffset = normalizeImageOffset(offset, normalizedWidth);
        previewWidthRef.current = normalizedWidth;
        previewOffsetRef.current = normalizedOffset;
        setPreviewWidth(normalizedWidth);
        setPreviewOffset(normalizedOffset);
        updateAttributes({ width: normalizedWidth, offset: normalizedOffset, alignment: nextAlignment });
    };

    const keyResize = (event: React.KeyboardEvent<HTMLButtonElement>, direction: ImageResizeDirection) => {
        if (pointerResizing.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const horizontal = direction.includes('e') || direction.includes('w');
        const vertical = direction.includes('n') || direction.includes('s');
        const dx = horizontal ? (event.key === 'ArrowLeft' ? -5 : event.key === 'ArrowRight' ? 5 : 0) : 0;
        const dy = vertical ? (event.key === 'ArrowUp' ? -5 : event.key === 'ArrowDown' ? 5 : 0) : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        const startWidth = previewWidthRef.current;
        const startOffset = previewOffsetRef.current;
        const next = resizeImageLayout({ direction, startWidth, startOffset, startX: 0,
            startY: 0, currentX: dx, currentY: dy, editorWidth: 100, imageAspectRatio: 1 });
        if (next.width !== startWidth || next.offset !== startOffset) applyLayout(next.width, next.offset);
    };

    const moveWithKeyboard = (event: React.KeyboardEvent<HTMLButtonElement>) => {
        const direction = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
        if (!direction || !editor.isEditable || pointerResizing.current || event.altKey || event.ctrlKey
            || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        const position = getPos();
        if (typeof position !== 'number') return;
        const { state, view } = editor;
        const location = state.doc.resolve(position);
        const image = state.doc.nodeAt(position);
        const index = location.index();
        const otherIndex = index + direction;
        if (!image || image.type !== node.type || otherIndex < 0 || otherIndex >= location.parent.childCount) return;
        const other = location.parent.child(otherIndex);
        // The editor keeps one empty writing paragraph after a final image.
        // Moving below it would generate another empty paragraph each time.
        if (direction === 1 && location.depth === 0 && otherIndex === location.parent.childCount - 1
            && other.type === state.schema.nodes.paragraph && other.content.size === 0) {
            setImageMoveNotice('The image is already after the last paragraph.');
            return;
        }
        setImageMoveNotice('');
        const pair = Fragment.fromArray(direction === -1 ? [image, other] : [other, image]);
        const firstIndex = Math.min(index, otherIndex);
        if (!location.parent.canReplace(firstIndex, firstIndex + 2, pair)) return;
        const start = direction === -1 ? position - other.nodeSize : position;
        const transaction = state.tr.replaceWith(start, start + image.nodeSize + other.nodeSize, pair);
        const nextPosition = direction === -1 ? start : start + other.nodeSize;
        transaction.setSelection(NodeSelection.create(transaction.doc, nextPosition));
        const previousGrip = event.currentTarget;
        view.dispatch(transaction);
        requestAnimationFrame(() => {
            if (editor.isDestroyed) return;
            const active = document.activeElement;
            if (active !== previousGrip && active !== document.body && active !== view.dom) return;
            const grip = view.dom.querySelector<HTMLButtonElement>('.rte-resizable-image.is-selected .rte-image-drag-handle');
            if (!grip) return;
            grip.focus({ preventScroll: true });
            const rect = grip.getBoundingClientRect();
            if (rect.top < 120 || rect.bottom > window.innerHeight - 70) {
                grip.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            }
        });
    };

    const startResize = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (!event.isPrimary) return;
        const direction = event.currentTarget.dataset.direction as ImageResizeDirection | undefined;
        if (!direction || !resizeHandles.some(handle => handle.direction === direction)) return;
        event.preventDefault();
        event.stopPropagation();
        resizeCleanupRef.current();
        pointerResizing.current = true;
        const pointerId = event.pointerId;
        const startX = event.clientX;
        const startY = event.clientY;
        const startWidth = previewWidthRef.current;
        const startPreviewOffset = previewOffsetRef.current;
        const editorElement = wrapperRef.current?.closest('.rte-content') as HTMLElement | null;
        const editorRect = editorElement?.getBoundingClientRect();
        const editorStyles = editorElement ? window.getComputedStyle(editorElement) : null;
        const horizontalPadding = editorStyles
            ? (Number.parseFloat(editorStyles.paddingLeft) || 0) + (Number.parseFloat(editorStyles.paddingRight) || 0)
            : 0;
        const editorWidth = Math.max(1, (editorElement?.clientWidth || editorRect?.width || 1) - horizontalPadding);
        const editorLeft = (editorRect?.left || 0) + (Number.parseFloat(editorStyles?.paddingLeft || '0') || 0);
        const wrapperRect = wrapperRef.current?.getBoundingClientRect();
        const measuredOffset = wrapperRect
            ? ((wrapperRect.left - editorLeft) / editorWidth) * 100
            : previewOffsetRef.current;
        const startOffset = normalizeImageOffset(measuredOffset, startWidth, previewOffsetRef.current);
        const imageRect = wrapperRef.current?.querySelector('img')?.getBoundingClientRect();
        const imageAspectRatio = imageRect?.height ? imageRect.width / imageRect.height : 1;

        const move = (pointerEvent: PointerEvent) => {
            if (pointerEvent.pointerId !== pointerId) return;
            const layout = resizeImageLayout({
                direction,
                startWidth,
                startOffset,
                startX,
                startY,
                currentX: pointerEvent.clientX,
                currentY: pointerEvent.clientY,
                editorWidth,
                imageAspectRatio,
            });
            previewWidthRef.current = layout.width;
            previewOffsetRef.current = layout.offset;
            setPreviewWidth(layout.width);
            setPreviewOffset(layout.offset);
        };
        const stop = (pointerEvent: PointerEvent) => {
            if (pointerEvent.pointerId !== pointerId) return;
            resizeCleanupRef.current();
            updateAttributes({
                width: previewWidthRef.current,
                offset: previewOffsetRef.current,
            });
        };
        const cancel = (pointerEvent: PointerEvent) => {
            if (pointerEvent.pointerId !== pointerId) return;
            resizeCleanupRef.current();
            // A canceled pointer did not confirm the tentative layout.
            previewWidthRef.current = startWidth;
            previewOffsetRef.current = startPreviewOffset;
            setPreviewWidth(startWidth);
            setPreviewOffset(startPreviewOffset);
        };
        resizeCleanupRef.current = () => {
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerup', stop);
            document.removeEventListener('pointercancel', cancel);
            pointerResizing.current = false;
            resizeCleanupRef.current = () => undefined;
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', stop);
        document.addEventListener('pointercancel', cancel);
    };

    // On phones the actual figure can be wider than its authored percentage.
    // Measure the column so the description fits without moving the artwork.
    useLayoutEffect(() => {
        if (!selected) return;
        const caption = descriptionCaption.current;
        const manuscript = caption?.closest<HTMLElement>('.rte-content');
        if (!caption || !manuscript) return;
        const fitDescription = () => {
            const rect = manuscript.getBoundingClientRect();
            const style = getComputedStyle(manuscript);
            const left = Math.max(0, rect.left + manuscript.clientLeft + (parseFloat(style.paddingLeft) || 0));
            const right = Math.min(window.innerWidth, rect.left + manuscript.clientLeft + manuscript.clientWidth - (parseFloat(style.paddingRight) || 0));
            const width = Math.max(0, Math.min(288, right - left));
            const origin = caption.getBoundingClientRect().left;
            const shift = Math.max(left, Math.min(origin, right - width)) - origin;
            setDescriptionLayout(previous => previous?.width === width && previous.shift === shift ? previous : { width, shift });
        };
        fitDescription();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fitDescription);
        observer?.observe(manuscript);
        observer?.observe(caption);
        window.addEventListener('resize', fitDescription);
        return () => { observer?.disconnect(); window.removeEventListener('resize', fitDescription); };
    }, [selected, previewWidth, previewOffset]);
    return (
        <NodeViewWrapper
            as="figure"
            tabIndex={-1}
            ref={wrapperRef as React.Ref<HTMLElement>}
            className={`rte-resizable-image ${selected ? 'is-selected' : ''}`}
            data-alignment={alignment}
            style={imageLayoutStyle(previewWidth, alignment, previewOffset)}
        >
            {editor.isEditable && (
                <div className="rte-image-controls" contentEditable={false} role="group" aria-label="Image layout">
                    <button
                        type="button"
                        className="rte-image-drag-handle"
                        data-drag-handle
                        title="Drag, or use Up and Down to move the image"
                        aria-label="Move image between paragraphs"
                        aria-keyshortcuts="ArrowUp ArrowDown"
                        aria-describedby={moveHint}
                        onKeyDown={moveWithKeyboard}
                    >
                        <span aria-hidden="true">⠿</span>
                    </button>
                    {alignmentChoices.map(item => (
                        <button
                            type="button"
                            key={item}
                            className={activeAlignment === item ? 'active' : ''}
                            aria-pressed={activeAlignment === item}
                            onClick={() => applyLayout(previewWidth, imageOffsetForAlignment(previewWidth, item), item)}
                            title={alignmentLabel[item]}
                            aria-label={alignmentLabel[item]}
                        >
                            {item === 'left' ? '⇤' : item === 'right' ? '⇥' : '↔'}
                        </button>
                    ))}
                    {[50, 75, 100].map(size => (
                        <button
                            type="button"
                            key={size}
                            className={previewWidth === size ? 'active' : ''}
                            aria-pressed={previewWidth === size}
                            onClick={() => applyLayout(size, imageOffsetForAlignment(size, alignment))}
                        >
                            {size}%
                        </button>
                    ))}
                </div>
            )}
            <div className="rte-image-frame" contentEditable={false}>
                {imageUnavailable ? <div className="min-h-[7rem] rounded-md border border-dashed border-border bg-gray-50 p-3 text-center text-sm text-text-body dark:border-dark-border dark:bg-dark-surface-alt dark:text-dark-text-body [overflow-wrap:anywhere]">
                    <p className="font-semibold" role="status">Image couldn’t load.</p>
                    {imageAlt.trim() && <p dir="auto">{imageAlt}</p>}
                    {!!imageSource && <button type="button" ref={retryImageButton}
                        className="min-h-11 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2"
                        onClick={event => {
                            keyboardImageRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
                            setFailedImageSource(null);
                        }}>Retry image</button>}
                </div> : <img src={imageSource} alt={imageAlt} title={node.attrs.title || undefined} draggable={false}
                    onError={() => {
                        setFailedImageSource(imageSource);
                        if (keyboardImageRetry.current) requestAnimationFrame(() => {
                            if (document.activeElement === document.body) retryImageButton.current?.focus();
                        });
                    }}
                    onLoad={() => {
                        if (!keyboardImageRetry.current) return;
                        keyboardImageRetry.current = false;
                        if (document.activeElement === document.body) wrapperRef.current?.focus({ preventScroll: true });
                    }} />}
                {editor.isEditable && resizeHandles.map(handle => (
                    <button
                        type="button"
                        key={handle.direction}
                        className={`rte-image-resize-handle rte-image-resize-${handle.direction}`}
                        data-direction={handle.direction}
                        onPointerDown={startResize}
                        onKeyDown={event => keyResize(event, handle.direction)}
                        aria-describedby={sizeHint}
                        aria-label={handle.label}
                        title={handle.label}
                    />
                ))}
            </div>
            {editor.isEditable && selected && imageMoveNotice && <p role="status" className="mt-2 text-sm font-semibold text-text-body dark:text-dark-text-body">{imageMoveNotice}</p>}
            {editor.isEditable && <figcaption ref={descriptionCaption} contentEditable={false}><span id={moveHint}>Drag the grip, or focus it and use Up and Down, to move the image.</span> Drag any handle to resize.
                {selected && <><span id={sizeHint} className="block"><span aria-live="polite">Width: {previewWidth}%.</span> Use the arrow keys on a focused resize handle.</span>
                    <div className="ww-image-description mt-2 rounded-md border border-current p-2 text-start text-sm text-text-body dark:text-dark-text-body"
                        style={descriptionLayout ? { width: descriptionLayout.width, marginLeft: descriptionLayout.shift } : undefined}>
                        <button ref={descriptionTrigger} type="button" className="min-h-11 font-semibold underline focus-visible:outline focus-visible:outline-2"
                            aria-expanded={descriptionOpen} aria-controls={descriptionOpen ? descriptionId : undefined}
                            onClick={() => { setDescriptionDraft(imageAlt); setDescriptionOpen(value => !value); }}>Image description</button>
                        {descriptionOpen && <div id={descriptionId} className="grid min-w-0 gap-2">
                            <label htmlFor={`${descriptionId}-input`}>Description for readers</label>
                            <input id={`${descriptionId}-input`} ref={descriptionInput} value={descriptionDraft} dir="auto"
                                aria-describedby={`${descriptionId}-help`} className="min-w-0 rounded-md border border-current bg-transparent p-2 text-sm"
                                onChange={event => setDescriptionDraft(event.target.value)} />
                            <small id={`${descriptionId}-help`}>Describe what the illustration shows. Leave blank only if it’s decorative.</small>
                            <button type="button" className="min-h-11 justify-self-start font-semibold underline focus-visible:outline focus-visible:outline-2" onClick={() => {
                                const next = descriptionDraft.trim();
                                if (next !== imageAlt) updateAttributes({ alt: next });
                                setDescriptionOpen(false);
                                descriptionTrigger.current?.focus({ preventScroll: true });
                            }}>Apply description</button>
                        </div>}
                    </div></>}
            </figcaption>}
        </NodeViewWrapper>
    );
};

export const ResizableImage = Image.extend({
    draggable: true,
    addAttributes() {
        return {
            ...this.parent?.(),
            width: {
                default: 75,
                parseHTML: element => normalizeImageWidth(element.getAttribute('data-width') || element.style.width?.replace('%', '')),
                renderHTML: attributes => ({ 'data-width': normalizeImageWidth(attributes.width) }),
            },
            alignment: {
                default: 'center',
                parseHTML: element => element.getAttribute('data-align') || 'center',
                renderHTML: attributes => ({ 'data-align': attributes.alignment || 'center' }),
            },
            offset: {
                default: null,
                parseHTML: element => element.getAttribute('data-offset'),
                renderHTML: attributes => attributes.offset === null || attributes.offset === undefined
                    ? {}
                    : { 'data-offset': attributes.offset },
            },
        };
    },
    renderHTML({ HTMLAttributes }) {
        const alignment = (['left', 'center', 'right'].includes(HTMLAttributes['data-align']) ? HTMLAttributes['data-align'] : 'center') as EditorImageAlignment;
        const layout = imageLayoutStyle(HTMLAttributes['data-width'], alignment, HTMLAttributes['data-offset']);
        const style = `width:${layout.width};margin-left:${layout.marginLeft};margin-right:${layout.marginRight}`;
        return ['img', { ...HTMLAttributes, style }];
    },
    addNodeView() {
        return ReactNodeViewRenderer(ResizableImageView);
    },
});
