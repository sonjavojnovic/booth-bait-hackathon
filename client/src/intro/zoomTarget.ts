// Where a point of an `object-fit: cover` image lands on screen, so the zoom can use it as
// its transform-origin and stay centred on the central tower. Pure, no DOM.

export interface Size {
  width: number;
  height: number;
}

/** A position as fractions 0..1 (50% = 0.5). */
export interface Fraction {
  x: number;
  y: number;
}

/** The central tower in city-day.jpg / city-night.jpg. */
export const TOWER: Fraction = { x: 0.5, y: 0.45 };
/** The images' CSS object-position (50% 60%). */
export const OBJECT_POSITION: Fraction = { x: 0.5, y: 0.6 };
export const CITY_IMAGE: Size = { width: 768, height: 768 };

/**
 * Screen point (px from the viewport's top-left) of `target` in an image drawn with
 * object-fit: cover and the given object-position.
 */
export function zoomTarget(
  viewport: Size,
  image: Size = CITY_IMAGE,
  position: Fraction = OBJECT_POSITION,
  target: Fraction = TOWER,
): { x: number; y: number } {
  const scale = Math.max(viewport.width / image.width, viewport.height / image.height);
  const drawnWidth = image.width * scale;
  const drawnHeight = image.height * scale;
  const left = (viewport.width - drawnWidth) * position.x;
  const top = (viewport.height - drawnHeight) * position.y;
  return { x: left + target.x * drawnWidth, y: top + target.y * drawnHeight };
}
