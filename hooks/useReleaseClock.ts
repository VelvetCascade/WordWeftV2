import { useEffect, useState } from 'react';

/** Refresh the visible schedule at its boundary without requesting new data. */
export function useReleaseClock(nextReleaseTime: number) {
    const [releaseClock, setReleaseClock] = useState(Date.now);
    useEffect(() => {
        if (!Number.isFinite(nextReleaseTime)) return;
        let timer: number | undefined;
        const refresh = () => {
            const now = Date.now();
            setReleaseClock(now);
            const remaining = nextReleaseTime - now;
            if (remaining > 0) timer = window.setTimeout(refresh, Math.min(remaining, 2_147_483_647));
        };
        refresh();
        return () => window.clearTimeout(timer);
    }, [nextReleaseTime]);
    return releaseClock;
}
