/**
 * Překlady názvů vrstev a skupin (LayerSwitcher) – čisté funkce bez Reactu.
 *
 * Názvy vrstev i skupin drží i18n (sekce `atlas.layers` v translation.json);
 * registry jen deklarují `id`. Klíč se odvozuje od id (viz funkce níže),
 * takže se při přidávání vrstvy nikam ručně nepíše – a sanity test
 * `layerLabels.test.ts` hlídá, že klíč existuje v cs (bez něj by se jevil
 * fallback `title`, tj. angličtina).
 *
 * Fallbacky: překlad → `title` definice → `id` (aby nikdy nevznikl prázdný
 * popisek). i18next vrací neznámý klíč jako string (escapeMissingKey),
 * proto kontrola `translated === key`.
 */

import type {TFunction} from 'i18next';
import type {LayerDefinition, LayerGroup} from '../types';

/** i18n klíč nadpisu vrstvy (odvozeno od id). */
export function layerTitleKey(layerId: string): string {
    return `atlas.layers.layer.${layerId}`;
}

/** i18n klíč názvu skupiny (odvozeno od id). */
export function groupTitleKey(groupId: string): string {
    return `atlas.layers.group.${groupId}`;
}

/** i18n klíč popisu skupiny (tooltip; nepovinný – bez něj se nepoužije). */
export function groupDescriptionKey(groupId: string): string {
    return `atlas.layers.group.${groupId}.description`;
}

/**
 * `t()` vrací neznámý klíč jako string (i18next default) – to bereme jako
 * „překlad chybí“. Překlad se ale hledá i přes fallback jazyk (fallbackLng
 * cs), proto tady nestačí porovnat výsledek s klíčem: neznámý klíč se
 * pozná tak, že `t()` vrací jeho řetězec beze změny – tj. nesmí se rovnat
 * ani překladu z cs. Spoleháme se na to, že cs překlad nikdy není shodný
 * s klíčem (kontrole existence v cs říká sanity test layerLabels.test.ts).
 */
function translate(t: TFunction, key: string): string | null {
    const translated = t(key as never);
    // prázdný string i vrácený neznámý klíč znamená „bez překladu“
    if (!translated || translated === key) return null;
    return translated;
}

/** Název vrstvy v aktivním jazyce; bez překladu fallback na `title`, pak `id`. */
export function getLayerTitle(layer: Pick<LayerDefinition, 'id' | 'title' | 'titleKey'>, t: TFunction): string {
    // prázdný title ošetřujeme zvlášť – ?? by ho pustil dál a vrstva by
    // zůstala bez popisku (přístupnostní popisek inputu)
    return translate(t, layer.titleKey ?? layerTitleKey(layer.id)) || layer.title || layer.id;
}

/** Název skupiny v aktivním jazyce; bez překladu fallback na `title`, pak `id`. */
export function getGroupTitle(group: Pick<LayerGroup, 'id' | 'title' | 'titleKey'>, t: TFunction): string {
    return translate(t, group.titleKey ?? groupTitleKey(group.id)) || group.title || group.id;
}

/**
 * Popis skupiny (tooltip hlavičky). Vrací `undefined`, když překlad ani
 * fallback `description` neexistují – volající pak zobrazí název.
 */
export function getGroupDescription(group: Pick<LayerGroup, 'id' | 'description'>, t: TFunction): string | undefined {
    return translate(t, groupDescriptionKey(group.id)) ?? group.description;
}
