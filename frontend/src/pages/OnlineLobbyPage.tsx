import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ConnectionStatus } from '@/components/online/ConnectionStatus';
import { Button } from '@/components/ui/Button';
import { TIME_CONTROL_PRESETS, timeControlPresetsFromApi } from '@/games/chess/chessClock';
import { useMyRatings } from '@/hooks/useMyRatings';
import { t } from '@/i18n/t';
import { onlineGameService } from '@/online/onlineGameService';
import type { ColorPref, OnlineGameId, TimeControlId } from '@/online/protocol';
import { useOnlineGame } from '@/online/useOnlineGame';
import { isOnlineGameId } from '@/services/playService';
import { getMetaGames, getMetaTimeControls } from '@/services/metaService';
import { cn } from '@/utils/cn';

export function OnlineLobbyPage() {
  const navigate = useNavigate();
  const { gameId } = useParams();
  const { player } = useMyRatings();
  const { connection, lastError } = useOnlineGame();
  const lockedGame = isOnlineGameId(gameId) ? gameId : null;
  const [game, setGame] = useState<OnlineGameId>(lockedGame ?? 'chess');
  const [colorPref, setColorPref] = useState<ColorPref>('random');
  const [timeControl, setTimeControl] = useState<TimeControlId>('off');
  const gamesQuery = useQuery({ queryKey: ['meta', 'games'], queryFn: getMetaGames });
  const timeQuery = useQuery({ queryKey: ['meta', 'time-controls'], queryFn: getMetaTimeControls });
  const liveGames = gamesQuery.data?.length ? gamesQuery.data : ['chess', 'o-an-quan', 'caro', 'co-tuong', 'co-ganh'];
  const timePresets = timeQuery.data ? timeControlPresetsFromApi(timeQuery.data) : TIME_CONTROL_PRESETS;
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (lockedGame) setGame(lockedGame);
  }, [lockedGame]);

  useEffect(() => {
    void onlineGameService.connect({ name: player.name, avatarId: player.avatarId });
  }, [player.avatarId, player.name]);

  async function createRoom() {
    setBusy(true);
    try {
      await onlineGameService.connect({ name: player.name, avatarId: player.avatarId });
      const result = await onlineGameService.createRoom({
        game,
        colorPref: game === 'o-an-quan' ? undefined : sidePref(game, colorPref),
        timeControl: game === 'chess' ? timeControl : 'off',
      });
      if (result.ok && result.room) navigate(`/play/${result.room.game}/${result.room.code}`);
    } catch (error) {
      onlineGameService.lastError = error instanceof Error ? error.message : 'Không tạo được phòng.';
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom() {
    const code = joinCode.trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    try {
      await onlineGameService.connect({ name: player.name, avatarId: player.avatarId });
      const result = await onlineGameService.joinRoom(code);
      if (result.ok && result.room) navigate(`/play/${result.room.game}/${result.room.code}`);
    } catch (error) {
      onlineGameService.lastError = error instanceof Error ? error.message : 'Không vào được phòng.';
    } finally {
      setBusy(false);
    }
  }

  if (gameId === 'imposter' || gameId === 'werewolf') {
    return <Navigate to={`/games/${gameId}`} replace />;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            to={lockedGame ? `/games/${lockedGame}/online` : '/games'}
            className="text-sm font-medium text-brand hover:underline"
          >
            ← {lockedGame ? t('play.modeTitle') : t('nav.games')}
          </Link>
          <h1 className="mt-1 font-display text-4xl">Chơi với bạn bè</h1>
          <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-brand">{t('play.casualBadge')}</p>
          <p className="mt-2 text-sm leading-6 text-stone-500">
            Tạo phòng hoặc nhập mã mời. Casual không cộng hoặc trừ Elo, kể cả khi bạn đã đăng nhập.
          </p>
        </div>
        <ConnectionStatus status={connection} />
      </div>

      {lastError ? (
        <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800 ring-1 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-100">
          {lastError}
        </p>
      ) : null}

      <section className="rounded-3xl bg-white p-5 ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
        <h2 className="font-display text-2xl">Tạo phòng</h2>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {liveGames.includes('chess') ? (
            <Choice active={game === 'chess'} onClick={() => !lockedGame && setGame('chess')}>
              Cờ vua
            </Choice>
          ) : null}
          {liveGames.includes('caro') ? (
            <Choice active={game === 'caro'} onClick={() => !lockedGame && setGame('caro')}>
              Caro
            </Choice>
          ) : null}
          {liveGames.includes('o-an-quan') ? (
            <Choice active={game === 'o-an-quan'} onClick={() => !lockedGame && setGame('o-an-quan')}>
              Ô ăn quan
            </Choice>
          ) : null}
          {liveGames.includes('co-tuong') ? (
            <Choice active={game === 'co-tuong'} onClick={() => !lockedGame && setGame('co-tuong')}>
              Cờ tướng
            </Choice>
          ) : null}
          {liveGames.includes('co-ganh') ? (
            <Choice active={game === 'co-ganh'} onClick={() => !lockedGame && setGame('co-ganh')}>
              Cờ Gánh
            </Choice>
          ) : null}
        </div>
        {game === 'chess' ? (
          <>
            <h3 className="mt-5 text-sm font-semibold">Màu quân của bạn</h3>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <Choice active={colorPref === 'random'} onClick={() => setColorPref('random')}>
                Ngẫu nhiên
              </Choice>
              <Choice active={colorPref === 'w'} onClick={() => setColorPref('w')}>
                Trắng
              </Choice>
              <Choice active={colorPref === 'b'} onClick={() => setColorPref('b')}>
                Đen
              </Choice>
            </div>
            <h3 className="mt-5 text-sm font-semibold">Đồng hồ (máy chủ giữ giờ)</h3>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {timePresets.map((preset) => (
                <Choice
                  key={preset.id}
                  active={timeControl === preset.id}
                  onClick={() => setTimeControl(preset.id)}
                >
                  {preset.label}
                </Choice>
              ))}
            </div>
          </>
        ) : game === 'co-tuong' ? (
          <>
            <h3 className="mt-5 text-sm font-semibold">Màu quân của bạn</h3>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <Choice active={colorPref === 'random' || colorPref === 'w'} onClick={() => setColorPref('random')}>
                Ngẫu nhiên
              </Choice>
              <Choice active={colorPref === 'r'} onClick={() => setColorPref('r')}>
                Đỏ
              </Choice>
              <Choice active={colorPref === 'b'} onClick={() => setColorPref('b')}>
                Đen
              </Choice>
            </div>
            <p className="mt-4 text-sm text-stone-500">Đỏ đi trước. Quân đặt trên giao điểm của bàn 9×10.</p>
          </>
        ) : game === 'co-ganh' ? (
          <>
            <h3 className="mt-5 text-sm font-semibold">Màu quân của bạn</h3>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <Choice active={colorPref === 'random' || colorPref === 'w' || colorPref === 'r'} onClick={() => setColorPref('random')}>
                Ngẫu nhiên
              </Choice>
              <Choice active={colorPref === 'red'} onClick={() => setColorPref('red')}>
                Đỏ
              </Choice>
              <Choice active={colorPref === 'blue'} onClick={() => setColorPref('blue')}>
                Xanh
              </Choice>
            </div>
            <p className="mt-4 text-sm text-stone-500">Đỏ đi trước. Quân đặt trên giao điểm của bàn 5×5.</p>
          </>
        ) : game === 'caro' ? (
          <>
            <h3 className="mt-5 text-sm font-semibold">Quân của bạn</h3>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <Choice active={colorPref === 'random' || colorPref === 'w' || colorPref === 'b'} onClick={() => setColorPref('random')}>
                Ngẫu nhiên
              </Choice>
              <Choice active={colorPref === 'x'} onClick={() => setColorPref('x')}>
                X
              </Choice>
              <Choice active={colorPref === 'o'} onClick={() => setColorPref('o')}>
                O
              </Choice>
            </div>
            <p className="mt-4 text-sm text-stone-500">
              X đi trước. Thắng khi có ít nhất năm quân liên tiếp mà không bị chặn cả hai đầu. Mép bàn cũng tính là một đầu bị chặn.
            </p>
          </>
        ) : (
          <p className="mt-4 text-sm text-stone-500">Người tạo phòng cầm hàng dưới (Người chơi 1).</p>
        )}
        <Button className="mt-5 w-full" disabled={busy || connection === 'disconnected'} onClick={() => void createRoom()}>
          Tạo phòng
        </Button>
      </section>

      <section className="rounded-3xl bg-white p-5 ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
        <h2 className="font-display text-2xl">Tham gia phòng</h2>
        <label className="mt-4 block">
          <span className="text-sm font-medium">Mã phòng</span>
          <input
            value={joinCode}
            onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
            placeholder="Ví dụ: 7K3QMP"
            className="mt-2 w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 font-mono tracking-[0.2em] outline-none ring-brand focus:ring-2 dark:border-stone-600 dark:bg-stone-800"
          />
        </label>
        <Button
          variant="secondary"
          className="mt-4 w-full"
          disabled={busy || joinCode.trim().length < 6}
          onClick={() => void joinRoom()}
        >
          Tham gia phòng
        </Button>
      </section>
    </div>
  );
}

function sidePref(game: OnlineGameId, pref: ColorPref): ColorPref {
  if (game === 'chess') return pref === 'w' || pref === 'b' ? pref : 'random';
  if (game === 'co-tuong') return pref === 'r' || pref === 'b' ? pref : 'random';
  if (game === 'co-ganh') return pref === 'red' || pref === 'blue' ? pref : 'random';
  return pref === 'x' || pref === 'o' ? pref : 'random';
}

function Choice({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'rounded-xl px-3 py-2.5 text-sm font-medium ring-1 transition',
        active
          ? 'bg-brand text-white ring-brand'
          : 'bg-white text-stone-600 ring-stone-300 hover:bg-stone-50 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-600',
      )}
    >
      {children}
    </button>
  );
}
