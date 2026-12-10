// Icons come from one set, Lucide (D-091, D-100). Icons that point somewhere are mirrored in RTL;
// the others are not. Icons are decorative: the control around them carries the Arabic name.
import type { LucideIcon } from 'lucide-react';

/** A glyph from ui/icons.ts; features name the type through ui, never through lucide-react. */
export type IconGlyph = LucideIcon;

export function Icon({
  icon: Glyph,
  directional = false,
  size = 20,
}: {
  readonly icon: LucideIcon;
  /** Back, next, chevrons and arrows: mirrored when the layout is RTL. */
  readonly directional?: boolean;
  readonly size?: number;
}) {
  return (
    <Glyph
      aria-hidden="true"
      focusable="false"
      size={size}
      strokeWidth={1.75}
      className={directional ? 'rtl:-scale-x-100' : undefined}
    />
  );
}
