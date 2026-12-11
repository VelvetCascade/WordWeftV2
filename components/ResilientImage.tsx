import React, { useEffect, useState } from 'react';

type ResilientImageProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
    src?: string | null;
    fallbackLabel?: string;
    fallbackMessage?: string;
    variant?: 'avatar' | 'cover';
};

const initialSegments = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

const fallbackInitial = (value: string) => {
    const label = value.trim();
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
    variant = 'avatar',
    loading = 'lazy',
    decoding = 'async',
    onError,
    ...props
}) => {
    const [failed, setFailed] = useState(!src);

    useEffect(() => setFailed(!src), [src]);

    if (failed) {
        const label = fallbackLabel || alt || 'WordWeft';
        return (
            <span
                className={`${className} resilient-image-fallback resilient-image-fallback-${variant}`}
                role="img"
                aria-hidden={props['aria-hidden']}
                aria-label={fallbackMessage || alt || label}
                style={props.style}
            >
                <span aria-hidden="true" className={fallbackMessage ? "px-4 text-center !text-sm font-medium" : undefined}>{fallbackMessage || fallbackInitial(label)}</span>
            </span>
        );
    }

    return (
        <img
            {...props}
            src={src!}
            alt={alt}
            className={className}
            loading={loading}
            decoding={decoding}
            onError={(event) => {
                onError?.(event);
                setFailed(true);
            }}
        />
    );
};
