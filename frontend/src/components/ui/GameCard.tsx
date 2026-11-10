import { Link } from 'react-router-dom';
import { GameArt } from '@/components/games/GameArt';
import { GAME_CATEGORIES, GAME_STATUS, isOfflineOnlyGame, type GameInfo } from '@/games/catalog';
import { t } from '@/i18n/t';
import { Button } from './Button';

interface GameCardProps {
  game: GameInfo;
}

export function GameCard({ game }: GameCardProps) {
  const path = game.path;
  const available = game.status === GAME_STATUS.available && path !== null;

  return (
    <article className="glass-card group flex h-full flex-col overflow-hidden rounded-3xl">
      <h3 className="sr-only">{game.name}</h3>
      <div className="relative aspect-[16/10] overflow-hidden bg-stone-100/40 dark:bg-stone-800/40">
        <GameArt gameId={game.id} className="transition duration-300 group-hover:scale-[1.03]" />
        {game.status === GAME_STATUS.comingSoon ? (
          <span className="absolute right-3 top-3 rounded-full bg-stone-900/80 px-3 py-1 text-xs font-medium text-white">
            {t('games.comingSoon')}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex flex-wrap items-center gap-2">
          {game.categories.map((category) => (
            <span
              key={category}
              className="rounded-full bg-white/45 px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-stone-700 ring-1 ring-white/50 dark:bg-white/10 dark:text-stone-200 dark:ring-white/10"
            >
              {GAME_CATEGORIES[category]}
            </span>
          ))}
          <span className="text-xs font-medium text-stone-600 dark:text-stone-300">{game.players}</span>
        </div>
        <div className="mt-3 space-y-2">
          {available && path ? (
            isOfflineOnlyGame(game.id) ? (
              <Link
                to={path}
                className="inline-flex w-full items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white transition hover:bg-brand-dark"
              >
                {t('games.playNow')}
              </Link>
            ) : (
              <>
                <Link
                  to={path}
                  className="inline-flex w-full items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white transition hover:bg-brand-dark"
                >
                  {game.id === 'chess' || game.id === 'caro' || game.id === 'co-tuong' || game.id === 'co-ganh'
                    ? t('games.vsAi')
                    : t('games.local')}
                </Link>
                <Link
                  to={`/games/${game.id}/online`}
                  className="inline-flex w-full items-center justify-center rounded-xl bg-white px-4 py-2.5 text-sm font-medium ring-1 ring-stone-300 transition hover:bg-stone-50 dark:bg-stone-800 dark:ring-stone-600"
                >
                  {t('games.chooseMode')}
                </Link>
              </>
            )
          ) : (
            <Button className="w-full" disabled>
              {t('games.notOpen')}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
