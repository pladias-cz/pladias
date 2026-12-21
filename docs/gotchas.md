# Gotchas

Known pitfalls, non-obvious behaviours, and lessons learned. Read this before making changes.

---

## Architecture & Migration

### API Response Format
All JSON responses use legacy `JsonResult` wrapper, when working on code, refactor it to standard http code responses.
```java
// ✅ Correct
return ok(JsonResult.buildSuccess(data));

// ❌ Wrong - will break frontend parsing
return ok(data);
```

Known exceptions:
- `TraitsController.delete` and `TraitsController.importResult` return a bare JSON **string**
  (`ok(Json.toJson(message))`) with HTTP 200 on success instead of `JsonResult`; errors use
  `notFound(JsonResult.error(...))`. Frontend code therefore checks `res.ok` and reads either
  a string or `json.message`.
- `ConfigController.infoGlobal` returns a bare JSON **array** of maintenance messages
  (`ok(Json.toJson(messages))`) – no `JsonResult` wrapper. The frontend tolerates it in
  `services/instanceApi.ts` (`parseInstanceMessages` drops invalid entries).
- `DownloadsController.getAll` (`GET /api/react/downloads`) returns a bare JSON **array** of
  download items (`ok(Json.toJson(dtos))`), each with a `dynamic` flag; `services/downloadApi.ts`
  validates `Array.isArray`. Its dynamic XLSX exports (`/downloads/taxa|herbaria|finders`) answer
  `application/x-download` + `Content-disposition` on success and HTTP 500 with
  `{"error": ...}` JSON on failure; the controller is guarded by `AuthorizedApi`, which answers
  HTTP 401 JSON instead of a login redirect (a `fetch` download would store the login page HTML
  as a file – `DownloadsTable` renders dynamic rows as buttons and reports failures via
  `notifyApiError`).
- The project name (`/api/react/playmessage/project_name`) carries a rich-text value –
  `loadProjectName` strips HTML tags via a DOM element (trusted backend input, no sanitizer
  dependency).
- Import/validation error messages (`TraitsController.ImportFailed` / `ValidationFailed`)
  contain an HTML `<a>` link to the workbook with highlighted error rows. `FeatureDetail`
  therefore pushes them as rich-text notifications (`html`) – rendered by `RichTextMessage`,
  the only component allowed to use `dangerouslySetInnerHTML`.


### File Downloads vs JSON Errors
- if possible, refactor to more standard behaviour
- `TraitExportController.complexExportResult` answers with a **file stream**
  (`application/x-download` + `Content-disposition`) on success and with `JsonResult.error(...)` + HTTP
  400/500 on failure; `apiDownload` branches on `content-type` before reading the body.
- Trait download/export/attachment, `downloadSnapshot`, `MapAdminImportController.downloadBatchModified` and
  `MapReportsController.downloadCsv(Map)Details` historically answered failures as **plain text with HTTP 200**
  (`ok("export se nezdaril")`, `ok("error")`, empty `ok()`); they now answer `JsonResult.error(...)` with a
  proper status (500/403/404).
- `apiDownload` treats an HTTP 200 response **without `Content-disposition`** as an error and turns the plain
  text body into the `ApiError` message (fallback: the `errorMessage` option for an empty body). Every file
  endpoint MUST set `Content-disposition` on success – all current endpoints do. UI links for single files
  render `<FileDownloadLink>` (`src/components/FileDownloadLink.tsx`).
- Invalid taxon names are returned in the extra `invalidTaxa` field of the error JSON, one name per
  line, and `Export.tsx` renders them in a `<pre>` block so they can be selected, fixed and resubmitted.
- Taxon lists are submitted as urlencoded form data (`fetch` + `URLSearchParams` sends **LF**, while a
  native form submit sends CRLF). The backend therefore splits them on `\R` and trims each line -
  `split("\r\n")` would treat a pasted list as a single taxon name.
- `MapAdminImportController.getImports` answers JSON **or** XLSX from the same route, decided by the
  request `Accept` header, and paginates only when both `page` and `pageSize` are present (that is how
  the XLSX export gets all filtered rows). `useExcelExport` reads the response as a blob, so it has to
  check `content-type` before storing the file - failures still arrive as JSON (`message`/`error`).

### DataTable – optimistická vrstva checkboxů páruje řádky podle `id`

Checkboxové sloupce sdíleného `DataTable` přepínají hodnotu optimisticky (lokální vrstva v `useTableData`)
a řádek v ní párují referenčně, případně podle `row.id` (stejný fallback používá i rollback po selhání
`onToggle`). Řádky **bez** `id` smí matchnout jen reference – dřívější fallback bez podmínky pároval
`undefined === undefined`, takže jeden klik přepnul checkboxy **všech** řádků tabulky (regrese na
`/atlasAdmin/listOfTaxa`; `UsersTable` to neměla, protože `UserTableRow` `id` nese). Proto:
- každý endpoint alimentující DataTable se sloupcem typu `checkbox` musí v DTO vracet `id` (PK záznamu) –
  u `TaxonMapSettings` je to PK `atlas.taxon_mapsettings`, u 1:1 relace s taxonem totožný s `taxonId`;
- optimistická vrstva žije jen do nejbližší odpovědi serveru; `refresh()` ji zahodí i tehdy, když refetch
  vrátí nezměněná data (React Query structural sharing by jinak zachoval původní referenci `queryData`
  a efekt na její změnu by se neprovedl);
- po checkboxové mutaci tabulku refetchujeme (`refreshKey`) – selhání tak vrátí checkbox na pravdu
  serveru a obnoví se `lastEditTimestamp` pro optimistickou konkurenci.
- rodič se na optimistickou vrstvu napojuje přes `DataTable.onDataUpdater` (po mountu dostane stabilní
  `useTableData.setData`, při unmountu null): atlasAdmin `TaxaList` s ní mění status selecty i další
  vlastní cellRenderery okamžitě bez refetche. Bez tohoto napojení se změna na server uložila, ale
  controlled select se po re-renderu vrátil na původní hodnotu – upravený řádek byl vidět až po refetchi.
  - past uvnitř: updater je funkce a React `setState` považuje funkční argument za *funkční updater* –
    `onDataUpdater={setLocalDataUpdater}` by tedy zavolal `setData(null)` a do state uložil jeho
    návratovou hodnotu (`undefined`), nikoli funkci samotnou. Registrace se tiše ztratila (mutace na
    serveru proběhla, toast fungoval, ale UI se neaktualizovalo až do refresh). Proto `TaxaList`
    drží updater v `useRef` (regresní test `TaxaList.test.tsx`); alternativou je lazy tvar
    `setState(() => updater)`.
- chyby mutací (checkboxy i vlastní cellRenderery rodiče) reportuje notifikační store (`notifyApiError`,
  toast): hlášku backendu nese `ApiError.payload` (obálka `success:false` z `ensureSuccess`), lokální
  Bootstrap alerty v komponentách tabulek už se nepoužívají.

### CSRF token – vazba FE ↔ BE (docs/security.md M1)

