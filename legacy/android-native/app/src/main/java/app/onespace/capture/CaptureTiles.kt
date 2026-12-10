package app.onespace.capture

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.os.Build
import android.service.quicksettings.TileService

/** Quick Settings tiles: swipe down, tap, and you're typing. */
abstract class CaptureTile(private val destination: String) : TileService() {
    @SuppressLint("StartActivityAndCollapseDeprecated")
    override fun onClick() {
        val go = {
            val intent = QuickCapture.openIntent(this, destination)
            if (Build.VERSION.SDK_INT >= 34) {
                startActivityAndCollapse(PendingIntent.getActivity(this, destination.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            } else {
                @Suppress("DEPRECATION") startActivityAndCollapse(intent)
            }
        }
        if (isLocked) unlockAndRun { go() } else go()
    }
}

class QuickNoteTile : CaptureTile(QuickCapture.NEW_NOTE)
class QuickReminderTile : CaptureTile(QuickCapture.NEW_REMINDER)
