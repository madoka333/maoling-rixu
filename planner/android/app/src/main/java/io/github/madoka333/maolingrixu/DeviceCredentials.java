package io.github.madoka333.maolingrixu;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

/** Decryption stays in the native HTTP client. The WebView can only request encryption. */
final class DeviceCredentials {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String ALIAS = "maolingrixu.provider.v1";

    private DeviceCredentials() {}

    private static synchronized SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) throw new GeneralSecurityException();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    static String protect(String address, String token) throws Exception {
        return CredentialEnvelope.seal(key(true), address, token);
    }

    static String bearer(String address, String envelope) throws Exception {
        return "Bearer " + CredentialEnvelope.open(key(false), address, envelope);
    }
}
