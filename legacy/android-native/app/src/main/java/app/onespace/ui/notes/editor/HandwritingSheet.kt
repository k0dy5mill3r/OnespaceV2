package app.onespace.ui.notes.editor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import app.onespace.ui.ink.Handwriting

private enum class ReadPhase { DOWNLOADING, READING, READY, EMPTY, FAILED }

/** Reads the chosen handwriting and lets the person fix it up before it goes into the note. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HandwritingSheet(vm: PageEditorViewModel, ids: Set<Long>, onDismiss: () -> Unit) {
    var phase by remember { mutableStateOf(ReadPhase.READING) }
    var text by remember { mutableStateOf("") }
    var keep by remember { mutableStateOf(false) }
    var attempt by remember { mutableStateOf(0) }
    val pageWidth = LocalConfiguration.current.screenWidthDp.toFloat()
    val clipboard = LocalClipboardManager.current
    val strokes = remember(ids) { vm.ink.strokes.map { it.stroke }.filter { it.id in ids } }
    val top = remember(strokes) { strokes.minOfOrNull { s -> (0 until s.count).minOfOrNull { s.y(it) } ?: Float.MAX_VALUE } ?: 0f }

    LaunchedEffect(ids, attempt) {
        phase = if (Handwriting.isReady()) ReadPhase.READING else ReadPhase.DOWNLOADING
        phase = try {
            Handwriting.prepare()
            phase = ReadPhase.READING
            text = Handwriting.recognize(strokes, pageWidth)
            if (text.isBlank()) ReadPhase.EMPTY else ReadPhase.READY
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            ReadPhase.FAILED
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).navigationBarsPadding().imePadding().padding(bottom = 16.dp)) {
            Text("Handwriting to text", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(12.dp))
            when (phase) {
                ReadPhase.DOWNLOADING, ReadPhase.READING -> Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 24.dp)) {
                    CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 3.dp)
                    Spacer(Modifier.width(16.dp))
                    Text(
                        if (phase == ReadPhase.DOWNLOADING) "Getting handwriting recognition ready. This is a one-time download of about 20 MB."
                        else "Reading your handwriting…",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                ReadPhase.FAILED -> {
                    Text(
                        "Couldn't read the handwriting. The first time needs an internet connection to download handwriting recognition.",
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error,
                    )
                    Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.End) {
                        TextButton(onClick = onDismiss) { Text("Close") }
                        Button(onClick = { attempt++ }) { Text("Try again") }
                    }
                }
                ReadPhase.EMPTY -> {
                    Text("No writing found there. Lasso the words you want, or write a little bigger.", style = MaterialTheme.typography.bodyMedium)
                    Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.End) {
                        TextButton(onClick = onDismiss) { Text("Close") }
                    }
                }
                ReadPhase.READY -> {
                    Text("Check it over and fix anything before adding it.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        text, { text = it }, minLines = 3, maxLines = 12, modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
                        Checkbox(keep, { keep = it })
                        Text("Keep the handwriting too", style = MaterialTheme.typography.bodyMedium)
                    }
                    Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                        TextButton(onClick = { clipboard.setText(AnnotatedString(text)); onDismiss() }) { Text("Copy") }
                        Button(onClick = {
                            vm.insertRecognized(text, top)
                            if (!keep) vm.ink.removeStrokes(ids)
                            onDismiss()
                        }, enabled = text.isNotBlank()) { Text("Add to note") }
                    }
                }
            }
        }
    }
}