Play CSRF filtr kontroluje všechny ne-GET/HEAD/OPTIONS requesty (`protectHeaders =
null` v `conf/common.conf`). Token nežije v session cookie (ta je HttpOnly), ale ve
samostatné cookie `PLAY_CSRF_TOKEN` (`play.filters.csrf.cookie.name`, httpOnly =
false), aby ji SPA přečetlo – `apiClient.performRequest` posílá její hodnotu zpět
hlavičkou `Csrf-Token`. Pasti:
- **kontrakt jména cookie** – `CSRF_COOKIE_NAME` v `frontend/src/services/apiClient.ts`
  musí zůstat synchronní s `play.filters.csrf.cookie.name`; přejmenování jedné strany
  rozbije všechny mutace (HTTP 403),
- filtr token generuje až na HTML GET requestech (`GET /`, `GET /login`) – kdo si smaže
  jen CSRF cookie, dostává u mutací 403 do příštího reloadu stránky,
- login formulář nese token server-side přes `@helper.CSRF.formField`; logout je
  full-page POST se skrytým polem `csrfToken` (MainMenu) – čistý odkaz ani
  `sendBeacon` (httpLogTransport) by token nést nemohly.

### Reset hesla – jednorázový token v URL (docs/security.md M2)

Reset hesla (self-service `/forgotPassword` i sysAdmin tlačítko v UsersTable) řeší
`PasswordResetService`: SecureRandom token, v DB jen SHA-256 hash + expirace
(`user_settings`, klíč `password_reset_token`, tvar `<sha256hex>:<expiryMillis>` –
žádná změna schématu). Pasti a vědomé trade-offy:
- **token v URL** (`/resetPassword?token=…`) – může se objevit v access logu
  proxy/browser history; token je jednorázový, 24 h a jen poslední vygenerovaný
  platí, riziko proto akceptováno (klasický vzor „magic link"),
- veřejné reset stránky musí zůstat **server-side Play šablony**
  (`forgotPassword.scala.html`, `resetPassword.scala.html`) – React SPA visí za
  autentizací; stránky vystavuje `Application` (conf/routes, ne react.routes),
- POST `/forgotPassword` vrací **vždy stejnou flash hlášku** bez ohledu na existenci
  účtu (anti-enumerace, M5); výjimka: smazaný účet mail nedostane, ale odpověď je
  stejná,
- nová žádost token **přepíše** (platnost má jen poslední), po úspěšném resetu se
  řádek maže; audit: `UserActivity.PasswordReset` (22).

### Texty e-mailů: název a URL instance jen z konfigurace

Texty v `conf/messages.yaml` nesmí obsahovat název aplikace ani doménu natvrdo – klon aplikace
(`conf/pladias.conf`, `conf/dalibor.conf`, `conf/slovak.conf`, `conf/cevs.conf`) by je zdědil špatně.
Používají se proto placeholdery `MessageFormat` a hodnoty se předávají z konfiguračních direktiv:

- `server.displayName` – krátký název instance (`ServerConstants.getDisplayName()`,
  `IConfigService.getDisplayName()`), bez direktivy se fallbackuje na doménu,
- `server.hostname` (+ volitelná `server.protocol`) – základ veřejných odkazů
  `ServerConstants.baseUrl()` → `<protocol>://<hostname>`,
- název pro UI se dál bere z DB `PlayMessage.project_name` (editor textů); do e-mailů se používá
  `server.displayName`, protože `project_name` je rich text (FE si z něj musí odstraňovat HTML tagy).

Úskalí:
- **`conf/_messages` je mrtvý archiv** – play-i18n načítá jen soubory s basename `messages`
  (`play.i18n.files = ["messages"]`); texty se mění výhradně v `conf/messages.yaml`
  (+ `conf/messages.yaml.en`), delší mail texty se v YAML píší jako block scalar `|`.
- `messages.at(...)` běží přes `MessageFormat`: závorové závorky jsou placeholdery a apostrof je
  speciální znak (musí se zdvojit). Zapomenutý argument žádnou chybu nehodí – v textu zůstane
  `{1}`, takže nové texty buď pokryj testem, nebo je ověř na odeslaném e-mailu.
- uvítací e-mail býval text v DB (`play_messages.key = 'new_user_mail'`); po přesunu do bundle
  zůstávají DB řádky jako sirotci (neškodné) a sysAdmin editor je nezobrazuje –
  `PlayMessage.getConstantKeys()` reflektuje jen konstanty `*_KEY`.


---

## Permissions

### Record edit permissions are backend-owned
- The backend computes
  `canEditCommonFields` / `canEditValidationFields` (and `canResolveComments` in the full DTO)
  in a single place - `app/service/records/RecordEditPermissions.java` - and the frontend only
  mirrors these flags (`useRecordPermissions`). Never re-derive editing rights in FE code.
- `RecordEditPermissions.forUser(user)` costs 2 queries (supervised taxa + managed projects) -
  create it once per request and pass it into `RecordPladiasDto.fromRecord` /
  `RecordPladiasFullDto.fromRecord` (the DTO signatures enforce this by taking `null = no edit`).
- User roles arrive as `roles: string[]` from `GET /api/react/config` (backend enum
  `models.UserRole`); the FE `User` model exposes `hasRole()` with `isMapAdmin`-style getters
  as aliases.
- Semaforová pole (`VALIDATION_STATUS`, `ORIGINALITY_STATUS`, `HERBARIUM_QUALITY`,
  `INCLUDED_IN_MAP`, `ENVIRONMENT`, `DETREV`, `REMARK_*`) řídí flag záznamu
  `canEditValidationFields`; smí je měnit mapAdmin, bulkEditor a revizor taxonu záznamu
  **přímého i nadřazeného** (intervalová operace nad nested set `taxon.left`/`taxon.right` v
  `RecordEditPermissions.isElligibleForRecordValidation`). Proto je nikdy negatujte
  `user.supervisedTaxonIds` z `/api/react/config` – ten obsahuje jen přímé revizory a
  revizor nadřazeného taxonu by přišel o právo, které mu server přiznává (a naopak).

---

## Resilience

### Instance heartbeat (`useInstanceMessages`)
- The heartbeat polls `GET /api/react/infoGlobal` (maintenance messages) and is the **only** owner
  of that polling – `FlashMessages.tsx` renders nothing and only mirrors its props into the toast
  store (section F): the full set on first load, a diff on content change (new messages open,
  removed messages close their toast).
- **Hidden tab → no polling.** `visibilitychange` pauses the schedule; returning to the tab fires
  one tick immediately and `FlashMessages` resyncs its toasts (closes the current ones, re-shows
  the active messages – auto-dismissed toasts would otherwise be missed while the tab was away).
  A user-visible behavioral requirement (section A), verified by unit tests on fake timers.
- **Failures do not wipe messages.** A network hiccup keeps the last known messages in the UI;
  only after 3 consecutive failures a warning „instance status messages are unavailable“ appears.
- **Exponential backoff:** after failures the interval grows 30 s → 1 min → 2 min → 5 min (cap);
  a success resets it to 30 s. The endpoint is cheap (`MaintenanceMessageUtils.getMessage()`).
- **401 → redirect to `/login`** is handled by `apiClient`, not by the hook.

### Roles are backend-owned (FE mirror in `models/UserRole.ts`)
- The FE `USER_ROLES` const mirrors the backend enum `app/models/UserRole.java` 1:1
  (`mapAdmin`, `bulkEditor`, `traitAdmin`, `sysAdmin`, `taxonAdmin`, `asyncImporter`, `biblioAdmin`).
  When adding a role on the backend, add the same key to `USER_ROLES` – `parseRoles` then logs a
  `console.warn` about BE↔FE drift on unknown keys (visible at SPA startup).
- `ProtectedRoute` props are typed (`requiredRole?: UserRole`, `requiredRoles?: readonly UserRole[]`,
  `requiredModule?: InstanceModule`) – a typo in `App.tsx` route definitions fails `tsc -b`.
  Module availability is declared in `InstanceConfig.hasModule()`, not hardcoded in the component.
- `biblioAdmin` stays in the FE union on purpose: it is consumed by `UsersTable`
  (user administration checkbox) and dropping it would false-positive the drift warning.

### Notifications are store-owned, not component-owned (section F)
- One-off feedback lives in `stores/notificationStore.ts` (zustand) and is rendered by `<Toasts />`
  in `Layout.tsx` – it survives navigation and page crashes (it sits outside `ErrorBoundary`).
- **Deduplication contract:** `apiClient` centrally notifies 403 and network failures and marks
  the thrown `ApiError` with `notified = true`. A component `catch` must use
  `notifyApiError(err, fallback)` instead of pushing manually, otherwise the same failure
  produces two toasts. Raw-`fetch` code (pre-migration) never sees `ApiError`, so it pushes directly.
- Background requests (heartbeat via `loadInstanceMessages`, project name) pass `silent: true`
  to apiClient – their failures have their own graceful handling (unavailable banner, empty brand)
  and must not spam toasts.
- `danger` notifications are sticky on purpose (no auto-dismiss); a toast that closes itself
  before the user reads it is worse than none.
- The store itself keeps the stack from piling up/hanging: a push identical to a visible
  notification (same type + `message`/`html`) merges into it and only resets its timer
  (N parallel failed requests = one toast, not a column of copies); the visible stack is
  capped at 5 – the oldest is closed first, sticky `danger` included; on
  `visibilitychange` → visible, overdue auto-dismiss toasts are closed immediately and the
  remaining timers re-armed with the rest of their time. Hidden-tab `setTimeout` throttling
  (Chrome intensive throttling, Safari suspension) would otherwise keep expired toasts on
  screen after the user returns to the tab.


## sekce atlas

### Pokročilé vyhledávání (`/atlas/advancedSearch`, `components/atlas/search/advanced/`)

- **`committerId` musí být ve formuláři vždy přítomný** (fallback `-1`): `PageSearchService` v podmínce JOINu
  čte `form.committerId != -1` bez null kontroly – Integer unboxing NULL vyhodí NPE a vyhledávání selže.
  `buildAdvancedSearchPayload` proto vždy appenduje `committerId=-1`, když filtr není vyplněný/viditelný
  (parita se starým formulářem, který měl hidden input s fallbackem -1).
- **Vyhledávání bez filtru vrací prázdný výsledek (ochrana proti přetížení)**: `SearchController.SearchForm`
  .`hasActiveFilter()` pokrývá všechna filtrovací pole (řídicí pole `export_type`/`sortBy`/`sortOrder`/`aggregates`
  a `include_subtaxa` nejsou filtr, `committerId=-1` = „bez výběru"); bez filtru `PageSearchService` vrací prázdné
  záznamy/kvadranty/agregace (dashboard widgety dostanou prázdné buckety) a excel export prázdný soubor. Chrání to
  všechny UI (pokročilé vyhledávání i starý formulář) proti vylistování/agregaci celé tabulky záznamů. FE parita:
  `hasFilterValues` (advancedSearchRequest) používá stejné vyloučení base klíčů.
- **`include_subtaxa` má výchozí `true`** (backend `getInclude_subtaxa()` NULL → false); store proto
  inicializuje i resetuje hodnoty na `{includeSubtaxa: true}`. Odškrtnutí se posílá jako nepřítomnost klíče.
- **Filtr „hlavní skupina“ (`mainGroup`)**: našeptává taxony **nad** polem taxon – ranky má každá instance
  vyjmenované v conf `atlas.mainGroupTaxonRanks` (pladias/slovak `[24]` čeledi, dalibor `[15]` říše, default
  `[]` = filtr fakticky bez nabídky); `TaxonRanksUtils.getImportableRankIds()` (rod a níže) se zde nepoužije.
  Na rozdíl od `taxon_name` se transportují **id** taxonů (středníky oddělený seznam), ne latinské názvy, a
  **nemá companion** `include_subtaxa` – ořez na nálezy všech podtaxonů je vždy. Podstrom se nerozkládá do
  `R.taxon_id IN (:ids)` (říše = desetitisíce id), ale do intervalového testu nad nested set
  (`(T.lft >= :x AND T.rgt <= :y) OR …`, `T` JOIN staví `buildFromClause` vždy); meze se vážou pojmenovanými
  parametry a vnořený vybraný rozsah se zahazuje (`PageSearchService.collapseNestedRanges`). Neznámá id
  (smazaný taxon, hodnota persistovaná z jiné instance) → `FALSE`, nikdy tiše zahozený filtr (vzor `quadrant`);
  proto je součástí i `hasActiveFilter()`.
- **Viditelnost filtru = aktivita filtru**: skrytý chip se do dotazu neposílá, jeho hodnota ale zůstává ve
  store (sessionStorage) a po znovuzobrazení se vrátí na chip. Hodnoty filtrů nejsou server data → zustand
  store s persist do sessionStorage (+ userId guard proti logout/login ve stejném tabu); viditelnost je
  user setting na backendu (`atlas_advancedsearch_filtersvisible`, JSON pole FilterId, vzor
  useRecordSourceVisibility).
- **Filtr „mapovací pole“ (`quadrant`) a prázdné `IN ()`**: `MapSquareResolver.resolve` vrací vždy obě množiny
  (squares i quadrants) **nenull** – strana bez shody je prázdná. `PageSearchService.addQuadrantsSquaresFilter`
  proto vyhodnocuje aktivitu podle **prázdnoty**, ne nullosti: prázdná množina svázaná do `p.id IN (:ids)`
  vyrenderuje Ebean jako `IN ()` → SQL syntax error a celé vyhledávání spadne do prázdného výsledku (chyba jen
  v logu). Vstup normalizuje `getSquareData` (lowercase – 5852A ≡ 5852a; oddělovače `; . , ， mezery`),
  tvarově neplatné kusy se přeskočí; když se nezresolvuje nic, generuje se `FALSE` → prázdný výsledek, nikdy
  ne tiše zahozený filtr. Excel import záznamů (`VascularRecordWrapperBuilder`) zůstává přísný (split `;`,
  neplatný kód = chyba řádku) – normalizace je pouze ve vyhledávací cestě.
- **Auto-vyhledávání** (bez tlačítka Vyhledat): spouští se s debouncem 200 ms po zavření popoveru chipu
  (mouseleave / klik mimo / Esc), po **potvrzení hodnoty výběrem** (výběr z taxon autocomplete / typeahead,
  přepnutí jakéhokoli checkboxu v popoveru – `onCommit`/`onValueCommitted`, popover zůstává otevřený) nebo po
  přepnutí viditelnosti filtru. Spustí se jen při
  změně payloadu (`payloadEntriesEqual` – pořadí položek určuje registr) a jen když payload má hodnoty filtrů, nebo už
  proběhlo hledání (`hasFilterValues`) – pouhý přeběh myší přes chip nespustí dotaz na všechny záznamy.
  Po refreshi / návratu na stránku se vyhledávání automaticky spustí, pokud jsou uložené hodnoty filtrů
  (čeká se na načtení viditelnosti filtrů z backendu, aby se poslal správný payload). Timer si hodnoty filtrů čte
  **až v okamžiku spuštění ze store** (`useAdvancedSearchStore.getState().values`) a dotaz přes `queryRef` – commit
  přichází ze stejné události jako `setFilterValue`, closure z renderu by držela hodnoty před výběrem.
- **Souběžná hledání se stornují, pozdní výsledek se zahazuje** (`useSearchQuery`): každé prohlížečové hledání
  (search / stránkování / řazení / velikost stránky / refresh po BulkEditu) drží vlastní `AbortController`
  (`activeSearchRef`); nové hledání předchozí zruší a jeho odpověď se nesmí zapsat do stavu (`isCurrent()` kontrola
  po awaitu, `isAbortError` se polyká bez hlášky). Původní chování bez storna je gotcha z produkce: pozdní
  odpověď staršího dotazu (bez nového filtru) přepsala výsledky novějšího a uživatel viděl „filtr se
  neaplikoval“. Deduplikace auto-vyhledávání (`payloadEntriesEqual`) proto srovnává s payloadem naposledy
  *odeslaným* (`lastRequestedPayloadRef` v `AdvancedSearch`), ne s `query.lastPayloadEntries` – ten se aktualizuje
  až po úspěšné aplikaci výsledků (invariant: odpovídá zobrazeným záznamům, používá ho stránkování, export i BulkEdit).
  Excel export je z rušení vyňatý (samostatná akce, nezruší probíhající prohlížení výsledků).
- **Popover chipu focusne vstup hned po otevření** (hover i klik-pin; FilterChip efekt na `show`): vstup se hledá
  přes `document.getElementById('filter-popover-{id}')` (popover je v portálu na body). **Focus musí čekat na první
  napozicování popperem a jít s `preventScroll: true`** – bootstrap `.popover` nemá v CSS `position` a `usePopper`
  vrací před prvním update **prázdné styly**, takže čerstvě mountovaný popover leží ve statické pozici na konci
  `document.body` (portál se připojuje za `#react-app`) – obyčejný `focus()` by odscrolloval stránku na její konec.
  Focus se **nepřebírá, když uživatel píše jinde** (`document.activeElement` je input/textarea/select/
  contenteditable **mimo všechny popovery filtrů**) – přeběh myší přes řádku chipů nesmí přepnout psaní do cizího
  pole (např. filtr tabulky výsledků). Focus v **jiném** `.filter-chip__popover` se za psaní jinde nepovažuje:
  při přeběhu mezi chipy drží umírající popover předchozího chipu (zavírá se až po CLOSE_DELAY_MS) stále focus
  – nový popover ho proto musí převzít hned, jinak by autofocus fungoval jen „na liché hovry". Psaní (jakákoliv klávesa) dovnitř popoveru ho připíchne (pin), aby odjetí myši nezavřelo popover uprostřed
  psaní; **Enter v textových vstupech** (text/number/textarea/rozsahy, `onEnter`) popover zavře → spustí vyhledávání.
- **Hlavička výsledků (ResultsTabs): flex položka s taby potřebuje `flex-basis: 0` a `min-width: 0`** (inline
  styl, bootstrap utility chybí – `flex-grow-1` nastavuje jen grow). Bez basis 0 je hypotetická hlavní velikost
  položky (podle níž flexbox rozhoduje o **zalomení řádku** – nikoli podle min-content) daná obsahem, tedy celou
  tabulkou uvnitř, a tlačítko „Hromadné úpravy" (`justify-content-between flex-wrap`) vypadne na další flex řádku
  **pod celou tabulku**, až na konec stránky. S basis 0 položka vyroste do zbývající šířky řádku a tabulka se při
  potřebě scrolluje horizontálně ve svém `.table-responsive` (react-bootstrap `Table responsive`).
- **Pladias ID filtr normalizuje vstup na čísla oddělená středníky** (FilterEditor, flag `idList` v registru):
  `raw.replace(/\D+/g, ';')` – jakákoli sekvence necel (mezera, čárka, konec řádku, písmeno i vícenásobný středník)
  se sloučí na jediný `;`, takže vložení seznamu funguje s libovolným oddělovačem. Backend
  (`SearchController.getPladiasIdValues`) splituje `[;\r\n]+`, trimuje a necelé tokeny zahazuje – čárka by bez
  normalizace hodnotu tiše rozbila (tokeny by se vyfiltrovaly).
- **Taxon filtr podporuje vícenásobný výběr**: hodnota je pole vybraných taxonů (`TypeaheadOption[]`, vykresluje
  `AutocompleteMultiple` – řízený multi typeahead nad providerem), do payloadu jde `taxon_name` s latinskými názvy
  oddělenými středníkem. Backend `SearchForm.getTaxonNameValues()` splituje `[;\r\n]+` (starý formulář s jediným
  názvem zůstává kompatibilní) a `addTaxonFilter` staví jednu IN podmínku přes všechna vybraná taxa i jejich
  podtaxony (deduplikovaně, mezi taxony je OR); neexistující název i samé oddělovače končí výjimkou
  „Invalid taxon name" → prázdný výsledek (fail-safe jako dřív).
- **Filtr „je v polygonu"** (`polygon`, kind `polygonMap`): klikáním do mapy ČR (`MapCanvas` + osm vrstva,
  `PolygonMapEditor` – bez pluginu pro kreslení, vrcholy přidává `useMapEvents` click) se staví uzavřený prstenec,
  který se jako **WKT (lon lat, SRID 4326, 6 desetinných míst)** posílá v `polygonWkt`. Konverzi [lat, lon] ↔ WKT
  drží `polygonWkt.ts` (Leaflet a WKT mají opačné pořadí souřadnic; uzavření = duplikát prvního bodu). Backend
  (`addPolygonWktFilter`) váže WKT jako pojmenovaný parametr do
  `ST_Intersects(ST_GeomFromText(:polygonWkt, 4326), R.coords_wgs)` – záznamy bez souřadnic protínání nesplní.
  Popover chipu je pro tento kind rozšířený (`.filter-chip__popover--wide`, max-width přes bootstrap proměnnou –
  stejné pravidlo specificity jako základní 360px varianta, musí stát v SCSS za ní).
- **„Jen s komentářem" + „jen s nevyřešeným komentářem" = jeden filtr „stav komentáře"** (`commentStatus`, kind
  `checkboxGroup`): hodnota je pole vybraných voleb (`TypeaheadOption[]` s řetězcovými id = payload klíče
  `commented`/`unresolvedComment`) – reuse existujícího zpracování polí (store, chip label, `isEmptyFilterValue`),
  pořadí voleb drží registr (stabilní chip i payload). Po sloučení se stará persistovaná hodnota/viditelnost
  (`commented`/`unresolvedComment` v sessionStorage/user settings) ignoruje: neznámá id zahazuje `parseVisibleFilters`,
  osiřelé klíče hodnot se do dotazu nedostanou (payload se staví z registru).
