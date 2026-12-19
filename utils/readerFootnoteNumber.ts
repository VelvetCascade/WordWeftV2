export function readerFootnoteNumber(storedMarker: string | undefined, legacyMarker: string, ordinal: number): number {
    return [storedMarker, legacyMarker].map(value => {
        const marker = value?.trim() ?? '';
        return /^\d+$/.test(marker) ? Number(marker) : NaN;
    }).find(value => Number.isSafeInteger(value) && value > 0) ?? ordinal;
}
