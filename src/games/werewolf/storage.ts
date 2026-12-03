import { storageKey } from '@/utils/storage';
import { DEFAULT_PLAYER_COUNT, ROLE_CATALOG, defaultCounts, type RoleCounts, type RoleId } from './roles';

const KEY = storageKey('werewolf_session');

export type Phase = 'setup' | 'deal' | 'done';

export interface OfflineSession {
  phase: Phase;
  playerCount: number;
  counts: RoleCounts;
  /** Shuffled deck for the active round. Null while still configuring. */
  deck: RoleId[] | null;
  /** Index of the next undrawn card (also = cards already taken). */
  index: number;
  /** Whether the current card face is showing. Cleared on reload. */
  revealed: boolean;
}

export function emptySession(): OfflineSession {
  return {
    phase: 'setup',
    playerCount: DEFAULT_PLAYER_COUNT,
    counts: defaultCounts(),
    deck: null,
    index: 0,
    revealed: false,
  };
}

function sanitizeCounts(raw: unknown): RoleCounts {
  const base = defaultCounts();
  if (!raw || typeof raw !== 'object') return base;
  const source = raw as Partial<Record<RoleId, unknown>>;
  const next = { ...base };
  for (const role of ROLE_CATALOG) {
    const value = source[role.id];
    next[role.id] = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  }
  return next;
}

function sanitizeDeck(raw: unknown): RoleId[] | null {
  if (!Array.isArray(raw)) return null;
  const ids = new Set(ROLE_CATALOG.map((role) => role.id));
  const deck = raw.filter((item): item is RoleId => typeof item === 'string' && ids.has(item as RoleId));
  // Drop stale sessions that still reference removed / unavailable roles.
  if (deck.length === 0 || deck.length !== raw.length) return null;
  return deck;
}

export function loadSession(): OfflineSession {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return emptySession();
    const parsed = JSON.parse(raw) as Partial<OfflineSession>;
    const base = emptySession();
    const phase = parsed.phase === 'deal' || parsed.phase === 'done' || parsed.phase === 'setup' ? parsed.phase : 'setup';
    const deck = sanitizeDeck(parsed.deck);
    const index = Math.max(0, Math.floor(parsed.index ?? 0));
    return {
      ...base,
      ...parsed,
      phase: deck ? phase : 'setup',
      playerCount:
        typeof parsed.playerCount === 'number' && Number.isFinite(parsed.playerCount)
          ? Math.max(1, Math.floor(parsed.playerCount))
          : base.playerCount,
      counts: sanitizeCounts(parsed.counts),
      deck,
      index: deck ? Math.min(index, deck.length) : 0,
      // Never restore a face-up card after refresh — avoids leaking a role.
      revealed: false,
    };
  } catch {
    return emptySession();
  }
}

export function saveSession(session: OfflineSession): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // Private mode / quota — ignore; game still works in-memory.
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
