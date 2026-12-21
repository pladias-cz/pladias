package controllers.atlas;

import controllers.ControllerBase;
import controllers.security.Authorized;
import helpers.http.ContentDisposition;
import models.User;
import models.UserActivity;
import org.apache.commons.io.FileUtils;
import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import play.data.Form;
import play.data.FormFactory;
import play.data.validation.Constraints.Required;
import play.libs.Json;
import play.mvc.Http;
import play.mvc.Result;
import play.mvc.Security;
import service.config.IConfigService;
import service.record.serialization.PageSearchResultSerialization;
import service.search.IPageSearchService;
import service.search.PageSearchResults;
import service.search.RecordIdEditTimestampPair;
import service.user.ActivityDetails;
import service.user.UserActivityService;
import utils.JsonResult;
import utils.SessionUtils;
import utils.UserUtils;

import javax.inject.Inject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.stream.Collectors;

@Security.Authenticated(Authorized.class)
public class SearchController extends ControllerBase {
    private static final int EXCEL_EXPORT_PAGE_SIZE = 10000;
    private static final int EXCEL_EXPORT_PAGE_SIZE_MAPADMIN = 100000;
    private static final int SEARCH_RECORD_EDIT_TIMESTAMPS_MAX_RESULTS = 1000;
    private final Logger logger = LoggerFactory.getLogger(SearchController.class);
    @Inject
    private FormFactory formFactory;
    @Inject
    private IPageSearchService searchService;
    @Inject
    private IConfigService configService;

    public Result search(Http.Request request, Integer page, Integer pageSize, Boolean getCount) {
        Form<SearchForm> searchForm = formFactory.form(SearchForm.class).bindFromRequest(request);
        if (searchForm.hasErrors()) {
            return badRequest(JsonResult.error("Neplatna data vyhledavaciho formulare"));
        }

        SearchForm form = searchForm.get();

        ActivityDetails details = new ActivityDetails();
        details.description = String.format("Export type: %s", form.export_type);
        UserActivityService.recordActivity(request.session(),
            UserActivity.SubmitSearchRequest, details);

        form.projects = retrieveProjectsFromRequest(request);
        User currentUser = SessionUtils.getCurrentUser(request.session());

        try {
            UserActivityService.recordActivity(request.session(), UserActivity.RecordSearch);
            // Excel exportuje výsledek přes jednu stránku: stejná data jako tabulka,
            // jediné omezení je datový strop počtu řádků sešitu (ne práva uživatele).
            int effectivePageSize = pageSize;
            if (SearchController.SearchForm.ExportTypeExcel.equals(form.export_type)) {
                effectivePageSize = currentUser.isMapAdmin() ? EXCEL_EXPORT_PAGE_SIZE_MAPADMIN : EXCEL_EXPORT_PAGE_SIZE;
            }
            boolean forceGetCount = SearchController.SearchForm.ExportTypeExcel.equals(form.export_type);
            PageSearchResults results = searchService.search(currentUser, form, page, effectivePageSize, forceGetCount || getCount);

            if (SearchController.SearchForm.ExportTypeExcel.equals(form.export_type)) {
                return exportResultsAsExcelSheet(results);
            } else {
                return ok(JsonResult.buildSuccess(results));
            }
        } catch (Exception e) {
            logger.error("Error while processing search request:", e);
            return ok(JsonResult.error(e.getMessage()));
        }
    }

    public Result getRecordsWithCommentsCurrentUser(Http.Request request) {
        return getRecordsWithComments(request, null);
    }

