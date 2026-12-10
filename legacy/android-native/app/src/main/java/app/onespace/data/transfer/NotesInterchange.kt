package app.onespace.data.transfer

import app.onespace.data.transfer.evernote.parseEnex
import app.onespace.data.transfer.html.parseHtml
import app.onespace.data.transfer.markdown.IMAGE_EXT
import app.onespace.data.transfer.markdown.MdBlock
import app.onespace.data.transfer.markdown.MdImage
import app.onespace.data.transfer.markdown.MdNote
import app.onespace.data.transfer.markdown.cleanImportedTitle
import app.onespace.data.transfer.markdown.decodeUrl
import app.onespace.data.transfer.markdown.encodeUrl
import app.onespace.data.transfer.markdown.escapeStart
import app.onespace.data.transfer.markdown.parseMarkdown
import app.onespace.data.transfer.markdown.safeFileName
import app.onespace.data.transfer.markdown.toMarkdown

import android.content.ContentResolver
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import app.onespace.data.db.BlockEntity
import app.onespace.data.db.BlockType
import app.onespace.data.db.PageEntity
import app.onespace.data.db.isContainer
import androidx.compose.ui.graphics.toArgb
import app.onespace.data.repo.NoteImageStore
import app.onespace.data.repo.PageRepository
import app.onespace.ui.ink.RenderedStroke
import app.onespace.ui.ink.decodeInk
import app.onespace.ui.notes.canvas.ItemKind
import app.onespace.ui.notes.canvas.NoteItem
import app.onespace.ui.notes.canvas.decodeItems
import app.onespace.ui.notes.canvas.encodeItems
import app.onespace.util.newId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.Instant
import java.util.zip.ZipInputStream

data class ExportResult(val pages: Int, val files: Int)
data class ImportResult(val pages: Int, val images: Int, val skipped: Int, val rootPageId: String?)

