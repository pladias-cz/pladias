/**
 * Dotaz vyhledávání přes service vrstvu: stránkování,
 * řazení, Excel export a hlášky o výsledcích.
 *
 * Souběh dotazů (hlídané): změna filtru může přijít dřív, než doběhne
 * předchozí hledání. Každý fetch si pořídí vlastní AbortController a před
 * zápisem do stavu se osloví jen kontrolou `isCurrent()` (do toho ještě
 * stihne proběhnout abort starého volání):
 *  - starší (přeposlaný) dotaz je zrušen a jeho výsledek se zahodí – nikdy
 *    nepřepíše výsledky novějšího hledání,
 *  - `lastPayloadEntries` (základ stránkování, řazení, exportu i BulkEditu)
 *    se aktualizuje až po úspěšném doběhnutí, takže vždy odpovídá
 *    zobrazeným záznamům,
 *  - `isLoading` a stránka se mění jen ve vlastním (nejnovějším) dotazu.
 * Rušení předchozího dotazu platí pro celou rodinu hledání (search, stránkování,
 * řazení, velikost stránky, refresh po BulkEditu); Excel export je samostatná
 * akce – ten předchozí nezruší, aby se uživatel mohl dívat na výsledky
 * i během stahování sešitu.
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import type {RecordPladias} from '@/models';
import {downloadBlob} from '@/core/dataTable/export';
import {ApiError, apiErrorMessage, isAbortError} from '@/services/apiClient';
import {exportSearchExcel, searchRecords} from '@/services/searchApi';
import {
    DEFAULT_PAGE_SIZE,
    EXCEL_EXPORT_PAGE_SIZE,
    EXCEL_EXPORT_TYPE,
    buildSearchFormData,
    getExportTypeFromPayload,
    resolvePageSize,
    shouldForceCount,
} from './searchRequest';

export type SearchPayloadEntries = Array<[string, FormDataEntryValue]>;

export function useSearchQuery() {
    const {t} = useTranslation();

    const [records, setRecords] = useState<RecordPladias[]>([]);
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
    const [totalCount, setTotalCount] = useState<number | null>(null);
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [submitMessage, setSubmitMessage] = useState<string>('');
    const [lastPayloadEntries, setLastPayloadEntries] = useState<SearchPayloadEntries>([]);
    const [sortBy, setSortBy] = useState<string | null>('taxonName');
    const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

    /**
     * Právě běžící hledání (search / stránkování / řazení / refresh).
     * Nové hledání nejdřív zruší to předchozí (abort) a nahradí ho vlastní;
     * do stavu se zapisuje jen dokud `activeSearchRef` nenahradí novější
     * volání (`isCurrent()`).
     */
    const activeSearchRef = useRef<AbortController | null>(null);
    // při odmontování se nedoběhlé hledání zruší, aby pozdní odpověď
    // nepsala do stavu odmontované komponenty
    useEffect(() => () => {
        activeSearchRef.current?.abort();
        activeSearchRef.current = null;
    }, []);

    const fetchSearchPage = useCallback(async (
        page: number,
        getCount: boolean,
        payloadEntries: SearchPayloadEntries,
        activeSort?: { sortBy: string | null; sortOrder: 'asc' | 'desc' },
        activePageSize?: number,
    ) => {
        const effectiveSort = activeSort ?? {sortBy, sortOrder};
        const formData = buildSearchFormData(payloadEntries, effectiveSort.sortBy, effectiveSort.sortOrder);

        const exportType = getExportTypeFromPayload(payloadEntries);
        const requestPageSize = resolvePageSize(exportType, activePageSize ?? pageSize);
        const getCountParam = shouldForceCount(exportType) || getCount;
        // řadící se do jedné rodiny jen prohlížečová hledání; excel je samostatná
        // akce – ten předchozí dotaz nezruší (uživatel se dívá na výsledky
        // i během stahování sešitu)
        const isBrowserSearch = exportType !== EXCEL_EXPORT_TYPE;
        // kontrola stáří: po novějším hledání už tato instance není aktivní
        // a její pozdní výsledek nesmí přepsat stav
        const controller = new AbortController();
        if (isBrowserSearch) {
            activeSearchRef.current?.abort();
            activeSearchRef.current = controller;
        }
        const isCurrent = () => !isBrowserSearch || activeSearchRef.current === controller;

        setIsLoading(true);
        try {
            if (exportType === EXCEL_EXPORT_TYPE) {
                const file = await exportSearchExcel(EXCEL_EXPORT_PAGE_SIZE, formData);

                // Selhání generování se nyní projeví jako HTTP 500 (apiDownload z
                // toho vyhodí ApiError); prázdné tělo zůstává pojistka na
                // přerušený přenos – bez ní by si uživatel uložil 0B .xlsx a
                // hlavičky přitom tvrdí počet řádků. Hláška se nastavuje přímo:
                // ApiError bez payloadu by sem propadl jen jako obecné „selhání
                // formuláře".
                if (file.blob.size === 0) {
                    setSubmitMessage(t('atlas.search.form.excelExportEmptyFile'));
                    return false;
                }

                downloadBlob(file.blob, file.filename);

                if (file.recordsExported === 0) {
                    setSubmitMessage(t('atlas.search.form.excelExportedNone'));
                } else if (file.totalRecords != null) {
                    if (file.recordsExported >= file.totalRecords) {
                        setSubmitMessage(t('atlas.search.form.excelExportedAll', {
                            recordsCount: file.recordsExported,
                        }));
                    } else {
                        setSubmitMessage(t('atlas.search.form.excelExportedPartial', {
                            exported: file.recordsExported,
                            total: file.totalRecords,
                        }));
                    }
                } else {
                    setSubmitMessage('');
                }
                return true;
            }

            const payload = await searchRecords(page, requestPageSize, getCountParam, formData, controller.signal);
            if (!isCurrent()) {
                // hledání mezitím přepsala novější změna filtrů – výsledek
                // zahodit, jinak by tabulka odpovídala staršímu payloadu
                // a jevilo by se to jako „filtr se neaplikoval"
                return false;
            }
            const nextRecords = Array.isArray(payload.records) ? payload.records : [];
            setRecords(nextRecords);
            // základ stránkování/řazení/exportu/BulkEditu až po aplikaci výsledků
            setLastPayloadEntries(payloadEntries);

            if (getCount) {
                setTotalCount(typeof payload.totalCount === 'number' ? payload.totalCount : null);
            }

            const effectiveTotal = getCount
                ? (typeof payload.totalCount === 'number' ? payload.totalCount : nextRecords.length)
                : (totalCount ?? nextRecords.length);
            setSubmitMessage(t('atlas.search.form.foundRecords', {
                recordsCount: nextRecords.length,
                totalCount: effectiveTotal,
            }));
            return true;
        } catch (err) {
            if (isAbortError(err) || !isCurrent()) {
                // zrušený přeposlaný dotaz není chyba – novější hledání
                // napíše hlášku samo
                return false;
            }
            if (err instanceof ApiError && err.payload !== undefined) {
                // hláška z obálky (příliš mnoho záznamů apod.) nebo fallback
                setSubmitMessage(apiErrorMessage(err, t('atlas.search.form.searchFailed')));
            } else {
                setSubmitMessage(t('atlas.search.form.submitFailed'));
            }
            return false;
        } finally {
            if (isCurrent()) {
                setIsLoading(false);
            }
        }
    }, [sortBy, sortOrder, pageSize, t, totalCount]);

    /** Submit formuláře – první stránka s přepočtem total. */
    const search = useCallback(async (payloadEntries: SearchPayloadEntries) => {
        setSubmitMessage('');
        const loaded = await fetchSearchPage(1, true, payloadEntries, {sortBy, sortOrder});
        // stránku posune jen hledání, jehož výsledek se skutečně aplikoval
        // (přeposlaná vrátí fetchSearchPage false)
        if (loaded) {
            setCurrentPage(1);
        }
    }, [fetchSearchPage, sortBy, sortOrder]);

    /** Stránkování – count už známe, posílá se jen stránka. */
    const changePage = useCallback(async (nextPage: number) => {
        if (nextPage < 1 || lastPayloadEntries.length === 0) {
            return;
        }

        const loaded = await fetchSearchPage(nextPage, false, lastPayloadEntries, {sortBy, sortOrder});
        if (loaded) {
            setCurrentPage(nextPage);
        }
    }, [fetchSearchPage, lastPayloadEntries, sortBy, sortOrder]);

    /** Změna řazení – vždy od první stránky s přepočtem total. */
    const changeSort = useCallback(async (nextSortBy: string | null, nextSortOrder: 'asc' | 'desc' = 'asc') => {
        const resolvedSortBy = nextSortBy ?? 'taxonName';
        setSortBy(resolvedSortBy);
        setSortOrder(nextSortOrder);

        if (lastPayloadEntries.length === 0) {
            return;
        }

        const loaded = await fetchSearchPage(1, true, lastPayloadEntries, {
            sortBy: resolvedSortBy,
            sortOrder: nextSortOrder
        });
        if (loaded) {
            setCurrentPage(1);
        }
    }, [fetchSearchPage, lastPayloadEntries]);

    /** Změna velikosti stránky – zpět na první stranu, total už známe. */
    const changePageSize = useCallback(async (nextPageSize: number) => {
        if (nextPageSize === pageSize || nextPageSize < 1 || lastPayloadEntries.length === 0) {
            return;
        }

        setPageSize(nextPageSize);
        const loaded = await fetchSearchPage(1, false, lastPayloadEntries, {sortBy, sortOrder}, nextPageSize);
        if (loaded) {
            setCurrentPage(1);
        }
    }, [fetchSearchPage, lastPayloadEntries, pageSize, sortBy, sortOrder]);

    /** Obnovení aktuální stránky po hromadné editaci. */
    const refreshAfterBulkEdit = useCallback(async () => {
        if (lastPayloadEntries.length === 0) {
            return;
        }

        await fetchSearchPage(currentPage, false, lastPayloadEntries, {sortBy, sortOrder});
    }, [currentPage, fetchSearchPage, lastPayloadEntries, sortBy, sortOrder]);

    /** Nové hledání – zahodit výsledky i řazení (velikost stránky je volba uživatele, zůstává). */
    const reset = useCallback(() => {
        // zahodit i nedoběhlé hledání – po resetu nesmí jeho výsledky dosednout
        activeSearchRef.current?.abort();
        activeSearchRef.current = null;
        setRecords([]);
        setCurrentPage(1);
        setTotalCount(null);
        setSubmitMessage('');
        setSortBy('taxonName');
        setSortOrder('asc');
    }, []);

    return {
        records,
        currentPage,
        pageSize,
        totalCount,
        isLoading,
        submitMessage,
        lastPayloadEntries,
        sortBy,
        sortOrder,
        search,
        changePage,
        changeSort,
        changePageSize,
        refreshAfterBulkEdit,
        reset,
    };
}

/** Typ vráceného objektu useSearchQuery (pro props podkomponent). */
export type SearchQuery = ReturnType<typeof useSearchQuery>;
