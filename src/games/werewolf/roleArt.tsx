import { useState } from 'react';
import { cn } from '@/utils/cn';
import { getRole, type RoleId } from './roles';

interface RoleArtProps {
  roleId: RoleId;
  className?: string;
  /** Decorative thumbnail — hide from AT, page already labels the role. */
  decorative?: boolean;
}

/** Role portrait from `/public/assets/werewolf/cards/*.{jpg,png}`, with letter fallback. */
export function RoleArt({ roleId, className, decorative = true }: RoleArtProps) {
  const role = getRole(roleId);
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={cn('flex h-full w-full items-center justify-center bg-[#171b28] text-[#f4e7d0]', className)}
        style={{ background: role.accent }}
        aria-hidden={decorative}
      >
        <span className="font-display text-2xl">{role.name.slice(0, 1)}</span>
      </div>
    );
  }

  return (
    <img
      src={role.image}
      alt={decorative ? '' : `${role.name}. ${role.description}`}
      aria-hidden={decorative}
      decoding="async"
      loading="lazy"
      draggable={false}
      className={cn('h-full w-full object-cover', className)}
      onError={() => setFailed(true)}
    />
  );
}

export const CARD_BACK_IMAGE = '/assets/werewolf/cards/back-card.png';

/** Shared card back — identical for every role (no role leak). */
export function CardBackArt({ className }: { className?: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={cn('flex h-full w-full items-center justify-center bg-[#1a0508] text-[#f5e6b8]', className)}
        aria-hidden="true"
      >
        <span className="font-display text-3xl">?</span>
      </div>
    );
  }

  return (
    <img
      src={CARD_BACK_IMAGE}
      alt=""
      aria-hidden="true"
      decoding="async"
      draggable={false}
      className={cn('h-full w-full object-cover', className)}
      onError={() => setFailed(true)}
    />
  );
}

/** Warm the browser cache so the first flip is instant. */
export function preloadRoleImages(roleIds: RoleId[]): void {
  if (typeof window === 'undefined') return;
  const back = new Image();
  back.src = CARD_BACK_IMAGE;
  for (const id of roleIds) {
    const image = new Image();
    image.src = getRole(id).image;
  }
}
