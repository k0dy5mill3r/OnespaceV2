package app.onespace.data.transfer

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import java.io.OutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Somewhere to write an export: a ZIP file or a folder the person picked. Paths use "/". */
interface ExportSink {
    fun write(path: String, bytes: ByteArray)
    fun finish() {}
}

class ZipSink(out: OutputStream) : ExportSink {
    private val zip = ZipOutputStream(out.buffered())
    private val written = mutableSetOf<String>()
    override fun write(path: String, bytes: ByteArray) {
        if (!written.add(path)) return
        zip.putNextEntry(ZipEntry(path))
        zip.write(bytes)
        zip.closeEntry()
    }
    override fun finish() = zip.close()
}

/**
 * Writes into a folder picked with the system file picker (a document tree), creating sub-folders
 * as needed and overwriting files that are already there. With [pruneUnwritten], files this sink
 * didn't write are removed afterwards, so a kept copy mirrors the notes exactly. Only the
 * [rootName] folder inside the picked one is ever touched.
 */
class TreeSink(
    private val resolver: ContentResolver,
    treeUri: Uri,
    rootName: String,
    private val pruneUnwritten: Boolean,
) : ExportSink {
    private data class Child(val name: String, val uri: Uri, val isDir: Boolean)

    private val treeUri = treeUri
    private val root: Uri
    private val dirs = mutableMapOf<String, Uri>()
    private val listings = mutableMapOf<Uri, MutableList<Child>>()
    private val written = mutableSetOf<String>()

    init {
        val top = DocumentsContract.buildDocumentUriUsingTree(treeUri, DocumentsContract.getTreeDocumentId(treeUri))
        root = findOrCreate(top, rootName, dir = true)
        dirs[""] = root
    }

    private fun list(dir: Uri): MutableList<Child> = listings.getOrPut(dir) {
        val out = mutableListOf<Child>()
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, DocumentsContract.getDocumentId(dir))
        resolver.query(
            children,
            arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE),
            null, null, null,
        )?.use { c ->
            while (c.moveToNext()) {
                out += Child(c.getString(1), DocumentsContract.buildDocumentUriUsingTree(treeUri, c.getString(0)), c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR)
            }
        }
        out
    }

    private fun findOrCreate(parent: Uri, name: String, dir: Boolean): Uri {
        list(parent).firstOrNull { it.name == name && it.isDir == dir }?.let { return it.uri }
        val mime = if (dir) DocumentsContract.Document.MIME_TYPE_DIR else mimeFor(name)
        val created = DocumentsContract.createDocument(resolver, parent, mime, name) ?: error("Couldn't create $name")
        list(parent) += Child(name, created, dir)
        return created
    }

    private fun dirFor(path: String): Uri {
        if (path.isEmpty()) return root
        dirs[path]?.let { return it }
        val parent = dirFor(path.substringBeforeLast('/', ""))
        return findOrCreate(parent, path.substringAfterLast('/'), dir = true).also { dirs[path] = it }
    }

    override fun write(path: String, bytes: ByteArray) {
        if (!written.add(path)) return
        val dir = dirFor(path.substringBeforeLast('/', ""))
        val file = findOrCreate(dir, path.substringAfterLast('/'), dir = false)
        resolver.openOutputStream(file, "wt")?.use { it.write(bytes) }
    }

    override fun finish() {
        if (!pruneUnwritten) return
        fun prune(dir: Uri, prefix: String) {
            list(dir).toList().forEach { child ->
                val path = if (prefix.isEmpty()) child.name else "$prefix/${child.name}"
                if (child.isDir) {
                    prune(child.uri, path)
                    if (written.none { it.startsWith("$path/") }) runCatching { DocumentsContract.deleteDocument(resolver, child.uri) }
                } else if (path !in written) runCatching { DocumentsContract.deleteDocument(resolver, child.uri) }
            }
        }
        prune(root, "")
    }

    private fun mimeFor(name: String) = when (name.substringAfterLast('.').lowercase()) {
        "md" -> "text/markdown"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        else -> "application/octet-stream"
    }
}

/** A file found in an import source, read on demand. */
class SourceFile(val path: String, val read: () -> ByteArray?, val uri: Uri?)

/** Every file under a picked folder, with paths relative to it. */
fun listTree(resolver: ContentResolver, treeUri: Uri): List<SourceFile> {
    val out = mutableListOf<SourceFile>()
    fun walk(docId: String, prefix: String, depth: Int) {
        if (depth > 12) return
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
        resolver.query(
            children,
            arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE),
            null, null, null,
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0)
                val name = c.getString(1)
                if (name.startsWith(".")) continue
                val path = if (prefix.isEmpty()) name else "$prefix/$name"
                if (c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) walk(id, path, depth + 1)
                else {
                    val uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, id)
                    out += SourceFile(path, { resolver.openInputStream(uri)?.use { it.readBytes() } }, uri)
                }
            }
        }
    }
    walk(DocumentsContract.getTreeDocumentId(treeUri), "", 0)
    return out
}
