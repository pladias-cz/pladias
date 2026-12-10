/**
 * Testy dotazu vyhledávání (useSearchQuery) nad service vrstvou:
 *  - submit nastaví záznamy, total i hlášku o počtu nálezech,
 *  - stránkování běží bez přepočtu total a posune currentPage,
 *  - selhání vyhledávání nastaví chybovou hlášku a stránka se neposune,
 *  - souběh hledání: pozdní výsledek přeposlaného dotazu se zahodí,
 *    základ stránkování se aktualizuje až po aplikaci výsledků,
 *  - excel export stáhne sešit a nenahlásí úspěch u prázdného souboru
 *    ani nulového počtu exportovaných řádků,
 *  - reset zahodí výsledky, řazení i nedoběhlé hledání.
 *
 * `searchApi` (searchRecords/exportSearchExcel) je mocknuté; stav formuláře
 * se posílá jako payload entries – buildSearchFormData i resolvePageSize
 * zůstávají reálné (čisté funkce, vlastní testy v searchRequest.test.ts).
 */

import {act, cleanup, renderHook, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {useSearchQuery, type SearchPayloadEntries} from './useSearchQuery';
import {downloadBlob} from '@/core/dataTable/export';
import {exportSearchExcel, searchRecords, type SearchExcelExport} from '@/services/searchApi';
import type {RecordPladias} from '@/models';
import '@/i18n/i18n';

vi.mock('@/core/dataTable/export', () => ({
    downloadBlob: vi.fn(),
}));

vi.mock('@/services/searchApi', () => ({
    searchRecords: vi.fn(),
    exportSearchExcel: vi.fn(),
}));

/** DOMException jako při zrušení fetchu (jsdom ji umí; shodná detekce jako apiClient). */
const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

/** Prodlouží mockovanému searchRecords dobu běhu – řídí pořadí doběhnutí souběžných dotazů. */
function deferredSearchResult() {
    let resolve!: (page: Awaited<ReturnType<typeof searchRecords>>) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<Awaited<ReturnType<typeof searchRecords>>>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

/** Volaný signal z posledního mockovaného searchRecords (5. argument) – kontrola storna. */
function lastCallSignal(): AbortSignal | undefined {
    return vi.mocked(searchRecords).mock.lastCall?.[4];
}

const records = [
    {id: 1}, {id: 2},
] as unknown as RecordPladias[];

/** Záznamy staršího (přeposlaného) hledání – nesmí se dostat do stavu. */
const staleRecords = [{id: 900}] as unknown as RecordPladias[];

const payload: SearchPayloadEntries = [['taxon', 'Taraxacum']];

/** Payload s dalším přidaným filtrem (druhé, novější hledání). */
const payloadWithExtraFilter: SearchPayloadEntries = [['taxon', 'Taraxacum'], ['town', 'Praha']];

/** Payload klasického formuláře s přepnutým exportem do XLSX. */
const excelPayload: SearchPayloadEntries = [['export_type', 'excel'], ['taxon_name', 'Lectum']];

/** Odpověď exportu; `bytes = 0` věrně simuluje tělo bez jediného bajtu. */
function excelFile(bytes: number, recordsExported: number, totalRecords: number | null): SearchExcelExport {
    return {
        blob: new Blob(bytes > 0 ? ['x'.repeat(bytes)] : []),
        filename: 'PladiasExport.xlsx',
        recordsExported,
        totalRecords,
    };
}

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});

