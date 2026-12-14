package io.github.madoka333.maolingrixu;

import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Authenticated, versioned ciphertext for one exact chat endpoint. No key material is logged. */
final class CredentialEnvelope {
    private static final String PREFIX = "rxk1:";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int NONCE_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int MAX_SECRET_BYTES = 4096;

    private CredentialEnvelope() {}

    static URL endpoint(String address) throws Exception {
        if (address == null || address.length() > 2048 || address.indexOf('\\') >= 0
                || address.chars().anyMatch(Character::isWhitespace)) throw new IllegalArgumentException();
        URL url = URI.create(address).toURL();
        if (!"https".equals(url.getProtocol()) || url.getHost().isEmpty() || url.getUserInfo() != null
                || url.getQuery() != null || url.getRef() != null) throw new IllegalArgumentException();
        return url;
    }

    private static byte[] associatedData(String address) throws Exception {
        endpoint(address);
        return (PREFIX + address).getBytes(StandardCharsets.UTF_8);
    }

    static String seal(SecretKey key, String address, String token) throws Exception {
        if (token == null || token.isEmpty() || token.length() > MAX_SECRET_BYTES
                || token.contains("\r") || token.contains("\n")) throw new IllegalArgumentException();
        byte[] input = token.getBytes(StandardCharsets.UTF_8);
        try {
            if (input.length > MAX_SECRET_BYTES) throw new IllegalArgumentException();
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            // Let the provider generate a fresh nonce, including on Android Keystore.
            cipher.init(Cipher.ENCRYPT_MODE, key);
            cipher.updateAAD(associatedData(address));
            byte[] nonce = cipher.getIV();
            if (nonce.length != NONCE_BYTES) throw new GeneralSecurityException();
            byte[] encrypted = cipher.doFinal(input);
            byte[] envelope = Arrays.copyOf(nonce, nonce.length + encrypted.length);
            System.arraycopy(encrypted, 0, envelope, nonce.length, encrypted.length);
            return PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(envelope);
        } finally { Arrays.fill(input, (byte) 0); }
    }

    static String open(SecretKey key, String address, String value) throws Exception {
        if (value == null || !value.startsWith(PREFIX) || value.length() > 5600)
            throw new IllegalArgumentException();
        byte[] envelope = Base64.getUrlDecoder().decode(value.substring(PREFIX.length()));
        if (envelope.length <= NONCE_BYTES + TAG_BITS / 8
                || envelope.length > NONCE_BYTES + TAG_BITS / 8 + MAX_SECRET_BYTES)
            throw new IllegalArgumentException();
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, envelope, 0, NONCE_BYTES));
        cipher.updateAAD(associatedData(address));
        byte[] input = cipher.doFinal(envelope, NONCE_BYTES, envelope.length - NONCE_BYTES);
        try { return new String(input, StandardCharsets.UTF_8); }
        finally { Arrays.fill(input, (byte) 0); }
    }
}
