package service.search;

import controllers.atlas.SearchController;
import dto.atlas.DashboardBucketDto;
import models.MapSquareNew;
import models.QuadrantNew;
import models.Taxon;
import org.junit.Before;
import org.junit.Test;
import repositories.ISquareRepository;
import service.config.IConfigService;
import utils.MapSquareResolver;
import utils.SqlUtils;

import java.sql.Date;
import java.util.Arrays;
import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Regresní testy prevence SQL injection ve stavbě WHERE klauzule (zjištění C1
 * bezpečnostního auditu, docs/security.md). Všechny uživatelské vstupy musí být
 * vázané jako pojmenované parametry, nikdy konkatenované do SQL textu.
 */
public class PageSearchServiceShould {

    private static final String HOSTILE_QUOTE = "Sedum' ; DROP TABLE records;--";
    private static final String HOSTILE_BOOLEAN = "Brno' OR '1'='1";

    private IConfigService configService;
    private PageSearchService service;

    @Before
    public void setUp() {
        configService = mock(IConfigService.class);
        when(configService.isNonVascular()).thenReturn(false);
        service = new PageSearchService(null, configService);
    }

    private SearchController.SearchForm browserForm() {
        SearchController.SearchForm form = new SearchController.SearchForm();
        form.export_type = SearchController.SearchForm.ExportTypeBrowser;
        form.projects = new Integer[0];
        form.committerId = -1;
        return form;
    }

    private SearchController.SearchForm excelForm() {
        SearchController.SearchForm form = browserForm();
        form.export_type = SearchController.SearchForm.ExportTypeExcel;
        return form;
    }

    private String buildWhere(SearchController.SearchForm form, PageSearchService.QueryParameters parameters) throws Exception {
        return service.buildWhereClause(form, null, null, parameters);
    }

    @Test
    public void produceOriginalWhereClauseWithoutFilters() throws Exception {
        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(browserForm(), parameters);

        assertEquals(" WHERE TRUE AND R.taxon_id IS NOT NULL AND  TRUE ", where);
        assertTrue(parameters.asMap().isEmpty());
    }

    @Test
    public void reportNoActiveFilterForEmptyForm() {
        assertFalse(browserForm().hasActiveFilter());
    }