    public Result searchRecordEditTimestamps(Http.Request request) {
        Form<SearchForm> searchForm = formFactory.form(SearchForm.class).bindFromRequest(request);
        if (searchForm.hasErrors()) {
            return badRequest(JsonResult.error("Neplatna data vyhledavaciho formulare"));
        }

        SearchForm form = searchForm.get();
        form.projects = retrieveProjectsFromRequest(request);
        User currentUser = SessionUtils.getCurrentUser(request.session());
        if (!currentUser.isMapAdmin() && !UserUtils.isBulkEditor(currentUser)) {
            return forbidden(JsonResult.error("User not authorized to call searchRecordEditTimestamps"));
        }

        try {
            List<RecordIdEditTimestampPair> records = searchService.searchRecordEditTimestamps(currentUser, form);
            if (records.size() > SEARCH_RECORD_EDIT_TIMESTAMPS_MAX_RESULTS) {
                return badRequest(JsonResult.error(String.format(
                    "Too many records for bulk edit (%d). Maximum is %d.",
                    records.size(),
                    SEARCH_RECORD_EDIT_TIMESTAMPS_MAX_RESULTS
                )));
            }

            List<Map<String, Object>> payload = records.stream()
                .map(record -> {
                    Map<String, Object> row = new HashMap<>();
                    row.put("id", record.getRecordId());
                    row.put("edit_timestamp", record.getEditTimestamp() != null ? record.getEditTimestamp().getTime() : null);
                    return row;
                })
                .collect(Collectors.toList());
            return ok(JsonResult.buildSuccess(payload));
        } catch (Exception e) {
            logger.error("Error while processing search record edit timestamps request:", e);
            return ok(JsonResult.error(e.getMessage()));
        }
    }

    /**
     * Agregované kvadranty zastoupené v CELÉM výsledku hledání (bez ohledu na
     * stránkování) – id, kód a centroid kvadrantu pro markery mapového výpisu.
     * Přijímá tentýž multipart payload jako search; export_type se ignoruje
     * (agregace je vždy „prohlížečová") a UserActivity se nezaznamenává – hledání
     * už bylo evidováno při submitu formuláře.
     *
     * Konvence odpovědi: standardní HTTP kódy (docs/gotchas) – úspěch je HTTP 200
     * s čistým JSON polem, chybu nese stavový kód a pole `message` v těle.
     */
    public Result searchQuadrants(Http.Request request) {
        Form<SearchForm> searchForm = formFactory.form(SearchForm.class).bindFromRequest(request);
        if (searchForm.hasErrors()) {
            return badRequest(Json.newObject().put("message", "Neplatna data vyhledavaciho formulare"));
        }

        SearchForm form = searchForm.get();
        form.projects = retrieveProjectsFromRequest(request);
        User currentUser = SessionUtils.getCurrentUser(request.session());

        return ok(Json.toJson(searchService.searchQuadrants(currentUser, form)));
    }

    /**
     * Agregované přehledy výsledku hledání (dashboard) – požadované agregace
     * (pole `aggregates`, comma-separated id widgetů) jako mapa seznamů bucketů
     * label→count. Přijímá tentýž multipart payload jako search; sort i
     * export_type se ignorují, UserActivity se nezaznamenává (hledání už bylo
     * evidováno). Standardní HTTP kódy – úspěch je HTTP 200 s čistým JSON objektem.
     */
    public Result searchAggregates(Http.Request request) {
        Form<SearchForm> searchForm = formFactory.form(SearchForm.class).bindFromRequest(request);
        if (searchForm.hasErrors()) {
            return badRequest(Json.newObject().put("message", "Neplatna data vyhledavaciho formulare"));
        }

        SearchForm form = searchForm.get();
        form.projects = retrieveProjectsFromRequest(request);
        User currentUser = SessionUtils.getCurrentUser(request.session());

        return ok(Json.toJson(searchService.searchAggregates(currentUser, form)));
    }

    public Result getRecordsWithComments(Http.Request request, Long commentsOwnerUserId) {
        User currentUser = SessionUtils.getCurrentUser(request.session());
        User masterAdmin = UserUtils.getMasterAdmin();
        PageSearchResults results = null;
        Long effectiveOwnerUserId = commentsOwnerUserId;
        if (effectiveOwnerUserId == null) {
            effectiveOwnerUserId = currentUser.getId();
        }
        if (currentUser.getId().equals(effectiveOwnerUserId)) {
            results = searchService.getRecordsWithComments(currentUser);
        } else if (masterAdmin.equals(currentUser)) {
            User commentsOwnerUser = User.find().byId(effectiveOwnerUserId);
            results = searchService.getRecordsWithComments(commentsOwnerUser);
        }
        if (results == null) {
            return badRequest(JsonResult.error("User not authorized to view comments"));
        }
        return ok(JsonResult.buildSuccess(results));
    }