- **Popover místo Dropdownu v chip řádce** (FilterChip/AddFilterPopover): react-bootstrap `Dropdown`
  s `autoClose="outside"` nešel po otevření zavřít klikem na toggle (zavření na mousedown + následný click
  na toggle ho znovu otevřel). Používáme řízený `Overlay` + `Popover` s vlastním document listenerem
  (mousedown mimo chip/popover + Esc zavírá). Pozor: odmontování popoveru po `show=false` probíhá
  **asynchronně** (NoopTransition onExited efekt) – testy musí čekat (`waitFor`).
- **react-bootstrap Overlay přepisuje ref child elementu** (`cloneElement` injektuje vlastní ref pro
  popper) – `ref` na `<Popover>`/jakkoli Overlay child tedy **nikdy nezavolá vlastní callback**. Pro
  dotazy „je klik uvnitř popoveru?" proto používáme `event.target.closest('.filter-chip__popover')`
  (popover je v portálu na body), ne ref. A testy interakcí s popoverem musí simulovat reálnou sekvenci
  `fireEvent.mouseDown` + `fireEvent.click` – samotný `click` mousedown nespustí a skryté chyby
  „mousedown zavře popover dřív, než doběhne click" neprojeví.
- **Zvětšení popoveru vyžaduje přepis `--bs-popover-max-width`** se zvýšenou specificitou
  (`.popover.filter-add-popover { --bs-popover-max-width: … }`): bootstrap `.popover` sám nastavuje
  `max-width: var(--bs-popover-max-width)` i proměnnou (default 276px) – jednoduchá třída
  `.filter-add-popover { max-width: … }` má stejnou specificitu a podle pořadí CSS chunků prohraje,
  popover zůstane úzký a sloupce v něm se srovnají pod sebe.
