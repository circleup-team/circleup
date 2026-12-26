-- The point on the map the organiser chose for an event (FEATURE_EVENT_PLACES), next to the text in location.
ALTER TABLE events
    ADD COLUMN latitude  DOUBLE PRECISION,
    ADD COLUMN longitude DOUBLE PRECISION,
    ADD CONSTRAINT chk_events_point CHECK (num_nulls(latitude, longitude) <> 1),
    ADD CONSTRAINT chk_events_latitude CHECK (latitude BETWEEN -90 AND 90),
    ADD CONSTRAINT chk_events_longitude CHECK (longitude BETWEEN -180 AND 180);
