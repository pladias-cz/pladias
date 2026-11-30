/**
 * Testy kategorie šířky pro výchozí zoom map: kategorie se čte z media query
 * (úzká → small, široká → large, mezi tím standard), hook vrací zoom dané
 * kategorie, po změně šířky se přepne a odmountováním odhlásí posluchače.
 *
 * `window.matchMedia` se nahrazuje fasádou nad proměnnou šířkou – stub ve
 * `src/test/setup.ts` (react-bootstrap) vrací „neodpovídá“ na každý dotaz, což na
 * ověření kategorií stačí akorát u standardu.
 */

import {act, renderHook} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {useMapZoomSize, useResponsiveZoom, ZOOM_SIZE_BREAKPOINTS} from './useResponsiveZoom';

/**
 * Fasáda nad `window.matchMedia`: `matches` se počítá z právě nastavené šířky,
 * `resize` změní šířku a spustí posluchače `change` (jako to dělá prohlížeč).
 */
function stubWindowWidth(initialWidth: number) {
    let width = initialWidth;
    const listeners = new Set<() => void>();

    const matchMedia = ((query: string) => ({
        media: query,
        get matches() {
            const min = /min-width: (\d+)px/.exec(query)?.[1];
            const max = /max-width: (\d+)px/.exec(query)?.[1];
            if (min !== undefined) return width >= Number(min);
            if (max !== undefined) return width <= Number(max);
            return false;
        },
        addEventListener: (_type: string, callback: () => void) => listeners.add(callback),
        removeEventListener: (_type: string, callback: () => void) => listeners.delete(callback),
    })) as unknown as typeof window.matchMedia;

    vi.stubGlobal('matchMedia', matchMedia);

    return {
        resize(next: number) {
            width = next;
            act(() => {
                listeners.forEach(callback => callback());
            });
        },
        listenerCount: () => listeners.size,
    };
}

const ZOOMS = {small: 7, standard: 8, large: 9};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('useMapZoomSize', () => {
    it('je standard mezi mezemi a na obou mezích', () => {
        stubWindowWidth(1366);
        expect(renderHook(() => useMapZoomSize()).result.current).toBe('standard');

        stubWindowWidth(ZOOM_SIZE_BREAKPOINTS.smallMax);
        expect(renderHook(() => useMapZoomSize()).result.current).toBe('standard');

        stubWindowWidth(ZOOM_SIZE_BREAKPOINTS.largeMin - 1);
        expect(renderHook(() => useMapZoomSize()).result.current).toBe('standard');
    });

    it('je small pod dolní mezí a large od horní meze', () => {
        stubWindowWidth(ZOOM_SIZE_BREAKPOINTS.smallMax - 1);
        expect(renderHook(() => useMapZoomSize()).result.current).toBe('small');

        stubWindowWidth(ZOOM_SIZE_BREAKPOINTS.largeMin);
        expect(renderHook(() => useMapZoomSize()).result.current).toBe('large');
    });

    it('přepne se při změně šířky okna a po odmountování odhlásí posluchače', () => {
        const resizer = stubWindowWidth(1366);
        const {result, unmount} = renderHook(() => useMapZoomSize());

        resizer.resize(ZOOM_SIZE_BREAKPOINTS.largeMin);
        expect(result.current).toBe('large');

        resizer.resize(ZOOM_SIZE_BREAKPOINTS.smallMax - 1);
        expect(result.current).toBe('small');

        unmount();
        expect(resizer.listenerCount()).toBe(0);
    });
});

describe('useResponsiveZoom', () => {
    it('vrátí zoom kategorie podle šířky okna', () => {
        const resizer = stubWindowWidth(1366);
        const {result} = renderHook(() => useResponsiveZoom(ZOOMS));

        expect(result.current).toBe(ZOOMS.standard);

        resizer.resize(1920);
        expect(result.current).toBe(ZOOMS.large);

        resizer.resize(1024);
        expect(result.current).toBe(ZOOMS.small);
    });
});
