import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../../components/ui/index.ts';
import type { Point } from './api.ts';
import { searchPlaces, type PlaceResult } from './placeSearch.ts';

export interface PlaceSearchBoxProps {
  /** Biases results near the user's current coordinates when available. */
  near?: Point | null;
  /** Called when the user picks a place from the search results. */
  onSelect: (place: PlaceResult) => void;
  /** Called when the user clears the search input. */
  onClear?: () => void;
  /** Matches the dark Telegram-style modal or the theme-aware Map tab. */
  variant?: 'modal' | 'inline';
  placeholder?: string;
  disabled?: boolean;
}

const DEBOUNCE_MS = 350;

/**
 * Debounced place search input backed by Photon (OpenStreetMap).
 * Lets users find shops, venues, streets, or cities (e.g. "book fair") and send that location.
 */
export function PlaceSearchBox({
  near,
  onSelect,
  onClear,
  variant = 'modal',
  placeholder = 'Search for a place (e.g. book fair)',
  disabled = false,
}: PlaceSearchBoxProps) {
  const listId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextAutoRef = useRef(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchedFor, setSearchedFor] = useState('');

  const nearLat = near?.lat;
  const nearLng = near?.lng;

  function cancelPending() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }

  async function runSearch(raw: string) {
    const trimmed = raw.trim();
    cancelPending();
    if (trimmed.length < 2) {
      setResults([]);
      setError('');
      setSearchedFor('');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError('');
    setOpen(true);
    try {
      const bias =
        typeof nearLat === 'number' && typeof nearLng === 'number'
          ? { lat: nearLat, lng: nearLng }
          : null;
      const found = await searchPlaces(trimmed, { near: bias, limit: 6, signal: controller.signal });
      if (controller.signal.aborted) return;
      setResults(found);
      setSearchedFor(trimmed);
      setLoading(false);
    } catch (err) {
      if (controller.signal.aborted) return;
      setResults([]);
      setSearchedFor(trimmed);
      setError(err instanceof Error ? err.message : 'Could not search places right now.');
      setLoading(false);
    }
  }

  useEffect(() => {
    if (skipNextAutoRef.current) {
      skipNextAutoRef.current = false;
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      cancelPending();
      setResults([]);
      setError('');
      setSearchedFor('');
      setLoading(false);
      setOpen(false);
      return;
    }
    timerRef.current = setTimeout(() => {
      void runSearch(trimmed);
    }, DEBOUNCE_MS);
    return cancelPending;
    // Only re-run when the user edits the query text; coordinates bias the request when sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => cancelPending, []);

  function handleClear() {
    cancelPending();
    setQuery('');
    setResults([]);
    setError('');
    setSearchedFor('');
    setLoading(false);
    setOpen(false);
    onClear?.();
  }

  function handleSelect(place: PlaceResult) {
    cancelPending();
    skipNextAutoRef.current = true;
    setQuery(place.name);
    setResults([]);
    setError('');
    setSearchedFor('');
    setLoading(false);
    setOpen(false);
    onSelect(place);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (query.trim().length >= 2) void runSearch(query);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  const rootClass = variant === 'inline' ? 'cu-loc-search cu-loc-search-inline' : 'cu-loc-search';
  const showDropdown = open && query.trim().length >= 2;

  return (
    <div className={rootClass}>
      <div className="cu-loc-search-field">
        <span className="cu-loc-search-icon" aria-hidden="true">
          <Icon name="search" size={16} />
        </span>
        <input
          type="search"
          className="cu-loc-search-input"
          value={query}
          disabled={disabled}
          placeholder={placeholder}
          aria-label="Search for a place"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          onFocus={() => {
            if (results.length > 0 || error || searchedFor) setOpen(true);
          }}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            type="button"
            className="cu-loc-search-clear"
            aria-label="Clear place search"
            onClick={handleClear}
          >
            <Icon name="close" size={14} />
          </button>
        )}
      </div>

      {showDropdown && (
        <div id={listId} className="cu-loc-search-results" role="listbox" aria-label="Matching places">
          {loading && <p className="cu-loc-search-status">Searching places…</p>}
          {!loading && error && (
            <p className="cu-loc-search-status cu-loc-search-error" role="alert">{error}</p>
          )}
          {!loading && !error && results.length === 0 && searchedFor && (
            <p className="cu-loc-search-status">No places found for &ldquo;{searchedFor}&rdquo;.</p>
          )}
          {!loading && !error && results.map((place) => (
            <button
              key={place.id}
              type="button"
              role="option"
              aria-selected={false}
              className="cu-loc-search-item"
              onClick={() => handleSelect(place)}
            >
              <span className="cu-loc-search-item-icon" aria-hidden="true">
                <Icon name="pin" size={15} />
              </span>
              <span className="cu-loc-search-item-text">
                <strong>{place.name}</strong>
                {place.address && <span>{place.address}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
