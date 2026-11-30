/**
 * ExtentControl
 *
 * Tlačítko „E“ (extent) – návrat mapy na její výchozí pohled (center/zoom, které
 * mapa dostala při vykreslení). Hodí se všude, kde se dá v mapě libovolně posouvat
 * a přibližovat (detail čtverce, detail záznamu).
 *
 * Přidává se jako skutečná leaflet kontrola do rohu mapy (defaultně vlevo nahoře):
 * leaflet si ji sám přiloží do stejného rohu pod tlačítka zoomu (+/−), která jsou
 * v něm přidána při inicializaci mapy. Odsazení rohu (např. posun o 50 px v
 * mapDetail) i okraje z leaflet.css tak platí i pro toto tlačítko – žádná magická
 * čísla na pozici.
 *
 * Obsah obalu kreslí React portálem (div má v péči leaflet), takže titulek zůstává
 * přeložitelný. Klik i kolo se přes `DomEvent` zastavují – bez toho by stisk tlačítka
 * vyvolal click na mapě (ve detailu záznamu návrh nové polohy) a kolo nad tlačítkem by
 * mapu odzoomovalo.
 */

import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {Control, DomEvent} from 'leaflet';
import type {ControlPosition, LatLngExpression} from 'leaflet';
import {useMap} from 'react-leaflet';
import {useTranslation} from 'react-i18next';
import './ExtentControl.scss';

interface ExtentControlProps {
    /** Výchozí pohled, na který se mapa po kliknutí na „E“ vrátí. */
    center: LatLngExpression;
    /** Výchozí level přiblížení (stejný jako při mountu mapy). */
    zoom: number;
    /** Roh mapy s tlačítky zoomu, pod které se tlačítko přilepí. */
    position?: ControlPosition;
}

/**
 * Obal kontroly – prázdný div, který komponenta předává leafletu (třídy z leaflet.css
 * z něj udělají bílý rámeček se stínem v rohu mapy); jeho obsah kreslí React.
 */
function createControlContainer(): HTMLDivElement {
    const element = document.createElement('div');
    element.className = 'leaflet-bar leaflet-control extent-control';
    return element;
}

export function ExtentControl({center, zoom, position = 'topleft'}: ExtentControlProps) {
    const map = useMap();
    const {t} = useTranslation();
    const title = t('common.map.resetView');

    // Obal držíme ve stavu, aby zůstal stabilní – používá ho portál i kontrola
    // přidaná do mapy. Cíl návratu (center/zoom) čte tlačítko přímo z props, proto
    // změna výchozího pohledu (nový čtverec, návrh polohy) obal znovu vytvářet
    // nemusí.
    const [container] = useState(createControlContainer);

    useEffect(() => {
        const ExtentLeafletControl = Control.extend({onAdd: () => container});
        const control = new ExtentLeafletControl({position});
        map.addControl(control);
        // Bez zastavení by klik na tlačítko vyvolal click na mapě (návrh nové polohy)
        // a kolo nad tlačítkem by mapu odzoomovalo.
        DomEvent.disableClickPropagation(container);
        DomEvent.disableScrollPropagation(container);

        return () => {
            map.removeControl(control);
        };
    }, [map, container, position]);

    return createPortal(
        <button
            type="button"
            className="extent-control__button"
            onClick={() => map.setView(center, zoom, {animate: true})}
            title={title}
            aria-label={title}
        >
            E
        </button>,
        container,
    );
}

export default ExtentControl;
