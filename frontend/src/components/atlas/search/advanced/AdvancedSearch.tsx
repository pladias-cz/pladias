/**
 * Pokročilé vyhledávání – tenký orchestrátor (vzor SearchForm): hodnoty
 * filtrů (advancedSearchStore), viditelnost filtrů (useFilterVisibility),
 * číselníky (useSearchOptions), dotaz (useSearchQuery), export
 * (useAdvancedSearchExport) a layout (FilterChipRow + ResultsTabs).
 * Bez přímého fetche.
 */

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useInstanceConfig} from '@/context/InstanceConfigContext';
import {useUser} from '@/context/UserContext';
import {createTaxaImportableProvider} from '@/components/autocomplete/TaxaImportableProvider';
import {createTaxaMainGroupProvider} from '@/components/autocomplete/TaxaMainGroupProvider';
import BulkEdit from '@/components/atlas/search/BulkEdit';
import {useSearchOptions} from './useSearchOptions';
import {useSearchQuery, type SearchPayloadEntries} from './useSearchQuery';
import {buildSearchFormData, EXCEL_EXPORT_TYPE} from './searchRequest';
import type {TypeaheadOption} from './searchTypes';
import {buildAdvancedSearchPayload, hasFilterValues, payloadEntriesEqual} from './advancedSearchRequest';
import {useAdvancedSearchStore, useAdvancedSearchUserGuard} from './advancedSearchStore';
import {FilterChipRow} from './FilterChipRow';
import {ResultsTabs} from './ResultsTabs';
import {useAdvancedSearchExport} from './useAdvancedSearchExport';
import {useFilterVisibility} from './useFilterVisibility';
import type {FilterId} from './types';
import type {TypeaheadSource} from './filterRegistry';
import './AdvancedSearch.scss';

/** Debounce auto-vyhledávání – slučuje rychlé změny více chipů do jednoho dotazu. */
const AUTO_SEARCH_DEBOUNCE_MS = 200;

