import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PieceSymbol } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { kiwenPieceSrc } from './ChessPiece';
import { getLegalMoves, getSnapshotFromFen } from './chessService';

const TYPES: PieceSymbol[] = ['k', 'q', 'r', 'b', 'n', 'p'];

describe('Kiwen-Suwi piece files', () => {
  it('maps each side and piece to its own local svg', () => {
    const paths = new Set<string>();
    for (const color of ['w', 'b'] as const) {
      for (const type of TYPES) {
        const src = kiwenPieceSrc(color, type);
        expect(src.startsWith('/pieces/kiwen-suwi/')).toBe(true);
        expect(src.endsWith('.svg')).toBe(true);
        expect(src.includes(color === 'w' ? 'white-' : 'black-')).toBe(true);
        expect(src.includes(color === 'w' ? 'black-' : 'white-')).toBe(false);
        paths.add(src);
        const file = resolve('public', src.slice(1));
        expect(readFileSync(file, 'utf8')).toContain('<svg');
      }
    }
    expect(paths.size).toBe(12);
  });

  it('shows the spiked crown on the king and the round jewel on the queen', () => {
    const king = readFileSync(resolve('public', kiwenPieceSrc('w', 'k').slice(1)), 'utf8');
    const queen = readFileSync(resolve('public', kiwenPieceSrc('w', 'q').slice(1)), 'utf8');
    expect(king.includes('M 105') || king.includes('41.8,88')).toBe(true);
    expect(queen.includes('40.8125') || queen.includes('41.3125')).toBe(true);
  });
});

describe('King and queen movement', () => {
  it('keeps king short-range and queen long-range on matching squares', () => {
    const fen = '4k3/8/8/8/8/8/8/3QK3 w - - 0 1';
    const snap = getSnapshotFromFen(fen);
    expect(snap.board.flat().find((cell) => cell.square === 'e1')?.piece?.type).toBe('k');
    expect(snap.board.flat().find((cell) => cell.square === 'd1')?.piece?.type).toBe('q');
    expect(getLegalMoves(fen, 'e1').length).toBeLessThan(8);
    expect(getLegalMoves(fen, 'd1').length).toBeGreaterThan(10);
  });
});
