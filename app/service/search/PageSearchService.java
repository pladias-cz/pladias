package service.search;

import com.google.inject.Inject;
import controllers.atlas.SearchController;
import dto.atlas.DashboardBucketDto;
import dto.atlas.QuadrantAggregateDto;
import dto.atlas.RecordPladiasDto;
import helpers.strings.StringNormalizer;
import io.ebean.DB;
import io.ebean.SqlQuery;
import io.ebean.SqlRow;
import models.*;
import models.Record;
import org.apache.commons.lang3.StringUtils;
import org.joda.time.LocalDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import repositories.ISquareRepository;
import service.config.IConfigService;
import service.records.RecordEditPermissions;
import utils.MapSquareResolver;
import utils.SqlUtils;

import java.sql.Timestamp;
import java.util.*;
import java.util.stream.Collectors;

public class PageSearchService implements IPageSearchService {
    private static final int SEARCH_RESULTS_BATCH_SIZE = 10000;
    /** Klíče agregací dashboardu – sdílené s frontend registry (form.aggregates). */
    private static final String AGGREGATE_YEAR = "year";
    private static final String AGGREGATE_ALTITUDE = "altitude";
    private static final String AGGREGATE_LICENSE = "license";
    private static final String AGGREGATE_HERBARIUM = "herbarium";
    /** Šířka výškového pásma dashboardu (m). */
    private static final int ALTITUDE_BAND_SIZE = 200;
    private static final Logger logger = LoggerFactory.getLogger(PageSearchService.class);
    private static ISquareRepository squareRepository;
    private final IConfigService configService;

    @Inject
    public PageSearchService(ISquareRepository repository, IConfigService configService) {
        squareRepository = repository;
        this.configService = configService;
    }

    @Override
    public PageSearchResults search(User currentUser, SearchController.SearchForm form,
                                    int page, int pageSize, boolean getTotalCount) {
        // Ochrana proti přetížení: bez aplikovaného filtru vracíme prázdný
        // výsledek (záznamy, total count i excel export) – vylistování celé
        // tabulky záznamů nemá smysl.
        if (!form.hasActiveFilter()) {
            return new PageSearchResults();
        }
        try {
            SearchFilterContext filterContext = buildSearchFilterContext(form);

            Integer totalCount = null;
            if (getTotalCount) {
                String totalFromClause = buildFromClause(form, false);
                totalCount = getTotalCountRecords(totalFromClause, filterContext);
            }

            String fromClause = buildFromClause(form, true);
            String orderClause = getOrderByClause(form);
            List<Long> recordIds = getRecordIds(fromClause, filterContext, orderClause, page, pageSize);

            PageSearchResults pageSearchResults = null;

            if (isExcelExport(form)) {
                pageSearchResults = getExcelResults(recordIds, totalCount);
            } else {
                pageSearchResults = getBrowserResults(recordIds, currentUser, totalCount, true);
            }

            return pageSearchResults;
        } catch (Exception e) {
            logger.error("Failure during record loading.", e);
        }
        return new PageSearchResults();
    }

    @Override
    public List<RecordIdEditTimestampPair> searchRecordEditTimestamps(User currentUser, SearchController.SearchForm form) {
        try {
            SearchFilterContext filterContext = buildSearchFilterContext(form);
            String fromClause = buildFromClause(form, true);
            String orderClause = getOrderByClause(form);

            String query = buildSelectQuery("R.id, R.edit_timestamp", fromClause, filterContext.whereClause, orderClause, 0, 0);
            SqlQuery sqlQuery = DB.sqlQuery(query);
            filterContext.parameters.applyTo(sqlQuery);
            List<SqlRow> rows = sqlQuery.findList();

            List<RecordIdEditTimestampPair> result = new ArrayList<>();
            for (SqlRow row : rows) {
                Long id = row.getLong("id");
                Timestamp editTimestamp = row.getTimestamp("edit_timestamp");
                if (id != null && editTimestamp != null) {
                    result.add(new RecordIdEditTimestampPair(id, editTimestamp));
                }
            }

            return result;
        } catch (Exception e) {
            logger.error("Failure during record edit timestamps loading.", e);
        }

        return List.of();
    }

    @Override
    public List<QuadrantAggregateDto> searchQuadrants(User currentUser, SearchController.SearchForm form) {
        // Ochrana proti přetížení: bez aplikovaného filtru žádné kvadranty
        // (viz search) – neagregujeme celou tabulku pro markery mapy.
        if (!form.hasActiveFilter()) {
            return List.of();
        }
        try {
            SearchFilterContext filterContext = buildSearchFilterContext(form);
            String fromClause = buildFromClause(form, false);

            // buildFromClause vždy začíná pevnou hlavičkou „FROM atlas.records AS R“ –
            // kvadrantovou mřížku vložíme mezi tabulku záznamů a ostatní joiny filtrů,
            // aby podmínka ON následovala přímo za INNER JOIN records.
            String recordsHeader = " FROM " + Record.QualifiedTableName + " AS R ";
            String remainingJoins = fromClause.substring(recordsHeader.length());

            // Agregace kvadrantů celého výsledku (stránkování se ignoruje): kvadrant
            // záznamu z přesných souřadnic (st_within) – stejná sémantika jako sloupec
            // Kvadrant v tabulkovém výpisu; záznamy bez souřadnic marker nepřidají.
            // COUNT(DISTINCT) kvůli duplicitám z INNER JOINů filtrů (authors, herbariums).
            String sql = "SELECT Q.id AS quadrant_id, Q.code AS quadrant_code, " +
                "ST_Y(ST_Centroid(Q.geom_wgs)) AS lat, ST_X(ST_Centroid(Q.geom_wgs)) AS lon, " +
                "COUNT(DISTINCT R.id) AS records_count " +
                "FROM " + QuadrantNew.QualifiedTableName + " AS Q " +
                "INNER JOIN " + Record.QualifiedTableName + " AS R ON st_within(R.coords_wgs, Q.geom_wgs) " +
                remainingJoins +
                filterContext.whereClause +
                "GROUP BY Q.id, Q.code, Q.geom_wgs " +
                "ORDER BY Q.code";

            SqlQuery sqlQuery = DB.sqlQuery(sql);
            filterContext.parameters.applyTo(sqlQuery);
            List<SqlRow> rows = sqlQuery.findList();

            List<QuadrantAggregateDto> result = new ArrayList<>();
            for (SqlRow row : rows) {
                result.add(new QuadrantAggregateDto(
                    row.getInteger("quadrant_id"),
                    row.getString("quadrant_code"),
                    row.getDouble("lat"),
                    row.getDouble("lon"),
                    row.getInteger("records_count")
                ));
            }
            return result;
        } catch (Exception e) {
            logger.error("Failure during search quadrants aggregation loading.", e);
        }
        return List.of();
    }

