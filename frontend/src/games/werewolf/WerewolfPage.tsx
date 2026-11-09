import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { canStart, dealDeck, setRoleCount } from './deck';
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  ROLE_CATALOG,
  clampPlayerCount,
  getRole,
  teamLabel,
  totalCards,
  type RoleId,
} from './roles';
import { clearSession, emptySession, loadSession, saveSession, type OfflineSession } from './storage';
import { preloadRoleImages, RoleArt } from './roleArt';
import { WerewolfCard } from './WerewolfCard';

export function WerewolfPage({ random }: { random?: () => number } = {}) {
  const [session, setSession] = useState<OfflineSession>(() => loadSession());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<'new' | 'setup' | null>(null);

  useEffect(() => {
    saveSession(session);
  }, [session]);

  useEffect(() => {
    preloadRoleImages(ROLE_CATALOG.map((role) => role.id));
  }, []);

  const total = totalCards(session.counts);
  const startCheck = canStart(session.counts, session.playerCount);
  const currentRole: RoleId | null =
    session.deck && session.index < session.deck.length ? (session.deck[session.index] ?? null) : null;

  function update(patch: Partial<OfflineSession>) {
    setSession((current) => ({ ...current, ...patch }));
  }

  function startDeal() {
    if (!startCheck.ok) return;
    try {
      const deck = dealDeck(session.counts, session.playerCount, random);
      update({ phase: 'deal', deck, index: 0, revealed: false });
    } catch {
      // canStart already guards; ignore.
    }
  }

  function drawCard() {
    if (session.phase !== 'deal' || !session.deck || session.revealed) return;
    if (session.index >= session.deck.length) return;
    update({ revealed: true });
  }

  function hideAndPass() {
    if (!session.deck || !session.revealed) return;
    const next = session.index + 1;
    if (next >= session.deck.length) {
      update({ phase: 'done', index: next, revealed: false });
      return;
    }
    update({ index: next, revealed: false });
  }

  function requestReset(action: 'new' | 'setup') {
    if (session.phase === 'deal' && session.deck && session.index > 0 && session.index < session.deck.length) {
      setPendingAction(action);
      setConfirmOpen(true);
      return;
    }
    applyReset(action);
  }

  function applyReset(action: 'new' | 'setup') {
    if (action === 'new') {
      clearSession();
      setSession(emptySession());
    } else {
      update({ phase: 'setup', deck: null, index: 0, revealed: false });
    }
    setConfirmOpen(false);
    setPendingAction(null);
  }

  function changePlayerCount(value: number) {
    const next = clampPlayerCount(value);
    update({ playerCount: next });
  }

  function changeRole(roleId: RoleId, value: number) {
    update({ counts: setRoleCount(session.counts, roleId, value, session.playerCount) });
  }

  return (
    <div className="mx-auto max-w-lg space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-rose-800 dark:text-rose-300">
          Chia bài offline
        </p>
        <h1 className="font-display text-4xl">Ma Sói</h1>
        <p className="mt-2 text-sm leading-6 text-stone-600 dark:text-stone-300">
          Thiết lập bộ bài, xáo ngẫu nhiên, rồi lần lượt chuyền thiết bị để mỗi người bốc và xem vai trò của mình.
        </p>
      </header>

      {session.phase === 'setup' ? (
        <Setup
          session={session}
          total={total}
          startCheck={startCheck}
          onPlayerCount={changePlayerCount}
          onRoleCount={changeRole}
          onStart={startDeal}
          onClear={() => {
            clearSession();
            setSession(emptySession());
          }}
        />
      ) : null}

      {session.phase === 'deal' && session.deck ? (
        <section className="werewolf-rise space-y-4">
          <p className="text-sm text-stone-500">
            Đã bốc {session.index}/{session.deck.length} lá bài
          </p>
          <h2 className="font-display text-3xl">
            {session.revealed ? 'Đây là vai trò của bạn' : 'Đến lượt bạn bốc bài'}
          </h2>
          <p className="text-sm text-stone-500">
            {session.revealed
              ? 'Xem xong rồi úp bài trước khi đưa máy cho người tiếp theo.'
              : 'Những người khác hãy nhìn đi chỗ khác.'}
          </p>

          <div className="flex justify-center py-2">
            <WerewolfCard roleId={currentRole} flipped={session.revealed} />
          </div>

          {session.revealed && currentRole ? (
            <div className="space-y-3 text-center" data-testid="werewolf-reveal-info">
              <div>
                <p className="font-display text-3xl leading-tight text-ink dark:text-paper">
                  {getRole(currentRole).name}
                </p>
                <p className="mt-1 text-xs font-semibold uppercase tracking-[0.16em] text-rose-800 dark:text-rose-300">
                  {teamLabel(getRole(currentRole).team)}
                </p>
              </div>
              <p className="rounded-2xl bg-rose-50 px-4 py-3 text-base font-medium leading-6 text-rose-950 ring-1 ring-rose-200/80 dark:bg-rose-950/45 dark:text-rose-50 dark:ring-rose-800/60">
                {getRole(currentRole).description}
              </p>
            </div>
          ) : null}

          {session.revealed ? (
            <Button className="w-full py-3 text-base" onClick={hideAndPass}>
              Úp bài và chuyển người tiếp theo
            </Button>
          ) : (
            <Button className="w-full py-3 text-base" onClick={drawCard} disabled={!currentRole}>
              Bốc bài
            </Button>
          )}

          <Button variant="ghost" className="w-full" onClick={() => requestReset('setup')}>
            Hủy ván này
          </Button>
        </section>
      ) : null}

      {session.phase === 'done' ? (
        <section className="werewolf-rise space-y-4 rounded-[2rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
          <h2 className="font-display text-3xl">Tất cả đã nhận vai trò</h2>
          <p className="text-sm leading-6 text-stone-600 dark:text-stone-300">
            Mọi người đã bốc xong. Đặt thiết bị xuống và bắt đầu chơi theo luật Ma Sói của nhóm bạn.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                clearSession();
                setSession(emptySession());
              }}
            >
              Chơi ván mới
            </Button>
            <Button variant="secondary" onClick={() => update({ phase: 'setup', deck: null, index: 0, revealed: false })}>
              Chỉnh lại bộ bài
            </Button>
          </div>
        </section>
      ) : null}

      <Link to="/games" className="inline-flex text-sm text-brand">
        ← Về danh sách trò chơi
      </Link>

      <ConfirmDialog
        open={confirmOpen}
        title="Bắt đầu ván mới?"
        message="Ván đang chia bài chưa xong. Tiếp tục sẽ xóa bộ bài hiện tại và không thể xem lại các vai trò đã bốc."
        confirmLabel="Xóa và tiếp tục"
        cancelLabel="Ở lại"
        onConfirm={() => pendingAction && applyReset(pendingAction)}
        onCancel={() => {
          setConfirmOpen(false);
          setPendingAction(null);
        }}
      />
    </div>
  );
}

