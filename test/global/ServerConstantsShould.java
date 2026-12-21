package global;

import org.junit.Assert;
import org.junit.Test;

/**
 * Testy sestavování veřejné URL instance, ze které se počítají odkazy v e-mailech
 * (uvítací e-mail {@code UserController.newUserAddedWelcomeMessage}, reset hesla
 * {@code PasswordResetService}). Testuje se čistá pomocná funkce {@code baseUrl(protocol, hostname)}
 * – direktivy {@code server.hostname}/{@code server.displayName} se čtou staticky z
 * {@code ConfigFactory.load()}, což unit test bez Play harnessu nedokáže přenastavit.
 */
public class ServerConstantsShould {

    @Test
    public void buildsBaseUrlFromProtocolAndHostname() {
        Assert.assertEquals("https://pladias.ibot.cas.cz", ServerConstants.baseUrl("https", "pladias.ibot.cas.cz"));
        Assert.assertEquals("https://dalibor.sk", ServerConstants.baseUrl("https", "dalibor.sk"));
    }

    @Test
    public void allowsNonDefaultProtocol() {
        // instance veřejně dostupná bez https si nastaví server.protocol
        Assert.assertEquals("http://localhost:9444", ServerConstants.baseUrl("http", "localhost:9444"));
    }

    @Test
    public void producesBaseUrlWithoutTrailingSlash() {
        // hostname se píše do confu bez schématu a bez lomítek, aby šlo rovnou přiklepit cestu
        String baseUrl = ServerConstants.baseUrl("https", "dalibor.ibot.cas.cz");

        Assert.assertFalse(baseUrl.endsWith("/"));
        Assert.assertEquals("https://dalibor.ibot.cas.cz/login", baseUrl + "/login");
    }
}
