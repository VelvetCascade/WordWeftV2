import React from 'react';
import type { Book } from '../types';
import { StarIcon, EyeIcon } from './icons/Icons';
import { AIBadge } from './AIBadge';
import { AgeRatingBadge } from './AgeRatingBadge';
import { ResilientImage } from './ResilientImage';
import { publicBookTitle } from '../seo/metadata.mjs';

interface BookCardProps {
  book: Book;
  onClick: () => void;
  coverTabStop?: boolean;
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
  return <>
    <span className={grid ? 'ww-book-rating' : undefined} title={hasScore ? 'Rating' : undefined}>
      {hasScore ? <><StarIcon className={grid ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden="true" /><span className="sr-only">Rated </span>{score.toLocaleString()}<span className="sr-only"> out of {(5).toLocaleString()}</span></> : hasConflictingStoryRating(book) ? 'Rating unavailable' : 'No ratings yet'}
    </span>
    {grid && <span className="ww-book-meta-dot" aria-hidden="true" />}
  </>;
}

const decodeCardText = (raw: string) => raw.replace(/&(amp|quot|apos|lt|gt|nbsp|#(?:[0-9]+|x[0-9a-f]+));/gi, (entity, code: string) => {
    const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' };
    const key = code.toLowerCase();
    if (key[0] !== '#') return entities[key] ?? entity;
    const point = key[1] === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : entity;
  });

export function StoryCardAuthor({ author, prefix = false, linkClassName }: { author?: Book['author'] | null; prefix?: boolean; linkClassName?: string }) {
  const name = typeof author?.name === "string" ? decodeCardText(author.name).trim() : "";
  const id = typeof author?.id === "string" ? author.id.trim() : "";
  if (!name) return <>Author unavailable</>;
  return <>{prefix && 'by '}{id
    ? <a href={`/author/${encodeURIComponent(id)}`} className={linkClassName}><bdi>{name}</bdi></a>
    : <bdi>{name}</bdi>}</>;
}

export const BookCard: React.FC<BookCardProps> = ({ book, onClick, coverTabStop = true }) => {
  const title = decodeCardText(publicBookTitle(book)).trim() || 'Untitled story';
  const primaryGenre = Array.isArray(book.genres)
    ? book.genres.find((genre): genre is string => typeof genre === 'string' && Boolean(genre.trim()))?.trim()
    : undefined;
  const views = readCardNumber(book.viewCount);
  const viewsKnown = views !== null && Number.isSafeInteger(views) && views >= 0;
  const statusKey = typeof book.readingStatus === 'string' ? book.readingStatus.trim().toLowerCase() : '';
  const status = statusKey === 'ongoing' ? 'Ongoing'
    : statusKey === 'hiatus' ? 'Hiatus'
    : statusKey === 'completed' ? 'Completed'
    : 'Story status unavailable';
  const titleId = React.useId();

  return (
    <article
      className="ww-book-card ww-arrive group"
      onClick={event => { if (!(event.target instanceof Element && event.target.closest('a,button'))) onClick(); }}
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
        {primaryGenre && <a dir="auto" title={primaryGenre} className="ww-book-genre !max-w-[calc(100%_-_3.5rem)] !whitespace-normal text-start [overflow-wrap:anywhere] [-webkit-line-clamp:3] [-webkit-box-orient:vertical] [display:-webkit-box] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2" href={`/genre/${encodeURIComponent(primaryGenre)}`} aria-label={`Browse ${primaryGenre} stories`}>{primaryGenre}</a>}
        <div className="ww-book-age"><AgeRatingBadge rating={book.ageRating} compact /></div>
        {book.isAIGenerated === true && <div className="ww-book-ai"><AIBadge /></div>}
        <span className="ww-book-open pointer-events-none">View story <span aria-hidden="true">→</span></span>
      </div>

      <div className="ww-book-info">
        <h3 id={titleId}><a href={`/book/${encodeURIComponent(book.id)}`}><bdi>{title}</bdi></a></h3>
        <p><StoryCardAuthor author={book.author} /></p>
        <div className="ww-book-meta">
          <StoryCardRating book={book} grid />
          <span title="Views"><EyeIcon className="w-3.5 h-3.5" aria-hidden="true" /> {viewsKnown ? <>{views.toLocaleString()}<span className="sr-only"> {views === 1 ? "view" : "views"}</span></> : "Views unavailable"}</span>
          <span className="ww-book-status [&.ww-book-status]:!inline-flex !whitespace-normal [overflow-wrap:anywhere]">{status}</span>
        </div>
      </div>
    </article>
  );
};