    @Override
    public Map<String, List<DashboardBucketDto>> searchAggregates(User currentUser, SearchController.SearchForm form) {
        Map<String, List<DashboardBucketDto>> result = new LinkedHashMap<>();
        Set<String> requested = parseRequestedAggregates(form.getAggregates());
        if (requested.isEmpty()) {
            return result;
        }

        // Ochrana proti přetížení: bez aplikovaného filtru prázdné agregace
        // (viz search) – widgety dashboardu dostanou prázdné buckety, ale
        // neagregujeme celou tabulku.
        if (!form.hasActiveFilter()) {
            for (String aggregate : requested) {
                result.put(aggregate, List.of());
            }
            return result;
        }

        try {
            SearchFilterContext filterContext = buildSearchFilterContext(form);
            String fromClause = buildFromClause(form, false);
            String whereClause = filterContext.whereClause;

            // rok nálezu – label přímo v SQL (to_char), vzestupně; bez data → bucket bez labelu
            if (requested.contains(AGGREGATE_YEAR)) {
                String yearExpression = "to_char(R.datum, 'YYYY')";
                String sql = "SELECT " + yearExpression + " AS label, COUNT(DISTINCT R.id) AS cnt " +
                    fromClause + whereClause +
                    "GROUP BY " + yearExpression + " ORDER BY label";
                result.put(AGGREGATE_YEAR, mapLabelBuckets(runAggregationQuery(sql, filterContext)));
            }

            // nadmořská výška – reprezentativní hodnota COALESCE(min, max) v pásmech;
            // label pásma („200–399") se skládá v Javě; bez výšky → bucket bez labelu
            if (requested.contains(AGGREGATE_ALTITUDE)) {
                String bandExpression = "(COALESCE(R.altitude_min, R.altitude_max) / " + ALTITUDE_BAND_SIZE
                    + ") * " + ALTITUDE_BAND_SIZE;
                String sql = "SELECT " + bandExpression + " AS band_start, COUNT(DISTINCT R.id) AS cnt " +
                    fromClause + whereClause +
                    "GROUP BY " + bandExpression + " ORDER BY band_start";
                List<DashboardBucketDto> buckets = new ArrayList<>();
                for (SqlRow row : runAggregationQuery(sql, filterContext)) {
                    Integer bandStart = row.getInteger("band_start");
                    String label = bandStart == null ? null : bandStart + "–" + (bandStart + ALTITUDE_BAND_SIZE - 1);
                    buckets.add(new DashboardBucketDto(label, row.getLong("cnt")));
                }
                result.put(AGGREGATE_ALTITUDE, buckets);
            }

            // licence – LEFT JOIN: záznamy bez licence tvoří bucket bez labelu; sestupně podle počtu
            if (requested.contains(AGGREGATE_LICENSE)) {
                String sql = "SELECT L.key AS label, COUNT(DISTINCT R.id) AS cnt " +
                    fromClause + " LEFT JOIN " + License.QualifiedTableName + " AS L ON R.license_id = L.id " +
                    whereClause +
                    "GROUP BY L.key ORDER BY cnt DESC, label";
                result.put(AGGREGATE_LICENSE, mapLabelBuckets(runAggregationQuery(sql, filterContext)));
            }

            // herbář – LEFT JOIN: záznam s více herbáři se započte do každého, bez
            // herbáře tvoří bucket bez labelu; sestupně podle počtu
            if (requested.contains(AGGREGATE_HERBARIUM)) {
                String sql = "SELECT H.name AS label, COUNT(DISTINCT R.id) AS cnt " +
                    fromClause +
                    " LEFT JOIN atlas.records_herbariums AS RH ON R.id = RH.records_id" +
                    " LEFT JOIN " + Herbarium.QualifiedTableName + " AS H ON RH.herbariums_id = H.id " +
                    whereClause +
                    "GROUP BY H.name ORDER BY cnt DESC, label";
                result.put(AGGREGATE_HERBARIUM, mapLabelBuckets(runAggregationQuery(sql, filterContext)));
            }

            return result;
        } catch (Exception e) {
            logger.error("Failure during search aggregates loading.", e);
        }
        return result;
    }

    /** Spustí agregační dotaz se svázanými parametry filtrů vyhledávání. */
    private List<SqlRow> runAggregationQuery(String sql, SearchFilterContext filterContext) {
        SqlQuery sqlQuery = DB.sqlQuery(sql);
        filterContext.parameters.applyTo(sqlQuery);
        return sqlQuery.findList();
    }

    /** Mapuje řádky (label, cnt) na buckety – label null znamená „hodnota nezadána". */
    private List<DashboardBucketDto> mapLabelBuckets(List<SqlRow> rows) {
        List<DashboardBucketDto> buckets = new ArrayList<>();
        for (SqlRow row : rows) {
            buckets.add(new DashboardBucketDto(row.getString("label"), row.getLong("cnt")));
        }
        return buckets;
    }

    /** Parsování form.aggregates – comma-separated id; neznámá id se ignorují
     * (dopředná kompatibilita s uloženým výběrem widgetů). */
    private Set<String> parseRequestedAggregates(String aggregates) {
        if (StringUtils.isBlank(aggregates)) {
            return Set.of();
        }
        Set<String> known = Set.of(AGGREGATE_YEAR, AGGREGATE_ALTITUDE, AGGREGATE_LICENSE, AGGREGATE_HERBARIUM);
        Set<String> requested = new LinkedHashSet<>();
        for (String token : aggregates.split(",")) {
            String id = token.trim();
            if (known.contains(id)) {
                requested.add(id);
            } else {
                logger.warn("Unknown search aggregate requested: {}", id);
            }
        }
        return requested;
    }

    @Override
    public PageSearchResults getRecordsWithComments(User user) {
        List<RecordComment> comments = user.getRecordComments();
        Set<Long> record_ids = new HashSet<>();
        for (RecordComment c : comments) {
            record_ids.add(c.getRecordId());
        }
        List<Long> recordIds = new ArrayList<>(record_ids);
        PageSearchResults pageSearchResults = getBrowserResults(recordIds, user, recordIds.size(), false);
        return pageSearchResults;
    }

    /**
     * Oddělovače položek filtru „mapovací pole“ – středník (historický formát
     * formuláře), tečka, čárka (ASCII i plnohodnotná) a bílé znaky; uživatelé
     * vkládají seznam libovolně.
     */
    private static final String QUADRANT_SEPARATORS = "[;.,，\\s]+";

    /**
     * Rozbalí filtr „mapovací pole“ na množiny čtverců/kvadrantů. Vstup se
     * normalizuje (lowercase – 5852A ≡ 5852a; variabilní oddělovače) a tvarem
     * neodpovídající kusy se přeskočí: {@link MapSquareResolver#resolve} by na
     * nich hodil IllegalArgumentException a shodil celé vyhledávání. Neznámé,
     * ale tvarově platné kódy vynechává resolver sám (v mřížce neexistují).
     * Když se nezresolvuje nic, vrátí prázdné (ne-null) množiny →
     * addQuadrantsSquaresFilter vygeneruje FALSE (žádné výsledky, nikdy ne
     * neefektivně nefiltrované hledání).
     */
    MapSquareResolver.SquareData getSquareData(SearchController.SearchForm form) {
        if (StringUtils.isBlank(form.quadrant)) {
            return null;
        }
        String normalized = StringNormalizer.normalizeSpaces(form.quadrant.toLowerCase(Locale.ROOT));
        String[] definitions = Arrays.stream(normalized.split(QUADRANT_SEPARATORS))
            .filter(token -> squareRepository.isWildcard(token)
                || squareRepository.isSquare(token)
                || squareRepository.isQuadrant(token))
            .toArray(String[]::new);
        MapSquareResolver resolver = new MapSquareResolver(squareRepository);
        return resolver.resolve(definitions);
    }

    private SearchFilterContext buildSearchFilterContext(SearchController.SearchForm form) throws Exception {
        MapSquareResolver.SquareData squareData = getSquareData(form);
        Set<QuadrantNew> quadrants = squareData != null ? squareData.quadrants : null;
        Set<MapSquareNew> squares = squareData != null ? squareData.squares : null;
        QueryParameters parameters = new QueryParameters();
        String whereClause = buildWhereClause(form, quadrants, squares, parameters);
        return new SearchFilterContext(whereClause, parameters);
    }

    private List<Long> getRecordIds(String fromClause, SearchFilterContext filterContext, String orderClause,
                                    int page, int pageSize) throws Exception {
        int offset = (page - 1) * pageSize;
        String query = buildQuery(fromClause, filterContext.whereClause, orderClause, false, pageSize, offset);
        SqlQuery sqlQuery = DB.sqlQuery(query);
        filterContext.parameters.applyTo(sqlQuery);
        List<SqlRow> rows = sqlQuery.findList();
        List<Long> recordIds = rows.stream()
            .map(row -> row.getLong("id"))
            .filter(Objects::nonNull)
            .distinct()
            .collect(Collectors.toList());
        return recordIds;
    }

