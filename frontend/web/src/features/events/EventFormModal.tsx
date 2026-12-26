import { useId, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Input, Modal, useToast } from '../../components/ui/index.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import {
  EVENT_DESCRIPTION_MAX,
  EVENT_LOCATION_MAX,
  EVENT_TITLE_MAX,
  emptyEventForm,
  eventToFormValues,
  validateEventForm,
  type EventFormField,
  type EventFormValues,
} from './eventLogic.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { PlaceField } from './PlacePicker.tsx';
import type { EventsClient } from './eventsClient.ts';
import type { EventDto } from './types.ts';
import './events.css';

export interface EventGroupOption {
  id: string;
  name: string;
}

export interface EventFormModalProps {
  open: boolean;
  onClose: () => void;
  client: EventsClient;
  mode: 'create' | 'edit';
  /** Group of a new event. When left out, {@code groupOptions} lets the user choose. */
  groupId?: string;
  groupOptions?: readonly EventGroupOption[];
  /** The option chosen at first. */
  defaultGroupId?: string;
  /** The event being edited. */
  initialEvent?: EventDto;
  onSaved: (event: EventDto) => void;
  /** Says nothing when saved: the event shows up where the form was opened. */
  quiet?: boolean;
}

export interface EventFormFieldsProps {
  values: EventFormValues;
  fieldErrors: Partial<Record<EventFormField | 'groupId', string>>;
  onChange: (patch: Partial<EventFormValues>) => void;
  groupOptions?: readonly EventGroupOption[];
  groupId?: string;
  onGroupChange?: (groupId: string) => void;
  /** Whether a point can be chosen on the map. */
  places?: boolean;
}

