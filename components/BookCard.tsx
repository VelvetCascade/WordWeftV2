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

export const hasConflictingStoryRating = (book: Pick<Book, 'rating' | 'reviewsCount'>) =>
  book.reviewsCount === 0 && Number.isFinite(book.rating) && book.rating >= 1 && book.rating <= 5;

export function StoryCardRating({ book, grid = false }: { book: Pick<Book, 'rating' | 'reviewsCount'>; grid?: boolean }) {
  const hasScore = Number.isFinite(book.rating) && book.rating >= 1 && book.rating <= 5 && book.reviewsCount !== 0;
  if (book.reviewsCount !== 0 && !hasScore) return null;
  return <>
    <span className={grid ? 'ww-book-rating' : undefined} title={hasScore ? 'Rating' : undefined}>
      {hasScore ? <><StarIcon className={grid ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden="true" /><span className="sr-only">Rated </span>{book.rating.toLocaleString()}<span className="sr-only"> out of {(5).toLocaleString()}</span></> : hasConflictingStoryRating(book) ? 'Rating unavailable' : 'No ratings yet'}
    </span>
    {grid && <span className="ww-book-meta-dot" aria-hidden="true" />}
  </>;
}

export function StoryCardAuthor({ author, prefix = false, linkClassName }: { author?: Book['author'] | null; prefix?: boolean; linkClassName?: string }) {
  const name = typeof author?.name === "string" ? author.name.trim() : "";
  if (!name) return <>Author unavailable</>;
  return <>{prefix && 'by '}{author?.id
    ? <a href={`/author/${encodeURIComponent(author.id)}`} className={linkClassName}><bdi>{name}</bdi></a>
    : <bdi>{name}</bdi>}</>;
}

export const BookCard: React.FC<BookCardProps> = ({ book, onClick, coverTabStop = true }) => {
  const title = publicBookTitle(book);
  const primaryGenre = book.genres?.[0];
  const viewsKnown = Number.isSafeInteger(book.viewCount) && book.viewCount >= 0;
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
          <span title="Views"><EyeIcon className="w-3.5 h-3.5" aria-hidden="true" /> {viewsKnown ? <>{book.viewCount.toLocaleString()}<span className="sr-only"> {book.viewCount === 1 ? "view" : "views"}</span></> : "Views unavailable"}</span>
          <span className="ww-book-status">{book.readingStatus}</span>
        </div>
      </div>
    </article>
  );
};