- **Excel export z tabu Download záměrně nechodí přes `useSearchQuery.search`** – excel payload (`export_type=excel`)
  by zůstal v `lastPayloadEntries` a rozbil stránkování tabulky (`resolvePageSize` vynucuje exportní page size).
  Používá vlastní `useAdvancedSearchExport` nad stejnou službou.
- **Excel export vrací stejná data jako tabulka** – dříve backend jen pro `export_type=excel` přidal omezující
  podmínku (`PageSearchService.addExcelPermissionsFilter`: přiřazené taxony / vlastní dávka / CC licence) a
  `INNER JOIN atlas.batch` (tím padaly záznamy bez dávky); `SearchController` navíc vyžadoval přiřazený
  příspěvkový projekt. Výsledkem byl prázdný sešit tam, kde tabulka ukazovala stovky nálezů. Omezení bylo
  záměrně odstraněno, export se liší jen datovým stropem řádků (`EXCEL_EXPORT_PAGE_SIZE` 10 000 / mapAdmin 100 000).
  Přetrvává: `PageSearchService.search` polyká výjimky do prázdného výsledku – `X-Excel-Records-Exported: 0` +
  **chybějící** `X-Excel-Total-Records` = výjimka na backendu (log „Failure during record loading.“),
  `X-Excel-Total-Records: 0` = filtr skutečně nic nenašel.
