# Poznámky k záznamům – přehled polí, zobrazení a editovatelnosti

> Stav ke dni 2026-12-21 (po refactoringu přejmenovávajícím `comment` → `note`).
> „Poznámek“ existují v aplikaci tři druhy, které se
> jazykově překrývají – importní poznámka (textové pole záznamu), poznámky
> z cizích zdrojů (další textová pole) a diskusní komentáře (samostatná entita).

---

## 1) Importní poznámka – `Record.note`

- **DB:** `atlas.records.comment` (historický název sloupce se nemění)
- **Entita:** `Record.note` s `@Column(name = "comment")`; DTO `RecordPladiasDto.note` /
  `RecordPladiasFullDto.note` → v REST odpovědích pole `note`
- **FE model:** `RecordPladias.note` / `RecordPladiasFull.note`
- **Popisek:** „Importní poznámka“ (`record.note`)
- **Editační klíč zůstává `IMPORTCOMMENT`** – PATCH odpověď vrací hodnotu pod
  klíčem `importcomment` (`patchRecordField` čte `key.toLowerCase()`), jméno pole
  v odpovědi se tedy od vlastnosti `note` liší – záměrně.
- **Původ:** vyplňuje se při importu z Excelu/CSV, poté editovatelná

> ⚠️ Refactoring `comment` → `note` (2026-12-21) se týká entity, DTO, REST pole i FE
> modelu a překladových klíčů (`record.comment` → `record.note`). DB sloupec
> (`comment`) a PATCH klíč (`IMPORTCOMMENT`) zůstaly. Po změně na novou verzi vždy
> sestavte frontend (`cd frontend && npm run build` → `public/react/`): starší bundle
> čte `record.comment` a řádek poznámky se jeví prázdný, i když REST vrací `note`.

### Kde se zobrazuje

| Místo | Kód | Podoba |
|---|---|---|
| Detail záznamu – karta *Floristické informace* | `frontend/src/components/atlas/record/RecordFloristic.tsx` | inline editovatelné pole, jinak read-only |
| Map detail – tabulka nálezů, rozšířený řádek | `frontend/src/components/atlas/mapDetail/PladiasRecordsTable.tsx` (ř. 724–727, popisek `atlas.mapDetail.comment` – text byl přejmenován na „Importní poznámka“) | jen text (`record.note`), read-only |
| Historie záznamu | `RecordHistory` akce `import_comment_edit` | výpis změn |

### Jak je editovatelná

- **Detail záznamu:** `RecordInlineField` s klíčem `IMPORTCOMMENT`
  – právo `canEditCommonFields` (mapAdmin, bulk editor, správce projektu,
  autor/committer dávky, revizor taxonu i nadřazeného).
- **Hromadné úpravy** (vyhledávání → `BulkEdit`, sekce „Poznámka“):
  `PATCH {key: IMPORTCOMMENT}` přes `bulkEditApi.updateNote` – **nahrazuje celý
  text** (prázdná hodnota = promazání po potvrzení).
- **Z komentářů:** legacy akce „Přidat text komentáře do poznámky“
  (`POST /api/react/atlas/record/comment/:id/move-to-record-comment`) – za poznámku se
  přilepí položka `Autor komentáře, dd.MM.yyyy HH:mm: text` (do neprázdné poznámky za
  středník a mezeru) a komentář se smaže; právo `canResolveComments`
  + záznam nesmí být zamčený. Atribuce se vkládá jen skrz tento mechanismus.
- **Backend:** `RecordsService.editField` → `updateImportComment`
  (brána jen `canEditCommonFields`).

---

## 2) „Poznámky z cizích zdrojů“ – 5 textových polí na záznamu

Pole pocházejí z importu (Excel sloupce `REMARK_EXCERPTION_ID`,
`REMARK_OTHER_ID`, `REMARK_DOUBT_ID`, `ENVIRONMENT_ID`, `DETREV_ID`).

| Pole (FE model) | DB sloupec | Popisek (cs) | Editovací klíč (backend) |
|---|---|---|---|
| `remarkExcerption` | `remark_excerption` | Poznámka k excerpci | `REMARK_EXCERPTION` |
| `remarkOther` | `remark_other` | Poznámka - ostatní | `REMARK_OTHER` |
| `remarkDoubt` | `remark_doubt` | Poznámka - pochyby | `REMARK_DOUBT` |
| `environment` | `environment` | Environment | `ENVIRONMENT` |
| `detrev` | `detrev` | Revize určení | `DETREV` |

### Kde se zobrazují

| Místo | Kód | Podoba |
|---|---|---|
| Detail záznamu – karta *Doplňkové informace*, sekce **„Poznámky z cizích zdrojů“** | `frontend/src/components/atlas/record/RecordRemarks.tsx` | všech 5 polí, **vždy read-only**, jen když nejsou prázdná |
| Map detail – ikona „?“ u validačního stavu | `PladiasRecordsTable.tsx` (ř. 655) | tooltip s `remarkDoubt` |
| Map detail – „Ostatní poznámky“ v rozšířeném řádku | `PladiasRecordsTable.tsx` (ř. 731–738) | sloučený read-only výpis `environment + remarkExcerption + remarkDoubt + remarkOther` |
| `detrev` | — | v map detail **není**, jen na detailu záznamu |

