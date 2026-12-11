export function chapterSearchNumber(query: string): number {
    const chapterNumberQuery = /^(?:chapter\s+|#\s*)?(\p{Decimal_Number}+|\p{Decimal_Number}{1,3}(?:,\p{Decimal_Number}{3})+|\p{Decimal_Number}{1,2}(?:,\p{Decimal_Number}{2})+,\p{Decimal_Number}{3})$/u.exec(query);
    return chapterNumberQuery ? Number(Array.from(chapterNumberQuery[1].replaceAll(',', ''), digit => {
        const point = digit.codePointAt(0)!;
        let first = point;
        while (/\p{Decimal_Number}/u.test(String.fromCodePoint(first - 1))) first -= 1;
        // Adjacent decimal blocks contain multiple sets of ten.
        return (point - first) % 10;
    }).join('')) : NaN;
}