    private PageSearchResults getBrowserResults(List<Long> ids, User currentUser, Integer totalCount, Boolean disableEditing) {
        if (ids == null || ids.isEmpty()) {
            return new PageSearchResults();
        }

        Map<Long, String> computedQuadrantCodes = getComputedQuadrantCodes(ids);

        List<Record> foundRecords = Record.find().query()
            .where().idIn(ids)
            .findList();

        Map<Long, RecordPladiasDto> recordsById = new HashMap<>();

        // One permissions context per request (2 queries), then O(1) per record
        RecordEditPermissions permissions = RecordEditPermissions.forUser(currentUser);

        for (Record record : foundRecords) {
            String computedQuadrantCode = computedQuadrantCodes.get(record.getId());
            String computedSquareCode = null;
            if (computedQuadrantCode != null && computedQuadrantCode.length() > 1) {
                computedSquareCode = computedQuadrantCode.substring(0, computedQuadrantCode.length() - 1);
            }
            RecordPladiasDto dto = RecordPladiasDto.fromRecord(record, currentUser, permissions, computedQuadrantCode, computedSquareCode, disableEditing);
            recordsById.put(record.getId(), dto);
        }

        List<RecordPladiasDto> orderedRecords = new ArrayList<>();
        for (Long id : ids) {
            RecordPladiasDto record = recordsById.get(id);
            if (record != null) {
                orderedRecords.add(record);
            }
        }

        return new PageSearchResults(List.of(), orderedRecords, totalCount);
    }

    private Map<Long, String> getComputedQuadrantCodes(List<Long> ids) {
        Map<Long, String> quadrantCodesByRecordId = new HashMap<>();
        if (ids == null || ids.isEmpty()) {
            return quadrantCodesByRecordId;
        }

        String sqlQuery = "SELECT records.id AS record_id, " +
            "(SELECT quadrants_full.code " +
            " FROM geodata.quadrants_full " +
            " WHERE st_within(records.coords_wgs, quadrants_full.geom_wgs) LIMIT 1) AS computed_quadrant_code " +
            "FROM atlas.records AS records " +
            "WHERE records.id IN (:ids)";

        for (int start = 0; start < ids.size(); start += SEARCH_RESULTS_BATCH_SIZE) {
            int end = Math.min(start + SEARCH_RESULTS_BATCH_SIZE, ids.size());
            List<Long> idsBatch = ids.subList(start, end);
            List<SqlRow> rows = DB.sqlQuery(sqlQuery)
                .setParameter("ids", idsBatch)
                .findList();

            for (SqlRow row : rows) {
                Long recordId = row.getLong("record_id");
                String computedQuadrantCode = row.getString("computed_quadrant_code");
                if (recordId != null) {
                    quadrantCodesByRecordId.put(recordId, computedQuadrantCode);
                }
            }
        }

        return quadrantCodesByRecordId;
    }

    private PageSearchResults getExcelResults(List<Long> recordIds, Integer totalCount) {
        List<PageSearchResults.Row> resultRows = getSearchResults(recordIds);
        return new PageSearchResults(resultRows, List.of(), totalCount);
    }

    private Integer getTotalCountRecords(String fromClause, SearchFilterContext filterContext) throws Exception {
        String query = buildQuery(fromClause, filterContext.whereClause, null, true, 0, 0);
        SqlQuery countQuery = DB.sqlQuery(query);
        filterContext.parameters.applyTo(countQuery);
        SqlRow row = countQuery.findOne();

        if (row == null) {
            return 0;
        }

        Integer totalCount = row.getInteger("total_count");
        return totalCount;
    }

    private String buildQuery(String fromClause, String whereClause, String orderClause,
                              boolean get_total, int limit, int offset) throws Exception {
        String selectClause = get_total ? "COUNT(*) AS total_count" : "R.id";
        return buildSelectQuery(selectClause, fromClause, whereClause, orderClause, limit, offset);
    }

    private String buildSelectQuery(String selectClause, String fromClause, String whereClause,
                                    String orderClause, int limit, int offset) {
        StringBuilder queryBuilder = new StringBuilder();

        queryBuilder.append("SELECT ").append(selectClause).append(" ");

        queryBuilder.append(fromClause);
        queryBuilder.append(whereClause);
        if (orderClause != null && !orderClause.equals("")) {
            queryBuilder.append(orderClause);
        }

        if (limit > 0) {
            queryBuilder.append(" LIMIT ").append(limit);
            queryBuilder.append(" OFFSET ").append(offset);
        }

        return queryBuilder.toString();
    }

    private static class SearchFilterContext {
        private final String whereClause;
        private final QueryParameters parameters;

        private SearchFilterContext(String whereClause, QueryParameters parameters) {
            this.whereClause = whereClause;
            this.parameters = parameters;
        }
    }

    /**
     * Sbírá pojmenované parametry dotazu při stavbě WHERE klauzule, aby se všechny
     * hodnoty (zejména textové vstupy z vyhledávacího formuláře) vázaly přes
     * PreparedStatement a nikdy se nekonkatenovaly přímo do SQL textu
     * (prevence SQL injection).
     */
    static class QueryParameters {
        private final Map<String, Object> parameters = new LinkedHashMap<>();

        /**
         * Zaregistruje hodnotu pod unikátním názvem a vrátí placeholder
         * {@code :name} k vložení do stavěného SQL.
         */
        String bind(String name, Object value) {
            if (parameters.containsKey(name)) {
                throw new IllegalStateException("Duplicate query parameter '" + name + "'");
            }
            parameters.put(name, value);
            return ":" + name;
        }

        Map<String, Object> asMap() {
            return parameters;
        }

        void applyTo(SqlQuery query) {
            for (Map.Entry<String, Object> entry : parameters.entrySet()) {
                query.setParameter(entry.getKey(), entry.getValue());
            }
        }
    }

    private String getOrderByClause(SearchController.SearchForm form) {
        String sortBy = StringUtils.trimToNull(form.sortBy);
        String sortOrder = StringUtils.trimToNull(form.sortOrder);
        String direction = "desc".equalsIgnoreCase(sortOrder) ? "desc" : "asc";
        String collate = "COLLATE cs_cz_icu";

        if (StringUtils.isBlank(sortBy)) {
            return " ORDER BY T.name_lat, R.datum, R.id ";
        }

        String sortField = null;
        switch (sortBy) {
            case "taxonName":
                sortField = "T.name_lat";
                break;
            case "locality":
                sortField = "R.locality";
                break;
            case "nearestTownName":
                sortField = "CASE " +
                    "WHEN R.nearest_town_text IS NOT NULL THEN R.nearest_town_text " +
                    "WHEN R.nearest_town_id IS NOT NULL THEN (SELECT name FROM geodata.districts WHERE districts.id = R.nearest_town_id) " +
                    "ELSE (SELECT name FROM geodata.districts WHERE depth = 4 AND st_intersects(R.coords_wgs, districts.geom_wgs) LIMIT 1) " +
                    "END";
                break;
            case "date":
                sortField = "R.datum";
                collate = "";
                break;
            case "validationStatus":
                sortField = "R.validation_status";
                collate = "";
                break;
            case "square":
                sortField = "(SELECT quadrants_full.code FROM geodata.quadrants_full " +
                    "WHERE st_intersects(R.coords_wgs, quadrants_full.geom_wgs) LIMIT 1)";
                break;
            case "phytochorion":
                sortField = "(substring(phyto_id, '^[0-9]+'))::int " + direction + ",substring(phyto_id, '[^0-9_].*$')";
                collate = "";
                break;
            default:
                sortField = "R.id";
                collate = "";
                break;
        }

        return " ORDER BY " + sortField + " " + collate + " " + direction + " ";
    }

