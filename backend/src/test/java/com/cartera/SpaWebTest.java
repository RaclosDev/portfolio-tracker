package com.cartera;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.endsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** La web compilada: rutas de la SPA a index.html, assets con caché larga y 404 de verdad para lo que no existe. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.rate-limiting.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class SpaWebTest {

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @Autowired private MockMvc mvc;

    @Test
    void spaRoutesServeIndexWithoutCache() throws Exception {
        for (String path : new String[] {"/demo", "/login", "/registro", "/cartera/SAN.MC"}) {
            mvc.perform(get(path)).andExpect(status().isOk())
                    .andExpect(content().string(containsString("<title>Cartera</title>")))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"));
        }
        // La raíz la resuelve la página de bienvenida de Spring (un forward a index.html).
        mvc.perform(get("/")).andExpect(status().isOk());
    }

    @Test
    void assetLinksAreServedAsJsonForTheAndroidApp() throws Exception {
        // Sin este fichero, la app de Google Play (TWA) enseña la barra de direcciones de Chrome.
        mvc.perform(get("/.well-known/assetlinks.json")).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, containsString("application/json")))
                .andExpect(content().string(containsString("es.raclos.cartera.twa")));
    }

    @Test
    void onlyTheDemoCanBeFramedByThePortfolio() throws Exception {
        for (String path : new String[] {"/demo", "/demo/cartera/SAN.MC"}) {
            mvc.perform(get(path)).andExpect(status().isOk())
                    .andExpect(header().string("Content-Security-Policy",
                            endsWith("frame-ancestors 'self' https://portfolio.raclos.es")))
                    .andExpect(header().doesNotExist("X-Frame-Options"));
        }
        for (String path : new String[] {"/", "/login", "/demos", "/api/health"}) {
            mvc.perform(get(path)).andExpect(status().isOk())
                    .andExpect(header().string("Content-Security-Policy", endsWith("frame-ancestors 'self'")))
                    .andExpect(header().string("X-Frame-Options", "SAMEORIGIN"));
        }
    }

    @Test
    void theDemoPreloadsItsQuotesAlongWithTheScripts() throws Exception {
        mvc.perform(get("/demo")).andExpect(status().isOk())
                .andExpect(header().string("Link", "</api/public/market/demo/quotes>; rel=preload; as=fetch; crossorigin=anonymous"));
        mvc.perform(get("/login")).andExpect(status().isOk()).andExpect(header().doesNotExist("Link"));
    }

    @Test
    void indexIsNeverAStale304AfterADeploy() throws Exception {
        // Los ficheros del jar llevan todos la fecha de 1980; con Last-Modified, el navegador recibía un 304 y se
        // quedaba con el index.html (y el front) del despliegue anterior.
        for (String path : new String[] {"/", "/index.html", "/demo"}) {
            mvc.perform(get(path).header(HttpHeaders.IF_MODIFIED_SINCE, "Fri, 01 Feb 1980 00:00:00 GMT"))
                    .andExpect(status().isOk())
                    .andExpect(header().doesNotExist(HttpHeaders.LAST_MODIFIED));
        }
    }

    @Test
    void hashedAssetsAreImmutable() throws Exception {
        mvc.perform(get("/assets/app-abc123.js")).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("immutable")));
    }

    @Test
    void missingFilesAndApiAreRealNotFound() throws Exception {
        mvc.perform(get("/assets/no-existe.js")).andExpect(status().isNotFound());
        mvc.perform(get("/favicon-perdido.png")).andExpect(status().isNotFound());
        mvc.perform(get("/api/no-existe")).andExpect(status().isUnauthorized());
    }

    @Test
    void scannerProbesAreNotFoundButSymbolRoutesStillWork() throws Exception {
        // Con la SPA respondían 200 y un escáner creía que existían.
        for (String path : new String[] {"/.env", "/.git/config", "/.aws/credentials", "/v3/api-docs", "/v2/api-docs",
                "/swagger-ui.html", "/swagger-ui/index.html", "/wp-login.php", "/index.php", "/config.yml",
                "/application.properties", "/backup.sql", "/server.key", "/.well-known/no-existe"}) {
            mvc.perform(get(path)).andExpect(status().isNotFound());
        }
        // Los sufijos de bolsa no son extensiones: siguen siendo rutas de la SPA.
        for (String path : new String[] {"/cartera/SAN.MC", "/demo/cartera/VUSA.L", "/valor/BRK.B", "/valor/0P0000X.F"}) {
            mvc.perform(get(path)).andExpect(status().isOk())
                    .andExpect(content().string(containsString("<title>Cartera</title>")));
        }
    }

    @Test
    void precompressedFilesAreServedWhenTheBrowserAcceptsThem() throws Exception {
        mvc.perform(get("/assets/app-abc123.js").header(HttpHeaders.ACCEPT_ENCODING, "gzip, deflate, br, zstd"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_ENCODING, "br"))
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, containsString("javascript")))
                .andExpect(header().string(HttpHeaders.VARY, containsString("Accept-Encoding")))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("immutable")))
                .andExpect(content().string("brotli-de-prueba"));
        mvc.perform(get("/assets/app-abc123.js").header(HttpHeaders.ACCEPT_ENCODING, "gzip, deflate"))
                .andExpect(header().string(HttpHeaders.CONTENT_ENCODING, "gzip"))
                .andExpect(content().string("gzip-de-prueba"));
        mvc.perform(get("/assets/app-abc123.js"))
                .andExpect(header().doesNotExist(HttpHeaders.CONTENT_ENCODING))
                .andExpect(content().string(containsString("console.log(1)")));
    }

    @Test
    void contentLanguageIsSpanishWhateverTheBrowserAsks() throws Exception {
        // La portada (la página de bienvenida de Spring, que pasa por una vista) decía en-US, el idioma de la JVM, a
        // quien no mandaba Accept-Language, y el del navegador a los demás.
        for (String lang : new String[] {null, "en-US,en;q=0.9", "es-ES"}) {
            var request = get("/");
            if (lang != null) request.header(HttpHeaders.ACCEPT_LANGUAGE, lang);
            mvc.perform(request).andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CONTENT_LANGUAGE, "es-ES"));
        }
    }

    @Test
    void securityTxtAndRobotsAreRealFiles() throws Exception {
        mvc.perform(get("/.well-known/security.txt")).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, containsString("text/plain")))
                .andExpect(content().string(containsString("Contact: ")));
        mvc.perform(get("/robots.txt")).andExpect(status().isOk())
                .andExpect(content().string(containsString("User-agent: *")));
    }
}
