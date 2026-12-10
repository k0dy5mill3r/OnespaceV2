package app.onespace.ui.settings

import app.onespace.data.transfer.onenote.MicrosoftAuth
import app.onespace.data.backup.DriveFile
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.layout.heightIn
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.material.icons.rounded.CloudDownload
import androidx.compose.material.icons.rounded.Cloud
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Backup
import androidx.compose.material.icons.rounded.CloudUpload
import androidx.compose.material.icons.rounded.Restore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.onespace.data.backup.BackupManager
import app.onespace.data.backup.BackupManifest
import app.onespace.data.prefs.AppSettings
import app.onespace.ui.components.appContainer
import app.onespace.util.formatDate
import app.onespace.util.relativeTime
import app.onespace.work.AutoBackup
import kotlinx.coroutines.launch
import java.io.File
import java.time.LocalDate

private sealed interface BackupUi {
    data class Busy(val label: String) : BackupUi
    data class Message(val title: String, val body: String) : BackupUi
    data class ConfirmRestore(val file: File, val manifest: BackupManifest) : BackupUi
    data class PickCloud(val files: List<DriveFile>) : BackupUi
}

/** What to do once the OneDrive sign-in comes back. */
private enum class AfterSignIn { TURN_ON, RESTORE }

/** Settings rows for Back up now, automatic backups and restore. */
@Composable
fun BackupSettings(settings: AppSettings) {
    val c = appContainer()
    val ctx = LocalContext.current
    val resolver = ctx.contentResolver
    val scope = rememberCoroutineScope()
    var ui by remember { mutableStateOf<BackupUi?>(null) }
    var after by remember { mutableStateOf<AfterSignIn?>(null) }
    val driveState by c.oneDriveAuth.state.collectAsStateWithLifecycle()
    val driveAccount = (driveState as? MicrosoftAuth.State.SignedIn)?.account

    fun turnOnOneDrive() {
        ui = BackupUi.Busy("Backing up to OneDrive…")
        scope.launch {
            ui = runCatching { c.oneDrive.backUp() }.fold(
                onSuccess = { m ->
                    c.settings.setOneDriveBackup(true)
                    c.settings.setLastBackupAt(System.currentTimeMillis())
                    AutoBackup.schedule(ctx, folder = settings.backupFolder != null, oneDrive = true)
                    BackupUi.Message("OneDrive backups are on", "Your first backup is in OneDrive under Apps › Onespace. A new one goes there every day (when the phone has a connection and enough battery), keeping the last 7.\n\n${summary(m)}")
                },
                onFailure = { BackupUi.Message("OneDrive backup failed", it.message ?: "Couldn't upload to OneDrive.") },
            )
        }
    }

    fun listCloud() {
        ui = BackupUi.Busy("Looking in OneDrive…")
        scope.launch {
            ui = runCatching { c.oneDrive.list() }.fold(
                onSuccess = { if (it.isEmpty()) BackupUi.Message("No backups in OneDrive", "There are no Onespace backups in this OneDrive account yet.") else BackupUi.PickCloud(it) },
                onFailure = { BackupUi.Message("Couldn't open OneDrive", it.message ?: "Something went wrong.") },
            )
        }
    }

    fun signInThen(next: AfterSignIn) {
        if (driveAccount != null || driveState is MicrosoftAuth.State.SignedIn) {
            if (next == AfterSignIn.TURN_ON) turnOnOneDrive() else listCloud(); return
        }
        val id = c.oneDriveAuth.appClientId ?: run { ui = BackupUi.Message("Not available", "This build isn't connected to Microsoft."); return }
        after = next
        runCatching { ctx.startActivity(c.oneDriveAuth.signInIntent(id)) }.onFailure { after = null }
    }

    // Carry on once the browser sign-in comes back.
    LaunchedEffect(driveState) {
        when (val st = driveState) {
            is MicrosoftAuth.State.SignedIn -> when (after.also { after = null }) {
                AfterSignIn.TURN_ON -> turnOnOneDrive()
                AfterSignIn.RESTORE -> listCloud()
                null -> Unit
            }
            is MicrosoftAuth.State.Failed -> if (after != null) { after = null; ui = BackupUi.Message("Couldn't sign in", st.message) }
            else -> Unit
        }
    }

    val saveTo = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        ui = BackupUi.Busy("Backing up…")
        scope.launch {
            ui = runCatching { c.backups.write(resolver.openOutputStream(uri, "wt") ?: error("Couldn't open that file.")) }.fold(
                onSuccess = { m -> c.settings.setLastBackupAt(System.currentTimeMillis()); BackupUi.Message("Backed up", summary(m)) },
                onFailure = { BackupUi.Message("Backup failed", it.message ?: "Couldn't write the backup.") },
            )
        }
    }
    val pickFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        ui = BackupUi.Busy("Making the first backup…")
        scope.launch {
            ui = runCatching {
                resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                val m = c.backups.writeToFolder(resolver, uri)
                c.settings.setBackupFolder(uri.toString())
                c.settings.setLastBackupAt(System.currentTimeMillis())
                AutoBackup.schedule(ctx, folder = true, oneDrive = settings.oneDriveBackup)
                m
            }.fold(
                onSuccess = { BackupUi.Message("Automatic backups are on", "Onespace saved a backup to \"${BackupManager.FOLDER}\" in that folder and will add one every day, keeping the last 7.\n\n${summary(it)}") },
                onFailure = { BackupUi.Message("Couldn't use that folder", (it.message ?: "Onespace couldn't write there.") + " Try a folder on the phone, like Documents.") },
            )
        }
    }
    val pickBackup = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        ui = BackupUi.Busy("Reading the backup…")
        scope.launch {
            ui = c.backups.inspect(resolver, uri).fold(
                onSuccess = { (file, m) -> BackupUi.ConfirmRestore(file, m) },
                onFailure = { BackupUi.Message("Can't restore that file", it.message ?: "It couldn't be read.") },
            )
        }
    }

    Column {
        ListItem(
            leadingContent = { Icon(Icons.Rounded.Cloud, null) },
            headlineContent = { Text("Back up to OneDrive") },
            supportingContent = {
                Text(
                    if (settings.oneDriveBackup) "Every day to Apps › Onespace in OneDrive" + (driveAccount?.let { " ($it)" } ?: "") + ", keeping the last 7." +
                        (settings.lastBackupAt?.let { " Last backup ${relativeTime(it)}." } ?: "")
                    else "Sign in with Microsoft and Onespace backs up everything to OneDrive every day. It can only see its own folder there."
                )
            },
            trailingContent = {
                Switch(settings.oneDriveBackup, { on ->
                    if (on) signInThen(AfterSignIn.TURN_ON)
                    else scope.launch {
                        c.settings.setOneDriveBackup(false)
                        c.oneDriveAuth.signOut()
                        AutoBackup.schedule(ctx, folder = settings.backupFolder != null, oneDrive = false)
                    }
                })
            },
        )
        ListItem(
            leadingContent = { Icon(Icons.Rounded.CloudDownload, null) },
            headlineContent = { Text("Restore from OneDrive") },
            supportingContent = { Text("Pick one of your OneDrive backups, for example on a new phone.") },
            modifier = Modifier.clickable { signInThen(AfterSignIn.RESTORE) },
        )
        ListItem(
            leadingContent = { Icon(Icons.Rounded.CloudUpload, null) },
            headlineContent = { Text("Back up now") },
            supportingContent = {
                Text(
                    "Saves one file with all your notes, reminders, projects, countdowns, upkeep, photos and settings. Save it to Google Drive or anywhere else." +
                        (settings.lastBackupAt?.let { "\nLast backup ${relativeTime(it)}." } ?: "")
                )
            },
            modifier = Modifier.clickable { saveTo.launch("Onespace backup ${LocalDate.now()}.zip") },
        )
        ListItem(
            leadingContent = { Icon(Icons.Rounded.Backup, null) },
            headlineContent = { Text("Automatic backups") },
            supportingContent = {
                Text(
                    settings.backupFolder?.let { "Every day to \"${BackupManager.FOLDER}\" in ${folderName(it)}, keeping the last 7. Tap to change the folder." }
                        ?: "Back up every day to a folder you choose, keeping the last 7."
                )
            },
            trailingContent = {
                Switch(settings.backupFolder != null, { on ->
                    if (on) pickFolder.launch(null)
                    else scope.launch {
                        settings.backupFolder?.let { f ->
                            runCatching { resolver.releasePersistableUriPermission(Uri.parse(f), Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION) }
                        }
                        c.settings.setBackupFolder(null)
                        AutoBackup.schedule(ctx, folder = false, oneDrive = settings.oneDriveBackup)
                    }
                })
            },
            modifier = Modifier.clickable { pickFolder.launch(null) },
        )
        ListItem(
            leadingContent = { Icon(Icons.Rounded.Restore, null) },
            headlineContent = { Text("Restore from a backup") },
            supportingContent = { Text("Replace what's on this phone with a backup file, for example on a new phone.") },
            modifier = Modifier.clickable { pickBackup.launch(arrayOf("application/zip", "application/octet-stream", "*/*")) },
        )
    }

    when (val s = ui) {
        null -> Unit
        is BackupUi.Busy -> AlertDialog(
            onDismissRequest = {}, confirmButton = {},
            text = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp)
                    Spacer(Modifier.width(16.dp))
                    Text(s.label)
                }
            },
        )
        is BackupUi.Message -> AlertDialog(
            onDismissRequest = { ui = null },
            title = { Text(s.title) }, text = { Text(s.body) },
            confirmButton = { TextButton(onClick = { ui = null }) { Text("OK") } },
        )
        is BackupUi.PickCloud -> AlertDialog(
            onDismissRequest = { ui = null },
            title = { Text("Choose a backup") },
            text = {
                androidx.compose.foundation.lazy.LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(s.files.size) { i ->
                        val f = s.files[i]
                        ListItem(
                            headlineContent = { Text(f.name.removePrefix("Onespace backup ").removeSuffix(".zip").let(::prettyStamp)) },
                            supportingContent = { Text("%.1f MB".format(f.size / 1_048_576.0)) },
                            modifier = Modifier.clickable {
                                ui = BackupUi.Busy("Downloading the backup…")
                                scope.launch {
                                    ui = runCatching { c.backups.inspectFile(c.oneDrive.download(f)).getOrThrow() }.fold(
                                        onSuccess = { (file, m) -> BackupUi.ConfirmRestore(file, m) },
                                        onFailure = { BackupUi.Message("Can't restore that backup", it.message ?: "It couldn't be downloaded.") },
                                    )
                                }
                            },
                        )
                    }
                }
            },
            confirmButton = { TextButton(onClick = { ui = null }) { Text("Cancel") } },
        )
        is BackupUi.ConfirmRestore -> AlertDialog(
            onDismissRequest = { s.file.delete(); ui = null },
            icon = { Icon(Icons.Rounded.Restore, null) },
            title = { Text("Restore this backup?") },
            text = {
                Text(
                    "From ${formatDate(s.manifest.createdAt)} (Onespace ${s.manifest.appVersion}).\n\n${summary(s.manifest)}\n\n" +
                        "Everything on this phone in Onespace will be replaced with it, and the app will restart. Back up first if you might want today's data.",
                    style = MaterialTheme.typography.bodyMedium,
                )
            },
            confirmButton = {
                Button(
                    onClick = { ui = BackupUi.Busy("Restoring…"); scope.launch { c.backups.restore(s.file) } },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                ) { Text("Replace and restart") }
            },
            dismissButton = { TextButton(onClick = { s.file.delete(); ui = null }) { Text("Cancel") } },
        )
    }
}

private fun summary(m: BackupManifest): String = listOf(
    m.pages to "page", m.reminders to "reminder", m.projects to "project",
    m.countdowns to "countdown", m.upkeep to "upkeep item", m.photos to "photo",
).filter { it.first > 0 }.joinToString(", ") { (n, w) -> if (n == 1) "1 $w" else "$n ${w}s" }.ifBlank { "No data yet" } +
    " · " + "%.1f MB".format(m.bytes / 1_048_576.0)

private fun folderName(uri: String): String = runCatching {
    DocumentsContract.getTreeDocumentId(Uri.parse(uri)).substringAfter(':').substringAfterLast('/').ifBlank { "your phone's storage" }
}.getOrDefault("the folder you picked")

/** "2026-12-01 0600" → "Dec 1, 2026 at 6:00 AM". */
private fun prettyStamp(stamp: String): String = runCatching {
    val t = java.time.LocalDateTime.parse(stamp, java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HHmm"))
    t.format(java.time.format.DateTimeFormatter.ofPattern("MMM d, yyyy 'at' h:mm a"))
}.getOrDefault(stamp)
