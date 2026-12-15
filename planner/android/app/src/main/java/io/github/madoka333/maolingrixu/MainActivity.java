package io.github.madoka333.maolingrixu;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/**
 * The only Activity. The app's UI is a packaged local document inside a locked-down
 * WebView; AiBridge is the only native surface exposed to it.
 */
public final class MainActivity extends Activity {
    private static final String APP_URL = "file:///android_asset/www/index.html";
    private WebView webView;
    private AiBridge aiBridge;
    private ValueCallback<Uri[]> fileChooserCallback;
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private boolean documentReady;
    private String pendingLifeRoute, pendingLifeId;
    private org.json.JSONObject pendingReminder;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        setSystemBars();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor(isNight() ? "#121520" : "#F5FAF9"));
        configureWebView(webView);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (APP_URL.equals(url) || url.startsWith(APP_URL + "#") || url.startsWith(APP_URL + "?")) {
                    documentReady = true;
                    dispatchReminderOpen();
                    dispatchLifeOpen();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigation(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(Uri.parse(url));
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                return false;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileChooserCallback != null) {
                    fileChooserCallback.onReceiveValue(null);
                }
                fileChooserCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (Exception e) {
                    fileChooserCallback = null;
                    Toast.makeText(MainActivity.this, NativeText.get(MainActivity.this, "没有可打开文件选择器的应用"), Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        aiBridge = new AiBridge(this, webView);
        webView.addJavascriptInterface(aiBridge, "RixuNative");
        setContentView(webView);
        captureReminder(getIntent());
        captureLife(getIntent());
        PlanReminders.restore(this);
        LifeSurfaces.restore(this);
        webView.loadUrl(APP_URL);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureReminder(intent);
        captureLife(intent);
        dispatchReminderOpen();
        dispatchLifeOpen();
    }

    private void captureReminder(Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra("reminderId"), date = intent.getStringExtra("reminderDate");
        String start = intent.getStringExtra("reminderStart"), key = intent.getStringExtra("reminderKey");
        if (id == null || date == null || start == null || !id.matches("pl_[A-Za-z0-9_-]{1,96}")
            || !date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || !start.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
            || !(id + "/" + date + "/" + start).equals(key)) return;
        try { pendingReminder = new org.json.JSONObject().put("id", id).put("date", date).put("start", start).put("key", key); }
        catch (Exception ignored) { /* Fixed JSON types only. */ }
    }

    private void captureLife(Intent intent) {
        if (intent == null) return;
        String route = intent.getStringExtra("lifeRoute"), id = intent.getStringExtra("lifeId");
        if (!("rewards".equals(route) || "routines".equals(route)) || id != null && !id.isEmpty() && !LifeSurfaces.id(id)) return;
        pendingLifeRoute = route; pendingLifeId = id == null ? "" : id;
    }
    private void dispatchLifeOpen() {
        if (!documentReady || webView == null || pendingLifeRoute == null) return;
        try {
            String detail = new org.json.JSONObject().put("route", pendingLifeRoute).put("id", pendingLifeId).toString();
            webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('maolingrixu:life-open',{detail:" + detail + "}));", null);
        } catch (Exception ignored) { }
        pendingLifeRoute = null; pendingLifeId = null;
    }

    private void dispatchReminderOpen() {
        if (!documentReady || webView == null || pendingReminder == null) return;
        String detail = pendingReminder.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
        pendingReminder = null;
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('maolingrixu:reminder-open',{detail:" + detail + "}));", null);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != ReminderBridge.PERMISSION_REQUEST || webView == null) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
        if (granted) PlanReminders.restore(this);
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('maolingrixu:reminder-permission',{detail:{granted:"
            + granted + ",enabled:" + PlanReminders.enabled(this) + "}}));", null);
    }

    private void configureWebView(WebView view) {
        WebSettings settings = view.getSettings();
        // Only the packaged UI may execute scripts. The document CSP blocks frames,
        // form submissions and remote scripts. Navigation to external pages leaves this WebView.
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false); // file:///android_asset/ remains available.
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setDefaultTextEncodingName("utf-8");
        settings.setSafeBrowsingEnabled(true);
    }

    private boolean handleNavigation(Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme();
        if ("file".equals(scheme)) {
            // Only the packaged app document may use this bridge-bearing WebView.
            String value = uri.toString();
            return !(value.equals(APP_URL) || value.startsWith(APP_URL + "#") || value.startsWith(APP_URL + "?"));
        }
        if ("http".equals(scheme) || "https".equals(scheme)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
                Toast.makeText(this, NativeText.get(MainActivity.this, "没有可打开这个链接的应用"), Toast.LENGTH_SHORT).show();
            }
            return true;
        }
        return true;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == BackupDocuments.REQUEST_CODE) {
            if (aiBridge != null) aiBridge.onBackupResult(resultCode, data);
            return;
        }
        if (requestCode == FILE_CHOOSER_REQUEST) {
            if (fileChooserCallback != null) {
                fileChooserCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                fileChooserCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
            "(function(){try{return !!(window.RixuBridge&&window.RixuBridge.back&&window.RixuBridge.back());}catch(e){return false;}})()",
            value -> {
                if (!"true".equals(value)) finish();
            });
    }

    @Override
    protected void onStart() {
        super.onStart();
        PlanReminders.setForeground(true);
        LifeSurfaces.foreground = true;
    }

    @Override
    protected void onStop() {
        PlanReminders.setForeground(false);
        LifeSurfaces.foreground = false;
        super.onStop();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        fileChooserCallback = null;
        if (webView != null) {
            webView.removeJavascriptInterface("RixuNative");
            if (aiBridge != null) aiBridge.close();
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private boolean isNight() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    private void setSystemBars() {
        int ground = Color.parseColor(isNight() ? "#121520" : "#F5FAF9");
        getWindow().setStatusBarColor(ground);
        getWindow().setNavigationBarColor(ground);
        View decor = getWindow().getDecorView();
        int flags = decor.getSystemUiVisibility();
        int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        decor.setSystemUiVisibility(isNight() ? flags & ~lightFlags : flags | lightFlags);
    }
}
