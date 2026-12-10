/**
 * LayerSwitcher Component
 *
 * Přepínač vrstev mapy. Sbalený zabírá jen malou poloprůhlednou ikonku v levém
 * horním rohu mapy; panel se stromem vrstev (skupina → vrstva) se rozbalí při
 * najetí myší, kliknutím na ikonku nebo získáním fokusu a po opuštění myší
 * (fokusem mimo) se vždy zase sbalí. Panel je podmíněně vykreslený, takže
 * sbalený přepínač nezabírá žádnou plochu mapy (dříve zůstával roztáhnutý
 * na výšku skrytého stromu).
 *
 * Podporuje skupiny vrstev:
 * - mutuallyExclusive (radio) – např. Base Maps
 * - ostatní (checkbox) – např. Occurrences, Projects
 * - dynamické vrstvy (project_*) mimo statický registr
 *
 * Skupina s alespoň jednou zapnutou vrstvou je zvýrazněná barvou (obdoba
 * ExportTraitList). Skupiny s příznakem bulkToggle (Projects) mají v hlavičce
 * navíc checkbox (de)select all.
 */

import {useState, useCallback, useMemo, type FocusEvent} from 'react';
import {useTranslation} from 'react-i18next';
import {useLayerManager, type LayerDefinition, layerGroups, getLayerDefinition, useLayerStore} from '../index';
import {getGroupDescription, getGroupTitle, getLayerTitle, groupTitleKey} from '../registry/layerLabels';

interface LayerSwitcherProps {
    mapName: string;
    layerIds?: string[];
    defaultVisibility?: Record<string, boolean>;
}

interface LayerGroupItem {
    id: string;
    /** i18n klíč názvu skupiny (překlopí se při renderu – živá změna jazyka). */
    titleKey: string;
    /** Fallback název (bez překladu). */
    title: string;
    description?: string;
    children: LayerDefinition[];
    mutuallyExclusive?: boolean;
    defaultExpanded?: boolean;
    bulkToggle?: boolean;
}

