package platform;

public class ProjectConstants {

    public static final String MasterAdminKey = "user.MasterAdmin";
    public static final String MapDesignersKey = "user.MapDesigners";
    public static final String TaxonAdminKey = "user.TaxonManager";
    public static final String TaxonRanksManagerKey = "user.TaxonRanksManager";
    public static final String HerbariumsManagerKey = "user.HerbariumsManager";
    public static final String FindersManagerKey = "user.FindersManager";

    public static final String TraitMasterAdminKey = "user.TraitMasterAdmin";
    public static final String BulkEditsUserKey = "user.BulkImporter";
    public static final String TraitUserAdmin = "user.TraitUserAdmin";
    public static final String MapUserAdmin = "user.MapUserAdmin";
    public static final String FlorabaseCommentsKey = "user.Florabase";
    public static final String AsyncImportersEmail = "user.AsyncImporters";

    public static final String LicenseDefaultId = "license.default";
    public static final String LicenseCreativeCommonsIds = "license.creative-commons-ids";

    public static final String CzechLang = "cs";

    public static final String DefaultLang = "cs";

    public static final boolean UseHttps = true;

    //    rozlišování cévnaté(Kaplan)/bezcévné(Man)
    public static final String AppTaxonGroup = "taxonGroup";

    public static final String Vascular = "vascular";
    public static final String Nonvascular = "nonvascular";

    public static final String DistrictBufferMetersKey = "districtBufferMeters";
    public static final String CheckMinAltitudeKey = "check.minAltitude";
    public static final String CheckMaxAltitudeKey = "check.maxAltitude";

    public static final String AllTaxaForRevisorKey = "allTaxaForRevisor";

    public static final String hasAtlasModuleKey = "hasAtlasModule";
    public static final String hasTraitModuleKey = "hasTraitModule";
    public static final String hasBiblioModuleKey = "hasBiblioModule";

    // Projekty s výjimečným chováním v atlasovém modulu (ID dle DB dané instance)
    public static final String ExcerptionProjectIdsKey = "atlas.excerptionProjectIds";
    public static final String NdopProjectIdsKey = "atlas.ndopProjectIds";
    /**
     * Projekty, kde mohou externí (originální) ID záznamu editovat i běžní editoři
     * (právo na běžná pole). MapAdmin edituje externí ID v libovolném projektu.
     */
    public static final String ExternalIdEditableProjectIdsKey = "atlas.externalIdEditableProjectIds";

    // Externí zdroje záznamů mapového detailu dostupné v instanci
    // (schéma gbif v DB dané instance nemusí existovat)
    public static final String ExternalRecordSourcesKey = "atlas.externalRecordSources";

    /**
     * Ranky taxonů našeptávaných ve filtru „hlavní skupina“ (id z public.taxon_ranks).
     * Instance bez vyjmenovaného ranku filtr fakticky nemá – našeptávač nic nenabídne.
     */
    public static final String MainGroupTaxonRanksKey = "atlas.mainGroupTaxonRanks";
}
