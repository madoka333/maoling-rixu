package io.github.madoka333.maolingrixu;

import java.security.GeneralSecurityException;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;

public final class CredentialEnvelopeTest {
    private static int passed;
    private interface Check { void run() throws Exception; }

    private static void expect(boolean condition) {
        if (!condition) throw new AssertionError("Unexpected credential result");
        passed++;
    }

    private static void reject(Check check) throws Exception {
        try { check.run(); }
        catch (GeneralSecurityException | IllegalArgumentException expected) { passed++; return; }
        throw new AssertionError("Invalid input was accepted");
    }

    public static void main(String[] args) throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance("AES");
        generator.init(256);
        SecretKey key = generator.generateKey();
        String address = "https://service.invalid/v1/chat/completions";
        String token = "example";
        String a = CredentialEnvelope.seal(key, address, token);
        String b = CredentialEnvelope.seal(key, address, token);
        expect(!a.equals(b));
        expect(a.startsWith("rxk1:"));
        expect(token.equals(CredentialEnvelope.open(key, address, a)));
        expect(token.equals(CredentialEnvelope.open(key, address, b)));
        String tampered = a.substring(0, 22) + (a.charAt(22) == 'x' ? 'y' : 'x') + a.substring(23);
        reject(() -> CredentialEnvelope.open(key, address, tampered));
        reject(() -> CredentialEnvelope.open(key, address, a.substring(0, 11)));
        reject(() -> CredentialEnvelope.open(generator.generateKey(), address, a));
        reject(() -> CredentialEnvelope.open(key, address.replace("service", "other"), a));
        reject(() -> CredentialEnvelope.open(key, address.replace("/v1/", "/v2/"), a));
        reject(() -> CredentialEnvelope.seal(key, address.replace("https", "http"), token));
        reject(() -> CredentialEnvelope.seal(key, address + "?example", token));
        reject(() -> CredentialEnvelope.seal(key, address, token + "\n"));
        String maximum = new String(new char[4096]).replace('\0', 'a');
        expect(maximum.equals(CredentialEnvelope.open(key, address, CredentialEnvelope.seal(key, address, maximum))));
        reject(() -> CredentialEnvelope.seal(key, address, maximum + "1"));
        System.out.println("PASS " + passed + " credential checks on host JVM");
    }
}
