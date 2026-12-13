/**
 * Optimistická lokální kopie záznamu pro inline editace (improvements 2.4).
 *
 * Drží lokální (optimistické) editace polí záznamu; synchronizuje se s prop `record`
 * při změně id (úplný sync) nebo při vnější změně záznamu (změna `lastEditTimestampNum`
 * či nedívatelného pole jako `comment` – sync viz níže). Všechny komponenty tak stále
 * vidí poslední timestamp pro detekci koliz.
 *
 * ⚠️ Vnější změnu pole, které se na stránce nedá editovat (např. `comment` po přenesení
 * komentáře do poznámky – `POST /atlas/record/comment/:id/move-to-record-comment`), musí
 * hook převzít: lokální kopie by jinak zůstala se starou hodnotou a refetch by byl k ničemu.
 */
import {useState} from 'react';
import type {RecordPladiasFull} from '@/models/RecordPladiasFull';

export function useOptimisticRecord(record: RecordPladiasFull) {
    const [localRecord, setLocalRecord] = useState<RecordPladiasFull>(record);

    // Synchronace s prop `record` při změně id nebo při vnější změně záznamu – render-phase
    // update chráněný porovnáním (React docs: adjusting state when a prop changes).
    //
    // Kromě id se synchronizuje i když se serverová data liší oproti lokální kopii. Dřív
    // spouštěčem býval pouze rozdíl `lastEditTimestampNum`, což je křehké: poznámka se
    // serializuje přes ISO (`lastEditTimestamp` → `Date.parse`) a při přenesení komentáře
    // do poznámky (`comment`, pole které se zde nedá editovat) mohl být timestamp po
    // zaokrouhlení shodný → karta by si navždy držela starou hodnotu. Proto srovnáváme i
    // `comment`. Lokálně rozepsané editory se řídí vlastním `draft` stavem (ne hodnotou
    // záznamu) a save posílá vždy aktuální timestamp z serverové odpovědi, takže o
    // rozepsaný text nikdo nepřijde.
    if (record.id !== localRecord.id) {
        setLocalRecord(record);
    } else if (
        record.lastEditTimestampNum !== localRecord.lastEditTimestampNum
        || record.comment !== localRecord.comment
    ) {
        // Záznam se zvenčí změnil (zápis na serveru u jiného pole, než zrovna editujeme –
        // např. přenesení komentáře do poznámky sepíše `comment`). Převzít celou odpověď
        // ze serveru a zachovat v ní lokálně rozpracované hodnoty editorů: bez toho by se
        // výsledek takové akce na stránce nikdy neobjevil.
        setLocalRecord({...record, lastEditTimestampNum: record.lastEditTimestampNum});
    }

    return {localRecord, setLocalRecord};
}
