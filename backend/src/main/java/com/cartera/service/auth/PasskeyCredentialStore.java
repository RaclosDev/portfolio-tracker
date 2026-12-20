package com.cartera.service.auth;

import com.cartera.model.Passkey;
import com.cartera.repository.PasskeyRepository;
import com.cartera.repository.UserRepository;
import com.yubico.webauthn.CredentialRepository;
import com.yubico.webauthn.RegisteredCredential;
import com.yubico.webauthn.data.ByteArray;
import com.yubico.webauthn.data.PublicKeyCredentialDescriptor;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/** Acceso de la librería WebAuthn a las llaves guardadas. El «username» de WebAuthn es el correo de la cuenta. */
@Component
@RequiredArgsConstructor
public class PasskeyCredentialStore implements CredentialRepository {

    private final PasskeyRepository passkeys;
    private final UserRepository users;

    @Override
    public Set<PublicKeyCredentialDescriptor> getCredentialIdsForUsername(String email) {
        return users.findByEmail(email)
                .map(user -> passkeys.findCredentialIdsByUserId(user.getId()).stream()
                        .map(id -> PublicKeyCredentialDescriptor.builder().id(new ByteArray(id)).build())
                        .collect(Collectors.toSet()))
                .orElse(Set.of());
    }

    @Override
    public Optional<ByteArray> getUserHandleForUsername(String email) {
        return users.findByEmail(email)
                .flatMap(user -> passkeys.findFirstByUserId(user.getId()))
                .map(passkey -> new ByteArray(passkey.getUserHandle()));
    }

    @Override
    public Optional<String> getUsernameForUserHandle(ByteArray userHandle) {
        return passkeys.findFirstByUserHandle(userHandle.getBytes())
                .flatMap(passkey -> users.findById(passkey.getUserId()))
                .map(user -> user.getEmail());
    }

    @Override
    public Optional<RegisteredCredential> lookup(ByteArray credentialId, ByteArray userHandle) {
        return passkeys.findByCredentialId(credentialId.getBytes())
                .filter(passkey -> Arrays.equals(passkey.getUserHandle(), userHandle.getBytes()))
                .map(PasskeyCredentialStore::toRegistered);
    }

    @Override
    public Set<RegisteredCredential> lookupAll(ByteArray credentialId) {
        return passkeys.findByCredentialId(credentialId.getBytes())
                .map(PasskeyCredentialStore::toRegistered)
                .map(Set::of)
                .orElse(Set.of());
    }

    private static RegisteredCredential toRegistered(Passkey passkey) {
        return RegisteredCredential.builder()
                .credentialId(new ByteArray(passkey.getCredentialId()))
                .userHandle(new ByteArray(passkey.getUserHandle()))
                .publicKeyCose(new ByteArray(passkey.getPublicKeyCose()))
                .signatureCount(passkey.getSignatureCount())
                .build();
    }
}
