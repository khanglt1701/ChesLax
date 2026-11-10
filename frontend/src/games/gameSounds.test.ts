import { afterEach, describe, expect, it, vi } from 'vitest';
import { playGameSound, soundForMove } from './gameSounds';

describe('soundForMove', () => {
  it('prefers checkmate, then capture, then move', () => {
    expect(soundForMove({ captured: true, checkmate: true })).toBe('checkmate');
    expect(soundForMove({ captured: true, checkmate: false })).toBe('capture');
    expect(soundForMove({ captured: false, checkmate: false })).toBe('move');
  });
});

describe('playGameSound', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('plays a cloned audio element', () => {
    const play = vi.fn(() => Promise.resolve());
    const clone = { play } as unknown as HTMLAudioElement;
    const base = {
      preload: '',
      cloneNode: vi.fn(() => clone),
    } as unknown as HTMLAudioElement;
    const AudioMock = vi.fn(() => base);
    vi.stubGlobal('Audio', AudioMock);

    playGameSound('move');
    playGameSound('move');

    expect(AudioMock).toHaveBeenCalledWith('/sounds/move.wav');
    expect(AudioMock).toHaveBeenCalledTimes(1);
    expect(base.cloneNode).toHaveBeenCalledTimes(2);
    expect(play).toHaveBeenCalledTimes(2);
  });
});
