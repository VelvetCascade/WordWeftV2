import React from 'react';
import type { Book } from '../types';
import { StarIcon, EyeIcon } from './icons/Icons';
import { AIBadge } from './AIBadge';
import { AgeRatingBadge, isKnownAgeRating } from './AgeRatingBadge';
import { ResilientImage } from './ResilientImage';
import { decodeDisplayEntities, getStoryDisplayTitle } from '../utils/storyDisplayTitle';

interface BookCardProps {
  book: Book;
  onClick: () => void;
  coverTabStop?: boolean;
  mobileGenreBelowCover?: boolean;
  currentAuthorId?: string;
}

function readCardNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export const hasConflictingStoryRating = (book: Pick<Book, 'rating' | 'reviewsCount'>) => {
  const score = readCardNumber(book.rating);
  return readCardNumber(book.reviewsCount) === 0 && score !== null && score >= 1 && score <= 5;
};

export function StoryCardRating({ book, grid = false }: { book: Pick<Book, 'rating' | 'reviewsCount'>; grid?: boolean }) {
  const score = readCardNumber(book.rating);
  const isUnrated = readCardNumber(book.reviewsCount) === 0;
  const hasScore = score !== null && score >= 1 && score <= 5 && !isUnrated;
  if (!isUnrated && !hasScore) return null;
  const maximumLabel = (5).toLocaleString();
  const formattedScore = hasScore ? score.toLocaleString() : '';
  const scoreLabel = hasScore && score < 5 && formattedScore === maximumLabel
    ? `Almost ${maximumLabel}` : formattedScore;
  return <>
    <span className={grid ? 'ww-book-rating' : undefined} title={hasScore ? 'Rating' : undefined}>
      {hasScore ? <><StarIcon className={grid ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden="true" /><span className="sr-only">Rated </span>{scoreLabel}<span className="sr-only"> out of {maximumLabel}</span></> : hasConflictingStoryRating(book) ? 'Rating unavailable' : 'No ratings yet'}
    </span>
    {grid && <span className="ww-book-meta-dot" aria-hidden="true" />}
  </>;
}

export function StoryCardAuthor({ author, prefix = false, linkClassName, currentAuthorId }: { author?: Book['author'] | null; prefix?: boolean; linkClassName?: string; currentAuthorId?: string }) {
  const name = typeof author?.name === "string" ? decodeDisplayEntities(author.name).trim() : "";
  const id = typeof author?.id === "string" ? author.id.trim() : "";
  if (!name) return <>Author unavailable</>;
  return <>{prefix && 'by '}{id && id !== currentAuthorId
    ? <a href={`/author/${encodeURIComponent(id)}`} className={`whitespace-normal [overflow-wrap:anywhere] ${linkClassName ?? ''}`}><bdi>{name}</bdi></a>
    : <bdi className="whitespace-normal [overflow-wrap:anywhere]">{name}</bdi>}</>;
}

export const BookCard: React.FC<BookCardProps> = ({ book, onClick, coverTabStop = true, mobileGenreBelowCover = false, currentAuthorId }) => {
  const title = getStoryDisplayTitle(book);
  const primaryGenre = Array.isArray(book.genres)
    ? book.genres.find(genre => typeof genre === 'string' && decodeDisplayEntities(genre).trim())
    : undefined;
  const primaryGenreLabel = primaryGenre ? decodeDisplayEntities(primaryGenre).trim() : '';
  const views = readCardNumber(book.viewCount);
  const viewsKnown = views !== null && Number.isSafeInteger(views) && views >= 0;
  const statusKey = typeof book.readingStatus === 'string' ? book.readingStatus.trim().toLowerCase() : '';
  const status = statusKey === 'ongoing' ? 'Ongoing'
    : statusKey === 'hiatus' ? 'Hiatus'
    : statusKey === 'completed' ? 'Completed'
    : 'Story status unavailable';
  const titleId = React.useId();
  const unknownAgeRating = book.ageRating !== undefined && !isKnownAgeRating(book.ageRating);

  return (
    <article
      className="ww-book-card ww-arrive group"
      onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          (event.target instanceof Element && event.target.closest('a,button,[data-book-card-current-byline]'))) return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && selection.toString() && selection.containsNode(event.currentTarget, true)) return;
        onClick();
      }}
      aria-labelledby={titleId}
    >
      <div className="ww-book-cover-wrap">
        <a href={`/book/${encodeURIComponent(book.id)}`} aria-label={`Read about ${title}`} tabIndex={coverTabStop ? undefined : -1} aria-hidden={coverTabStop ? undefined : true}><ResilientImage
          src={book.coverUrl}
          alt={coverTabStop ? `Cover of ${title}` : ""}
          fallbackLabel={title}
          fallbackMessage="No cover available"
          variant="cover"
          className="ww-book-cover"
          loading="lazy"
          width={200}
          height={300}
        /></a>
        <div className="ww-book-cover-shade pointer-events-none" />
        {primaryGenre && <a dir="auto" title={primaryGenreLabel} className={`ww-book-genre !max-w-[calc(100%_-_3.5rem)] !whitespace-normal text-start [overflow-wrap:anywhere] [-webkit-line-clamp:3] [-webkit-box-orient:vertical] [display:-webkit-box] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 ${mobileGenreBelowCover ? "max-[600px]:!hidden" : ""}`} href={`/genre/${encodeURIComponent(primaryGenre)}`} aria-label={`Browse ${primaryGenreLabel} stories`}>{primaryGenreLabel}</a>}
        {!unknownAgeRating && <div className="ww-book-age group-has-[.resilient-image-fallback-cover]:hidden"><AgeRatingBadge rating={book.ageRating} compact /></div>}
        <span className="ww-book-open pointer-events-none">View story <span aria-hidden="true">→</span></span>
      </div>

      <div className="ww-book-info">
        {mobileGenreBelowCover && primaryGenre && <a dir="auto" href={`/genre/${encodeURIComponent(primaryGenre)}`} aria-label={`Browse ${primaryGenreLabel} stories`} className="hidden min-h-[44px] min-w-[44px] max-w-full items-center text-xs font-semibold text-[var(--ww-brand-strong)] underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 max-[600px]:inline-flex"><bdi dir="auto" className="min-w-0">{primaryGenreLabel}</bdi></a>}
        <h3 id={titleId}><a href={`/book/${encodeURIComponent(book.id)}`}><bdi>{title}</bdi></a></h3>
        {book.ageRating !== undefined && book.ageRating !== 'ALL_AGES' && <div className={unknownAgeRating ? "mt-1" : "mt-1 hidden group-has-[.resilient-image-fallback-cover]:block"}>
          <AgeRatingBadge rating={book.ageRating} compact />
        </div>}
        {book.isAIGenerated === true && <div className="mt-1"><AIBadge className="max-w-full" /></div>}
        <p data-book-card-current-byline={currentAuthorId && typeof book.author?.id === "string" && book.author.id.trim() === currentAuthorId || undefined}><StoryCardAuthor author={book.author} currentAuthorId={currentAuthorId} linkClassName="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 max-[600px]:inline-flex max-[600px]:min-h-[44px] max-[600px]:min-w-[44px] max-[600px]:max-w-full max-[600px]:items-center" /></p>
        <div className="ww-book-meta">
          <StoryCardRating book={book} grid />
          <span title="Views"><EyeIcon className="w-3.5 h-3.5" aria-hidden="true" /> {viewsKnown ? <>{views.toLocaleString()}<span className="sr-only"> {views === 1 ? "view" : "views"}</span></> : "Views unavailable"}</span>
          <span className="ww-book-status [&.ww-book-status]:!inline-flex !whitespace-normal [overflow-wrap:anywhere]">{status}</span>
        </div>
      </div>
    </article>
  );
};
