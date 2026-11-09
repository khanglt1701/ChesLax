import type { CSSProperties } from 'react';
import { cn } from '@/utils/cn';
import { getRole, type RoleId } from './roles';
import { CardBackArt, RoleArt } from './roleArt';

interface WerewolfCardProps {
  roleId: RoleId | null;
  flipped: boolean;
  /** Compact preview used on the setup screen. */
  preview?: boolean;
  className?: string;
}

export function WerewolfCard({ roleId, flipped, preview = false, className }: WerewolfCardProps) {
  const role = roleId ? getRole(roleId) : null;

  return (
    <div
      className={cn('werewolf-card', flipped && 'is-flipped', preview && 'is-preview', className)}
      style={role ? ({ '--ww-accent': role.accent } as CSSProperties) : undefined}
    >
      <div className="werewolf-card-inner">
        <div className="werewolf-card-face werewolf-card-back" aria-hidden={flipped}>
          <CardBackArt />
        </div>
        <div className="werewolf-card-face werewolf-card-front werewolf-card-front-asset" aria-hidden={!flipped}>
          {/* Asset stays out of the DOM until flipped — avoids leaking undealt cards. */}
          {flipped && role ? (
            <RoleArt roleId={role.id} decorative={false} className="werewolf-card-asset" />
          ) : (
            <div className="werewolf-card-fallback">
              <span>?</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
