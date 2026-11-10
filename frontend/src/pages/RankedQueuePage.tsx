import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { ConnectionStatus } from '@/components/online/ConnectionStatus';
import { Button } from '@/components/ui/Button';
import { getGameById } from '@/games/catalog';
import { useMyRatings } from '@/hooks/useMyRatings';
import { t } from '@/i18n/t';
import { onlineGameService } from '@/online/onlineGameService';
import { useOnlineGame } from '@/online/useOnlineGame';
import { formatRating } from '@/ranking/rankService';
import { ApiError } from '@/services/apiClient';
import { isOnlineGameId } from '@/services/playService';
import { useAuthStore } from '@/store/authStore';

export function RankedQueuePage() {
  const { gameId = 'chess' } = useParams();
  const navigate = useNavigate();
  const game = getGameById(gameId);
  const liveGame = isOnlineGameId(gameId) ? gameId : 'chess';
  const auth = useAuthStore();
  const { player, ratings } = useMyRatings();
  const { connection, queue, lastError } = useOnlineGame();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = auth.status === 'authenticated' && auth.user && !auth.user.isGuest;
  const elo = ratings[liveGame]?.rating ?? 1000;
  const searchingHumans = queue?.status === 'searching';

  useEffect(() => {
    if (auth.status === 'unknown') return;
    if (!signedIn) {
      navigate('/login', { replace: true, state: { from: `/games/${liveGame}/ranked` } });
    }
  }, [auth.status, liveGame, navigate, signedIn]);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      setBusy(true);
      try {
        await onlineGameService.connect({ name: player.name, avatarId: player.avatarId }, { guest: false });
        let status;
        try {
          status = await onlineGameService.enqueueRanked(liveGame);
        } catch (cause) {
          if (cause instanceof ApiError && cause.code === 'ALREADY_IN_MATCH') {
            const resumed = await onlineGameService.resumeActiveRoom(cause);
            if (!cancelled && resumed?.room) {
              navigate(`/play/${resumed.room.game}/${resumed.room.code}`, { replace: true });
              return;
            }
          }
          if (cause instanceof ApiError && cause.status === 409) {
            status = await onlineGameService.refreshQueue();
          } else {
            throw cause;
          }
        }
        if (!cancelled && status?.status === 'matched' && status.match?.roomCode) {
          navigate(`/play/${status.match.gameId}/${status.match.roomCode}`, { replace: true });
        }
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof ApiError ? cause.message : t('play.queueError'));
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [liveGame, navigate, player.avatarId, player.name, signedIn]);

  useEffect(() => {
    if (queue?.status === 'matched' && queue.match?.roomCode) {
      navigate(`/play/${queue.match.gameId}/${queue.match.roomCode}`, { replace: true });
    }
  }, [navigate, queue]);

  useEffect(() => {
    if (!signedIn || !searchingHumans) return;
    const timer = window.setInterval(() => {
      void onlineGameService.refreshQueue().catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [searchingHumans, signedIn]);

  async function cancel() {
    setBusy(true);
    try {
      await onlineGameService.cancelQueue();
      navigate(`/games/${liveGame}/online`, { replace: true });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : t('play.queueError'));
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    setError(null);
    setBusy(true);
    try {
      const status = await onlineGameService.enqueueRanked(liveGame);
      if (status.status === 'matched' && status.match?.roomCode) {
        navigate(`/play/${status.match.gameId}/${status.match.roomCode}`, { replace: true });
      }
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : t('play.queueError'));
    } finally {
      setBusy(false);
    }
  }

  if (gameId === 'imposter' || gameId === 'werewolf') return <Navigate to={`/games/${gameId}`} replace />;
  if (!game) return null;

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Link to={`/games/${liveGame}/online`} className="text-sm font-medium text-brand hover:underline">
            ← {t('play.modeTitle')}
          </Link>
          <h1 className="mt-1 font-display text-4xl">
            {searchingHumans ? t('play.searching') : t('play.preparingAi')}
          </h1>
          <p className="mt-2 text-sm text-stone-500">
            {game.name} · Elo {formatRating(queue?.rating ?? elo)} · {t('play.rankedTag')}
            {liveGame === 'chess' ? ` · ${t('play.rankedChessClock')}` : ''}
          </p>
        </div>
        <ConnectionStatus status={connection} />
      </div>

      <section className="glass-panel rounded-3xl p-6">
        {searchingHumans ? (
          <>
            <p className="font-display text-2xl tabular-nums">{queue?.waitedSeconds ?? 0}s</p>
            <p className="mt-2 text-sm text-stone-500">
              {t('play.currentRange')}: ±{queue?.allowedSpread ?? 100}
            </p>
            <p className="mt-4 text-sm leading-6 text-stone-600 dark:text-stone-300">{t('play.searchingHint')}</p>
          </>
        ) : (
          <p className="text-sm leading-6 text-stone-600 dark:text-stone-300">{t('play.preparingAiHint')}</p>
        )}
        {error || lastError ? (
          <p className="mt-4 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
            {error ?? lastError}
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          {searchingHumans ? (
            <Button variant="secondary" disabled={busy} onClick={() => void cancel()}>
              {t('play.cancel')}
            </Button>
          ) : (
            <Link to={`/games/${liveGame}/online`}>
              <Button variant="secondary">{t('play.cancel')}</Button>
            </Link>
          )}
          {error ? (
            <Button disabled={busy} onClick={() => void retry()}>
              {t('play.retry')}
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
