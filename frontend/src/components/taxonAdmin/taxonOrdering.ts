/**
 * Vrátí nové pole s prvkem `draggedId` vloženým těsně PŘED `targetId`.
 * Stejná sémantika jako backend `moveTaxonBeforeSibling` (vlož-před-sourozence).
 */
export function moveBefore<T>(
    items: T[], draggedId: number, targetId: number, getId: (item: T) => number,
): T[] {
    const dragged = items.find((it) => getId(it) === draggedId);
    if (!dragged) return items;
    const next = items.filter((it) => getId(it) !== draggedId);
    const idx = next.findIndex((it) => getId(it) === targetId);
    if (idx < 0) return items;
    next.splice(idx, 0, dragged);
    return next;
}
