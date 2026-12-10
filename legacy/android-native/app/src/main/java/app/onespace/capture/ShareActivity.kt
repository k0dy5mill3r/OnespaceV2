package app.onespace.capture

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import app.onespace.OnespaceApp
import kotlinx.coroutines.launch

/** "Share to Onespace" from any app: links, text and photos become a new note in the Inbox. */
class ShareActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val i = intent
        val text = i.getStringExtra(Intent.EXTRA_TEXT) ?: i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        val subject = i.getStringExtra(Intent.EXTRA_SUBJECT) ?: i.getStringExtra(Intent.EXTRA_TITLE)
        val images: List<Uri> = when (i.action) {
            Intent.ACTION_SEND -> listOfNotNull(stream(i)).filter { (i.type ?: "").startsWith("image/") }
            Intent.ACTION_SEND_MULTIPLE -> streams(i)
            else -> emptyList()
        }
        val c = (application as OnespaceApp).container
        lifecycleScope.launch {
            val id = runCatching { QuickCapture.fromShare(c, contentResolver, subject, text, images) }.getOrNull()
            if (id == null) {
                Toast.makeText(this@ShareActivity, "Onespace couldn't save that.", Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(this@ShareActivity, "Saved to your Onespace Inbox", Toast.LENGTH_SHORT).show()
                startActivity(QuickCapture.openIntent(this@ShareActivity, QuickCapture.note(id)))
            }
            finish()
        }
    }

    @Suppress("DEPRECATION")
    private fun stream(i: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streams(i: Intent): List<Uri> =
        (if (Build.VERSION.SDK_INT >= 33) i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableArrayListExtra(Intent.EXTRA_STREAM))
            .orEmpty().take(20)
}