- **Excel export se liší podle typu instance jen ve sloupcích** – necevnatá instance má navíc
  `SearchTableDataGeneratorNonVascular` (5 sloupců z `atlas_nonvascular.records_extension`: lokalita pomocná,
  substrát, substrát 1, substrát 2, chemická data – stejné pořadí jako
  `ExtendedRecordTableDataGeneratorNonVascular` pro detail záznamu) a `PageSearchService.buildSearchResultsQuery`
  k nim přidává `LEFT JOIN` jen při `isNonVascular()`, protože schéma `atlas_nonvascular` na cevnaté DB být
  nemusí. Dlouho tady byl jen `throw UnsupportedOperationException` v `RecordTableDataFactory` – v necevnaté
  instanci se tedy neexportovalo nic a jevilo se to jako „export selhal“, ačkoli tabulka data ukazovala
  (hlídá `SearchTableDataGeneratorShould`).
- **Selhání excel exportu musí skončit chybou, ne prázdným souborem** – sešit se generuje do dočasného souboru
  (`PageSearchResultSerialization.writeWorkbook`) a odpověď se staví až nad hotovým souborem; selhání →
  `500` + `JsonResult.error`. Původní `PipedInputStream` + `CompletableFuture` odeslaly `Content-disposition`
  i `X-Excel-Records-Exported` dřív, než se cokoli zapsalo – klient dostal 200 s 0B tělem a hlavičkami
  tvrdícími opak. Dočasný soubor maže `SearchController.deletingStream` při zavření proudu, FE se pojišťuje
  kontrolou 0B těla (`useSearchQuery` i `useAdvancedSearchExport`). `X-Excel-Records-Exported` počítá
  **zapsané** řádky; řádek vynechaný kvůli výjimce jde do logu (`logger.error` k záznamu,
  `logger.warn` s celkovým počtem vynechaných).
- **Dynamické i18n klíče z registru filtrů** se typují `t(key as never)` (typované i18n zná jen literály; vzor
  useSearchOptions) – klíče v datech (labelKey/titleKey) nevidí i18n audit, proto sanity test v
  `advancedSearchRequest.test.ts`.
- **Negativní filtry („hledat BEZ zadané hodnoty“)** – sedm filtrů má v registru flag `negatable`
  (lokalita, lokalita nebo obec, příjmení i jméno nálezce, pramen, poznámka, původ/projekt). V popoveru je
  přepínač (`FilterEditor`, zustand slice `negated`), v textovém vstupu slouží jako jeho zkratka **úvodní `!`** –
  ten je proto v těchto filtrech **rezervovaný** (escape sekvence záměrně není, YAGNI) a před odesláním se z
  hodnoty ořezává (`withoutNegationPrefix`), aby se nedostal do dotazu ani dvakrát na chip. Do payloadu filtr
  kromě hodnoty přidá flag `<payloadKeys[0]>_not` (`project[]` → `project_not`); **vlajka bez hodnoty filtrem
  není** – `hasActiveFilter()` ji záměrně nevyhodnocuje a `buildAdvancedSearchPayload` ji vysílá jen k
  neprázdné hodnotě, jinak by přepínač naprázdno vypnul ochranu proti vylistování celé tabulky. Přepínač je
  autoritativní: jeho vypnutí musí smazat i `!` z rozepsané hodnoty, jinak by efekt zkratky přežil.
- **Negace v SQL potřebuje `COALESCE` a `NOT EXISTS`**: `PageSearchService` staví negativní LIKE jako
  `lower(COALESCE(col, '')) NOT LIKE …` – bez `COALESCE` by `NOT (NULL LIKE …)` padalo na NULL a záznamy
  bez údaje, které „nejsou Horák“ také splní, by z výsledku vypadly; u projektu je to totéž přes
  `(R.project_id IS NULL OR R.project_id NOT IN (:projectIds))`. **Nálezce se neguje `NOT EXISTS` nad
  poddotazem** (`addFinderFilter`) a `buildFromClause` k tomu nesmí přidat JOIN na `atlas.records_authors`
  (`hasPositiveFinderFilter`): přes `INNER JOIN` by (a) zmizely záznamy bez nálezců a (b) u záznamu s více
  nálezcemi by řádek dalšího sběratele splnil `NOT LIKE`, takže by vyloučený záznam ve výsledku zůstal.
  Kladný a negativní filtr nálezce můžou stát vedle sebe (každý má vlastní výraz). Negace se vztahuje na
  celou WHERE klauzuli, takže se automaticky promítne do tabulky, kvadrantů, dashboardu i excel exportu.
