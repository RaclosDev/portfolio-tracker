package com.cartera.config;

import com.yubico.webauthn.CredentialRepository;
import com.yubico.webauthn.RelyingParty;
import com.yubico.webauthn.data.PublicKeyCredentialParameters;
import com.yubico.webauthn.data.RelyingPartyIdentity;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Llaves de acceso (WebAuthn). Una llave queda ligada al dominio de la web ({@code app.webauthn.rp-id}, por defecto
 * el de {@code app.public-url}) y solo se acepta desde los orígenes de {@code app.webauthn.origins} (por defecto,
 * {@code app.public-url}). En local: {@code PUBLIC_URL=http://localhost:5173}, que deja el dominio en localhost.
 */
@Configuration
public class PasskeyConfig {

    @Bean
    public RelyingParty relyingParty(
            CredentialRepository credentialRepository,
            @Value("${app.public-url:http://localhost:5173}") String publicUrl,
            @Value("${app.webauthn.rp-id:}") String rpId,
            @Value("${app.webauthn.origins:}") String origins) {
        return RelyingParty.builder()
                .identity(RelyingPartyIdentity.builder().id(rpId(rpId, publicUrl)).name("Portfolio Tracker").build())
                .credentialRepository(credentialRepository)
                // Los que usan iPhone, Android, Windows Hello y las llaves físicas.
                .preferredPubkeyParams(List.of(PublicKeyCredentialParameters.ES256,
                        PublicKeyCredentialParameters.EdDSA, PublicKeyCredentialParameters.RS256))
                .origins(origins(origins, publicUrl))
                .build();
    }

    static String rpId(String configured, String publicUrl) {
        if (configured != null && !configured.isBlank()) return configured.trim();
        String host = URI.create(publicUrl.trim()).getHost();
        if (host == null) throw new IllegalStateException("app.public-url no es una URL: " + publicUrl);
        return host;
    }

    static Set<String> origins(String configured, String publicUrl) {
        String list = configured == null || configured.isBlank() ? publicUrl : configured;
        return Arrays.stream(list.split(","))
                .map(String::trim)
                .map(origin -> origin.endsWith("/") ? origin.substring(0, origin.length() - 1) : origin)
                .filter(origin -> !origin.isEmpty())
                .collect(Collectors.toSet());
    }
}