    /** package-private pro testy (stejně jako buildWhereClause / getSquareData). */
    String buildFromClause(SearchController.SearchForm form, boolean withSortJoins) {
        StringBuilder builder = new StringBuilder();

        builder.append(" FROM ");

        builder.append(Record.QualifiedTableName).append(" AS R ");
        builder.append(" INNER JOIN ").append(Taxon.QualifiedName).append(" AS T on R.taxon_id=T.id ");

        // JOIN na dávku jen pro filtry, které nad dávkou skutečně filtrují
        // (dříve ho vynucoval i excel export ne-mapAdmin uživatelů a tím
        // vyfiltroval záznamy bez dávky – export teď odpovídá tabulce)
        if (needsBatchJoin(form)) {
            builder.append(" INNER JOIN ").append(Batch.QualifiedTableName).append(" AS B ON R.batch_id=").append("B.id ");
        }
        // JOIN na autory jen pro KLADNÝ filtr nálezce – negativní filtr se staví
        // jako NOT EXISTS nad poddotazem (viz addFinderAndSourceFilters): INNER JOIN
        // by (a) zahodil záznamy bez nálezců, které „nejsou Horák" také splní, a
        // (b) u záznamu s více nálezcemi by řádek dalšího sběratele splnil
        // NOT LIKE, takže by vyloučený záznam zůstal ve výsledku.
        if (hasPositiveFinderFilter(form)) {
            builder.append(" INNER JOIN ").append("atlas.records_authors").append(" AS RA ON R.id=RA.records_id ");
            builder.append(" INNER JOIN ").append(Author.QualifiedTableName).append(" AS A ON RA.authors_id=A.id ");
        }
        if (form.herbarium != null) {
            int herbariumId = form.herbarium;
            if (Herbarium.isValidHerbId(herbariumId) ||
                Herbarium.isAnyHerbariumId(herbariumId)) {
                innerJoinHerbariums(builder);
            }
        } else if (StringUtils.isNotBlank(form.herbariumText)) {
            innerJoinHerbariums(builder);
        }

        if (StringUtils.isNotBlank(form.institution)) {
            builder.append(" INNER JOIN ").append(Project.QualifiedTableName).append(" AS P ON R.project_id=P.id ");
            builder.append(" INNER JOIN ").append(Institution.QualifiedTableName).append(" AS I ON P.institution_id=I.id ");
        }
        if (configService.isNonVascular()) {
            builder.append(" INNER JOIN ").append("atlas_nonvascular.records_extension").append(" AS NVEXT ON R.id=NVEXT.record_id ");
        }
        if (withSortJoins) {
            addSortJoins(builder, form);
        }
        return builder.toString();
    }

    private void innerJoinHerbariums(StringBuilder builder) {
        builder.append(" INNER JOIN ").append("atlas.records_herbariums").append(" AS RH ON R.id=RH.records_id ");
        builder.append(" INNER JOIN ").append(Herbarium.QualifiedTableName).append(" AS H ON RH.herbariums_id=H.id ");
    }

    private void addSortJoins(StringBuilder builder, SearchController.SearchForm form) {
        if ("phytochorion".equals(form.sortBy)) {
            builder.append(" LEFT JOIN geodata.phytochorions on R.phytochorion_id = phytochorions.rowid ");
        }
    }

    String buildWhereClause(SearchController.SearchForm form, Set<QuadrantNew> quadrants, Set<MapSquareNew> squares, QueryParameters parameters) throws Exception {
        StringBuilder whereClause = new StringBuilder();
        whereClause.append(" WHERE TRUE AND R.taxon_id IS NOT NULL AND ");

        addTaxonFilter(form, whereClause, parameters);
        addMainGroupFilter(form, whereClause, parameters);
        addBasicTextFilters(form, whereClause, parameters);
        addAltitudeAndMapFilters(form, whereClause, parameters);
        addCommentsAndCommitterFilters(form, whereClause, parameters);
        addFinderAndSourceFilters(form, whereClause, parameters);
        addHerbariumFilters(form, whereClause, parameters);
        addDateAndProjectFilters(form, whereClause, parameters);
        addStatusAndHistoryFilters(form, whereClause, parameters);
        addImportAndEditDateFilters(form, whereClause, parameters);
        addCommentStateFilters(form, whereClause);
        addLicenseFilter(form, whereClause, parameters);
        addQuadrantsSquaresFilter(quadrants, squares, whereClause, parameters);
        addInstitutionFilter(form, whereClause, parameters);
        addPolygonWktFilter(form, whereClause, parameters);

        if (configService.isNonVascular()) {
            extendWhereClauseForNonVascular(form, whereClause, parameters);
        }

        whereClause.append(" TRUE ");
        return whereClause.toString();
    }

    /**
     * Skupina LIKE nad jedním sloupcem: alternativy oddělené „ OR “ (např.
     * „pastvin* OR les*“), každá se váže jako pojmenovaný parametr. Kladná
     * varianta má historický tvar „( … LIKE … OR FALSE )“.
     * Negativní varianta obrací každou alternativu na NOT LIKE a přes COALESCE
     * pouští i záznamy bez hodnoty – bez něj by „NULL LIKE …“ padalo na NULL a
     * uživatel by o záznamy bez údaje přišel („není tam Horák“ platí i pro prázdné
     * pole). Negativita se váže celá na hodnotu filtru, nikoli na jednotlivé
     * alternativy.
     */
    private String buildLikeGroup(QueryParameters parameters, String paramPrefix, String column,
                                  String rawValue, boolean negative) {
        return buildLikeGroup(parameters, paramPrefix, column, rawValue, negative, negative);
    }

    /**
     * Stejná skupina s možností volit maskování hodnot: „containsMatch“ doplní
     * %…% tam, kde uživatel nezadal vlastní masku (viz {@link #toNegativeRegex})
     * – používá se pro negativní filtry a pro kladní LIKE uvnitř NOT EXISTS.
     */
    private String buildLikeGroup(QueryParameters parameters, String paramPrefix, String column,
                                  String rawValue, boolean negative, boolean containsMatch) {
        String[] terms = rawValue.split(" OR ");
        StringBuilder group = new StringBuilder("( ");
        for (int index = 0; index < terms.length; index++) {
            String param = parameters.bind(paramPrefix + index,
                    containsMatch ? toNegativeRegex(terms[index]) : SqlUtils.toRegex(terms[index]));
            if (negative) {
                group.append(" lower(COALESCE(").append(column).append(", '')) NOT LIKE lower(")
                    .append(param).append(") AND ");
            } else {
                group.append(" lower(").append(column).append(") LIKE lower(").append(param).append(") OR ");
            }
        }
        return group.append(negative ? " TRUE )" : " FALSE )").toString();
    }

    /**
     * Jeden LIKE filtr nad jedním sloupcem (bez „ OR “ alternativ). Negativní
     * varianta pouští i záznamy bez hodnoty sloupce – bez COALESCE by „NOT (NULL
     * LIKE …)“ padalo na NULL a takový záznam by z výsledku vypadl.
     */
    private void addLikeCondition(StringBuilder whereClause, QueryParameters parameters, String paramPrefix,
                                  String column, String rawValue, boolean negative) {
        String param = parameters.bind(paramPrefix, negative ? toNegativeRegex(rawValue) : SqlUtils.toRegex(rawValue));
        if (negative) {
            whereClause.append(" lower(COALESCE(").append(column).append(", '')) NOT LIKE lower(")
                .append(param).append(") AND ");
        } else {
            whereClause.append(" lower(").append(column).append(") LIKE lower(").append(param).append(") AND ");
        }
    }

    /** Příznak negativního filtru („*_not“) – prázdná hodnota znamená kladní filtrování. */
    private static boolean isNegativeFilter(String negativeFlag) {
        return StringUtils.isNotBlank(negativeFlag);
    }

    /**
     * Maska pro negativní textový filtr: „BEZ zadané hodnoty“ znamená „neobsahuje
     * ji“, takže bez masky doplníme %…%. Uživatelova hvězdička („*“, na % ji převádí
     * {@link SqlUtils#toRegex}) ani procento zůstávají závazné – pak filtr odpovídá
     * přesně zadanému vzoru. Bez toho by „!Šumava“ vyloučilo pouze lokalitu přesně
     * rovnou „Šumava“ a negace by se jevila jako nefunkční (stejně tak poznámka).
     */
    private static String toNegativeRegex(String rawValue) {
        String wildcard = SqlUtils.toRegex(rawValue.trim());
        return wildcard.contains("%") ? wildcard : '%' + wildcard + '%';
    }

