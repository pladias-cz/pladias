/**
 * WfsLayerView – renders WFS (GeoJSON) layer from GeoServerConfig (service: 'WFS') in the registry.
 *
 * Fetches data from the GeoServer WFS endpoint and renders it as a vector layer.
 * Supports bbox parameter with buffer to reduce reloads on small map movements.
 * The downloaded area (`fetchedBbox`) is state, not a value read during render:
 * only that way its change (zoom / pan out of the buffered area) re-runs the
 * data effect. When it was a ref, `moveend` only removed the layer and data for
 * the new view were never fetched – points vanished after the first zoom.
 *
 * The component is imperative (returns null): it creates an L.GeoJSON layer directly
 * on the map from the useMap() context, because react-leaflet does not offer a declarative
 * counterpart for dynamic GeoJSON with its own pane and zoom-dependent point radius.
 */

import {useMap} from 'react-leaflet';
import * as L from 'leaflet';
import {useEffect, useRef, useState, useMemo} from 'react';
import {fetchWfsGeoJson} from '@/services/mapApi';
import {createResponseGuard, type ResponseGuard} from '../responseGuard';
import {logError, logInfo, logWarn} from '@/services/logger';
import type {LayerParams, WfsStyleOptions} from '../../types';
import type {GeoServerConfig} from '../../types/serviceConfig';
import {getBboxWithBuffer, getViewBbox, isViewOutsideFetchedBbox} from './wfsBounds';

export interface WfsLayerViewProps {
    /** Layer ID from the definition (basis for the pane name) */
    id: string;
    /** GeoServer service configuration – the dispatcher in Layer.tsx guarantees service: 'WFS' */
    service: GeoServerConfig;
    /** zIndex from layer definition – determines pane stacking */
    zIndex: number;
    /** Styling from layer definition (wfsStyle) */
    wfsStyle?: WfsStyleOptions;
    params: LayerParams;
    /** Visibility – the layer stays mounted, it only hides via style */
    visible: boolean;
}

/** Default styling for occurrence points */
const defaultPointStyle = {
    radius: 6,
    fillColor: '#e74c3c',
    color: '#c0392b',
    weight: 1,
    opacity: 0.8,
    fillOpacity: 0.7,
};

/**
 * Point radius at the given zoom – from radiusByZoom it finds the largest
 * zoom level that is <= the current zoom.
 */
function getRadiusForZoom(styleOptions: WfsStyleOptions | undefined, zoom: number): number {
    const radiusByZoom = styleOptions?.pointStyle?.radiusByZoom;
    if (!radiusByZoom) {
        return styleOptions?.pointStyle?.radius ?? defaultPointStyle.radius;
    }

    // Find the appropriate radius for current zoom
    // Sort zoom levels and find the largest one <= current zoom
    const zoomLevels = Object.keys(radiusByZoom).map(Number).sort((a, b) => a - b);
    let radius = styleOptions?.pointStyle?.radius ?? defaultPointStyle.radius;

    for (const zoomLevel of zoomLevels) {
        if (zoom >= zoomLevel) {
            radius = radiusByZoom[zoomLevel];
        } else {
            break;
        }
    }

    return radius;
}

/**
 * GeoServer odpověď, která odpovídá záznamům (`totalFeatures`/`numberMatched`),
 * ale `features` jsou prázdné – filtr nesedí s daty (`viewparams`, `cql_filter`).
 * Bez varování se to navenek tváří jako „taxon nemá žádné nálezy“.
 */
function logEmptyResponse(data: GeoJSON.FeatureCollection, url: string, layerId: string): void {
    const {totalFeatures, numberMatched} = data as GeoJSON.FeatureCollection & {
        totalFeatures?: number;
        numberMatched?: number;
    };
    const matched = totalFeatures ?? numberMatched ?? 0;
    if (matched > 0) {
        logWarn('WFS vrací nula features, ačkoliv dotaz odpovídá záznamům – nesedí filtr', {
            source: 'WfsLayerView', layerId, matched, url
        });
    }
}

/**
 * Data, která leží mimo aktuální pohled – geometrie nejsou v souřadnicích,
 * kterým mapa rozumí. Body se vykreslí, jen jsou nikde.
 */
