/**
 * Presentation-only mapper from catalog `game.id` → approved D2c-a 3D icons.
 * Keep React out of serialized GameCardData; map at render time.
 */

import type { ComponentType } from "react";
import { GAME_ICON_SRC, type GameIconId } from "./assets";
import Card444Icon, { type Card444IconProps } from "./Card444Icon";
import Chess444Icon, { type Chess444IconProps } from "./Chess444Icon";
import Crush444Icon, { type Crush444IconProps } from "./Crush444Icon";
import Draught444Icon, { type Draught444IconProps } from "./Draught444Icon";
import Penalty444Icon, { type Penalty444IconProps } from "./Penalty444Icon";

type SharedIconProps = {
  size?: number;
  className?: string;
  decorative?: boolean;
  priority?: boolean;
};

const GAME_CATALOG_ICONS: Record<
  GameIconId,
  ComponentType<SharedIconProps>
> = {
  penalty444: Penalty444Icon,
  chess444: Chess444Icon,
  draught444: Draught444Icon,
  crush444: Crush444Icon,
  card444: Card444Icon,
};

export function isGameIconId(id: string): id is GameIconId {
  return Object.prototype.hasOwnProperty.call(GAME_ICON_SRC, id);
}

export type GameCatalogIconProps = SharedIconProps & {
  /** Catalog game id (`penalty444`, `chess444`, …). */
  id: string;
};

/**
 * Renders the approved 3D icon for a known catalog id.
 * Unknown ids render nothing (defensive — catalog data should always match).
 */
export default function GameCatalogIcon({
  id,
  size = 22,
  className = "",
  decorative = true,
  priority = false,
}: GameCatalogIconProps) {
  if (!isGameIconId(id)) return null;
  const Icon = GAME_CATALOG_ICONS[id];
  return (
    <Icon
      size={size}
      className={className}
      decorative={decorative}
      priority={priority}
    />
  );
}

export type {
  Card444IconProps,
  Chess444IconProps,
  Crush444IconProps,
  Draught444IconProps,
  Penalty444IconProps,
};
