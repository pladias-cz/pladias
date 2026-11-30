/**
 * MapCanvas – common MapContainer wrapper for all map views.
 *
 * Unifies the leaflet map initialization (MapContainer) in one place – common props
 * (scrollWheelZoom, zoomSnap, full-size style). leaflet.css is imported once in the entry point
 * (index.tsx, section M). The contents of the map
 * (layers, markers) are passed as children; the wrapper div and floating controls
 * remain with the specific map components.
 */

import {MapContainer} from 'react-leaflet';
import type {LatLngExpression, Map as LeafletMap} from 'leaflet';

/**
 * Krok, na který mapa přichytává zoom (0.25 dovolí i 7.25, 12.75 …). Leaflet jinak
 * jakýkoliv zoom za běhu srazí na celá čísla (`Map._limitZoom`), takže by se ani
 * ladění výchozího zoomu na čtvrtiny (`MapZoomBySize`) neprojevilo a pinch či
 * `fitBounds` by skočily na celek. Tlačítka +/−, kolečko i dvojité kliknutí zůstávají
 * po celých stupních (výchozí `zoomDelta` 1).
 */
export const MAP_ZOOM_SNAP = 0.1;

export interface MapCanvasProps {
    center: LatLngExpression;
    zoom: number;
    minZoom?: number;
    maxZoom?: number;
    /** Krok přichytávání zoomu; výchozí `MAP_ZOOM_SNAP`. */
    zoomSnap?: number;
    /** Remount key – a change re-creates the map (e.g. when switching square/taxon) */
    mapKey?: string | number;
    /** Ref to the leaflet map instance */
    mapRef?: React.Ref<LeafletMap>;
    children?: React.ReactNode;
}

export function MapCanvas({center, zoom, minZoom, maxZoom, zoomSnap = MAP_ZOOM_SNAP, mapKey, mapRef, children}: MapCanvasProps) {
    return (
        <MapContainer
            center={center}
            zoom={zoom}
            minZoom={minZoom}
            maxZoom={maxZoom}
            zoomSnap={zoomSnap}
            scrollWheelZoom={true}
            style={{height: '100%', width: '100%'}}
            key={mapKey}
            ref={mapRef}
        >
            {children}
        </MapContainer>
    );
}