    /** Filtr nálezce filtruje kladně (potřebuje JOIN na autory), nebo negativně (NOT EXISTS)? */
    private static boolean hasPositiveFinderFilter(SearchController.SearchForm form) {
        return (StringUtils.isNotBlank(form.finderSurname) && !isNegativeFilter(form.finderSurname_not))
            || (StringUtils.isNotBlank(form.finderName) && !isNegativeFilter(form.finderName_not));
    }

    private void addBasicTextFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (StringUtils.isNotBlank(form.taxon_name_original)) {
            String param = parameters.bind("taxonNameOriginal", SqlUtils.toRegex(form.taxon_name_original));
            whereClause.append(" lower(R.original_name) LIKE lower(")
                .append(param)
                .append(") AND ");
        }
        if (StringUtils.isNotBlank(form.town)) {
            String param = parameters.bind("town", SqlUtils.toRegex(form.town));
            whereClause.append(" lower(R.nearest_town_text) LIKE lower(")
                .append(param)
                .append(") AND ");
        }
        if (StringUtils.isNotBlank(form.locality_description)) {
            whereClause.append(buildLikeGroup(parameters, "localityDescription", "R.locality",
                    form.locality_description, isNegativeFilter(form.locality_description_not))).append(" AND ");
        }
        if (StringUtils.isNotBlank(form.locality_or_town)) {
            if (isNegativeFilter(form.locality_or_town_not)) {
                // Obec ANI lokalita nesmí odpovídat; COALESCE pouští i záznamy, které
                // nemají žádný z údajů (bez něj by NOT nad NULL padal na NULL).
                String containsWildcard = toNegativeRegex(form.locality_or_town);
                String townParam = parameters.bind("localityOrTownTown", containsWildcard);
                String localityParam = parameters.bind("localityOrTownLocality", containsWildcard);
                whereClause.append(" (lower(COALESCE(R.nearest_town_text, '')) NOT LIKE lower(").append(townParam)
                    .append(") AND lower(COALESCE(R.locality, '')) NOT LIKE lower(").append(localityParam)
                    .append(")) AND ");
            } else {
                String wildcard = SqlUtils.toRegex(form.locality_or_town);
                String townParam = parameters.bind("localityOrTownTown", wildcard);
                String localityParam = parameters.bind("localityOrTownLocality", wildcard);
                whereClause.append("(")
                    .append(" lower(R.nearest_town_text) LIKE lower(").append(townParam).append(") OR ")
                    .append(" lower(R.locality) LIKE lower(").append(localityParam).append(")")
                    .append(") AND ");
            }
        }
        if (StringUtils.isNoneBlank(form.foreignId)) {
            String param = parameters.bind("foreignId", SqlUtils.toRegex(form.foreignId));
            whereClause.append("(")
                .append("R.original_id like ").append(param)
                .append(") AND ");
        }

