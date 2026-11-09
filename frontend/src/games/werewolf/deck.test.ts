import { describe, expect, it } from 'vitest';
import { buildDeck, canStart, dealDeck, setRoleCount, shuffle } from './deck';
import { defaultCounts, emptyCounts, totalCards } from './roles';

const steady = () => 0.999;

describe('bộ bài Ma Sói', () => {
  it('tạo đúng số lá theo cấu hình mặc định 8 người', () => {
    const counts = defaultCounts();
    expect(totalCards(counts)).toBe(8);
    const deck = buildDeck(counts);
    expect(deck).toHaveLength(8);
    expect(deck.filter((id) => id === 'werewolf')).toHaveLength(2);
    expect(deck.filter((id) => id === 'villager')).toHaveLength(3);
    expect(deck.filter((id) => id === 'seer')).toHaveLength(1);
  });

  it('xáo bài Fisher-Yates với RNG cố định', () => {
    const shuffled = shuffle(['a', 'b', 'c', 'd'], () => 0);
    expect(shuffled).toEqual(['b', 'c', 'd', 'a']);
    expect(new Set(shuffled)).toEqual(new Set(['a', 'b', 'c', 'd']));
  });

  it('dealDeck chỉ cho phép khi tổng khớp số người', () => {
    expect(() => dealDeck(defaultCounts(), 7, steady)).toThrow(/bằng số người chơi/);
    const deck = dealDeck(defaultCounts(), 8, steady);
    expect(deck).toHaveLength(8);
  });

  it('canStart báo thiếu hoặc thừa lá', () => {
    expect(canStart(defaultCounts(), 8).ok).toBe(true);
    expect(canStart(defaultCounts(), 9).ok).toBe(false);
    expect(canStart(defaultCounts(), 9).message).toMatch(/thiếu/);
    expect(canStart(emptyCounts(), 4).ok).toBe(false);
    expect(canStart(defaultCounts(), 3).ok).toBe(false);
  });

  it('không cho số lượng vai trò âm hoặc vượt số người', () => {
    const counts = setRoleCount(defaultCounts(), 'werewolf', -2, 8);
    expect(counts.werewolf).toBe(0);
    const capped = setRoleCount(defaultCounts(), 'villager', 99, 8);
    expect(capped.villager).toBe(8);
  });
});
