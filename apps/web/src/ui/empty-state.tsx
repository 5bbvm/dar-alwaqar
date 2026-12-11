// Empty state (T0.7 design §5.3, §6): an icon and one line, no fake data.
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Icon } from './icon.tsx';

export function EmptyState({
  icon,
  children,
}: {
  readonly icon: LucideIcon;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center text-ink-muted">
      <Icon icon={icon} size={32} />
      <p className="text-base">{children}</p>
    </div>
  );
}
