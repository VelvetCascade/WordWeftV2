export function manuscriptChapterLabel(title: string | null | undefined, number: number): string {
    return title?.trim() || `Chapter ${number}`;
}

export function manuscriptChapterMatcher(query: string) {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const exactChapter = /^chapter\s+#?(\d+)$/.exec(normalizedQuery);
    if (exactChapter) {
        const target = Number(exactChapter[1]);
        return (_label: string, number: number) => number === target;
    }
    return (label: string, number: number) => !normalizedQuery
        || label.toLocaleLowerCase().includes(normalizedQuery)
        || `chapter ${number}`.includes(normalizedQuery);
}
