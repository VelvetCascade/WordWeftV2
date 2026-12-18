import React, { useState, useRef, useLayoutEffect } from 'react';
import { getImageKitAuth, reportImageUploadDiagnostic, uploadImageToImageKit } from '../api/client';
import imageCompression from 'browser-image-compression';
import { Upload, X, Loader2, AlertCircle, RotateCcw, ImageOff } from 'lucide-react';
import { ImageCropModal } from './ImageCropModal';
import { newUploadReference, uploadErrorMessage } from '../utils/uploadDiagnostics';

interface ImageUploadProps {
    value?: string;
    onChange: (url: string, fileId: string | null) => void;
    className?: string;
    fallbackUrl?: string;
    disclosePreviewFailure?: boolean;
    emptySelectionDescription?: string;
    label?: string;
    cropContextLabel?: string;
    removeButtonLabel?: string;
    /** Aspect ratio for crop (width/height). e.g., 2/3 for book covers, 1 for avatars. Undefined = free-form. */
    aspectRatio?: number;
    /** Shape of the crop area. 'circle' for avatars, 'rect' for everything else. */
    cropShape?: 'rect' | 'circle';
    disabled?: boolean;
    onBusyChange?: (busy: boolean) => void;
}

export const ImageUpload: React.FC<ImageUploadProps> = ({
    value,
    onChange,
    className = "",
    fallbackUrl,
    disclosePreviewFailure = false,
    emptySelectionDescription,
    label = "Upload Image",
    cropContextLabel,
    removeButtonLabel,
    aspectRatio,
    cropShape = 'rect',
    disabled = false,
    onBusyChange,
}) => {
    const [uploading, setUploading] = useState(false);
    const [progress, setProgress] = useState(0);
    const [statusText, setStatusText] = useState('');
    const [error, setError] = useState('');
    const [uploadReference, setUploadReference] = useState('');
    const [readyImage, setReadyImage] = useState<string | null>(null);
    const [retryFile, setRetryFile] = useState<File | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const chooseImageButton = useRef<HTMLButtonElement>(null);
    const retryUploadButton = useRef<HTMLButtonElement>(null);
    const uploadStatus = useRef<HTMLDivElement>(null);
    const restoreKeyboardRetry = useRef(false);
    useLayoutEffect(() => {
        if (!restoreKeyboardRetry.current) return;
        if (uploading) {
            if (document.activeElement === document.body) uploadStatus.current?.focus({ preventScroll: true });
            return;
        }
        restoreKeyboardRetry.current = false;
        if (document.activeElement === document.body || document.activeElement === uploadStatus.current) {
            (error && retryFile ? retryUploadButton.current : chooseImageButton.current)?.focus({ preventScroll: true });
        }
    }, [uploading, error, retryFile]);
    const uploadingRef = useRef(false);
    const [cropFile, setCropFile] = useState<File | null>(null);
    const [failedPreviewUrls, setFailedPreviewUrls] = useState<Set<string>>(() => new Set());
    const keyboardPreviewRetry = useRef<string | null>(null);
    const [previewRetryFor, setPreviewRetryFor] = useState<string | null>(null);
    const [previewRestored, setPreviewRestored] = useState<string | null>(null);
    const retryPreviewButton = useRef<HTMLButtonElement>(null);
    const uniqueId = useRef(`image-upload-${Math.random().toString(36).slice(2, 8)}`);

    const rejectPickedImage = (input: HTMLInputElement, message: string) => {
        setError(message);
        setUploadReference('');
        setReadyImage(null);
        setCropFile(null);
        input.value = '';
        requestAnimationFrame(() => {
            const trigger = chooseImageButton.current;
            const notice = document.getElementById(`${uniqueId.current}-error`);
            if (!trigger || !notice || (document.activeElement !== trigger && document.activeElement !== input
                && document.activeElement !== document.body)) return;
            const viewport = window.visualViewport;
            const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector('.v2-nav-wrap')?.getBoundingClientRect().bottom ?? 0) + 8;
            const visibleBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
            const dock = document.querySelector('.v2-bottom-nav');
            const bottom = (dock?.getClientRects().length ? Math.min(visibleBottom, dock.getBoundingClientRect().top) : visibleBottom) - 8;
            const bounds = notice.getBoundingClientRect();
            const dialog = notice.closest('[role="dialog"]')?.getBoundingClientRect();
            if (bounds.top < Math.max(top, dialog?.top ?? top) || bounds.bottom > Math.min(bottom, dialog?.bottom ?? bottom)) {
                notice.scrollIntoView({ block: 'center', behavior: 'instant' });
            }
        });
    };

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            rejectPickedImage(e.currentTarget, 'Choose a JPG, PNG, or WEBP image.');
            return;
        }

        if (file.size === 0) {
            rejectPickedImage(e.currentTarget, 'Choose an image file that isn’t empty.');
            return;
        }

        // 1. Size Check (5MB max before compression)
        if (file.size > 5 * 1024 * 1024) {
            rejectPickedImage(e.currentTarget, 'This image is over 5 MB. Choose a smaller file and try again.');
            return;
        }

        // Choosing another file does not replace the previous retry until the
        // new crop is confirmed. Cancelling still leaves the old retry usable.
        if (!retryFile) {
            setError('');
            setUploadReference('');
            setReadyImage(null);
        }
        setCropFile(file);
    };

    const handleCropConfirm = async (croppedFile: File) => {
        setCropFile(null);
        await processAndUpload(croppedFile);
    };

    const handleCropCancel = () => {
        setCropFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const processAndUpload = async (file: File) => {
        if (uploadingRef.current || disabled) return;
        uploadingRef.current = true;
        const reference = newUploadReference();
        setUploadReference(reference);
        setRetryFile(file);
        setError('');
        setReadyImage(null);
        setUploading(true);
        onBusyChange?.(true);
        setProgress(5);
        setStatusText('Preparing image…');
        void reportImageUploadDiagnostic({ uploadId: reference, event: 'selected', contentType: file.type, sizeBytes: file.size }).catch(() => undefined);

        try {
            const options = {
                maxSizeMB: 1,
                maxWidthOrHeight: 1920,
                useWebWorker: true
            };
            const compressedFile = await imageCompression(file, options);
            setProgress(20);
            setStatusText('Starting secure upload…');

            const auth = await getImageKitAuth(reference);
            void reportImageUploadDiagnostic({ uploadId: reference, event: 'auth_ready', contentType: compressedFile.type, sizeBytes: compressedFile.size }).catch(() => undefined);
            setProgress(25);
            setStatusText('Uploading image…');

            const data = await uploadImageToImageKit(
                compressedFile,
                auth,
                file.name || compressedFile.name || 'upload.jpg',
                (providerProgress) => setProgress(25 + Math.round(providerProgress * 0.75)),
            );
            setProgress(100);
            setStatusText('Upload complete');
            setRetryFile(null);
            void reportImageUploadDiagnostic({ uploadId: reference, event: 'uploaded', contentType: compressedFile.type, sizeBytes: compressedFile.size, httpStatus: 200 }).catch(() => undefined);
            
            // Pass back URL and File ID
            onChange(data.url, data.fileId);
            setReadyImage(data.url);

        } catch (err: any) {
            console.error(err);
            const message = uploadErrorMessage(err?.status, err?.diagnostic || err?.message);
            setError(message);
            void reportImageUploadDiagnostic({
                uploadId: reference,
                event: 'failed',
                contentType: file.type,
                sizeBytes: file.size,
                httpStatus: err?.status,
                message: String(err?.diagnostic || err?.message || 'client_upload_failure').slice(0, 300),
            }).catch(() => undefined);
        } finally {
            uploadingRef.current = false;
            setUploading(false);
            onBusyChange?.(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleRemove = (event: React.MouseEvent<HTMLButtonElement>) => {
        setRetryFile(null);
        setError('');
        setUploadReference('');
        onChange('', null);
        setReadyImage(null);
        if (event.detail === 0) {
            const choose = chooseImageButton.current;
            choose?.focus({ preventScroll: true });
            requestAnimationFrame(() => {
                if (!choose?.isConnected || document.activeElement !== choose) return;
                const viewport = window.visualViewport;
                const offset = viewport?.offsetTop ?? 0;
                const end = offset + (viewport?.height ?? window.innerHeight);
                const pane = choose.closest('.ww-story-details-scroll')?.getBoundingClientRect();
                const nav = document.querySelector('.v2-nav-wrap')?.getBoundingClientRect();
                const dock = document.querySelector('.v2-bottom-nav');
                const top = Math.max(offset, pane?.top ?? nav?.bottom ?? offset);
                const bottom = Math.min(end, pane?.bottom ?? (dock?.getClientRects().length ? dock.getBoundingClientRect().top : end));
                const button = choose.getBoundingClientRect();
                if (button.top < top || button.bottom > bottom) choose.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
        }
    };

    const displayUploadProgress = new Intl.NumberFormat(undefined, { style: 'percent' }).format(progress / 100);

    // Determine preview thumbnail shape
    const previewShape = cropShape === 'circle' ? 'rounded-full' : 'rounded-xl';
    const previewSource = [value, fallbackUrl].find(url => !!url && !failedPreviewUrls.has(url));
    const selectedPreviewFailed = disclosePreviewFailure && !!value && failedPreviewUrls.has(value);
    useLayoutEffect(() => {
        if (keyboardPreviewRetry.current !== value || !selectedPreviewFailed) return;
        keyboardPreviewRetry.current = null;
        if (document.activeElement === chooseImageButton.current) retryPreviewButton.current?.focus({ preventScroll: true });
    }, [selectedPreviewFailed, value]);
    const retrySelectedPreview = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!value || !selectedPreviewFailed) return;
        setPreviewRetryFor(value);
        setPreviewRestored(null);
        setFailedPreviewUrls(previous => {
            const next = new Set(previous);
            next.delete(value);
            return next;
        });
        if (event.detail === 0 && document.activeElement === event.currentTarget) {
            keyboardPreviewRetry.current = value;
            chooseImageButton.current?.focus({ preventScroll: true });
        }
    };

    return (
        <>
            <div className={`flex flex-col gap-2 ${className}`}>
                {label && <label className="block text-sm font-sans font-medium text-text-body dark:text-dark-text-body">{label}</label>}
                
                <div className="flex min-w-0 flex-wrap items-start gap-4">
                    {/* Preview Thumbnail */}
                    <div className="relative group shrink-0">
                        {previewSource ? <img
                            src={previewSource}
                            alt={!value && emptySelectionDescription ? "" : selectedPreviewFailed ? "Placeholder preview" : cropShape === "circle" ? "Portrait preview" : "Story cover preview"}
                            className={`w-[96px] h-[96px] ${previewShape} object-cover ring-2 ring-gray-100 dark:ring-dark-border bg-gray-50 flex-shrink-0`}
                            onLoad={() => {
                                if (previewSource === value) keyboardPreviewRetry.current = null;
                                if (previewSource === previewRetryFor) {
                                    setPreviewRestored(previewSource);
                                    setPreviewRetryFor(null);
                                }
                            }}
                            onError={() => {
                                setFailedPreviewUrls(previous => new Set(previous).add(previewSource));
                                if (previewSource === previewRetryFor) setPreviewRetryFor(null);
                            }}
                        /> : <span role="img" aria-label={value ? 'Image preview unavailable' : 'No image selected'} className={`grid h-[96px] w-[96px] content-center justify-items-center gap-1 ${previewShape} bg-gray-50 text-text-muted ring-2 ring-gray-100 dark:bg-dark-surface-alt dark:text-dark-text-muted dark:ring-dark-border`}>
                            <ImageOff size={20} aria-hidden="true" />
                            <span className="text-xs" aria-hidden="true">{value ? 'No preview' : 'No image'}</span>
                        </span>}
                        {value && !uploading && !disabled && !removeButtonLabel && (
                            <button 
                                type="button" 
                                onClick={handleRemove}
                                aria-label={cropShape === 'circle' ? 'Remove portrait' : 'Remove story cover'}
                                className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity shadow-sm hover:bg-red-600 focus:opacity-100 [@media(hover:none)]:opacity-100 [@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11 [@media(hover:none)]:grid [@media(hover:none)]:place-items-center"
                            >
                                <X className="w-3 h-3" />
                            </button>
                        )}
                    </div>

                    {/* Upload Controls */}
                    <div className="flex min-w-0 max-w-full flex-[1_1_10rem] flex-col justify-center gap-2">
                        <input 
                            type="file" 
                            ref={fileInputRef}
                            onChange={handleFileChange}
                            disabled={uploading || disabled}
                            accept="image/jpeg,image/png,image/webp"
                            className="hidden"
                            id={uniqueId.current}
                        />
                        <button
                            type="button"
                            disabled={uploading || disabled}
                            aria-describedby={[`${uniqueId.current}-requirements`, error && `${uniqueId.current}-error`].filter(Boolean).join(" ")}
                            onClick={() => fileInputRef.current?.click()}
                            ref={chooseImageButton}
                            className={`inline-flex items-center justify-center gap-2 px-4 py-2 bg-white dark:bg-dark-surface border border-gray-200 dark:border-dark-border rounded-lg text-sm font-medium hover:bg-gray-50 dark:hover:bg-dark-surface-alt transition-colors cursor-pointer w-max max-w-full [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current disabled:opacity-50 [@media(pointer:coarse)]:min-h-11`}
                        >
                            {uploading ? <Loader2 className="w-4 h-4 animate-spin text-primary" /> : <Upload className="w-4 h-4 shrink-0" />}
                            <span className="min-w-0">{uploading ? (cropShape === 'circle' ? 'Processing portrait…' : 'Processing image…') : (cropShape === 'circle' ? 'Choose portrait image' : 'Choose story cover image')}</span>
                        </button>
                        {value && !uploading && !disabled && removeButtonLabel && <button type="button" onClick={handleRemove}
                            className="inline-flex min-h-11 w-fit max-w-full items-center rounded-sm px-1 text-start text-sm font-semibold text-text-body underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 dark:text-dark-text-body">
                            {removeButtonLabel}
                        </button>}
                        <p id={`${uniqueId.current}-requirements`} className="text-xs text-gray-500 dark:text-gray-400">JPG, PNG or WEBP (Max 5MB)</p>
                        {!value && !uploading && emptySelectionDescription && <p className="text-sm text-text-body dark:text-dark-text-body" role="status">{emptySelectionDescription}</p>}
                        {previewRetryFor && previewRetryFor === value && <p role="status" className="text-sm">Retrying selected image preview…</p>}
                        {previewRestored && previewRestored === value && !selectedPreviewFailed && <p role="status" className="text-sm">Image preview restored.</p>}
                        {selectedPreviewFailed && <div className="text-sm text-text-body dark:text-dark-text-body">
                            <p role="status">The selected image preview is unavailable. Your image selection is unchanged.</p>
                            <button type="button" ref={retryPreviewButton} onClick={retrySelectedPreview} disabled={uploading || disabled} className="min-h-11 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Retry image preview</button>
                        </div>}
                        
                        {!uploading && readyImage && value === readyImage && <p className="text-sm font-medium text-text-body dark:text-dark-text-body" role="status">{cropShape === 'circle' ? 'New portrait image is ready.' : 'New story cover image is ready.'}</p>}
                        {uploading && (
                            <div ref={uploadStatus} tabIndex={-1} className="w-full max-w-xs mt-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" role="status" aria-live="polite" aria-label={`${statusText} ${displayUploadProgress}`}>
                                <div className="flex items-center justify-between mb-1 text-[11px] text-gray-500 dark:text-gray-400">
                                    <span>{statusText}</span><span>{displayUploadProgress}</span>
                                </div>
                                <div className="bg-gray-200 dark:bg-dark-border rounded-full h-1.5 overflow-hidden">
                                    <div className="bg-primary h-1.5 rounded-full transition-all duration-300" style={{ width: `${progress}%` }}></div>
                                </div>
                            </div>
                        )}

                        {error && (
                            <div id={`${uniqueId.current}-error`} className="image-upload-error text-danger dark:text-red-300 text-xs mt-1" role="alert">
                                <span><AlertCircle className="w-3 h-3" />{error}</span>
                                {uploadReference && <small>Reference: {uploadReference.slice(0, 8)}</small>}
                                {retryFile && <p className="text-xs">Your cropped image is still here. You can retry without choosing it again.</p>}{retryFile && <button type="button" ref={retryUploadButton} aria-describedby={`${uniqueId.current}-error`} onClick={event => {
                                    restoreKeyboardRetry.current = event.detail === 0 && document.activeElement === event.currentTarget;
                                    void processAndUpload(retryFile);
                                }} disabled={uploading || disabled} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"><RotateCcw className="w-3 h-3" /> Retry upload</button>}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Crop Modal */}
            {cropFile && (
                <ImageCropModal
                    file={cropFile}
                    aspectRatio={aspectRatio}
                    cropShape={cropShape}
                    contextLabel={cropContextLabel || label || 'image'}
                    onConfirm={handleCropConfirm}
                    onCancel={handleCropCancel}
                    onChooseAnother={() => {
                        const input = fileInputRef.current;
                        if (!input || input.disabled) return;
                        input.value = '';
                        input.click();
                    }}
                />
            )}
        </>
    );
};
