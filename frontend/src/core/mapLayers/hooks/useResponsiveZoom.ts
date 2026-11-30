/**
 * useResponsiveZoom
 *
 * Výchozí zoom mapy podle šířky displeje (resp. okna). Uživatelé mají monitory
 * od notebooku po velké displeje a zobrazený objekt (řádkový čtverec, mapa ČR)
 * má vypadat na ploše komponenty stejně – proto mapy nedostávají jeden pevný
 * zoom, ale tři hodnoty podle kategorie šířky:
 *
 *   small    do 1199 px      (menší notebook, úzké okno)
 *   standard 1200–1599 px    (běžný notebook)
 *   large    od 1600 px      (velký / vícedílný displej)
 *
 * Hodnoty pro každou mapu nastavuje ona sama (vlastní `MapZoomBySize` konstanta),
 * posun mezi kategoriemi se tak dá doladit mapu od mapy. `standard` je současný
 * stav, `large` jde o stupeň dál a `small` o stupeň méně.
 *
 * Kategorie se čte z `window.matchMedia`, takže reaguje na změnu šířky okna.
 * Pozor: `MapContainer` bere `zoom` jen při mountu – hot mapu proto přepne na nový
 * výchozí pohled až nové vykreslení mapy (přepnutí čtverce / taxonu) nebo tlačítko
 * „E“ (`ExtentControl`), které `setView` volá s aktualními props.
 */

import {useEffect, useState} from 'react';

/** Kategorie šířky displeje/okna. */
export type MapZoomSize = 'small' | 'standard' | 'large';

/** Výchozí zoom mapy pro jednotlivé kategorie šířky. */
export interface MapZoomBySize {
    small: number;
    standard: number;
    large: number;
}

/**
 * Meze kategorií v px (široká = min, úzká = max): do `smallMax - 1` je `small`,
 * od `largeMin` výš `large`, mezi tím `standard`.
 */
export const ZOOM_SIZE_BREAKPOINTS = {
    smallMax: 1200,
    largeMin: 1700,
} as const;

const SMALL_QUERY = `(max-width: ${ZOOM_SIZE_BREAKPOINTS.smallMax - 1}px)`;
const LARGE_QUERY = `(min-width: ${ZOOM_SIZE_BREAKPOINTS.largeMin}px)`;

function readMapZoomSize(): MapZoomSize {
    if (window.matchMedia(LARGE_QUERY).matches) {
        return 'large';
    }
    if (window.matchMedia(SMALL_QUERY).matches) {
        return 'small';
    }
    return 'standard';
}

/**
 * Kategorie šířky okna; mění se za běhu (resize, natočení tabletu).
 */
export function useMapZoomSize(): MapZoomSize {
    const [size, setSize] = useState<MapZoomSize>(readMapZoomSize);

    useEffect(() => {
        const queries = [window.matchMedia(SMALL_QUERY), window.matchMedia(LARGE_QUERY)];
        const syncSize = () => setSize(readMapZoomSize());
        queries.forEach(query => query.addEventListener('change', syncSize));
        return () => {
            queries.forEach(query => query.removeEventListener('change', syncSize));
        };
    }, []);

    return size;
}

/**
 * Výchozí zoom pro aktuální kategorii šířky. Mapa ho dá do `zoom` (a případně i do
 * `minZoom`, které nesmí zůstat nad `small` hodnotou – Leaflet by jinak na malém
 * displeji tiše vrátil zoom na svoje minimum a kategorie by se neprojevila).
 */
export function useResponsiveZoom(zoomBySize: MapZoomBySize): number {
    return zoomBySize[useMapZoomSize()];
}