- **Negativní textový filtr znamená „neobsahuje“, kladní zůstává přesný**:
  `SqlUtils.toRegex` jen převádí `*` na `%` – žádné implicitní `%…%` kolem hodnoty.
  Kladní filtr je proto shoda podle zadaného vzoru (uživatel píše `*pastvin*`); totéž by
  u negace bylo k ničemu („!Šumava“ by vyloučil jen záznamy s lokalitou přesně rovnou
  „Šumava“, uživatel by viděl téměř stejné výsledky a soudil, že filtr nefunguje). Proto
  `PageSearchService.toNegativeRegex` u negativních filtrů (a uvnitř `NOT EXISTS`
  poddotazu u nálezce) doplní `%…%`, pokud uživatel žádnou masku nezadal; vlastní `*`
  ani `%` zůstávají závazné. Kladní stranu to nedosahuje – tam je přesné chování
  záměrně (slučitelnost se starým formulářem).
- **Nový field Play formuláře potřebuje getter+setter** (platí obecně, nejen `SearchForm`):
  `formFactory.form(...).bindFromRequest()` váže přes `BeanWrapperImpl`, tedy přes JavaBeans property;
  přímé vážení public fieldů běží jen při `play.forms.binding.directFieldAccess=true`, což v projektu
  zapnuté není. Bez accessoru se hodnota do objektu nikdy nedostane a filtr se chová jako prázdný –
  negace v `SearchForm` se tak chovala úplně stejně jako kladní filtrování.

### Kategorie substrátu (ne-cevnaté): provázání hlídá jen aplikace

`atlas_nonvascular.substrate_2.substrate_1_id` je sice FK na referenční tabulku, ale **mezi** `records_extension.substrate_1_id` a `records_extension.substrate_2_id` žádný constraint není – DB strpí záznam s upřesněním z jiné hlavní kategorie i upřesnění bez hlavní kategorie. Jediný garant je `RecordsService.updateDaliborSubstrate1/2` (a importní `NonVascularRecordWrapperBuilder`): změna hlavní kategorie tichou kaskádou maže neslučitelné upřesnění, vymazání upřesnění naopak hlavní kategorii ponechá. Jakákoliv nová cesta, která do těchto sloupců sahá (bulk edit, API, migrační SQL), proto musí obě pole měnit spolu. Frontend duplicuje týž invariant v `components/atlas/record/substrateCascade.ts` (test `substrateCascade.test.ts`), aby optimistická kopie po uložení jedné kategorie neukazovala kombinaci, kterou server nikdy nepřijme.

### `SingleSelectEdit` dříve neuměl hodnotu vymazat

`onChange` zahazoval prázdnou hodnotu (`if (optionId)`) a tlačítko OK bylo bez výběru disabled – „-- vyber --“ byl jen placeholder, takže pole se dalo měnit, ale ne zrušit, ač backend `null` v PATCH běžně umí (`RecordUpdateController.editField`). Vymazává se teď přes volbu `clearable`: prázdná hodnota je záměr (`clearRequested`) a PATCH jde s `null`. Pozor při dalším vývoji – `selectedOption === null` samo o sobě „vymazat“ neznamená.

### PATCH klíče ne-cevnatého rozšíření musí FE skrývat podle `isVascular`

`PATCH /api/react/atlas/record/:recordId` je společný pro cévnaté i ne-cevnaté instance a sám typ instance nezkoumá – klíče `SUBSTRATE`, `SUBSTRATE1`, `SUBSTRATE2`, `CHEMICAL` a `LOCALITYEXTRA` (pomocná lokalita) vedou v `RecordsService` vždy přes `Record.getNonVascularExtension()`, které je v cévnaté instanci `null` → `nonVascularExtension()` hodí `IllegalArgumentException` („Zaznam neobsahuje data ne-cevnatych rostlin.“). Dostupnost takových polí proto hlídá frontend: inline editace i sekce hromadných úprav (`BulkEdit` – lokalita pomocná) se vykreslují jen při `!useInstanceConfig().isVascular`, obdobně jako `scope: 'nonVascular'` v `advanced/filterRegistry.ts`. Nové ne-cevnaté pole tedy vždy potřebuje obě strany zámku (skrývání v FE, chybovou hlášku v BE), jinak se uživateli cévnaté instance zobrazí tlačítko, které vždy selže.

### CSP: externí obrázky a mapové podklady
CSP `img-src` (conf/common.conf) povoluje jen `'self' data:` + GeoServery CZ/SK a tile servery podkladů (OSM/OpenTopoMap/ČUZK). Obrázky (markery apod.) proto **nikdy nenačítat z externího CDN** (raw.githubusercontent.com apod. – produkce je zablokuje), ale bundlovat lokálně přes Vite import (vzor: `RecordMap.tsx` – `leaflet/dist/images/*`, `src/assets/markers/*`). Přidání nového tile/WMS zdroje vyžaduje rozšíření `img-src` v conf/common.conf (tiles jsou `<img>`, WFS GeoJSON jde přes `connect-src`).

### asynchronní mapové vrstvy: pozdní odpověď, bubrování kliknutí, `taxonId` až po dojití dotazu

`core/mapLayers` zakládá vektorové vrstvy imperativně v `useEffect`u (`SquaresOverlay`,
`layers/WfsLayerView`). Tři mouchy na jednu ránu, které se podílely na „občas nefunguje
dvojklik / pravý klik na čtverci“ v `mapMain`:

- **Pozdní odpověď vyhrává.** Effect bez `AbortControlleru` a bez stráže nainstaluje
  vrstvu z odpovědi, která se dokončí **jako poslední** – i když mezitím proběhl re-run
  z jiných parametrů. K tomu stačí, aby se `taxonId` změnil během prvního (pomaliného)
  stažení `common:squares`. Drží to `createResponseGuard()` (`components/responseGuard.ts`,
  test `responseGuard.test.ts`) + `AbortController`; `fetchWfsGeoJson` `signal` umí.
- **Listnery nesmí držet closure z renderu.** Hodnoty, které se mění (`params.taxonId`,
  `onSquareDoubleClick`, `navigate`), se čtou z `latestRef`; díky tomu jsou handlery
  stabilní a datový effect běží jednou za mount. Kdyby byly v deps, GeoJSON se stahuje
  znovu pokaždé a s ním i závod výše. Navíc `MapMain` podává `taxonId` z `useParams`,
  ne z `taxon?.id` – bez cache (`queryClient`: `gcTime: 0`) by první rendery viděly
  `undefined` a vrstvy s `viewParams TAXON_ID` se stavěly dvakrát.
- **Třetí argument `L.Evented.on(type, fn, context)` je kontext handleru, ne options.**
  `on('click', fn, {bubblingMouseEvents: false})` tudíž mlčky nic nevypne (Leaflet
  se dívá do `options` vrstvy v `_findEventTargets`) a klik na čtverec navíc spustí i
  `map.on('click')` – tedy popup na pozadí. Vypíná se to jako volba `L.geoJSON(..., {bubblingMouseEvents: false})`.
  Prodleva popupu po kliknutí musí být delší než systémový interval dvojitého kliknutí
  (400–500 ms), jinak se popup otevře mezi oběma kliky a jeho kontejner (Leaflet na něm
  vypíná propagaci kliků) sebere ten druhý; druhý klik se navíc pozná podle
  `originalEvent.detail > 1`.