### Jak jsou editovatelné

- **Backend editaci umí:** `PATCH /api/react/atlas/record/:id` klíči z tabulky
  výše, ale s **dvojí bránou** (`RecordsService.editField`):
  `canEditCommonFields` (generická) **a navíc** `canEditValidationFields`
  = validační (semaforová) pole: **mapAdmin, bulk editor, revizor taxonu
  záznamu (přímý i nadřazený)** – NE správce projektu / autor dávky.
- **Ve React frontendu neexistuje žádné editační UI** těchto klíčů
  (řetězce `REMARK_*` / `ENVIRONMENT` / `DETREV` se v `frontend/src` nikde
  neposílají). Validační UI v map detail (`ValidationStatusCheckboxes`,
  `OriginalityStatusIcons`, `IncludeInMapCheckbox`, `HerbariumQualityCheckbox`)
  sice `canEditValidationFields` používá taky, ale jen na stavová pole,
  ne na tyto texty.
- **Praktický důsledek:** v React aplikaci tato pole nikdo neupraví – zdroj =
  import, případně legacy aplikace / přímý zásah do DB.

---

## 3) Komentáře – diskusní entita `RecordComment`

- **DB:** `atlas.comments` (+ M:N `atlas.users_comments` pro notifikace)
- **Není to pole záznamu** – vlákna s autorem, timestampem, `resolved`/`deleted`.
- `unresolvedCommentsCount` na detailu = počet nevyřešených (nezaniklých) komentářů.

### Kde se zobrazují / editují

| Místo | Kód |
|---|---|
| Detail záznamu – sekce komentářů dole | `frontend/src/components/atlas/record/RecordComments.tsx` |
| Map detail + vyhledávání – modal „Přidat komentář“ | `frontend/src/components/atlas/mapDetail/AddCommentModal.tsx`; výpis komentářů v rozšířeném řádku `PladiasRecordsTable.tsx` (s „označit jako přečtené“) |
| Stránka Nové komentáře | `NewComments` – jen čtení + označení přečteného |

### Práva (dle `docs/rules_frontend.md`, backend `isUserElligibleToEditEverything`)

| Akce | Kdo |
|---|---|
| Vytvořit | každý přihlášený, ke každému záznamu |
| Vyřešit / upravit text / přesunout do poznámky | flag `canResolveComments`: mapAdmin, revizor (i nadřazený taxon), správce projektu – **autor komentáře NIKOLIV** |
| Smazat | autor komentáře NEBO mapAdmin |
| Označit přečtené | sám uživatel (odhlášení z notifikací) |

---

## Kde hrozí záměna

1. **`note` vs `comments`** – `Record.note` je *Importní poznámka* (textové
   pole), `comments` je diskusní vlákno. Po refactoringu se liší i jméno
   vlastnosti, ale mate může ještě historický DB sloupec `comment`, PATCH klíč
   `IMPORTCOMMENT` a přejmenovaný popisek v map detail
   (`atlas.mapDetail.comment` → text „Importní poznámka“).
   V advanced vyhledávání má filtr s id `comment`, který ale odpovídá poli `detrev`
   (`filterRegistry.ts`) – nesouvisí s importní poznámkou.
2. **Nadpis sekce** – „Poznámky z cizích zdrojů“ na kartě Doplňkové informace
   neobsahuje importní poznámku; ta je na kartě Floristické informace.
3. **Editovatelnost** – importní poznámka je editovatelná běžným editorem;
   `remark*` / `environment` / `detrev` sice backend editovat umí (přísnější
   validační oprávnění), ale v React aplikaci na to není UI – jeví se tedy
   jako čistě dekorativní.

## Užitečné odkazy

- `app/models/Record.java` (sloupce, `note` ↔ `@Column(name = "comment")`),
  `app/models/RecordComment.java`
- `app/dto/atlas/RecordPladiasDto.java`, `app/dto/atlas/RecordPladiasFullDto.java` –
  pole `note` v REST odpovědích
- `app/service/records/RecordsService.java` – `editField` (klíče + brány)
- `app/service/records/RecordEditPermissions.java` – `canEditCommonFields` /
  `canEditValidationFields` / `canResolveComments`
- `app/controllers/atlas/RecordCommentController.java` – CRUD komentářů,
  `move-to-record-comment`
- `frontend/src/models/RecordPladias.ts` – FE model pole `note`
- `frontend/src/components/atlas/record/` – `RecordFloristic`, `RecordRemarks`,
  `RecordComments`, `hooks/useRecordPermissions`, `hooks/useOptimisticRecord`
- `frontend/src/components/atlas/mapDetail/PladiasRecordsTable.tsx` – výpisy
- `docs/rules_backend.md`, `docs/rules_frontend.md`, `docs/gotchas.md` – pravidla
