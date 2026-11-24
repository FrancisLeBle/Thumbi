import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2, MapPin, X } from 'lucide-react';
import {
  LocationOption,
  searchLocalLocations,
  searchNominatimLocations,
  normalizeLocationText,
} from '../services/locationService';

export interface LocationAutocompleteProps {
  id?: string;
  label?: string;
  placeholder?: string;
  value: LocationOption | null;
  onChange: (location: LocationOption | null) => void;
  error?: string | null;
  iconType?: 'origin' | 'destination';
  disabled?: boolean;
  variant?: 'filled' | 'inline';
  requiredMessage?: string;
  'aria-label'?: string;
}

const DEFAULT_REQUIRED_MESSAGE = 'Seleccioná una ciudad o punto de la lista.';
const NOMINATIM_DEBOUNCE_MS = 400;

export const LocationAutocomplete: React.FC<LocationAutocompleteProps> = ({
  id,
  label,
  placeholder = 'Ej: Palermo, CABA',
  value,
  onChange,
  error = null,
  iconType = 'origin',
  disabled = false,
  variant = 'filled',
  requiredMessage = DEFAULT_REQUIRED_MESSAGE,
  'aria-label': ariaLabel,
}) => {
  const generatedId = useId();
  const inputId = id || `location-autocomplete-${generatedId}`;
  const listboxId = `${inputId}-listbox`;

  const [query, setQuery] = useState<string>(value?.label || '');
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [suggestions, setSuggestions] = useState<LocationOption[]>(() =>
    searchLocalLocations(value?.label || '', 8)
  );
  const [isRemoteLoading, setIsRemoteLoading] = useState<boolean>(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [localError, setLocalError] = useState<string | null>(null);
  const [hasInteracted, setHasInteracted] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sincroniza texto mostrado cuando el valor seleccionado cambia externamente (ej. chips de rutas frecuentes)
  useEffect(() => {
    if (value) {
      setQuery(value.label);
      setLocalError(null);
      setHasInteracted(false);
    } else if (!isOpen && !hasInteracted) {
      setQuery('');
    }
  }, [value, isOpen, hasInteracted]);

  // Cierra el menú al hacer clic fuera del componente
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Búsqueda local inmediata + respaldo gratuito Nominatim con debounce (400ms)
  useEffect(() => {
    const localResults = searchLocalLocations(query, 8);
    setSuggestions(localResults);
    setHighlightedIndex(localResults.length > 0 ? 0 : -1);

    const trimmed = query.trim();
    const matchesSelectedExactly =
      Boolean(value) && normalizeLocationText(trimmed) === normalizeLocationText(value?.label || '');

    if (!isOpen || matchesSelectedExactly || trimmed.length < 3 || localResults.length >= 3) {
      setIsRemoteLoading(false);
      return;
    }

    const controller = new AbortController();
    setIsRemoteLoading(true);

    const timer = window.setTimeout(() => {
      searchNominatimLocations(trimmed, controller.signal)
        .then((remoteResults) => {
          if (controller.signal.aborted) return;
          const merged: LocationOption[] = [...localResults];
          for (const item of remoteResults) {
            const exists = merged.some(
              (existing) =>
                existing.id === item.id ||
                normalizeLocationText(existing.label) === normalizeLocationText(item.label) ||
                (Math.abs(existing.lat - item.lat) < 0.002 &&
                  Math.abs(existing.lng - item.lng) < 0.002)
            );
            if (!exists) {
              merged.push(item);
            }
          }
          setSuggestions(merged.slice(0, 8));
          setHighlightedIndex(merged.length > 0 ? 0 : -1);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setSuggestions(localResults);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsRemoteLoading(false);
          }
        });
    }, NOMINATIM_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, isOpen, value]);

  const handleSelectOption = (option: LocationOption) => {
    setQuery(option.label);
    setLocalError(null);
    setHasInteracted(false);
    setIsOpen(false);
    onChange(option);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextText = e.target.value;
    setQuery(nextText);
    setHasInteracted(true);
    setIsOpen(true);

    if (value && normalizeLocationText(nextText) !== normalizeLocationText(value.label)) {
      onChange(null);
    }

    if (localError) {
      setLocalError(null);
    }
  };

  const handleClear = () => {
    setQuery('');
    setHasInteracted(true);
    setLocalError(null);
    onChange(null);
    setIsOpen(true);
    setSuggestions(searchLocalLocations('', 8));
    inputRef.current?.focus();
  };

  const handleBlur = () => {
    // Pequeño resguardo para no mostrar error si acaba de seleccionar una opción
    window.setTimeout(() => {
      if (containerRef.current && containerRef.current.contains(document.activeElement)) {
        return;
      }
      setIsOpen(false);
      if (!value) {
        setLocalError(requiredMessage);
      }
    }, 100);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setIsOpen(true);
      return;
    }

    if (e.key === 'Escape') {
      setIsOpen(false);
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.length === 0) return;
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggestions.length === 0) return;
      setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      return;
    }

    if (e.key === 'Enter' && isOpen && suggestions.length > 0) {
      e.preventDefault();
      const targetIndex = highlightedIndex >= 0 && highlightedIndex < suggestions.length ? highlightedIndex : 0;
      handleSelectOption(suggestions[targetIndex]);
    }
  };

  const displayError = error || localError;
  const hasError = Boolean(displayError);

  const containerStyleClasses =
    variant === 'inline'
      ? `flex items-center bg-[#F7F9FA] rounded-[12px] px-3 py-2 border transition-all ${
          hasError
            ? 'border-[#E63946] bg-red-50/40'
            : 'border-transparent focus-within:border-[#00A896] focus-within:bg-white'
        }`
      : `flex items-center bg-[#F7F9FA] rounded-[12px] px-3.5 py-3 border transition-all ${
          hasError
            ? 'border-[#E63946] bg-red-50/40'
            : 'border-transparent focus-within:border-[#00A896] focus-within:bg-white'
        }`;

  return (
    <div ref={containerRef} className="relative w-full">
      {label && (
        <label
          htmlFor={inputId}
          className={
            variant === 'inline'
              ? 'block text-[11px] font-semibold text-[#6B7280] tracking-wider uppercase mb-1'
              : 'text-xs font-semibold text-gray-500 tracking-wide ml-0.5 block mb-1'
          }
        >
          {label}
        </label>
      )}

      <div className={containerStyleClasses}>
        {iconType === 'origin' ? (
          <div className="w-4 h-4 rounded-full border-2 border-[#00A896] mr-2.5 shrink-0" />
        ) : (
          <MapPin className="w-4 h-4 text-[#00A896] mr-2.5 shrink-0" />
        )}

        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-invalid={hasError}
          aria-label={ariaLabel || label || placeholder}
          autoComplete="off"
          disabled={disabled}
          value={query}
          placeholder={placeholder}
          onFocus={() => {
            setIsOpen(true);
            if (!value) {
              setSuggestions(searchLocalLocations(query, 8));
            }
          }}
          onChange={handleInputChange}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className="w-full bg-transparent border-0 p-0 text-sm font-medium text-[#1A1A1A] placeholder-[#9CA3AF] focus:outline-none disabled:opacity-60"
        />

        {isRemoteLoading && (
          <Loader2 className="w-4 h-4 animate-spin text-[#00A896] ml-2 shrink-0" />
        )}

        {query && !disabled && (
          <button
            type="button"
            aria-label="Limpiar ubicación"
            onMouseDown={(e) => {
              e.preventDefault();
              handleClear();
            }}
            className="ml-2 p-1 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {hasError && (
        <p
          role="alert"
          className="mt-1 ml-0.5 text-[11.5px] font-medium text-[#E63946] leading-tight"
        >
          {displayError}
        </p>
      )}

      {isOpen && !disabled && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 mt-1.5 z-50 bg-white rounded-[12px] border border-gray-200/90 shadow-[0_8px_24px_rgba(0,0,0,0.10)] max-h-60 overflow-y-auto py-1"
        >
          {suggestions.length > 0 ? (
            suggestions.map((loc, index) => {
              const isSelected = value?.id === loc.id;
              const isHighlighted = index === highlightedIndex;

              return (
                <button
                  key={loc.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectOption(loc);
                  }}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  className={`w-full px-3.5 py-2.5 flex items-start gap-2.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#E6F7F5] text-[#00A896]'
                      : isHighlighted
                        ? 'bg-[#F7F9FA] text-[#1A1A1A]'
                        : 'text-[#1A1A1A] hover:bg-[#F7F9FA]'
                  }`}
                >
                  <MapPin
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      isSelected ? 'text-[#00A896]' : 'text-[#6B7280]'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold leading-tight truncate">
                      {loc.label}
                    </p>
                    <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
                      {loc.city && normalizeLocationText(loc.city) !== normalizeLocationText(loc.label)
                        ? `${loc.city} • ${loc.province}`
                        : loc.province}
                    </p>
                  </div>
                </button>
              );
            })
          ) : (
            <div className="px-3.5 py-3 text-xs text-[#6B7280] flex items-center gap-2">
              {isRemoteLoading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00A896] shrink-0" />
                  <span>Buscando lugares en Argentina...</span>
                </>
              ) : query.trim().length < 3 ? (
                <span>Escribí al menos 3 letras para buscar más localidades.</span>
              ) : (
                <span>No encontramos coincidencias. Probá con otra ciudad o barrio.</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default LocationAutocomplete;