    @Test
    public void bindPolygonWktAsParameterInsteadOfSqlLiteral() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.polygonWkt = "POLYGON ((14.1 49.5, 14.2 49.6, 14.3 49.4, 14.1 49.5))";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        // WKT se váže jako pojmenovaný parametr (prevence SQL injection),
        // nikdy se nekonkatenuje do SQL textu
        assertTrue(where.contains("ST_Intersects(ST_GeomFromText(:polygonWkt, 4326), R.coords_wgs)"));
        assertFalse(where.contains("14.1 49.5"));
        assertEquals("POLYGON ((14.1 49.5, 14.2 49.6, 14.3 49.4, 14.1 49.5))",
            parameters.asMap().get("polygonWkt"));
    }

    @Test
    public void parseTaxonNameValues() {
        SearchController.SearchForm form = browserForm();

        // vícenásobný výběr: středníky (i konce řádků), mezery okolo, prázdné
        // tokeny a duplicity se zahazují
        form.taxon_name = "Quercus robur; Carex pilulifera ;;Quercus robur\nCarex davalliana";
        assertEquals(Arrays.asList("Quercus robur", "Carex pilulifera", "Carex davalliana"),
            form.getTaxonNameValues());

        // starý formulář: jediný název bez oddělovačů
        form.taxon_name = "Quercus robur";
        assertEquals(List.of("Quercus robur"), form.getTaxonNameValues());

        // samé oddělovače – žádné platné názvy
        form.taxon_name = " ; ;; ";
        assertTrue(form.getTaxonNameValues().isEmpty());
    }

    @Test
    public void parseMainGroupValues() {
        SearchController.SearchForm form = browserForm();

        // vícenásobný výběr: středníky (i konce řádků), mezery okolo, nečíselné
        // tokeny a duplicity se zahazují
        form.mainGroup = "24; 15;; 24\nabc";
        assertEquals(Arrays.asList(24L, 15L), form.getMainGroupValues());

        // jediná vybraná skupina
        form.mainGroup = "15";
        assertEquals(List.of(15L), form.getMainGroupValues());

        // samé oddělovače – filtr je prázdný (a tedy neaktivní)
        form.mainGroup = " ; ;; ";
        assertTrue(form.getMainGroupValues().isEmpty());
    }

    @Test
    public void cutMainGroupRecordsToNestedSetRangeOfEachSelectedTaxon() {
        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();

        String condition = PageSearchService.buildMainGroupCondition(parameters, List.of(taxon(24L, 100, 480)));

        // rozsah se váže pojmenovanými parametry (žádné konkatenování do SQL);
        // T je taxon záznamu, který staví buildFromClause vždy
        assertEquals(" ((T.lft >= :mainGroupLft24 AND T.rgt <= :mainGroupRgt24))", condition);
        assertEquals(100, ((Number) parameters.asMap().get("mainGroupLft24")).intValue());
        assertEquals(480, ((Number) parameters.asMap().get("mainGroupRgt24")).intValue());
    }

    @Test
    public void dropMainGroupRangeContainedInAnotherSelectedOne() {
        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();

        // 25 (100–480) obsahuje 26 (200–300) – vnořený rozsah je zbytečný;
        // 27 je samostatná větev, ta zůstává
        String condition = PageSearchService.buildMainGroupCondition(parameters,
            Arrays.asList(taxon(26L, 200, 300), taxon(25L, 100, 480), taxon(27L, 500, 640)));

        assertEquals(" ((T.lft >= :mainGroupLft25 AND T.rgt <= :mainGroupRgt25)"
            + " OR (T.lft >= :mainGroupLft27 AND T.rgt <= :mainGroupRgt27))", condition);
        assertNull(parameters.asMap().get("mainGroupLft26"));
    }

    @Test
    public void reportNoMainGroupConditionWithoutResolvableTaxon() {
        // neznámá id (smazaný taxon, hodnota z jiné instance) – podmínka je null
        // a addMainGroupFilter z toho staví FALSE, aby se filtr tiše nezahodil
        assertNull(PageSearchService.buildMainGroupCondition(
            new PageSearchService.QueryParameters(), List.of()));
    }

    private Taxon taxon(long id, int left, int right) {
        Taxon taxon = new Taxon();
        taxon.setId(id);
        taxon.setLeft(left);
        taxon.setRight(right);
        return taxon;
    }

    @Test
    public void reportActiveFilterForRepresentativeFields() {
        SearchController.SearchForm form = browserForm();
        form.taxon_name = "Quercus";
        assertTrue(form.hasActiveFilter());

        form = browserForm();
        form.mainGroup = "24";
        assertTrue(form.hasActiveFilter());

        form = browserForm();
        form.pladiasId = "3299984";
        assertTrue(form.hasActiveFilter());

        form = browserForm();
        form.commented = "true";
        assertTrue(form.hasActiveFilter());

        form = browserForm();
        form.polygonWkt = "POLYGON ((14.1 49.5, 14.2 49.6, 14.3 49.4, 14.1 49.5))";
        assertTrue(form.hasActiveFilter());

        form = browserForm();
        form.committerId = 7;
        assertTrue(form.hasActiveFilter());

        form = browserForm();
        form.projects = new Integer[]{3};
        assertTrue(form.hasActiveFilter());

        form = browserForm();
        form.dateFromImported = new Date(0);
        assertTrue(form.hasActiveFilter());
    }

    @Test
    public void returnEmptySearchResultsWithoutFilters() {
        PageSearchResults results = service.search(null, browserForm(), 1, 50, true);

        assertTrue(results.getRows().isEmpty());
        assertTrue(results.getRecords().isEmpty());
        assertNull(results.getTotalCount());
    }

    @Test
    public void returnEmptyQuadrantsWithoutFilters() {
        assertTrue(service.searchQuadrants(null, browserForm()).isEmpty());
    }

    @Test
    public void returnEmptyAggregatesWithoutFilters() {
        SearchController.SearchForm form = browserForm();
        form.aggregates = "year,altitude";

        Map<String, List<DashboardBucketDto>> aggregates = service.searchAggregates(null, form);

        assertEquals(2, aggregates.size());
        assertTrue(aggregates.get("year").isEmpty());
        assertTrue(aggregates.get("altitude").isEmpty());
    }

    @Test
    public void bindAllTextInputAsParametersInsteadOfSqlLiterals() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.taxon_name_original = HOSTILE_QUOTE;
        form.town = HOSTILE_BOOLEAN;
        form.locality_description = HOSTILE_QUOTE;
        form.locality_or_town = HOSTILE_BOOLEAN;
        form.foreignId = HOSTILE_QUOTE;
        form.comment = HOSTILE_BOOLEAN;
        form.pladias_comment = HOSTILE_QUOTE;
        form.finderSurname = HOSTILE_BOOLEAN;
        form.finderName = HOSTILE_QUOTE;
        form.source = HOSTILE_BOOLEAN;
        form.herbariumText = HOSTILE_QUOTE;
        form.historyFlag = HOSTILE_BOOLEAN;
        form.institution = "42";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        // V WHERE klauzuli nesmí být žádný string literál ani uživatelský vstup
        assertFalse("WHERE nesmi obsahovat apostrofy: " + where, where.contains("'"));
        assertFalse(where.contains(HOSTILE_QUOTE));
        assertFalse(where.contains(HOSTILE_BOOLEAN));
        assertFalse(where.contains("DROP TABLE"));

        // Hodnoty musí být vázané přes pojmenované parametry
        assertEquals(SqlUtils.toRegex(HOSTILE_QUOTE), parameters.asMap().get("taxonNameOriginal"));
        assertEquals(SqlUtils.toRegex(HOSTILE_BOOLEAN), parameters.asMap().get("town"));
        assertEquals(SqlUtils.toRegex(HOSTILE_BOOLEAN), parameters.asMap().get("comment"));
        assertEquals(SqlUtils.toRegex(HOSTILE_QUOTE), parameters.asMap().get("pladiasComment"));
        assertEquals(SqlUtils.toRegex(HOSTILE_BOOLEAN), parameters.asMap().get("source"));
        assertEquals(SqlUtils.toRegex(HOSTILE_QUOTE), parameters.asMap().get("herbariumText"));
        assertEquals(HOSTILE_BOOLEAN, parameters.asMap().get("historyFlag"));
        assertEquals(42, parameters.asMap().get("institutionId"));

        // Textové filtry musí v SQL odkazovat na placeholdery
        assertTrue(where.contains("lower(R.original_name) LIKE lower(:taxonNameOriginal)"));
        assertTrue(where.contains("lower(R.nearest_town_text) LIKE lower(:town)"));
        assertTrue(where.contains("lower(R.comment) LIKE lower(:comment)"));
        assertTrue(where.contains("lower(RC.message) LIKE lower(:pladiasComment)"));
        assertTrue(where.contains("lower(A.surname) LIKE lower(:finderSurname0)"));
        assertTrue(where.contains("lower(A.name) LIKE lower(:finderName0)"));
        assertTrue(where.contains("lower(R.source) LIKE lower(:source)"));
        assertTrue(where.contains("lower(H.name) like lower(:herbariumText)"));
        assertTrue(where.contains("field_desc=:historyFlag)"));
        assertTrue(where.contains("I.id = :institutionId"));
        // locality_or_town se váže na dva placeholdery (město i lokalita)
        assertTrue(where.contains("lower(R.nearest_town_text) LIKE lower(:localityOrTownTown)"));
        assertTrue(where.contains("lower(R.locality) LIKE lower(:localityOrTownLocality)"));
    }

    @Test
    public void preserveWildcardFeature() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.town = "Br*";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertEquals("Br%", parameters.asMap().get("town"));
        assertFalse(where.contains("Br%"));
    }

    @Test
    public void splitLocalityAlternativesIntoSeparateParameters() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.locality_description = "Praha OR Br*no' OR Ostrava";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("lower(R.locality) LIKE lower(:localityDescription0)"));
        assertTrue(where.contains("lower(R.locality) LIKE lower(:localityDescription1)"));
        assertTrue(where.contains("lower(R.locality) LIKE lower(:localityDescription2)"));
        assertEquals("Praha", parameters.asMap().get("localityDescription0"));
        assertEquals("Br%no'", parameters.asMap().get("localityDescription1"));
        assertEquals("Ostrava", parameters.asMap().get("localityDescription2"));
    }

    @Test
    public void splitFinderAlternativesIntoSeparateParameters() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.finderSurname = "Nov*ák OR 'Svoboda";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("lower(A.surname) LIKE lower(:finderSurname0)"));
        assertTrue(where.contains("lower(A.surname) LIKE lower(:finderSurname1)"));
        assertEquals("Nov%ák", parameters.asMap().get("finderSurname0"));
        assertEquals("'Svoboda", parameters.asMap().get("finderSurname1"));
        assertFalse(where.contains("'Svoboda"));
    }

    @Test
    public void negateLocalityAlternativesAndKeepRecordsWithoutLocality() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.locality_description = "Praha OR Brno";
        form.locality_description_not = "true";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        // každá alternativa musí být popřena; COALESCE pouští i záznamy bez lokality
        // (bez něj by „NOT (NULL LIKE …)“ padalo na NULL a záznam vypadl)
        // bez zadané masky negace odmítá PODŘETĚC („neobsahuje“)
        assertTrue(where.contains("lower(COALESCE(R.locality, '')) NOT LIKE lower(:localityDescription0)"));
        assertTrue(where.contains("lower(COALESCE(R.locality, '')) NOT LIKE lower(:localityDescription1)"));
        assertFalse(where.contains("lower(R.locality) LIKE lower(:localityDescription0)"));
        assertEquals("%Praha%", parameters.asMap().get("localityDescription0"));
        assertEquals("%Brno%", parameters.asMap().get("localityDescription1"));
    }

    @Test
    public void negateLocalityOrTownOnBothColumns() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.locality_or_town = "Prah*";
        form.locality_or_town_not = "true";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        // obec ANI lokalita nesmí odpovídat (AND, ne OR)
        assertTrue(where.contains("lower(COALESCE(R.nearest_town_text, '')) NOT LIKE lower(:localityOrTownTown)"));
        assertTrue(where.contains("lower(COALESCE(R.locality, '')) NOT LIKE lower(:localityOrTownLocality)"));
        assertEquals("Prah%", parameters.asMap().get("localityOrTownTown"));
        assertEquals("Prah%", parameters.asMap().get("localityOrTownLocality"));
    }

    @Test
    public void negateCommentAndSourceWithCoalesce() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.comment = "det.";
        form.comment_not = "true";
        form.source = "herbar";
        form.source_not = "true";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("lower(COALESCE(R.comment, '')) NOT LIKE lower(:comment)"));
        assertTrue(where.contains("lower(COALESCE(R.source, '')) NOT LIKE lower(:source)"));
        // poznámka i pramen jsou volný text – bez masky se vylučuje podřetězec,
        // jinak by „!det.“ nepopřelo poznámku „určil Novák, det. 1932“
        assertEquals("%det.%", parameters.asMap().get("comment"));
        assertEquals("%herbar%", parameters.asMap().get("source"));
    }

    /** Uživatel zadaná maska zůstává závazná – negace nesmí sama přidávat %…%. */
    @Test
    public void keepUserProvidedWildcardInNegativeFilter() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.comment = "*det.*";
        form.comment_not = "true";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        buildWhere(form, parameters);

        assertEquals("%det.%", parameters.asMap().get("comment"));
    }

    /** Kladní filtr se naopak maskou nemění – negace nesmí změnit chování ostatních. */
    @Test
    public void positiveTextFilterStaysExactMatch() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.comment = "det.";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("lower(R.comment) LIKE lower(:comment)"));
        assertEquals("det.", parameters.asMap().get("comment"));
    }

    @Test
    public void negateFinderByNotExistsWithoutAuthorsJoin() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.finderSurname = "Horák";
        form.finderSurname_not = "true";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        // JOIN na autory by zahodil záznamy bez nálezců a u více nálezců by řádek
        // dalšího sběratele splnil NOT LIKE → negativní filtr musí do poddotazu
        assertTrue(where.contains("NOT EXISTS (SELECT 1 FROM atlas.records_authors AS RA2"));
        assertTrue(where.contains("RA2.records_id = R.id"));
        assertTrue(where.contains("lower(A2.surname) LIKE lower(:finderSurname0)"));
        assertFalse(where.contains("A.surname"));
        assertEquals("%Horák%", parameters.asMap().get("finderSurname0"));
        // FROM musí zůstat bez joinu na autory, jinak se negace rozpadne
        assertFalse(service.buildFromClause(form, false).contains("records_authors"));
    }

    @Test
    public void keepAuthorsJoinForPositiveFinderNextToNegativeOne() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.finderSurname = "Horák";
        form.finderName = "Petr";
        form.finderName_not = "true";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(service.buildFromClause(form, false).contains("records_authors"));
        // příjmení zůstává nad joinem, jméno jde do NOT EXISTS nad poddotazem
        assertTrue(where.contains("lower(A.surname) LIKE lower(:finderSurname0)"));
        assertTrue(where.contains("lower(A2.name) LIKE lower(:finderName0)"));
        assertFalse(where.contains("A2.surname"));
        // každý ze dvou nálezcových filtrů má vlastní negaci i vlastní maskování:
        // kladní příjmení zůstává přesné, popřené jméno se počítá jako podřetězec
        assertEquals("Horák", parameters.asMap().get("finderSurname0"));
        assertEquals("%Petr%", parameters.asMap().get("finderName0"));
    }

    @Test
    public void negateProjectFilterAndKeepRecordsWithoutProject() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.projects = new Integer[]{3};
        form.project_not = "true";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        // bez IS NULL větve by NOT IN nad záznamem bez projektu padalo na NULL
        assertTrue(where.contains("(R.project_id IS NULL OR R.project_id NOT IN (:projectIds))"));
        assertFalse(where.contains(" R.project_id IN (:projectIds)"));
    }

    @Test
    public void negativeFlagWithoutValueIsNotAFilter() {
        SearchController.SearchForm form = browserForm();
        form.locality_description_not = "true";
        form.finderSurname_not = "true";
        form.project_not = "true";

        assertFalse(form.hasActiveFilter());
    }

    /**
     * Play 3 váže formulář přes getry/settry (BeanWrapperImpl, JavaBeans property),
     * public field sám o sobě se neváže (play.forms.binding.directFieldAccess není
     * zapnutý). Bez accessoru by se příznak negace do formuláře nikdy nedostal a
     * negace by proběhla jako kladní filtrování – kontrola hlídá, aby na to při
     * přidávání dalšího filtru nikdo nezapomněl.
     */
    @Test
    public void negationFlagsHavePublicFieldAndBeanAccessors() throws Exception {
        for (String flag : new String[]{"locality_description_not", "locality_or_town_not", "finderSurname_not",
                                        "finderName_not", "source_not", "comment_not", "project_not"}) {
            String property = Character.toUpperCase(flag.charAt(0)) + flag.substring(1);

            assertNotNull("public field " + flag, SearchController.SearchForm.class.getField(flag));
            assertNotNull("getter pro " + flag, SearchController.SearchForm.class.getMethod("get" + property));
            assertNotNull("setter pro " + flag,
                          SearchController.SearchForm.class.getMethod("set" + property, String.class));
        }
    }

    @Test
    public void bindNumericFiltersAsParameters() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.altitude_min = 100;
        form.altitude_max = 900;
        form.phytochorion = 5;
        form.committerId = 7;
        form.buffer = 10;
        form.maxBuffer = 20;
        form.license = 3;
        form.validationStatus = "2";
        form.projects = new Integer[]{1, 2};

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("R.altitude_min >= :altitudeMin"));
        assertTrue(where.contains("R.altitude_max <= :altitudeMax"));
        assertTrue(where.contains("R.phytochorion_id = :phytochorion"));
        assertTrue(where.contains("B.committer_id = :committerId"));
        assertTrue(where.contains("gps_coords_precision >= :buffer"));
        assertTrue(where.contains("gps_coords_precision <= :maxBuffer"));
        assertTrue(where.contains("R.license_id = :licenseId"));
        assertTrue(where.contains("R.validation_status =:validationStatus"));
        assertTrue(where.contains("R.project_id IN (:projectIds)"));

        assertEquals(100, parameters.asMap().get("altitudeMin"));
        assertEquals(900, parameters.asMap().get("altitudeMax"));
        assertEquals(5, parameters.asMap().get("phytochorion"));
        assertEquals(7, parameters.asMap().get("committerId"));
        assertEquals(10, parameters.asMap().get("buffer"));
        assertEquals(20, parameters.asMap().get("maxBuffer"));
        assertEquals(3, parameters.asMap().get("licenseId"));
        assertEquals(2, parameters.asMap().get("validationStatus"));
        assertEquals(Arrays.asList(1, 2), parameters.asMap().get("projectIds"));
    }

    @Test
    public void bindYearsAsSqlDates() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.minYear = 1990;
        form.maxYear = 2020;

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("datum >= :minYearDate"));
        assertTrue(where.contains("datum <= :maxYearDate"));
        assertEquals(Date.valueOf("1990-01-01"), parameters.asMap().get("minYearDate"));
        assertEquals(Date.valueOf("2020-12-31"), parameters.asMap().get("maxYearDate"));
    }

    @Test
    public void bindImportAndEditDatesAsSqlDates() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.dateFromImported = new GregorianCalendar(2020, Calendar.JANUARY, 15).getTime();
        form.dateToImported = new GregorianCalendar(2020, Calendar.FEBRUARY, 10).getTime();
        form.dateFromLastEdit = new GregorianCalendar(2021, Calendar.MARCH, 1).getTime();
        form.dateToLastEdit = new GregorianCalendar(2021, Calendar.MARCH, 10).getTime();

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("B.creation_timestamp >= :dateFromImported"));
        assertTrue(where.contains("B.creation_timestamp <= :dateToImported"));
        // dateToImported/dateToLastEdit mají exklusivní horní mez (původní plusDays(1))
        assertEquals(Date.valueOf("2020-01-15"), parameters.asMap().get("dateFromImported"));
        assertEquals(Date.valueOf("2020-02-11"), parameters.asMap().get("dateToImported"));

        String subquery = String.format(
            "SELECT distinct record_id  FROM %s WHERE 1=1 AND creation_timestamp >= :dateFromLastEdit AND creation_timestamp <= :dateToLastEdit",
            "atlas.records_history");
        assertTrue(where.contains("R.id IN (" + subquery + ")"));
        assertEquals(Date.valueOf("2021-03-01"), parameters.asMap().get("dateFromLastEdit"));
        assertEquals(Date.valueOf("2021-03-11"), parameters.asMap().get("dateToLastEdit"));
    }

    @Test
    public void bindPladiasIdsAsCollection() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.pladiasId = "1;2\n3  ;  4'; DROP--";

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertTrue(where.contains("R.id IN (:pladiasIds)"));
        assertEquals(Arrays.asList(1, 2, 3), parameters.asMap().get("pladiasIds"));
        assertFalse(where.contains("DROP"));
    }

    @Test
    public void bindQuadrantsAndSquaresAsCollections() throws Exception {
        Set<QuadrantNew> quadrants = new HashSet<>();
        quadrants.add(quadrant(11));
        quadrants.add(quadrant(12));
        Set<MapSquareNew> squares = new HashSet<>();
        squares.add(square(21));

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = service.buildWhereClause(null, browserForm(), quadrants, squares, parameters);

        assertTrue(where.contains("p.id IN (:quadrantIds)"));
        assertTrue(where.contains("p.id IN (:squareIds)"));
        assertTrue(where.contains(") AND ST_Contains(p.geom_wgs, R.coords_wgs))"));
        List<Integer> boundQuadrantIds = (List<Integer>) parameters.asMap().get("quadrantIds");
        assertEquals(2, boundQuadrantIds.size());
        assertTrue(boundQuadrantIds.containsAll(Arrays.asList(11, 12)));
        assertEquals(Arrays.asList(21), parameters.asMap().get("squareIds"));
    }

    @Test
    public void emitOnlyQuadrantExistsWhenSquaresEmpty() throws Exception {
        Set<QuadrantNew> quadrants = new HashSet<>();
        quadrants.add(quadrant(11));

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = service.buildWhereClause(null, browserForm(), quadrants, new HashSet<>(), parameters);

        // MapSquareResolver vrací obě množiny vždy nenull – prázdné squares nesmí
        // vygenerovat druhý EXISTS: prázdný IN () je SQL syntax error a shodí
        // celé vyhledávání (regrese hlášené z produkčního logu)
        assertTrue(where.contains("p.id IN (:quadrantIds)"));
        assertFalse(where.contains("squareIds"));
        assertFalse(where.contains(" OR "));
        assertFalse(parameters.asMap().containsKey("squareIds"));
        assertEquals(Arrays.asList(11), parameters.asMap().get("quadrantIds"));
    }

    @Test
    public void emitOnlySquareExistsWhenQuadrantsEmpty() throws Exception {
        Set<MapSquareNew> squares = new HashSet<>();
        squares.add(square(21));

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = service.buildWhereClause(null, browserForm(), new HashSet<>(), squares, parameters);

        assertTrue(where.contains("p.id IN (:squareIds)"));
        assertFalse(where.contains("quadrantIds"));
        assertFalse(where.contains(" OR "));
        assertFalse(parameters.asMap().containsKey("quadrantIds"));
        assertEquals(Arrays.asList(21), parameters.asMap().get("squareIds"));
    }

    @Test
    public void yieldFalseConditionWhenNothingResolves() throws Exception {
        // filtr zadán, ale žádná položka neodpovídá mřížce → fail-safe žádné
        // výsledky: nikdy prázdné IN () a nikdy tiše zahozený filtr
        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = service.buildWhereClause(null, browserForm(), new HashSet<>(), new HashSet<>(), parameters);

        assertTrue(where.contains("FALSE AND"));
        assertFalse(where.contains("IN ()"));
        assertTrue(parameters.asMap().isEmpty());
    }

    @Test
    public void keepQuadrantFilterInactiveWhenNotFilled() {
        assertNull(service.getSquareData(browserForm()));
    }

    @Test
    public void normalizeQuadrantFilterInput() {
        ISquareRepository repository = mock(ISquareRepository.class);
        when(repository.isWildcard(anyString())).thenReturn(false);
        when(repository.isSquare(anyString())).thenReturn(false);
        when(repository.isQuadrant(anyString())).thenAnswer(invocation ->
            "5852a".equals(invocation.getArgument(0)) || "5953b".equals(invocation.getArgument(0)));
        when(repository.parseQuadrantId("5852a")).thenReturn(quadrant(11));
        when(repository.parseQuadrantId("5953b")).thenReturn(quadrant(12));
        PageSearchService resolverService = new PageSearchService(repository, configService);

        SearchController.SearchForm form = browserForm();
        form.quadrant = "5852A; 5953B , 5852a. CHYBA#";

        // lowercase, variabilní oddělovače, duplicity, neplatný kus přeskočen
        MapSquareResolver.SquareData data = resolverService.getSquareData(form);

        assertNotNull(data);
        assertEquals(2, data.quadrants.size());
        assertTrue(data.squares.isEmpty());
    }

    @Test(expected = NumberFormatException.class)
    public void rejectNonNumericValidationStatus() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.validationStatus = "2' OR '1'='1";
        buildWhere(form, new PageSearchService.QueryParameters());
    }

    @Test(expected = NumberFormatException.class)
    public void rejectNonNumericInstitution() throws Exception {
        SearchController.SearchForm form = browserForm();
        form.institution = "1' OR '1'='1";
        buildWhere(form, new PageSearchService.QueryParameters());
    }

    @Test
    public void bindNonVascularFiltersAsParameters() throws Exception {
        when(configService.isNonVascular()).thenReturn(true);
        SearchController.SearchForm form = browserForm();
        form.substrateText = HOSTILE_QUOTE;
        form.substrate1 = "3";
        form.substrate2 = "4";
        form.chemicalData = HOSTILE_BOOLEAN;
        form.localityExtra = HOSTILE_QUOTE;

        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        String where = buildWhere(form, parameters);

        assertFalse(where.contains("'"));
        assertTrue(where.contains("NVEXT.substrate ILIKE :substrateText"));
        assertTrue(where.contains("NVEXT.substrate_1_id = :substrate1Id"));
        assertTrue(where.contains("NVEXT.substrate_2_id = :substrate2Id"));
        assertTrue(where.contains("NVEXT.chemical ILIKE :chemicalData"));
        assertTrue(where.contains("NVEXT.locality_extra ILIKE :localityExtra"));
        assertEquals(SqlUtils.toRegex(HOSTILE_QUOTE), parameters.asMap().get("substrateText"));
        assertEquals(3, parameters.asMap().get("substrate1Id"));
        assertEquals(4, parameters.asMap().get("substrate2Id"));
        assertEquals(SqlUtils.toRegex(HOSTILE_BOOLEAN), parameters.asMap().get("chemicalData"));
        assertEquals(SqlUtils.toRegex(HOSTILE_QUOTE), parameters.asMap().get("localityExtra"));
    }

    @Test(expected = NumberFormatException.class)
    public void rejectNonNumericSubstrate() throws Exception {
        when(configService.isNonVascular()).thenReturn(true);
        SearchController.SearchForm form = browserForm();
        form.substrate1 = "3' OR '1'='1";
        buildWhere(form, new PageSearchService.QueryParameters());
    }

    @Test
    public void rejectDuplicateParameterNames() {
        PageSearchService.QueryParameters parameters = new PageSearchService.QueryParameters();
        parameters.bind("town", "Brno");
        try {
            parameters.bind("town", "Praha");
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("town"));
            return;
        }
        throw new AssertionError("Ocekavana IllegalStateException pro duplicitni parametr");
    }

    @Test
    public void exportQueriesTheSameRecordsAsBrowserSearch() throws Exception {
        SearchController.SearchForm excel = excelForm();
        excel.town = "Brno";

        PageSearchService.QueryParameters excelParameters = new PageSearchService.QueryParameters();
        String excelWhere = buildWhere(excel, excelParameters);

        SearchController.SearchForm browser = browserForm();
        browser.town = "Brno";
        PageSearchService.QueryParameters browserParameters = new PageSearchService.QueryParameters();
        String browserWhere = buildWhere(browser, browserParameters);

        // Export nesmí proti prohlížeči přidávat žádnou omezující podmínku
        // (dříve: přiřazené taxony / vlastní dávka / CC licence pro ne-mapAdmin) –
        // jinak končí prázdný sešit tam, kde tabulka ukazuje nálezy.
        assertEquals(browserWhere, excelWhere);
        assertEquals(browserParameters.asMap(), excelParameters.asMap());
        assertTrue(excelWhere.contains("lower(R.nearest_town_text) LIKE lower(:town)"));
        assertFalse(excelWhere.contains("taxons_users"));
        assertFalse(excelWhere.contains("license_id"));
        assertFalse(excelWhere.contains("B.committer_id"));
    }

    @Test
    public void joinBatchOnlyForFiltersOverBatch() {
        // export už JOIN na dávku nevynucuje – záznamy bez dávky musí zůstat
        assertFalse(PageSearchService.needsBatchJoin(excelForm()));

        SearchController.SearchForm committer = excelForm();
        committer.committerId = 7;
        assertTrue(PageSearchService.needsBatchJoin(committer));

        SearchController.SearchForm importDate = browserForm();
        importDate.dateFromImported = new Date(0);
        assertTrue(PageSearchService.needsBatchJoin(importDate));

        // datum poslední editace čte R.creation_timestamp, ne dávku
        SearchController.SearchForm lastEdit = browserForm();
        lastEdit.dateFromLastEdit = new Date(0);
        assertFalse(PageSearchService.needsBatchJoin(lastEdit));

        // chybějící committerId (hidden input bez hodnoty) nesmí spadnout na unboxing NULL
        SearchController.SearchForm noCommitter = browserForm();
        noCommitter.committerId = null;
        assertFalse(PageSearchService.needsBatchJoin(noCommitter));
    }

    @Test
    public void addNonVascularColumnsToExcelDataQuery() {
        when(configService.isNonVascular()).thenReturn(true);

        String query = normalizeSql(service.buildSearchResultsQuery());

        // Bez těchto sloupců nemá necevnatý generátor z čeho brát substrát,
        // chemická data ani pomocnou lokalitu.
        assertTrue(query.contains("AS license, NVEXT.locality_extra AS localityExtra, "
            + "NVEXT.substrate AS substrate, SUBSTRATE1.key_cz AS substrate1, "
            + "SUBSTRATE2.key_cz AS substrate2, NVEXT.chemical AS chemical, users.surname"));
        // JOINy se řadí za ostatní LEFT JOINy, musí končit těsně před WHERE
        assertTrue(query.contains("AS committer FROM atlas.records"));
        assertTrue(query.contains("users.id LEFT JOIN atlas_nonvascular.records_extension AS NVEXT "
            + "ON NVEXT.record_id = records.id "
            + "LEFT JOIN atlas_nonvascular.substrate_1 AS SUBSTRATE1 ON SUBSTRATE1.id = NVEXT.substrate_1_id "
            + "LEFT JOIN atlas_nonvascular.substrate_2 AS SUBSTRATE2 ON SUBSTRATE2.id = NVEXT.substrate_2_id "
            + "WHERE records.id IN (:ids)"));
    }

    @Test
    public void keepNonVascularSchemaOutOfVascularExcelDataQuery() {
        when(configService.isNonVascular()).thenReturn(false);

        String query = normalizeSql(service.buildSearchResultsQuery());

        // Schéma atlas_nonvascular na cevnaté instanci být nemusí – dotaz na ně
        // by shodil celý export.
        assertFalse(query.contains("atlas_nonvascular"));
        assertFalse(query.contains("NVEXT"));
        // podmíněné fragmenty nesmí splynout (chybějící nebo dvojitá čárka = chyba syntaxe)
        assertTrue(query.contains("AS license, users.surname"));
        assertTrue(query.contains("AS committer FROM atlas.records"));
        assertTrue(query.contains("on batch.committer_id = users.id WHERE records.id IN (:ids)"));
    }

    /** SQL se testuje jako text: sloučená bílá místa, aby se dalo čitelně porovnávat. */
    private String normalizeSql(String sql) {
        return sql.replaceAll("\\s+", " ").trim();
    }

    private QuadrantNew quadrant(int id) {
        QuadrantNew quadrant = new QuadrantNew();
        quadrant.setId(id);
        return quadrant;
    }

    private MapSquareNew square(int id) {
        MapSquareNew square = new MapSquareNew();
        square.setId(id);
        return square;
    }
}
