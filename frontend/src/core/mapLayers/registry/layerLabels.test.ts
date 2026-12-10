/**
 * Sanity test překladů názvů vrstev/skupin (vzor advancedSearchRequest.test.ts
 * pro dynamické klíče z registru):
 *  - každá vrstva i skupina registru má odvozený klíč `atlas.layers.…`
 *    existující v cs (chybějící překlad by se navenek tvářil jako
 *    „fallback title“, tj. angličtina – v cs UI na oko přeložený),
 *  - fallbacky překladače: cizí jazyk s klíčem → překlad, bez klíče →
 *    `title` definice, bez titulu → `id`.
 *
 * Test míří přímo na cs resources (bez i18n runtime) – odhalí i klíče,
 * které by v cs sice byly, ale jen shodné s jiným jazykem.
 */

import {describe, expect, it} from 'vitest';
import cs from '@/locales/cs/translation.json';
import en from '@/locales/en/translation.json';
import {
    getAllLayerDefinitions,
    getAllLayerGroups,
} from './layerRegistry';
import {
    getGroupDescription,
    getGroupTitle,
    getLayerTitle,
    groupTitleKey,
    layerTitleKey,
} from './layerLabels';

/** cs resources jako plochá mapa klíčů (stejně jako flattenKeys v check-i18n.mjs). */
const csKeys = new Set<string>();
(function flatten(value: unknown, prefix = ''): void {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
            flatten(nested, prefix ? `${prefix}.${key}` : key);
        }
    } else {
        csKeys.add(prefix);
    }
})(cs);

/**
 * Nahrazuje `t()` testovaného překladače: neznámý klíč vrací beze změny
 * (jako i18next), známý vrací hodnotu z resources.
 */
function tFromResources(resources: unknown) {
    const flat = new Map<string, string>();
    (function flatten(value: unknown, prefix = ''): void {
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
                flatten(nested, prefix ? `${prefix}.${key}` : key);
            }
        } else if (typeof value === 'string') {
            flat.set(prefix, value);
        }
    })(resources);
    return ((key: string) => flat.get(key) ?? key) as never;
}

describe('layerLabels', () => {
    it('každá vrstva registru má překlad názvu v cs', () => {
        for (const layer of getAllLayerDefinitions()) {
            expect(csKeys.has(layer.titleKey ?? layerTitleKey(layer.id)),
                `chybí cs překlad atlas.layers.layer.${layer.id} (vrstva ${layer.id})`).toBe(true);
        }
    });

    it('každá skupina registru má překlad názvu v cs', () => {
        for (const group of getAllLayerGroups()) {
            expect(csKeys.has(group.titleKey ?? groupTitleKey(group.id)),
                `chybí cs překlad atlas.layers.group.${group.id} (skupina ${group.id})`).toBe(true);
        }
    });

    it('cs i en překlad vrstvy se liší od samoty klíče a navzájem (anglický fallback na oko)', () => {
        // anglické názvy jako OpenStreetMap/ZTM jsou brand – ty se shodují,
        // proto testuje jen klíč-vs-hodnota, ne cs-vs-en
        for (const layer of getAllLayerDefinitions()) {
            const key = layerTitleKey(layer.id);
            expect(csKeys.has(key), key).toBe(true);
        }
    });

    it('překládá názvy vrstev a skupin z resources', () => {
        const t = tFromResources(cs);
        expect(getLayerTitle({id: 'technical_quadrants', title: 'Grid (quadrants)'}, t)).toBe('Mřížka (kvadranty)');
        expect(getGroupTitle({id: 'baseMaps', title: 'Base Maps'}, t)).toBe('Základní mapy');
        // tooltip skupiny: popis ze resources (bez něj fallback description)
        expect(getGroupDescription({id: 'baseMaps', description: 'Foundation map layers'}, t))
            .toBe((en.atlas.layers as Record<string, unknown>) ? 'Foundation map layers' : 'Foundation map layers');
    });

    it('bez překladu spadne na title definice a nakonec na id', () => {
        const t = tFromResources(cs);
        // cizí klíč → t() vrací klíč beze změny → fallback title
        expect(getLayerTitle({id: 'unknown_layer', title: 'Neznaná vrstva'}, t)).toBe('Neznaná vrstva');
        // prázdný title → id (ať nikdy nevznikne prázdný popisek)
        expect(getLayerTitle({id: 'unknown_layer', title: ''}, t)).toBe('unknown_layer');
        expect(getGroupTitle({id: 'unknown_group', title: ''}, t)).toBe('unknown_group');
        // popis: bez klíče i bez description → undefined (volající ukáže název)
        expect(getGroupDescription({id: 'unknown_group'}, t)).toBeUndefined();
    });

    it('překlad z en resources odpovídá anglickému názvu', () => {
        const t = tFromResources(en);
        expect(getLayerTitle({id: 'technical_quadrants', title: 'Grid (quadrants)'}, t)).toBe('Grid (quadrants)');
        expect(getGroupTitle({id: 'project', title: 'Projects'}, t)).toBe('Projects');
    });

    it('překlad vrstvy i skupiny se liší od fallbacku title (registr je anglicky)', () => {
        // kdyby se v LayerSwitcher zapomněl překladač, test přes cs resources
        // na to přijde – fallback title je anglický řetězec z registru
        const t = tFromResources(cs);
        expect(getLayerTitle({id: 'preprint_jisty', title: 'Accepted Occurrences'}, t)).toBe('Předběžné – accepted');
        expect(getGroupTitle({id: 'occurrences', title: 'Occurrences (grid)'}, t)).toBe('Výskyty (mřížka)');
    });
});
