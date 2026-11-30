/**
 * MapCanvas předává mapě krok přichytávání zoomu: defaultně `MAP_ZOOM_SNAP` (0.25,
 * aby mělo smysl ladit výchozí zoom i na čtvrtiny) a dá se přebít.
 *
 * `MapContainer` z react-leaflet je mocknutý jen aby zachytil props – skutečnou
 * leaflet mapu jsdom neosahne (srov. ResultsMap.test.tsx).
 */

import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MapCanvas, MAP_ZOOM_SNAP} from './MapCanvas';

vi.mock('react-leaflet', () => ({
    MapContainer: ({children, zoomSnap}: {children?: React.ReactNode; zoomSnap?: number}) => (
        <div data-testid="map-container" data-zoom-snap={zoomSnap}>{children}</div>
    ),
}));

afterEach(() => cleanup());

describe('MapCanvas', () => {
    it('dá mapě defaultně čtvrtinový krok zoomu', () => {
        render(<MapCanvas center={[49.8, 15.5]} zoom={12.25}/>);

        expect(screen.getByTestId('map-container')).toHaveAttribute('data-zoom-snap', String(MAP_ZOOM_SNAP));
    });

    it('nechá krok zoomu přebít', () => {
        render(<MapCanvas center={[49.8, 15.5]} zoom={12} zoomSnap={1}/>);

        expect(screen.getByTestId('map-container')).toHaveAttribute('data-zoom-snap', '1');
    });
});
