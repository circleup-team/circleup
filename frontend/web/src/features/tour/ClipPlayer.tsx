import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '../../components/ui/index.ts';
import { useTheme } from '../../shared/theme/index.ts';
import type { TourClip } from './tourSteps.ts';

/** The size the clips are drawn for; a lower screen shows them smaller. */
const PHONE_HEIGHT = 372;
const SPACE_AROUND = 40;

const REDUCED = '(prefers-reduced-motion: reduce)';
const subscribeReduced = (listener: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};

/** Plays one clip over and over, with a pointer that shows what to press. Give it a new key for another clip. */
export function ClipPlayer({ clip }: { clip: TourClip }) {
  const { beats, Scene } = clip;
  const systemReduced = useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => false);
  const still = useTheme().reducedMotion || systemReduced;
  /** What the user chose; until then it plays, unless motion is unwanted. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [beat, setBeat] = useState(0);
  const [scale, setScale] = useState(1);
  const stage = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLSpanElement>(null);

  const playing = chosen ?? !still;
  const at = chosen === null && still ? beats.length - 1 : beat;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setBeat((at + 1) % beats.length), beats[at]);
    return () => clearTimeout(timer);
  }, [at, beats, playing]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setScale(Math.min(1, Math.max(0.5, (element.clientHeight - SPACE_AROUND) / PHONE_HEIGHT))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = scene.current?.querySelector('[data-press]');
    const hand = pointer.current;
    if (!scene.current || !hand) return;
    hand.classList.toggle('cu-tour-hand-on', Boolean(target));
    if (!target) return;
    const from = scene.current.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    // Near the right end, so the words stay readable; in the middle of something small.
    const x = to.right - Math.min(24 * scale, to.width / 2) - from.left;
    hand.style.left = `${x / scale}px`;
    hand.style.top = `${(to.top + to.height / 2 - from.top) / scale}px`;
  }, [at, scale]);

  return (
    <div className="cu-tour-player" ref={stage}>
      <div className="cu-tour-scene" aria-hidden="true">
        <div ref={scene} className="cu-tour-scaled" data-playing={playing} style={{ transform: `scale(${scale})` }}>
          <Scene at={at} />
          <span ref={pointer} className="cu-tour-hand">
            <span key={at} />
          </span>
        </div>
      </div>
      <button
        type="button"
        className="cu-icon-btn cu-tour-play"
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={() => {
          setBeat(playing ? at : chosen === null ? 0 : at);
          setChosen(!playing);
        }}
      >
        <Icon name={playing ? 'pause' : 'play'} size={18} />
      </button>
    </div>
  );
}
