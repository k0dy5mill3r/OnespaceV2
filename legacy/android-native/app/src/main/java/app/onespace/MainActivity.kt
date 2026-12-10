package app.onespace

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.onespace.ui.nav.OnespaceNav
import app.onespace.ui.theme.OnespaceTheme

class MainActivity : ComponentActivity() {
    private var destination by mutableStateOf<String?>(null)
    private var ready = false

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        splash.setKeepOnScreenCondition { !ready }
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // Only for a fresh start; after rotation the destination was already handled.
        if (savedInstanceState == null) destination = intent?.getStringExtra(EXTRA_DESTINATION)
        val container = (application as OnespaceApp).container
        setContent {
            val settings by container.settings.settings.collectAsStateWithLifecycle(initialValue = null)
            val s = settings ?: return@setContent
            ready = true
            OnespaceTheme(themeMode = s.themeMode, dynamicColor = s.dynamicColor) {
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
                    OnespaceNav(destination, onConsumedDestination = { destination = null })
                }
            }
        }
    }

    override fun onStop() {
        super.onStop()
        // Refresh the Markdown copy of the notes, if one is kept.
        (application as OnespaceApp).container.markdownMirror.syncSoon()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(EXTRA_DESTINATION)?.let { destination = it }
    }

    companion object {
        const val EXTRA_DESTINATION = "destination"
    }
}

