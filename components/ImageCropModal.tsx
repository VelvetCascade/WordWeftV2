import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import { useDialog } from '../hooks/useDialog';
import { X, RotateCcw, RotateCw, Grid3x3, ZoomIn, ZoomOut, Check, Crop, Move, Maximize2 } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface CropArea {
    x: number;   // px from image left
    y: number;   // px from image top
    w: number;   // px width
    h: number;   // px height
}

type HandleType = 'body' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

interface DragState {
    type: HandleType;
    startX: number;   // pointer start in image-container coords
    startY: number;
    snapCrop: CropArea;
}

interface ImageCropModalProps {
    file: File;
    aspectRatio?: number;       // width/height, e.g. 2/3
    cropShape?: 'rect' | 'circle';
    contextLabel?: string;
    onConfirm: (croppedFile: File) => void;
    onCancel: () => void;
    onChooseAnother?: () => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const HANDLE_HIT_RADIUS = 18;   // px — generous touch/mouse hit area
const HANDLE_VIS_SIZE = 10;     // px — visual handle square size
const MIN_CROP_PX = 40;         // px — minimum crop dimension

// Drag math uses unscaled image coordinates; the displayed bounds include zoom.
const cropPoint = (element: HTMLDivElement, clientX: number, clientY: number) => {
    const rect = element.getBoundingClientRect();
    return {
        px: (clientX - rect.left) * element.offsetWidth / (rect.width || 1),
        py: (clientY - rect.top) * element.offsetHeight / (rect.height || 1),
    };
};

// ─── Component ────────────────────────────────────────────────────────────────

export const ImageCropModal: React.FC<ImageCropModalProps> = ({
    file,
    aspectRatio,
    cropShape = 'rect',
    contextLabel = 'Image',
    onConfirm,
    onCancel,
    onChooseAnother,
}) => {
    // Image loading
    const [imgSrc, setImgSrc] = useState('');
    const [natW, setNatW] = useState(0);
    const [natH, setNatH] = useState(0);
    const [loaded, setLoaded] = useState(false);
    const [loadError, setLoadError] = useState(false);

    // Display (how big the image renders in the canvas area)
    const [dispW, setDispW] = useState(0);
    const [dispH, setDispH] = useState(0);
    const [displayScale, setDisplayScale] = useState(1); // original-to-display ratio

    // Crop (all in display-image px relative to image top-left)
    const [crop, setCrop] = useState<CropArea>({ x: 0, y: 0, w: 200, h: 200 });

    // Controls
    const [rotation, setRotation] = useState(0);   // 0, 90, 180, 270 degrees
    const [zoom, setZoom] = useState(1);
    const minZoom = 0.5;
    const maxZoom = 3;
    const cropHelpId = useId();
    const [showGrid, setShowGrid] = useState(false);
    const [isExporting, setIsExporting] = useState(false);
    const [exportError, setExportError] = useState('');
    const exportButton = useRef<HTMLButtonElement>(null);
    const returnToExportOnFailure = useRef(false);
    useEffect(() => {
        if (isExporting || !exportError || !returnToExportOnFailure.current) return;
        returnToExportOnFailure.current = false;
        if (document.activeElement === document.body || document.activeElement === exportButton.current) {
            exportButton.current?.focus({ preventScroll: true });
        }
    }, [exportError, isExporting]);
    const [cursor, setCursor] = useState('default');

    // Refs
    const canvasAreaRef = useRef<HTMLDivElement>(null);
    const imgContainerRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);          // visible display img
    const loaderImgRef = useRef<HTMLImageElement | null>(null); // hidden loader img (for canvas ops)
    const previewCanvasRef = useRef<HTMLCanvasElement>(null);
    const dragRef = useRef<DragState | null>(null);
    const isDraggingRef = useRef(false);

