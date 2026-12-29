/**
 * Utilidades compartidas de UI/entrada para todos los modos (`/futbol`, `/carreras`, `/laberinto`, `/sumo`).
 */

const GAME_NAV_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

/** Evita el scroll del navegador al usar Flechas o Espacio en los juegos. */
export function preventGameScrollKey(event: KeyboardEvent): void {
  if (GAME_NAV_CODES.has(event.code)) {
    event.preventDefault();
  }
}

/**
 * Conecta un slider `<input type="range">` liberando automáticamente el foco (`blur()`)
 * al soltarlo para no bloquear las teclas de juego (`↑`, `Espacio`, `C`, `R`).
 */
export function bindRangeSliderBlur(
  slider: HTMLInputElement,
  onChange: (value: number) => void,
  labelEl?: HTMLElement,
  format?: (value: number) => string,
): void {
  const release = (): void => {
    slider.blur();
  };
  slider.addEventListener('input', () => {
    const val = Number(slider.value);
    if (labelEl) {
      labelEl.textContent = format ? format(val) : String(val);
    }
    onChange(val);
  });
  slider.addEventListener('change', release);
  slider.addEventListener('pointerup', release);
  slider.addEventListener('mouseup', release);
}
