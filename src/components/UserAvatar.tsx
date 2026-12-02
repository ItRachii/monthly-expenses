/* eslint-disable @next/next/no-img-element */
import { useId } from "react";

// Shared avatar: the Google photo, or a gradient person fallback.
export function UserAvatar({
  image,
  className = "h-9 w-9",
}: {
  image: string | null;
  className?: string;
}) {
  // Unique per copy: with fixed ids, a hidden copy (the phone top bar on a
  // desktop) owns the gradient and the visible one draws blank.
  const u = useId().replace(/:/g, "");
  if (image) {
    return (
      <img
        src={image}
        alt=""
        className={`${className} rounded-full`}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={`${className} rounded-full`} aria-hidden>
      <defs>
        <linearGradient id={`${u}bg`} gradientUnits="userSpaceOnUse" x1="4" y1="20" x2="20" y2="4">
          <stop offset="0%" style={{ stopColor: "rgb(var(--c-g-from))" }} />
          <stop offset="100%" style={{ stopColor: "rgb(var(--c-g-to))" }} />
        </linearGradient>
        <linearGradient id={`${u}person`} gradientUnits="userSpaceOnUse" x1="12" y1="6" x2="12" y2="23">
          <stop offset="0%" stopColor="#F8F8F9" />
          <stop offset="100%" stopColor="#C9C4FF" />
        </linearGradient>
        <clipPath id={`${u}clip`}>
          <circle cx="12" cy="12" r="12" />
        </clipPath>
      </defs>
      <circle cx="12" cy="12" r="12" fill={`url(#${u}bg)`} />
      <g clipPath={`url(#${u}clip)`} fill={`url(#${u}person)`}>
        <circle cx="12" cy="9" r="3.1" />
        <path d="M4.6 23.6 A7.4 8.6 0 0 1 19.4 23.6 Z" />
      </g>
    </svg>
  );
}
