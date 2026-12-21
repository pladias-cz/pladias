/**
 * Testy zkratek pokročilého vyhledávání v hlavním menu: u ne-cevnaté instance
 * je pokročilé vyhledávání samostatnou druhou položkou menu (zkratka bez
 * rozbalování dropdownu „Mapy“), u cévnaté instance v menu chybí.
 *
 * Překlady se používají reálné (i18n), `NavLink` vyžaduje `MemoryRouter`,
 * autocomplete v menu (AsyncTypeahead) běží přes TanStack Query
 * (`withQueryClient`), název projektu se stahuje fetchem – ten se stubuje.
 */
import {cleanup, render} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import MainMenu from './MainMenu';
import {InstanceConfigProvider} from '@/context/InstanceConfigContext';
import {ProjectNameProvider} from '@/context/ProjectNameContext';
import {UserProvider} from '@/context/UserContext';
import type {InstanceConfigData} from '@/models/InstanceConfig';
import {withQueryClient} from '@/test/withQueryClient';
import '@/i18n/i18n';

/** Zkratka v hlavním menu = odkaz přímo v liště (ne položka dropdownu „Mapy“). */
const findAdvancedSearchShortcut = (container: HTMLElement): HTMLAnchorElement | null =>
    container.querySelector<HTMLAnchorElement>('.navbar-nav > a.nav-link[href="/atlas/advancedSearch"]');

function renderMenu(config: InstanceConfigData) {
    return render(
        <InstanceConfigProvider config={{hasAtlasModule: true, ...config}}>
            <UserProvider user={{id: 1, roles: [], userEmail: 'uzivatel@example.com'}}>
                <ProjectNameProvider>
                    <MemoryRouter>
                        {withQueryClient(<MainMenu/>)}
                    </MemoryRouter>
                </ProjectNameProvider>
            </UserProvider>
        </InstanceConfigProvider>,
    );
}

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(
        JSON.stringify({success: true, data: {value: 'Testovací projekt'}}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
    ))));
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('MainMenu', () => {
    it('nabízí zkratku pokročilého vyhledávání u ne-cevnaté instance', () => {
        const {container} = renderMenu({isVascular: false});

        expect(findAdvancedSearchShortcut(container)).not.toBeNull();
    });

    it('zkratku pokročilého vyhledávání u cévnaté instance nezobrazuje', () => {
        const {container} = renderMenu({isVascular: true});

        expect(findAdvancedSearchShortcut(container)).toBeNull();
    });

    it('řadí zkratku jako druhou položku menu, hned za „Mapy“', () => {
        const {container} = renderMenu({isVascular: false});

        const shortcut = findAdvancedSearchShortcut(container);
        expect(shortcut).not.toBeNull();
        expect(shortcut?.previousElementSibling?.textContent).toContain('Mapy');
    });
});
