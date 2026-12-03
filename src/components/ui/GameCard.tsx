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
      <div className="relative aspect-[16/10] overflow-hidden bg-stone-100/40 dark:bg-stone-800/40">
        <GameArt gameId={game.id} className="motion-safe:transition motion-safe:duration-300 motion-safe:group-hover:scale-[1.03]" />
        {game.status === GAME_STATUS.comingSoon ? (
          <span className="absolute right-3 top-3 rounded-full bg-stone-900/80 px-3 py-1 text-xs font-medium text-white">
            {t('games.comingSoon')}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap gap-2">
          {game.categories.map((category) => (
            <span
              key={category}
              className="rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-stone-600 dark:bg-stone-800 dark:text-stone-300"
            >
              {GAME_CATEGORIES[category]}
            </span>
          ))}
        </div>
        <h3 className="mt-3 font-display text-2xl text-ink dark:text-paper">{game.name}</h3>
        <p className="mt-1 text-sm text-stone-500">{game.tagline}</p>
        <p className="mt-3 flex-1 text-sm leading-6 text-stone-600 dark:text-stone-300">{game.description}</p>
        <p className="mt-3 text-xs font-medium text-stone-500">{game.players}</p>
        <div className="mt-4 space-y-2">
          {available && path ? (
            <>
              <Link
                to={path}
                className="inline-flex w-full items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white transition hover:bg-brand-dark"
              >
                {t('games.playNow')}
              </Link>
              {!isOfflineOnlyGame(game.id) ? (
                <Link
                  to={`/games/${game.id}/online`}
                  className="inline-flex w-full items-center justify-center rounded-xl bg-white px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-stone-300 transition hover:bg-stone-50 dark:bg-stone-800 dark:text-paper dark:ring-stone-600"
                >
                  {t('games.playRemote')}
                </Link>
              ) : null}
            </>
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
