import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PieceSymbol, Square } from 'chess.js';
import { useBlocker, useNavigate, useParams } from 'react-router-dom';
import { ConnectionStatus } from '@/components/online/ConnectionStatus';
import { PlayerAvatar } from '@/components/ranking/PlayerAvatar';
import { RankBadge } from '@/components/ranking/RankBadge';
import { RatingChangeModal } from '@/components/ranking/RatingChangeModal';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ChessBoard } from '@/games/chess/ChessBoard';
import { ChessClockCard } from '@/games/chess/ChessClockCard';
import { RedoIcon, UndoIcon } from '@/games/chess/ChessIcons';
import { ChessMoveList } from '@/games/chess/ChessMoveList';
import { PromotionDialog } from '@/games/chess/PromotionDialog';
import { loadChessAppearance } from '@/games/chess/chessAppearance';

import {
  getLegalMoves,
  getSnapshotFromFen,
  lastMoveSquares,
  needsPromotion,
  replayToPly,
} from '@/games/chess/chessService';
import { useChessMoveReview } from '@/games/chess/useChessMoveReview';
import { OAnQuanBoard } from '@/games/o-an-quan/OAnQuanBoard';
import { CaroBoard } from '@/games/caro/CaroBoard';
import type { CaroWinner } from '@/games/caro/caroEngine';
import { playGameSound } from '@/games/gameSounds';
import { useMoveFeedback } from '@/games/moveFeedback';

import { CoTuongBoard } from '@/games/co-tuong/CoTuongBoard';
import { legalMovesFrom, parseFen, pieceAt, resultLabel as coTuongResultLabel, sideOf } from '@/games/co-tuong/coTuongEngine';
import type { CoTuongState } from '@/games/co-tuong/coTuong.types';
import { CoGanhBoard } from '@/games/co-ganh/CoGanhBoard';
import { getLegalMoves as getCoGanhLegalMoves, resultLabel as coGanhResultLabel } from '@/games/co-ganh/coGanhEngine';
import { CO_GANH_BLUE, CO_GANH_RED, type CoGanhSide, type CoGanhState } from '@/games/co-ganh/coGanh.types';
import { applyVisualEvent, delay, eventDelay } from '@/games/o-an-quan/oAnQuanAnimation';
import { getValidPits, resultLabel, scoreOf, screenDirectionToEngine } from '@/games/o-an-quan/oAnQuanEngine';
import type { OAnQuanState } from '@/games/o-an-quan/oAnQuan.types';
import { onlineGameService } from '@/online/onlineGameService';
import { inviteUrl } from '@/online/playerSession';
import type { PublicSeat, RoomPublicState } from '@/online/protocol';
import { useOnlineGame } from '@/online/useOnlineGame';
import { t } from '@/i18n/t';
import { presentSeatIdentity } from '@/ranking/aiOpponentPersona';
import { getRankByRating } from '@/ranking/rankService';
import { useRatingStore } from '@/ranking/ratingStore';
import type { RatedGameId } from '@/ranking/ratingTypes';
import { cn } from '@/utils/cn';

