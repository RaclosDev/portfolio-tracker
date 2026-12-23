package com.cartera;

import com.cartera.repository.CompanyLogoRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * El logo (un SVG que viene de fuera) sale con su propia CSP, sin scripts y en «sandbox», y la global de la
 * aplicación no la pisa. Con toda la cadena de seguridad, que es quien pone las cabeceras globales.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.rate-limiting.enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class LogoHeadersWebTest {

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @Autowired private MockMvc mvc;
    @Autowired private CompanyLogoRepository logos;

    @Test
    void theLogoCarriesItsOwnStricterPolicy() throws Exception {
        // Ya guardado y recién comprobado: se sirve desde la base de datos, sin salir a la fuente.
        logos.save("ES0113900J37", new CompanyLogoRepository.Row("<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
                "https://ejemplo.test/logo.svg", System.currentTimeMillis()));

        mvc.perform(get("/api/public/logo/ES0113900J37")).andExpect(status().isOk())
                .andExpect(header().string("Content-Type", containsString("image/svg+xml")))
                .andExpect(content().string(containsString("<svg")))
                .andExpect(header().stringValues("Content-Security-Policy",
                        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"));

        // El resto de la aplicación sigue con la suya.
        mvc.perform(get("/login")).andExpect(status().isOk())
                .andExpect(header().string("Content-Security-Policy", containsString("script-src 'self'")));
    }

    @Test
    void severalLogosComeInOneAnswer() throws Exception {
        long now = System.currentTimeMillis();
        logos.save("US0378331005", new CompanyLogoRepository.Row("<svg>a</svg>", "https://ejemplo.test/a.svg", now));
        logos.save("US5949181045", new CompanyLogoRepository.Row(null, null, now));
        mvc.perform(get("/api/public/logos?isin=US0378331005,US5949181045,US67066G1040,nada")).andExpect(status().isOk())
                .andExpect(content().json("{\"US0378331005\":\"<svg>a</svg>\",\"US5949181045\":null}", org.springframework.test.json.JsonCompareMode.STRICT));
        mvc.perform(get("/api/public/logos?isin=" + "US0378331005,".repeat(61))).andExpect(status().isBadRequest());
    }

    @Test
    void theRecentLogosAreReadTogetherWithoutTheHugeOnes() {
        long now = System.currentTimeMillis();
        logos.save("ES0144580Y14", new CompanyLogoRepository.Row("<svg/>", "https://ejemplo.test/a.svg", now + 1_000));
        logos.save("ES0113211835", new CompanyLogoRepository.Row("<svg>" + "x".repeat(200) + "</svg>", "https://ejemplo.test/b.svg", now + 2_000));
        logos.save("ES0178430E18", new CompanyLogoRepository.Row(null, null, now + 3_000));
        assertThat(logos.findRecent(1, 100)).containsOnlyKeys("ES0144580Y14")
                .hasEntrySatisfying("ES0144580Y14", r -> assertThat(r.svg()).isEqualTo("<svg/>"));
    }
}
