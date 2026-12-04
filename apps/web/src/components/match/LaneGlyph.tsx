/**
 * Presentation-only mapping from a match lane to its approved 3D icon.
 *
 * Stage 6O-D2c-c. This component renders a decorative image ONLY. It carries
 * no handlers, no state and no semantics: the surrounding lane button (or
 * summary text) keeps its own label, `aria-pressed`, disabled state and
 * `onClick`. Lane identifiers (`LEFT` / `CENTER` / `RIGHT`) and payloads are
 * untouched; `laneEmoji()` in `matchPresentation.ts` is intentionally kept.
 *
 * Approved orientations (do not flip/rotate): LEFT ↙, CENTER ↑, RIGHT ↘.
 */

import type { ComponentType } from "react";
import { LaneCenterIcon, LaneLeftIcon, LaneRightIcon } from "../icons/match";
import type { Lane } from "./matchPresentation";

type LaneIconComponent = ComponentType<{
  size?: number;
  className?: string;
  decorative?: boolean;
}>;

export const LANE_GLYPH_ICONS: Record<Lane, LaneIconComponent> = {
  LEFT: LaneLeftIcon,
  CENTER: LaneCenterIcon,
  RIGHT: LaneRightIcon,
};

export type LaneGlyphProps = {
  lane: Lane;
  /** Rendered size in CSS pixels (square). */
  size?: number;
  /** Non-sizing styles only (margin, alignment). */
  className?: string;
};

export default function LaneGlyph({
  lane,
  size = 44,
  className = "",
}: LaneGlyphProps) {
  // Defensive: a malformed lane from the wire must never throw in render.
  // (The lane label text next to this glyph is still shown by the caller.)
  if (!Object.prototype.hasOwnProperty.call(LANE_GLYPH_ICONS, lane)) {
    return null;
  }
  const Icon = LANE_GLYPH_ICONS[lane];
  return (
    <Icon
      size={size}
      decorative
      className={`pointer-events-none select-none ${className}`.trim()}
    />
  );
}