    // Stable refs for values accessed in event handlers (prevents stale closures)
    const onCancelRef = useRef(onCancel);
    onCancelRef.current = onCancel;
    const onConfirmRef = useRef(onConfirm);
    onConfirmRef.current = onConfirm;
    const activeExport = useRef<symbol | null>(null);
    const cancelCrop = useCallback(() => {
        activeExport.current = null;
        onCancelRef.current();
    }, []);
    const dialogRef = useDialog(true, cancelCrop);
    const headingRef = useRef<HTMLSpanElement>(null);
    const currentFile = useRef(file);
    useEffect(() => {
        if (currentFile.current === file) return;
        currentFile.current = file;
        headingRef.current?.focus({ preventScroll: true });
    }, [file]);
    const cropRef = useRef(crop);
    cropRef.current = crop;
    const [cropKeyboardStatus, setCropKeyboardStatus] = useState('');
    const announceKeyboardCrop = useRef(false);
    useEffect(() => {
        if (!announceKeyboardCrop.current || dispW <= 0 || dispH <= 0) {
            setCropKeyboardStatus('');
            return;
        }
        announceKeyboardCrop.current = false;
        const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });
        setCropKeyboardStatus(`Crop centre: ${percent.format((crop.x + crop.w / 2) / dispW)} across, ${percent.format((crop.y + crop.h / 2) / dispH)} down. Frame width: ${percent.format(crop.w / dispW)} of the image.`);
    }, [crop, dispW, dispH]);
    const aspectRatioRef = useRef(aspectRatio);
    aspectRatioRef.current = aspectRatio;
    const dispWRef = useRef(dispW);
    dispWRef.current = dispW;
    const dispHRef = useRef(dispH);
    dispHRef.current = dispH;

    // ── Load image ──────────────────────────────────────────────────────────

    useEffect(() => {
        const url = URL.createObjectURL(file);
        setLoaded(false);
        setLoadError(false);
        setImgSrc(url);
        setIsExporting(false);
        setExportError('');
        return () => {
            activeExport.current = null;
            URL.revokeObjectURL(url);
        };
    }, [file]);

    // ── Compute display size ─────────────────────────────────────────────────

    const computeLayout = useCallback((nw: number, nh: number, rot: number, keep?: CropArea) => {
        const container = canvasAreaRef.current;
        if (!container) return;

        const rect = container.getBoundingClientRect();
        const pad = 48;
        // Keep the ordinary canvas padding, but don't apply its size floor
        // when the visible canvas is smaller than that floor.
        const fitInCanvas = (side: number) => Math.max(1, Math.min(Math.max(side - pad * 2, 80), Math.floor(side * 0.93)));
        const maxW = fitInCanvas(rect.width);
        const maxH = fitInCanvas(rect.height);

        // For 90°/270° the effective visual size has width/height swapped
        const isRotated90 = rot === 90 || rot === 270;
        const effectiveW = isRotated90 ? nh : nw;
        const effectiveH = isRotated90 ? nw : nh;

        const scale = Math.min(maxW / effectiveW, maxH / effectiveH, 1);
        const dw = Math.max(1, Math.round(effectiveW * scale));
        const dh = Math.max(1, Math.round(effectiveH * scale));

        setDispW(dw);
        setDispH(dh);
        setDisplayScale(scale);

        if (keep && dw > 0 && dh > 0) {
            let w = Math.min(dw, keep.w * dw);
            let h = Math.min(dh, keep.h * dh);
            if (aspectRatio && w / h > aspectRatio) w = h * aspectRatio;
            else if (aspectRatio) h = w / aspectRatio;
            const centerX = (keep.x + keep.w / 2) * dw;
            const centerY = (keep.y + keep.h / 2) * dh;
            setCrop({
                x: Math.max(0, Math.min(dw - w, centerX - w / 2)),
                y: Math.max(0, Math.min(dh - h, centerY - h / 2)),
                w, h,
            });
            return;
        }

        // Initialise crop centred with 85% coverage
        let cw: number, ch: number;
        if (aspectRatio) {
            if (dw / dh > aspectRatio) {
                ch = dh * 0.85;
                cw = ch * aspectRatio;
            } else {
                cw = dw * 0.85;
                ch = cw / aspectRatio;
            }
        } else {
            cw = dw * 0.85;
            ch = dh * 0.85;
        }
        cw = Math.min(cw, dw);
        ch = Math.min(ch, dh);

        setCrop({
            x: (dw - cw) / 2,
            y: (dh - ch) / 2,
            w: cw,
            h: ch,
        });
    }, [aspectRatio]);

    useEffect(() => {
        const area = canvasAreaRef.current;
        if (!area || !loaded || !natW || !natH) return;
        let previous = area.getBoundingClientRect();
        let frame = 0;
        const refit = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                const next = area.getBoundingClientRect();
                if (!next.width || !next.height || (
                    Math.abs(next.width - previous.width) < 1 && Math.abs(next.height - previous.height) < 1
                )) return;
                previous = next;
                const { x, y, w, h } = cropRef.current;
                const width = dispWRef.current;
                const height = dispHRef.current;
                const keep = width > 0 && height > 0
                    ? { x: x / width, y: y / height, w: w / width, h: h / height }
                    : undefined;
                computeLayout(natW, natH, rotation, keep);
            });
        };
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refit) : null;
        if (observer) observer.observe(area);
        else window.addEventListener('resize', refit);
        return () => {
            cancelAnimationFrame(frame);
            observer?.disconnect();
            if (!observer) window.removeEventListener('resize', refit);
        };
    }, [computeLayout, loaded, natW, natH, rotation]);

    const handleImgLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
        const img = e.currentTarget;
        setLoadError(false);
        const nw = img.naturalWidth;
        const nh = img.naturalHeight;
        // Store the decoded image element for canvas operations
        loaderImgRef.current = img;
        setNatW(nw);
        setNatH(nh);
        // computeLayout needs the canvas area container to be mounted — defer one tick
        requestAnimationFrame(() => {
            computeLayout(nw, nh, 0);
            setLoaded(true);
        });
    };

    const nudgeCrop = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'PageUp' || event.key === 'PageDown') {
            event.preventDefault();
            announceKeyboardCrop.current = true;
            const delta = (event.key === 'PageUp' ? 1 : -1) * (event.shiftKey ? 32 : 12);
            setCrop(previous => {
                if (previous.w <= 0 || previous.h <= 0 || dispW <= 0 || dispH <= 0) return previous;
                const minScale = Math.min(1, Math.max(MIN_CROP_PX / previous.w, MIN_CROP_PX / previous.h));
                const maxScale = Math.min(dispW / previous.w, dispH / previous.h);
                const scale = Math.min(maxScale, Math.max(minScale, 1 + delta / Math.max(previous.w, previous.h)));
                const w = previous.w * scale, h = previous.h * scale;
                return {
                    x: Math.max(0, Math.min(dispW - w, previous.x + (previous.w - w) / 2)),
                    y: Math.max(0, Math.min(dispH - h, previous.y + (previous.h - h) / 2)),
                    w, h,
                };
            });
            return;
        }
        const step = event.shiftKey ? 16 : 4;
        const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
        const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        announceKeyboardCrop.current = true;
        setCrop(previous => ({
            ...previous,
            x: Math.max(0, Math.min(previous.x + dx, dispW - previous.w)),
            y: Math.max(0, Math.min(previous.y + dy, dispH - previous.h)),
        }));
    };

    // ── Rotation control ─────────────────────────────────────────────────────

    const handleRotate = (dir: 'cw' | 'ccw') => {
        const next = ((rotation + (dir === 'cw' ? 90 : -90)) % 360 + 360) % 360;
        let keep: CropArea | undefined;
        if (dispW > 0 && dispH > 0) {
            const { x, y, w, h } = cropRef.current;
            keep = dir === 'cw'
                ? { x: 1 - (y + h) / dispH, y: x / dispW, w: h / dispH, h: w / dispW }
                : { x: y / dispH, y: 1 - (x + w) / dispW, w: h / dispH, h: w / dispW };
            if (aspectRatio && aspectRatio !== 1) {
                // A locked portrait frame cannot rotate with the image. Keep the
                // same focal point and fraction of the largest frame that fits,
                // rather than recentering or shrinking it on every quarter-turn.
                const fraction = Math.min(1, w / Math.min(dispW, dispH * aspectRatio));
                const width = fraction * Math.min(dispH, dispW * aspectRatio);
                const nextW = width / dispH;
                const nextH = width / aspectRatio / dispW;
                keep = { x: keep.x + (keep.w - nextW) / 2, y: keep.y + (keep.h - nextH) / 2, w: nextW, h: nextH };
            }
        }
        setRotation(next);
        if (natW && natH) computeLayout(natW, natH, next, keep);
    };

    const resetCrop = () => {
        setRotation(0);
        setZoom(1);
        if (natW && natH) computeLayout(natW, natH, 0);
    };

    // ── Document-level pointer listeners for drag ────────────────────────────

    useEffect(() => {
        const getXY = (e: MouseEvent | TouchEvent): { px: number; py: number } => {
            const container = imgContainerRef.current;
            if (!container) return { px: 0, py: 0 };
            const touch = 'touches' in e ? (e.touches[0] || e.changedTouches[0]) : null;
            const cx = touch ? touch.clientX : (e as MouseEvent).clientX;
            const cy = touch ? touch.clientY : (e as MouseEvent).clientY;
            return cropPoint(container, cx, cy);
        };

        const onMove = (e: MouseEvent | TouchEvent) => {
            if (!dragRef.current || !imgContainerRef.current) return;
            if ('touches' in e) e.preventDefault();

            const { px, py } = getXY(e);
            const dx = px - dragRef.current.startX;
            const dy = py - dragRef.current.startY;
            const { type, snapCrop: sc } = dragRef.current;

            const iW = dispWRef.current;
            const iH = dispHRef.current;
            const ar = aspectRatioRef.current;

            setCrop(() => {
                if (type === 'body') {
                    return {
                        ...sc,
                        x: Math.max(0, Math.min(sc.x + dx, iW - sc.w)),
                        y: Math.max(0, Math.min(sc.y + dy, iH - sc.h)),
                    };
                }

                const moveLeft = type.includes('w'), moveRight = type.includes('e');
                const moveTop = type.includes('n'), moveBottom = type.includes('s');
                const fixedX = moveLeft ? sc.x + sc.w : sc.x;
                const fixedY = moveTop ? sc.y + sc.h : sc.y;
                const horizontalRoom = moveLeft ? fixedX : iW - fixedX;
                const verticalRoom = moveTop ? fixedY : iH - fixedY;

                // Leave room to resize small canvases without forcing any part outside the image.
                const boundedSize = (desired: number, imageSize: number, available: number) =>
                    Math.min(available, Math.max(Math.min(MIN_CROP_PX, imageSize / 2), desired));
                if (ar) {
                    const targetWidth = sc.w + (moveLeft ? -dx : dx);
                    const targetHeight = sc.h + (moveTop ? -dy : dy);
                    const desiredWidth = Math.max(targetWidth, targetHeight * ar);
                    const w = boundedSize(desiredWidth, Math.min(iW, iH * ar), Math.min(horizontalRoom, verticalRoom * ar));
                    const h = w / ar;
                    return { x: moveLeft ? fixedX - w : fixedX, y: moveTop ? fixedY - h : fixedY, w, h };
                }

                const w = moveLeft || moveRight
                    ? boundedSize(sc.w + (moveLeft ? -dx : dx), iW, horizontalRoom) : sc.w;
                const h = moveTop || moveBottom
                    ? boundedSize(sc.h + (moveTop ? -dy : dy), iH, verticalRoom) : sc.h;
                return { x: moveLeft ? fixedX - w : fixedX, y: moveTop ? fixedY - h : fixedY, w, h };
            });
        };

        const onUp = () => {
            dragRef.current = null;
            isDraggingRef.current = false;
        };

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        document.addEventListener('touchmove', onMove, { passive: false });
        document.addEventListener('touchend', onUp);
        document.addEventListener('touchcancel', onUp);

        return () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            document.removeEventListener('touchmove', onMove);
            document.removeEventListener('touchend', onUp);
            document.removeEventListener('touchcancel', onUp);
        };
    }, []); // Empty deps — reads from refs

    // ── Pointer down on image container ─────────────────────────────────────

    const getHandleAt = useCallback((px: number, py: number): HandleType | null => {
        const { x, y, w, h } = cropRef.current;
        const handles: [HandleType, number, number][] = [
            ['nw', x, y], ['ne', x + w, y],
            ['sw', x, y + h], ['se', x + w, y + h],
        ];
        if (!aspectRatio) {
            handles.push(
                ['n', x + w / 2, y], ['s', x + w / 2, y + h],
                ['e', x + w, y + h / 2], ['w', x, y + h / 2],
            );
        }
        for (const [type, hx, hy] of handles) {
            if (Math.hypot(px - hx, py - hy) < HANDLE_HIT_RADIUS) return type;
        }
        return null;
    }, [aspectRatio]);

    const onPointerDown = useCallback((e: React.MouseEvent | React.TouchEvent) => {
        if (!imgContainerRef.current) return;
        e.preventDefault();
        e.stopPropagation();

        const touch = 'touches' in e ? e.touches[0] : null;
        const cx = touch ? touch.clientX : (e as React.MouseEvent).clientX;
        const cy = touch ? touch.clientY : (e as React.MouseEvent).clientY;

        const { px, py } = cropPoint(imgContainerRef.current, cx, cy);

        const handle = getHandleAt(px, py);
        const c = cropRef.current;

        if (handle) {
            dragRef.current = { type: handle, startX: px, startY: py, snapCrop: { ...c } };
            isDraggingRef.current = true;
            return;
        }

        // Inside crop body?
        if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) {
            dragRef.current = { type: 'body', startX: px, startY: py, snapCrop: { ...c } };
            isDraggingRef.current = true;
        }
    }, [getHandleAt]);

    const onMouseMove = useCallback((e: React.MouseEvent) => {
        if (!imgContainerRef.current || isDraggingRef.current) return;
        const { px, py } = cropPoint(imgContainerRef.current, e.clientX, e.clientY);

        const handle = getHandleAt(px, py);
        if (handle) {
            const cursors: Record<HandleType, string> = {
                body: 'move', nw: 'nwse-resize', se: 'nwse-resize',
                ne: 'nesw-resize', sw: 'nesw-resize',
                n: 'n-resize', s: 's-resize', e: 'e-resize', w: 'w-resize',
            };
            setCursor(cursors[handle]);
            return;
        }
        const c = cropRef.current;
        if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) {
            setCursor('move');
        } else {
            setCursor('default');
        }
    }, [getHandleAt]);

    // ── Live preview canvas ──────────────────────────────────────────────────

    useEffect(() => {
        if (!loaded || !loaderImgRef.current || !previewCanvasRef.current) return;

        const img = loaderImgRef.current;
        const canvas = previewCanvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx || dispW === 0 || dispH === 0) return;

        // Crop in display-px → translate to rotated-image natural px
        const isRotated90 = rotation === 90 || rotation === 270;
        const rotNatW = isRotated90 ? natH : natW;
        const rotNatH = isRotated90 ? natW : natH;

        const scaleX = rotNatW / dispW;
        const scaleY = rotNatH / dispH;

        const origX = crop.x * scaleX;
        const origY = crop.y * scaleY;
        const origW = crop.w * scaleX;
        const origH = crop.h * scaleY;

        // Preview output size
        const pW = 180;
        const pAR = crop.w / Math.max(crop.h, 1);
        const pH = aspectRatio ? pW / aspectRatio : pW / pAR;

        canvas.width = Math.round(pW);
        canvas.height = Math.round(Math.max(pH, 1));
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Build the rotated image in a temp canvas then crop from it
        const tmpC = document.createElement('canvas');
        tmpC.width = rotNatW;
        tmpC.height = rotNatH;
        const tmpCtx = tmpC.getContext('2d')!;

        tmpCtx.save();
        tmpCtx.translate(rotNatW / 2, rotNatH / 2);
        tmpCtx.rotate((rotation * Math.PI) / 180);
        // After rotation (90°), the original natW becomes height → offset -natW/2
        tmpCtx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
        tmpCtx.restore();

        ctx.drawImage(tmpC, origX, origY, origW, origH, 0, 0, pW, Math.max(pH, 1));
    }, [crop, rotation, loaded, natW, natH, dispW, dispH, aspectRatio]);

    // ── Image CSS for rotated display ────────────────────────────────────────

    const getImgCSS = (): React.CSSProperties => {
        // For 0°/180° the container and img share the same w/h
        if (rotation === 0) {
            return { width: '100%', height: '100%', display: 'block', userSelect: 'none' };
        }
        if (rotation === 180) {
            return { width: '100%', height: '100%', display: 'block', transform: 'rotate(180deg)', userSelect: 'none' };
        }
        // For 90°/270°: the "container" is { dispW × dispH } = { natH*scale × natW*scale }
        // The img's natural display size (un-rotated) is { natW*scale × natH*scale } = { dispH × dispW }
        // We rotate it 90°/270° so it visually becomes dispW × dispH again.
        // We position it absolutely centred within the container.
        const imgW = dispH; // natural dimension width at display scale
        const imgH = dispW; // natural dimension height at display scale
        return {
            position: 'absolute',
            width: imgW,
            height: imgH,
            top: (dispH - imgH) / 2,
            left: (dispW - imgW) / 2,
            display: 'block',
            transform: `rotate(${rotation}deg)`,
            transformOrigin: 'center',
            userSelect: 'none',
        };
    };

    // ── Export ────────────────────────────────────────────────────────────────

    const handleConfirm = useCallback(async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!loaderImgRef.current || activeExport.current || isExporting || !loaded) return;
        returnToExportOnFailure.current = event.detail === 0 && document.activeElement === event.currentTarget;
        const attempt = Symbol();
        activeExport.current = attempt;
        setExportError('');
        setIsExporting(true);

        try {
            const img = loaderImgRef.current;
            const isRotated90 = rotation === 90 || rotation === 270;
            const rotNatW = isRotated90 ? natH : natW;
            const rotNatH = isRotated90 ? natW : natH;

            const scaleX = rotNatW / dispW;
            const scaleY = rotNatH / dispH;

            const origX = crop.x * scaleX;
            const origY = crop.y * scaleY;
            const origW = crop.w * scaleX;
            const origH = crop.h * scaleY;

            // Create rotated source canvas
            const tmpC = document.createElement('canvas');
            tmpC.width = rotNatW;
            tmpC.height = rotNatH;
            const tmpCtx = tmpC.getContext('2d')!;
            tmpCtx.save();
            tmpCtx.translate(rotNatW / 2, rotNatH / 2);
            tmpCtx.rotate((rotation * Math.PI) / 180);
            tmpCtx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
            tmpCtx.restore();

            // Crop to output canvas
            const outW = Math.round(origW);
            const outH = Math.round(origH);
            const outC = document.createElement('canvas');
            outC.width = outW;
            outC.height = outH;
            const outCtx = outC.getContext('2d')!;
            outCtx.drawImage(tmpC, origX, origY, origW, origH, 0, 0, outW, outH);

            const blob = await new Promise<Blob>((resolve, reject) =>
                outC.toBlob(b => b ? resolve(b) : reject(new Error('Canvas export failed')), 'image/jpeg', 0.92)
            );

            // The former canvas callback can finish after Cancel, Escape,
            // or a replacement file. Do not start that canceled upload.
            if (activeExport.current !== attempt) return;
            const originalBase = (file.name || 'cropped').replace(/\.[^.]+$/, '');
            const croppedFile = new File([blob], `${originalBase}.jpg`, {
                type: 'image/jpeg',
                lastModified: Date.now(),
            });
            onConfirmRef.current(croppedFile);
            activeExport.current = null;
        } catch (err) {
            if (activeExport.current !== attempt) return;
            activeExport.current = null;
            console.error('Crop export failed:', err);
            setExportError('Could not create the cropped image. Your crop is kept. Select Use image to try again.');
            setIsExporting(false);
        }
    }, [isExporting, loaded, rotation, natW, natH, dispW, dispH, crop, file.name]);

    // ── Render handles ────────────────────────────────────────────────────────

    const renderHandles = () => {
        const { x, y, w, h } = crop;

        const corners: [HandleType, number, number][] = [
            ['nw', x, y], ['ne', x + w, y],
            ['sw', x, y + h], ['se', x + w, y + h],
        ];
        const edges: [HandleType, number, number][] = !aspectRatio ? [
            ['n', x + w / 2, y], ['s', x + w / 2, y + h],
            ['e', x + w, y + h / 2], ['w', x, y + h / 2],
        ] : [];

        const cursorMap: Record<HandleType, string> = {
            body: 'move', nw: 'nwse-resize', se: 'nwse-resize',
            ne: 'nesw-resize', sw: 'nesw-resize',
            n: 'n-resize', s: 's-resize', e: 'e-resize', w: 'w-resize',
        };

        return [...corners, ...edges].map(([type, hx, hy]) => {
            const isCorner = corners.some(([t]) => t === type);
            return (
                <div
                    key={type}
                    style={{
                        position: 'absolute',
                        left: hx - HANDLE_VIS_SIZE / 2,
                        top: hy - HANDLE_VIS_SIZE / 2,
                        width: HANDLE_VIS_SIZE,
                        height: HANDLE_VIS_SIZE,
                        background: '#ffffff',
                        border: '2px solid #8D6E63',
                        borderRadius: isCorner ? '3px' : '50%',
                        boxShadow: '0 2px 6px rgba(0,0,0,0.35), 0 0 0 1px rgba(141,110,99,0.4)',
                        cursor: cursorMap[type],
                        zIndex: 21,
                        // Extend hit area without affecting visual via pseudo — use border-box trick
                        pointerEvents: 'none', // handled via imgContainerRef mousedown
                    }}
                />
            );
        });
    };

    // ── Preview dimensions ─────────────────────────────────────────────────
    const previewRatio = aspectRatio || Math.max(crop.w, 1) / Math.max(crop.h, 1);
    const previewW = Math.min(170, 250 * previewRatio);
    const previewH = Math.min(250, previewW / previewRatio);

    // Dimension readout in original pixels
    const isRotated90 = rotation === 90 || rotation === 270;
    const rotNatW = isRotated90 ? natH : natW;
    const rotNatH = isRotated90 ? natW : natH;
    const origCropW = dispW > 0 ? Math.round(crop.w * (rotNatW / dispW)) : 0;
    const origCropH = dispH > 0 ? Math.round(crop.h * (rotNatH / dispH)) : 0;

    // ── Render ────────────────────────────────────────────────────────────────

    return (
        <div
            className="crop-modal-backdrop"
            onClick={(e) => { if (e.target === e.currentTarget) cancelCrop(); }}
        >
            <div ref={dialogRef} className="crop-modal-container" role="dialog" aria-modal="true" aria-label={`Crop ${contextLabel}`} tabIndex={-1}>

                {/* ── Header ───────────────────────────────────────────── */}
                <div className="crop-modal-header">
                    <button
                        type="button"
                        onClick={cancelCrop}
                        className="crop-modal-close-btn"
                        aria-label="Cancel cropping"
                        title="Cancel (Esc)"
                    >
                        <X className="w-5 h-5" />
                    </button>
                    <div className="crop-modal-title">
                        <Crop className={isExporting ? "w-5 h-5 max-[480px]:hidden" : "w-5 h-5"} />
                        <span ref={headingRef} role="heading" aria-level={2} tabIndex={-1} data-dialog-focus className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Crop {contextLabel}</span>
                    </div>
                    <button
                        type="button"
                        ref={exportButton}
                        onClick={handleConfirm}
                        disabled={!loaded}
                        aria-disabled={isExporting || undefined}
                        className="crop-modal-confirm-btn aria-disabled:cursor-wait aria-disabled:max-[480px]:!px-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        aria-label={isExporting ? 'Processing image' : 'Use image'}
                        aria-busy={isExporting}
                        title="Use cropped image"
                    >
                        <Check className={isExporting ? "w-4 h-4 max-[480px]:hidden" : "w-4 h-4"} />
                        <span className={isExporting ? '!inline' : undefined}>{isExporting ? 'Processing…' : 'Use image'}</span>
                    </button>
                </div>

                {/* ── Body ─────────────────────────────────────────────── */}
                {exportError && <div className="flex shrink-0 items-center gap-2 px-3 py-1.5">
                    <p className="min-w-0 flex-1 text-sm font-semibold text-danger dark:text-red-300 [@media(max-height:250px)]:text-xs" role="alert">{exportError}</p>
                    <button type="button" className="crop-toolbar-btn min-h-11 shrink-0" aria-label="Dismiss crop error" onClick={() => {
                        setExportError('');
                        requestAnimationFrame(() => exportButton.current?.focus({ preventScroll: true }));
                    }}>Dismiss</button>
                </div>}
                <div className="crop-modal-body">

                    {/* Crop canvas area */}
                    <div
                        ref={canvasAreaRef}
                        className={`crop-canvas-area${!loaded && loadError ? ' crop-canvas-recovery' : ''}`}
                        style={{ cursor }}
                    >
                        {/* Hidden loader img — always in DOM so onLoad fires immediately */}
                        <img
                            src={imgSrc}
                            alt=""
                            onLoad={handleImgLoad}
                            onError={() => { if (imgSrc) setLoadError(true); }}
                            style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }}
                            draggable={false}
                        />

                        {!loaded && (loadError ? (
                            <div className="crop-loading px-4 text-center">
                                <p role="alert">This image couldn’t be opened. Choose another JPG, PNG, or WEBP file.</p>
                                <button type="button" className="crop-toolbar-btn min-h-11" onClick={onChooseAnother ?? cancelCrop}>{onChooseAnother ? "Choose another image" : "Close crop preview"}</button>
                            </div>
                        ) : (
                            <div className="crop-loading" role="status">
                                <div className="crop-loading-spinner" aria-hidden="true" />
                                <span>Loading image…</span>
                            </div>
                        ))}

                        {loaded && (
                            <div
                                ref={imgContainerRef}
                                style={{
                                    position: 'relative',
                                    width: dispW,
                                    height: dispH,
                                    overflow: 'hidden',
                                    flexShrink: 0,
                                    transform: `scale(${zoom})`,
                                    transformOrigin: 'center',
                                    userSelect: 'none',
                                }}
                                onMouseDown={onPointerDown}
                                onMouseMove={onMouseMove}
                                onTouchStart={onPointerDown}
                            >
                                {/* Visible image — same src, no onLoad needed */}
                                <img
                                    ref={imgRef}
                                    src={imgSrc}
                                    alt=""
                                    style={getImgCSS()}
                                    draggable={false}
                                />

                                {/* Dim overlays — 4 rects around crop box */}
                                {/* Top */}
                                <div style={{
                                    position: 'absolute', inset: 0,
                                    top: 0, left: 0, right: 0, height: crop.y,
                                    background: 'rgba(0,0,0,0.52)', pointerEvents: 'none',
                                }} />
                                {/* Bottom */}
                                <div style={{
                                    position: 'absolute',
                                    top: crop.y + crop.h, left: 0, right: 0, bottom: 0,
                                    background: 'rgba(0,0,0,0.52)', pointerEvents: 'none',
                                }} />
                                {/* Left */}
                                <div style={{
                                    position: 'absolute',
                                    top: crop.y, left: 0, width: crop.x, height: crop.h,
                                    background: 'rgba(0,0,0,0.52)', pointerEvents: 'none',
                                }} />
                                {/* Right */}
                                <div style={{
                                    position: 'absolute',
                                    top: crop.y, left: crop.x + crop.w, right: 0, height: crop.h,
                                    background: 'rgba(0,0,0,0.52)', pointerEvents: 'none',
                                }} />

                                {/* Circle dim overlay */}
                                {cropShape === 'circle' && (
                                    <div style={{
                                        position: 'absolute',
                                        left: crop.x, top: crop.y,
                                        width: crop.w, height: crop.h,
                                        borderRadius: '50%',
                                        boxShadow: '0 0 0 9999px rgba(0,0,0,0.52)',
                                        pointerEvents: 'none',
                                        zIndex: 5,
                                    }} />
                                )}

                                {/* Crop border */}
                                <div data-crop-position tabIndex={0} role="group" aria-label="Crop position" aria-describedby={cropHelpId}
                                    aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight PageUp PageDown"
                                    onKeyDown={nudgeCrop}
                                    className="focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-white"
                                    style={{
                                    position: 'absolute',
                                    left: crop.x, top: crop.y,
                                    width: crop.w, height: crop.h,
                                    border: '2px solid rgba(255,255,255,0.85)',
                                    borderRadius: cropShape === 'circle' ? '50%' : 3,
                                    boxSizing: 'border-box',
                                    pointerEvents: 'none',
                                    zIndex: 10,
                                }}>
                                    {showGrid && (
                                        <>
                                            <div style={{ position: 'absolute', left: '33.33%', top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,0.35)', pointerEvents: 'none' }} />
                                            <div style={{ position: 'absolute', left: '66.66%', top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,0.35)', pointerEvents: 'none' }} />
                                            <div style={{ position: 'absolute', top: '33.33%', left: 0, right: 0, height: 1, background: 'rgba(255,255,255,0.35)', pointerEvents: 'none' }} />
                                            <div style={{ position: 'absolute', top: '66.66%', left: 0, right: 0, height: 1, background: 'rgba(255,255,255,0.35)', pointerEvents: 'none' }} />
                                        </>
                                    )}
                                </div>

                                {/* Handles */}
                                {renderHandles()}
                            </div>
                        )}
                    </div>

                    {/* ── Preview sidebar ───────────────────────────────── */}
                    <div className="crop-preview-panel" style={!loaded && loadError ? { display: 'none' } : undefined}>
                        <div className="crop-preview-section">
                            <span className="crop-preview-heading">Live Preview</span>

                            <div
                                className="crop-preview-frame"
                                style={{
                                    width: previewW,
                                    height: previewH,
                                    borderRadius: cropShape === 'circle' ? '50%' : 12,
                                }}
                            >
                                <canvas
                                    ref={previewCanvasRef}
                                    style={{
                                        width: '100%',
                                        height: '100%',
                                        objectFit: 'contain',
                                        borderRadius: cropShape === 'circle' ? '50%' : 12,
                                    }}
                                />
                            </div>

                            <div className="crop-preview-context-label">
                                {contextLabel}
                            </div>

                            {origCropW > 0 && (
                                <div className="crop-dimension-chip">
                                    {origCropW.toLocaleString()} × {origCropH.toLocaleString()} px
                                </div>
                            )}
                        </div>

                        {/* Tips */}
                        <div className="crop-tips">
                            <p className="crop-tip-heading">Tips</p>
                            <div className="crop-tip-item">
                                <Move className="w-3.5 h-3.5" />
                                <span id={cropHelpId}>Drag to move, or focus the crop and use arrow keys. Page Up makes it larger; Page Down makes it smaller.</span>
                            </div>
                            <div className="crop-tip-item">
                                <Maximize2 className="w-3.5 h-3.5" />
                                <span>Corner handles to resize</span>
                            </div>
                            <div className="crop-tip-item">
                                <ZoomIn className="w-3.5 h-3.5" />
                                <span>Zoom to check details</span>
                            </div>
                        </div>
                    </div>
                </div>

                {loaded && <p aria-hidden="true" className="crop-compact-keys">Arrows move · Page Up/Down resize</p>}
                {/* ── Footer toolbar ────────────────────────────────────── */}
                <p role="status" aria-atomic="true" data-crop-keyboard-status className="sr-only">{cropKeyboardStatus}</p>
                {loaded && <div className="crop-modal-footer" role="group" aria-label="Crop tools" inert={isExporting}>

                    {/* Rotate */}
                    <div className="crop-toolbar-group">
                        <button type="button" onClick={() => handleRotate('ccw')} className="crop-toolbar-btn" title="Rotate counter-clockwise" aria-label="Rotate counter-clockwise">
                            <RotateCcw className="w-4 h-4" />
                            <span className="crop-toolbar-btn-label">Rotate</span>
                        </button>
                        <button type="button" onClick={() => handleRotate('cw')} className="crop-toolbar-btn" title="Rotate clockwise" aria-label="Rotate clockwise">
                            <RotateCw className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="crop-toolbar-divider" />

                    <button type="button" onClick={resetCrop} className="crop-toolbar-btn" title="Reset crop" aria-label="Reset crop"><Maximize2 className="w-4 h-4" aria-hidden="true" /><span className="crop-toolbar-btn-label">Reset</span></button>

                    {/* Grid */}
                    <button
                        type="button"
                        onClick={() => setShowGrid(g => !g)}
                        aria-pressed={showGrid}
                        className={`crop-toolbar-btn ${showGrid ? 'crop-toolbar-btn-active' : ''}`}
                        title="Toggle rule-of-thirds grid"
                    >
                        <Grid3x3 className="w-4 h-4" />
                        <span className="crop-toolbar-btn-label">Grid</span>
                    </button>

                    <div className="crop-toolbar-divider" />

                    {/* Zoom */}
                    <div className="crop-zoom-control">
                        <button
                            type="button"
                            onClick={() => { if (zoom > minZoom) setZoom(z => Math.max(minZoom, parseFloat((z - 0.1).toFixed(1)))); }}
                            aria-disabled={zoom <= minZoom || undefined}
                            className="crop-toolbar-btn aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                            style={{ padding: '7px 8px' }}
                            title="Zoom out"
                        >
                            <ZoomOut className="w-4 h-4" />
                        </button>
                        <input
                            type="range"
                            min={minZoom}
                            max={maxZoom}
                            step="0.1"
                            value={zoom}
                            onChange={e => setZoom(parseFloat(e.target.value))}
                            className="crop-zoom-slider focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-offset-4 focus-visible:!outline-current"
                            aria-label="Zoom level"
                            aria-valuetext={`${Math.round(zoom * 100).toLocaleString()} percent`}
                        />
                        <button
                            type="button"
                            onClick={() => { if (zoom < maxZoom) setZoom(z => Math.min(maxZoom, parseFloat((z + 0.1).toFixed(1)))); }}
                            aria-disabled={zoom >= maxZoom || undefined}
                            className="crop-toolbar-btn aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                            style={{ padding: '7px 8px' }}
                            title="Zoom in"
                        >
                            <ZoomIn className="w-4 h-4" />
                        </button>
                        <span className="crop-zoom-label !text-text-body dark:!text-dark-text-body">{Math.round(zoom * 100).toLocaleString()}%</span>
                    </div>

                </div>}
            </div>
        </div>
    );
};
