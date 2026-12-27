package app.onespace.device;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import android.view.WindowManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Passes calls from src/platform/capacitor.ts on to Folders, Cloud, Calendars, Handwriting and Security. */
@CapacitorPlugin(
    name = "OnespaceDevice",
    permissions = @Permission(alias = "calendar", strings = { Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR })
)
public class OnespaceDevicePlugin extends Plugin {

    private interface Work {
        JSObject run() throws Exception;
    }

    /** Away from the thread all plugins share, so a slow folder doesn't hold up the database. */
    private final ExecutorService background = Executors.newFixedThreadPool(2);

    private void run(PluginCall call, Work work) {
        background.execute(() -> {
            try {
                JSObject result = work.run();
                if (result == null) call.resolve();
                else call.resolve(result);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.toString(), e);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        background.shutdown();
    }

    // ---------- Folders

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "folderPicked");
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri tree = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (tree == null) {
            call.resolve();
            return;
        }
        run(call, () -> folders().keep(tree));
    }

    private Folders folders() {
        return new Folders(getContext().getContentResolver());
    }

    @PluginMethod
    public void listFolder(PluginCall call) {
        run(call, () -> folders().list(call.getString("folder"), call.getString("dir")));
    }

    @PluginMethod
    public void releaseFolder(PluginCall call) {
        run(call, () -> folders().release(call.getString("folder")));
    }

    @PluginMethod
    public void copyIn(PluginCall call) {
        run(call, () -> folders().copyIn(call.getString("folder"), call.getString("path"), call.getString("to")));
    }

    @PluginMethod
    public void copyOut(PluginCall call) {
        run(call, () -> folders().copyOut(call.getString("from"), call.getString("folder"), call.getString("path")));
    }

    @PluginMethod
    public void removeFile(PluginCall call) {
        run(call, () -> folders().remove(call.getString("folder"), call.getString("path")));
    }

    // ---------- Cloud storage

    @PluginMethod
    public void cloudRequest(PluginCall call) {
        run(call, () ->
            Cloud.request(
                call.getString("method"), call.getString("url"), call.getObject("headers", new JSObject()), call.getString("text"), call.getString("file"), call.getString("to")
            )
        );
    }

    /** Waits for the browser to come back, on the main thread. */
    private PluginCall signingIn;
    private String scheme;

