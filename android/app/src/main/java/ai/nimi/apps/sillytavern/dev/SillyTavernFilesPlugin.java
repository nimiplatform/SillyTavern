package ai.nimi.apps.sillytavern.dev;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.StatFs;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import android.util.Base64;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One bounded local export sink. PC workflow, model execution and original assets stay on the PC. */
@CapacitorPlugin(name = "SillyTavernFiles")
public class SillyTavernFilesPlugin extends Plugin {
    private static final long MAX_SAFE_INTEGER = 9007199254740991L;
    private String id, name, mime;
    private File staged;
    private OutputStream output;
    private long expected, size;
    private boolean choosing;
    private final ExecutorService copier = Executors.newSingleThreadExecutor();

    // JSONObject represents ordinary JS integers as Integer or Long depending on magnitude.
    // getLong() alone silently defaults for small Integer values; do not coerce strings or fractions.
    public static long exactInteger(Object value) {
        if (!(value instanceof Integer) && !(value instanceof Long)) throw new IllegalArgumentException("Expected an exact integer.");
        long number = ((Number) value).longValue();
        if (number < 0 || number > MAX_SAFE_INTEGER) throw new IllegalArgumentException("Integer is outside the exact transfer range.");
        return number;
    }

    public static String documentMime(String value) {
        if (value == null || value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0 || value.indexOf('\0') >= 0)
            throw new IllegalArgumentException("Invalid file type.");
        // SAF accepts a MIME essence. Parameters describe the unchanged file bytes,
        // e.g. the original UTF-8 transcript Blob's text/plain;charset=utf-8.
        String essence = value.split(";", 2)[0].trim();
        if (!essence.matches("[A-Za-z0-9.+-]+/[A-Za-z0-9.+-]+")) throw new IllegalArgumentException("Invalid file type.");
        return essence.toLowerCase(java.util.Locale.ROOT);
    }

    @Override public void load() {
        File[] files = getContext().getCacheDir().listFiles((directory, filename) -> filename.startsWith("sillytavern-export-") && filename.endsWith(".tmp"));
        if (files != null) for (File file : files) file.delete();
    }

    @PluginMethod public synchronized void beginExport(PluginCall call) {
        try {
            if (id != null) throw new IllegalStateException("Finish the current file save first.");
            String requested = call.getString("name", ""), requestedMime = call.getString("mimeType", "application/octet-stream");
            if (requested.isBlank() || requested.length() > 240 || requested.equals(".") || requested.equals("..") || requested.indexOf('/') >= 0 || requested.indexOf('\\') >= 0 || requested.indexOf('\0') >= 0) throw new IllegalArgumentException("Invalid export filename.");
            requestedMime = documentMime(requestedMime);
            long requestedSize = call.getData().has("size") ? exactInteger(call.getData().opt("size")) : -1;
            if (requestedSize > new StatFs(getContext().getCacheDir().getAbsolutePath()).getAvailableBytes()) throw new IllegalStateException("Not enough device space to receive this file. The original remains on the PC.");
            staged = File.createTempFile("sillytavern-export-", ".tmp", getContext().getCacheDir());
            output = new FileOutputStream(staged); id = UUID.randomUUID().toString(); name = requested; mime = requestedMime; expected = requestedSize; size = 0;
            JSObject result = new JSObject(); result.put("id", id); call.resolve(result);
        } catch (Exception error) { call.reject(error.getMessage(), "SILLYTAVERN_EXPORT_UNAVAILABLE"); }
    }

