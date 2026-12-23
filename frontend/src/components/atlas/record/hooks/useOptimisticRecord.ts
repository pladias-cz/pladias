/**
 * Optimistická lokální kopie záznamu pro inline editace (improvements 2.4).
 *
 * Drží lokální (optimistické) editace polí záznamu; synchronizuje se s prop `record`
 * při změně id (úplný sync) nebo při vnější změně záznamu (změna `lastEditTimestampNum`).
 * Všechny komponenty tak stále vidí poslední timestamp pro detekci koliz.
 *
 * ⚠️ Sync se řídí POUZE `lastEditTimestampNum` (a `id`). Dříve navíc řešil i rozdíl v
 * `note`, ale to způsobovalo regresi: inline uložení poznámky posune `localRecord.note`
 * i timestamp, kdežto `handleFieldUpdated` patchne cache `recordFull` pouze timestampem
 * (`Record.tsx`). Serverová `record.note` tak zůstane stará, podmínka `record.note !==
 * localRecord.note` se splní a hook vrátí celou lokální kopii zpět na serverovou ->
 * poznámka se v UI okamžitě vrátí na původní hodnotu, ač je v DB nová. Jiná pole tento
 * problém nemají, protože se v syncu nesrovnávají.
 *
 * Vnější změna `note` (např. přenesení komentáře do poznámky –
 * `POST /atlas/record/comment/:id/move-to-record-comment`) se neztratí: tato akce 
 * `RecordComments.handleMoveCommentToNote` po sobě volá `window.location.reload()`,
 * čímž se celý záznam načte znovu a hook ho převezme. Až se reload odstraní, stačí, aby
 * daný zápis posunul `lastEditTimestampNum` (backend `record.update()` to dělá) – sync
 * pak proběhne přes timestamp.
 */
import {useState} from 'react';
import type {RecordPladiasFull} from '@/models/RecordPladiasFull';

export function useOptimisticRecord(record: RecordPladiasFull) {
    const [localRecord, setLocalRecord] = useState<RecordPladiasFull>(record);

    // Synchronace s prop `record` při změně id nebo při vnější změně záznamu – render-phase
    // update chráněný porovnáním (React docs: adjusting state when a prop changes).
    //
    // Spouštěčem je rozdíl `lastEditTimestampNum`: každé uložení pole (i `handleSave`,
    // i `handleFieldUpdated` v `Record.tsx`) zapíše STEJNÝ `newTimestamp`, takže po vlastním
    // uložení jsou si timestampy rovny a k žádnému přepsání lokální kopie nedojde. Rozepsané
    // editory se řídí vlastním `draft` stavem, o text tedy nikdo nepřijde.
    if (record.id !== localRecord.id) {
        setLocalRecord(record);
    } else if (record.lastEditTimestampNum !== localRecord.lastEditTimestampNum) {
        // Záznam se zvenčí změnil (server zvedl `edit_timestamp` – např. jiný uživatel nebo
        // akce mimo lokální editory). Převzít celou odpověď ze serveru; lokálně rozpracované
        // editory zůstanou ve vlastním `draft` a neztratí se.
        setLocalRecord(record);
    }

    return {localRecord, setLocalRecord};
}