    private void finishSignIn(String url) {
        PluginCall call = signingIn;
        signingIn = null;
        if (call == null) return;
        if (url == null) call.resolve();
        else call.resolve(new JSObject().put("url", url));
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            finishSignIn(null);
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(call.getString("url"))));
                signingIn = call;
                scheme = call.getString("scheme");
            } catch (ActivityNotFoundException e) {
                call.reject("There's no browser to sign in with.", e);
            }
        });
    }

    @PluginMethod
    public void cancelSignIn(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            finishSignIn(null);
            call.resolve();
        });
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        Uri data = intent.getData();
        if (data != null && signingIn != null && data.getScheme() != null && data.getScheme().equals(scheme)) finishSignIn(data.toString());
    }

    // Google doesn't let Android apps sign in through the browser. Play services do it, and remember the account.

    private ActivityResultLauncher<IntentSenderRequest> googlePage;
    private PluginCall askingGoogle;

    @Override
    public void load() {
        googlePage = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), result -> {
            PluginCall call = askingGoogle;
            askingGoogle = null;
            if (call == null) return;
            if (result.getResultCode() != Activity.RESULT_OK) {
                call.resolve();
                return;
            }
            try {
                giveToken(call, google().getAuthorizationResultFromIntent(result.getData()));
            } catch (ApiException e) {
                refuse(call, e);
            }
        });
    }

    private AuthorizationClient google() {
        return Identity.getAuthorizationClient(getContext());
    }

    private static void giveToken(PluginCall call, AuthorizationResult result) {
        if (result.getAccessToken() == null) call.reject("Google didn't let Onespace in. Try again.");
        else call.resolve(new JSObject().put("token", result.getAccessToken()));
    }

    private static void refuse(PluginCall call, Exception e) {
        int status = e instanceof ApiException ? ((ApiException) e).getStatusCode() : CommonStatusCodes.ERROR;
        if (status == CommonStatusCodes.CANCELED) call.resolve();
        else if (status == CommonStatusCodes.NETWORK_ERROR) call.reject("The cloud can't be reached. Check the internet connection.", e);
        // See "Cloud sync setup" in CLAUDE.md.
        else if (status == CommonStatusCodes.DEVELOPER_ERROR) call.reject("Google doesn't know this copy of Onespace. Its package name and signature have to be registered first.", e);
        else call.reject("Google sign-in didn't work: " + e.getMessage(), e);
    }

    @PluginMethod
    public void googleToken(PluginCall call) {
        String stale = call.getString("stale");
        if (stale == null) authorize(call);
        // Otherwise the same token would come back.
        else google().clearToken(ClearTokenRequest.builder().setToken(stale).build()).addOnCompleteListener(done -> authorize(call));
    }

    private void authorize(PluginCall call) {
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope("https://www.googleapis.com/auth/drive.file")))
            .build();
        google()
            .authorize(request)
            .addOnSuccessListener(result -> {
                if (!result.hasResolution()) {
                    giveToken(call, result);
                } else if (!Boolean.TRUE.equals(call.getBoolean("ask", false)) || result.getPendingIntent() == null) {
                    call.resolve();
                } else {
                    if (askingGoogle != null) askingGoogle.resolve();
                    askingGoogle = call;
                    googlePage.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                }
            })
            .addOnFailureListener(e -> refuse(call, e));
    }

    // ---------- Calendars

    private Calendars calendars() {
        return new Calendars(getContext().getContentResolver());
    }

    @PluginMethod
    public void calendars(PluginCall call) {
        run(call, () -> calendars().list());
    }

    @PluginMethod
    public void events(PluginCall call) {
        // Times arrive as Long, for which call.getDouble gives null. This takes any kind of number.
        run(call, () -> calendars().events(call.getData().getLong("from"), call.getData().getLong("to")));
    }

    @PluginMethod
    public void addEvent(PluginCall call) {
        run(call, () -> calendars().add(call.getData()));
    }

    @PluginMethod
    public void removeEvent(PluginCall call) {
        run(call, () -> calendars().remove(call.getString("id")));
    }

    @PluginMethod
    public void openEvent(PluginCall call) {
        run(call, () -> {
            getContext().startActivity(Calendars.view(call.getData()));
            return null;
        });
    }

    // ---------- Handwriting

    @PluginMethod
    public void handwritingReady(PluginCall call) {
        run(call, () -> new JSObject().put("ready", Handwriting.isReady()));
    }

    @PluginMethod
    public void prepareHandwriting(PluginCall call) {
        run(call, () -> {
            Handwriting.prepare();
            return null;
        });
    }

    @PluginMethod
    public void readHandwriting(PluginCall call) {
        JSArray strokes = call.getArray("strokes");
        run(call, () -> new JSObject().put("text", Handwriting.read(strokes, call.getFloat("width"), call.getFloat("height"), call.getString("before", ""))));
    }

    // ---------- Security

    @PluginMethod
    public void getSecret(PluginCall call) {
        run(call, () -> new JSObject().put("value", Security.get(getContext(), call.getString("name"))));
    }

    @PluginMethod
    public void setSecret(PluginCall call) {
        String value = call.getData().isNull("value") ? null : call.getString("value");
        run(call, () -> {
            Security.set(getContext(), call.getString("name"), value);
            return null;
        });
    }

    private static final int UNLOCKERS = BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.BIOMETRIC_WEAK;

    @PluginMethod
    public void biometricAvailable(PluginCall call) {
        boolean ready = BiometricManager.from(getContext()).canAuthenticate(UNLOCKERS) == BiometricManager.BIOMETRIC_SUCCESS;
        call.resolve(new JSObject().put("available", ready));
    }

    /** Resolves `verified` false when the person cancels or chooses the PIN instead. */
    @PluginMethod
    public void verifyBiometric(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(
                (FragmentActivity) getActivity(),
                ContextCompat.getMainExecutor(getContext()),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        call.resolve(new JSObject().put("verified", true));
                    }

                    @Override
                    public void onAuthenticationError(int code, CharSequence message) {
                        call.resolve(new JSObject().put("verified", false));
                    }
                }
            );
            prompt.authenticate(
                new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Unlock Onespace")
                    .setSubtitle(call.getString("reason", ""))
                    .setNegativeButtonText("Use PIN")
                    .setAllowedAuthenticators(UNLOCKERS)
                    .build()
            );
        });
    }

    /** Keeps the window out of screenshots, screen recordings and the recent apps' thumbnails. */
    @PluginMethod
    public void setSecure(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            call.resolve();
        });
    }
}
