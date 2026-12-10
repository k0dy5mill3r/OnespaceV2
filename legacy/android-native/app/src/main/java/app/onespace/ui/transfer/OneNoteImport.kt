package app.onespace.ui.transfer

import android.content.ActivityNotFoundException
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.onespace.AppContainer
import app.onespace.data.transfer.onenote.GraphException
import app.onespace.data.transfer.onenote.MicrosoftAuth
import app.onespace.data.transfer.onenote.OnNotebook
import app.onespace.data.transfer.onenote.OneNoteClient
import app.onespace.data.transfer.onenote.OneNoteImporter
import app.onespace.data.transfer.onenote.OneNoteProgress
import app.onespace.data.transfer.onenote.OneNotePending
import app.onespace.data.transfer.onenote.OneNoteResult
import app.onespace.ui.components.containerViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

sealed interface OneNoteStep {
    data object Idle : OneNoteStep
    /** The app has no Microsoft registration built in yet (only while setting it up). */
    data object NeedsAppId : OneNoteStep
    data object SigningIn : OneNoteStep
    data object Loading : OneNoteStep
    data class Pick(val notebooks: List<OnNotebook>, val account: String?, val pending: Int = 0) : OneNoteStep
    data class Importing(val progress: OneNoteProgress) : OneNoteStep
    data class Done(val title: String, val body: String, val rootPageId: String? = null) : OneNoteStep
}

class OneNoteImportViewModel(private val c: AppContainer) : ViewModel() {
    val step = MutableStateFlow<OneNoteStep>(OneNoteStep.Idle)
    private val auth = c.microsoftAuth
    private val pending = OneNotePending(c.app)
    private val client = OneNoteClient { auth.token() }.apply {
        onThrottled = { secs ->
            (step.value as? OneNoteStep.Importing)?.let { s ->
                val wait = if (secs >= 90) "${(secs + 30) / 60} minutes" else "$secs seconds"
                step.value = s.copy(progress = s.progress.copy(label = "Microsoft asked Onespace to slow down. Continuing in $wait…"))
            }
        }
    }
    private var job: Job? = null
    private var wanted = false

    init {
        viewModelScope.launch {
            auth.state.collect { s ->
                when (s) {
                    is MicrosoftAuth.State.SignedIn -> if (step.value == OneNoteStep.SigningIn || step.value == OneNoteStep.Idle && wanted) loadNotebooks(s.account)
                    is MicrosoftAuth.State.Failed -> if (step.value == OneNoteStep.SigningIn) step.value = OneNoteStep.Done("Couldn't sign in", s.message)
                    MicrosoftAuth.State.SignedOut -> if (step.value == OneNoteStep.SigningIn) step.value = OneNoteStep.Idle
                    MicrosoftAuth.State.Waiting -> Unit
                }
            }
        }
    }

    /** Starts the flow; returns the browser intent to launch when a sign-in is needed. */
    fun start(): android.content.Intent? {
        wanted = true
        (auth.state.value as? MicrosoftAuth.State.SignedIn)?.let { loadNotebooks(it.account); return null }
        val id = auth.appClientId ?: run { step.value = OneNoteStep.NeedsAppId; return null }
        step.value = OneNoteStep.SigningIn
        return auth.signInIntent(id)
    }

    fun saveAppId(id: String): android.content.Intent? {
        auth.clientIdOverride = id
        step.value = OneNoteStep.Idle
        return start()
    }

    private fun loadNotebooks(account: String?) {
        step.value = OneNoteStep.Loading
        job?.cancel()
        job = viewModelScope.launch {
            step.value = runCatching { client.notebooks() }.fold(
                onSuccess = { list ->
                    if (list.isEmpty()) OneNoteStep.Done("No notebooks found", "This Microsoft account doesn't have any OneNote notebooks. If yours are in a different account, sign out and try again.")
                    else OneNoteStep.Pick(list, account, pending.count)
                },
                onFailure = { OneNoteStep.Done("Couldn't read OneNote", it.message ?: "Something went wrong talking to Microsoft.") },
            )
        }
    }

    fun import(selected: List<OnNotebook>) {
        if (selected.isEmpty()) return
        launchImport { importer -> importer.import(client, selected) { p -> step.value = OneNoteStep.Importing(p) } }
    }