    private Integer[] retrieveProjectsFromRequest(Http.Request request) {
        Map<String, String[]> fields = request.body().asFormUrlEncoded();

        if (fields == null) {
            Http.MultipartFormData<play.libs.Files.TemporaryFile> multipart = request.body().asMultipartFormData();
            if (multipart != null) {
                fields = multipart.asFormUrlEncoded();
            }
        }

        if (fields == null) {
            return new Integer[0];
        }

        String[] data = fields.get("project[]");
        if (data == null) {
            data = fields.get("project");
        }
        if (data == null) {
            return new Integer[0];
        }

        List<Integer> result = new ArrayList<>();
        for (String s : data) {
            if (StringUtils.isNotBlank(s))
                result.add(Integer.parseInt(s));
        }
        return result.toArray(new Integer[result.size()]);
    }

    /**
     * Sešit se generuje do dočasného souboru a teprve pak se posílá odpověď:
     * dokud neznáme výsledek, nesmíme tvářit úspěch. Původní async stream z
     * vlákna na pozadí odeslal hlavičku Content-disposition i počty řádků a při
     * jakékoliv chybě do něj už nic nedal – klient dostal 0B soubor a hlavičky
     * tvrdily opak (docs/gotchas.md).
     */
    private Result exportResultsAsExcelSheet(PageSearchResults results) {
        PageSearchResultSerialization.ExportedWorkbook workbook;
        try {
            workbook = PageSearchResultSerialization.writeWorkbook(results.getRows());
        } catch (Exception e) {
            logger.error("Error while generating excel export", e);
            return internalServerError(JsonResult.error("Export do XLSX se nezdařil."));
        }

        int exportedRecords = workbook.exportedRows();
        Integer totalRecords = results.getTotalCount();

        SimpleDateFormat df = new SimpleDateFormat("yyyy-MM-dd");
        String filename = String.format("PladiasExport_%s.xlsx",
            df.format(Calendar.getInstance().getTime()));

        InputStream workbookStream;
        try {
            workbookStream = deletingStream(workbook.file());
        } catch (IOException e) {
            logger.error("Error while reading generated excel export", e);
            FileUtils.deleteQuietly(workbook.file());
            return internalServerError(JsonResult.error("Export do XLSX se nezdařil."));
        }

        Result response = ok(workbookStream)
            .withHeader("Content-disposition", ContentDisposition.attachment(filename))
            .withHeader("X-Excel-Records-Exported", String.valueOf(exportedRecords))
            .as("application/x-download");
        if (totalRecords != null) {
            response = response.withHeader("X-Excel-Total-Records", String.valueOf(totalRecords));
        }
        return response;
    }

    /**
     * Proud dat sešitu, který po zavření (dokončeném i přerušeném přenosu)
     * smaže dočasný soubor, na němž stojí.
     */
    private InputStream deletingStream(File file) throws IOException {
        return new FilterInputStream(new FileInputStream(file)) {
            @Override
            public void close() throws IOException {
                try {
                    super.close();
                } finally {
                    if (!file.delete()) {
                        logger.warn("Could not delete temporary excel export " + file);
                    }
                }
            }
        };
    }


    public static class SearchForm {
        public static final String ExportTypeExcel = "excel";
        public static final String ExportTypeBrowser = "browser";

