export type GameSound = 'move' | 'capture' | 'checkmate' | 'victory' | 'defeat' | 'ready';

const SOUND_FILES: Record<GameSound, string> = {
  move: '/sounds/move.wav',
  capture: '/sounds/capture.mp3',
  checkmate: '/sounds/checkmate.mp3',
  victory: '/sounds/victory.mp3',
  defeat: '/sounds/defeat.mp3',
  ready: '/sounds/ready.mp3',
};

type BrowserAudioContext = AudioContext;

let ctx: BrowserAudioContext | null = null;
let unlockPromise: Promise<void> | null = null;
let listenersBound = false;
const buffers = new Map<GameSound, AudioBuffer>();
const htmlFallback = new Map<GameSound, HTMLAudioElement>();

export function soundForMove(input: { captured: boolean; checkmate: boolean }): GameSound {
  if (input.checkmate) return 'checkmate';
  if (input.captured) return 'capture';
  return 'move';
}

function audioContextCtor(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function getContext(): BrowserAudioContext | null {
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  return ctx;
}

/** Must run inside a user gesture so mobile browsers allow later playback. */
export function unlockGameSounds(): Promise<void> {
  const audio = getContext();
  if (audio?.state === 'suspended') {
    void audio.resume();
  }
  if (unlockPromise) return unlockPromise;

  unlockPromise = (async () => {
    const context = getContext();
    if (context?.state === 'suspended') {
      await context.resume();
    }

    await Promise.all(
      (Object.keys(SOUND_FILES) as GameSound[]).map(async (kind) => {
        if (!htmlFallback.has(kind) && typeof Audio !== 'undefined') {
          const el = new Audio(SOUND_FILES[kind]);
          el.preload = 'auto';
          htmlFallback.set(kind, el);
          try {
            el.muted = true;
            await el.play();
            el.pause();
            el.currentTime = 0;
            el.muted = false;
          } catch {
            el.muted = false;
          }
        }

        if (!context || buffers.has(kind)) return;
        try {
          const response = await fetch(SOUND_FILES[kind]);
          const data = await response.arrayBuffer();
          const buffer = await context.decodeAudioData(data.slice(0));
          buffers.set(kind, buffer);
        } catch {
          // HTMLAudio fallback still available.
        }
      }),
    );
  })().catch(() => {
    unlockPromise = null;
  });

  return unlockPromise ?? Promise.resolve();
}

/** Attach one-time gesture listeners so the first tap unlocks audio on mobile. */
export function bindGameSoundUnlock(): void {
  if (typeof window === 'undefined' || listenersBound) return;
  listenersBound = true;
  const unlock = () => {
    void unlockGameSounds();
  };
  window.addEventListener('pointerdown', unlock, { capture: true, once: true });
  window.addEventListener('touchstart', unlock, { capture: true, once: true });
  window.addEventListener('keydown', unlock, { capture: true, once: true });
}

export function playGameSound(kind: GameSound): void {
  if (typeof window === 'undefined') return;
  void unlockGameSounds().then(() => {
    const context = ctx;
    const buffer = buffers.get(kind);
    if (context && buffer) {
      try {
        if (context.state === 'suspended') void context.resume();
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(0);
        return;
      } catch {
        // fall through to HTMLAudio
      }
    }

    try {
      let el = htmlFallback.get(kind);
      if (!el) {
        el = new Audio(SOUND_FILES[kind]);
        htmlFallback.set(kind, el);
      }
      el.currentTime = 0;
      void el.play().catch(() => undefined);
    } catch {
      // Autoplay or missing assets should not break play.
    }
  });
}
