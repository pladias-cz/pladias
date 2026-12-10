import {useMemo, useCallback} from 'react';
import {useNavigate} from 'react-router-dom';

import {useLayerManager, useProjectLayers, MapCanvas, MapLayer, ProjectLayers, ExtentControl, useResponsiveZoom} from '@/core/mapLayers';
import type {MapZoomBySize} from '@/core/mapLayers';
import {LayerSwitcher} from '@/core/mapLayers/components/LayerSwitcher';
import './MapComponent.scss';

interface MapComponentProps {
    mapName?: string;
    center?: [number, number];
    /**
     * Přebití výchozího zoomu; bez něj se bere podle šířky okna (`ZOOM_BY_SIZE`).
     */
    initialZoom?: number;
    taxonId?: number;
}

// Define which layers this map should show and their defaults
const MAP_MAIN_LAYERS = [
    'osm',
    'opentopo',
    'ztm',
    'technical_quadrants',
    'technical_phytochorion',
    'interactive_squares',
    'gbif_quadrants_inaturalist',
    'inat_cbs_quadrants',
    'validation_semafor',
    'validation_common_3',
    'validation_common_2',
    'validation_common_1',
    'gbif_quadrants_other'];
const MAP_MAIN_DEFAULTS: Record<string, boolean> = {
    osm: true,
    opentopo: false,
    technical_quadrants: true,
    interactive_squares: true,
    gbif_quadrants_inaturalist: false,
    gbif_quadrants_other: false
};

/**
 * Výchozí zoom hlavní mapy podle šířky okna – mapa ČR má na velkém displeji
 * zabírat stejnou plochu komponenty jako na notebooku. `standard` je původní pevná
 * hodnota 8, doladí se jen tady (posun je pro každou mapu vlastní).
 */
const ZOOM_BY_SIZE: MapZoomBySize = {
    small: 7,
    standard: 7.3,
    large: 7.7,
};

export function MapComponent({
                                 mapName = 'mapMain',
                                 center = [49.5, 15.7],
                                 initialZoom,
                                 taxonId,
                             }: MapComponentProps) {
    const navigate = useNavigate();

    // Výchozí pohled: kategorie šířky okna, explicitní initialZoom má přednost
    // (hook se volá bez podmínky, jinak by se měnil počet hooků mezi rendery).
    const responsiveZoom = useResponsiveZoom(ZOOM_BY_SIZE);
    const defaultZoom = initialZoom ?? responsiveZoom;

    // Get project layers (dynamically loaded based on taxon)
    const {projectLayerIds} = useProjectLayers(mapName, taxonId);

    // Combine static and dynamic layer IDs for the layer switcher
    const allLayerIds = useMemo(() => {
        return [...MAP_MAIN_LAYERS, ...projectLayerIds];
    }, [projectLayerIds]);

    // Initialise static layers with per-component defaults
    useLayerManager(mapName, MAP_MAIN_LAYERS, MAP_MAIN_DEFAULTS);

    // Handle double-click on square - navigate to detail page
    const handleSquareDoubleClick = useCallback((squareId: string) => {
        if (taxonId) {
            navigate(`/atlas/mapDetail/${taxonId}/${squareId}`);
        }
    }, [taxonId, navigate]);

    // No need for useMapLayers - we render Layer components directly
    const mapContext = useMemo(() => (taxonId ? {taxonId} : {}), [taxonId]);

    return (
        <div className="h-100 w-100 position-relative">
            <MapCanvas
                center={center}
                zoom={defaultZoom}
                mapKey={mapName}
            >
                {/* návrat na výchozí pohled ČR (tlačítko „E“ pod tlačítky zoomu,
                    obdoba mapDetail a RecordMap) */}
                <ExtentControl center={center} zoom={defaultZoom}/>

                {/* Render static layers from registry with visibility subscription */}
                {MAP_MAIN_LAYERS.map(layerId => (
                    <MapLayer
                        key={layerId}
                        layerId={layerId}
                        mapName={mapName}
                        params={mapContext}
                        onSquareDoubleClick={layerId === 'interactive_squares' ? handleSquareDoubleClick : undefined}
                    />
                ))}

                {/* Dynamic project layers - rendered when taxonId is provided */}
                {taxonId && <ProjectLayers taxonId={taxonId} mapName={mapName}/>}
            </MapCanvas>

            {/* Layer Switcher - Shows all layer groups including dynamic project layers */}
            <LayerSwitcher
                mapName={mapName}
                layerIds={allLayerIds}
                defaultVisibility={MAP_MAIN_DEFAULTS}
            />
        </div>
    );
}

export default MapComponent;
