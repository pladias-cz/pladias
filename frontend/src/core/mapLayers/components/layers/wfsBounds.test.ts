import {describe, it, expect} from 'vitest';
import * as L from 'leaflet';
import {
    getBboxWithBuffer,
    getViewBbox,
    isViewOutsideFetchedBbox,
} from './wfsBounds';

/** Mapa s pevnými hranicemi – netřeba reálné DOM/leaflet rozhraní */
function mapWithBounds(west: number, south: number, east: number, north: number): L.Map {
    return {getBounds: () => L.latLngBounds([south, west], [north, east])} as unknown as L.Map;
}

describe('getBboxWithBuffer', () => {
    it('vrátí bbox s ~30% bufferem ve formátu pro GeoServer', () => {
        const map = mapWithBounds(13.5, 49.5, 14.5, 50.5);
        // extent 1°, buffer 1.3 → rozsah ±0.65° od středu
        expect(getBboxWithBuffer(map)).toBe('13.350000,49.350000,14.650000,50.650000,EPSG:4326');
    });

    it('ořízne souřadnice na platné rozsahy lat/lng', () => {
        const map = mapWithBounds(179.5, 89.5, 180.0, 90.0);
        // sever 90.075 → 90, východ 180.075 → 180
        expect(getBboxWithBuffer(map)).toBe('179.425000,89.425000,180.000000,90.000000,EPSG:4326');
    });
});

describe('formát bboxu', () => {
    it('zůstává lon,lat s EPSG:4326 – CRS:84 interní GeoServer nezvládá (vrací 0 záznamů)', () => {
        // Záměrně regresní pojistka: oficiální osy EPSG:4326 jsou lat,lon a svádí to
        // přepnout na CRS:84. Na naší instanci to ale znamená prázdné odpovědi, takže
        // bbox posíláme dál jako west,south,east,north + EPSG:4326.
        expect(getBboxWithBuffer(mapWithBounds(13.5, 49.5, 14.5, 50.5))).toMatch(/,EPSG:4326$/);
    });
});

describe('getViewBbox', () => {
    it('vrátí pohled bez bufferu', () => {
        expect(getViewBbox(mapWithBounds(13.5, 49.5, 14.5, 50.5)))
            .toBe('13.500000,49.500000,14.500000,50.500000,EPSG:4326');
    });
});

describe('isViewOutsideFetchedBbox', () => {
    const fetched = '13.350000,49.350000,14.650000,50.650000,EPSG:4326';

    it('vrátí false pro pohled uvnitř stažené oblasti', () => {
        expect(isViewOutsideFetchedBbox('13.500000,49.500000,14.500000,50.500000,EPSG:4326', fetched)).toBe(false);
    });

    it('vrátí false pro totožnou oblast', () => {
        expect(isViewOutsideFetchedBbox(fetched, fetched)).toBe(false);
    });

    it('vrátí true, jakmile pohled překročí kteroukoli hranici stažené oblasti', () => {
        // Buffer je vyčerpaný a stačí malý posun ven – to je signál k dotahu dat.
        expect(isViewOutsideFetchedBbox('13.500000,49.500000,14.700000,50.500000,EPSG:4326', fetched)).toBe(true);
        expect(isViewOutsideFetchedBbox('13.300000,49.500000,14.500000,50.500000,EPSG:4326', fetched)).toBe(true);
        expect(isViewOutsideFetchedBbox('13.500000,49.200000,14.500000,50.500000,EPSG:4326', fetched)).toBe(true);
        expect(isViewOutsideFetchedBbox('13.500000,49.500000,14.500000,50.800000,EPSG:4326', fetched)).toBe(true);
    });

    it('vrátí true na neparselní vstupy (raději dotaz navíc)', () => {
        expect(isViewOutsideFetchedBbox('nesmysl', fetched)).toBe(true);
        expect(isViewOutsideFetchedBbox('13.5,49.5,14.5,50.5,EPSG:4326', '')).toBe(true);
    });
});
