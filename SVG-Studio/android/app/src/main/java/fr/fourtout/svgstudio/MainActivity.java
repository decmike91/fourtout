package fr.fourtout.svgstudio;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.provider.OpenableColumns;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * SVG Studio : l'application entière (éditeur SVG en HTML + JavaScript) est dans
 * assets/index.html. Cette activité l'affiche dans une WebView et fournit l'ouverture et
 * l'enregistrement de fichiers via le sélecteur de documents d'Android.
 */
public class MainActivity extends Activity {
    private static final int REQ_OPEN = 1;
    private static final int REQ_SAVE = 2;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private byte[] pendingData;
    private String pendingName;
    private boolean pageLoaded;
    private String[] pendingOpen; // { nom, base64 } en attente du chargement de la page
    private static final long MAX_OPEN = 60L * 1024 * 1024;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(0xFF1B2230);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("file".equals(u.getScheme())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoaded = true;
                flushOpen();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(i, REQ_OPEN);
                } catch (Exception e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.loadUrl("file:///android_asset/index.html");
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    /** Fichier reçu par « Ouvrir avec » ou « Partager » : transmis à l'application web. */
    private void handleIntent(Intent intent) {
        if (intent == null) return;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction()) || Intent.ACTION_EDIT.equals(intent.getAction())) uri = intent.getData();
        else if (Intent.ACTION_SEND.equals(intent.getAction())) uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri == null) return;
        final Uri u = uri;
        new Thread(() -> {
            String name = displayName(u);
            // Image partagée sans extension : on la déduit du type annoncé
            String type = null;
            try { type = getContentResolver().getType(u); } catch (Exception ignored) { }
            if (type == null) type = intent.getType();
            if (name.indexOf('.') < 0 && type != null) {
                if (type.contains("svg")) name += ".svg";
                else if (type.equals("image/png")) name += ".png";
                else if (type.equals("image/jpeg")) name += ".jpg";
                else if (type.equals("image/webp")) name += ".webp";
            }
            String b64 = null;
            try (InputStream in = getContentResolver().openInputStream(u)) {
                if (in != null) {
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    byte[] buf = new byte[65536];
                    int n;
                    long total = 0;
                    while ((n = in.read(buf)) > 0) {
                        total += n;
                        if (total > MAX_OPEN) throw new Exception("trop gros");
                        bos.write(buf, 0, n);
                    }
                    b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                }
            } catch (Exception e) {
                b64 = null;
            }
            final String fn = name, data = b64;
            runOnUiThread(() -> {
                if (data == null) {
                    web.evaluateJavascript("window.ssOpenFailed && ssOpenFailed()", null);
                    return;
                }
                pendingOpen = new String[]{fn, data};
                flushOpen();
            });
        }).start();
        intent.setAction(null);
    }

    private void flushOpen() {
        if (!pageLoaded || pendingOpen == null) return;
        String name = pendingOpen[0].replace("\\", "").replace("'", "");
        String js = "window.ssOpenExternal && ssOpenExternal('" + name + "','" + pendingOpen[1] + "')";
        pendingOpen = null;
        web.evaluateJavascript(js, null);
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {
        }
        if (name == null) name = uri.getLastPathSegment();
        if (name == null) name = "fichier";
        int slash = name.lastIndexOf('/');
        return slash >= 0 ? name.substring(slash + 1) : name;
    }

    /** Pont appelé depuis JavaScript (window.AndroidBridge). */
    public class Bridge {
        @JavascriptInterface
        public void saveFile(final String name, final String mime, final String base64) {
            final byte[] data;
            try {
                data = Base64.decode(base64, Base64.DEFAULT);
            } catch (Exception e) {
                runOnUiThread(() -> notifySaved(false));
                return;
            }
            runOnUiThread(() -> {
                pendingData = data;
                pendingName = name;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                // Type réel (image/svg+xml, image/png…) : le sélecteur propose la bonne extension.
                i.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                i.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (Exception e) {
                    pendingData = null;
                    notifySaved(false);
                }
            });
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "";
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        Uri uri = (resultCode == RESULT_OK && data != null) ? data.getData() : null;
        if (requestCode == REQ_OPEN) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(uri != null ? new Uri[]{uri} : null);
                fileCallback = null;
            }
        } else if (requestCode == REQ_SAVE) {
            boolean ok = false;
            if (uri != null && pendingData != null) ok = write(uri, pendingData);
            pendingData = null;
            notifySaved(ok);
        }
    }

    private boolean write(Uri uri, byte[] bytes) {
        for (String mode : new String[]{"wt", "w"}) {
            try (OutputStream os = getContentResolver().openOutputStream(uri, mode)) {
                if (os == null) continue;
                os.write(bytes);
                os.flush();
                return true;
            } catch (Exception ignored) {
            }
        }
        return false;
    }

    private void notifySaved(boolean ok) {
        String n = pendingName == null ? "" : pendingName.replace("\\", "").replace("'", "");
        web.evaluateJavascript("window.ssFileSaved && ssFileSaved(" + ok + ", '" + n + "')", null);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.ssBack ? ssBack() : false)", value -> {
            if (!"true".equals(value)) finish();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
