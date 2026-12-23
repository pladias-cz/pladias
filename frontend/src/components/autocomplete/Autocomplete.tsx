import {AsyncTypeahead} from 'react-bootstrap-typeahead';
import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {useTranslation} from 'react-i18next';
import type {Option} from 'react-bootstrap-typeahead/types/types';
import type {AutocompleteProvider} from './AutocompleteProvider';
import {isAbortError} from '@/services/apiClient';
import {notifyApiError} from '@/stores/notificationStore';


interface Props<T> {
    /** DOM id typeaheadu – unikátní v rámci stránky (povinný pro a11y, `aria-owns`). */
    id: string;
    provider: AutocompleteProvider<T>;
    cacheKey: number;
    autoFocus?: boolean;
    /**
     * true (výchozí) – po výběru se hodnota předá `onSelect` a input se okamžitě
     * vyprázdní; pro pole, kde výběr rovnou něco udělá a hodnota se dál neukazuje
     * (vyhledávání v hlavním menu, výběr taxonu ve správě taxonů).
     *
     * false – výběr zůstává v inputu, dokud uživatel nenapíše nový text nebo
     * nesmaže tlačítkem ×; pro pole, u kterých se hodnota potvrzuje tlačítkem
     * (přesun taxonu, hromadná editace). Bez toho by výběr zmizel a uživatel
     * nevěděl, že už něco vybral – tlačítko akce zůstalo disabled „bez důvodu“.
     */
    clearOnSelect?: boolean;
    onSelect: (value: T | null) => void;
}

/**
 * Jeden typeahead nad `AutocompleteProviderem` – jediná cesta, jak se v aplikaci
 * vybírá z velkého číselníku taxonů. Chování po výběru řídí `clearOnSelect`.
 *
 * Internal state typeaheadu drží text inputu; `selected` držíme jen proto, abychom
 * ho po výběru *nechali* zobrazit: `componentDidUpdate` přepíše text inputu na
 * název výběru při *změně* řízeného `selected` ([] → [položka]) a na prázdný text
 * při zpětné změně ([položka] → []). Psaní do inputu typeahead sám zahodí výběr
 * a přes `onChange` zavolá `onSelect(null)`, proto input zůstává i po výběru
 * plně editovatelný.
 */
export function Autocomplete<T extends Option>({
                                                   id,
                                                   provider,
                                                   cacheKey,
                                                   autoFocus = false,
                                                   clearOnSelect = true,
                                                   onSelect,
                                               }: Props<T>) {
    const {t} = useTranslation();
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState<T[]>([]);
    const minLength = provider.minLength ?? 2;

    // Hledání deklarativně (sekce J): dotaz klíčovaný zadaným textem. Čtení
    // `signal` v queryFn zajišťuje zrušení zastaralých hledání i rozjetého
    // dotazu po odmontování (odhlášení posledního observeru abortuje fetch).
    const {data, isFetching} = useQuery({
        queryKey: ['autocomplete', provider.placeholder, cacheKey, query],
        queryFn: async ({signal}) => {
            try {
                return await provider.search(query, signal);
            } catch (err) {
                // přerušené hledání (novější text / unmount) není chyba
                if (!isAbortError(err)) {
                    notifyApiError(err, t('common.autocomplete.searchFailed'));
                }
                throw err;
            }
        },
        enabled: query.length >= minLength,
        placeholderData: (previous, previousQuery) => {
            // Výsledky předchozího hledání zůstávají v nabídce, dokud nové
            // nedoběhne (jako dřív); po přepnutí kontextu (jiný cacheKey /
            // provider) se nabídka zahodí.
            return previousQuery?.queryKey[1] === provider.placeholder
            && previousQuery.queryKey[2] === cacheKey
                ? previous
                : undefined;
        },
    });

    const handleChange = (selections: Option[]) => {
        const value = (selections[0] as T) ?? null;
        onSelect(value);
        if (value == null || clearOnSelect) {
            setSelected([]);
            return;
        }

        // Nová reference pole – typeahead podle ní přepíše text inputu na název
        // výběru (deep-equal pole změna není).
        setSelected([value]);
    };

    return (
        <AsyncTypeahead
            id={id}
            useCache={false}
            isLoading={isFetching}
            minLength={minLength}
            onSearch={setQuery}
            options={data ?? []}
            labelKey={(o) => provider.label(o as T)}
            onChange={handleChange}
            selected={selected}
            placeholder={provider.placeholder}
            autoFocus={autoFocus}
            clearButton={!clearOnSelect}
        />
    );
}