function logDataOutsideView(layer: L.GeoJSON, map: L.Map, data: GeoJSON.FeatureCollection, layerId: string): void {
    const bounds = layer.getBounds();
    if (!bounds.isValid() || map.getBounds().intersects(bounds)) {
        return;
    }

    const {crs} = data as GeoJSON.FeatureCollection & { crs?: { properties?: { name?: string } } };
    logWarn('Data WFS vrstvy leží mimo aktuální pohled – souřadnice neodpovídají mapě', {
        source: 'WfsLayerView', layerId, bounds: bounds.toBBoxString(), crs: crs?.properties?.name
    });
}

export function WfsLayerView({id, service, zIndex, wfsStyle, params, visible}: WfsLayerViewProps) {
    const map = useMap();
    const layerRef = useRef<L.GeoJSON | null>(null);
    const visibleRef = useRef(visible);
    // Stráž nad pozdními odpověďmi: na rozdíl od SquaresOverlay se datový effect
    // přehrává při změně URL (bbox, viewParams TAXON_ID), takže guard musí přežít
    // re-runy efektu – zakládá se tedy lenivě uvnitř efektu.
    const guardRef = useRef<ResponseGuard | null>(null);

    /**
     * Oblast, pro niž byla data stažena (včetně bufferu), jako **stav**: jen tak
     * její změna přepočítá `wfsUrl` a přehraje datový efekt. Dokud to byl ref,
     * `moveend` (který spíná i zoom) způsobil jen `removeLayer` a nový dotaz
     * nikdy nevzešel – body po prvním zoomu zmizely a už se neobjevily.
     */
    const [fetchedBbox, setFetchedBbox] = useState<string | null>(() => getBboxWithBuffer(map));

    const config = service.config;

    // Keep refs in sync
    useEffect(() => {
        visibleRef.current = visible;
        if (layerRef.current) {
            if (visible) {
                layerRef.current.setStyle({opacity: 1, fillOpacity: 0.7});
            } else {
                layerRef.current.setStyle({opacity: 0, fillOpacity: 0});
            }
        }
    }, [visible]);

    // Listen to map moveend events and reload WFS data when bounds change significantly
    useEffect(() => {
        if (!map) return;

        const handleMoveEnd = () => {
            const viewBbox = getViewBbox(map);
            if (!viewBbox) return;

            // Pohled se stále vejde do stažené oblasti (s bufferem) → nedotahujeme.
            if (fetchedBbox !== null && !isViewOutsideFetchedBbox(viewBbox, fetchedBbox)) {
                return;
            }

            const nextBbox = getBboxWithBuffer(map);
            if (nextBbox === null || nextBbox === fetchedBbox) return;

            logInfo('Pohled vypadl ze stažené oblasti, dotahuji data WFS vrstvy', {source: 'WfsLayerView', layerId: id});
            setFetchedBbox(nextBbox);
        };

        // Use moveend event which fires after drag/zoom ends
        map.on('moveend', handleMoveEnd);

        // Stejná kontrola i hned po mountu: mezi renderem (počáteční bbox) a efektem
        // může kontejner dozrát do jiné velikosti – pohled pak přesahuje oblast,
        // pro niž se data stahovala. Vběhne-li do bufferu, žádný dotaz navíc nevznikne.
        handleMoveEnd();

        return () => {
            map.off('moveend', handleMoveEnd);
        };
    }, [map, id, fetchedBbox]);

    // Build WFS URL with parameters - memoized to avoid recalculating
    const wfsUrl = useMemo(() => {
        const baseUrl = service.baseUrl;
        const queryParams: Record<string, string> = {
            service: config.service || 'WFS',
            version: config.version || '1.0.0',
            request: 'GetFeature',
            typeName: config.typeName || '',
            outputFormat: config.outputFormat || 'application/json',
        };

        // Add viewParams if specified
        if (config.viewParams && config.viewParams.length > 0) {
            const viewParamsStr = config.viewParams
                .map((param: string) => {
                    let result = param;
                    if (params.taxonId !== undefined) {
                        result = result.replace('{taxonId}', String(params.taxonId));
                    }
                    if (params.squareCode !== undefined) {
                        result = result.replace('{squareCode}', String(params.squareCode));
                    }
                    return result;
                })
                .filter((param: string) => !param.includes('{'))
                .join(';');
            if (viewParamsStr) {
                queryParams.viewparams = viewParamsStr;
            }
        }

        // Oblast, pro niž se data stahují (buffer už zvážila `moveend` kontrola)
        if (fetchedBbox) {
            queryParams.bbox = fetchedBbox;
        }

        // Build final URL
        const url = new URL(baseUrl, window.location.origin);
        Object.entries(queryParams).forEach(([key, value]) => {
            if (value) {
                url.searchParams.set(key, value);
            }
        });

        return url.toString();
    }, [config, service.baseUrl, params, fetchedBbox]);

    // Fetch and create GeoJSON layer - ONLY depends on wfsUrl and map
    useEffect(() => {
        if (!wfsUrl || !map || layerRef.current) return;

        if (!guardRef.current) {
            guardRef.current = createResponseGuard();
        }
        const guard = guardRef.current;
        const token = guard.begin(wfsUrl);
        const controller = new AbortController();

        const fetchWfsData = async () => {
            try {
                const data = await fetchWfsGeoJson(wfsUrl, controller.signal);

                // Mezitím doběhl novější požadavek (jiná URL) nebo komponenta
                // odmontovala – odpověď se nesmí na mapě objevit.
                if (!guard.isCurrent(token, wfsUrl)) return;

                // Get style options from layer definition metadata or use defaults
                const styleOptions = wfsStyle;

                // Create a dedicated pane so layer stacking follows zIndex
                // (Leaflet vector layers have no zIndex option; within the default
                // overlayPane they stack by DOM insertion order, which is fetch-order)
                const paneName = `wfs-${id}`;
                if (!map.getPane(paneName)) {
                    const pane = map.createPane(paneName);
                    // 400 = default overlayPane z-index; offset by layer zIndex
                    pane.style.zIndex = String(400 + (zIndex ?? 0));
                }

                // Create GeoJSON layer with zoom-based radius
                const geoJsonLayer = L.geoJSON(undefined, {
                    pane: paneName,
                    pointToLayer: (_feature: GeoJSON.Feature, latlng: L.LatLngExpression) => {
                        const currentZoom = map.getZoom();
                        const radius = getRadiusForZoom(styleOptions, currentZoom);

                        return L.circleMarker(latlng, {
                            ...defaultPointStyle,
                            ...styleOptions?.pointStyle,
                            pane: paneName,
                            radius, // Override radius with zoom-based value
                        });
                    },
                    style: (styleOptions?.pathStyle || styleOptions?.style) as L.GeoJSONOptions['style'],
                    onEachFeature: styleOptions?.onEachFeature,
                });

                // Listen to zoom events to update marker sizes
                const updateRadiusOnZoom = () => {
                    const currentZoom = map.getZoom();
                    geoJsonLayer.eachLayer((layer: L.Layer) => {
                        if (layer instanceof L.CircleMarker) {
                            const radius = getRadiusForZoom(styleOptions, currentZoom);
                            layer.setRadius(radius);
                        }
                    });
                };

                map.on('zoomend', updateRadiusOnZoom);

                // Store cleanup function reference
                (geoJsonLayer as L.GeoJSON & { _zoomHandler?: () => void })._zoomHandler = updateRadiusOnZoom;

                if (data.features && data.features.length > 0) {
                    geoJsonLayer.addData(data);
                } else {
                    logEmptyResponse(data, wfsUrl, id);
                }

                // Apply initial visibility from ref before adding to map
                if (!visibleRef.current) {
                    geoJsonLayer.setStyle({opacity: 0, fillOpacity: 0});
                }

                geoJsonLayer.addTo(map);
                layerRef.current = geoJsonLayer;
                logDataOutsideView(geoJsonLayer, map, data, id);

            } catch (error) {
                // Zrušení kvůli změně parametrů/unmountu není chyba
                if (controller.signal.aborted) return;
                logError(error, {source: 'WfsLayerView', url: wfsUrl});
            }
        };

        fetchWfsData();

        // Cleanup on unmount
        return () => {
            guard.cancel();
            controller.abort();

            if (layerRef.current) {
                // Remove zoom listener
                const handler = (layerRef.current as L.GeoJSON & { _zoomHandler?: () => void })._zoomHandler;
                if (handler && map) {
                    map.off('zoomend', handler);
                }
                map.removeLayer(layerRef.current);
                layerRef.current = null;
            }
        };
    }, [wfsUrl, map, id, zIndex, wfsStyle]);  // ← Removed 'visible' from dependencies!

    return null;
}
