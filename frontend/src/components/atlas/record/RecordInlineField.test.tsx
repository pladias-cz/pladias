import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import RecordInlineField from './RecordInlineField';
import '@/i18n/i18n';

/**
 * Regression: karta „Floristický záznam“ se řídí `draft` stavem editoru, který se
 * inicializuje z `value` jen při mountu. Akce „přidat text komentáře do poznámky“
 * přepíše `comment` na serveru i v `localRecord`, ale editor ho musel dosud převzít
 * až po F5 (remount). Editor teď přebírá vnější změnu `value`, ale nesmížrát
 * rozepsaný text, když uživatel zrovna edituje.
 */

const field = (value: string | null) => (
    <RecordInlineField label="Poznámka" recordId={7} field="IMPORTCOMMENT" value={value}/>
);

afterEach(() => {
    cleanup();
});

describe('RecordInlineField', () => {
    it('převezme hodnotu z value, když se změní zvenčí (bez remountu)', () => {
        const {rerender} = render(field('původní poznámka'));
        expect(screen.getByText('původní poznámka')).toBeInTheDocument();

        rerender(field('poznámka + text komentáře'));

        expect(screen.getByText('poznámka + text komentáře')).toBeInTheDocument();
    });

    it('nepřepíše rozepsaný draft při vnější změně value během editace', () => {
        render(field('uložená'));

        // uživatel otevře editor a píše vlastní text
        fireEvent.click(screen.getByText('uložená'));
        const input = screen.getByRole('textbox') as HTMLInputElement;
        fireEvent.change(input, {target: {value: 'rozepsaný text'}});
        expect(input.value).toBe('rozepsaný text');
    });
});