function Setup({
  session,
  total,
  startCheck,
  onPlayerCount,
  onRoleCount,
  onStart,
  onClear,
}: {
  session: OfflineSession;
  total: number;
  startCheck: { ok: boolean; message: string | null };
  onPlayerCount: (value: number) => void;
  onRoleCount: (roleId: RoleId, value: number) => void;
  onStart: () => void;
  onClear: () => void;
}) {
  const remaining = session.playerCount - total;
  const wolves = ROLE_CATALOG.filter((role) => role.team === 'werewolf');
  const village = ROLE_CATALOG.filter((role) => role.team === 'village');
  const neutrals = ROLE_CATALOG.filter((role) => role.team === 'neutral');

  return (
    <section className="space-y-5 rounded-[2rem] bg-white p-5 shadow-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
      <h2 className="font-display text-2xl">Thiết lập ván chơi</h2>

      <label className="block text-sm font-medium">
        Số lượng người chơi
        <div className="mt-2 flex items-center gap-3">
          <Button
            variant="secondary"
            size="icon"
            aria-label="Giảm số người"
            disabled={session.playerCount <= MIN_PLAYERS}
            onClick={() => onPlayerCount(session.playerCount - 1)}
          >
            −
          </Button>
          <span className="min-w-12 text-center font-display text-3xl">{session.playerCount}</span>
          <Button
            variant="secondary"
            size="icon"
            aria-label="Tăng số người"
            disabled={session.playerCount >= MAX_PLAYERS}
            onClick={() => onPlayerCount(session.playerCount + 1)}
          >
            +
          </Button>
        </div>
        <span className="mt-1 block text-xs text-stone-500">
          Từ {MIN_PLAYERS} đến {MAX_PLAYERS} người.
        </span>
      </label>

      <RoleGroup title="Phe Ma Sói" roles={wolves} session={session} onRoleCount={onRoleCount} />
      <RoleGroup title="Phe Dân Làng" roles={village} session={session} onRoleCount={onRoleCount} />
      <RoleGroup title="Phe thứ ba" roles={neutrals} session={session} onRoleCount={onRoleCount} />

      <div
        className={`rounded-2xl px-4 py-3 text-sm ${
          startCheck.ok
            ? 'bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-100'
            : 'bg-orange-50 text-orange-900 dark:bg-orange-950/40 dark:text-orange-100'
        }`}
      >
        <p className="font-medium">
          Tổng bài: {total}/{session.playerCount}
        </p>
        <p className="mt-1 text-xs opacity-90">
          {startCheck.ok
            ? 'Bộ bài đã khớp. Có thể bắt đầu chia bài.'
            : remaining > 0
              ? `Còn thiếu ${remaining} lá.`
              : remaining < 0
                ? `Đang thừa ${Math.abs(remaining)} lá.`
                : (startCheck.message ?? 'Chưa thể bắt đầu.')}
        </p>
      </div>

      <Button className="w-full py-3 text-base" disabled={!startCheck.ok} onClick={onStart}>
        Bắt đầu chia bài
      </Button>
      <Button variant="ghost" className="w-full" onClick={onClear}>
        Đặt lại mặc định
      </Button>
    </section>
  );
}

