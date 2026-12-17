import React from 'react';
import type { AgeRating } from '../types';

const LABELS: Record<AgeRating, string> = {
    ALL_AGES: 'Everyone',
    TEEN_13: '13+',
    MATURE_18: '18+',
    ADULT_21: '21+',
};

export const isKnownAgeRating = (rating: unknown): rating is AgeRating =>
    typeof rating === 'string' && Object.hasOwn(LABELS, rating);

export const AgeRatingBadge: React.FC<{ rating?: AgeRating | null; compact?: boolean }> = ({ rating = 'ALL_AGES', compact = false }) => {
    if (rating === 'ALL_AGES') return null;
    if (!isKnownAgeRating(rating)) {
        return <span className={`age-rating-badge age-rating-unknown max-w-full whitespace-normal text-center${compact ? ' compact' : ''}`} title="Age rating unavailable">Age rating unavailable</span>;
    }
    return (
        <span className={`age-rating-badge age-rating-${rating.toLowerCase()}${compact ? ' compact' : ''}`} title={`Age rating: ${LABELS[rating]}`}>
            {LABELS[rating]}
        </span>
    );
};
