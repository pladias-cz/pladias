/**
 * Pure helpers for working with WFS layer bbox.
 *
 * They are extracted from the WfsLayerView component so that they can be tested
 * without React/leaflet DOM and the component itself stays readable.
 *
 * Bbox carries a buffer of ~30 % of the view extent – it reduces the number
 * of WFS requests. Reloading is decided by `isViewOutsideFetchedBbox()`: data
 * are re-fetched only after the current view leaves the area that has already
 * been downloaded (including its buffer).
 */

import type * as L from 'leaflet';

/**
 * CRS, v jakém se popisuje `bbox`. Pořadí čtveřice je `west,south,east,north`,
 * tedy `lon,lat` – na naší instanci GeoServeru takhle dotazy funkční jsou.
 * `CRS:84` (v `bbox` i jako `srsName`) se naopak otestováno: interní server na
 * něj nevrátí žádné záznamy, i když data existují. Než se server podaří
 * přesvědčit, platí domluvená značka `EPSG:4326` + `lon,lat`.
 */
const WFS_BBOX_CRS = 'EPSG:4326';

/** `west,south,east,north,<WFS_BBOX_CRS>` – formát `bbox` pro GeoServer. */
function formatBbox(west: number, south: number, east: number, north: number): string {
    return `${west.toFixed(6)},${south.toFixed(6)},${east.toFixed(6)},${north.toFixed(6)},${WFS_BBOX_CRS}`;
}

/** Oříznutí souřadnice na platný rozsah. */
function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/**
 * bbox aktuálního pohledu mapy **bez bufferu** – slouží jen k porovnání se
 * staženou oblastí (`isViewOutsideFetchedBbox`), ne jako parametr dotazu.
 */
export function getViewBbox(map: L.Map): string | null {
    const bounds = map.getBounds();
    if (!bounds) return null;

    const southWest = bounds.getSouthWest();
    const northEast = bounds.getNorthEast();

    return formatBbox(
        clamp(southWest.lng, -180, 180), clamp(southWest.lat, -90, 90),
        clamp(northEast.lng, -180, 180), clamp(northEast.lat, -90, 90)
    );
}

/**
 * Calculates bbox with buffer to avoid frequent reloads.
 * Buffer is approximately 30% of the current view extent.
 * Returns the bbox in the format GeoServer expects (see `WFS_BBOX_CRS`):
 * west,south,east,north  –  tedy lon,lat
 */
export function getBboxWithBuffer(map: L.Map): string | null {
    const bounds = map.getBounds();
    if (!bounds) return null;

    const southWest = bounds.getSouthWest();
    const northEast = bounds.getNorthEast();

    // Calculate center and extent
    const latCenter = (southWest.lat + northEast.lat) / 2;
    const lngCenter = (southWest.lng + northEast.lng) / 2;
    const latExtent = northEast.lat - southWest.lat;
    const lngExtent = northEast.lng - southWest.lng;

    // Add 30% buffer on each side (total 60% increase in each dimension)
    const bufferFactor = 1.3;
    const bufferedLatExtent = latExtent * bufferFactor;
    const bufferedLngExtent = lngExtent * bufferFactor;

    // Calculate buffered bounds, clamped to valid lat/lng ranges
    return formatBbox(
        clamp(lngCenter - bufferedLngExtent / 2, -180, 180),
        clamp(latCenter - bufferedLatExtent / 2, -90, 90),
        clamp(lngCenter + bufferedLngExtent / 2, -180, 180),
        clamp(latCenter + bufferedLatExtent / 2, -90, 90)
    );
}

/** Čtyřice `west,south,east,north` z bboxu ve formátu `formatBbox()`. */
function parseBbox(bbox: string): [number, number, number, number] | null {
    const coords = bbox.split(',').slice(0, 4).map(Number);
    if (coords.length < 4 || coords.some(Number.isNaN)) {
        return null;
    }
    return [coords[0], coords[1], coords[2], coords[3]];
}

/**
 * Vypadl aktuální pohled (`viewBbox`) z už stažené oblasti (`fetchedBbox`,
 * včetně jejího bufferu)? Dokud se do ní pohled vejde, data dotahovat nemusíme –
 * přesně proto se buffer stahuje.
 *
 * Nezjistitelné vstupy (poškozený formát) vyhodnotíme jako „venku“, ať raději
 * proběhne dotaz navíc, než by vrstva zůstala neaktuální.
 */
export function isViewOutsideFetchedBbox(viewBbox: string, fetchedBbox: string): boolean {
    const view = parseBbox(viewBbox);
    const fetched = parseBbox(fetchedBbox);
    if (!view || !fetched) {
        return true;
    }

    const [west, south, east, north] = view;
    const [fetchedWest, fetchedSouth, fetchedEast, fetchedNorth] = fetched;

    return west < fetchedWest || south < fetchedSouth || east > fetchedEast || north > fetchedNorth;
}
