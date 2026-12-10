import {describe, expect, it} from 'vitest';
import type {RecordsByProject, RecordGbifMinimal} from '@/models/AtlasRecords';
import type {RecordPladias} from '@/models/RecordPladias';
import {
    ALL_BUFFERS_VISIBLE,
    ALL_SOURCES_VISIBLE,
    RECORD_SOURCES,
    availableRecordSources,
    bufferedSourceIds,
    filterAndSortTableRecords,
    filterRecordsByVisibility,
    parseSavedBufferVisibility,
    parseSavedVisibility,
    visibleSourceIds,
} from './recordSources';

/** Minimální PLADIAS záznam – filterAndSortTableRecords čte jen computed* pole. */
function pladiasRecord(
    id: number,
    computedQuadrantCode: string | null,
    computedSquareCode: string | null = computedQuadrantCode ? computedQuadrantCode.slice(0, -1) : null,
): RecordPladias {
    return {id, computedQuadrantCode, computedSquareCode} as unknown as RecordPladias;
}

/** Minimální externí záznam – filterAndSortTableRecords čte jen computed* pole. */
function externalRecord(id: number, quadrantLetter: string | null, computedSquareCode: string | null): RecordGbifMinimal {
    return {id, quadrantLetter, computedSquareCode} as unknown as RecordGbifMinimal;
}

