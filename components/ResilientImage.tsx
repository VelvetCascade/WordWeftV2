import React, { useEffect, useRef, useState } from 'react';

type ResilientImageProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
    src?: string | null;
    fallbackLabel?: string;
    fallbackMessage?: string;
    hideFailedDecoration?: boolean;
    offerIllustrationRetry?: boolean;
    variant?: 'avatar' | 'cover';
};

const initialSegments = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

const fallbackInitial = (value: string, cover: boolean) => {
    // A copied name can start with an invisible direction mark. Keep the
    // original label intact and take the initial from its visible text.
    // A book title wrapped in quotation marks is still represented by its first word.
    const label = value.replace(cover ? /^[\p{Cf}\p{Pi}\p{Ps}"'\s]+/u : /^[\p{Cf}\s]+/u, '');
    const initial = initialSegments?.segment(label)[Symbol.iterator]().next().value?.segment ?? Array.from(label)[0];
    return initial?.toUpperCase() || 'W';
};

/**
 * Keeps remote media failures from becoming broken-image icons. ImageKit URLs can
 * legitimately outlive a deleted asset, so every public image surface needs a
 * deterministic local fallback instead of another remote placeholder service.
 */
export const ResilientImage: React.FC<ResilientImageProps> = ({
    src,
    alt = '',
    className = '',
    fallbackLabel,
    fallbackMessage,
    hideFailedDecoration = false,
    offerIllustrationRetry = false,
    variant = 'avatar',
    loading = 'lazy',
    decoding = 'async',
    onError,
    ...props
}) => {
    const [failed, setFailed] = useState(!src);
    const [retrying, setRetrying] = useState(false);
    const [retried, setRetried] = useState(false);
    const retryControl = useRef<HTMLButtonElement>(null);
    const retryLabel = props['aria-label']?.trim() || alt.trim();
    const renderRetry = () => <button key="retry" ref={retryControl} type="button" className="my-2 min-h-11 rounded-md px-3 text-sm font-semibold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        aria-label={retryLabel ? `Retry illustration: ${retryLabel}` : 'Retry illustration'}
        aria-disabled={retrying || undefined} aria-busy={retrying || undefined} onClick={() => {
            if (!retrying) { setRetried(true); setRetrying(true); }
        }}>{retrying ? 'Retrying illustration…' : 'Retry illustration'}</button>;

    useEffect(() => { setFailed(!src); setRetrying(false); setRetried(false); }, [src]);

    if (failed && !retrying) {
        if (hideFailedDecoration) {
            // Keep an authored bookmark location without adding a visual or
            // announced error for an image that was deliberately decorative.
            return props.id ? <span id={props.id} aria-hidden="true" className="inline-block h-0 w-0" /> : null;
        }
        const readable = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
        const label = readable(fallbackLabel) ? fallbackLabel : readable(alt) ? alt : 'WordWeft';
        const message = readable(fallbackMessage) ? fallbackMessage : undefined;
        const requestedLabel = readable(props['aria-label']) ? props['aria-label'] : undefined;
        const labelledBy = readable(props['aria-labelledby']) ? props['aria-labelledby'] : undefined;
        // Initials add no spoken information when the original image is decorative.
        const decorative = !message && !readable(alt) && !requestedLabel && !labelledBy;
        const fallback = (
            <span
                id={props.id}
                className={`${className} resilient-image-fallback resilient-image-fallback-${variant}`}
                role="img"
                aria-hidden={props['aria-hidden'] ?? (decorative || undefined)}
                aria-labelledby={labelledBy}
                aria-label={decorative ? undefined : requestedLabel || message || (readable(alt) ? alt : label)}
                style={props.style}
            >
                <span aria-hidden="true" className={message ? "px-4 text-center !text-sm font-medium" : undefined}>{message || fallbackInitial(label, variant === 'cover')}</span>
            </span>
        );
        if (!offerIllustrationRetry || typeof src !== 'string' || !src.trim()) return fallback;
        return <>{fallback}{renderRetry()}</>;
    }

    const illustration = (
        <img key="illustration"

            {...props}
            src={src!}
            alt={alt}
            className={className}
            loading={loading}
            decoding={decoding}
            tabIndex={retried ? -1 : props.tabIndex}
            onLoad={(event) => {
                props.onLoad?.(event);
                if (!retrying) return;
                if (retryControl.current && document.activeElement === retryControl.current) event.currentTarget.focus({ preventScroll: true });
                setFailed(false);
                setRetrying(false);
            }}
            onError={(event) => {
                onError?.(event);
                setFailed(true);
                setRetrying(false);
            }}
        />
    );
    return <>{illustration}{retrying && renderRetry()}</>;
};

/** A failed manuscript illustration should not hide its text description. */
export const ChapterIllustration = ({ allowRetry = false, ...image }: React.ImgHTMLAttributes<HTMLImageElement> & { allowRetry?: boolean }) => {
    const alt = typeof image.alt === 'string' ? image.alt.trim() : '';
    const label = typeof image['aria-label'] === 'string' ? image['aria-label'].trim() : '';
    const description = alt || label;
    const decorative = typeof image.alt === 'string' && !description && !image['aria-labelledby']?.trim();
    return <ResilientImage {...image} variant="cover" alt={alt} loading={image.loading ?? 'eager'} hideFailedDecoration={decorative} offerIllustrationRetry={allowRetry && !decorative && image['aria-hidden'] !== true && image['aria-hidden'] !== 'true'}
        className={`${image.className ?? ''} reader-content-illustration`}
        fallbackMessage={description ? `Illustration unavailable: ${description}` : 'Illustration unavailable'} />;
};
