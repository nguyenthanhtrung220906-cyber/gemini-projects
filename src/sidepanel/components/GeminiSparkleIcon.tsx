import { useId } from 'react';

interface GeminiSparkleIconProps {
  size?: number;
  className?: string;
}

/**
 * Multicolor 4-point concave Gemini sparkle emblem matching assets/icon.svg.
 * Uses unique per-instance gradient/clip IDs so multiple instances render safely.
 */
export default function GeminiSparkleIcon({ size = 16, className }: GeminiSparkleIconProps) {
  const uid = useId().replace(/:/g, '');
  const clipId = `gp-clip-${uid}`;
  const redId = `gp-red-${uid}`;
  const greenId = `gp-green-${uid}`;
  const yellowId = `gp-yellow-${uid}`;
  const blueId = `gp-blue-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M 64 9 A 64.9 64.9 0 0 0 119 64 A 64.9 64.9 0 0 0 64 119 A 64.9 64.9 0 0 0 9 64 A 64.9 64.9 0 0 0 64 9 Z" />
        </clipPath>
        <radialGradient id={redId} cx="64" cy="14" r="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EA4335" stopOpacity="1" />
          <stop offset="56%" stopColor="#EA4335" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#EA4335" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={greenId} cx="64" cy="114" r="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34A853" stopOpacity="1" />
          <stop offset="56%" stopColor="#34A853" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#34A853" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={yellowId} cx="14" cy="64" r="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBC04" stopOpacity="1" />
          <stop offset="56%" stopColor="#FBBC04" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#FBBC04" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={blueId} cx="104" cy="64" r="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4285F4" stopOpacity="1" />
          <stop offset="52%" stopColor="#4285F4" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#4285F4" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x="0" y="0" width="128" height="128" fill="#4285F4" />
        <rect x="0" y="0" width="128" height="128" fill={`url(#${redId})`} />
        <rect x="0" y="0" width="128" height="128" fill={`url(#${greenId})`} />
        <rect x="0" y="0" width="128" height="128" fill={`url(#${yellowId})`} />
        <rect x="0" y="0" width="128" height="128" fill={`url(#${blueId})`} />
      </g>
    </svg>
  );
}
