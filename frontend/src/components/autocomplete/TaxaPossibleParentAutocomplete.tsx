import {useMemo} from 'react';
import {useTranslation} from 'react-i18next';
import type {AutocompleteProvider} from '@/components/autocomplete/AutocompleteProvider';
import type {TaxonId} from '@/models/TaxonId';
import {Autocomplete} from '@/components/autocomplete/Autocomplete';
import {searchPossibleTaxonParents} from '@/services/taxonApi';

interface Props {
    taxonId: number;
    /** true (výchozí) – po výběru se input vyčistí; false – výběr zůstává do potvrzení akcí. */
    clearOnSelect?: boolean;
    onSelect: (parent: TaxonId | null) => void;
}

function createPossibleParentsProvider(
    taxonId: number,
    placeholder: string
): AutocompleteProvider<TaxonId> {
    return {
        placeholder,
        minLength: 2,

        label(taxon) {
            return taxon.nameLat;
        },

        async search(query: string, signal?: AbortSignal) {
            return searchPossibleTaxonParents(taxonId, query, signal);
        },
    };
}

export default function TaxaPossibleParentAutocomplete({
                                                           taxonId,
                                                           clearOnSelect = true,
                                                           onSelect,
                                                       }: Props) {
    const {t} = useTranslation();
    const placeholder = t('common.autocomplete.possibleParentsPlaceholder');

    // Provider musí být stabilní – nové zavolání při každém renderu by měnilo
    // queryKey hledání a useQuery by refetchoval při každém stisknutí klávesy.
    const provider = useMemo(
        () => createPossibleParentsProvider(taxonId, placeholder),
        [taxonId, placeholder],
    );

    return (
        <Autocomplete<TaxonId>
            id={`taxa-possible-parent-${taxonId}`}
            provider={provider}
            cacheKey={taxonId}
            clearOnSelect={clearOnSelect}
            onSelect={onSelect}
        />
    );
}