export function OnlineRoomPage() {
  const params = useParams();
  const code = (params.roomCode ?? params.code ?? '').toUpperCase();
  const navigate = useNavigate();
  const player = useRatingStore((state) => state.player);
  const ingestServerChange = useRatingStore((state) => state.ingestServerChange);
  const { connection, room, lastError } = useOnlineGame();
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [appearance] = useState(loadChessAppearance);
  const [selected, setSelected] = useState<Square | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(null);
  const [selectedPit, setSelectedPit] = useState<number | null>(null);
  const [coTuongSelected, setCoTuongSelected] = useState<string | null>(null);
  const [coGanhSelected, setCoGanhSelected] = useState<number | null>(null);
  const [displayFolk, setDisplayFolk] = useState<OAnQuanState | null>(null);
  const [highlight, setHighlight] = useState<{ pit: number; kind: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [rematchOffered, setRematchOffered] = useState(false);
  const ingested = useRef<string | null>(null);
  const animatedVersion = useRef(-1);
  const allowLeaveRef = useRef(false);
  const playing = room?.status === 'playing';
  const inActiveRoom = room?.status === 'playing' || room?.status === 'waiting';

  useEffect(() => {
    onlineGameService.rememberCode(code.toUpperCase());
    void onlineGameService.connect({ name: player.name, avatarId: player.avatarId }).then(() => {
      void onlineGameService.joinRoom(code);
    });
  }, [code, player.avatarId, player.name]);

  useEffect(() => {
    if (room?.result?.yourChange && room.status === 'ended') {
      const matchId = `online:${room.code}:${room.matchId ?? room.version}`;
      if (ingested.current !== matchId) {
        ingested.current = matchId;
        ingestServerChange(matchId, room.result.yourChange);
      }
    }
  }, [ingestServerChange, room]);

  useEffect(() => {
    if (room?.status === 'playing' || room?.status === 'waiting') {
      setRematchOffered(false);
    }
  }, [room?.matchId, room?.status]);


  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!playing || allowLeaveRef.current) return false;
    return currentLocation.pathname !== nextLocation.pathname;
  });

  useEffect(() => {
    if (blocker.state === 'blocked') {
      setConfirmLeave(true);
    }
  }, [blocker.state]);

  useEffect(() => {
    if (!inActiveRoom) return;

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!playing) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted || allowLeaveRef.current) return;
      onlineGameService.leaveOnUnload();
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [inActiveRoom, playing]);

  useEffect(() => {
    const folk = room?.oAnQuan;
    if (!folk) return;
    if (animatedVersion.current === room.version) {
      setDisplayFolk(folk.state);
      return;
    }
    if (animatedVersion.current < 0 || folk.lastEvents.length === 0) {
      animatedVersion.current = room.version;
      setDisplayFolk(folk.state);
      return;
    }
    let cancelled = false;
    void (async () => {
      setBusy(true);
      let frame = displayFolk ?? folk.state;
      for (const event of folk.lastEvents) {
        if (cancelled) return;
        if ('pit' in event) setHighlight({ pit: event.pit, kind: event.type });
        frame = applyVisualEvent(frame, event);
        setDisplayFolk(frame);
        await delay(eventDelay(event));
      }
      if (!cancelled) {
        setHighlight(null);
        setDisplayFolk(folk.state);
        animatedVersion.current = room.version;
        setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [room?.oAnQuan, room?.version]);

  const snapshot = useMemo(
    () => (room?.chess ? getSnapshotFromFen(room.chess.fen) : null),
    [room?.chess],
  );

  async function copy(kind: 'code' | 'link') {
    const roomCode = (room?.code ?? code).toUpperCase();
    const text = kind === 'code' ? roomCode : inviteUrl(roomCode, room?.game ?? 'chess');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      setCopied(null);
    }
  }

  const reconnecting = connection !== 'connected';
  const remainingDisconnectMs = useRemainingMs(room?.disconnectDeadline ?? null);
  const opponentDisconnected = Boolean(
    room?.seats.some((seat) => seat.playerId !== room.you?.playerId && !seat.isAi && !seat.connected),
  );

  const youSeat = room?.seats.find((seat) => seat.playerId === room.you?.playerId);
  const youReady = Boolean(youSeat?.ready);
  const opponentPresent = Boolean(room && room.seats.length >= 2);
  const awaitingReady = room?.status === 'waiting' && opponentPresent;
  const showResult = room?.status === 'ended' && !youReady && !rematchOffered;
  const awaitingRematch = room?.status === 'ended' && opponentPresent && youReady;

  const opponentLeftAfterGame = room?.status === 'ended' && !opponentPresent;
  const winnerSide = room?.result?.winnerSide ?? null;
  const onlineIsDraw = winnerSide === 'draw';
  const winnerSeat =
    room && winnerSide && winnerSide !== 'draw'
      ? room.seats.find((seat) => seat.side === winnerSide)
      : undefined;
  const onlineWinnerLabel =
    !room || onlineIsDraw
      ? null
      : winnerSeat
        ? seatDisplayName(winnerSeat, room, 'Người chiến thắng')
        : null;
  const onlineViewerResult =
    room?.result?.yourChange?.result ??
    (onlineIsDraw
      ? 'draw'
      : winnerSide && room?.you?.side === winnerSide
        ? 'win'
        : winnerSide
          ? 'loss'
          : null);
  const resultSoundKey =
    showResult && room
      ? `${room.code}:${room.matchId ?? room.version}:${onlineViewerResult ?? 'none'}`
      : null;

  useEffect(() => {
    if (!resultSoundKey || room?.game !== 'chess') return;
    if (onlineViewerResult === 'win') {
      const timer = window.setTimeout(() => playGameSound('victory'), 420);
      return () => window.clearTimeout(timer);
    }
    if (onlineViewerResult === 'loss') {
      const timer = window.setTimeout(() => playGameSound('defeat'), 420);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [onlineViewerResult, resultSoundKey, room?.game]);

  if (!room) {
    return (
      <div className="space-y-4">
        <ConnectionStatus status={connection} reconnecting={Boolean(code)} />
        <p className="text-sm text-stone-500">
          {lastError ?? (code ? 'Đang kết nối lại...' : 'Đang vào phòng...')}
        </p>
        <Button variant="secondary" onClick={() => navigate('/games')}>
          Về sảnh
        </Button>
      </div>
    );
  }

  const currentRoom = room;

  async function leaveRoom() {
    allowLeaveRef.current = true;
    setConfirmLeave(false);
    await onlineGameService.leave();
    if (blocker.state === 'blocked') {
      blocker.proceed();
      return;
    }
    navigate(currentRoom.mode === 'ranked' ? `/games/${currentRoom.game}` : lobbyPath(currentRoom));
  }

  function requestLeave() {
    if (currentRoom.status === 'playing') {
      setConfirmLeave(true);
      return;
    }
    void leaveRoom();
  }

  function cancelLeave() {
    setConfirmLeave(false);
    if (blocker.state === 'blocked') {
      blocker.reset();
    }
  }

  function rematch() {
    if (currentRoom.opponentType === 'ai' || currentRoom.seats.length < 2) {
      allowLeaveRef.current = true;
      void onlineGameService.leave();
      navigate(currentRoom.mode === 'ranked' ? `/games/${currentRoom.game}/ranked` : lobbyPath(currentRoom));
      return;
    }
    if (currentRoom.game === 'chess') {
      setRematchOffered(true);
      return;
    }
    void onlineGameService.setReady(true);
  }


  const chessFocusMobile = room.game === 'chess' && room.status === 'playing';

  return (
    <div className={cn('space-y-5', chessFocusMobile && 'max-lg:space-y-2')}>
      <div
        className={cn(
          'flex flex-wrap items-start justify-between gap-3',
          chessFocusMobile && 'max-lg:items-center max-lg:gap-2',
        )}
      >
        <div className={cn(chessFocusMobile && 'max-lg:min-w-0 max-lg:flex-1')}>
          <button
            type="button"
            onClick={requestLeave}
            className="text-sm font-medium text-brand hover:underline"
          >
            ← Sảnh online
          </button>
          <h1 className={cn('mt-1 font-display text-3xl', chessFocusMobile && 'max-lg:hidden')}>
            {onlineTitle(room.game)}
          </h1>
          <p
            className={cn(
              'mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-brand',
              chessFocusMobile && 'max-lg:hidden',
            )}
          >
            {room.mode === 'ranked' ? t('play.rankedBadge') : t('play.casualBadge')}
          </p>
          {room.mode === 'ranked' ? null : (
            <p className={cn('mt-1 font-mono text-lg tracking-[0.18em]', chessFocusMobile && 'max-lg:hidden')}>
              {room.code}
            </p>
          )}
        </div>
        <div className={cn('flex flex-wrap items-center gap-2', chessFocusMobile && 'max-lg:shrink-0')}>
          <ConnectionStatus status={connection} reconnecting={reconnecting} />
          {room.mode === 'ranked' || chessFocusMobile ? null : (
            <>
              <Button variant="secondary" onClick={() => void copy('code')}>
                {copied === 'code' ? 'Đã chép mã' : 'Sao chép mã'}
              </Button>
              <Button variant="secondary" onClick={() => void copy('link')}>
                {copied === 'link' ? 'Đã chép link' : 'Sao chép link mời'}
              </Button>
            </>
          )}
        </div>
      </div>

      {lastError ? (
        <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-100">
          {lastError}
        </p>
      ) : null}

      {room.waiting ? (
        <p className="rounded-2xl bg-brand/10 px-4 py-3 text-sm text-stone-700 dark:text-stone-200">
          Đang chờ đối thủ. Gửi mã <strong>{room.code}</strong> hoặc đường dẫn mời. Ván chỉ bắt đầu khi cả hai sẵn sàng.
        </p>
      ) : null}

      {awaitingReady && room.game !== 'chess' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-brand/10 px-4 py-3 text-sm text-stone-700 dark:text-stone-200">
          <Button disabled={youReady} onClick={() => void onlineGameService.setReady(true)}>
            {youReady ? 'Đã sẵn sàng — chờ đối thủ' : 'Sẵn sàng'}
          </Button>
        </div>
      ) : null}


      {awaitingRematch && room.game !== 'chess' ? (
        <p className="rounded-2xl bg-brand/10 px-4 py-3 text-sm text-stone-700 dark:text-stone-200">
          Bạn đã sẵn sàng đấu lại. Đang chờ đối thủ xác nhận.
        </p>
      ) : null}


      {opponentLeftAfterGame ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          Đối thủ đã rời phòng. Bạn có thể rời phòng hoặc tạo ván mới từ sảnh.
        </p>
      ) : null}

      {reconnecting ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          Đang kết nối lại... Ván đang chơi được giữ nguyên, không tạo ván mới.
        </p>
      ) : null}

      {opponentDisconnected && room.status === 'playing' && remainingDisconnectMs != null ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          Đối thủ mất kết nối. Còn {formatCountdown(remainingDisconnectMs)} để họ vào lại — hết thời gian sẽ bị xử
          thua.
        </p>
      ) : null}

      <div className={cn('grid gap-4 sm:grid-cols-2', chessFocusMobile && 'max-lg:hidden')}>
        {room.seats.map((seat) => (
          <SeatCard key={seat.playerId} seat={seat} you={room.you?.playerId === seat.playerId} room={room} />
        ))}
        {room.seats.length < 2 ? (
          <div className="rounded-2xl px-4 py-3 text-sm text-stone-500 ring-1 ring-dashed ring-stone-300">
            Chỗ trống — chờ người chơi thứ hai
          </div>
        ) : null}
      </div>

      {room.game === 'chess' && snapshot && room.chess ? (
        <OnlineChess
          room={room}
          snapshot={snapshot}
          appearance={appearance}
          selected={selected}
          setSelected={setSelected}
          pendingPromotion={pendingPromotion}
          setPendingPromotion={setPendingPromotion}
          rematchOffered={rematchOffered}
        />
      ) : null}


      {room.game === 'o-an-quan' && room.oAnQuan ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
          <OAnQuanBoard
            pits={(displayFolk ?? room.oAnQuan.state).pits}
            currentPlayer={(displayFolk ?? room.oAnQuan.state).currentPlayer}
            selectedPit={selectedPit}
            validPits={
              busy ||
              room.status !== 'playing' ||
              typeof room.you?.side !== 'number' ||
              room.you.side !== room.oAnQuan.state.currentPlayer
                ? []
                : getValidPits(room.oAnQuan.state, room.you.side)
            }
            highlight={highlight}
            disabled={busy || room.status !== 'playing' || room.you?.side !== room.oAnQuan.state.currentPlayer}
            playerNames={[
              seatDisplayName(room.seats.find((seat) => seat.side === 0), room, 'Người chơi 1'),
              seatDisplayName(room.seats.find((seat) => seat.side === 1), room, 'Người chơi 2'),
            ]}
            onSelectPit={(index) => setSelectedPit((current) => (current === index ? null : index))}
            onChooseDirection={(screen) => {
              if (selectedPit === null || !room.you || typeof room.you.side !== 'number') return;
              const direction = screenDirectionToEngine(selectedPit, screen);
              setSelectedPit(null);
              void onlineGameService.oAnQuanMove({ pit: selectedPit, direction, version: room.version });
            }}
          />
          <aside className="space-y-3">
            <p className="rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
              {room.status === 'ended'
                ? resultLabel(room.oAnQuan.state)
                : busy
                  ? 'Đang rải quân...'
                  : `Lượt ${room.oAnQuan.state.currentPlayer === 0 ? 'Người chơi 1' : 'Người chơi 2'}`}
            </p>
            <p className="text-xs text-stone-500">
              Điểm: {scoreOf(room.oAnQuan.state.captured[0])} — {scoreOf(room.oAnQuan.state.captured[1])}
            </p>
          </aside>
        </div>
      ) : null}

      {room.game === 'co-tuong' && room.coTuong ? (
        <OnlineCoTuong room={room} selected={coTuongSelected} setSelected={setCoTuongSelected} />
      ) : null}

      {room.game === 'co-ganh' && room.coGanh ? (
        <OnlineCoGanh room={room} selected={coGanhSelected} setSelected={setCoGanhSelected} />
      ) : null}

      {room.game === 'caro' && room.caro ? (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
          <CaroBoard
            cells={room.caro.cells}
            size={room.caro.size}
            turn={room.caro.turn}
            lastIndex={room.caro.lastIndex}
            winningLine={room.caro.winningLine}
            disabled={room.status !== 'playing' || room.waiting || room.you?.side !== room.caro.turn}
            onPlace={(index) => {
              if (room.you?.side !== room.caro?.turn) return;
              void onlineGameService.caroMove({ index, version: room.version });
            }}
          />
          <aside className="space-y-3">
            <p className="rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
              {room.status === 'ended' ? (room.result?.reason ?? caroResult(room.caro.winner)) : `Lượt ${room.caro.turn === 'x' ? 'X' : 'O'}`}
            </p>
            <ol className="max-h-64 space-y-1 overflow-y-auto text-sm text-stone-600 dark:text-stone-300">
              {room.caro.history.map((move, index) => (
                <li key={`${move}-${index}`}>
                  {index + 1}. {move}
                </li>
              ))}
            </ol>
          </aside>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {room.status === 'playing' ? (
          <Button variant="danger" onClick={() => void onlineGameService.resign()}>
            Đầu hàng
          </Button>
        ) : null}
        {showResult ? null : (
          <Button variant="secondary" onClick={requestLeave}>
            Rời phòng
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmLeave}
        title="Rời phòng?"
        message="Ván đang diễn ra. Nếu rời phòng bây giờ bạn sẽ bị xử thua ngay và đối thủ được xử thắng."
        confirmLabel="Rời phòng"
        cancelLabel="Ở lại"
        onConfirm={() => void leaveRoom()}
        onCancel={cancelLeave}
      />

      <RatingChangeModal
        open={showResult}
        title={room.result?.reason ?? 'Ván đã kết thúc'}
        message={
          room.result?.rated
            ? 'Elo được máy chủ cập nhật.'
            : room.mode === 'ranked'
              ? 'Ván xếp hạng này không đủ điều kiện thay đổi Elo.'
              : 'Ván Casual không tính Elo.'
        }
        change={room.result?.yourChange ?? null}
        winnerLabel={onlineWinnerLabel}
        isDraw={onlineIsDraw}
        viewerResult={onlineViewerResult}
        authoritative={Boolean(room.result?.rated)}
        opponentType={room.result?.opponentType ?? room.opponentType}
        aiDifficultyLabel={room.result?.aiDifficultyLabel ?? room.aiDifficultyLabel}
        unratedNote={
          room.result?.rated
            ? undefined
            : room.mode === 'ranked'
              ? 'Kết quả chưa được ghi nhận là ván xếp hạng hợp lệ.'
              : 'Casual không cộng hoặc trừ Elo.'
        }
        closeLabel="Rời phòng"
        playAgainLabel="Đấu lại"
        onPlayAgain={rematch}
        onClose={() => void leaveRoom()}
      />
    </div>
  );
}

function lobbyPath(room: Pick<RoomPublicState, 'game'>): string {
  return `/games/${room.game}/online`;
}

function onlineTitle(game: RoomPublicState['game']): string {
  if (game === 'chess') return 'Cờ vua online';
  if (game === 'caro') return 'Caro online';
  if (game === 'co-tuong') return 'Cờ tướng online';
  if (game === 'co-ganh') return 'Cờ Gánh online';
  return 'Ô ăn quan online';
}

function caroResult(winner: CaroWinner): string {
  if (winner === 'x') return 'X thắng';
  if (winner === 'o') return 'O thắng';
  if (winner === 'draw') return 'Hòa — bàn đã kín';
  return 'Ván đã kết thúc';
}

function ratingGameId(game: RoomPublicState['game']): RatedGameId {
  if (game === 'o-an-quan') return 'o-an-quan';
  if (game === 'caro') return 'caro';
  if (game === 'co-tuong') return 'co-tuong';
  if (game === 'co-ganh') return 'co-ganh';
  return 'chess';
}

function seatDisplayName(
  seat: PublicSeat | undefined,
  room: Pick<RoomPublicState, 'aiDifficulty'>,
  fallback: string,
): string {
  return seat ? presentSeatIdentity(seat, room.aiDifficulty).name : fallback;
}

function SeatCard({ seat, you, room }: { seat: PublicSeat; you: boolean; room: RoomPublicState }) {
  const localRating = useRatingStore((state) => state.ratings[ratingGameId(room.game)].rating);
  const identity = presentSeatIdentity(seat, room.aiDifficulty);
  const rating = seat.rating ?? (you ? localRating : room.opponentRating) ?? null;
  const rank = rating == null ? null : getRankByRating(rating);
  const sideLabel =
    room.game === 'chess'
      ? seat.side === 'w'
        ? 'Trắng'
        : 'Đen'
      : room.game === 'co-tuong'
        ? seat.side === 'r'
          ? 'Đỏ'
          : 'Đen'
        : room.game === 'co-ganh'
          ? seat.side === 'red'
            ? 'Đỏ'
            : 'Xanh'
          : room.game === 'caro'
            ? seat.side === 'x'
              ? 'Quân X'
              : 'Quân O'
            : seat.side === 0
              ? 'Hàng dưới'
              : 'Hàng trên';
  const turn =
    room.game === 'chess'
      ? room.chess?.turn === seat.side
      : room.game === 'co-tuong'
        ? room.coTuong?.turn === seat.side
        : room.game === 'co-ganh'
          ? room.coGanh?.turn === seat.side
          : room.game === 'caro'
            ? room.caro?.turn === seat.side
            : room.oAnQuan?.state.currentPlayer === seat.side;
  const disconnected = !seat.isAi && room.opponentType !== 'ai' && !seat.connected;
  const deadline =
    typeof seat.disconnectDeadline === 'number'
      ? seat.disconnectDeadline
      : seat.disconnectDeadline
        ? Date.parse(String(seat.disconnectDeadline))
        : null;
  const remaining = useRemainingMs(deadline != null && Number.isFinite(deadline) ? deadline : null);
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-2xl px-3 py-3 ring-1',
        turn && room.status === 'playing' ? 'ring-brand bg-brand/10' : 'ring-stone-200 dark:ring-stone-700',
      )}
    >
      <PlayerAvatar avatarId={identity.avatarId} name={identity.name} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">
          {identity.name}
          {you ? ' (Bạn)' : ''}
        </p>
        <p className="truncate text-xs text-stone-500">
          {rank ? `Cấp ${rank.level} · ${rank.name}` : sideLabel}
          {disconnected ? ` · Mất kết nối${remaining != null ? ` (${formatCountdown(remaining)})` : ''}` : ''}
          {seat.ready && room.status !== 'playing' ? ' · Sẵn sàng' : ''}
        </p>
      </div>
      {seat.ready && room.status !== 'playing' ? (
        <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-800 dark:bg-teal-950/60 dark:text-teal-100">
          Sẵn sàng
        </span>
      ) : null}
      {rank ? <RankBadge rank={rank} size="sm" /> : null}
    </div>
  );
}

