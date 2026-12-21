package controllers.taxon;

import controllers.ControllerBase;
import controllers.security.Authorized;
import dto.TaxonDto;
import models.*;
import models.Record;
import platform.ProjectConstants;
import play.i18n.Messages;
import play.mvc.Http;
import play.mvc.Result;
import play.mvc.Security;
import service.taxon.ITaxonService;
import service.taxon.SynonymListingService;
import service.taxon.SynonymPublicationService;
import service.taxon.TaxonSearchService;
import utils.JsonResult;
import utils.SessionUtils;
import utils.TaxonUtils;

import javax.inject.Inject;
import java.util.Collections;
import java.util.List;

@Security.Authenticated(Authorized.class)
public class TaxonController extends ControllerBase {

    public static final Integer MIN_PREFIX_LENGHT = 2;
    @Inject
    private ITaxonService taxonService;

    private final SynonymListingService synonymListingService = new SynonymListingService();
    private final SynonymPublicationService synonymPublicationService = new SynonymPublicationService();

    protected boolean validPrefix(String prefix) {
        return prefix != null && prefix.length() >= MIN_PREFIX_LENGHT;
    }

    public Result getTaxon(long id) {
        TaxonDto taxon = TaxonSearchService.getTaxonDto(id);
        if (taxon == null) {
            return notFound(JsonResult.error("Taxon not found"));
        }
        return ok(JsonResult.buildSuccess(taxon));
    }

    public Result getParents(long id) {
        Taxon taxon = TaxonSearchService.getTaxon(id);
        if (taxon == null) {
            return notFound(JsonResult.error("Taxon not found"));
        }
        return ok(JsonResult.buildSuccess(TaxonSearchService.getParents(taxon)));
    }

    public Result getSynonyms(long id) {
        Taxon taxon = TaxonSearchService.getTaxon(id);
        if (taxon == null) {
            return notFound(JsonResult.error("Taxon not found"));
        }

        List synonyms = synonymListingService.orderedByPublication(taxon.getId());

        return ok(JsonResult.buildSuccess(synonyms));
    }

    public Result getPublications() {

        return ok(JsonResult.buildSuccess(synonymPublicationService.orderedOptions()));
    }

    public Result getDirectChildren(long id) {
        Taxon taxon = TaxonSearchService.getTaxon(id);
        if (taxon == null) {
            return notFound(JsonResult.error("Taxon not found"));
        }
        return ok(JsonResult.buildSuccess(TaxonSearchService.getFirstChildren(taxon)));
    }

    public Result getPossibleParents(long id, String prefix) {
        if (!validPrefix(prefix)) {
            return ok(JsonResult.buildSuccess(Collections.emptyList()));
        }

        Taxon taxon = TaxonSearchService.getTaxon(id);
        if (taxon == null) {
            return notFound(JsonResult.error("Taxon not found"));
        }
        return ok(JsonResult.buildSuccess(TaxonSearchService.getPotentialNewParents(taxon, prefix, taxonService)));
    }

    public Result getAll(String prefix) {
        if (!validPrefix(prefix)) {
            return ok(JsonResult.buildSuccess(Collections.emptyList()));
        }
        return ok(JsonResult.buildSuccess(TaxonSearchService.getAllTaxonsDtoWithPrefix(prefix)));

    }

    public Result getImportable(String prefix) {
        if (!validPrefix(prefix)) {
            return ok(JsonResult.buildSuccess(Collections.emptyList()));
        }
        return ok(JsonResult.buildSuccess(TaxonSearchService.getImportableTaxonsDto(prefix)));

    }

    /**
     * Našeptávač filtru „hlavní skupina“ – taxony ranků vyjmenovaných v conf
     * instance ({@code atlas.mainGroupTaxonRanks}), tj. ranky nad polem taxon.
     */
    public Result getMainGroups(String prefix) {
        if (!validPrefix(prefix)) {
            return ok(JsonResult.buildSuccess(Collections.emptyList()));
        }
        return ok(JsonResult.buildSuccess(TaxonSearchService.getMainGroupTaxonsDto(
            prefix, configService.getIntList(ProjectConstants.MainGroupTaxonRanksKey))));
    }

    public Result getAllForRecordEdit(Http.Request request, Long recordId) {
        Messages messages = getMessages(request);

        User currentUser = SessionUtils.getCurrentUser(request.session());
        models.Record record = Record.find().byId((long) recordId);
        if (record == null) {
            return notFound(messages.at("RecordEditController.invalidRecordId"));
        }

        return currentUser.isMapAdmin()
            ? ok(JsonResult.buildSuccess(TaxonSearchService.getAllImportableTaxonsDto()))
            : ok(JsonResult.buildSuccess(TaxonSearchService.getEditableFamiliaMembersDto(record.getTaxon())));

    }

    public Result getStatistics(long id) {
        Taxon taxon = TaxonSearchService.getTaxon(id);
        if (taxon == null) {
            return notFound(JsonResult.error("Taxon not found"));
        }
        return ok(JsonResult.buildSuccess(taxon.getStatistics()));
    }

    public Result getTraitCount(long id) {
        Taxon taxon = TaxonSearchService.getTaxon(id);
        if (taxon == null) {
            return notFound(JsonResult.error("Taxon not found"));
        }
        return ok(JsonResult.buildSuccess(TaxonUtils.getTraitCountForTaxon(taxon.getId())));
    }

}
