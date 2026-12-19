export type LampReadingMode = 'off' | 'reading' | 'pointer';
export const LAMP_FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';
export const LAMP_REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
export function readLampMode(value: unknown): LampReadingMode {
    return value === 'reading' || value === 'pointer' ? value : 'off';
}