- **`bbox` musí být stav, ne ref – jinak vrstva po zoomu zmizí.** Původní
  `WfsLayerView` po `moveend` (který spíná i zoom) vrstvu jen smazal a data pro
  nový pohled nikdy nevyžádal: `loaded` nebylo v deps datového efektu a bbox se
  počítal až při renderu. Nyní je stažená oblast `fetchedBbox` stav, je součástí
  `wfsUrl`, a tím i deps efektu, který data stahuje; „dotáhnout“ se rozhoduje
  podle `isViewOutsideFetchedBbox` (pohled vypadl z bufferované oblasti).
- **`bbox` se posílá jako `west,south,east,north` + `EPSG:4326` a `CRS:84`
  tam nedávej.** Oficiální osy `EPSG:4326` jsou `lat,lon`, což svádí přepnout na
  `CRS:84` – na interní instanci GeoServeru to ale bylo otestováno a vrací to
  nula záznamů (v `bbox` i jako `srsName`), ač data existují. Než se server
  přesvědčí, je `EPSG:4326` + `lon,lat` domluvená značka, ne tvrzení o osách.
- **Vrstvy závislé na `commonThreshold` se nesmí mountovat dřív, než dojde
  nastavení mapy taxonu.** `Layer` mountuje líně, takže první render je mountne
  jako viditelné (přes `LAYER_DEFAULTS`), WFS dotaz odstartuje a o renderer
  později je skryje `getVisibilityOverrides` – na síti je vidět 200 s daty, na
  mapě nic. `MapComponent` v `components/atlas/mapPreview` je proto drží
  nemonotované, dokud nastavení nedorazí (`THRESHOLD_DEPENDENT_LAYERS`).
- **Poloměr markerů roste se zoomem, jinak jsou „zmizelé“.** `radiusByZoom`
  předchozí hodnoty (1 px na zoomu 6, 3 px na zoomu 7) byly na náhledové mapě
  prakticky neviditelné – na rozdíl od skutečného zmizení vrstvy se pozná podle
  toho, že `path` prvky v DOM zůstávají a liší se jen `r`.

### nový zdroj záznamů map detailu (tab/markery)

`ProjectType` je union v `frontend/src/models/AtlasRecords.ts` a většina FE struktur je `Record<ProjectType, …>` – compiler vynutí nový klíč ve všech tvarech, ale **ne** v runtime asercích testů (vitest `toEqual`), ani v `RECORD_SOURCES` (viz níže – bez něj se tab nevykreslí, jen ticho). Checklist FE: `ProjectType`/`EXTERNAL_PROJECTS`/`RecordsByProject(Minimal)` (AtlasRecords.ts), `RECORD_SOURCES` + helpery (recordSources.ts), `MARKER_CONFIG` (RecordMarkers.tsx), typy scroll-fn (MapDetail.tsx + InfoPanel.tsx), fixtures testů (InfoPanel.test `makeRecords` bez nového klíče spadne na `records[source.id].length`, protože default config renderuje všechny taby). BE: enum `ProjectType` (abbrev = URL segment i hodnota v conf `atlas.externalRecordSources` – překlep jako `CBS("csb")` znamená „Invalid project type“), case v **obou** switcích (`getNearbyRecords` i `getSquareRecords`) + SQL aliasy dle `RecordGbifMinimalDto.fromSqlRow` (čte `gbif_id`, ne `id`). Zapnutí v conf dřív, než jede BE část, rozbije **celé** načtení záznamů – FE stahuje mapu i tabulky v jednom `Promise.all`.

### kruh přesnosti záznamu = poloměr v metrech

Přesnost souřadnic je napříč zdroji **poloměr v metrech** a FE ji kreslí jako
`<Circle radius={přesnost}>`. Jediné místo, kde se to definuje, je
`components/atlas/mapDetail/AccuracyCircle.tsx` – používají ji `PladiasRecordMarkers`,
`RecordMarkers` (externí zdroje) i `RecordMap` (detail záznamu). Dřív byla vrstva
3× zkopírovaná a se `radius = přesnost / 2`, tedy dvakrát menší kruh než data říkají.
Hodnota se bere přímo jako metry, bez přepočtů mezi souřadnicovými systémy a
projekcemi (jde o orientační údaj). Zdroje: PLADIAS
`atlas.records.gps_coords_precision`, GBIF/iNat `gbif.records.coords_precision`,
ČBS `gbif.geoserver_inat_cbs_main.positional_accuracy` – poslední dva mají různé
názvy i typy, proto `MapDetailService.accuracyMeters()` (fragment
`::text` → regex → `::numeric` → `::int`, nečíselné na NULL): přes `SqlRow.getInteger`
by textová hodnota shodila celý detailMap, protože FE tahá všechny zdroje
v jednom `Promise.all`.

Past stejného druhu, která naopak chybu neudělá ani nenapoví: `SqlRow` na klíč,
který v SELECTU není, **nehodí výjimku, jen vrátí `null`**. `getNearbyPladiasRecords`
tak volal `row.getInteger("gps_precision")` nad aliasem `r.gps_coords_precision`
(a `validation_status_id` nad `r.validation_status`) – přesnost i validační status
přišly na mapu vždy prázdné a kruhy se prostě nekreslily. Kontrolou je proto
v každém `DB.sqlQuery` projít, že klíče `row.getX(...)` odpovídají aliasům
SELECTu. V témže dotazu se čte i `year`, jenže `atlas.records` **žádný sloupec
`year` nemá** (rok se odvozuje z `DateSpecifier`, srov. `RecordPladiasDto:161`) –
tooltipy markerů okolí proto rok neumí; dosadit `r.year` do SELECTu by nebyla oprava,
ale SQL chyba likvidující celou mapu.

### tlačítko „E“ (extent) musí být leaflet kontrola, ne absolutní div

Návrat mapy na výchozí pohled (`/atlas/mapDetail` i `/atlas/record`) kreslí jediná
složka `core/mapLayers/components/ExtentControl.tsx`. Používá se jako child mapy
(potřebuje `useMap`) a cíl návratu jí dá její mapa props – centroid čtverce s
výchozím zoomem, resp. poloha záznamu/návrhu se zoomem 13. Obal kontroly je skutečná
`L.Control` přidaná `map.addControl` do stejného rohu jako tlačítka zoomu: leaflet si
ji tam sám přiloží pod ně, takže odsazení rohu (v mapDetail
`.leaflet-top.leaflet-left { left: 50px }`), okraje i `pointer-events` pocházejí z
leaflet.css. Absolutně pozicovaný div (styl `LayerSwitcher`) by ty offsety musel
duplikovat a rozhodí ho i změna výšky zoom controlu.

Tiché pasti: obal sedí uvnitř mapového kontejneru, proto musí být
`DomEvent.disableClickPropagation` (bez něj klik na „E“ vyvolá `map.on('click')` –
na detailu záznamu tak navíc navrhne novou polohu) a `disableScrollPropagation` (kolo
nad tlačítkem by mapu odzoomovalo). Tlačítko se do obalu kreslí React portálem, jinak
by se titulek nedal překládat; prázdný obal se drží v `useState`, aby portál i
kontrola sdílely týž element – měnící se cíl návratu se tak projeví jen v Reactu, bez
přebudování kontroly.

### výchozí zoom map je kategorie šířky okna, ne jedno číslo

