/**
 * Viditelnost skupin záznamů (PLADIAS/GBIF/iNaturalist) na mapě detailu a
 * viditelnost jejich kruhů prostorové přesnosti (bufferu).
 *
 * Stav drží MapDetail a předává se do InfoPanelu (dva checkboxy v hlavičkách
 * tabů) a do MapComponentu (filtr markerů / kreslení bufferu). Oboje se
 * perzistuje do user settings jako JSON seznam zdrojů – stejný vzor jako
 * viditelnost vrstev v useLayerManager. Ukládá se optimisticky; chybu ukládání
 * hlásí useUserSettings centrální danger notifikací.
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import {useUserSettings} from '@/hooks/useUserSettings';
import {getUserSetting} from '@/services/settingsApi';
import type {ProjectType} from '@/models/AtlasRecords';
import {
    ALL_BUFFERS_VISIBLE,
    ALL_SOURCES_VISIBLE,
    bufferedSourceIds,
    parseSavedBufferVisibility,
    parseSavedVisibility,
    visibleSourceIds,
    type RecordSourceBufferVisibility,
    type RecordSourceVisibility,
} from '../recordSources';

/** Backend klíč pro uložený výběr (snake_case konvence user settings). */
const RECORD_SOURCE_VISIBILITY_KEY = 'atlas_recordsourcevisibility_mapdetail';

/** Backend klíč pro uloženou viditelnost bufferu (kruhů přesnosti). */
const RECORD_BUFFER_VISIBILITY_KEY = 'atlas_recordbuffervisibility_mapdetail';

export function useRecordSourceVisibility() {
    const [visibleProjects, setVisibleProjects] = useState<RecordSourceVisibility>(ALL_SOURCES_VISIBLE);
    const [bufferVisibility, setBufferVisibility] = useState<RecordSourceBufferVisibility>(ALL_BUFFERS_VISIBLE);
    const {saveSetting} = useUserSettings();
    const initialized = useRef(false);

    // Načtení uloženého výběru jednou při mountu; neexistující/nevalidní
    // hodnota → zůstává výchozí stav (vše viditelné).
    useEffect(() => {
        if (initialized.current) return;
        initialized.current = true;

        getUserSetting(RECORD_SOURCE_VISIBILITY_KEY)
            .then(saved => {
                const parsed = parseSavedVisibility(saved);
                if (parsed) {
                    setVisibleProjects(parsed);
                }
            })
            .catch(() => {/* chyba načtení → zůstává výchozí stav */
            });

        getUserSetting(RECORD_BUFFER_VISIBILITY_KEY)
            .then(saved => {
                const parsed = parseSavedBufferVisibility(saved);
                if (parsed) {
                    setBufferVisibility(parsed);
                }
            })
            .catch(() => {/* chyba načtení → zůstává výchozí stav */
            });
    }, []);

    const toggleProjectVisibility = useCallback((project: ProjectType) => {
        const next = {...visibleProjects, [project]: !visibleProjects[project]};
        setVisibleProjects(next);
        // optimistické uložení – stav se v UI mění okamžitě
        void saveSetting(RECORD_SOURCE_VISIBILITY_KEY, JSON.stringify(visibleSourceIds(next)));
    }, [visibleProjects, saveSetting]);

    const toggleBufferVisibility = useCallback((project: ProjectType) => {
        const next = {...bufferVisibility, [project]: !bufferVisibility[project]};
        setBufferVisibility(next);
        void saveSetting(RECORD_BUFFER_VISIBILITY_KEY, JSON.stringify(bufferedSourceIds(next)));
    }, [bufferVisibility, saveSetting]);

    return {visibleProjects, toggleProjectVisibility, bufferVisibility, toggleBufferVisibility};
}