        List<Integer> pladiasIds = form.getPladiasIdValues();
        if (!pladiasIds.isEmpty()) {
            String param = parameters.bind("pladiasIds", pladiasIds);
            whereClause.append("R.id IN (")
                .append(param)
                .append(") AND ");
        }
    }

    private void addAltitudeAndMapFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (form.altitude_min != null) {
            String param = parameters.bind("altitudeMin", form.altitude_min);
            whereClause.append(" R.altitude_min >= ").append(param).append(" AND ");
        }
        if (form.altitude_max != null) {
            String param = parameters.bind("altitudeMax", form.altitude_max);
            whereClause.append(" R.altitude_max <= ").append(param).append(" AND ");
        }
        if (StringUtils.isNotBlank(form.no_map_square_or_quadrant)) {
            whereClause.append(" NOT EXISTS (SELECT 1 FROM atlas.records_squares AS MS WHERE R.id = MS.records_id) AND ");
            whereClause.append(" NOT EXISTS (SELECT 1 FROM atlas.records_quadrants AS RQ WHERE R.id = RQ.records_id) AND ");
        }
        if (form.phytochorion != null) {
            String param = parameters.bind("phytochorion", form.phytochorion);
            whereClause.append(" R.phytochorion_id = ").append(param).append(" AND ");
        }
    }

    private void addCommentsAndCommitterFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (StringUtils.isNotBlank(form.comment)) {
            addLikeCondition(whereClause, parameters, "comment", "R.comment", form.comment,
                isNegativeFilter(form.comment_not));
        }
        if (StringUtils.isNotBlank(form.pladias_comment)) {
            String param = parameters.bind("pladiasComment", SqlUtils.toRegex(form.pladias_comment));
            whereClause.append("EXISTS (SELECT id FROM ").append(RecordComment.QualifiedTableName)
                .append(" AS RC WHERE R.id = RC.record_id AND RC.deleted = false ")
                .append(" AND lower(RC.message) LIKE lower(")
                .append(param)
                .append(")")
                .append(")) AND ");
        }
        if (form.committerId != null && form.committerId != -1) {
            String param = parameters.bind("committerId", form.committerId);
            whereClause.append(" B.committer_id = ").append(param).append(" AND ");
        }
    }

    private void addFinderAndSourceFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        addFinderFilter(form.finderSurname, form.finderSurname_not, "finderSurname", "surname", whereClause, parameters);
        addFinderFilter(form.finderName, form.finderName_not, "finderName", "name", whereClause, parameters);
        if (StringUtils.isNotBlank(form.source)) {
            addLikeCondition(whereClause, parameters, "source", "R.source", form.source,
                isNegativeFilter(form.source_not));
        }
    }

    /**
     * Filtr nálezce. Kladní sběratelé se filtrují přes JOIN na atlas.authors (alias A,
     * viz buildFromClause). Negativní filtr musí jít nad poddotaz: JOIN by zahodil
     * záznamy bez nálezců a u záznamu s více nálezcemi by řádek dalšího sběratele
     * splnil NOT LIKE, takže by vyloučený záznam ve výsledku zůstal. NOT EXISTS
     * naopak pustí i záznamy bez nálezců – „není tam Horák“ u nich platí.
     */
    private void addFinderFilter(String value, String negativeFlag, String paramPrefix, String authorColumn,
                                 StringBuilder whereClause, QueryParameters parameters) {
        if (StringUtils.isBlank(value)) {
            return;
        }
        if (!isNegativeFilter(negativeFlag)) {
            whereClause.append(buildLikeGroup(parameters, paramPrefix, "A." + authorColumn, value, false))
                .append(" AND ");
            return;
        }
        whereClause.append("NOT EXISTS (SELECT 1 FROM atlas.records_authors AS RA2 INNER JOIN ")
            .append(Author.QualifiedTableName).append(" AS A2 ON RA2.authors_id = A2.id ")
            .append("WHERE RA2.records_id = R.id AND ")
            // uvnitř poddotazu zůstává kladní LIKE (popírá ho až NOT EXISTS),
            // ale maskuje se jako negativní filtr – „bez Jana“ má vyloučit i jméno
            // „Janča“, jinak by se zdálo, že přepínač u jména vůbec nereaguje
            .append(buildLikeGroup(parameters, paramPrefix, "A2." + authorColumn, value, false, true))
            .append(") AND ");
    }

    private void addHerbariumFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (form.herbarium != null) {
            int herbariumId = form.herbarium;
            if (Herbarium.isValidHerbId(herbariumId)) {
                String param = parameters.bind("herbariumId", herbariumId);
                whereClause.append(" H.id = ").append(param).append(" AND ");
            } else if (Herbarium.isNonHerbariumId(herbariumId)) {
                whereClause.append(" NOT EXISTS (SELECT 1 FROM ").append(Herbarium.QualifiedTableName).append(" AS H1 ")
                    .append(" INNER JOIN ").append("atlas.records_herbariums AS RH1 ")
                    .append(" ON H1.id=RH1.herbariums_id ")
                    .append(" WHERE R.id=RH1.records_id) AND ");
            }
        } else if (StringUtils.isNotBlank(form.herbariumText)) {
            String param = parameters.bind("herbariumText", SqlUtils.toRegex(form.herbariumText));
            whereClause.append("lower(H.name) like lower(")
                .append(param)
                .append(") AND ");
        }
    }

    private void addDateAndProjectFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (form.minYear != null) {
            String param = parameters.bind("minYearDate", java.sql.Date.valueOf(String.format("%d-01-01", form.minYear)));
            whereClause.append(" datum >= ").append(param).append(" AND ");
        }
        if (form.maxYear != null) {
            String param = parameters.bind("maxYearDate", java.sql.Date.valueOf(String.format("%d-12-31", form.maxYear)));
            whereClause.append(" datum <= ").append(param).append(" AND ");
        }
        if (form.buffer != null) {
            String param = parameters.bind("buffer", form.buffer);
            whereClause.append(" gps_coords_precision >= ").append(param).append(" AND ");
        }
        if (form.maxBuffer != null) {
            String param = parameters.bind("maxBuffer", form.maxBuffer);
            whereClause.append(" gps_coords_precision <= ").append(param).append(" AND ");
        }
        if (form.projects.length > 0) {
            String param = parameters.bind("projectIds", Arrays.asList(form.projects));
            if (isNegativeFilter(form.project_not)) {
                // „původ mimo vybrané projekty“ – bez IS NULL větve by NOT IN nad
                // záznamem bez projektu padalo na NULL a záznam by z výsledku vypadl
                whereClause.append(" (R.project_id IS NULL OR R.project_id NOT IN (")
                    .append(param).append(")) AND ");
            } else {
                whereClause.append(" R.project_id IN (").append(param).append(") AND ");
            }
        }
    }

    private void addStatusAndHistoryFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (StringUtils.isNotBlank(form.validationStatus)) {
            int value = Integer.parseInt(form.validationStatus);
            if (value > -1) {
                String param = parameters.bind("validationStatus", value);
                whereClause.append("R.validation_status =").append(param).append(" AND ");
            }
        }
        if (StringUtils.isNotBlank(form.historyFlag)) {
            String param = parameters.bind("historyFlag", form.historyFlag);
            whereClause.append(" EXISTS (SELECT 1 FROM ").append(RecordHistory.QualifiedTableName).append(" AS RH WHERE ")
                .append("RH.record_id = R.id AND field_desc=").append(param).append(") AND ");
        }
    }

    private void addImportAndEditDateFilters(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (form.dateFromImported != null) {
            LocalDate d = LocalDate.fromDateFields(form.dateFromImported);
            String strDate = String.format("%d-%02d-%02d", d.getYear(), d.getMonthOfYear(), d.getDayOfMonth());
            String param = parameters.bind("dateFromImported", java.sql.Date.valueOf(strDate));
            whereClause.append(" B.creation_timestamp >= ").append(param).append(" AND ");
        }
        if (form.dateToImported != null) {
            LocalDate d = LocalDate.fromDateFields(form.dateToImported).plusDays(1);
            String strDate = String.format("%d-%02d-%02d", d.getYear(), d.getMonthOfYear(), d.getDayOfMonth());
            String param = parameters.bind("dateToImported", java.sql.Date.valueOf(strDate));
            whereClause.append(" B.creation_timestamp <= ").append(param).append(" AND ");
        }
        if (form.dateFromLastEdit != null || form.dateToLastEdit != null) {
            String subquery = createLastEditSubquery(form, parameters);
            whereClause.append("R.id IN ").append("(").append(subquery).append(") AND ");
        }
    }

    private String createLastEditSubquery(SearchController.SearchForm form, QueryParameters parameters) {
        String filter = createLastEditFilter(form, parameters);
        String sql = String.format("SELECT distinct record_id  FROM %s WHERE %s", RecordHistory.QualifiedTableName, filter);
        return sql;

    }

    private String createLastEditFilter(SearchController.SearchForm form, QueryParameters parameters) {
        StringBuilder filter = new StringBuilder("1=1");
        if (form.dateFromLastEdit != null) {
            LocalDate fromDate = LocalDate.fromDateFields(form.dateFromLastEdit);
            String param = parameters.bind("dateFromLastEdit", java.sql.Date.valueOf(fromDate.toString("yyyy-MM-dd")));
            filter.append(" AND ").append("creation_timestamp >= ").append(param);
        }
        if (form.dateToLastEdit != null) {
            LocalDate toDate = LocalDate.fromDateFields(form.dateToLastEdit).plusDays(1);
            String param = parameters.bind("dateToLastEdit", java.sql.Date.valueOf(toDate.toString("yyyy-MM-dd")));
            filter.append(" AND ").append("creation_timestamp <= ").append(param);
        }
        return filter.toString();
    }

    private void addCommentStateFilters(SearchController.SearchForm form, StringBuilder whereClause) {
        if (form.commented != null) {
            whereClause.append("EXISTS (SELECT id FROM ").append(RecordComment.QualifiedTableName)
                .append(" AS RC WHERE ").append("R.id = RC.record_id AND RC.deleted = false) AND ");
        }
        if (form.unresolvedComment != null) {
            whereClause.append("EXISTS (SELECT id FROM ").append(RecordComment.QualifiedTableName)
                .append(" AS RC WHERE ").append("R.id = RC.record_id AND RC.resolved = false AND RC.deleted = false) AND ");
        }
    }

    private void addLicenseFilter(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (form.license != null) {
            String param = parameters.bind("licenseId", form.license);
            whereClause.append(" R.license_id = ").append(param).append(" AND ");
        }
    }

    private void addQuadrantsSquaresFilter(Set<QuadrantNew> quadrants, Set<MapSquareNew> squares, StringBuilder whereClause, QueryParameters parameters) {
        if (quadrants == null && squares == null) {
            return;
        }
        // MapSquareResolver vrací vždy obě množiny nenull – strana bez shody je
        // prázdná. Prázdnou množinu nesmíme vázat do IN (:ids): Ebean z ní
        // vyrenderuje „IN ()“, což je SQL syntax error a shodí celé vyhledávání.
        boolean hasQuadrants = quadrants != null && !quadrants.isEmpty();
        boolean hasSquares = squares != null && !squares.isEmpty();
        if (!hasQuadrants && !hasSquares) {
            // filtr zadán, ale žádná položka neodpovídá mřížce → fail-safe
            // žádné výsledky (filtr nikdy nesmíme tiše zahodit)
            whereClause.append(" FALSE AND ");
            return;
        }
        whereClause.append(" (");
        if (hasQuadrants) {
            List<Integer> quadrantIds = quadrants.stream()
                .map(QuadrantNew::getId)
                .collect(Collectors.toList());
            add_polygon_subquery(whereClause, QuadrantNew.QualifiedTableName, parameters.bind("quadrantIds", quadrantIds));
        }
        if (hasQuadrants && hasSquares) {
            whereClause.append(" OR ");
        }
        if (hasSquares) {
            List<Integer> squareIds = squares.stream()
                .map(MapSquareNew::getId)
                .collect(Collectors.toList());
            add_polygon_subquery(whereClause, MapSquareNew.QualifiedTableName, parameters.bind("squareIds", squareIds));
        }
        whereClause.append(") AND ");
    }

    private void add_polygon_subquery(StringBuilder whereClause, String table_name, String paramPlaceholder) {
        whereClause.append(" EXISTS ( SELECT 1 FROM ")
            .append(table_name)
            .append(" p WHERE p.id IN (");
        whereClause.append(paramPlaceholder);
        whereClause.append(") AND ST_Contains(p.geom_wgs, R.coords_wgs))");
    }

    private boolean isExcelExport(SearchController.SearchForm searchForm) {
        return SearchController.SearchForm.ExportTypeExcel.equals(searchForm.export_type);
    }

    /**
     * Vyžaduje některý filtr JOIN na dávku (alias `B` v FROM klauzuli)? Jen
     * skutečné filtry nad dávkou: načasování importu (`B.creation_timestamp`)
     * a zpracovatel (`B.committer_id`). Excel export dříve JOIN vynucoval pro
     * ne-mapAdmin uživatele – tím padaly záznamy bez dávky a export se lišil od
     * tabulky; to se záměrně zrušilo, export odpovídá výsledku vyhledávání.
     */
    static boolean needsBatchJoin(SearchController.SearchForm form) {
        return form.dateFromImported != null || form.dateToImported != null
            || (form.committerId != null && form.committerId != -1);
    }

    private void addTaxonFilter(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) throws Exception {
        List<Taxon> searchTaxa = null;

        if (StringUtils.isNotBlank(form.taxon_name)) {
            List<String> taxonNames = form.getTaxonNameValues();
            if (taxonNames.isEmpty()) {
                // samé oddělovače – jako dřív neexistující název (fail-safe,
                // vyhledávání skončí prázdným výsledkem)
                throw new Exception("Invalid taxon name");
            }
            // vícenásobný výběr: taxony všech názvů (každý případně rozbalený
            // o podtaxony přes include_subtaxa) sdílejí jednu společnou
            // podmínku IN – mezi vybranými taxony je OR
            searchTaxa = new ArrayList<>();
            for (String taxonName : taxonNames) {
                Taxon selectedTaxon = Taxon.find().query().where().ieq("nameLat", taxonName).findOne();
                if (selectedTaxon == null) {
                    throw new Exception("Invalid taxon name");
                }
                if (form.getInclude_subtaxa()) {
                    searchTaxa.addAll(Taxon.find().query().where()
                        .ge("lft", selectedTaxon.getLeft()).le("rgt", selectedTaxon.getRight()).findList());
                } else {
                    searchTaxa.add(selectedTaxon);
                }
            }
        }

        if (searchTaxa != null) {
            // vybrané taxony i podtaxony se mohou překrývat – deduplikace id
            List<Long> taxonIds = searchTaxa.stream()
                .map(Taxon::getId)
                .distinct()
                .collect(Collectors.toList());
            if (taxonIds.size() == 1) {
                String param = parameters.bind("taxonId", taxonIds.getFirst());
                whereClause.append(" R.taxon_id=").append(param).append(" AND ");
            } else {
                String param = parameters.bind("taxonIds", taxonIds);
                whereClause.append(" R.taxon_id IN (").append(param).append(") AND ");
            }
        }
    }

    /**
     * Filtr „hlavní skupina“ – ořízne výběr na záznamy všech podtaxonů vybraných
     * taxonů; našeptávač nabízí vyšší ranky, než jaké má pole taxon (konfigurace
     * instance {@code atlas.mainGroupTaxonRanks}). Na rozdíl od
     * {@link #addTaxonFilter} se podstrom nerozbíjí do seznamu id – vybraným
     * taxonem může být i říše, což by do SQL vložilo desítky tisíc hodnot.
     * Stačí intervalový test nad nested set sloupci {@code T.lft}/{@code T.rgt}
     * (T je taxon záznamu, JOIN staví {@link #buildFromClause} vždy) a meze se
     * vážou jako pojmenované parametry.
     */
    private void addMainGroupFilter(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        List<Long> requestedIds = form.getMainGroupValues();
        if (requestedIds.isEmpty()) {
            return;
        }

        String condition = buildMainGroupCondition(parameters, loadMainGroups(requestedIds));
        if (condition == null) {
            // žádný z vybraných taxonů neexistuje (smazaný taxon, hodnota
            // persistovaná z jiné instance) – filtr se nesmí tiše zahodit,
            // jinak by uživatel dostal nezúžený výběr (vzor filtr quadrant)
            whereClause.append(" FALSE AND ");
            return;
        }
        whereClause.append(condition).append(" AND ");
    }

    /** Načte vybrané hlavní skupiny; neznámá id se zahodí (rozhoduje {@link #buildMainGroupCondition}). */
    private List<Taxon> loadMainGroups(List<Long> taxonIds) {
        return Taxon.find().query().where().in("id", taxonIds).findList();
    }

    /**
     * Podmínka „záznam patří pod některou z vybraných hlavních skupin“: OR
     * nested-set rozsahů s pojmenovanými parametry (prevence SQL injection).
     * Vrací {@code null}, když nezbyl žádný platný rozsah.
     */
    static String buildMainGroupCondition(QueryParameters parameters, List<Taxon> mainGroups) {
        List<Taxon> disjoint = collapseNestedRanges(mainGroups);
        if (disjoint.isEmpty()) {
            return null;
        }

        List<String> ranges = new ArrayList<>();
        for (Taxon group : disjoint) {
            String lft = parameters.bind("mainGroupLft" + group.getId(), group.getLeft());
            String rgt = parameters.bind("mainGroupRgt" + group.getId(), group.getRight());
            ranges.add("(T.lft >= " + lft + " AND T.rgt <= " + rgt + ")");
        }
        return " (" + String.join(" OR ", ranges) + ")";
    }

    /**
     * Vyhodí rozsahy obsažené v jiném vybraném rozsahu (vybraná čeleď uvnitř
     * vybraného řádu nic nepřidá a jen prodražuje plán) a vrátí zbytek v
     * deterministickém pořadí podle {@code lft} – text podmínky tak nezávisí na
     * pořadí výběru uživatele.
     */
    static List<Taxon> collapseNestedRanges(List<Taxon> mainGroups) {
        Map<Long, Taxon> byId = new LinkedHashMap<>();
        for (Taxon group : mainGroups) {
            byId.put(group.getId(), group);
        }

        List<Taxon> sorted = new ArrayList<>(byId.values());
        sorted.sort((first, second) -> first.getLeft() != second.getLeft()
            ? Integer.compare(first.getLeft(), second.getLeft())
            : Integer.compare(second.getRight(), first.getRight()));

        List<Taxon> kept = new ArrayList<>();
        for (Taxon candidate : sorted) {
            boolean contained = kept.stream().anyMatch(parent ->
                candidate.getLeft() >= parent.getLeft() && candidate.getRight() <= parent.getRight());
            if (!contained) {
                kept.add(candidate);
            }
        }
        return kept;
    }

    private void addInstitutionFilter(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (StringUtils.isNotBlank(form.institution)) {
            // I.id je numerické – text neumíme porovnat, nečíselná hodnota selže explicitně při parsování
            String param = parameters.bind("institutionId", Integer.parseInt(form.institution.trim()));
            whereClause.append(" I.id = ").append(param).append(" AND ");
        }
    }

    /**
     * Uživatelem nakreslený polygon (WKT, SRID 4326) – záznamy, jejichž souřadnice
     * protínají polygon. Validaci tvaru dělá frontend (uzavřený prstenec);
     * nevalidní WKT selže na DB a vyhledávání skončí prázdným výsledkem.
     */
    private void addPolygonWktFilter(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (StringUtils.isNotBlank(form.polygonWkt)) {
            String param = parameters.bind("polygonWkt", form.polygonWkt.trim());
            whereClause.append(" ST_Intersects(ST_GeomFromText(").append(param).append(", 4326), R.coords_wgs) AND ");
        }
    }

    private void extendWhereClauseForNonVascular(SearchController.SearchForm form, StringBuilder whereClause, QueryParameters parameters) {
        if (StringUtils.isNotBlank(form.substrateText)) {
            String param = parameters.bind("substrateText", SqlUtils.toRegex(form.substrateText));
            whereClause.append(" NVEXT.substrate ILIKE ").append(param).append(" AND ");
        }
        if (StringUtils.isNotBlank(form.substrate1)) {
            String param = parameters.bind("substrate1Id", Integer.parseInt(form.substrate1.trim()));
            whereClause.append(" NVEXT.substrate_1_id = ").append(param).append(" AND ");
        }
        if (StringUtils.isNotBlank(form.substrate2)) {
            String param = parameters.bind("substrate2Id", Integer.parseInt(form.substrate2.trim()));
            whereClause.append(" NVEXT.substrate_2_id = ").append(param).append(" AND ");
        }
        if (StringUtils.isNotBlank(form.chemicalData)) {
            String param = parameters.bind("chemicalData", SqlUtils.toRegex(form.chemicalData));
            whereClause.append(" NVEXT.chemical ILIKE ").append(param).append(" AND ");
        }
        if (StringUtils.isNotBlank(form.localityExtra)) {
            String param = parameters.bind("localityExtra", SqlUtils.toRegex(form.localityExtra));
            whereClause.append(" NVEXT.locality_extra ILIKE ").append(param).append(" AND ");
        }
    }

    private List<PageSearchResults.Row> getSearchResults(List<Long> ids) {
        if (ids == null || ids.isEmpty()) {
            return new ArrayList<>();
        }

        String sqlQuery = buildSearchResultsQuery();

        return mapSearchResults(sqlQuery, ids);
    }

    /**
     * SELECT datových řádků excel exportu. Necevnatá instance do něj přidává
     * sloupce z příslušenství záznamu ({@code atlas_nonvascular.records_extension});
     * na cevnaté instanci v dotazu nesmí být, tam schéma být nemusí.
     */
    String buildSearchResultsQuery() {
        String nonVascularColumns = configService.isNonVascular()
            ? "   NVEXT.locality_extra AS localityExtra, " +
              "   NVEXT.substrate AS substrate, " +
              "   SUBSTRATE1.key_cz AS substrate1, " +
              "   SUBSTRATE2.key_cz AS substrate2, " +
              "   NVEXT.chemical AS chemical, "
            : "";
        String nonVascularJoins = configService.isNonVascular()
            ? "   LEFT JOIN atlas_nonvascular.records_extension AS NVEXT ON NVEXT.record_id = records.id " +
              "   LEFT JOIN atlas_nonvascular.substrate_1 AS SUBSTRATE1 ON SUBSTRATE1.id = NVEXT.substrate_1_id " +
              "   LEFT JOIN atlas_nonvascular.substrate_2 AS SUBSTRATE2 ON SUBSTRATE2.id = NVEXT.substrate_2_id "
            : "";

        return "SELECT " +
                "   records.id AS recordId, " +
                "   taxons_clear.name_lat AS taxonName, " +
                "   records.original_name AS taxonNameOriginal, " +
                "   records.locality AS locality, " +
                "   CASE " +
                "       WHEN records.nearest_town_text IS NOT NULL " +
                "           THEN records.nearest_town_text " +
                "       WHEN records.nearest_town_id IS NOT NULL " +
                "           THEN (SELECT name FROM geodata.districts WHERE districts.id = records.nearest_town_id) " +
                "       ELSE ( " +
                "           SELECT name " +
                "           FROM geodata.districts " +
                "           WHERE depth = 4 AND st_intersects(records.coords_wgs, districts.geom_wgs) LIMIT 1) " +
                "       END AS nearestTownName, " +
                "   districts.name AS districtName, " +
                "   CASE " +
                "       WHEN records.altitude_min IS NULL " +
                "           THEN records.altitude_max::text " +
                "       WHEN records.altitude_max IS NULL OR records.altitude_min = records.altitude_max " +
                "           THEN records.altitude_min::text " +
                "       ELSE records.altitude_min::text || '-' || records.altitude_max::text " +
                "   END AS altitude, " +
                "   records.latitude AS latitude, " +
                "   records.longitude AS longitude, " +
                "   records.gps_coords_source AS gpsCoordsSource, " +
                "   records.gps_coords_precision AS gpsCoordsPrecision, " +
                "   CASE " +
                "       WHEN records.datum_precision = 'Y' " +
                "           THEN to_char(records.datum, 'YYYY') " +
                "       WHEN records.datum_precision = 'M' " +
                "           THEN to_char(records.datum, 'YYYY-MM') " +
                "       ELSE to_char(records.datum, 'YYYY-MM-DD') " +
                "   END AS datum, " +
                "   (" +
                "       SELECT STRING_AGG(CASE " +
                "           WHEN name IS NULL OR name = '' THEN surname " +
                "           ELSE name || ' ' || surname END, '; ' ORDER BY succession) " +
                "       FROM atlas.records_authors " +
                "           INNER JOIN atlas.authors ON authors.id = records_authors.authors_id " +
                "           WHERE records_id = records.id) AS authors, " +
                "   records.source, " +
                "   (" +
                "       SELECT STRING_AGG(herbariums.name, '; ') " +
                "       FROM atlas.records_herbariums " +
                "           INNER JOIN atlas.herbariums ON herbariums.id = records_herbariums.herbariums_id " +
                "       WHERE records_id = records.id) AS herbaria, " +
                "   phytochorions.phyto_id || '. ' || phytochorions.name AS phytochorion, " +
                "   (" +
                "       SELECT quadrants_full.code " +
                "       FROM geodata.quadrants_full " +
                "       WHERE st_within(records.coords_wgs, quadrants_full.geom_wgs) LIMIT 1) AS quadrant, " +
                "   records.comment, " +
                "   record_validation_status.description AS validationStatus, " +
                "   record_originality_status.name_cz AS originality, " +
                "   projects.name AS project, " +
                "   records.original_id AS externalId, " +
                "   licenses.key AS license, " +
                nonVascularColumns +
                "   users.surname || ', ' || users.name AS committer " +
                "FROM atlas.records " +
                "   LEFT JOIN public.taxons_clear on records.taxon_id = taxons_clear.id " +
                "   LEFT JOIN geodata.districts on records.district_id = districts.id " +
                "   LEFT JOIN geodata.phytochorions on records.phytochorion_id = phytochorions.rowid " +
                "   LEFT JOIN atlas.record_validation_status on records.validation_status = record_validation_status.id " +
                "   LEFT JOIN atlas.record_originality_status on records.originality_id = record_originality_status.id " +
                "   LEFT JOIN atlas.projects on records.project_id = projects.id " +
                "   LEFT JOIN public.licenses on records.license_id = licenses.id " +
                "   LEFT JOIN atlas.batch on records.batch_id = batch.id " +
                "   LEFT JOIN public.users on batch.committer_id = users.id " +
                nonVascularJoins +
                "WHERE records.id IN (:ids) " +
                "ORDER BY records.id";
    }

    /** Sváže {@link #buildSearchResultsQuery()} na id záznamů a mapuje řádky exportu. */
    private List<PageSearchResults.Row> mapSearchResults(String sqlQuery, List<Long> ids) {
        List<PageSearchResults.Row> result = new ArrayList<>();
        for (int start = 0; start < ids.size(); start += SEARCH_RESULTS_BATCH_SIZE) {
            int end = Math.min(start + SEARCH_RESULTS_BATCH_SIZE, ids.size());
            List<Long> idsBatch = ids.subList(start, end);
            List<SqlRow> rows = DB.sqlQuery(sqlQuery)
                .setParameter("ids", idsBatch)
                .findList();

            for (SqlRow row : rows) {
                Double latitude = row.getDouble("latitude");
                Double longitude = row.getDouble("longitude");
                Integer gpsCoordsPrecision = row.getInteger("gpsCoordsPrecision");

                result.add(new PageSearchResults.Row(
                    row.getLong("recordId"),
                    row.getString("taxonName"),
                    row.getString("taxonNameOriginal"),
                    row.getString("locality"),
                    row.getString("nearestTownName"),
                    row.getString("altitude"),
                    row.getString("districtName"),
                    latitude != null ? latitude : 0.0,
                    longitude != null ? longitude : 0.0,
                    row.getString("gpsCoordsSource"),
                    gpsCoordsPrecision,
                    row.getString("datum"),
                    row.getString("authors"),
                    row.getString("source"),
                    row.getString("herbaria"),
                    row.getString("quadrant"),
                    row.getString("phytochorion"),
                    row.getString("comment"),
                    row.getString("validationStatus"),
                    row.getString("originality"),
                    row.getString("project"),
                    row.getString("externalId"),
                    row.getString("license"),
                    row.getString("committer"),
                    row.getString("localityExtra"),
                    row.getString("substrate"),
                    row.getString("substrate1"),
                    row.getString("substrate2"),
                    row.getString("chemicalData")
                ));
            }
        }

        return result;
    }
}
