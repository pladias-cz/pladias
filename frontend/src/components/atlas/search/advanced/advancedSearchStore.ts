/**
 * Hodnoty filtrů pokročilého vyhledávání – globální klientský stav (zustand,
 * pravidlo 2 state managementu) persistovaný do sessionStorage: přežijí reload
 * i odchod ze stránky v rámci session prohlížeče, dokud uživatel neklikne
 * Reset. Výsledky hledání se neukládají (server data zůstávají v
 * useSearchQuery); viditelnost filtrů je user setting (useFilterVisibility).
 *
 * Persistovaná hodnota nese i userId – sessionStorage přežije reload po
 * odhlášení, takže po přihlášení jiného uživatele ve stejném tabu se cizí
 * hodnoty zahodí (useAdvancedSearchUserGuard).
 */

import {useEffect} from 'react';
import {create} from 'zustand';
import {createJSONStorage, persist} from 'zustand/middleware';
import {defaultFilterValues, isEmptyFilterValue} from './filterRegistry';
import type {FilterId, FilterNegations, FilterValue, FilterValues} from './types';

interface AdvancedSearchStoreState {
    /** Uživatel, kterému hodnoty patří (guard proti sdílenému tabu). */
    userId: number | null;
    values: FilterValues;
    /** Přepínač negace filtrů („BEZ zadané hodnoty“) – jen filtry, které to umí. */
    negated: FilterNegations;
    setFilterValue: (id: FilterId, value: FilterValue) => void;
    setFilterNegated: (id: FilterId, negated: boolean) => void;
    clearFilter: (id: FilterId) => void;
    /** Reset – hodnoty i negace zpět na výchozí (stejné jako po prvním otevření). */
    resetFilterValues: () => void;
}

/** Negace bez hodnoty je šum – maže se spolu s ní. */
function withoutNegation(negated: FilterNegations, id: FilterId): FilterNegations {
    if (!(id in negated)) {
        return negated;
    }
    const {[id]: _, ...rest} = negated;
    return rest;
}

export const useAdvancedSearchStore = create<AdvancedSearchStoreState>()(
    persist(
        (set) => ({
            userId: null,
            values: defaultFilterValues(),
            negated: {},
            setFilterValue: (id, value) =>
                set((state) => {
                    if (isEmptyFilterValue(value)) {
                        if (!(id in state.values)) {
                            return state;
                        }
                        const {[id]: _, ...values} = state.values;
                        return {values};
                    }
                    return {values: {...state.values, [id]: value}};
                }),
            setFilterNegated: (id, negated) =>
                set((state) => {
                    if (!negated) {
                        if (!(id in state.negated)) {
                            return state;
                        }
                        return {negated: withoutNegation(state.negated, id)};
                    }
                    return {negated: {...state.negated, [id]: true}};
                }),
            clearFilter: (id) =>
                set((state) => {
                    if (!(id in state.values) && !(id in state.negated)) {
                        return state;
                    }
                    const {[id]: _, ...values} = state.values;
                    return {values, negated: withoutNegation(state.negated, id)};
                }),
            resetFilterValues: () => set({values: defaultFilterValues(), negated: {}}),
        }),
        {
            name: 'atlas_advancedsearch_filters',
            storage: createJSONStorage(() => sessionStorage),
            version: 1,
        },
    ),
);

/**
 * Pojistka proti úniku hodnot mezi uživateli: po odhlášení a přihlášení
 * jiného uživatele ve stejném tabu se persistované userId neshoduje –
 * hodnoty se zahodí a uloží se id nového uživatele.
 */
export function useAdvancedSearchUserGuard(userId: number) {
    useEffect(() => {
        const state = useAdvancedSearchStore.getState();
        if (state.userId != null && state.userId !== userId) {
            state.resetFilterValues();
        }
        if (state.userId !== userId) {
            useAdvancedSearchStore.setState({userId});
        }
    }, [userId]);
}