function RoleGroup({
  title,
  roles,
  session,
  onRoleCount,
}: {
  title: string;
  roles: Array<(typeof ROLE_CATALOG)[number]>;
  session: OfflineSession;
  onRoleCount: (roleId: RoleId, value: number) => void;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">{title}</p>
      <ul className="mt-2 space-y-2">
        {roles.map((role) => (
          <RoleSetupRow
            key={role.id}
            role={role}
            count={session.counts[role.id] ?? 0}
            playerCount={session.playerCount}
            onRoleCount={onRoleCount}
          />
        ))}
      </ul>
    </div>
  );
}

function RoleSetupRow({
  role,
  count,
  playerCount,
  onRoleCount,
}: {
  role: (typeof ROLE_CATALOG)[number];
  count: number;
  playerCount: number;
  onRoleCount: (roleId: RoleId, value: number) => void;
}) {
  const [held, setHeld] = useState(false);

  function releaseHold() {
    setHeld(false);
  }

  return (
    <li
      className={`relative flex items-center gap-3 rounded-2xl bg-stone-50 px-3 py-2.5 dark:bg-stone-800/70 ${
        held ? 'z-30' : 'z-0 hover:z-20'
      }`}
    >
      <div className="h-14 w-10 shrink-0 overflow-hidden rounded-lg ring-1 ring-stone-200 dark:ring-stone-600">
        <RoleArt roleId={role.id} />
      </div>
      <div
        className="group relative min-w-0 flex-1 touch-none select-none"
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse') return;
          if (typeof event.currentTarget.setPointerCapture === 'function') {
            try {
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // Some browsers cannot capture; pointerup still clears hold.
            }
          }
          setHeld(true);
        }}
        onPointerUp={releaseHold}
        onPointerCancel={releaseHold}
        onLostPointerCapture={releaseHold}
        onContextMenu={(event) => event.preventDefault()}
      >
        <p className="truncate font-medium">{role.name}</p>
        <p className="mt-0.5 text-[11px] text-stone-400 [@media(hover:hover)_and_(pointer:fine)]:hidden dark:text-stone-500">
          Giữ để xem mô tả
        </p>
        <div
          role="tooltip"
          className={
            held
              ? 'absolute left-0 top-full z-40 mt-2 w-[min(18rem,calc(100vw-3rem))] rounded-xl bg-stone-900 px-3 py-2.5 text-xs leading-5 text-paper shadow-xl ring-1 ring-white/10 dark:bg-[#2c261f]'
              : 'pointer-events-none absolute left-0 top-full z-40 mt-2 hidden w-[min(18rem,calc(100vw-3rem))] rounded-xl bg-stone-900 px-3 py-2.5 text-xs leading-5 text-paper shadow-xl ring-1 ring-white/10 [@media(hover:hover)_and_(pointer:fine)]:group-hover:block dark:bg-[#2c261f]'
          }
        >
          <p className="font-medium text-paper">{role.name}</p>
          <p className="mt-1 text-stone-300">{role.description}</p>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="icon"
          className="h-9 w-9"
          aria-label={`Giảm ${role.name}`}
          disabled={count <= 0}
          onClick={() => onRoleCount(role.id, count - 1)}
        >
          −
        </Button>
        <span className="w-6 text-center text-sm font-semibold tabular-nums">{count}</span>
        <Button
          variant="secondary"
          size="icon"
          className="h-9 w-9"
          aria-label={`Tăng ${role.name}`}
          disabled={count >= playerCount}
          onClick={() => onRoleCount(role.id, count + 1)}
        >
          +
        </Button>
      </div>
    </li>
  );
}