    @PluginMethod public synchronized void appendExport(PluginCall call) {
        try {
            require(call); String encoded = call.getString("data", "");
            if (choosing || output == null || encoded.isEmpty() || encoded.length() > 87384 || !encoded.matches("(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?")) throw new IllegalArgumentException("Invalid file chunk.");
            byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
            if (bytes.length == 0 || bytes.length > 65536 || size + bytes.length > MAX_SAFE_INTEGER || (expected >= 0 && size + bytes.length > expected) || exactInteger(call.getData().opt("offset")) != size) throw new IllegalArgumentException("File chunks must match the declared size and order.");
            if (bytes.length > new StatFs(getContext().getCacheDir().getAbsolutePath()).getAvailableBytes()) throw new IllegalStateException("Not enough device space. The original remains on the PC.");
            output.write(bytes); size += bytes.length;
            JSObject result = new JSObject(); result.put("received", size); call.resolve(result);
        } catch (Exception error) { call.reject(error.getMessage(), "SILLYTAVERN_EXPORT_WRITE_FAILED"); }
    }

    @PluginMethod public synchronized void saveExport(PluginCall call) {
        try {
            require(call);
            if (choosing || output == null || (expected >= 0 && size != expected) || exactInteger(call.getData().opt("size")) != size) throw new IllegalStateException("The file transfer is incomplete.");
            output.close(); output = null; choosing = true;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(call, intent, "exportDestination");
        } catch (Exception error) { cleanup(); call.reject(error.getMessage(), "SILLYTAVERN_EXPORT_SAVE_FAILED"); }
    }

    @ActivityCallback private synchronized void exportDestination(PluginCall call, ActivityResult result) {
        if (call == null) { cleanup(); return; }
        try {
            require(call); Uri destination = result.getData() == null ? null : result.getData().getData();
            if (result.getResultCode() != Activity.RESULT_OK || destination == null) { cleanup(); call.reject("File saving was canceled.", "SILLYTAVERN_EXPORT_CANCELED"); return; }
            final File source = staged; final long sourceSize = size;
            copier.execute(() -> {
                try {
                    long copied = 0;
                    try (FileInputStream input = new FileInputStream(source); OutputStream target = getContext().getContentResolver().openOutputStream(destination)) {
                        if (target == null) throw new IllegalStateException("The selected destination is unavailable.");
                        byte[] buffer = new byte[65536]; int count;
                        while ((count = input.read(buffer)) != -1) { if (Thread.currentThread().isInterrupted()) throw new IllegalStateException("File save interrupted."); target.write(buffer, 0, count); copied += count; }
                        target.flush();
                    }
                    if (copied != sourceSize) throw new IllegalStateException("The staged file is incomplete.");
                    JSObject saved = new JSObject(); saved.put("bytesWritten", copied);
                    String actualName = destinationName(destination);
                    if (actualName != null) saved.put("destinationName", actualName);
                    synchronized (this) { cleanup(); } call.resolve(saved);
                } catch (Exception error) { synchronized (this) { cleanup(); } call.reject("The file was not completely saved. Check the selected destination; the original remains on the PC.", "SILLYTAVERN_EXPORT_SAVE_FAILED"); }
            });
        } catch (Exception error) { cleanup(); call.reject(error.getMessage(), "SILLYTAVERN_EXPORT_SAVE_FAILED"); }
    }
    private String destinationName(Uri destination) {
        try (Cursor cursor = getContext().getContentResolver().query(destination, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                String value = column < 0 ? null : cursor.getString(column);
                return value == null || value.isBlank() ? null : value;
            }
        } catch (RuntimeException ignored) { /* Metadata is optional after the completed write. */ }
        return null;
    }
    @PluginMethod public synchronized void abortExport(PluginCall call) { if (id != null && id.equals(call.getString("id")) && !choosing) cleanup(); call.resolve(); }
    private void require(PluginCall call) { if (id == null || !id.equals(call.getString("id"))) throw new IllegalArgumentException("Unknown file transfer."); }
    private void cleanup() { try { if (output != null) output.close(); } catch (Exception ignored) {} if (staged != null) staged.delete(); output = null; staged = null; id = null; name = null; mime = null; choosing = false; expected = 0; size = 0; }
    @Override protected synchronized void handleOnDestroy() { copier.shutdownNow(); cleanup(); }
}
