/**
 * Testy useOptimisticRecord: synchronizace lokální (optimistické) kopie s prop `record`.
 *
 * Řídí se POUZE `id` a `lastEditTimestampNum` (viz komentář v hooku):
 *  - vnější změna záznamu (server zvedl `edit_timestamp`) se musí propsat do kopie;
 *  - VLASTNÍ inline uložení poznámky NESMÍ být přepsáno – jeho hostitelský patch cache
 *    posune jen timestamp, `record.note` zůstane stará. Tento reálný tok hlídá
 *    `RecordFloristic.test.tsx` (render komponenty + PATCH); zde se testuje čistá
 *    synchronizační pravidla hooku, bez umělých kombinací record/local stavů.
 */

import {act, cleanup, renderHook} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import type {RecordPladiasFull} from '@/models/RecordPladiasFull';
import {useOptimisticRecord} from './useOptimisticRecord';

const makeRecord = (overrides: Partial<RecordPladiasFull> = {}): RecordPladiasFull =>
    ({
        id: 7,
        note: 'původní poznámka',
        locality: 'lokalita',
        lastEditTimestampNum: 100,
        ...overrides,
    }) as unknown as RecordPladiasFull;

afterEach(() => {
    cleanup();
});

describe('useOptimisticRecord', () => {
    it('při vnější změně timestampu přebere i ostatní pole ze serveru', () => {
        const {result, rerender} = renderHook(
            ({record}: {record: RecordPladiasFull}) => useOptimisticRecord(record),
            {initialProps: {record: makeRecord()}},
        );

        expect(result.current.localRecord.note).toBe('původní poznámka');

        // server po přenesení komentáře vrátil poznámku s přilepeným textem a nový timestamp
        rerender({
            record: makeRecord({
                note: 'původní poznámka\ntext komentáře',
                lastEditTimestampNum: 200,
            }),
        });

        expect(result.current.localRecord.note).toBe('původní poznámka\ntext komentáře');
        expect(result.current.localRecord.lastEditTimestampNum).toBe(200);
    });

    it('vnější změna (jiné pole + posun timestampu) přepíše lokální kopii serverovou verzí', () => {
        const {result, rerender} = renderHook(
            ({record}: {record: RecordPladiasFull}) => useOptimisticRecord(record),
            {initialProps: {record: makeRecord()}},
        );

        rerender({record: makeRecord({locality: 'uložená lokality', note: 'psáno jiným', lastEditTimestampNum: 200})});

        expect(result.current.localRecord.locality).toBe('uložená lokality');
        expect(result.current.localRecord.note).toBe('psáno jiným');
    });

    it('při změně id přebírá záznam celý', () => {
        const {result, rerender} = renderHook(
            ({record}: {record: RecordPladiasFull}) => useOptimisticRecord(record),
            {initialProps: {record: makeRecord()}},
        );

        rerender({record: makeRecord({id: 8, note: 'jiný záznam', lastEditTimestampNum: undefined})});

        expect(result.current.localRecord.id).toBe(8);
        expect(result.current.localRecord.note).toBe('jiný záznam');
    });

    it('be změny timestampu ponechá lokální kopii nedotčenou (žádné srovnávání `note`)', () => {
        const {result, rerender} = renderHook(
            ({record}: {record: RecordPladiasFull}) => useOptimisticRecord(record),
            {initialProps: {record: makeRecord({note: 'OLD'})}},
        );

        // lokální rozpracování (editor) – timestamp se nemění
        act(() => {
            result.current.setLocalRecord((prev: RecordPladiasFull) => ({...prev, note: 'NEW'}));
        });

        // i kdyby prop nesl jinou `note`, bez posunu timestampu se lokální kopie nepřepíše
        rerender({record: makeRecord({note: 'JINÁ'})});

        expect(result.current.localRecord.note).toBe('NEW');
    });
});
