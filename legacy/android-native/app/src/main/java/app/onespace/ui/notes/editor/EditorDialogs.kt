package app.onespace.ui.notes.editor








import androidx.compose.material3.OutlinedTextField

import androidx.compose.material3.AlertDialog




import app.onespace.ui.ink.label
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier

/** Asks for a web address for a new link card, filled in from the clipboard when it holds one. */
@Composable
internal fun LinkPrompt(onCancel: () -> Unit, onSubmit: (String) -> Boolean) {
    val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
    var text by remember {
        mutableStateOf(clipboard.getText()?.text?.trim()?.takeIf { app.onespace.data.links.normalizeUrl(it) != null }.orEmpty())
    }
    var wrong by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("Add a link or video") },
        text = {
            OutlinedTextField(
                text, { text = it; wrong = false },
                label = { Text("Web address") }, placeholder = { Text("https://…") }, singleLine = true,
                isError = wrong,
                supportingText = { Text(if (wrong) "That doesn't look like a web address." else "A YouTube link shows the video.") },
                modifier = Modifier.fillMaxWidth(),
            )
        },
        confirmButton = { TextButton(onClick = { if (!onSubmit(text)) wrong = true }, enabled = text.isNotBlank()) { Text("Add") } },
        dismissButton = { TextButton(onClick = onCancel) { Text("Cancel") } },
    )
}
