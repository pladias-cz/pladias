package service.taxon;

import dto.selectItems.SynonymPublicationOptionDto;
import io.ebean.DB;
import io.ebean.SqlRow;
import models.Publication;

import java.util.ArrayList;
import java.util.List;

public class SynonymPublicationService {

    /** Číselník publikací pro výběr u synonym: rok klesavě, autoři vzestupně, prázdné na konec. */
    public List<SynonymPublicationOptionDto> orderedOptions() {
        String sql = "SELECT id, abbrev, title"
            + " FROM " + Publication.QualifiedTableName
            + " ORDER BY year DESC NULLS LAST, authors ASC NULLS LAST";

        List<SynonymPublicationOptionDto> options = new ArrayList<>();
        for (SqlRow row : DB.sqlQuery(sql).findList()) {
            options.add(new SynonymPublicationOptionDto(
                row.getLong("id"),
                row.getString("abbrev"),
                row.getString("title")));
        }
        return options;
    }
}