export function AdvancedSearch() {
    const {t} = useTranslation();
    const user = useUser();
    const config = useInstanceConfig() as { isVascular?: boolean };
    const isVascular = Boolean(config.isVascular);

    const options = useSearchOptions();
    const query = useSearchQuery();
    const searchExport = useAdvancedSearchExport();
    const {applicableFilters, visibleIds, toggleFilter, loaded} = useFilterVisibility(isVascular);
    const values = useAdvancedSearchStore((state) => state.values);
    const negated = useAdvancedSearchStore((state) => state.negated);

    // Pojistka proti úniku filtrů mezi uživateli (logout → login ve stejném tabu).
    useAdvancedSearchUserGuard(user.id);

    const taxonProvider = useMemo(
        () => createTaxaImportableProvider(t('atlas.search.form.taxonAutocompletePlaceholder')),
        [t]
    );

    const mainGroupProvider = useMemo(
        () => createTaxaMainGroupProvider(t('atlas.advancedSearch.filters.mainGroupPlaceholder')),
        [t]
    );

    const validationStatusOptions = useMemo<TypeaheadOption[]>(() => ([
        {id: 3, label: t('atlas.search.form.options.validationValid')},
        {id: 2, label: t('atlas.search.form.options.validationInvalid')},
        {id: 1, label: t('atlas.search.form.options.validationUncertain')},
        {id: 0, label: t('atlas.search.form.options.validationNotValidated')},
    ]), [t]);

    const optionsBySource = useMemo<Record<TypeaheadSource, TypeaheadOption[]>>(() => ({
        phytochorions: options.phytochorionOptions,
        herbariums: options.herbariumOptions,
        institutions: options.institutionOptions,
        projects: options.projectOptions,
        committers: options.committerOptions,
        historyFlags: options.historyFlagOptions,
        licenses: options.licenseOptions,
        validationStatus: validationStatusOptions,
    }), [options, validationStatusOptions]);

    const hasSearched = query.totalCount != null || query.records.length > 0;

    /**
     * Auto-vyhledávání po změně filtrů (potvrzení hodnoty výběrem –
     * autocomplete / typeahead, zavření popoveru chipu, přepnutí
     * viditelnosti). Timer čte hodnoty až v okamžiku spuštění ze store a
     * dotaz přes refy: commit přichází ze stejné události jako zápis hodnoty,
     * closure z renderu by byla zastaralá a poslal by se payload bez nové
     * hodnoty. Viditelnost nastavuje handler ref hned (nesměřuje starý
     * výběr).
     */
    const autoSearchTimer = useRef<number | null>(null);
    const visibleRef = useRef(visibleIds);
    const queryRef = useRef(query);
    /**
     * Payload naposledy *odeslaný* auto-vyhledáváním (deduplikační základ).
     * Samostatný state, protože `query.lastPayloadEntries` se aktualizuje až
     * po aplikaci výsledků – při souběhu hledání by jinak nová změna filtru
     * během letícího dotazu propadla (srovnání s dosud nepoužitým payloadem).
     */
    const [lastRequestedPayload, setLastRequestedPayload] = useState<SearchPayloadEntries>([]);
    const lastRequestedPayloadRef = useRef(lastRequestedPayload);
    useEffect(() => {
        visibleRef.current = visibleIds;
    }, [visibleIds]);
    useEffect(() => {
        queryRef.current = query;
    }, [query]);
    useEffect(() => {
        lastRequestedPayloadRef.current = lastRequestedPayload;
    }, [lastRequestedPayload]);

    const runAutoSearch = useCallback(() => {
        if (autoSearchTimer.current != null) {
            window.clearTimeout(autoSearchTimer.current);
        }
        autoSearchTimer.current = window.setTimeout(() => {
            autoSearchTimer.current = null;
            const currentQuery = queryRef.current;
            const state = useAdvancedSearchStore.getState();
            const entries = buildAdvancedSearchPayload(state.values, visibleRef.current, isVascular, undefined, state.negated);
            // bez hodnot filtrů a bez předchozího hledání nehledáme (přeběh
            // myší přes chip nespouští dotaz na všechny záznamy)
            const hasResults = currentQuery.totalCount != null || currentQuery.records.length > 0;
            if (!hasResults && !hasFilterValues(entries)) {
                return;
            }
            // beze změny oproti naposledy *odeslanému* payloadu se neposílá nic
            // (pouhé zavření popoveru); srovnání právě s odeslaným, ne s
            // aplikovaným payloadem – jinak by změna během letícího dotazu propadla
            if (payloadEntriesEqual(entries, lastRequestedPayloadRef.current)) {
                return;
            }
            lastRequestedPayloadRef.current = entries;
            setLastRequestedPayload(entries);
            void currentQuery.search(entries);
        }, AUTO_SEARCH_DEBOUNCE_MS);
    }, [isVascular]);

    // Zrušení čekajícího timeru při odmontování.
    useEffect(() => () => {
        if (autoSearchTimer.current != null) {
            window.clearTimeout(autoSearchTimer.current);
        }
    }, []);

    const handleToggleVisibility = useCallback((id: FilterId) => {
        // ref hned (handler smí zapisovat ref) – timer nesměřuje starý výběr
        visibleRef.current = toggleFilter(id);
        runAutoSearch();
    }, [toggleFilter, runAutoSearch]);

    /**
     * Po refreshi / návratu na stránku: hodnoty aktivních filtrů se obnoví
     * ze sessionStorage – automaticky se spustí i vyhledávání. Čeká se na
     * načtení viditelnosti filtrů z backendu, aby se poslal správný payload.
     */
    const initialSearchDone = useRef(false);
    useEffect(() => {
        if (initialSearchDone.current || !loaded) {
            return;
        }
        initialSearchDone.current = true;
        runAutoSearch();
    }, [loaded, runAutoSearch]);

    /** Reset – vymaže hodnoty filtrů i výsledky; viditelnost filtrů zůstává (user setting). */
    const handleReset = useCallback(() => {
        useAdvancedSearchStore.getState().resetFilterValues();
        // reset zahodí i čekající auto-hledání a jeho deduplikační základ
        // (jinak by zavření popoveru po resetu „strčilo“ staré filtry zpět)
        if (autoSearchTimer.current != null) {
            window.clearTimeout(autoSearchTimer.current);
            autoSearchTimer.current = null;
        }
        lastRequestedPayloadRef.current = [];
        setLastRequestedPayload([]);
        query.reset();
    }, [query]);

    const handleExport = useCallback(() => {
        const entries = buildAdvancedSearchPayload(values, visibleIds, isVascular, EXCEL_EXPORT_TYPE, negated);
        void searchExport.run(buildSearchFormData(entries, query.sortBy, query.sortOrder));
    }, [values, negated, visibleIds, isVascular, searchExport, query]);

    const canUseBulkEdit = user.isMapAdmin || user.isBulkEditor;
    const excelExportHint = t('atlas.search.form.excelExportTitle');

    return (
        <div className="advanced-search">
            <FilterChipRow
                filters={applicableFilters}
                visibleIds={visibleIds}
                onToggleVisibility={handleToggleVisibility}
                onFiltersChanged={runAutoSearch}
                taxonProvider={taxonProvider}
                mainGroupProvider={mainGroupProvider}
                optionsBySource={optionsBySource}
                isLoading={query.isLoading}
                onReset={handleReset}
            />

            {!hasSearched && (
                // submitMessage bez výsledků = chybová hláška posledního hledání
                // (počty záznamů řeší tabulkový výpis); jinak nápověda
                query.submitMessage
                    ? <p className="text-danger mt-3 mb-0">{query.submitMessage}</p>
                    : <p className="text-muted mt-3 mb-0">{t('atlas.advancedSearch.hint')}</p>
            )}

            {hasSearched && (
                <ResultsTabs
                    query={query}
                    onExport={handleExport}
                    exportLoading={searchExport.isLoading}
                    exportMessage={searchExport.message}
                    exportHint={excelExportHint}
                >
                    {canUseBulkEdit && (
                        <BulkEdit
                            records={query.records}
                            totalCount={query.totalCount}
                            searchPayloadEntries={query.lastPayloadEntries}
                            onBulkEditComplete={query.refreshAfterBulkEdit}
                        />
                    )}
                </ResultsTabs>
            )}
        </div>
    );
}
