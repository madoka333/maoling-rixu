# Native widget presentation checks

`WidgetContentTest.java` checks native display selection, percentage/point formatting, cycling, empty/disabled states and occurrence boundaries without an Android device. It never writes app data.

Use a JDK and JSON-java 20240303 as the host substitute for Android's `org.json`:

- Artifact: https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar
- SHA-256: `3cf6cd6892e32e2b4c1c39e0f52f5248a2f5b37646fdfbb79a66b46b618414ed`
- The JAR is used only for tests; it is not packaged in the application.

```powershell
./tests/native/run-widget-tests.ps1 -JsonJar /absolute/path/json-20240303.jar
```

These checks do not replace rendering and interaction tests in an actual launcher.

## Credential envelope

With a JDK on Windows, run `./tests/native/run-credential-tests.ps1`. These offline tests exercise AES-GCM round trips, unique nonces, exact endpoint binding, size limits, and rejection of modified or truncated data. They use temporary keys on the host JVM. On Android, separately verify saving a test credential, restarting, changing the address and clearing it with the real Keystore provider.
