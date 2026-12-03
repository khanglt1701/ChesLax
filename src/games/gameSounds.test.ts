import { afterEach, describe, expect, it, vi } from 'vitest';
import { playGameSound, soundForMove, unlockGameSounds } from './gameSounds';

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

  it('plays through warmed HTMLAudio after unlock', async () => {
    const play = vi.fn(() => Promise.resolve());
    const el = {
      preload: '',
      muted: false,
      currentTime: 0,
      play,
      pause: vi.fn(),
    } as unknown as HTMLAudioElement;
    const AudioMock = vi.fn(() => el);
    vi.stubGlobal('Audio', AudioMock);
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('fetch', vi.fn());

    await unlockGameSounds();
    playGameSound('move');
    await vi.waitFor(() => expect(play).toHaveBeenCalled());

    expect(AudioMock).toHaveBeenCalledWith('/sounds/move.wav');
    expect(play.mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});
