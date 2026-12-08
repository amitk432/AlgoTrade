/* ============================================================================
   Delta Research Terminal — Market Ticker
   Live BTC/XAUT spot prices
   ============================================================================ */

import React, { useEffect, useState, useRef } from 'react';
import { cn } from '../../utils/cn';
import { animateIfAllowed, animateCounter } from '../../utils/gsap';
import { useQuery } from '@tanstack/react-query';
import { getMarketTicker } from '../../api/dashboardApi';

interface MarketTickerProps {
  className?: string;
  compact?: boolean;
}

export function MarketTicker({ className, compact = false }: MarketTickerProps) {
  const { data: marketTicker } = useQuery({
    queryKey: ['market-ticker'],
    queryFn: getMarketTicker,
    refetchInterval: 3000,
    retry: 1,
  });

  const btcSpot = marketTicker?.btc_spot_usd ?? null;
  const xautSpot = marketTicker?.xaut_spot_usd ?? null;

  const btcPriceRef = useRef<HTMLSpanElement>(null);
  const xautPriceRef = useRef<HTMLSpanElement>(null);
  const [btcPrice, setBtcPrice] = useState<number | null>(null);
  const [xautPrice, setXautPrice] = useState<number | null>(null);

  // Animate price changes
  useEffect(() => {
    if (btcSpot !== null && btcPrice !== btcSpot && btcPriceRef.current) {
      const element = btcPriceRef.current;
      if (element) {
        animateIfAllowed(() => animateCounter(
          element,
          btcSpot,
          { duration: 0.5, decimals: 2, prefix: '$', onComplete: () => setBtcPrice(btcSpot) }
        ));
      }
    }
  }, [btcSpot]);

  useEffect(() => {
    if (xautSpot !== null && xautPrice !== xautSpot && xautPriceRef.current) {
      const element = xautPriceRef.current;
      if (element) {
        animateIfAllowed(() => animateCounter(
          element,
          xautSpot,
          { duration: 0.5, decimals: 2, prefix: '$', onComplete: () => setXautPrice(xautSpot) }
        ));
      }
    }
  }, [xautSpot]);

  const formatPrice = (price: number | null) => {
    if (price === null) return '—';
    return price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  if (compact) {
    return (
      <div className={cn('flex items-center gap-4', className)} aria-label="Market prices">
        {btcSpot !== null && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-[var(--color-muted-foreground)]">BTC</span>
            <span ref={btcPriceRef} className="font-heading font-bold tabular-nums text-sm text-[var(--color-foreground)]">
              ${formatPrice(btcSpot)}
            </span>
          </div>
        )}
        {xautSpot !== null && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-[var(--color-muted-foreground)]">XAUT</span>
            <span ref={xautPriceRef} className="font-heading font-bold tabular-nums text-sm text-[var(--color-foreground)]">
              ${formatPrice(xautSpot)}
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={cn('flex items-center gap-6', className)} aria-label="Live market prices">
      {btcSpot !== null && (
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-[#F7931A]" aria-hidden="true" />
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">BTC Spot</div>
            <span ref={btcPriceRef} className="font-heading font-bold tabular-nums text-[var(--color-foreground)]">
              ${formatPrice(btcSpot)}
            </span>
          </div>
        </div>
      )}
      {xautSpot !== null && (
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-[var(--color-gold)]" aria-hidden="true" />
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">XAUT Spot</div>
            <span ref={xautPriceRef} className="font-heading font-bold tabular-nums text-[var(--color-foreground)]">
              ${formatPrice(xautSpot)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   SPARKLINE CHART (for ticker)
   ============================================================================ */

interface SparklineProps {
  data: number[];
  color?: string;
  width?: number;
  height?: number;
  showArea?: boolean;
}

export function Sparkline({ data, color = 'var(--color-accent)', width = 120, height = 32, showArea = true }: SparklineProps) {
  if (!data.length) return null;

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  const points = data.map((value, i) => {
    const x = (i / (data.length - 1)) * width;
    const y = height - ((value - min) / range) * height;
    return `${x},${y}`;
  }).join(' ');

  const areaPoints = [
    `${width},${height}`,
    ...data.map((value, i) => {
      const x = (i / (data.length - 1)) * width;
      const y = height - ((value - min) / range) * height;
      return `${x},${y}`;
    }).reverse(),
    `0,${height}`,
  ].join(' ');

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className="block">
      {showArea && (
        <polygon
          points={areaPoints}
          fill={color}
          fillOpacity="0.15"
        />
      )}
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}