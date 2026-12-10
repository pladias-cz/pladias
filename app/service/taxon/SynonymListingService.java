package service.taxon;

import dto.SynonymListingDto;
import io.ebean.DB;
import io.ebean.SqlRow;
import models.Publication;
import models.TaxonSynonym;

import java.util.ArrayList;
import java.util.List;

public class SynonymListingService {

    /**
     * Synonyma jednoho taxonu
     */
    public List<SynonymListingDto> orderedByPublication(long taxonId) {
        String sql = "SELECT syn.id, syn.taxon_id, syn.name_lat, syn.name_html, syn.suffix,"
            + " syn.autocomplete, syn.publication_id"
            + " FROM " + TaxonSynonym.QualifiedName + " syn"
            + " JOIN " + Publication.QualifiedTableName + " pub ON pub.id = syn.publication_id"
            + " WHERE syn.taxon_id = ?"
            + " ORDER BY pub.year DESC NULLS LAST, pub.authors ASC NULLS LAST, syn.name_lat ASC";

        List<SynonymListingDto> listing = new ArrayList<>();
        for (SqlRow row : DB.sqlQuery(sql).setParameter(taxonId).findList()) {
            listing.add(toDto(row));
        }
        return listing;
    }

    private static SynonymListingDto toDto(SqlRow row) {
        SynonymListingDto dto = new SynonymListingDto();
        dto.setId(row.getLong("id"));
        dto.setTaxonId(row.getLong("taxon_id"));
        dto.setName(row.getString("name_lat"));
        dto.setNameHtml(row.getString("name_html"));
        dto.setSuffix(row.getString("suffix"));
        dto.setAutocomplete(Boolean.TRUE.equals(row.getBoolean("autocomplete")));
        dto.setPublication(row.getInteger("publication_id"));
        return dto;
    }
}
