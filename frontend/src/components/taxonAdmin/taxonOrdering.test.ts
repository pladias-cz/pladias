import {describe, expect, it} from 'vitest';
import {moveBefore} from './taxonOrdering';

const ids = (a: { id: number }[]) => a.map((x) => x.id);
const t = (id: number) => ({id});

describe('moveBefore', () => {
    it('vloží tažený prvek těsně před cíl (dolů i nahoru)', () => {
        const arr = [t(1), t(2), t(3), t(4)];
        expect(ids(moveBefore(arr, 1, 3, (x) => x.id))).toEqual([2, 1, 3, 4]); // 1 před 3
        expect(ids(moveBefore(arr, 4, 2, (x) => x.id))).toEqual([1, 4, 2, 3]); // 4 před 2
    });

    it('je no-op, když cíl neexistuje', () => {
        expect(ids(moveBefore([t(1), t(2)], 1, 99, (x) => x.id))).toEqual([1, 2]);
    });
});
