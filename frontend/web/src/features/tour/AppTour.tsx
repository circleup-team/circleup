import { useEffect, useRef, useState, type ComponentType, type TouchEvent } from 'react';
import { Button, Icon } from '../../components/ui/index.ts';
import { EventScene, ExpenseScene, FriendsScene, GroupScene, LocationScene } from './tourScenes.tsx';
import './tour.css';

interface TourStep {
  title: string;
  text: string;
  Scene: ComponentType;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    title: 'Find your friends',
    text: 'Open Friends in the menu and add people by email or phone number. Once they accept, you can message and call each other.',
    Scene: FriendsScene,
  },
  {
    title: 'Join a group',
    text: 'Open an invite link and accept it, or start your own group and invite others.',
    Scene: GroupScene,
  },
  {
    title: 'Create an event',
    text: 'In a chat, press the paper clip and choose Event. Everyone can say whether they are coming.',
    Scene: EventScene,
  },
  {
    title: 'Send your location',
    text: 'Choose Location to send where you are, or share it live for a while. You can stop at any time.',
    Scene: LocationScene,
  },
  {
    title: 'Split an expense',
    text: 'Choose Split expense and enter the amount. Everyone sees their share and what is still to pay.',
    Scene: ExpenseScene,
  },
];

const SWIPE = 50;

export interface AppTourProps {
  /** At the end, and when it is skipped. */
  onDone: () => void;
  /** Where it starts (tests). */
  initialStep?: number;
}

/** Shows what the app can do, one thing at a time: a full page on phones, a panel in the middle on larger screens. */
export function AppTour({ onDone, initialStep = 0 }: AppTourProps) {
  const [index, setIndex] = useState(initialStep);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const count = TOUR_STEPS.length;
  const last = index === count - 1;
  const { title, text, Scene } = TOUR_STEPS[index]!;

  const move = (by: number) => setIndex((now) => Math.min(count - 1, Math.max(0, now + by)));

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'ArrowRight') move(1);
      else if (event.key === 'ArrowLeft') move(-1);
      else if (event.key === 'Escape') onDone();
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
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(to.clientY - from.y)) move(x < 0 ? 1 : -1);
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
          {index > 0 && (
            <button type="button" className="cu-icon-btn cu-tour-back" aria-label="Back" onClick={() => move(-1)}>
              <Icon name="back" />
            </button>
          )}
          <div key={index} className="cu-tour-scene" aria-hidden="true">
            <Scene />
          </div>
        </div>
        <div className="cu-tour-words" aria-live="polite">
          <span className="cu-sr-only">{`Step ${index + 1} of ${count}`}</span>
          <h1 id="cu-tour-title">{title}</h1>
          <p>{text}</p>
        </div>
        <footer className="cu-tour-foot-row">
          {last ? <span /> : (
            <Button variant="ghost" onClick={onDone}>
              Skip
            </Button>
          )}
          <span className="cu-tour-dots" aria-hidden="true">
            {TOUR_STEPS.map((step, at) => (
              <span key={step.title} className={at === index ? 'cu-tour-dot-on' : undefined} />
            ))}
          </span>
          <Button onClick={() => (last ? onDone() : move(1))}>{last ? 'Done' : 'Next'}</Button>
        </footer>
      </section>
    </main>
  );
}
