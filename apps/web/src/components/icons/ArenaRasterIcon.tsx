/**
 * Shared raster image wrapper for Stage 6O-D2c approved 3D PNG icons.
 * Presentation-only. Not part of the D2a Lucide public API.
 *
 * Uses next/image so catalog consumers request size-appropriate variants
 * instead of transferring full 512×512 sources at 24–64px display sizes.
 */

import Image from "next/image";

export type ArenaRasterIconProps = {
  /** Public URL under `/icons/...`. */
  src: string;
  /**
   * Authoritative rendered size in CSS pixels (square).
   * Prefer this over CSS width/height in `className`.
   * @default 32
   */
  size?: number;
  /**
   * Non-sizing styles only (margin, opacity, etc.).
   * Do not use `className` to override width/height.
   */
  className?: string;
  /**
   * When true: decorative (`alt=""` + `aria-hidden`).
   * When false: `alt` / accessible name comes from `label`.
   * @default false
   */
  decorative?: boolean;
  /** Accessible name when not decorative. */
  label: string;
  /**
   * Eager-load above-the-fold icons (e.g. mobile Penalty444 hero).
   * @default false
   */
  priority?: boolean;
};

export default function ArenaRasterIcon({
  src,
  size = 32,
  className = "",
  decorative = false,
  label,
  priority = false,
}: ArenaRasterIconProps) {
  return (
    <Image
      src={src}
      width={size}
      height={size}
      alt={decorative ? "" : label}
      aria-hidden={decorative || undefined}
      draggable={false}
      priority={priority}
      sizes={`${size}px`}
      // Keep neon/alpha fidelity above the default optimizer quality.
      quality={90}
      className={`inline-block shrink-0 object-contain ${className}`.trim()}
      style={{ width: size, height: size, aspectRatio: "1 / 1" }}
    />
  );
}
