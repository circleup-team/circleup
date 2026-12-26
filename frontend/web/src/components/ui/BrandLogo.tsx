import { useId, type CSSProperties } from 'react';
import { BRAND_NAME } from '../../shared/brand.ts';
import './ui.css';

/** From this size on, "auto" draws the friends' arms too; below it they would only blur. */
const FULL_FROM = 48;

export interface BrandLogoProps {
  /** Width and height of the mark in pixels. */
  size?: number;
  variant?: 'auto' | 'full' | 'small';
  /** The app's name next to the mark. */
  withName?: boolean;
  /** For a mark next to text that already names the app, or one that is only an ornament. */
  decorative?: boolean;
  className?: string;
}

const PERSON_1 = 'var(--logo-person-1, #F5A215)';
const PERSON_2 = 'var(--logo-person-2, #10B8D6)';
const fill = (color: string): CSSProperties => ({ fill: color });
const stroke = (color: string): CSSProperties => ({ stroke: color });

/**
 * The logo, in the colours of the active theme (--logo-* in theme.css). The shapes are those of
 * src/assets/brand/cyou-logo-full.svg and cyou-logo-small.svg; a test compares them.
 */
export function BrandLogo({
  size = 32,
  variant = 'auto',
  withName = false,
  decorative = false,
  className,
}: BrandLogoProps) {
  // Two logos on one page must not share a gradient: if one is hidden, the other would lose its ring.
  const ring = `cu-logo-ring-${useId().replace(/[^\w-]/g, '')}`;
  const full = variant === 'full' || (variant === 'auto' && size >= FULL_FROM);
  const hidden = decorative || withName;

  const mark = (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="440 440 1050 1050"
      width={size}
      height={size}
      className={['cu-brand-logo', withName ? '' : className].filter(Boolean).join(' ')}
      data-variant={full ? 'full' : 'small'}
      {...(hidden ? { 'aria-hidden': true } : { role: 'img', 'aria-label': BRAND_NAME })}
    >
      <defs>
        <linearGradient id={ring} x1="458" y1="0" x2="1370" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: 'var(--logo-ring-start, #5B1E8A)' }} />
          <stop offset="0.55" style={{ stopColor: 'var(--logo-ring-mid, #D444E8)' }} />
          <stop offset="1" style={{ stopColor: 'var(--logo-ring-end, #F0479A)' }} />
        </linearGradient>
      </defs>
      <path d="M1367 656 A507 507 0 1 0 1367 1274 L1249 1160 A345 345 0 1 1 1249 770 Z" fill={`url(#${ring})`} />
      <circle cx="802" cy="805" r="48" style={fill(PERSON_1)} />
      <circle cx="1130" cy="805" r="48" style={fill(PERSON_2)} />
      <path d="M796 920 L796 1040 A170 170 0 0 0 976 1210" fill="none" style={stroke(PERSON_1)} strokeWidth="102" strokeLinecap="butt" />
      <circle cx="796" cy="920" r="51" style={fill(PERSON_1)} />
      <path d="M1136 920 L1136 1040 A170 170 0 0 1 966 1210" fill="none" style={stroke(PERSON_2)} strokeWidth="102" strokeLinecap="butt" />
      <circle cx="1136" cy="920" r="51" style={fill(PERSON_2)} />
      {full && (
        <>
          <path d="M818 905 C838 972 888 1008 948 1024" fill="none" style={stroke(PERSON_1)} strokeWidth="52" strokeLinecap="round" />
          <path d="M1114 905 C1094 972 1044 1008 984 1024" fill="none" style={stroke(PERSON_2)} strokeWidth="52" strokeLinecap="round" />
          <ellipse cx="955" cy="1030" rx="34" ry="20" transform="rotate(25 955 1030)" style={fill(PERSON_1)} />
          <ellipse cx="978" cy="1030" rx="34" ry="20" transform="rotate(-25 978 1030)" style={fill(PERSON_2)} />
        </>
      )}
    </svg>
  );

  if (!withName) return mark;
  return (
    <span
      className={['cu-brand-lockup', className].filter(Boolean).join(' ')}
      aria-hidden={decorative || undefined}
    >
      {mark}
      <span className="cu-brand-name">{BRAND_NAME}</span>
    </span>
  );
}