    /** Fetches just the pages an earlier import couldn't read. */
    fun resume() = launchImport { importer -> importer.resume(client) { p -> step.value = OneNoteStep.Importing(p) } }

    private fun launchImport(work: suspend (OneNoteImporter) -> OneNoteResult) {
        step.value = OneNoteStep.Importing(OneNoteProgress("Starting…", 0, 0))
        job?.cancel()
        job = viewModelScope.launch {
            val importer = OneNoteImporter(c.pages, c.images, c.app.contentResolver, c.app.cacheDir, pending)
            step.value = runCatching { work(importer) }.fold(
                onSuccess = { r -> OneNoteStep.Done(if (r.pagesMissed == 0) "Import finished" else "Import finished, with gaps", summary(r), r.rootPageId) },
                onFailure = { e ->
                    val left = pending.count
                    OneNoteStep.Done(
                        "Import stopped",
                        (e.message ?: "Something went wrong.") + " Pages already copied are kept." +
                            if (left > 0) " Open Import from OneNote again to fetch the $left page${if (left == 1) "" else "s"} still missing." else "",
                    )
                },
            )
            c.markdownMirror.syncSoon()
        }
    }

    private fun summary(r: OneNoteResult): String = buildString {
        fun n(count: Int, one: String) = "$count $one${if (count == 1) "" else "s"}"
        if (r.rootPageId != null) {
            val notes = (r.pages - 1).coerceAtLeast(0)
            append("Brought in ${n(notes, "page")}")
            if (r.images > 0) append(" and ${n(r.images, "picture")}")
            append(", with the same notebooks, sections and sub-pages as in OneNote.")
        } else {
            append("Filled in ${n(r.resumed, "page")}")
            if (r.images > 0) append(" and ${n(r.images, "picture")}")
            append(".")
        }
        if (r.pagesMissed > 0) {
            append("\n\n${n(r.pagesMissed, "page")} came in as titles only, because OneNote didn't send their contents")
            append(r.error?.let { " (\"${it.trimEnd('.')}\")." } ?: ".")
            append(" Onespace remembers them: open Import from OneNote again later, and choose Finish to fetch just those.")
        }
        if (r.imagesMissed > 0) append("\n\n${n(r.imagesMissed, "picture")} couldn't be downloaded.")
    }

    fun signOut() { auth.signOut(); step.value = OneNoteStep.Idle; wanted = false }

    fun close() {
        if (step.value is OneNoteStep.Importing) return
        job?.cancel(); wanted = false
        step.value = OneNoteStep.Idle
    }
}

/** "Import from OneNote": sign in with Microsoft, pick notebooks, watch them come in. */
@Composable
fun OneNoteImportFlow(vm: OneNoteImportViewModel, onOpenPage: (String) -> Unit) {
    val ctx = LocalContext.current
    val step by vm.step.collectAsStateWithLifecycle()
    fun launch(intent: android.content.Intent?) {
        if (intent == null) return
        try { ctx.startActivity(intent) } catch (_: ActivityNotFoundException) { vm.close() }
    }

    when (val s = step) {
        OneNoteStep.Idle -> Unit
        OneNoteStep.NeedsAppId -> {
            var id by remember { mutableStateOf("") }
            AlertDialog(
                onDismissRequest = vm::close,
                title = { Text("Connect Onespace to Microsoft") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("One-time setup for this build: paste the Application (client) ID from the Onespace app registration in Microsoft Entra.")
                        OutlinedTextField(id, { id = it.trim() }, label = { Text("Application (client) ID") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    }
                },
                confirmButton = { Button(onClick = { launch(vm.saveAppId(id)) }, enabled = id.length >= 32) { Text("Continue") } },
                dismissButton = { TextButton(onClick = vm::close) { Text("Cancel") } },
            )
        }
        OneNoteStep.SigningIn, OneNoteStep.Loading -> AlertDialog(
            onDismissRequest = vm::close,
            confirmButton = {},
            dismissButton = { TextButton(onClick = vm::close) { Text("Cancel") } },
            text = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp)
                    Spacer(Modifier.width(16.dp))
                    Text(if (s == OneNoteStep.SigningIn) "Finish signing in to Microsoft in your browser…" else "Finding your notebooks…")
                }
            },
        )
        is OneNoteStep.Pick -> NotebookPicker(s, onCancel = vm::close, onSignOut = vm::signOut, onImport = vm::import, onResume = vm::resume)
        is OneNoteStep.Importing -> {
            // Big imports can take a while (Microsoft limits the pace), so the screen stays on.
            val view = LocalView.current
            DisposableEffect(view) { view.keepScreenOn = true; onDispose { view.keepScreenOn = false } }
            ImportingDialog(s)
        }
        is OneNoteStep.Done -> AlertDialog(
            onDismissRequest = vm::close,
            title = { Text(s.title) },
            text = { Text(s.body) },
            confirmButton = {
                if (s.rootPageId != null) TextButton(onClick = { vm.close(); onOpenPage(s.rootPageId) }) { Text("Open") }
                else TextButton(onClick = vm::close) { Text("OK") }
            },
            dismissButton = { if (s.rootPageId != null) TextButton(onClick = vm::close) { Text("Close") } },
        )
    }
}

