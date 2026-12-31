import { useEffect, useState } from 'react';
import {
  cornerPosition,
  pipAwayTransform,
  pipInsetsForViewport,
  pipSizeForViewport,
  type PipCorner,
  type PipInsets,
  type PipPosition,
  type PipSize,
  type ViewportSize,
} from './callSessionLogic.ts';

function readViewport(): ViewportSize {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return { width: window.innerWidth, height: window.innerHeight };
}

export interface PipPlacement {
  viewport: ViewportSize;
  size: PipSize;
  insets: PipInsets;
  position: PipPosition;
  setCorner: (corner: PipCorner) => void;
  /** Transform that shrinks something as large as the screen onto the window. */
  awayTransform: string;
}

/** Where the small video window rests. The full view needs it too: it shrinks to that place. */
export function usePipPlacement(): PipPlacement {
  const [viewport, setViewport] = useState<ViewportSize>(readViewport);
  const [corner, setCorner] = useState<PipCorner>('bottom-right');

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setViewport(readViewport());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const size = pipSizeForViewport(viewport.width);
  const insets = pipInsetsForViewport(viewport.width);
  const position = cornerPosition(corner, size, viewport, insets);
  return {
    viewport,
    size,
    insets,
    position,
    setCorner,
    awayTransform: pipAwayTransform(position, size, viewport),
  };
}