export function LayerSwitcher({mapName, layerIds, defaultVisibility}: LayerSwitcherProps) {
    const {t} = useTranslation();
    const layerManager = useLayerManager(mapName, layerIds, defaultVisibility);
    const [isExpanded, setIsExpanded] = useState(false);
    // Stavy vrstev dané mapy: titulky dynamických vrstev (project_*) se do store
    // dostanou až asynchronně (useProjectLayers je registruje v effectu), proto
    // hodnotu čteme přímo – musí být i v deps groupItems mema, aby se změna
    // store (nový titulek) projevila v panelu, nejen vyvolala re-render.
    const layerStates = useLayerStore(state => state.layers[mapName]);

    // Initialize open groups based on layerGroups config
    const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
        const initial: Record<string, boolean> = {};
        layerGroups.forEach(group => {
            initial[group.id] = group.defaultExpanded ?? false;
        });
        return initial;
    });

    // Build groups based on requested layer IDs and layerGroups structure
    const groupItems = useMemo(() => {
        if (!layerIds || layerIds.length === 0) return [];

        // Create a map of layerId -> groupId by iterating through layerGroups
        const layerToGroupMap = new Map<string, string>();
        layerGroups.forEach(group => {
            group.children?.forEach(layer => {
                layerToGroupMap.set(layer.id, group.id);
            });
        });

        // Build layer definitions, handling both static and dynamic layers
        const layersToShow: LayerDefinition[] = layerIds.map(id => {
            // Try to get from registry first
            const staticDef = getLayerDefinition(id);
            if (staticDef) return staticDef;

            // For dynamic layers (e.g., project_*), get title from layer state
            // (registered asynchronously by useProjectLayers once projects load)
            const stateTitle = layerStates?.[id]?.title;
            let title: string;

            if (id.startsWith('project_')) {
                // Titulek projektové vrstvy: název projektu
                // (a počet záznamů) ze stavu vrstvy. Dokud useProjectLayers vrstvu
                // ve store nezaregistrovalo, fallback na ID projektu.
                const name = stateTitle ?? id.replace('project_', '');
                title = `${name}`;
            } else {
                title = stateTitle ?? id;
            }

            // Create minimal layer definition for dynamic layers
            // Only display properties - actual rendering is handled by ProjectLayers component
            return {
                id,
                title,
                type: 'wms',
                service: {
                    type: 'geoserver',
                    baseUrl: '',
                    config: {
                        service: 'WMS',
                        version: '1.3.0',
                        layers: '',
                        transparent: true,
                        format: 'image/png',
                    }
                },
                defaultVisible: true,
                supportsTaxon: false,
                supportsYear: false,
                attribution: '',
                description: 'Dynamic project layer',
                zIndex: 9,
            };
        });

        // Group layers by their assigned group
        const groupsMap = new Map<string, LayerDefinition[]>();

        for (const layer of layersToShow) {
            let groupId = layerToGroupMap.get(layer.id);

            // Assign dynamic project layers to 'project' group
            if (!groupId && layer.id.startsWith('project_')) {
                groupId = 'project';
            }

            groupId = groupId || 'other';
            const existing = groupsMap.get(groupId) || [];
            existing.push(layer);
            groupsMap.set(groupId, existing);
        }

        // Build final group items with metadata from layerGroups. Název se
        // nepřekládá tady – groupItems memo by bez jazyka v deps drželo starý
        // překlad; titulek se překládá až při renderu (getGroupTitle).
        return Array.from(groupsMap.entries())
            .map(([id, children]) => {
                const group = layerGroups.find(g => g.id === id);
                return {
                    id,
                    title: group?.title || id,
                    titleKey: group?.titleKey ?? groupTitleKey(id),
                    description: group?.description,
                    children,
                    mutuallyExclusive: group?.mutuallyExclusive ?? false,
                    defaultExpanded: group?.defaultExpanded ?? false,
                    bulkToggle: group?.bulkToggle ?? false,
                };
            })
            .filter(group => group.children.length > 0); // Only show groups with layers
    }, [layerIds, layerStates]);

    const toggleGroup = (groupId: string) => {
        setOpenGroups(prev => ({...prev, [groupId]: !prev[groupId]}));
    };

    const handleLayerToggle = useCallback((layerId: string) => {
        layerManager.toggleLayer(layerId);
        // Auto-save immediately after toggle
        layerManager.saveState();
    }, [layerManager]);

    // Hromadné (de)select all pro skupinu s bulkToggle: nic/část zapnuto → vybrat
    // vše, vše zapnuto → zrušit vše (checkbox v hlavičce skupiny).
    const handleGroupToggleAll = useCallback((group: LayerGroupItem) => {
        const allVisible = group.children.every(layer => layerManager.isLayerVisible(layer.id));
        group.children.forEach(layer => layerManager.setLayerVisible(layer.id, !allVisible));
        layerManager.saveState();
    }, [layerManager]);

    // Focus zůstal uvnitř přepínače (např. přechod z ikonky do panelu) – panel necháme otevřený.
    const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setIsExpanded(false);
    };

    const renderLayerItem = (layer: LayerDefinition, groupId: string, isMutuallyExclusive: boolean = false) => {
        const isVisible = layerManager.isLayerVisible(layer.id);
        // název se překládá až při renderu – změna jazyka (changeLanguage)
        // přepne i název vrstvy bez reloadu
        const layerTitle = getLayerTitle(layer, t);

        return (
            <label
                key={layer.id}
                className={`layer-switcher__layer${isVisible ? ' layer-switcher__layer--selected' : ''}`}
            >
                <input
                    type={isMutuallyExclusive ? 'radio' : 'checkbox'}
                    className="form-check-input"
                    name={isMutuallyExclusive ? `layer-switcher-${mapName}-${groupId}` : undefined}
                    checked={isVisible}
                    onChange={() => handleLayerToggle(layer.id)}
                />
                <span className="layer-switcher__layer-title" title={layerTitle}>
                    {layerTitle}
                </span>
            </label>
        );
    };

    const renderGroupItem = (group: LayerGroupItem) => {
        const isOpen = openGroups[group.id] ?? group.defaultExpanded ?? false;
        if (group.children.length === 0) return null;

        const groupTitle = getGroupTitle(group, t);
        const groupDescription = getGroupDescription(group, t) ?? groupTitle;

        // Skupina s alespoň jednou zapnutou vrstvou je zvýrazněná barvou
        // (obdoba ExportTraitList).
        const hasActiveLayer = group.children.some(layer => layerManager.isLayerVisible(layer.id));
        // Checkbox (de)select all v hlavičce – jen pro skupiny s bulkToggle
        // (Projects); zaškrtnut = vše viditelné, indeterminate = část viditelná.
        const allVisible = group.children.every(layer => layerManager.isLayerVisible(layer.id));

        return (
            <div key={group.id} className="layer-switcher__group">
                <div className="layer-switcher__group-header-row">
                    <button
                        type="button"
                        className={`layer-switcher__group-header${hasActiveLayer ? ' layer-switcher__group-header--selected' : ''}`}
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={isOpen}
                        title={groupDescription}
                    >
                        <i className="bi bi-chevron-right layer-switcher__chevron" aria-hidden="true"></i>
                        <span className="layer-switcher__group-title">{groupTitle}</span>
                    </button>
                    {group.bulkToggle && (
                        <input
                            type="checkbox"
                            className="form-check-input layer-switcher__bulk-toggle"
                            checked={allVisible}
                            ref={(el) => {
                                if (el) el.indeterminate = hasActiveLayer && !allVisible;
                            }}
                            onChange={() => handleGroupToggleAll(group)}
                            aria-label={t('atlas.layerSwitcher.selectAll')}
                            title={t('atlas.layerSwitcher.selectAll')}
                        />
                    )}
                </div>
                {isOpen && (
                    <div className="layer-switcher__layers">
                        {group.children.map(layer =>
                            renderLayerItem(layer, group.id, group.mutuallyExclusive)
                        )}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div
            className={`layer-switcher${isExpanded ? ' layer-switcher--expanded' : ''}`}
            onMouseEnter={() => setIsExpanded(true)}
            onMouseLeave={() => setIsExpanded(false)}
            onFocus={() => setIsExpanded(true)}
            onBlur={handleBlur}
        >
            <button
                type="button"
                className="layer-switcher__toggle"
                onClick={() => setIsExpanded(true)}
                aria-expanded={isExpanded}
                aria-label={t('atlas.layerSwitcher.toggle')}
                title={t('atlas.layerSwitcher.toggle')}
            >
                <i className="bi bi-stack" aria-hidden="true"></i>
            </button>
            {isExpanded && (
                <div className="layer-switcher__panel">
                    {groupItems.map(renderGroupItem)}
                </div>
            )}
        </div>
    );
}

export default LayerSwitcher;
