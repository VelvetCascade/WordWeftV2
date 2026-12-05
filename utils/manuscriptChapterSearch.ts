export function manuscriptChapterLabel(title: string | null | undefined, number: number): string {
    return title?.trim() || `Chapter ${number}`;
}

export function manuscriptChapterMatcher(query: string) {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return (label: string, number: number) => !normalizedQuery
        || label.toLocaleLowerCase().includes(normalizedQuery)
        || `chapter ${number}`.includes(normalizedQuery);
}