        @Required
        public String export_type;
        public String taxon_name;
        public Boolean include_subtaxa;
        /**
         * Filtr „hlavní skupina“: id taxonů našeptávaných z vyšších ranků
         * (konfigurace instance {@code atlas.mainGroupTaxonRanks}), středníky
         * oddělený seznam. Na rozdíl od {@code taxon_name} se vždy ořezává na
         * nálezy všech podtaxonů – „včetně podtaxonů“ zde nemá přepínač.
         */
        public String mainGroup;
        public String taxon_name_original;
        public String town;
        public String locality_description;
        public String locality_or_town;

        public Integer license;
        public Integer altitude_min;
        public Integer altitude_max;
        public String quadrant;
        /** Uživatelem nakreslený polygon (WKT, lon lat, SRID 4326) – filtr „je v polygonu". */
        public String polygonWkt;
        public Integer phytochorion; //phytochorion rowId
        public String comment; //taxonomic note
        public String pladias_comment;
        public String finderName;
        public String finderSurname;
        public Integer minYear;
        public Integer maxYear;
        public String source;
        public Integer herbarium;
        public String herbariumText; //currently used only by nonVascular
        public String institution;
        public Integer[] projects;
        public Integer committerId;
        public String validationStatus;
        public String foreignId;
        public String pladiasId;
        public Integer buffer;
        public Integer maxBuffer;
        public String sortBy;
        public String sortOrder;
        /** Dashboard agregace (comma-separated id) – samotné vyhledávání pole ignoruje. */
        public String aggregates;
        @play.data.format.Formats.DateTime(pattern = "yyyy-MM-dd")
        public Date dateFromImported;
        @play.data.format.Formats.DateTime(pattern = "yyyy-MM-dd")
        public Date dateToImported;
        @play.data.format.Formats.DateTime(pattern = "yyyy-MM-dd")
        public Date dateFromLastEdit;
        @play.data.format.Formats.DateTime(pattern = "yyyy-MM-dd")
        public Date dateToLastEdit;
        //only used in SearchService2
        public String no_map_square_or_quadrant;
        public String commented;
        public String unresolvedComment;
        public String historyFlag;
        //only used in non-vascular
        public String substrateText;
        public String substrate1;
        public String substrate2;
        public String chemicalData;
        public String localityExtra;

        /**
         * Příznaky negativního filtrování („hledej záznamy BEZ zadané hodnoty") –
         * pokročilé vyhledávání posílá jako „&lt;klíč filtru&gt;_not=true". Prázdná
         * hodnota = kladné filtrování; vlajka bez hodnoty filtru filtrem není a
         * hasActiveFilter() ji záměrně nevyhodnocuje (ochrana proti vylistování
         * celé tabulky). Negativní větve se uplatní u lokality, lokality nebo
         * obce, nálezce, pramenu, poznámky a původu (projektu).
         */
        public String locality_description_not;
        public String locality_or_town_not;
        public String finderSurname_not;
        public String finderName_not;
        public String source_not;
        public String comment_not;
        public String project_not;

        /**
         * getter/setter k příznakům negace – Play 3 váže formulář přes
         * BeanWrapperImpl (JavaBeans property), tedy přes settry/gettry. Přímé
         * vázání public fieldů běží jen při
         * play.forms.binding.directFieldAccess=true, což tu zapnuté není. Bez
         * accessoru by se hodnota do filtru nikdy nedostala a negace by se
         * chovala jako kladní filtrování.
         */
        public String getLocality_description_not() {
            return locality_description_not;
        }

        public void setLocality_description_not(String locality_description_not) {
            this.locality_description_not = locality_description_not;
        }

        public String getLocality_or_town_not() {
            return locality_or_town_not;
        }

        public void setLocality_or_town_not(String locality_or_town_not) {
            this.locality_or_town_not = locality_or_town_not;
        }

        public String getFinderSurname_not() {
            return finderSurname_not;
        }

        public void setFinderSurname_not(String finderSurname_not) {
            this.finderSurname_not = finderSurname_not;
        }

        public String getFinderName_not() {
            return finderName_not;
        }

        public void setFinderName_not(String finderName_not) {
            this.finderName_not = finderName_not;
        }

        public String getSource_not() {
            return source_not;
        }