describe('useSearchQuery', () => {
    it('search načte první stránku s přepočtem total a nastaví hlášku', async () => {
        vi.mocked(searchRecords).mockResolvedValueOnce({records, totalCount: 42});

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(payload);
        });

        expect(result.current.records).toEqual(records);
        expect(result.current.totalCount).toBe(42);
        expect(result.current.currentPage).toBe(1);
        expect(result.current.submitMessage).toBe('Nalezeno 2 záznamů (celkem 42).');
        expect(result.current.isLoading).toBe(false);
        expect(searchRecords).toHaveBeenCalledWith(1, expect.anything(), true, expect.any(FormData), expect.any(AbortSignal));
    });

    it('changePage načte další stránku bez přepočtu total', async () => {
        vi.mocked(searchRecords)
            .mockResolvedValueOnce({records, totalCount: 42})
            .mockResolvedValueOnce({records: [{id: 3}] as unknown as RecordPladias[]});

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(payload);
        });
        await act(async () => {
            await result.current.changePage(2);
        });

        expect(result.current.currentPage).toBe(2);
        // druhé volání: stránka 2, bez count
        expect(searchRecords).toHaveBeenLastCalledWith(2, expect.anything(), false, expect.any(FormData), expect.any(AbortSignal));
        // total zůstává z prvního dotazu
        expect(result.current.totalCount).toBe(42);
    });

    it('selhání vyhledávání nastaví chybovou hlášku; bez aplikovaného payloadu se opakování nekoná', async () => {
        vi.mocked(searchRecords).mockRejectedValue(new Error('network'));

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(payload);
        });
        // po selhání se payload nepovažuje za aplikovaný – stránkování nemá
        // co opakovat (základ stránkování = jen úspěšně aplikované hledání)
        await act(async () => {
            await result.current.changePage(2);
        });

        expect(result.current.submitMessage).toBe('Nepodařilo se odeslat formulář.');
        expect(searchRecords).toHaveBeenCalledTimes(1);
        expect(result.current.currentPage).toBe(1);
    });

    it('changeSort vždy načítá první stránku s přepočtem total', async () => {
        vi.mocked(searchRecords)
            .mockResolvedValueOnce({records, totalCount: 42})
            .mockResolvedValueOnce({records, totalCount: 42})
            .mockResolvedValueOnce({records, totalCount: 42});

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(payload);
        });
        await act(async () => {
            await result.current.changePage(2);
        });
        await act(async () => {
            await result.current.changeSort('locality', 'desc');
        });

        expect(result.current.currentPage).toBe(1);
        expect(result.current.sortBy).toBe('locality');
        expect(searchRecords).toHaveBeenLastCalledWith(1, expect.anything(), true, expect.any(FormData), expect.any(AbortSignal));
    });

    it('changePageSize načte první stránku s novou velikostí bez přepočtu total', async () => {
        vi.mocked(searchRecords)
            .mockResolvedValueOnce({records, totalCount: 42})
            .mockResolvedValueOnce({records});

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(payload);
        });
        await act(async () => {
            await result.current.changePageSize(20);
        });

        expect(result.current.currentPage).toBe(1);
        expect(result.current.pageSize).toBe(20);
        // druhé volání: stránka 1 s novou velikostí, bez count
        expect(searchRecords).toHaveBeenLastCalledWith(1, 20, false, expect.any(FormData), expect.any(AbortSignal));
        // total zůstává z prvního dotazu
        expect(result.current.totalCount).toBe(42);
    });

    it('reset zahodí výsledky i řazení', async () => {
        vi.mocked(searchRecords).mockResolvedValueOnce({records, totalCount: 42});

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(payload);
        });
        act(() => {
            result.current.reset();
        });

        expect(result.current.records).toEqual([]);
        expect(result.current.totalCount).toBeNull();
        expect(result.current.submitMessage).toBe('');
        expect(result.current.currentPage).toBe(1);
        expect(result.current.sortBy).toBe('taxonName');
        expect(result.current.isLoading).toBe(false);
    });

    it('search předá searchRecords AbortSignal pro storno dotazu', async () => {
        vi.mocked(searchRecords).mockResolvedValueOnce({records, totalCount: 42});

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(payload);
        });

        expect(lastCallSignal()).toBeInstanceOf(AbortSignal);
        expect(lastCallSignal()!.aborted).toBe(false);
    });

    it('pozdní výsledek přeposlaného hledání se zahodí (filtr se neztratí)', async () => {
        const first = deferredSearchResult();
        const second = deferredSearchResult();
        vi.mocked(searchRecords)
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);

        const {result} = renderHook(() => useSearchQuery());

        // R1: payload P1 (bez nového filtru) – letí
        let search1: Promise<void> = Promise.resolve();
        act(() => {
            search1 = result.current.search(payload);
        });
        // R2: payload P2 (s novým filtrem) odstartuje dřív, než R1 doběhne
        let search2: Promise<void> = Promise.resolve();
        act(() => {
            search2 = result.current.search(payloadWithExtraFilter);
        });
        await waitFor(() => expect(searchRecords).toHaveBeenCalledTimes(2));

        // R1 byl novějším hledáním zrušen a jeho pozdní výsledek nesmí nic zapsat
        first.resolve({records: staleRecords, totalCount: 999});
        await act(async () => {
            await search1;
        });
        expect(result.current.records).toEqual([]);
        expect(result.current.submitMessage).toBe('');
        expect(result.current.lastPayloadEntries).toEqual([]);

        // R2 (novější) se aplikuje normálně
        second.resolve({records, totalCount: 42});
        await act(async () => {
            await search2;
        });
        expect(result.current.records).toEqual(records);
        expect(result.current.totalCount).toBe(42);
        expect(result.current.lastPayloadEntries).toEqual(payloadWithExtraFilter);
        expect(result.current.isLoading).toBe(false);
    });

    it('hledání mezitím zruší předchozí dotaz (signal starého hledání je aborted)', async () => {
        const first = deferredSearchResult();
        const second = deferredSearchResult();
        vi.mocked(searchRecords)
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);

        const {result} = renderHook(() => useSearchQuery());

        let search1: Promise<void> = Promise.resolve();
        act(() => {
            search1 = result.current.search(payload);
        });
        const firstSignal = lastCallSignal();
        let search2: Promise<void> = Promise.resolve();
        act(() => {
            search2 = result.current.search(payloadWithExtraFilter);
        });

        // abort se neprojeví jako uživatelská chyba – vrátil se AbortError
        first.reject(abortError());
        await act(async () => {
            await search1;
        });
        expect(firstSignal?.aborted).toBe(true);
        expect(result.current.submitMessage).toBe('');

        second.resolve({records, totalCount: 42});
        await act(async () => {
            await search2;
        });
        expect(result.current.records).toEqual(records);
    });

    it('základ stránkování se aktualizuje až po aplikaci výsledků hledání', async () => {
        const first = deferredSearchResult();
        vi.mocked(searchRecords).mockReturnValueOnce(first.promise);

        const {result} = renderHook(() => useSearchQuery());

        let search1: Promise<void> = Promise.resolve();
        act(() => {
            search1 = result.current.search(payload);
        });
        // payload se nepovažuje za aplikovaný, dokud výsledek nedoběhl do stavu
        expect(result.current.lastPayloadEntries).toEqual([]);

        first.resolve({records, totalCount: 42});
        await act(async () => {
            await search1;
        });
        expect(result.current.lastPayloadEntries).toEqual(payload);
    });

    it('excel nezruší probíhající hledání v prohlížeči', async () => {
        const first = deferredSearchResult();
        vi.mocked(searchRecords).mockReturnValueOnce(first.promise);
        vi.mocked(exportSearchExcel).mockResolvedValueOnce(excelFile(4096, 10, 10));

        const {result} = renderHook(() => useSearchQuery());

        let search1: Promise<void> = Promise.resolve();
        act(() => {
            search1 = result.current.search(payload);
        });
        const searchSignal = lastCallSignal();

        await act(async () => {
            await result.current.search(excelPayload);
        });
        // export je samostatná akce – hledání v tabulce běží dál bez storna
        expect(searchSignal?.aborted).toBe(false);
        first.resolve({records, totalCount: 42});
        await act(async () => {
            await search1;
        });
        expect(result.current.records).toEqual(records);
    });

    it('reset zahodí i nedoběhlé hledání (jeho výsledek se nesmí aplikovat)', async () => {
        const first = deferredSearchResult();
        vi.mocked(searchRecords).mockReturnValueOnce(first.promise);

        const {result} = renderHook(() => useSearchQuery());

        let search1: Promise<void> = Promise.resolve();
        act(() => {
            search1 = result.current.search(payload);
        });
        const searchSignal = lastCallSignal();

        act(() => {
            result.current.reset();
        });
        // reset nedoběhlé hledání zruší (fetch v api by zahodil AbortError)
        expect(searchSignal?.aborted).toBe(true);
        first.reject(abortError());
        await act(async () => {
            await search1;
        });

        expect(result.current.records).toEqual([]);
        expect(result.current.submitMessage).toBe('');
    });

    it('excel export stáhne sešit a ohlásí počet záznamů', async () => {
        vi.mocked(exportSearchExcel).mockResolvedValueOnce(excelFile(4096, 150, 150));

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(excelPayload);
        });

        expect(downloadBlob).toHaveBeenCalled();
        expect(result.current.submitMessage).toBe('Bylo exportováno všech 150 záznamů.');
    });

    it('excel export s 0B tělem neuloží soubor a ohlásí prázdný soubor', async () => {
        vi.mocked(exportSearchExcel).mockResolvedValueOnce(excelFile(0, 120, 120));

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(excelPayload);
        });

        // Hlavičky tvrdí 120 řádků, tělo je prázdné – uložit to znamenalo tvářit
        // se, že export proběhl (stejná pojistka jako useAdvancedSearchExport).
        expect(downloadBlob).not.toHaveBeenCalled();
        expect(result.current.submitMessage)
            .toBe('Export se nezdařil - server vrátil prázdný soubor. Zkuste to prosím znovu.');
    });

    it('excel export s nulovým počtem řádků neohlásí úspěch', async () => {
        vi.mocked(exportSearchExcel).mockResolvedValueOnce(excelFile(4096, 0, 2000));

        const {result} = renderHook(() => useSearchQuery());

        await act(async () => {
            await result.current.search(excelPayload);
        });

        expect(downloadBlob).toHaveBeenCalled();
        expect(result.current.submitMessage)
            .toBe('Export neobsáhl žádný záznam - filtr neodpovídá žádnému nálezu, nebo se nepodařilo načíst data.');
    });
});
