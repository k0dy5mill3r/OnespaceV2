package app.onespace.ui

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import app.onespace.MainActivity
import app.onespace.OnespaceApp
import kotlinx.coroutines.launch

/** Receives app.onespace://auth after Microsoft sign-in, hands it over and returns to the app. */
class AuthRedirectActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uri = intent?.data
        val container = (application as OnespaceApp).container
        if (uri != null) {
            val auth = if (container.oneDriveAuth.owns(uri)) container.oneDriveAuth else container.microsoftAuth
            container.scope.launch { auth.handleRedirect(uri) }
        }
        startActivity(
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        )
        finish()
    }
}
