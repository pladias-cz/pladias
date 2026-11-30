import type {MapPreviewType} from '@/pages/atlas/MapPreview';
import {useLayerManager, Layer, MapCanvas, useResponsiveZoom} from '@/core/mapLayers';
import type {MapZoomBySize} from '@/core/mapLayers';
import {useMemo} from 'react';
import {useQuery} from '@tanstack/react-query';
import {getTaxonMapSettings} from '@/services/atlasApi';

// Map zoom constraints
const MIN_ZOOM = 6;
const MAX_ZOOM = 11;

/**
 * Výchozí zoom náhledu mapy podle šířky okna. `standard` je původní pevná hodnota
 * 7.5, doladí se jen tady (posun je pro každou mapu vlastní).
 */
const ZOOM_BY_SIZE: MapZoomBySize = {
    small: 7,
    standard: 7.3,
    large: 7.7,
};

interface MapComponentProps {
    type?: MapPreviewType;
    taxonId?: number;
}

/**
 * Layer configuration for each map preview type
 * Each type shows a different combination of layers
 *
 * Note: commonThreshold from taxon settings may affect layer visibility
 * - When commonThreshold is set, it indicates the taxon has common/rare status
 * - This can be used to show/hide certain occurrence layers based on business logic
 */
const MAP_TYPE_LAYERS: Record<MapPreviewType, string[]> = {
    1: [
        'osm',
        'technical_quadrants',
        'interactive_squares',
        'preprint_jisty',
        'preprint_nejisty',
        'preprint_common',
    ],
    2: [
        'osm',
        'technical_quadrants',
        'interactive_squares',
        'preprint_recent',
        'preprint_common_recent',
        'preprint_historical',
        'preprint_common_historical',
        'preprint_nejisty'
    ],
    3: [
        'osm',
        'technical_quadrants',
        'interactive_squares',
        'preprint_cultivated',
        'preprint_native',
        'preprint_introduced',
        'preprint_unknown'
    ],
    4: [
        'osm',
        'interactive_squares',
        'preprint_herb',
        'preprint_nonherb',
        'preprint_common_nonherb',
        'preprint_nejisty'

    ],
};

/**
 * Default visibility for each layer
 * Base layers always visible, occurrence layers depend on type
 */
const LAYER_DEFAULTS: Record<string, boolean> = {
    osm: true,
    technical_quadrants: true,
    preprint_nejisty: true,
    preprint_jisty: true,
    preprint_common: true,
};

/**
 * Get layers for the specified map type
 * @param type - Map preview type (1-4)
 * @returns Array of layer IDs for this type
 */
function getLayersForType(type: MapPreviewType): string[] {
    return MAP_TYPE_LAYERS[type] || MAP_TYPE_LAYERS[1];
}

/**
 * Get visibility overrides based on taxon settings
 * @param commonThreshold - Threshold value from taxon settings (null if not set)
 * @param type - Map preview type
 * @returns Object with layer ID as key and visibility as value
 */
function getVisibilityOverrides(
    commonThreshold: number | null | undefined,
    type: MapPreviewType
): Record<string, boolean> {
    const overrides: Record<string, boolean> = {};

    // Type 1: Hide preprint_common for taxa without commonThreshold
    if (type === 1 && !commonThreshold) {
        overrides['preprint_common'] = false;
    }

    // Type 4: Hide preprint_common_nonherb for taxa without commonThreshold
    if (type === 4 && !commonThreshold) {
        overrides['preprint_common_nonherb'] = false;
    }

    if (type === 2 && !commonThreshold) {
        overrides['preprint_common_historical'] = false;
        overrides['preprint_common_recent'] = false;
    }

    return overrides;
}

/**
 * Vrstvy, jejichž viditelnost závisí na `commonThreshold` z nastavení mapy taxonu.
 * Nesmí se montovat (= stahovat) dřív, než nastavení dojde: `Layer` mountuje
 * líně, takže by se prvním renderem jevily jako viditelné, vystřelily WFS dotaz
 * a vzápětí by je skryl `getVisibilityOverrides` – výsledek „data přišla, ale na
 * mapě nic není“.
 */
const THRESHOLD_DEPENDENT_LAYERS: ReadonlySet<string> = new Set([
    'preprint_common',
    'preprint_common_recent',
    'preprint_common_historical',
    'preprint_common_nonherb',
]);

/**
 * Vrstva závislá na `commonThreshold` se nesmí objevit, dokud nastavení mapy
 * nedojde – jinak by si vyzvedla data a hned je skryla (srovnej
 * `THRESHOLD_DEPENDENT_LAYERS`).
 */
function isLayerDeferred(layerId: string, settingsResolved: boolean): boolean {
    return !settingsResolved && THRESHOLD_DEPENDENT_LAYERS.has(layerId);
}

export function MapComponent({type = 1, taxonId}: MapComponentProps) {
    const center: [number, number] = [49.8, 15.7];
    // výchozí pohled podle šířky okna (kategorie šířky – ZOOM_BY_SIZE)
    const defaultZoom = useResponsiveZoom(ZOOM_BY_SIZE);

    // nastavení mapy taxonu – bez cache (sekce J), read-only (commonThreshold)
    const {data: mapSettings, isPending: isSettingsPending} = useQuery({
        queryKey: ['taxonMapSettings', taxonId],
        queryFn: () => getTaxonMapSettings(taxonId!),
        enabled: taxonId !== undefined,
    });

    // Get base layers for map type
    const baseLayers = useMemo(() => getLayersForType(type), [type]);

    // Get visibility overrides based on taxon settings
    const visibilityOverrides = useMemo(() => {
        if (!mapSettings) {
            return {};
        }
        return getVisibilityOverrides(mapSettings.commonThreshold, type);
    }, [mapSettings, type]);

    // Merge default visibility with overrides
    const layerVisibility = useMemo(() => {
        return {
            ...LAYER_DEFAULTS,
            ...visibilityOverrides,
        };
    }, [visibilityOverrides]);

    // CRITICAL FIX: Memoize layerParams to prevent WFS layer re-renders
    // Without this, a new object reference triggers WFS layer cleanup/re-fetch
    const layerParams = useMemo(
        () => taxonId !== undefined ? {taxonId} : undefined,
        [taxonId]
    );

    // Nastavení mapy teprve nabíhá → threshold vrstvy ještě nemontovat (ani
    // nedotazovat). Bez taxonu nastavení nikdy nedorazí, tam nic nečekáme.
    const settingsResolved = taxonId === undefined || !isSettingsPending;

    useLayerManager('previewMap', baseLayers, layerVisibility, layerParams);

    return (
        <div className="h-100 w-100">
            <MapCanvas
                center={center}
                zoom={defaultZoom}
                minZoom={Math.min(MIN_ZOOM, defaultZoom)}
                maxZoom={MAX_ZOOM}
                mapKey={String(taxonId ?? 'no-taxon')}
            >
                {/* Render layers from registry - encapsulation preserved */}
                {baseLayers.map(layerId => (
                    <Layer
                        key={layerId}
                        layerId={layerId}
                        params={layerParams}
                        visible={!isLayerDeferred(layerId, settingsResolved) && (layerVisibility[layerId] ?? true)}
                    />
                ))}
            </MapCanvas>
        </div>
    );
}
