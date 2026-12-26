import { Icon } from '../../components/ui/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { eventPlaceLink, eventPlaceName } from './eventLogic.ts';
import type { EventDto } from './types.ts';
import './events.css';

/** Where an event is. Clicking it opens Google Maps with the route there. */
export function EventPlace({
  event,
  linked = isFlagOn('FEATURE_EVENT_PLACES'),
}: {
  event: Pick<EventDto, 'location' | 'latitude' | 'longitude'>;
  linked?: boolean;
}) {
  const name = eventPlaceName(event);
  if (!name) return null;
  const link = linked ? eventPlaceLink(event) : null;
  if (!link) {
    return (
      <span className="cu-event-place">
        <Icon name="pin" size={16} /> <span>{name}</span>
      </span>
    );
  }
  return (
    <a
      className="cu-event-place"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      title={link.directions ? 'Get directions in Google Maps' : 'Open the link'}
    >
      <Icon name={link.directions ? 'pin' : 'link'} size={16} />
      <span>
        {name}
        {link.directions && <small>Get directions</small>}
      </span>
    </a>
  );
}
