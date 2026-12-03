import { SITE_THUMBNAILS } from '@/components/games/GameArt';
import { cn } from '@/utils/cn';

interface LogoProps {
  className?: string;
  markClassName?: string;
  showWordmark?: boolean;
}

export function Logo({ className, markClassName, showWordmark = true }: LogoProps) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <img
        src={SITE_THUMBNAILS.logo}
        alt=""
        aria-hidden="true"
        decoding="async"
        draggable={false}
        className={cn('h-9 w-9 shrink-0 object-contain', markClassName)}
      />
      {showWordmark ? (
        <span className="font-display text-xl font-semibold tracking-tight text-ink dark:text-paper">
          Cheslax
        </span>
      ) : null}
    </span>
  );
}
