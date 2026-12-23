/**
 * Integrací test poznámky (IMPORTCOMMENT) v květnickém panelu.
 *
 * Reprodukuje reálný tok: `RecordFloristic` drží optimistickou kopii přes
 * `useOptimisticRecord`, `RecordInlineField` pošle PATCH a `handleSave` zapíše
 * novou hodnotu + timestamp do `localRecord`. Hostitel (`Record.tsx`) pak patchne
 * cache `recordFull` POUZE timestampem – `note` v propu `record` zůstane STARÁ.
 *
 * Dřívější synchronizace v `useOptimisticRecord` navíc řešila rozdíl v `note`,
 * čímž po uložení přepsala lokální kopii zpět na starou serverovou hodnotu a
 * poznámka se v UI okamžitě vrátila. Test hlídá, že nová hodnota zůstane.
 */

import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {useState} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@/i18n/i18n';
import {InstanceConfigProvider} from '@/context/InstanceConfigContext';
import RecordFloristic from './RecordFloristic';
import type {RecordPladiasFull} from '@/models/RecordPladiasFull';
import {patchRecordField} from '@/services/recordApi';

vi.mock('@/services/recordApi', () => ({
    patchRecordField: vi.fn(),
    getImportableTaxaForRecord: vi.fn(async () => []),
    getPhytochorionOptions: vi.fn(async () => []),
    getUnassignedAuthors: vi.fn(async () => []),
    getSubstrateCategoryOptions: vi.fn(async () => []),
    getSubstrateOptions: vi.fn(async () => []),
}));

const patched = vi.mocked(patchRecordField);

const makeRecord = (): RecordPladiasFull =>
    ({
        id: 7,
        note: 'OLD',
        locality: 'lokalita',
        canEditCommonFields: true,
        recordAuthors: [],
        lastEditTimestampNum: 100,
    }) as unknown as RecordPladiasFull;

/** Hostitel simulující `Record.tsx`: cache patch posune JEN timestamp, ne `note`. */
function Host({onFieldUpdated}: {onFieldUpdated: (ts?: number) => void}) {
    const [record, setRecord] = useState<RecordPladiasFull>(makeRecord);
    return (
        <InstanceConfigProvider config={{hasAtlasModule: true, isVascular: false}}>
            <RecordFloristic
                record={record}
                onFieldUpdated={(ts) => {
                    setRecord((prev) => ({...prev, lastEditTimestampNum: ts}));
                    onFieldUpdated(ts);
                }}
            />
        </InstanceConfigProvider>
    );
}

beforeEach(() => {
    patched.mockImplementation(async (_id, _field, value, ts) => ({
        updatedValue: (value as string) ?? null,
        lastEditTimestampNum: ts + 1000,
    }));
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('RecordFloristic – uložení poznámky', () => {
    it('po uložení zůstane v UI nová hodnota, i když hostitelská cache drží starou `note`', async () => {
        const onFieldUpdated = vi.fn();
        render(<Host onFieldUpdated={onFieldUpdated}/>);

        // otevřít editor poznámky – klik na zobrazenou hodnotu 'OLD' (je jednoznačná,
        // canEditCommonFields skrývá readonly kopii poznámky)
        fireEvent.click(screen.getByText('OLD'));
        const input = screen.getByRole('textbox') as HTMLInputElement;
        fireEvent.change(input, {target: {value: 'NEW'}});
        fireEvent.keyDown(input, {key: 'Enter'});

        // PATCH proběhl (ts=100 -> newTimestamp 1100) a parent byl vyrozuměn
        await waitFor(() => expect(patched).toHaveBeenCalledWith(7, 'IMPORTCOMMENT', 'NEW', 100));
        await waitFor(() => expect(onFieldUpdated).toHaveBeenCalledWith(1100));

        // poznámka zůstane 'NEW' – nesmí se vrátit na 'OLD'
        expect(await screen.findByText('NEW')).toBeInTheDocument();
        expect(screen.queryByText('OLD')).toBeNull();
    });
});