describe('recordSources', () => {
    describe('RECORD_SOURCES', () => {
        it('obsahuje všechny čtyři zdroje v pořadí tabů', () => {
            expect(RECORD_SOURCES.map(source => source.id)).toEqual(['pladias', 'gbif', 'inaturalist', 'cbs']);
        });
    });

    describe('availableRecordSources', () => {
        it('bez externích zdrojů zůstane jen PLADIAS – je dostupný vždy', () => {
            expect(availableRecordSources([]).map(source => source.id)).toEqual(['pladias']);
        });

        it('se všemi externími zdroji vrací celý registr (dřívější chování)', () => {
            expect(availableRecordSources(['gbif', 'inaturalist', 'cbs']).map(source => source.id))
                .toEqual(['pladias', 'gbif', 'inaturalist', 'cbs']);
        });

        it('vynechá jen nedostupné externí zdroje, pořadí přebírá z registru', () => {
            expect(availableRecordSources(['inaturalist']).map(source => source.id))
                .toEqual(['pladias', 'inaturalist']);
        });
    });

    describe('filterRecordsByVisibility', () => {
        it('při všem viditelném vrací záznamy beze změny', () => {
            const records = {pladias: [1], gbif: [2, 3], inaturalist: [4], cbs: [5]};
            expect(filterRecordsByVisibility(records, ALL_SOURCES_VISIBLE)).toEqual(records);
        });

        it('skryté skupiny nahradí prázdnými poli, viditelné ponechá', () => {
            const pladias = [{id: 1}];
            const gbif = [{id: 2}];
            const inaturalist = [{id: 3}];
            const cbs = [{id: 4}];
            const result = filterRecordsByVisibility(
                {pladias, gbif, inaturalist, cbs},
                {pladias: true, gbif: false, inaturalist: false, cbs: true},
            );
            expect(result.pladias).toEqual(pladias);
            expect(result.gbif).toEqual([]);
            expect(result.inaturalist).toEqual([]);
            expect(result.cbs).toEqual(cbs);
        });

        it('vše skryté = všechna pole prázdná', () => {
            const result = filterRecordsByVisibility(
                {pladias: [{id: 1}], gbif: [{id: 2}], inaturalist: [{id: 3}], cbs: [{id: 4}]},
                {pladias: false, gbif: false, inaturalist: false, cbs: false},
            );
            expect(result).toEqual({pladias: [], gbif: [], inaturalist: [], cbs: []});
        });
    });

    describe('filterAndSortTableRecords', () => {
        it('nechá jen záznamy aktuálního kvadrantu', () => {
            const records: RecordsByProject = {
                pladias: [
                    pladiasRecord(1, '6152a'),
                    pladiasRecord(2, '6451a'),
                ],
                gbif: [
                    externalRecord(3, 'c', '6152'),
                    externalRecord(4, 'a', '6855'),
                    externalRecord(5, 'b', null),
                ],
                inaturalist: [externalRecord(6, 'b', '6152')],
                cbs: [externalRecord(7, 'a', '6152'), externalRecord(8, 'c', '6855')],
            };

            const result = filterAndSortTableRecords(records, '6152');

            expect(result.pladias.map(r => r.id)).toEqual([1]);
            expect(result.gbif.map(r => r.id)).toEqual([3]);
            expect(result.inaturalist.map(r => r.id)).toEqual([6]);
            expect(result.cbs.map(r => r.id)).toEqual([7]);
        });

        it('seřadí dle písmene kvadrantu, záznamy bez písmene na konec', () => {
            const records: RecordsByProject = {
                pladias: [
                    pladiasRecord(1, '6152c'),
                    pladiasRecord(2, null, '6152'),
                    pladiasRecord(3, '6152a'),
                    pladiasRecord(4, '6152b'),
                ],
                gbif: [
                    externalRecord(5, 'd', '6152'),
                    externalRecord(6, null, '6152'),
                    externalRecord(7, 'a', '6152'),
                ],
                inaturalist: [],
                cbs: [],
            };

            const result = filterAndSortTableRecords(records, '6152');

            expect(result.pladias.map(r => r.id)).toEqual([3, 4, 1, 2]);
            expect(result.gbif.map(r => r.id)).toEqual([7, 5, 6]);
        });

        it('nezmutuje vstupní pole', () => {
            const pladias = [pladiasRecord(1, '6152b'), pladiasRecord(2, '6152a')];
            const records: RecordsByProject = {pladias, gbif: [], inaturalist: [], cbs: []};

            filterAndSortTableRecords(records, '6152');

            expect(pladias.map(r => r.id)).toEqual([1, 2]);
        });
    });

    describe('visibleSourceIds', () => {
        it('vrací seznam viditelných zdrojů v pořadí registru', () => {
            expect(visibleSourceIds(ALL_SOURCES_VISIBLE)).toEqual(['pladias', 'gbif', 'inaturalist', 'cbs']);
            expect(visibleSourceIds({pladias: false, gbif: true, inaturalist: false, cbs: false})).toEqual(['gbif']);
        });
    });

    describe('parseSavedVisibility', () => {
        it('vrací null pro prázdnou/chybějící hodnotu', () => {
            expect(parseSavedVisibility(null)).toBeNull();
            expect(parseSavedVisibility('')).toBeNull();
        });

        it('vrací null pro nevalidní data (ne-JSON, ne-pole, jen neznámé klíče)', () => {
            expect(parseSavedVisibility('nonsense')).toBeNull();
            expect(parseSavedVisibility('{"pladias":true}')).toBeNull();
            expect(parseSavedVisibility('["bflm","zachodni"]')).toBeNull();
        });

        it('naparsuje uložený seznam viditelných zdrojů', () => {
            expect(parseSavedVisibility('["pladias","inaturalist","cbs"]')).toEqual({
                pladias: true,
                gbif: false,
                inaturalist: true,
                cbs: true,
            });
        });

        it('prázdné pole je validní stav – vše skryto', () => {
            expect(parseSavedVisibility('[]')).toEqual({pladias: false, gbif: false, inaturalist: false, cbs: false});
        });

        it('neznámé klíče odfiltruje', () => {
            expect(parseSavedVisibility('["gbif","bflm"]')).toEqual({
                pladias: false,
                gbif: true,
                inaturalist: false,
                cbs: false,
            });
        });
    });

    describe('bufferedSourceIds', () => {
        it('vrátí jen zdroje se zapnutým bufferem, v pořadí registry', () => {
            expect(bufferedSourceIds({pladias: true, gbif: false, inaturalist: true, cbs: false}))
                .toEqual(['pladias', 'inaturalist']);
        });
    });

    describe('parseSavedBufferVisibility', () => {
        it('vrátí null pro neplatný JSON a ne-pole', () => {
            expect(parseSavedBufferVisibility(null)).toBeNull();
            expect(parseSavedBufferVisibility('nesmysl')).toBeNull();
            expect(parseSavedBufferVisibility('{"pladias":true}')).toBeNull();
            expect(parseSavedBufferVisibility('["bflm"]')).toBeNull();
        });

        it('prázdné pole je validní – žádnému zdroji buffer nekreslit', () => {
            expect(parseSavedBufferVisibility('[]')).toEqual({
                pladias: false,
                gbif: false,
                inaturalist: false,
                cbs: false,
            });
        });

        it('parsovaná data jsou opakem seznamu ze bufferedSourceIds', () => {
            const saved = JSON.stringify(bufferedSourceIds(ALL_BUFFERS_VISIBLE));
            expect(parseSavedBufferVisibility(saved)).toEqual(ALL_BUFFERS_VISIBLE);
        });
    });
});
