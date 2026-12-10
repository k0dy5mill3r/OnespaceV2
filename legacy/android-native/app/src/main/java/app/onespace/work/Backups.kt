package app.onespace.work

import android.content.Context
import android.net.Uri
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.onespace.OnespaceApp
import app.onespace.data.transfer.onenote.GraphException
import kotlinx.coroutines.flow.first
import java.util.concurrent.TimeUnit

/** Daily full backups to the folder and/or OneDrive chosen in Settings. */
object AutoBackup {
    private const val NAME = "auto-backup"

    /** Turns the daily job on or off to match the settings; OneDrive backups also wait for a network. */
    fun schedule(context: Context, folder: Boolean, oneDrive: Boolean) {
        val wm = WorkManager.getInstance(context)
        if (!folder && !oneDrive) { wm.cancelUniqueWork(NAME); return }
        val constraints = Constraints.Builder()
            .setRequiresBatteryNotLow(true)
            .setRequiresStorageNotLow(true)
            .setRequiredNetworkType(if (oneDrive) NetworkType.CONNECTED else NetworkType.NOT_REQUIRED)
            .build()
        val req = PeriodicWorkRequestBuilder<BackupWorker>(1, TimeUnit.DAYS).setConstraints(constraints).build()
        wm.enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, req)
    }

    fun runNow(context: Context) {
        WorkManager.getInstance(context).enqueue(OneTimeWorkRequestBuilder<BackupWorker>().build())
    }
}

class BackupWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val c = (applicationContext as OnespaceApp).container
        val s = c.settings.settings.first()
        var ok = true
        var retry = false
        s.backupFolder?.let { folder ->
            runCatching { c.backups.writeToFolder(applicationContext.contentResolver, Uri.parse(folder)) }.onFailure { ok = false; retry = true }
        }
        if (s.oneDriveBackup) {
            runCatching { c.oneDrive.backUp() }.onFailure { e ->
                ok = false
                // A lost sign-in won't fix itself by retrying; everything else (network) might.
                if (!(e is GraphException && e.status in 400..401)) retry = true
            }
        }
        if (ok) c.settings.setLastBackupAt(System.currentTimeMillis())
        return when {
            ok -> Result.success()
            retry && runAttemptCount < 3 -> Result.retry()
            else -> Result.failure()
        }
    }
}
