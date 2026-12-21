package global;

import utils.ConfigHelper;

public class ServerConstants {
    public static final String Protocol = "https";

    /**
     * Konfigurační klíč s veřejnou doménou instance (např. pladias.ibot.cas.cz, cevs.ibot.cas.cz,
     * dalibor.ibot.cas.cz, dalibor.sk). Používá se pro odkazy v e-mailech (reset hesla,
     * mazání importních dávek apod.) – každá instance/klon aplikace ji má nastavenou ve svém
     * conf souboru (conf/pladias.conf, conf/cevs.conf, …).
     */
    public static final String HostnameKey = "server.hostname";

    /**
     * Konfigurační klíč s krátkým veřejným názvem instance (Pladias, Dalibor, …). Používá se do
     * předmětů a textů e-mailů – ty tedy neobsahují název aplikace natvrdo a klon aplikace
     * (conf/pladias.conf, conf/dalibor.conf, …) stačí nastavit zde.
     */
    public static final String DisplayNameKey = "server.displayName";

    /**
     * Konfigurační klíč s protokolem veřejné URL. Implicitně {@link #Protocol} (https) – direktivu
     * instance nastavují jen tehdy, když veřejná URL nepoužívá https.
     */
    public static final String ProtocolKey = "server.protocol";

    public static final String getHostname() {
        if (ConfigHelper.hasKey(HostnameKey)) {
            return ConfigHelper.getString(HostnameKey);
        }
        // Fallback pro nasazení bez direktivy server.hostname
        return ConfigHelper.isVascular()
            ? "pladias.ibot.cas.cz"
            : "dalibor.ibot.cas.cz";
    }

    /**
     * Název instance pro texty e-mailů. Bez direktivy {@link #DisplayNameKey} se použije doména,
     * aby e-mail nikdy neobsahoval prázdný název.
     */
    public static final String getDisplayName() {
        if (ConfigHelper.hasKey(DisplayNameKey)) {
            return ConfigHelper.getString(DisplayNameKey);
        }
        return getHostname();
    }

    /** Základ veřejné URL instance, tj. {@code <protocol>://<server.hostname>}. */
    public static String baseUrl() {
        String protocol = ConfigHelper.hasKey(ProtocolKey)
            ? ConfigHelper.getString(ProtocolKey)
            : Protocol;
        return baseUrl(protocol, getHostname());
    }

    /** Čistá pomocná funkce bez závislosti na configu – proto také testovatelná. */
    static String baseUrl(String protocol, String hostname) {
        return protocol + "://" + hostname;
    }
}