        public void setSource_not(String source_not) {
            this.source_not = source_not;
        }

        public String getComment_not() {
            return comment_not;
        }

        public void setComment_not(String comment_not) {
            this.comment_not = comment_not;
        }

        public String getProject_not() {
            return project_not;
        }

        public void setProject_not(String project_not) {
            this.project_not = project_not;
        }

        public String getPladiasId() {
            return pladiasId;
        }

        public void setPladiasId(String pladiasId) {
            this.pladiasId = pladiasId;
        }

        public String getSortBy() {
            return sortBy;
        }

        public void setSortBy(String sortBy) {
            this.sortBy = sortBy;
        }

        public String getSortOrder() {
            return sortOrder;
        }

        public void setSortOrder(String sortOrder) {
            this.sortOrder = sortOrder;
        }

        public String getAggregates() {
            return aggregates;
        }

        public void setAggregates(String aggregates) {
            this.aggregates = aggregates;
        }

        public String getExport_type() {
            return export_type;
        }

        public void setExport_type(String export_type) {
            this.export_type = export_type;
        }

        public String getTaxon_name() {
            return taxon_name;
        }

        public void setTaxon_name(String taxon_name) {
            this.taxon_name = taxon_name;
        }

        public Boolean getInclude_subtaxa() {
            return include_subtaxa == null ? Boolean.FALSE : include_subtaxa;
        }

        public void setInclude_subtaxa(Boolean include_subtaxa) {
            this.include_subtaxa = include_subtaxa == null ? Boolean.FALSE : include_subtaxa;
        }

        public String getTaxon_name_original() {
            return taxon_name_original;
        }

        public void setTaxon_name_original(String taxon_name_original) {
            this.taxon_name_original = taxon_name_original;
        }

        public String getTown() {
            return town;
        }

        public void setTown(String town) {
            this.town = town;
        }

        public String getLocality_description() {
            return locality_description;
        }

        public void setLocality_description(String locality_description) {
            this.locality_description = locality_description;
        }

        public String getLocality_or_town() {
            return locality_or_town;
        }

        public void setLocality_or_town(String locality_or_town) {
            this.locality_or_town = locality_or_town;
        }

        public Integer getAltitude_min() {
            return altitude_min;
        }

        public void setAltitude_min(Integer altitude_min) {
            this.altitude_min = altitude_min;
        }

        public Integer getAltitude_max() {
            return altitude_max;
        }

        public void setAltitude_max(Integer altitude_max) {
            this.altitude_max = altitude_max;
        }

        public String getQuadrant() {
            return quadrant;
        }

        public void setQuadrant(String quadrant) {
            this.quadrant = quadrant;
        }

        public Integer getPhytochorion() {
            return phytochorion;
        }

        public void setPhytochorion(Integer phytochorion) {
            this.phytochorion = phytochorion;
        }

        public String getComment() {
            return comment;
        }

        public void setComment(String comment) {
            this.comment = comment;
        }

        public String getPladias_comment() {
            return pladias_comment;
        }

        public void setPladias_comment(String pladias_comment) {
            this.pladias_comment = pladias_comment;
        }

        public String getFinderName() {
            return finderName;
        }

        public void setFinderName(String finderName) {
            this.finderName = finderName;
        }

        public String getFinderSurname() {
            return finderSurname;
        }

        public void setFinderSurname(String finderSurname) {
            this.finderSurname = finderSurname;
        }

        public Integer getMinYear() {
            return minYear;
        }

        public void setMinYear(Integer minYear) {
            this.minYear = minYear;
        }

        public Integer getMaxYear() {
            return maxYear;
        }

        public void setMaxYear(Integer maxYear) {
            this.maxYear = maxYear;
        }

        public String getSource() {
            return source;
        }

        public void setSource(String source) {
            this.source = source;
        }

        public Integer getHerbarium() {
            return herbarium;
        }

        public void setHerbarium(Integer herbarium) {
            this.herbarium = herbarium;
        }

        public String getHerbariumText() {
            return herbariumText;
        }

