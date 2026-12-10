package app.onespace.data.transfer.onenote

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import app.onespace.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Signs in to a Microsoft account in the phone's browser (OAuth 2.0 authorization code with PKCE,
 * so no secret ships in the app) and keeps the access token in memory only, for the length of an
 * import. Nothing about the account is saved on the phone.
 */
class MicrosoftAuth(
    private val context: Context,
    /** Names this sign-in (its saved state and redirects), e.g. "onenote" or "onedrive". */
    val key: String = "onenote",
    private val scopes: String = SCOPES,
    /** Keep the refresh token (encrypted) so work can run in the background, e.g. daily backups. */
    private val remember: Boolean = false,
) {
    sealed interface State {
        data object SignedOut : State
        data object Waiting : State
        data class SignedIn(val account: String?) : State
        data class Failed(val message: String) : State
    }

    val state = MutableStateFlow<State>(State.SignedOut)

    private val app = context.getSharedPreferences("ms_app", Context.MODE_PRIVATE)

    /** The app's Microsoft registration: built in for release, or pasted once while setting it up. */
    var clientIdOverride: String?
        get() = app.getString("client_id", null)
        set(value) { app.edit().putString("client_id", value?.trim()?.ifBlank { null }).apply() }

    val appClientId: String? get() = BuildConfig.MS_CLIENT_ID.ifBlank { null } ?: clientIdOverride

    private val prefs = context.getSharedPreferences(if (key == "onenote") "ms_auth" else "ms_auth_$key", Context.MODE_PRIVATE)
    private val vault = if (remember) TokenVault(context, "ms_$key") else null

    private val lock = Mutex()
    private var accessToken: String? = null
    private var refreshToken: String? = null
    private var expiresAt = 0L
    private var clientId: String? = null

    init {
        // A remembered session comes back signed in, without a token until one is needed.
        vault?.read()?.let { saved ->
            refreshToken = saved.substringBefore('\n')
            clientId = BuildConfig.MS_CLIENT_ID.ifBlank { null } ?: clientIdOverride
            state.value = State.SignedIn(saved.substringAfter('\n', "").ifBlank { null })
        }
    }

    /** True when the redirect's state token belongs to this sign-in. */
    fun owns(uri: Uri): Boolean = uri.getQueryParameter("state")?.startsWith("$key.") == true

    /** An intent that opens Microsoft's sign-in page in the browser. */
    fun signInIntent(clientId: String): Intent {
        val verifier = randomToken(64)
        val stateToken = "$key." + randomToken(24)
        // Kept on disk only until the browser comes back, in case Android closes the app meanwhile.
        prefs.edit().putString("verifier", verifier).putString("state", stateToken).putString("client", clientId).apply()
        val challenge = Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
        val url = "$AUTHORITY/authorize?" + form(
            "client_id" to clientId,
            "response_type" to "code",
            "redirect_uri" to REDIRECT_URI,
            "response_mode" to "query",
            "scope" to scopes,
            "state" to stateToken,
            "code_challenge" to challenge,
            "code_challenge_method" to "S256",
            "prompt" to "select_account",
        )
        state.value = State.Waiting
        return Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /** Called with the app.onespace://auth redirect once the person has signed in (or given up). */
    suspend fun handleRedirect(uri: Uri) {
        val expected = prefs.getString("state", null)
        val verifier = prefs.getString("verifier", null)
        val client = prefs.getString("client", null)
        prefs.edit().clear().apply()
        val error = uri.getQueryParameter("error")
        when {
            error != null -> {
                val description = uri.getQueryParameter("error_description").orEmpty()
                state.value = if (error == "access_denied") State.SignedOut else State.Failed(friendlyError(error, description))
                return
            }
            uri.getQueryParameter("state") != expected || verifier == null || client == null ->
                { state.value = State.Failed("The sign-in didn't match. Please try again."); return }
        }
        val code = uri.getQueryParameter("code") ?: run { state.value = State.Failed("Microsoft didn't send a sign-in code."); return }
        val result = runCatching {
            tokenRequest(
                client!!,
                "grant_type" to "authorization_code",
                "code" to code,
                "redirect_uri" to REDIRECT_URI,
                "code_verifier" to verifier!!,
            )
        }
        result.onSuccess { account ->
            refreshToken?.let { vault?.write(it + "\n" + account.orEmpty()) }
            state.value = State.SignedIn(account)
        }
            .onFailure { state.value = State.Failed(it.message ?: "Couldn't finish signing in.") }
    }

    /** A valid access token, refreshed when it's about to run out. */
    suspend fun token(): String = lock.withLock {
        val now = System.currentTimeMillis()
        accessToken?.takeIf { now < expiresAt - 120_000 }?.let { return it }
        val refresh = refreshToken ?: throw GraphException(401, "You're signed out of Microsoft. Sign in again.")
        if (clientId == null) clientId = appClientId
        try {
            tokenRequest(clientId ?: throw GraphException(401, "Onespace isn't connected to Microsoft."), "grant_type" to "refresh_token", "refresh_token" to refresh)
        } catch (e: GraphException) {
            // An expired or revoked sign-in: forget it so the app asks again.
            if (e.status in 400..401) signOut()
            throw e
        }
        accessToken!!
    }

    fun signOut() {
        accessToken = null; refreshToken = null; expiresAt = 0; clientId = null
        vault?.clear()
        state.value = State.SignedOut
    }

    /** Exchanges a code or refresh token; returns the account name from the ID token if there is one. */
    private suspend fun tokenRequest(client: String, vararg params: Pair<String, String>): String? = withContext(Dispatchers.IO) {
        val body = form("client_id" to client, "scope" to scopes, *params)
        val conn = URL("$AUTHORITY/token").openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.connectTimeout = 20_000
        conn.readTimeout = 30_000
        conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        conn.outputStream.use { it.write(body.toByteArray()) }
        val ok = conn.responseCode in 200..299
        val text = (if (ok) conn.inputStream else conn.errorStream)?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
        val json = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull()
        if (!ok || json == null) {
            val err = json?.get("error")?.jsonPrimitive?.content.orEmpty()
            val desc = json?.get("error_description")?.jsonPrimitive?.content.orEmpty()
            throw GraphException(conn.responseCode, friendlyError(err, desc))
        }
        accessToken = json["access_token"]?.jsonPrimitive?.content
        json["refresh_token"]?.jsonPrimitive?.content?.let { new ->
            // Microsoft rotates refresh tokens; keep the newest one for next time.
            if (vault != null && new != refreshToken) vault.write(new + "\n" + (vault.read()?.substringAfter('\n', "") ?: ""))
            refreshToken = new
        }
        expiresAt = System.currentTimeMillis() + (json["expires_in"]?.jsonPrimitive?.longOrNull ?: 3600L) * 1000
        clientId = client
        json["id_token"]?.jsonPrimitive?.content?.let(::accountFromIdToken)
    }

    private fun accountFromIdToken(idToken: String): String? = runCatching {
        val payload = idToken.split('.')[1]
        val claims = Json.parseToJsonElement(String(Base64.decode(payload, Base64.URL_SAFE or Base64.NO_PADDING))).jsonObject
        (claims["preferred_username"] ?: claims["email"] ?: claims["name"])?.jsonPrimitive?.content
    }.getOrNull()

    companion object {
        /** "common" accepts both personal Microsoft accounts and work or school accounts. */
        const val AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0"
        const val REDIRECT_URI = "app.onespace://auth"
        const val SCOPES = "openid profile offline_access Notes.Read"
        const val ONEDRIVE_SCOPES = "openid profile offline_access Files.ReadWrite.AppFolder"

        private fun randomToken(bytes: Int): String {
            val b = ByteArray(bytes).also { SecureRandom().nextBytes(it) }
            return Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        }

        private fun form(vararg params: Pair<String, String>) =
            params.joinToString("&") { (k, v) -> "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}" }

        /** Turns Microsoft's error codes into something a person can act on. */
        fun friendlyError(code: String, description: String): String {
            val d = description.lowercase()
            return when {
                "aadsts700016" in d || "not found in the directory" in d ->
                    "Microsoft doesn't recognise that app ID. Check the Application (client) ID you pasted."
                "aadsts50011" in d || "redirect" in d ->
                    "The redirect URI doesn't match. In your app registration, add app.onespace://auth under \"Mobile and desktop applications\"."
                "consumers" in d || "aadsts9002331" in d ->
                    "The app registration only allows some account types. Set Supported account types to \"Accounts in any organizational directory and personal Microsoft accounts\"."
                "aadsts65001" in d || "consent" in d -> "Onespace needs permission to read your notebooks. Sign in again and accept."
                code == "invalid_grant" -> "The sign-in expired. Please sign in again."
                description.isNotBlank() -> description.substringBefore("\r\n").substringBefore(" Trace ID")
                else -> "Microsoft sign-in failed ($code)."
            }
        }
    }
}

/** A Microsoft Graph error with its HTTP status. */
class GraphException(val status: Int, message: String) : Exception(message)
