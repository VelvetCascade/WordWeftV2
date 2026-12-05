import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, RefreshCw } from 'lucide-react';
import { Footer } from '../components/Footer';
import { ResilientImage } from '../components/ResilientImage';
import { applyMetadata } from '../utils/pageMetadata';
import { parseRoute, metadataFor, bookPath, authorPath, safeImage } from '../seo/metadata.mjs';
import '../styles/support-v2.css';

type CatalogStory = { id: string; title: string; coverUrl?: string | null; summary?: string | null; author: { id: string; name: string } };
type CatalogResult = { books: CatalogStory[]; hasMore: boolean };
type CatalogState =
    | { path: string; kind: 'loading' }
    | { path: string; kind: 'ready'; data: CatalogResult }
    | { path: string; kind: 'error' };

function isCatalogStory(value: unknown): value is CatalogStory {
    if (!value || typeof value !== 'object') return false;
    const book = value as Partial<CatalogStory>;
    return typeof book.id === 'string' && typeof book.title === 'string'
        && (book.coverUrl == null || typeof book.coverUrl === 'string')
        && (book.summary == null || typeof book.summary === 'string')
        && typeof book.author?.id === 'string' && typeof book.author?.name === 'string';
}

function parseCatalogResult(value: unknown): CatalogResult {
    if (value && typeof value === 'object') {
        const result = value as Partial<CatalogResult>;
        if (Array.isArray(result.books) && result.books.every(isCatalogStory) && typeof result.hasMore === 'boolean') {
            return { books: result.books, hasMore: result.hasMore };
        }
    }
    throw new Error('Incomplete catalog response');
}

export const PublicCatalogPage: React.FC<{ path: string }> = ({ path }) => {
    const [request, setRequest] = useState<CatalogState>({ path, kind: 'loading' });
    const [retry, setRetry] = useState(0);
    const route = parseRoute(path);
    const current = request.path === path ? request : null;
    const data = current?.kind === 'ready' ? current.data : null;
    const previousPage = route.page > 1 ? `${route.path}${route.page > 2 ? `?page=${route.page - 1}` : ''}` : null;
    useEffect(() => {
        const controller = new AbortController();
        setRequest({ path, kind: 'loading' });
        const timeout = window.setTimeout(() => {
            controller.abort();
            setRequest({ path, kind: 'error' });
        }, 8000);
        const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');
        fetch(`${base}/public/seo/catalog?page=${route.page}${route.filter ? `&${route.filter}=${encodeURIComponent(route.value)}` : ''}`, { signal: controller.signal })
            .then(response => { if (!response.ok) throw new Error('Stories could not be loaded. Please try again.'); return response.json(); })
            .then(raw => {
                if (controller.signal.aborted) return;
                const result = parseCatalogResult(raw);
                const meta = metadataFor(route, result);
                if (route.filter === 'tag' && route.page === 1 && result.books.length < 3) meta.index = false;
                applyMetadata(meta);
                setRequest({ path, kind: 'ready', data: result });
            }).catch(() => { if (!controller.signal.aborted) setRequest({ path, kind: 'error' }); })
            .finally(() => window.clearTimeout(timeout));
        return () => {
            window.clearTimeout(timeout);
            controller.abort();
        };
    }, [path, retry]);
    return <div className="wv-support">
        <main className="wv-support-shell wv-public-catalog">
            <header className="wv-pagehead"><p className="wv-eyebrow">Read online</p><h1>{route.value ? `${route.value} stories` : 'Stories and novels'}</h1><p className="wv-lead">{metadataFor(route).description}</p><nav className="wv-catalog-links" aria-label="Other ways to discover stories"><a href="/category">Browse by genre <ArrowRight size={15} /></a><a href="/hooks">Read an opening <ArrowRight size={15} /></a></nav></header>
            {current?.kind === 'error' ? <section className="wv-empty" role="alert">
                <BookOpen size={30} aria-hidden="true" /><h2>Stories couldn’t be loaded.</h2><p>Try loading this page again, or explore another collection.</p>
                <button className="wv-button" type="button" onClick={() => setRetry(value => value + 1)}><RefreshCw size={16} /> Try again</button>
                {previousPage && <a className="wv-button" rel="prev" href={previousPage}><ArrowLeft size={16} /> Previous page</a>}
            </section> : !data ? <div role="status" aria-live="polite"><p className="wv-hint">Loading stories…</p><div className="wv-catalog-grid wv-catalog-skeleton" aria-hidden="true">{[0, 1, 2, 3].map(item => <div key={item}><div /><span /><span /></div>)}</div></div> : <>
                <div className="wv-catalog-grid">{data.books.map(book => <article key={book.id} className="ww-arrive"><a className="wv-catalog-cover" href={bookPath(book.id)}><ResilientImage src={safeImage(book.coverUrl)} alt={`Cover of ${book.title}`} fallbackLabel={book.title} variant="cover" width={200} height={300} loading="lazy" /></a><h2><a href={bookPath(book.id)}>{book.title}</a></h2><a className="wv-catalog-author" href={authorPath(book.author.id)}>{book.author.name}</a><p>{book.summary}</p></article>)}</div>
                {!data.books.length && <section className="wv-empty"><BookOpen size={30} aria-hidden="true" /><h2>No published stories here yet.</h2><p>Explore the catalogue to find another story.</p><a href="/category" className="wv-button wv-button-primary">Browse stories <ArrowRight size={18} /></a></section>}
                {(route.page > 1 || data.hasMore) && <nav className="wv-catalog-pagination" aria-label="Pagination">{previousPage && <a className="wv-button" rel="prev" href={previousPage}><ArrowLeft size={16} /> Previous page</a>}<span>Page {route.page}</span>{data.hasMore && <a className="wv-button" rel="next" href={`${route.path}?page=${route.page + 1}`}>Next page <ArrowRight size={16} /></a>}</nav>}
            </>}
        </main><Footer />
    </div>;
};