/** The fields of the event form, without the modal (rendered on its own in tests). */
export function EventFormFields({
  values,
  fieldErrors,
  onChange,
  groupOptions,
  groupId,
  onGroupChange,
  places = isFlagOn('FEATURE_EVENT_PLACES'),
}: EventFormFieldsProps) {
  const descriptionId = useId();
  const groupSelectId = useId();
  const searchedName = useRef('');

  return (
    <>
      {groupOptions && onGroupChange && (
        <div className="cu-field">
          <label className="cu-field-label" htmlFor={groupSelectId}>
            Group
          </label>
          <select
            id={groupSelectId}
            className="cu-events-select"
            value={groupId ?? ''}
            onChange={(e) => onGroupChange(e.target.value)}
            aria-invalid={fieldErrors.groupId ? true : undefined}
          >
            <option value="" disabled>
              Choose a group
            </option>
            {groupOptions.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
          {fieldErrors.groupId && (
            <span className="cu-field-error" role="alert">
              {fieldErrors.groupId}
            </span>
          )}
        </div>
      )}

      <Input
        label="Title"
        placeholder="Movie night"
        maxLength={EVENT_TITLE_MAX}
        required
        value={values.title}
        error={fieldErrors.title}
        onChange={(e) => onChange({ title: e.target.value })}
      />

      <div className="cu-events-form-row">
        <Input
          label="Starts"
          type="datetime-local"
          required
          value={values.startsAt}
          error={fieldErrors.startsAt}
          hint="In your time zone. Members see it in theirs."
          onChange={(e) => onChange({ startsAt: e.target.value })}
        />
        <Input
          label="Ends (optional)"
          type="datetime-local"
          value={values.endsAt}
          min={values.startsAt || undefined}
          error={fieldErrors.endsAt}
          onChange={(e) => onChange({ endsAt: e.target.value })}
        />
      </div>

      <Input
        label="Location (optional)"
        placeholder="Riya's place, or a video call"
        maxLength={EVENT_LOCATION_MAX}
        value={values.location}
        error={fieldErrors.location}
        hint={places ? 'Type an address or a place, or find it on the map. Members get directions in Google Maps.' : undefined}
        onChange={(e) => onChange({ location: e.target.value })}
      />
      {places && (
        <PlaceField
          point={values.point}
          onChange={(point) => onChange({ point })}
          onPlaceName={(name) => {
            // What the user typed ("Riya's place") stays; only an earlier search result is replaced.
            if (values.location.trim() && values.location !== searchedName.current) return;
            searchedName.current = name;
            onChange({ location: name });
          }}
        />
      )}

      <div className="cu-field">
        <label className="cu-field-label" htmlFor={descriptionId}>
          Description (optional)
        </label>
        <textarea
          id={descriptionId}
          className="cu-events-textarea"
          placeholder="What to bring, where to meet, the plan..."
          maxLength={EVENT_DESCRIPTION_MAX}
          value={values.description}
          onChange={(e) => onChange({ description: e.target.value })}
        />
        {fieldErrors.description && (
          <span className="cu-field-error" role="alert">
            {fieldErrors.description}
          </span>
        )}
      </div>
    </>
  );
}

function EventFormModalBody({
  onClose,
  client,
  mode,
  groupId: fixedGroupId,
  groupOptions,
  defaultGroupId,
  initialEvent,
  onSaved,
  quiet = false,
}: Omit<EventFormModalProps, 'open'>) {
  const { showToast } = useToast();
  const [values, setValues] = useState<EventFormValues>(() =>
    mode === 'edit' && initialEvent ? eventToFormValues(initialEvent) : emptyEventForm(),
  );
  const [chosenGroupId, setChosenGroupId] = useState<string>(
    () =>
      fixedGroupId ??
      (defaultGroupId && groupOptions?.some((g) => g.id === defaultGroupId)
        ? defaultGroupId
        : groupOptions?.length === 1
          ? groupOptions[0]!.id
          : ''),
  );
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<EventFormField | 'groupId', string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isEdit = mode === 'edit' && initialEvent !== undefined;
  const formId = `cu-event-form-${isEdit ? initialEvent.eventId : 'new'}`;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);

    const validation = validateEventForm(values);
    const errors: Partial<Record<EventFormField | 'groupId', string>> = { ...validation.fieldErrors };
    const targetGroupId = isEdit ? initialEvent.groupId : (fixedGroupId ?? chosenGroupId);
    if (!isEdit && !targetGroupId) {
      errors.groupId = 'Choose the group the event is for.';
    }
    if (!validation.isValid || errors.groupId) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const saved = isEdit
        ? await client.updateEvent(initialEvent.eventId, validation.request!)
        : await client.createEvent(targetGroupId, validation.request!);
      if (!quiet) showToast({
        tone: 'success',
        title: isEdit ? 'Event updated' : 'Event created',
        message: isEdit ? 'Everyone has been told about the change.' : `"${saved.title}" is on the calendar. Everyone has been told.`,
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      setSubmitError(formatApiErrorMessage(err, 'Unable to save the event.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? 'Edit event' : 'New event'}
      subtitle={isEdit ? 'Everyone is told when you save changes.' : "You'll be marked as going. Everyone is told about it."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={submitting}>
            {isEdit ? 'Save changes' : 'Create event'}
          </Button>
        </>
      }
    >
      <form id={formId} className="cu-events-form" onSubmit={handleSubmit} noValidate>
        {submitError && (
          <Alert tone="danger" title="Could not save the event">
            {submitError}
          </Alert>
        )}
        <EventFormFields
          values={values}
          fieldErrors={fieldErrors}
          onChange={(patch) => setValues((prev) => ({ ...prev, ...patch }))}
          groupOptions={!isEdit && !fixedGroupId ? groupOptions : undefined}
          groupId={chosenGroupId}
          onGroupChange={!isEdit && !fixedGroupId ? setChosenGroupId : undefined}
        />
      </form>
    </Modal>
  );
}

/** Create or edit an event (FR-EVT-01, FR-EVT-02). */
export function EventFormModal({ open, ...props }: EventFormModalProps) {
  if (!open) {
    return null;
  }
  const resetKey = `${props.mode}-${props.initialEvent?.eventId ?? 'new'}-${props.initialEvent?.updatedAt ?? ''}`;
  return <EventFormModalBody key={resetKey} {...props} />;
}