`core/mapLayers/hooks/useResponsiveZoom.ts` (hooky `useMapZoomSize`,
`useResponsiveZoom`) volí výchozí zoom mapy ze tří kategorií šířky okna: `small` do
1199 px, `standard` 1200–1599 px, `large` od 1600 px (meze v `ZOOM_SIZE_BREAKPOINTS`).
Hodnoty má každá mapa vlastní konstantu `ZOOM_BY_SIZE` ve své složce –
`mapDetail` 11/12/13, `mapMain` 7/8/9, `mapPreview` 6.5/7.5/8.5 (`standard` =
dřívější pevná hodnota), takže se posuny doladí mapu od mapy. `initialZoom` prop
zůstává a má přednost; hook se proto volá vždy samostatně a výsledek se teprve pak
vybírá – `initialZoom ?? useResponsiveZoom(...)` by byl podmíněný hook.

Ladění na čtvrtiny má smysl jen díky `zoomSnap` 0.25: nastavuje ho `MapCanvas`
(konstanta `MAP_ZOOM_SNAP`, přebitelná propem `zoomSnap`) a `RecordMap`, který
`MapContainer` zakládá sám. Leaflet by jinak v `Map._limitZoom` stáhl každý zoom na
celá čísla – hodnota 7.5 náhledu ani čtvrtinové doladění by se nikdy neprojevily
a pinch či `fitBounds` by skočily na celek. `zoomDelta` zůstává výchozí 1, takže
tlačítka +/−, dvojité kliknutí i klávesnice mění zoom po celých stupních; kolečko
počítá svůj krok jako násobek zoomSnapu, proto je o něco jemnější (jedno pootočení ≈
1,25 stupně místo 2).

Dva chytlavé body: (1) `minZoom` musí jít s kategorií dolů
(`minZoom={Math.min(MIN_ZOOM, defaultZoom)}`), jinak Leaflet na malém displeji tiše
vrátí zoom na svoje minimum (v mapDetail 12) a kategorie `small` se nikdy neprojaví;
(2) `MapContainer` čte `zoom` jen při mountu, takže přejetí do jiné kategorie za běhu
mapu samo nepřepne – projeví se až novým vykreslením mapy (jiný čtverec/taxon přes
`mapKey`) nebo tlačítkem „E“, které `setView` volá s aktualními props. Kategorie se
rozhoduje od šířky *okna* (`matchMedia`), ne od rozměru komponenty – mapy ve sloupci
(`Col lg/xl`) proto dostanou svůj zvětšený zoom jen přibližně; přesnější by byl
`ResizeObserver` nad kontejnerem mapy.

### Komentáře u atlas.record
Uživatel nemůže svůj komentář editovat aby nedocházelo k nejasnostem s ohledem na to že není verzován. Pouze osobám s vyšším oprváněním je tato možnost o pravena aby mohli např. smazat nevhodné výrazy.

Legacy aplikace nabízela u komentáře tři akce: „přesunout mezi vyřízené“, „přidat text komentáře do poznámky“
a „zcela vymazat bez zohlednění“. První odpovídá `resolve`, třetí dnešnímu `DELETE` (který je ale **soft** – text
zůstává v `records_history`, takže „bez zohlednění“ v plném smyslu obnoven nebyl). Druhá akce chyběla úplně a je
obnovená jako `POST /atlas/record/comment/:id/move-to-record-comment`: text se přilepí za `Record.comment`
(importní poznámka, `Record.java:126`) a komentář se smaže, v jedné transakci. Právo je právo na komentář
(`isUserElligibleToEditEverything`), ne právo na pole záznamu – proto endpoint navíc kontroluje zámek záznamu,
aby uzamčený záznam šlo poznámkovat jen běžnou cestou `PATCH {key: IMPORTCOMMENT}`.

FE strana: `RecordFloristic`/`RecordRemarks` si drží přes `useOptimisticRecord` vlastní lokální kopii
záznamu. Hook musel přestat přebírat po vnější změně jen `lastEditTimestampNum` a přebírat celý
refetchovaný záznam – jinak se přenesení komentáře do poznámky na stránce nikdy neobjeví (stará
lokální hodnota `comment` zůstane viset i po successful refetchu). Rozepsaný text v inline editoru
neohrožený je: editor kreslí svůj `draft`, ne hodnotu záznamu, a save posílá vždy aktuální timestamp.
Hlídá to `frontend/src/components/atlas/record/hooks/useOptimisticRecord.test.tsx`.

### mutující GET při mazání dávky

Zbytkové (akceptované) omezení: `GET /atlasadmin/deleteBatch/:batchId/password/:password` zůstává mutující GET s kódem v URL – odkaz z e-mailu totiž nelze spustit jinou metodou než GET; riziko je mírněno vazbou kódu na committera a konkrétní dávku.

### mazání dávky

Mazání dávky (`completeDeletion`) maže i komentáře a historii záznamů od ostatních uživatelů (by design, ale bez dodatečných kontrol oprávnění nad komentáři).

### Editace komentářů bez explicitní concurrency kontroly

Komentářové endpointy (PUT/DELETE/resolve) nekontrolují žádný `lastEditTimestamp` od klienta – klient verzi komentáře vůbec neposílá. Jedinou ochranu proti souběžné editaci je `@Version` na `RecordComment` (editace zastaralé verze selže DB výjimkou, kterou controller vrátí jako obecnou chybu). U `DELETE /atlas/record/comment-assoc/:commentId/linked-user/:boundUserId` se asociace maže raw SQL zcela bez jakékoliv kontroly verze.

### NULL statusy map (`revision_status` / `publication_status`) ≡ StatusNotStarted (0)

Sloupce `atlas.taxon_mapsettings.revision_status` / `publication_status` jsou nullable, u starších/importovaných řádků bývají NULL. Celá aplikace NULL chápe jako „nezapočato" (`StatusNotStarted`, id 0): DTO v `getTaxa`/`getTaxaForUser` mapuje NULL na 0, FE `StatusSelect` na 0 defaultuje, `TaxonUpdaterService` novým taxonům status id 0 nastavuje explicitně. `RevisionUpdateService`/`PublicationUpdateService` proto při update starého statusu NULL normalizují na entitu StatusNotStarted (fallback `find().byId(0)`; přechody se validují jako ze stavu 0) a `RevisorService` při přiřazení revisora bere NULL stejně jako stav 0 (auto-přechod na Assigned). Bez toho padaly změny statusů selectem u NULL řádků na NPE.

## sekce measurements

### výběr vlastníka při uploadu traitů

Upload formulář datové řady (`TraitUpload` na `FeatureDetail`) nabízí výběr vlastníka z kompletního seznamu uživatelů (`GET /api/react/users-minimal`, default = aktuální uživatel) každému, kdo smí importovat (traitAdmin / admin vlastnosti). Backend (`TraitUploadService.upload`) volbu nijak nevaliduje – zvolené `owner` se uloží beze změny. Záměr: admin často nahrává data „za někoho“ (delegace atribuce), proto volba cizího vlastníka není chyba, ale feature. Vlastník je přitom čistě prezentční metadata (zobrazuje se jen jeho jméno v tabulkách); oprávnění se počítají výhradně z rolí (`supervises(feature)`, `isTraitAdmin()`), takže volbou vlastníka nikdo nezíská žádná práva.



---

## See Also
- [Architecture](./architecture.md) - Core architecture concepts
- [Conventions](./conventions.md) - Coding standards and patterns