/** Moves notes in and out of Onespace as Markdown. */
class NotesInterchange(
    private val pages: PageRepository,
    private val images: NoteImageStore,
    private val cacheDir: File,
) {
    // ------------------------------------------------------------ Export

    /**
     * Writes every note as a .md file. A page's sub-pages go in a folder named like the page, next
     * to its .md file (the layout Notion and Obsidian use), pictures go in "attachments" folders, and
     * handwriting is saved as a picture so nothing is lost.
     */
    suspend fun export(sink: ExportSink): ExportResult = withContext(Dispatchers.IO) {
        val all = pages.allPages().filter { it.trashedAt == null }
        val byParent = all.groupBy { it.parentId }
        val names = mutableMapOf<String, String>()
        // Unique, file-safe names among siblings.
        fun nameChildren(parent: String?) {
            val used = mutableSetOf<String>()
            byParent[parent].orEmpty().sortedBy { it.sortOrder }.forEach { p ->
                var n = safeFileName(p.title)
                var i = 2
                while (!used.add(n.lowercase())) n = "${safeFileName(p.title)} ($i)".also { i++ }
                names[p.id] = n
                nameChildren(p.id)
            }
        }
        nameChildren(null)
        var files = 0
        fun dirOf(p: PageEntity): String {
            val chain = generateSequence(p.parentId?.let { id -> all.firstOrNull { it.id == id } }) { q -> q.parentId?.let { id -> all.firstOrNull { it.id == id } } }
                .toList().reversed()
            return chain.joinToString("/") { names[it.id]!! }
        }
        all.forEach { p ->
            val name = names[p.id] ?: return@forEach
            val dir = dirOf(p)
            files += writeMarkdownPage(p, name, if (dir.isEmpty()) "" else "$dir/", all, names, byParent, sink)
        }
        sink.finish()
        ExportResult(all.size, files)
    }

    // ------------------------------------------------------------ Styled export (Word)

    /** One note with its styling, ready for [toDocx] / [toHtml]. Null when the page is gone. */
    suspend fun noteDoc(pageId: String, withPictures: Boolean = true): NoteDoc? = withContext(Dispatchers.IO) {
        val p = pages.get(pageId) ?: return@withContext null
        val all = pages.allPages().associateBy { it.id }
        val tint = app.onespace.ui.theme.Accents[app.onespace.ui.notes.browse.pageTintIndex(p)].light.toArgb() and 0xFFFFFF
        val path = generateSequence(p.parentId?.let { all[it] }) { q -> q.parentId?.let { all[it] } }
            .toList().reversed().joinToString(" › ") { it.title.ifBlank { "Untitled" } }
        val fmt = java.time.format.DateTimeFormatter.ofPattern("MMM d, yyyy")
        val edited = "Edited " + Instant.ofEpochMilli(p.updatedAt).atZone(java.time.ZoneId.systemDefault()).format(fmt)
        val blocks = pages.blocksFor(pageId)
        val parts = mutableListOf<DocPart>()
        blocks.forEachIndexed { i, b ->
            val colored = app.onespace.ui.notes.editor.isProjectLine(b.id)
            when (b.type) {
                BlockType.IMAGE -> if (withPictures) docImage(images.fileFor(b.text), null)?.let { parts += DocPart.Picture(it) }
                BlockType.LINK -> parts += DocPart.Link(b.text, b.text)
                BlockType.PAGE -> {
                    val child = b.childPageId?.let { all[it] } ?: return@forEachIndexed
                    parts += DocPart.Line(BlockType.PAGE, child.title.ifBlank { "Untitled" }, colored = colored)
                }
                else -> {
                    var n = 0
                    if (b.type == BlockType.NUMBERED) {
                        n = 1
                        var j = i - 1
                        while (j >= 0) {
                            val q = blocks[j]
                            if (q.indent > b.indent) { j--; continue }
                            if (q.indent == b.indent && q.type == BlockType.NUMBERED) { n++; j--; continue }
                            break
                        }
                    }
                    parts += DocPart.Line(b.type, b.text, b.checked, b.indent, n, colored)
                }
            }
        }
        val extras = mutableListOf<DocPart>()
        decodeItems(pages.items(pageId)).sortedWith(compareBy({ it.y }, { it.x })).forEach { item ->
            when (item.kind) {
                ItemKind.TEXT -> if (item.text.isNotBlank()) extras += DocPart.Line(BlockType.PARAGRAPH, item.text)
                ItemKind.IMAGE -> if (withPictures) docImage(images.fileFor(item.file), item.w)?.let { extras += DocPart.Picture(it) }
            }
        }
        val ink = if (withPictures) pages.ink(pageId).let { data ->
            val strokes = decodeInk(data)
            renderInk(data)?.let { png ->
                val right = strokes.maxOf { RenderedStroke(it).bounds.right } + 24f
                val bmp = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
                android.graphics.BitmapFactory.decodeByteArray(png, 0, png.size, bmp)
                DocImage(png, "png", bmp.outWidth, bmp.outHeight, right)
            }
        } else null
        NoteDoc(p.title, p.icon, tint, path, edited, parts, extras, ink)
    }

    /** A picture for a document, as PNG or JPEG (what every office app reads), at [widthDp] or its natural width. */
    private fun docImage(f: File, widthDp: Float?): DocImage? {
        if (!f.exists()) return null
        val bytes = f.readBytes()
        val opts = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
        if (opts.outWidth <= 0 || opts.outHeight <= 0) return null
        val isPng = bytes.size > 4 && bytes[0] == 0x89.toByte() && bytes[1] == 'P'.code.toByte()
        val isJpeg = bytes.size > 2 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte()
        val (data, ext) = when {
            isPng -> bytes to "png"
            isJpeg -> bytes to "jpg"
            else -> {
                val bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
                ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.PNG, 100, it); bmp.recycle() }.toByteArray() to "png"
            }
        }
        return DocImage(data, ext, opts.outWidth, opts.outHeight, widthDp ?: 360f)
    }

    /**
     * Writes every note as a Word document, keeping its styling, in folders that match the
     * notebooks and folders it sits in.
     */
    suspend fun exportWord(sink: ExportSink): ExportResult = withContext(Dispatchers.IO) {
        val all = pages.allPages().filter { it.trashedAt == null }
        val byId = all.associateBy { it.id }
        val used = mutableMapOf<String, MutableSet<String>>()
        var notes = 0
        all.filter { !it.isContainer }.sortedBy { it.sortOrder }.forEach { p ->
            val dir = generateSequence(p.parentId?.let { byId[it] }) { q -> q.parentId?.let { byId[it] } }
                .toList().reversed().joinToString("/") { safeFileName(it.title) }
            val taken = used.getOrPut(dir) { mutableSetOf() }
            var name = safeFileName(p.title)
            var i = 2
            while (!taken.add(name.lowercase())) name = "${safeFileName(p.title)} ($i)".also { i++ }
            val doc = noteDoc(p.id) ?: return@forEach
            sink.write((if (dir.isEmpty()) "" else "$dir/") + "$name.docx", doc.toDocx())
            notes++
        }
        sink.finish()
        ExportResult(notes, notes)
    }

    /**
     * Writes one page as "[prefix][name].md" plus its pictures and handwriting in "[prefix]attachments/".
     * Returns how many files it wrote.
     */
    private suspend fun writeMarkdownPage(
        p: PageEntity,
        name: String,
        prefix: String,
        all: List<PageEntity>,
        names: Map<String, String>,
        byParent: Map<String?, List<PageEntity>>,
        sink: ExportSink,
    ): Int {
        var files = 0
        val blocks = pages.blocksFor(p.id)
        val linked = mutableSetOf<String>()
        val md = blocks.mapNotNull { b ->
            if (b.type == BlockType.PAGE) {
                val child = b.childPageId?.let { id -> all.firstOrNull { it.id == id } } ?: return@mapNotNull null
                linked += child.id
                MdBlock(BlockType.PAGE, child.title.ifBlank { "Untitled" }, childRef = "$name/${names[child.id]}.md")
            } else if (b.type == BlockType.IMAGE) {
                // A picture in the text goes in the attachments folder, linked right where it sits.
                val f = images.fileFor(b.text)
                if (!f.exists()) return@mapNotNull null
                sink.write("${prefix}attachments/${b.text}", f.readBytes()); files++
                MdBlock(BlockType.IMAGE, "attachments/${b.text}")
            } else MdBlock(b.type, b.text, b.checked, b.indent)
        }.toMutableList()
        byParent[p.id].orEmpty().filter { it.id !in linked }.sortedBy { it.sortOrder }.forEach { child ->
            md += MdBlock(BlockType.PAGE, child.title.ifBlank { "Untitled" }, childRef = "$name/${names[child.id]}.md")
        }
        // Free text boxes and pictures, then handwriting, after the typed content.
        val extra = mutableListOf<String>()
        decodeItems(pages.items(p.id)).sortedBy { it.y }.forEach { item ->
            when (item.kind) {
                ItemKind.TEXT -> if (item.text.isNotBlank()) extra += escapeStart(item.text).split('\n').joinToString("  \n")
                ItemKind.IMAGE -> {
                    val f = images.fileFor(item.file)
                    if (f.exists()) {
                        sink.write("${prefix}attachments/${item.file}", f.readBytes()); files++
                        extra += "![](attachments/${encodeUrl(item.file)})"
                    }
                }
            }
        }
        renderInk(pages.ink(p.id))?.let { png ->
            val file = "${name.take(40)}-handwriting-${p.id.take(6)}.png"
            sink.write("${prefix}attachments/$file", png); files++
            extra += "![Handwriting](attachments/${encodeUrl(file)})"
        }
        val front = linkedMapOf(
            "title" to p.title,
            "created" to Instant.ofEpochMilli(p.createdAt).toString(),
            "updated" to Instant.ofEpochMilli(p.updatedAt).toString(),
        )
        p.icon?.let { front["icon"] = it }
        p.coverColor?.let { c -> app.onespace.ui.theme.Accents.getOrNull(c)?.let { front["color"] = it.name } }
        if (p.isFavorite) front["pinned"] = "true"
        front["onespace-id"] = p.id
        sink.write("$prefix$name.md", toMarkdown(md, front, extra).toByteArray())
        return files + 1
    }

    /**
     * One note as Markdown, for sharing: the .md text and, when it has pictures or handwriting,
     * those files under "attachments/".
     */
    suspend fun noteMarkdown(pageId: String): Pair<String, Map<String, ByteArray>>? = withContext(Dispatchers.IO) {
        val p = pages.get(pageId) ?: return@withContext null
        val name = safeFileName(p.title)
        val out = linkedMapOf<String, ByteArray>()
        val sink = object : ExportSink { override fun write(path: String, bytes: ByteArray) { out[path] = bytes } }
        writeMarkdownPage(p, name, "", listOf(p), mapOf(p.id to name), emptyMap(), sink)
        val md = out.remove("$name.md")?.toString(Charsets.UTF_8) ?: return@withContext null
        md to out
    }

    /** Draws a page's handwriting onto a white picture, or null when there is none. */
    private fun renderInk(ink: String): ByteArray? {
        val strokes = decodeInk(ink).map { RenderedStroke(it) }
        if (strokes.isEmpty()) return null
        val right = strokes.maxOf { it.bounds.right } + 24f
        val bottom = strokes.maxOf { it.bounds.bottom } + 24f
        // Sharp, but never bigger than about 16 million pixels, so a long page can't run out of memory.
        val scale = minOf(2f, kotlin.math.sqrt(16_000_000f / (right * bottom).coerceAtLeast(1f)), 16384f / bottom, 4096f / right)
        val w = (right * scale).toInt().coerceIn(1, 4096)
        val h = (bottom * scale).toInt().coerceIn(1, 16384)
        val img = ImageBitmap(w, h)
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(img), Size(w.toFloat(), h.toFloat())) {
            drawRect(Color.White)
            scale(scale, scale, pivot = androidx.compose.ui.geometry.Offset.Zero) { strokes.forEach { it.draw(this, dark = false) } }
        }
        return ByteArrayOutputStream().also { img.asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    // ------------------------------------------------------------ Import

    /** Imports a picked folder (an Obsidian vault, an unzipped Notion or Bear export, Joplin's Markdown export…). */
    suspend fun importTree(resolver: ContentResolver, treeUri: Uri, label: String): ImportResult = withContext(Dispatchers.IO) {
        importFiles(resolver, listTree(resolver, treeUri), label)
    }

    /** Imports picked files: .zip exports, .md/.txt notes, Evernote .enex, Google Keep .json or .html. */
    suspend fun importDocuments(resolver: ContentResolver, uris: List<Pair<Uri, String>>, label: String): ImportResult = withContext(Dispatchers.IO) {
        val files = mutableListOf<SourceFile>()
        uris.forEach { (uri, name) ->
            if (name.lowercase().endsWith(".zip")) files += unzip(resolver, uri)
            else files += SourceFile(name, { resolver.openInputStream(uri)?.use { it.readBytes() } }, uri)
        }
        importFiles(resolver, files, label)
    }

    private fun unzip(resolver: ContentResolver, uri: Uri): List<SourceFile> {
        val dir = File(cacheDir, "import-${System.currentTimeMillis()}").apply { mkdirs() }
        val out = mutableListOf<SourceFile>()
        resolver.openInputStream(uri)?.use { raw ->
            ZipInputStream(raw.buffered()).use { zip ->
                var e = zip.nextEntry
                while (e != null) {
                    val path = e.name.trimStart('/')
                    if (!e.isDirectory && !path.contains("..") && !path.split('/').any { it.startsWith(".") || it == "__MACOSX" }) {
                        val ext = path.substringAfterLast('.').lowercase()
                        if (ext == "zip") {
                            // Notion sometimes nests the real export in a second zip.
                            val inner = File(dir, newId() + ".zip").apply { outputStream().use { zip.copyTo(it) } }
                            out += unzip(resolver, Uri.fromFile(inner))
                        } else if (ext in NOTE_EXT || ext in IMAGE_EXT || ext == "json" || ext == "enex") {
                            val f = File(dir, newId() + "." + ext).apply { outputStream().use { zip.copyTo(it) } }
                            out += SourceFile(path, { f.readBytes() }, Uri.fromFile(f))
                        }
                    }
                    e = zip.nextEntry
                }
            }
        }
        return out
    }

    private suspend fun importFiles(resolver: ContentResolver, files: List<SourceFile>, label: String): ImportResult {
        val stats = Stats()
        if (files.isEmpty()) return ImportResult(0, 0, 0, null)
        // Strip a shared top folder ("Takeout/Keep", "Export-1234"), so the structure starts where the notes do.
        val common = files.map { it.path.substringBeforeLast('/', "") }.reduce { a, b -> commonPrefix(a, b) }
        val rel = files.map { f -> SourceFile(f.path.removePrefix(common).trimStart('/'), f.read, f.uri) }
        val byPath = rel.associateBy { it.path }
        val byName = rel.groupBy { it.path.substringAfterLast('/').lowercase() }

        val root = pages.createPage(title = label, icon = "📥", linkInParent = false)
        stats.pages++

        // Evernote and Google Keep come as their own formats; everything else is a Markdown tree.
        val enex = rel.filter { it.path.lowercase().endsWith(".enex") }
        val keep = rel.filter { it.path.lowercase().endsWith(".json") }.mapNotNull { f -> parseKeep(f)?.let { f to it } }
        val noteFiles = rel.filter { it.path.substringAfterLast('.').lowercase() in NOTE_EXT }

        val rootChildren = mutableListOf<String>()
        enex.forEach { f ->
            val notes = parseEnex(f.read()?.toString(Charsets.UTF_8).orEmpty())
            val book = pages.createPage(parentId = root, title = cleanImportedTitle(f.path), icon = "🐘", linkInParent = false, folder = true)
            stats.pages++
            rootChildren += book
            val kids = notes.map { n ->
                val id = pages.createPage(parentId = book, title = n.title, linkInParent = false)
                stats.pages++
                pages.replaceContent(id, n.blocks.toEntities(id))
                id
            }
            pages.replaceContent(book, kids.mapIndexed { i, k -> BlockEntity(newId(), book, BlockType.PAGE, "", childPageId = k, sortOrder = i + 1.0) })
        }
        if (keep.isNotEmpty()) {
            val folder = pages.createPage(parentId = root, title = "Google Keep", icon = "💡", linkInParent = false, folder = true)
            stats.pages++
            rootChildren += folder
            val kids = keep.map { (f, n) ->
                val id = pages.createPage(parentId = folder, title = n.title.ifBlank { cleanImportedTitle(f.path) }, linkInParent = false)
                stats.pages++
                val items = n.images.mapNotNull { img -> resolveImage(resolver, img, f.path, byPath, byName) }
                pages.replaceContent(id, n.blocks.toEntities(id), placeImages(items, n.blocks.size, stats))
                id
            }
            pages.replaceContent(folder, kids.mapIndexed { i, k -> BlockEntity(newId(), folder, BlockType.PAGE, "", childPageId = k, sortOrder = i + 1.0) })
        }

        // Markdown tree: create every page first so links between them can be resolved.
        val created = mutableMapOf<String, String>() // note path -> page id
        val folderPages = mutableMapOf<String, String>() // dir path -> page id
        fun notesIn(dir: String) = noteFiles.filter { it.path.substringBeforeLast('/', "") == dir }.sortedBy { it.path.lowercase() }
        fun subdirsOf(dir: String) = noteFiles.map { it.path.substringBeforeLast('/', "") }
            .filter { d -> d != dir && (if (dir.isEmpty()) true else d.startsWith("$dir/")) }
            .map { d -> (if (dir.isEmpty()) d else d.removePrefix("$dir/")).substringBefore('/') }
            .distinct().sortedBy { it.lowercase() }
        suspend fun build(dir: String, parentId: String): List<String> {
            val made = mutableListOf<String>()
            notesIn(dir).forEach { f ->
                val id = pages.createPage(parentId = parentId, title = cleanImportedTitle(f.path), linkInParent = false)
                stats.pages++
                created[f.path] = id
                made += id
            }
            subdirsOf(dir).forEach { sub ->
                val subPath = if (dir.isEmpty()) sub else "$dir/$sub"
                // "Page.md" + "Page/" (Notion, Onespace) means the folder holds that page's sub-pages.
                val owner = notesIn(dir).firstOrNull { cleanImportedTitle(it.path).equals(cleanImportedTitle(sub), ignoreCase = true) }
                if (owner != null) build(subPath, created[owner.path]!!)
                else {
                    val folder = pages.createPage(parentId = parentId, title = cleanImportedTitle(sub), icon = "📁", linkInParent = false, folder = true)
                    stats.pages++
                    folderPages[subPath] = folder
                    made += folder
                    val kids = build(subPath, folder)
                    pages.replaceContent(folder, kids.mapIndexed { i, k -> BlockEntity(newId(), folder, BlockType.PAGE, "", childPageId = k, sortOrder = i + 1.0) })
                }
            }
            return made
        }
        rootChildren += build("", root)

        // Then fill each page, turning links to imported .md files into sub-page links.
        val childrenOf = mutableMapOf<String, MutableList<String>>()
        pages.allPages().forEach { p -> p.parentId?.let { childrenOf.getOrPut(it) { mutableListOf() } += p.id } }
        noteFiles.forEach { f ->
            val id = created[f.path] ?: return@forEach
            val raw = f.read()?.toString(Charsets.UTF_8)
            if (raw == null) { stats.skipped++; return@forEach }
            val dir = f.path.substringBeforeLast('/', "")
            val ext = f.path.substringAfterLast('.').lowercase()
            val note = if (ext == "html" || ext == "htm") MdNote(parseHtml(raw), htmlImages(raw), emptyMap()) else parseMarkdown(raw)
            val title = cleanImportedTitle(f.path)
            val blocks = note.blocks.toMutableList()
            if (blocks.firstOrNull()?.let { it.type == BlockType.H1 && it.text.trim().equals(title, ignoreCase = true) } == true) blocks.removeAt(0)
            val linked = mutableSetOf<String>()
            val entities = blocks.mapIndexedNotNull { i, b ->
                if (b.type == BlockType.PAGE) {
                    val target = b.childRef?.let { ref -> resolvePath(dir, ref) }?.let { created[it] }
                    if (target != null && target !in linked) {
                        linked += target
                        BlockEntity(newId(), id, BlockType.PAGE, "", childPageId = target, sortOrder = i + 1.0)
                    } else BlockEntity(newId(), id, BlockType.PARAGRAPH, "[${b.text}](${b.childRef?.let(::encodeUrl).orEmpty()})", sortOrder = i + 1.0)
                } else if (b.type == BlockType.IMAGE) {
                    // A picture on its own line stays right there in the text.
                    resolveImage(resolver, MdImage(b.text, ""), f.path, byPath, byName)?.let { stored ->
                        stats.images++
                        BlockEntity(newId(), id, BlockType.IMAGE, stored.file, sortOrder = i + 1.0)
                    }
                } else BlockEntity(newId(), id, b.type, b.text, b.checked, b.indent, sortOrder = i + 1.0)
            }.toMutableList()
            // Sub-pages that the note didn't link to get a link at the end, so none are hidden.
            childrenOf[id].orEmpty().filter { it !in linked }.forEach { k ->
                entities += BlockEntity(newId(), id, BlockType.PAGE, "", childPageId = k, sortOrder = entities.size + 1.0)
            }
            val inline = blocks.filter { it.type == BlockType.IMAGE }.map { it.text }.toSet()
            val pics = note.images.filter { it.path !in inline }.mapNotNull { img -> resolveImage(resolver, img, f.path, byPath, byName) }
            pages.replaceContent(id, entities, if (pics.isEmpty()) null else placeImages(pics, entities.size, stats))
            // What Onespace wrote in the front matter: the note's icon, color and pin.
            note.frontMatter["icon"]?.takeIf { it.isNotBlank() && it.length <= 16 }?.let { pages.setIcon(id, it) }
            note.frontMatter["color"]?.let { c -> app.onespace.ui.theme.Accents.indexOfFirst { it.name.equals(c, ignoreCase = true) }.takeIf { it >= 0 }?.let { pages.setCover(id, it) } }
            if (note.frontMatter["pinned"] == "true") pages.setFavorite(id, true)
        }
        pages.replaceContent(root, rootChildren.mapIndexed { i, k -> BlockEntity(newId(), root, BlockType.PAGE, "", childPageId = k, sortOrder = i + 1.0) })
        File(cacheDir.path).listFiles()?.filter { it.name.startsWith("import-") }?.forEach { it.deleteRecursively() }
        pages.tidyContainers()
        return ImportResult(stats.pages, stats.images, stats.skipped, root)
    }

    private class Stats { var pages = 0; var images = 0; var skipped = 0 }

    private fun List<MdBlock>.toEntities(pageId: String) = filter { it.type != BlockType.IMAGE }.mapIndexed { i, b ->
        BlockEntity(newId(), pageId, if (b.type == BlockType.PAGE) BlockType.PARAGRAPH else b.type, b.text, b.checked, b.indent, sortOrder = i + 1.0)
    }

    private suspend fun resolveImage(
        resolver: ContentResolver,
        img: MdImage,
        notePath: String,
        byPath: Map<String, SourceFile>,
        byName: Map<String, List<SourceFile>>,
    ): app.onespace.data.repo.StoredImage? {
        if (img.path.startsWith("http://") || img.path.startsWith("https://") || img.path.startsWith("data:")) return null
        val dir = notePath.substringBeforeLast('/', "")
        val file = byPath[resolvePath(dir, img.path)]
            ?: byName[img.path.substringAfterLast('/').lowercase()]?.firstOrNull() // Obsidian links by file name alone
            ?: return null
        val uri = file.uri ?: return null
        return images.import(resolver, uri)
    }

    /** Stacks imported pictures below the typed text, at a readable width. */
    private fun placeImages(pics: List<app.onespace.data.repo.StoredImage>, blockCount: Int, stats: Stats): String {
        var y = 90f + blockCount * 34f
        val items = pics.map { s ->
            val w = 300f
            val h = w * s.aspect
            NoteItem(newId(), ItemKind.IMAGE, 24f, y, w, h, file = s.file).also { y += h + 16f; stats.images++ }
        }
        return encodeItems(items)
    }

    private fun htmlImages(html: String) = Regex("""<img[^>]+src="([^"]+)"""").findAll(html).map { MdImage(decodeUrl(it.groupValues[1]), "") }.toList()

    private data class KeepNote(val title: String, val blocks: List<MdBlock>, val images: List<MdImage>)

    private fun parseKeep(f: SourceFile): KeepNote? {
        val text = f.read()?.toString(Charsets.UTF_8) ?: return null
        val obj = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return null
        if ("textContent" !in obj && "listContent" !in obj) return null
        if (obj["isTrashed"]?.jsonPrimitive?.booleanOrNull == true) return null
        val blocks = mutableListOf<MdBlock>()
        obj["textContent"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { blocks += parseMarkdown(it).blocks }
        obj["listContent"]?.jsonArray?.forEach { el ->
            val o = el as? JsonObject ?: return@forEach
            blocks += MdBlock(BlockType.TODO, o["text"]?.jsonPrimitive?.contentOrNull.orEmpty(), checked = o["isChecked"]?.jsonPrimitive?.booleanOrNull == true)
        }
        val imgs = obj["attachments"]?.jsonArray?.mapNotNull { (it as? JsonObject)?.get("filePath")?.jsonPrimitive?.contentOrNull?.let { p -> MdImage(p, "") } }.orEmpty()
        return KeepNote(obj["title"]?.jsonPrimitive?.contentOrNull.orEmpty(), blocks, imgs)
    }

    companion object {
        val NOTE_EXT = setOf("md", "markdown", "txt", "html", "htm")
    }
}

/** Joins a link to the folder of the note it's in, resolving "./" and "../". */
fun resolvePath(dir: String, rawLink: String): String {
    // Links may still be percent-encoded ("My%20note.md"); files on disk aren't.
    val link = if ('%' in rawLink) decodeUrl(rawLink) else rawLink
    val parts = (if (link.startsWith("/")) emptyList() else dir.split('/').filter { it.isNotEmpty() }).toMutableList()
    link.split('/').forEach { seg ->
        when (seg) {
            "", "." -> {}
            ".." -> if (parts.isNotEmpty()) parts.removeAt(parts.lastIndex)
            else -> parts += seg
        }
    }
    return parts.joinToString("/")
}

private fun commonPrefix(a: String, b: String): String {
    val pa = a.split('/').filter { it.isNotEmpty() }
    val pb = b.split('/').filter { it.isNotEmpty() }
    return pa.zip(pb).takeWhile { (x, y) -> x == y }.joinToString("/") { it.first }
}