function OnlineChess({
  room,
  snapshot,
  appearance,
  selected,
  setSelected,
  pendingPromotion,
  setPendingPromotion,
  rematchOffered,
}: {
  room: RoomPublicState;
  snapshot: ReturnType<typeof getSnapshotFromFen>;
  appearance: ReturnType<typeof loadChessAppearance>;
  selected: Square | null;
  setSelected: (square: Square | null) => void;
  pendingPromotion: { from: Square; to: Square } | null;
  setPendingPromotion: (value: { from: Square; to: Square } | null) => void;
  rematchOffered: boolean;
}) {
  const history = room.chess?.history ?? [];
  const lastSan = history[history.length - 1] ?? '';
  const checkPulse = useMoveFeedback(
    history.length,
    lastSan.includes('x'),
    snapshot.inCheck,
    snapshot.status === 'checkmate',
  );

  const review = useChessMoveReview(history.length);
  const canUndo = review.ply > 0;
  const canRedo = review.reviewing;
  const viewSnapshot = review.reviewing ? replayToPly(history, review.ply) : snapshot;
  const viewLastMove = review.reviewing ? lastMoveSquares(history, review.ply) : (room.chess?.lastMove ?? null);
  const yourSide = room.you?.side === 'w' || room.you?.side === 'b' ? room.you.side : null;
  const myTurn = room.status === 'playing' && snapshot.turn === yourSide && !review.reviewing;
  const legalTargets = selected && myTurn ? getLegalMoves(room.chess!.fen, selected).map((move) => move.to) : [];
  const flipped = yourSide === 'b';
  const king = viewSnapshot.inCheck
    ? viewSnapshot.board.flat().find((cell) => cell.piece?.type === 'k' && cell.piece.color === viewSnapshot.turn)?.square ??
      null
    : null;


  function handleSquareClick(square: Square) {
    if (review.reviewing) {
      review.goLast();
      return;
    }
    if (!myTurn || !room.chess || !yourSide) return;
    const piece = snapshot.board.flat().find((cell) => cell.square === square)?.piece;
    if (selected && legalTargets.includes(square)) {
      if (needsPromotion(room.chess.fen, selected, square)) {
        setPendingPromotion({ from: selected, to: square });
        return;
      }
      void onlineGameService.chessMove({ from: selected, to: square, version: room.version });
      setSelected(null);
      return;
    }
    if (piece?.color === yourSide) setSelected(square);
    else setSelected(null);
  }

  const whiteSeat = room.seats.find((seat) => seat.side === 'w');
  const blackSeat = room.seats.find((seat) => seat.side === 'b');
  const clocks = room.chess?.clocks;
  const youReady = Boolean(room.seats.find((seat) => seat.playerId === room.you?.playerId)?.ready);
  const showReadyOverlay =
    room.seats.length >= 2 &&
    (room.status === 'waiting' || (room.status === 'ended' && (rematchOffered || youReady)));

  const focusPlaying = room.status === 'playing';

  return (
    <div
      className={cn(
        'chess-play chess-focus-mobile grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_14.5rem]',
        focusPlaying && 'max-lg:-mx-4 max-lg:gap-2',
      )}
    >
      <div className="chess-stage space-y-1.5 sm:space-y-2.5">
        {clocks ? (
          <ChessClockCard
            name={flipped ? seatDisplayName(whiteSeat, room, 'Trắng') : seatDisplayName(blackSeat, room, 'Đen')}
            color={flipped ? 'w' : 'b'}
            active={snapshot.turn === (flipped ? 'w' : 'b') && room.status === 'playing'}
            gameMs={flipped ? clocks.w : clocks.b}
            moveMs={0}
            showGame
            showMove={false}
            compact
            showName="lg"
          />
        ) : null}
        <div className="relative">
          <ChessBoard
            board={viewSnapshot.board}
            flipped={flipped}
            selected={review.reviewing || showReadyOverlay ? null : selected}
            legalTargets={showReadyOverlay ? [] : legalTargets}
            lastMove={viewLastMove}
            checkedKing={king}
            checkPulse={checkPulse}
            disabled={!myTurn || showReadyOverlay}
            boardTheme={appearance.boardTheme}
            pieceSet={appearance.pieceSet}
            onSquareClick={handleSquareClick}
          />
          {showReadyOverlay ? (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-0 py-4">
              <div className="pointer-events-auto flex w-full flex-col items-center gap-3 bg-paper/95 px-6 py-5 text-center shadow-[0_12px_40px_rgba(28,20,12,0.28)] ring-1 ring-stone-300/80 dark:bg-[#1c1814]/95 dark:ring-[#5c5348]">
                <p className="text-sm leading-5 text-stone-600 dark:text-[#cbbda8]">
                  {youReady
                    ? room.status === 'ended'
                      ? 'Đã sẵn sàng đấu lại — chờ đối thủ'
                      : 'Đã sẵn sàng — chờ đối thủ'
                    : room.status === 'ended'
                      ? 'Bấm Sẵn sàng để đấu lại'
                      : 'Cả hai bấm Sẵn sàng để bắt đầu'}
                </p>
                <Button disabled={youReady} onClick={() => void onlineGameService.setReady(true)}>
                  {youReady ? 'Đã sẵn sàng' : 'Sẵn sàng'}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 px-1 pt-1 lg:hidden">
          <HistoryButton label="Hoàn tác" disabled={!canUndo} onClick={review.goPrev}>
            <UndoIcon />
          </HistoryButton>
          <HistoryButton label="Làm lại" disabled={!canRedo} onClick={review.goNext}>
            <RedoIcon />
          </HistoryButton>
        </div>
        {clocks ? (
          <ChessClockCard
            name={flipped ? seatDisplayName(blackSeat, room, 'Đen') : seatDisplayName(whiteSeat, room, 'Trắng')}
            color={flipped ? 'b' : 'w'}
            active={snapshot.turn === (flipped ? 'b' : 'w') && room.status === 'playing'}
            gameMs={flipped ? clocks.b : clocks.w}
            moveMs={0}
            showGame
            showMove={false}
            compact
            showName="lg"
          />
        ) : (
          <p className="hidden text-center text-xs text-stone-500 lg:block">
            Ván không giới hạn thời gian — đồng hồ không chạy.
          </p>
        )}
        {review.reviewing ? (
          <p className="text-center text-sm text-stone-500">
            Đang xem lại ván.{' '}
            <button type="button" className="font-medium text-brand hover:underline" onClick={review.goLast}>
              Tiếp tục chơi
            </button>
          </p>
        ) : null}
      </div>

      <div className="space-y-3 max-lg:px-4">
        <details className="cheslax-panel rounded-2xl lg:hidden">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">Lịch sử nước đi</summary>
          <div className="px-3 pb-3">
            <ChessMoveList moves={history} ply={review.ply} onPlyChange={review.setPly} framed={false} />
          </div>
        </details>
        <div className="hidden space-y-3 lg:block">
          <ChessMoveList moves={history} ply={review.ply} onPlyChange={review.setPly} />
          <div className="flex items-center justify-center gap-2">
            <HistoryButton label="Hoàn tác" disabled={!canUndo} onClick={review.goPrev}>
              <UndoIcon />
            </HistoryButton>
            <HistoryButton label="Làm lại" disabled={!canRedo} onClick={review.goNext}>
              <RedoIcon />
            </HistoryButton>
          </div>
        </div>
      </div>
      <PromotionDialog
        open={Boolean(pendingPromotion)}
        color={snapshot.turn}
        pieceSet={appearance.pieceSet}
        onSelect={(piece: PieceSymbol) => {
          if (!pendingPromotion) return;
          void onlineGameService.chessMove({
            from: pendingPromotion.from,
            to: pendingPromotion.to,
            promotion: piece === 'q' || piece === 'r' || piece === 'b' || piece === 'n' ? piece : 'q',
            version: room.version,
          });
          setPendingPromotion(null);
          setSelected(null);
        }}
        onCancel={() => setPendingPromotion(null)}
      />
    </div>
  );
}

function OnlineCoTuong({
  room,
  selected,
  setSelected,
}: {
  room: RoomPublicState;
  selected: string | null;
  setSelected: (square: string | null) => void;
}) {
  const xq = room.coTuong!;
  const parsed = parseFen(xq.fen);
  const state: CoTuongState = {
    squares: parsed.squares,
    turn: xq.turn,
    history: xq.history,
    keys: [],
    lastFrom: xq.lastMove?.from ?? null,
    lastTo: xq.lastMove?.to ?? null,
  };
  const yourSide = room.you?.side;
  const myTurn = room.status === 'playing' && !room.waiting && yourSide === xq.turn;
  const lastNotation = xq.history[xq.history.length - 1] ?? '';
  const checkPulse = useMoveFeedback(
    xq.history.length,
    lastNotation.includes('x'),
    xq.inCheck,
    xq.status === 'checkmate',
  );


  const legal = selected && myTurn ? legalMovesFrom(state, selected).map((move) => move.to) : [];

  function onSelect(square: string) {
    if (!myTurn) return;
    if (selected && legal.includes(square)) {
      void onlineGameService.coTuongMove({ from: selected, to: square, version: room.version });
      setSelected(null);
      return;
    }
    const piece = pieceAt(state.squares, square);
    if (piece && sideOf(piece) === xq.turn) {
      setSelected(selected === square ? null : square);
      return;
    }
    setSelected(null);
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_14.5rem]">
      <CoTuongBoard
        state={state}
        selected={selected}
        legal={legal}
        flipped={yourSide === 'b'}
        disabled={!myTurn}
        checkPulse={checkPulse}
        onSelect={onSelect}
      />
      <aside className="space-y-3">
        <p className="rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
          {room.status === 'ended' ? (room.result?.reason ?? coTuongResultLabel(state)) : coTuongResultLabel(state)}
        </p>
        <ChessMoveList moves={xq.history} />
      </aside>
    </div>
  );
}

function OnlineCoGanh({
  room,
  selected,
  setSelected,
}: {
  room: RoomPublicState;
  selected: number | null;
  setSelected: (index: number | null) => void;
}) {
  const publicState = room.coGanh!;
  const state: CoGanhState = {
    cells: publicState.cells,
    turn: publicState.turn,
    status: publicState.status,
    winner: publicState.winner,
    lastFrom: publicState.lastFrom,
    lastTo: publicState.lastTo,
    ganh: publicState.ganh,
    vay: publicState.vay,
    history: publicState.history,
  };
  const yourSide = room.you?.side as CoGanhSide | undefined;
  const myTurn = room.status === 'playing' && !room.waiting && yourSide === state.turn;
  const legal = selected != null && myTurn ? getCoGanhLegalMoves(state, selected).map((move) => move.to) : [];
  const mine = state.turn === 'red' ? CO_GANH_RED : CO_GANH_BLUE;

  function onSelect(index: number) {
    if (!myTurn) return;
    if (selected != null && legal.includes(index)) {
      void onlineGameService.coGanhMove({ from: selected, to: index, version: room.version });
      setSelected(null);
      return;
    }
    if (state.cells[index] === mine) {
      setSelected(selected === index ? null : index);
      return;
    }
    setSelected(null);
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_14.5rem]">
      <CoGanhBoard
        state={state}
        selected={selected}
        legal={legal}
        flipped={yourSide === 'blue'}
        disabled={!myTurn}
        onSelect={onSelect}
      />
      <aside className="space-y-3">
        <p className="rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-stone-200 dark:bg-stone-900 dark:ring-stone-700">
          {room.status === 'ended' ? (room.result?.reason ?? coGanhResultLabel(state)) : coGanhResultLabel(state)}
        </p>
        <ChessMoveList moves={state.history} />
      </aside>
    </div>
  );
}

function HistoryButton({
  label,
  disabled,
  onClick,
  children,
  className,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-12 w-12 items-center justify-center rounded-2xl ring-1 ring-stone-300 transition',
        'text-ink hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        'disabled:cursor-not-allowed disabled:opacity-45',
        'dark:text-[#f3ece3] dark:ring-[#6b6156] dark:hover:bg-white/10',
        className,
      )}
    >
      {children}
    </button>
  );
}

function useRemainingMs(deadline: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline == null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [deadline]);
  if (deadline == null) return null;
  return Math.max(0, deadline - now);
}

function formatCountdown(ms: number | null): string {
  const total = Math.max(0, Math.ceil((ms ?? 0) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}
