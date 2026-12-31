import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { Button, Icon } from '../../components/ui/index.ts';
import { ClipPlayer } from './ClipPlayer.tsx';
import { nextPlace, previousPlace, type TourPlace } from './tourPlace.ts';
import { TOUR_STEPS } from './tourSteps.ts';
import './tour.css';

const SWIPE = 50;

export interface AppTourProps {
  /** At the end, and when it is skipped. */
  onDone: () => void;
  /** Where it starts (tests). */
  initial?: TourPlace;
}

/** Shows what the app can do, one thing at a time: a full page on phones, a panel in the middle on larger screens. */
export function AppTour({ onDone, initial = { step: 0, part: null } }: AppTourProps) {
  const [place, setPlace] = useState(initial);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const step = TOUR_STEPS[place.step]!;
  const inside = place.part !== null;
  const clip = inside ? step.more[place.part!]! : step;
  const dots = inside ? step.more : TOUR_STEPS;
  const dot = place.part ?? place.step;
  const next = nextPlace(place);
  const previous = previousPlace(place);

  const forward = () => (next ? setPlace(next) : onDone());
  /** Out of the tour; behind "Read more" only past the rest of that step. */
  const skip = () => {
    if (inside && place.step < TOUR_STEPS.length - 1) setPlace({ step: place.step + 1, part: null });
    else onDone();
  };

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'ArrowRight' && next) setPlace(next);
      else if (event.key === 'ArrowLeft' && previous) setPlace(previous);
      else if (event.key === 'Escape') {
        if (inside) setPlace({ step: place.step, part: null });
        else onDone();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function onTouchEnd(event: TouchEvent) {
    const from = touch.current;
    const to = event.changedTouches[0];
    touch.current = null;
    if (!from || !to) return;
    const x = to.clientX - from.x;
    if (Math.abs(x) <= SWIPE || Math.abs(x) <= Math.abs(to.clientY - from.y)) return;
    const target = x < 0 ? next : previous;
    if (target) setPlace(target);
  }

  return (
    <main className="cu-tour">
      <section
        className="cu-tour-panel"
        aria-labelledby="cu-tour-title"
        onTouchStart={({ touches }) => {
          touch.current = touches.length === 1 ? { x: touches[0]!.clientX, y: touches[0]!.clientY } : null;
        }}
        onTouchEnd={onTouchEnd}
      >
        <div className="cu-tour-stage">
          {previous && (
            <button type="button" className="cu-icon-btn cu-tour-back" aria-label="Back" onClick={() => setPlace(previous)}>
              <Icon name="back" />
            </button>
          )}
          <ClipPlayer key={`${place.step}-${place.part}`} clip={clip} />
        </div>
        <div className="cu-tour-words">
          <div aria-live="polite">
            {inside && <span className="cu-tour-topic">{step.title}</span>}
            <span className="cu-sr-only">{`Step ${dot + 1} of ${dots.length}`}</span>
            <h1 id="cu-tour-title">{clip.title}</h1>
            <p>{clip.text}</p>
          </div>
          {!inside && (
            <Button
              variant="ghost"
              className="cu-tour-more"
              aria-label={`Read more: ${step.title}`}
              onClick={() => setPlace({ step: place.step, part: 0 })}
            >
              Read more
            </Button>
          )}
        </div>
        <footer className="cu-tour-foot-row">
          {next ? (
            <Button variant="ghost" onClick={skip}>
              Skip
            </Button>
          ) : (
            <span />
          )}
          <span className="cu-tour-dots" aria-hidden="true">
            {dots.map(({ title }, index) => (
              <span key={title} className={index === dot ? 'cu-tour-dot-on' : undefined} />
            ))}
          </span>
          <Button onClick={forward}>{next ? 'Next' : 'Done'}</Button>
        </footer>
      </section>
    </main>
  );
}
