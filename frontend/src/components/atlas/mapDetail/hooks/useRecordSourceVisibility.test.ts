import {cleanup, renderHook, waitFor, act} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {useRecordSourceVisibility} from './useRecordSourceVisibility';
import {ALL_BUFFERS_VISIBLE, ALL_SOURCES_VISIBLE} from '../recordSources';
import {getUserSetting, saveUserSetting} from '@/services/settingsApi';
import '@/i18n/i18n';

/**
 * Testy persistence viditelnosti zdrojů záznamů a viditelnosti bufferu:
 * uložený JSON seznam se načte při mountu, toggle optimisticky změní stav
 * a uloží aktuální výběr na svůj klíč. `@/services/settingsApi` je mocknuté,
 * aby hook běžel bez síťových volání.
 */

vi.mock('@/services/settingsApi', () => ({
    getUserSetting: vi.fn(async () => null),
    saveUserSetting: vi.fn(async (_key: string, value: string) => value),
    resetUserSettings: vi.fn(async () => undefined),
    isBooleanSetting: vi.fn(() => false),
    mapBackendKeyToStateKey: vi.fn((key: string) => key),
}));

const SETTING_KEY = 'atlas_recordsourcevisibility_mapdetail';
const BUFFER_SETTING_KEY = 'atlas_recordbuffervisibility_mapdetail';

/** getUserSetting podle klíče – zdroje a buffer mají vlastní uloženou hodnotu. */
function mockSettings(visibility: string | null, buffer: string | null) {
    vi.mocked(getUserSetting).mockImplementation(async (key: string) =>
        key === BUFFER_SETTING_KEY ? buffer : visibility);
}

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('useRecordSourceVisibility', () => {
    it('načte uložený výběr z user settings', async () => {
        mockSettings('["pladias"]', null);
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => {
            expect(result.current.visibleProjects).toEqual({pladias: true, gbif: false, inaturalist: false, cbs: false});
        });
        expect(getUserSetting).toHaveBeenCalledWith(SETTING_KEY);
    });

    it('bez uložené hodnoty použije výchozí stav (vše viditelné)', async () => {
        mockSettings(null, null);
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => expect(getUserSetting).toHaveBeenCalledWith(SETTING_KEY));
        expect(result.current.visibleProjects).toEqual({pladias: true, gbif: true, inaturalist: true, cbs: true});
    });

    it('nevalidní uložená hodnota znamená výchozí stav', async () => {
        mockSettings('{"pladias":true}', null);
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => expect(getUserSetting).toHaveBeenCalledWith(SETTING_KEY));
        expect(result.current.visibleProjects).toEqual({pladias: true, gbif: true, inaturalist: true, cbs: true});
    });

    it('toggle přepne stav a uloží JSON seznam viditelných zdrojů', async () => {
        mockSettings(null, null);
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => expect(getUserSetting).toHaveBeenCalledWith(SETTING_KEY));

        act(() => result.current.toggleProjectVisibility('gbif'));
        expect(result.current.visibleProjects).toEqual({pladias: true, gbif: false, inaturalist: true, cbs: true});
        expect(saveUserSetting).toHaveBeenCalledWith(
            SETTING_KEY,
            JSON.stringify(['pladias', 'inaturalist', 'cbs']),
        );
    });

    it('chyba ukládání nevrátí stav zpět (optimistická aktualizace)', async () => {
        mockSettings(null, null);
        vi.mocked(saveUserSetting).mockRejectedValue(new Error('network'));
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => expect(getUserSetting).toHaveBeenCalledWith(SETTING_KEY));

        act(() => result.current.toggleProjectVisibility('inaturalist'));
        expect(result.current.visibleProjects).toEqual({pladias: true, gbif: true, inaturalist: false, cbs: true});
        // chybu hlásí centrálně useUserSettings (notifikace), stav zůstává
    });

    it('uložený výběr bufferu se načte při mountu', async () => {
        mockSettings(null, '["pladias","gbif"]');
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => {
            expect(result.current.bufferVisibility).toEqual({pladias: true, gbif: true, inaturalist: false, cbs: false});
        });
        expect(getUserSetting).toHaveBeenCalledWith(BUFFER_SETTING_KEY);
    });

    it('bez uloženého bufferu je výchozí stav vše zapnutý', async () => {
        mockSettings(null, null);
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => expect(getUserSetting).toHaveBeenCalledWith(BUFFER_SETTING_KEY));
        expect(result.current.bufferVisibility).toEqual(ALL_BUFFERS_VISIBLE);
    });

    it('nevalidní uložený buffer znamená výchozí stav', async () => {
        mockSettings(null, '{"pladias":true}');
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => expect(getUserSetting).toHaveBeenCalledWith(BUFFER_SETTING_KEY));
        expect(result.current.bufferVisibility).toEqual(ALL_BUFFERS_VISIBLE);
    });

    it('toggle bufferu přepne stav a uloží JSON na vlastní klíč, viditelnost zdrojů nechá být', async () => {
        mockSettings(null, null);
        const {result} = renderHook(() => useRecordSourceVisibility());
        await waitFor(() => expect(getUserSetting).toHaveBeenCalledWith(BUFFER_SETTING_KEY));

        act(() => result.current.toggleBufferVisibility('cbs'));
        expect(result.current.bufferVisibility).toEqual({pladias: true, gbif: true, inaturalist: true, cbs: false});
        expect(saveUserSetting).toHaveBeenCalledWith(
            BUFFER_SETTING_KEY,
            JSON.stringify(['pladias', 'gbif', 'inaturalist']),
        );
        expect(result.current.visibleProjects).toEqual(ALL_SOURCES_VISIBLE);
    });
});