@Composable
private fun ImportingDialog(s: OneNoteStep.Importing) {
    AlertDialog(
        onDismissRequest = {},
        confirmButton = {},
        title = { Text("Importing from OneNote") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val p = s.progress
                if (p.total > 0) {
                    LinearProgressIndicator(progress = { p.done / p.total.toFloat() }, modifier = Modifier.fillMaxWidth())
                    Text("Page ${p.done} of ${p.total}", style = MaterialTheme.typography.labelLarge)
                    Text(p.label, maxLines = 3, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                    Text(p.label)
                }
                Text("Keep Onespace open until it's done.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
    )
}

@Composable
private fun NotebookPicker(s: OneNoteStep.Pick, onCancel: () -> Unit, onSignOut: () -> Unit, onImport: (List<OnNotebook>) -> Unit, onResume: () -> Unit) {
    var selected by remember(s) { mutableStateOf(s.notebooks.map { it.id }.toSet()) }
    ModalBottomSheet(onDismissRequest = onCancel, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp)) {
            Text("Choose notebooks", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 24.dp))
            Row(Modifier.padding(horizontal = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    s.account?.let { "Signed in as $it" } ?: "Signed in to Microsoft",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                TextButton(onClick = onSignOut) { Text("Use another account") }
            }
            if (s.pending > 0) Card(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "${s.pending} page${if (s.pending == 1) "" else "s"} from an earlier import came in as titles only.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Button(onClick = onResume) { Text("Finish those pages") }
                }
            }
            LazyColumn(Modifier.heightIn(max = 420.dp)) {
                items(s.notebooks, key = { it.id }) { nb ->
                    val on = nb.id in selected
                    Row(
                        Modifier.fillMaxWidth().clickable { selected = if (on) selected - nb.id else selected + nb.id }.padding(horizontal = 16.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(on, { selected = if (on) selected - nb.id else selected + nb.id })
                        Text("📓", modifier = Modifier.padding(end = 10.dp))
                        Text(nb.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                "Each notebook keeps its sections, section groups, pages and sub-pages. Text, lists, to-dos, tables, pictures and handwriting come along.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 24.dp),
            )
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onCancel) { Text("Cancel") }
                Spacer(Modifier.width(8.dp))
                Button(onClick = { onImport(s.notebooks.filter { it.id in selected }) }, enabled = selected.isNotEmpty()) {
                    Text(if (selected.size == 1) "Import 1 notebook" else "Import ${selected.size} notebooks")
                }
            }
        }
    }
}

/** The view model for the flow, shared by the sheet that starts it. */
@Composable
fun rememberOneNoteImport(): OneNoteImportViewModel = containerViewModel { OneNoteImportViewModel(it) }

/** Starts the OneNote import from a button. */
@Composable
fun oneNoteStarter(vm: OneNoteImportViewModel): () -> Unit {
    val ctx = LocalContext.current
    return remember(vm) {
        {
            vm.start()?.let { intent -> try { ctx.startActivity(intent) } catch (_: ActivityNotFoundException) { vm.close() } }
        }
    }
}

