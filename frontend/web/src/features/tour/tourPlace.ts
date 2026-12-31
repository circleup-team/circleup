import { TOUR_STEPS } from './tourSteps.ts';

/** A step of the tour, or one of the parts behind its "Read more". */
export interface TourPlace {
  step: number;
  part: number | null;
}

/** The place after this one, or null at the end. After the last part of a step comes the next step. */
export function nextPlace({ step, part }: TourPlace): TourPlace | null {
  if (part !== null && part < TOUR_STEPS[step]!.more.length - 1) return { step, part: part + 1 };
  return step < TOUR_STEPS.length - 1 ? { step: step + 1, part: null } : null;
}

/** The place before this one, or null at the start. The first part leads back to its step. */
export function previousPlace({ step, part }: TourPlace): TourPlace | null {
  if (part !== null) return { step, part: part > 0 ? part - 1 : null };
  return step > 0 ? { step: step - 1, part: null } : null;
}