        public void setHerbariumText(String herbariumText) {
            this.herbariumText = herbariumText;
        }

        public String getInstitution() {
            return institution;
        }

        public void setInstitution(String institution) {
            this.institution = institution;
        }

        public Integer[] getProjects() {
            return projects;
        }

        public void setProjects(Integer[] projects) {
            this.projects = projects;
        }

        public Integer getCommitterId() {
            return committerId;
        }

        public void setCommitterId(Integer committerId) {
            this.committerId = committerId;
        }

        public String getValidationStatus() {
            return validationStatus;
        }

        public void setValidationStatus(String validationStatus) {
            this.validationStatus = validationStatus;
        }

        public String getForeignId() {
            return this.foreignId;
        }

        public void setForeignId(String foreignId) {
            this.foreignId = foreignId;
        }

        public List<Integer> getPladiasIdValues() {
            if (StringUtils.isBlank(this.pladiasId)) {
                return Collections.emptyList();
            }

            return Arrays.stream(this.pladiasId.split("[;\\r\\n]+"))
                .map(String::trim)
                .filter(StringUtils::isNotBlank)
                .filter(token -> token.chars().allMatch(Character::isDigit))
                .map(Integer::valueOf)
                .collect(Collectors.toList());
        }

        /**
         * Hodnoty filtru taxon (latinské názvy) – vícenásobný výběr pokročilého
         * vyhledávání se posílá jako středníky (případně konce řádků) oddělený
         * seznam; starý formulář posílá jediný název a split vrátí singleton.
         */
        public List<String> getTaxonNameValues() {
            if (StringUtils.isBlank(this.taxon_name)) {
                return Collections.emptyList();
            }

            return Arrays.stream(this.taxon_name.split("[;\\r\\n]+"))
                .map(String::trim)
                .filter(StringUtils::isNotBlank)
                .distinct()
                .collect(Collectors.toList());
        }

        public String getPolygonWkt() {
            return polygonWkt;
        }

        public void setPolygonWkt(String polygonWkt) {
            this.polygonWkt = polygonWkt;
        }

        public String getMainGroup() {
            return mainGroup;
        }

        public void setMainGroup(String mainGroup) {
            this.mainGroup = mainGroup;
        }

        /**
         * Hodnoty filtru „hlavní skupina“ – id taxonů středníky (případně konci
         * řádku) odděleného seznamu; nedecifrovatelné tokeny se zahodí (stejně
         * jako u pladiasId).
         */
        public List<Long> getMainGroupValues() {
            if (StringUtils.isBlank(this.mainGroup)) {
                return Collections.emptyList();
            }

            return Arrays.stream(this.mainGroup.split("[;\\r\\n]+"))
                .map(String::trim)
                .filter(StringUtils::isNotBlank)
                .filter(token -> token.chars().allMatch(Character::isDigit))
                .map(Long::valueOf)
                .distinct()
                .collect(Collectors.toList());
        }

