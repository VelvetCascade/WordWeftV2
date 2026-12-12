import React, { useEffect, useRef, useState } from 'react';

/**
 * AdUnit — Renders a Google AdSense ad on content-rich pages only.
 *
 * The AdSense script is loaded lazily the first time an AdUnit mounts,
 * rather than globally in index.html. This ensures ads never appear on
 * blank, auth, or thin pages — which would violate AdSense policy.
 *
 * Usage:
 *   <AdUnit format="horizontal" />   — full-width banner (between sections)
 *   <AdUnit format="article" />      — in-article ad (inside content flow)
 *   <AdUnit format="rectangle" />    — sidebar / square ad
 */

declare global {
  interface Window {
    adsbygoogle: Array<Record<string, unknown>>;
  }
}

const PUBLISHER_ID = 'ca-pub-2048279980945962';
let adsenseScriptElement: HTMLScriptElement | null = null;
let adsenseScriptFailed = false;

const loadAdsenseScript = (): HTMLScriptElement => {
  if (adsenseScriptElement) return adsenseScriptElement;
  const existing = document.querySelector<HTMLScriptElement>('script[src*="adsbygoogle"]');
  const script = existing || document.createElement('script');
  adsenseScriptElement = script;
  script.addEventListener('error', () => { adsenseScriptFailed = true; }, { once: true });
  if (!existing) {
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${PUBLISHER_ID}`;
    script.async = true;
    script.crossOrigin = 'anonymous';
    document.head.appendChild(script);
  }
  return script;
};

interface AdUnitProps {
  /** Ad layout format */
  format?: 'horizontal' | 'article' | 'rectangle';
  /** Optional custom class name for the wrapper */
  className?: string;
}

const AdUnit: React.FC<AdUnitProps> = ({ format = 'horizontal', className = '' }) => {
  const adRef = useRef<HTMLModElement>(null);
  const pushed = useRef(false);
  const [loadState, setLoadState] = useState<'pending' | 'filled' | 'empty-reserved' | 'empty'>('pending');

  useEffect(() => {
    const script = loadAdsenseScript();
    const ad = adRef.current;
    const slot = ad?.closest<HTMLElement>('.ww-ad-unit');
    let offscreenObserver: IntersectionObserver | null = null;
    const stopWatching = () => {
      offscreenObserver?.disconnect();
      offscreenObserver = null;
    };
    const collapseFailedSlot = () => {
      if (ad?.getAttribute('data-ad-status') === 'filled') return;
      const bounds = slot?.getBoundingClientRect();
      const isVisible = bounds && bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight;
      if (isVisible && slot && typeof IntersectionObserver === 'function') {
        // Keep the reader's current position steady until the failed slot is out of view.
        setLoadState('empty-reserved');
        if (!offscreenObserver) {
          offscreenObserver = new IntersectionObserver(entries => {
            if (entries.some(entry => !entry.isIntersecting)) collapseFailedSlot();
          });
          offscreenObserver.observe(slot);
        }
        return;
      }
      stopWatching();
      setLoadState('empty');
    };
    script.addEventListener('error', collapseFailedSlot);
    if (adsenseScriptFailed) collapseFailedSlot();

    const updateLoadState = () => {
      const status = ad?.getAttribute('data-ad-status');
      if (status === 'filled') {
        stopWatching();
        setLoadState('filled');
      } else if (status === 'unfilled') {
        collapseFailedSlot();
      }
    };
    const observer = ad ? new MutationObserver(updateLoadState) : null;
    if (ad && observer) observer.observe(ad, { attributes: true, attributeFilter: ['data-ad-status'] });

    // Small delay to ensure the script has loaded before pushing.
    const timer = setTimeout(() => {
      if (ad && !pushed.current) {
        try {
          (window.adsbygoogle = window.adsbygoogle || []).push({});
          pushed.current = true;
        } catch (e) {
          // AdSense may throw if ad already pushed or blocked by adblocker
        }
      }
    }, 300);

    // Ad blockers and failed networks may never set a slot status.
    const emptyFallback = window.setTimeout(collapseFailedSlot, 7000);

    return () => {
      clearTimeout(timer);
      window.clearTimeout(emptyFallback);
      observer?.disconnect();
      stopWatching();
      script.removeEventListener('error', collapseFailedSlot);
    };
  }, []);

  // Format-specific styles
  const formatConfig: Record<string, { dataAdFormat: string; style: React.CSSProperties }> = {
    horizontal: {
      dataAdFormat: 'auto',
      style: { display: 'block', width: '100%', minHeight: '90px' },
    },
    article: {
      dataAdFormat: 'fluid',
      style: { display: 'block', width: '100%', minHeight: '250px' },
    },
    rectangle: {
      dataAdFormat: 'auto',
      style: { display: 'block', width: '100%', maxWidth: '336px', minHeight: '280px', margin: '0 auto' },
    },
  };

  const config = formatConfig[format] || formatConfig.horizontal;

  return (
    <div
      className={`ww-ad-unit ${className}`}
      data-load-state={loadState}
      aria-hidden={loadState === 'empty' || loadState === 'empty-reserved'}
      style={{
        margin: '32px auto',
        maxWidth: '1100px',
        padding: '0 16px',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          background: loadState === 'empty-reserved' ? 'transparent' : 'rgba(141, 110, 99, 0.03)',
          border: loadState === 'empty-reserved' ? '1px solid transparent' : '1px solid rgba(141, 110, 99, 0.06)',
          borderRadius: '12px',
          padding: '12px',
          position: 'relative',
        }}
      >
        <ins
          ref={adRef}
          className="adsbygoogle"
          style={config.style}
          data-ad-client={PUBLISHER_ID}
          data-ad-format={config.dataAdFormat}
          data-full-width-responsive="true"
        />
      </div>
    </div>
  );
};

export default AdUnit;
