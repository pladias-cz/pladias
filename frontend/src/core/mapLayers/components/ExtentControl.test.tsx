/**
 * Testy tlačítka „E“ (extent): obal se přidá jako leaflet kontrola do rohu mapy
 * (tedy pod tlačítka zoomu v témže rohu), klik na ni vrátí mapu na zadaný výchozí
 * center/zoom, po změně props cílí na nové hodnoty a odmountování kontrolu z mapy
 * odebere (i s obalem z DOM).
 *
 * `useMap` z react-leaflet je mocknutý falešnou mapou – skutečnou leaflet mapu
 * jsdom neosahne (srov. ResultsMap.test.tsx). Samotná kontrola je reálná
 * (`L.Control.extend`), takže test ověří i třídy obalu, podle nichž obal umisťuje
 * a styluje leaflet.css. Vitest bez globals: nespouští auto-cleanup, proto ručně.
 */

import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import type {Control, Map as LeafletMap} from 'leaflet';
import {useMap} from 'react-leaflet';
import {ExtentControl} from './ExtentControl';
import '@/i18n/i18n';

vi.mock('react-leaflet', () => ({useMap: vi.fn()}));

/**
 * Falešná mapa: `addControl` si nechává vrátit obal kontroly (ten zakládá sama
 * komponenta, leaflet ho jen vkládá do rohu), takže do něj test nahlédne přes
 * `mounted`.
 */
function createMapStub() {
    const mounted: Array<{ control: Control; element: HTMLElement }> = [];

    const addControl = vi.fn((control: Control) => {
        const element = control.onAdd!({} as LeafletMap);
        mounted.push({control, element});
        document.body.appendChild(element);
    });
    const removeControl = vi.fn((control: Control) => {
        mounted.find(item => item.control === control)?.element.remove();
    });
    const setView = vi.fn();

    return {mounted, addControl, removeControl, setView};
}

function renderExtentControl(center: [number, number], zoom: number) {
    const map = createMapStub();
    vi.mocked(useMap).mockReturnValue(map as unknown as LeafletMap);
    const view = render(<ExtentControl center={center} zoom={zoom}/>);
    return {...view, map};
}

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('ExtentControl', () => {
    it('přidá obal do rohu s zoomem a vykreslí do něj tlačítko „E“', () => {
        const {map} = renderExtentControl([49.8, 15.5], 12);

        expect(map.addControl).toHaveBeenCalledTimes(1);
        const control = map.addControl.mock.calls[0][0] as Control;
        expect(control.options.position).toBe('topleft');

        // obal nese třídy leaflet kontroly – leaflet podle nich obal v rohu styluje
        // a skládá ho pod tlačítka zoomu
        expect(map.mounted[0].element).toHaveClass('leaflet-bar', 'leaflet-control', 'extent-control');

        const button = screen.getByRole('button', {name: 'Vrátit výchozí zobrazení mapy'});
        expect(button).toHaveTextContent('E');
    });

    it('vrátí mapu na výchozí center a zoom', () => {
        const {map} = renderExtentControl([49.8, 15.5], 12);

        fireEvent.click(screen.getByRole('button', {name: 'Vrátit výchozí zobrazení mapy'}));

        expect(map.setView).toHaveBeenCalledWith([49.8, 15.5], 12, {animate: true});
    });

    it('po změně výchozího pohledu cílí na nové hodnoty', () => {
        const {map, rerender} = renderExtentControl([49.8, 15.5], 12);

        rerender(<ExtentControl center={[50.2, 14.4]} zoom={14}/>);
        fireEvent.click(screen.getByRole('button', {name: 'Vrátit výchozí zobrazení mapy'}));

        expect(map.setView).toHaveBeenCalledWith([50.2, 14.4], 14, {animate: true});
        // obal se kvůli změně pohledu neznovu nevytváří – kontrola zůstává ta samá
        expect(map.addControl).toHaveBeenCalledTimes(1);
    });

    it('po odmountování kontrolu i s obalem odebere', () => {
        const {map, unmount} = renderExtentControl([49.8, 15.5], 12);
        const control = map.addControl.mock.calls[0][0] as Control;

        unmount();

        expect(map.removeControl).toHaveBeenCalledWith(control);
        expect(document.querySelector('.extent-control')).toBeNull();
    });
});
