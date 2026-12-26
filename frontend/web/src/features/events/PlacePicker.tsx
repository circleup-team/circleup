import { useState } from 'react';
import { Button, Icon } from '../../components/ui/index.ts';
import { PlacePickerModal } from '../location/LocationModal.tsx';
import type { EventPoint } from './eventLogic.ts';

export interface PlaceFieldProps {
  point: EventPoint | null;
  onChange: (point: EventPoint | null) => void;
  /** The name and address of the chosen place; empty for a spot on the map. */
  onPlaceName?: (name: string) => void;
}

/** Under the typed location: the chosen point, or the button that opens the Location window. */
export function PlaceField({ point, onChange, onPlaceName }: PlaceFieldProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="cu-event-place-row">
      <Button type="button" variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="cu-event-place-button">
          <Icon name="pin" size={16} /> {point ? 'Change on map' : 'Search or choose on map'}
        </span>
      </Button>
      {point && (
        <>
          <span className="cu-event-place-set">Place set on the map</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
            Remove
          </Button>
        </>
      )}
      {open && (
        <PlacePickerModal
          point={point}
          onClose={() => setOpen(false)}
          onPick={({ lat, lng }, name) => {
            // About a metre; more digits say nothing.
            onChange({ lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) });
            onPlaceName?.(name);
          }}
        />
      )}
    </div>
  );
}