        /**
         * Je aplikovaný nějaký filtr vyhledávání? Ochrana proti přetížení –
         * bez filtru by vyhledávání vylistovalo celou tabulku záznamů, proto
         * PageSearchService vrací prázdný výsledek (záznamy, kvadranty mapy
         * i agregace dashboardu). Řídicí pole filtr nejsou (export_type,
         * sortBy/sortOrder, aggregates, include_subtaxa – jen rozšiřuje volbu
         * taxonu) a committerId = -1 znamená „bez výběru" (parita se starým
         * formulářem, který posílal hidden input s fallbackem -1).
         */
        public boolean hasActiveFilter() {
            return StringUtils.isNotBlank(taxon_name)
                || StringUtils.isNotBlank(taxon_name_original)
                || StringUtils.isNotBlank(town)
                || StringUtils.isNotBlank(locality_description)
                || StringUtils.isNotBlank(locality_or_town)
                || StringUtils.isNotBlank(localityExtra)
                || StringUtils.isNotBlank(quadrant)
                || StringUtils.isNotBlank(polygonWkt)
                || StringUtils.isNotBlank(comment)
                || StringUtils.isNotBlank(pladias_comment)
                || StringUtils.isNotBlank(finderName)
                || StringUtils.isNotBlank(finderSurname)
                || StringUtils.isNotBlank(source)
                || StringUtils.isNotBlank(herbariumText)
                || StringUtils.isNotBlank(institution)
                || StringUtils.isNotBlank(foreignId)
                || StringUtils.isNotBlank(validationStatus)
                || StringUtils.isNotBlank(historyFlag)
                || StringUtils.isNotBlank(no_map_square_or_quadrant)
                || StringUtils.isNotBlank(substrateText)
                || StringUtils.isNotBlank(substrate1)
                || StringUtils.isNotBlank(substrate2)
                || StringUtils.isNotBlank(chemicalData)
                || license != null
                || altitude_min != null
                || altitude_max != null
                || phytochorion != null
                || herbarium != null
                || minYear != null
                || maxYear != null
                || buffer != null
                || maxBuffer != null
                || dateFromImported != null
                || dateToImported != null
                || dateFromLastEdit != null
                || dateToLastEdit != null
                || commented != null
                || unresolvedComment != null
                || (committerId != null && committerId != -1)
                || (projects != null && projects.length > 0)
                || !getMainGroupValues().isEmpty()
                || !getPladiasIdValues().isEmpty();
        }

        public Integer getBuffer() {
            return buffer;
        }

        public void setBuffer(Integer buffer) {
            this.buffer = buffer;
        }

        public Integer getMaxBuffer() {
            return maxBuffer;
        }

        public void setMaxBuffer(Integer maxBuffer) {
            this.maxBuffer = maxBuffer;
        }

        public Date getDateFromImported() {
            return dateFromImported;
        }

        public void setDateFromImported(Date dateFromImported) {
            this.dateFromImported = dateFromImported;
        }

        public Date getDateToImported() {
            return dateToImported;
        }

        public void setDateToImported(Date dateToImported) {
            this.dateToImported = dateToImported;
        }

        public Date getDateFromLastEdit() {
            return dateFromLastEdit;
        }

        public void setDateFromLastEdit(Date dateFromLastEdit) {
            this.dateFromLastEdit = dateFromLastEdit;
        }

        public Date getDateToLastEdit() {
            return dateToLastEdit;
        }

        public void setDateToLastEdit(Date dateToLastEdit) {
            this.dateToLastEdit = dateToLastEdit;
        }

        public String getNo_map_square_or_quadrant() {
            return no_map_square_or_quadrant;
        }

        public void setNo_map_square_or_quadrant(String no_map_square_or_quadrant) {
            this.no_map_square_or_quadrant = no_map_square_or_quadrant;
        }

        public String getCommented() {
            return commented;
        }

        public void setCommented(String commented) {
            this.commented = commented;
        }

        public String getUnresolvedComment() {
            return unresolvedComment;
        }

        public void setUnresolvedComment(String unresolvedComment) {
            this.unresolvedComment = unresolvedComment;
        }

        public String getHistoryFlag() {
            return historyFlag;
        }

        public void setHistoryFlag(String historyFlag) {
            this.historyFlag = historyFlag;
        }

        public String getSubstrateText() {
            return substrateText;
        }

        public void setSubstrateText(String substrateText) {
            this.substrateText = substrateText;
        }

        public String getSubstrate1() {
            return substrate1;
        }

        public void setSubstrate1(String substrate1) {
            this.substrate1 = substrate1;
        }

        public String getSubstrate2() {
            return substrate2;
        }

        public void setSubstrate2(String substrate2) {
            this.substrate2 = substrate2;
        }

        public String getChemicalData() {
            return chemicalData;
        }

        public void setChemicalData(String chemicalData) {
            this.chemicalData = chemicalData;
        }

        public Integer getLicense() {
            return license;
        }

        public void setLicense(Integer license) {
            this.license = license;
        }
    }

}

