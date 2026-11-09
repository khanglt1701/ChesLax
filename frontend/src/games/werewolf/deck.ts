import {
  ROLE_CATALOG,
  clampPlayerCount,
  getRole,
  totalCards,
  type RoleCounts,
  type RoleId,
} from './roles';

export function secureRandom(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buffer = new Uint32Array(1);
    crypto.getRandomValues(buffer);
    return (buffer[0] ?? 0) / (0xffffffff + 1);
  }
  return Math.random();
}

/** Fisher–Yates with an injectable RNG (tests pass a fixed source). */
export function shuffle<T>(items: T[], random: () => number = secureRandom): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.min(index, Math.floor(random() * (index + 1)));
    const current = copy[index];
    copy[index] = copy[swap] as T;
    copy[swap] = current as T;
  }
  return copy;
}

export function buildDeck(counts: RoleCounts): RoleId[] {
  const deck: RoleId[] = [];
  for (const role of ROLE_CATALOG) {
    const amount = Math.max(0, Math.floor(counts[role.id] ?? 0));
    for (let i = 0; i < amount; i += 1) deck.push(role.id);
  }
  return deck;
}

export function dealDeck(counts: RoleCounts, playerCount: number, random: () => number = secureRandom): RoleId[] {
  const players = clampPlayerCount(playerCount);
  const total = totalCards(counts);
  if (players < 1) throw new Error('Cần chọn số người chơi.');
  if (total !== players) {
    throw new Error(`Tổng số bài (${total}) phải bằng số người chơi (${players}).`);
  }
  if (total === 0) throw new Error('Cần chọn ít nhất một lá bài.');
  return shuffle(buildDeck(counts), random);
}

export function canStart(counts: RoleCounts, playerCount: number): { ok: boolean; message: string | null } {
  const players = Math.floor(playerCount);
  if (!Number.isFinite(players) || players < 1) {
    return { ok: false, message: 'Cần chọn số người chơi.' };
  }
  if (players < 4) {
    return { ok: false, message: 'Cần ít nhất 4 người chơi.' };
  }
  if (players > 18) {
    return { ok: false, message: 'Tối đa 18 người chơi.' };
  }
  for (const role of ROLE_CATALOG) {
    const amount = counts[role.id] ?? 0;
    if (amount < 0) return { ok: false, message: 'Số lượng bài không được âm.' };
    if (amount > players) return { ok: false, message: 'Số lượng một vai trò không được vượt quá số người chơi.' };
  }
  const total = totalCards(counts);
  if (total !== players) {
    const delta = players - total;
    return {
      ok: false,
      message: delta > 0 ? `Còn thiếu ${delta} lá bài.` : `Đang thừa ${Math.abs(delta)} lá bài.`,
    };
  }
  return { ok: true, message: null };
}

export function setRoleCount(counts: RoleCounts, roleId: RoleId, value: number, playerCount: number): RoleCounts {
  const next = Math.max(0, Math.min(playerCount, Math.floor(value)));
  return { ...counts, [roleId]: next };
}

export function roleSummary(deck: RoleId[]): string {
  return deck.map((id) => getRole(id).name).join(', ');
}
