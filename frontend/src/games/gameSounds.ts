export type GameSound = 'move' | 'capture' | 'checkmate' | 'victory' | 'defeat' | 'ready';

const SOUND_FILES: Record<GameSound, string> = {
  move: '/sounds/move.wav',
  capture: '/sounds/capture.mp3',
  checkmate: '/sounds/checkmate.mp3',
  victory: '/sounds/victory.mp3',
  defeat: '/sounds/defeat.mp3',
  ready: '/sounds/ready.mp3',
};

const cache = new Map<GameSound, HTMLAudioElement>();

export function soundForMove(input: { captured: boolean; checkmate: boolean }): GameSound {
  if (input.checkmate) return 'checkmate';
  if (input.captured) return 'capture';
  return 'move';
}

export function playGameSound(kind: GameSound): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
  try {
    let base = cache.get(kind);
    if (!base) {
      base = new Audio(SOUND_FILES[kind]);
      base.preload = 'auto';
      cache.set(kind, base);
    }
    const node = base.cloneNode(true) as HTMLAudioElement;
    void node.play().catch(() => undefined);
  } catch {
    // Autoplay or missing assets should not break play.
  }
}
