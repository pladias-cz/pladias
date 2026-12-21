import type {AutocompleteProvider} from './AutocompleteProvider';
import {searchMainGroupTaxa} from '@/services/taxonApi';
import type {TaxonId} from '@/models/TaxonId';

/**
 * Našeptávač filtru „hlavní skupina“ – taxony vyšších ranků, než nabízí
 * `createTaxaImportableProvider` (rod a níže). Které ranky to jsou rozhoduje
 * konfigurace instance (`atlas.mainGroupTaxonRanks`).
 */
export function createTaxaMainGroupProvider(placeholder: string): AutocompleteProvider<TaxonId> {
    return {
        placeholder,
        minLength: 2,

        async search(query, signal): Promise<TaxonId[]> {
            return searchMainGroupTaxa(query, signal);
        },

        label(item: TaxonId): string {
            return item.nameLat;
        },
    };
}
