package app.onespace.device;

import android.content.ContentResolver;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Folders the person chose, through Android's document providers. A folder's id is its address. */
final class Folders {

    private static final int READ_WRITE = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final String PLAIN = "application/octet-stream";

    private final ContentResolver resolver;

    Folders(ContentResolver resolver) {
        this.resolver = resolver;
    }

    JSObject keep(Uri tree) throws IOException {
        boolean held = false;
        for (UriPermission p : resolver.getPersistedUriPermissions()) held |= p.getUri().equals(tree) && p.isWritePermission();
        resolver.takePersistableUriPermission(tree, READ_WRITE);
        Uri root = root(tree);
        try (Cursor c = resolver.query(root, new String[] { Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            String name = c != null && c.moveToFirst() ? c.getString(0) : null;
            return new JSObject().put("id", tree.toString()).put("name", name != null ? name : "Folder").put("held", held);
        }
    }

    private static Uri root(Uri tree) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    }

    private static final class Entry {

        Uri uri;
        String name;
        boolean isFolder;
        long size;
        long modifiedAt;
    }

    private interface Visit {
        /** False to stop. */
        boolean see(Entry entry);
    }

    private void children(Uri folder, Visit visit) throws IOException {
        String[] columns = {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED
        };
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(folder, DocumentsContract.getDocumentId(folder));
        try (Cursor c = resolver.query(children, columns, null, null, null)) {
            if (c == null) throw new IOException("The folder can't be reached right now.");
            while (c.moveToNext()) {
                Entry e = new Entry();
                e.uri = DocumentsContract.buildDocumentUriUsingTree(folder, c.getString(0));
                e.name = c.getString(1);
                e.isFolder = Document.MIME_TYPE_DIR.equals(c.getString(2));
                e.size = c.getLong(3);
                e.modifiedAt = c.getLong(4);
                if (e.name != null && !visit.see(e)) return;
            }
        } catch (SecurityException e) {
            throw new IOException("Choose the folder again.", e);
        }
    }

    private Entry child(Uri folder, String name) throws IOException {
        Entry[] found = new Entry[1];
        children(folder, (e) -> {
            if (!e.name.equals(name)) return true;
            found[0] = e;
            return false;
        });
        return found[0];
    }

    /** The folder at `dir`. Null when it isn't there and `create` is off. */
    private Uri folder(String id, String dir, boolean create) throws IOException {
        Uri at = root(Uri.parse(id));
        if (dir.isEmpty()) return at;
        for (String part : dir.split("/")) {
            Entry next = child(at, part);
            if (next != null && next.isFolder) at = next.uri;
            else if (!create) return null;
            else at = create(at, Document.MIME_TYPE_DIR, part);
        }
        return at;
    }

    private Uri create(Uri folder, String type, String name) throws IOException {
        Uri made = DocumentsContract.createDocument(resolver, folder, type, name);
        if (made == null) throw new IOException("Couldn't write to the folder.");
        return made;
    }

    private static String dirOf(String path) {
        return path.contains("/") ? path.substring(0, path.lastIndexOf('/')) : "";
    }

    private static String nameOf(String path) {
        return path.substring(path.lastIndexOf('/') + 1);
    }

    JSObject list(String id, String dir) throws IOException {
        JSArray files = new JSArray();
        JSArray dirs = new JSArray();
        Uri at = folder(id, dir, false);
        if (at != null) {
            children(at, (e) -> {
                if (e.isFolder) dirs.put(e.name);
                else files.put(new JSObject().put("name", e.name).put("size", e.size).put("modifiedAt", e.modifiedAt));
                return true;
            });
        }
        return new JSObject().put("files", files).put("folders", dirs);
    }

    /** Gives up the lasting access a pick took. */
    JSObject release(String id) {
        try {
            resolver.releasePersistableUriPermission(Uri.parse(id), READ_WRITE);
        } catch (SecurityException e) {
            // Already given up.
        }
        return new JSObject();
    }

    private static void copy(InputStream from, OutputStream to) throws IOException {
        byte[] buffer = new byte[1 << 16];
        for (int n = from.read(buffer); n >= 0; n = from.read(buffer)) to.write(buffer, 0, n);
    }

    JSObject copyIn(String id, String path, String to) throws IOException {
        Uri at = folder(id, dirOf(path), false);
        Entry file = at == null ? null : child(at, nameOf(path));
        if (file == null) throw new FileNotFoundException("No such file: " + path);
        File target = new File(Uri.parse(to).getPath());
        File part = new File(target.getPath() + ".part");
        try (InputStream in = resolver.openInputStream(file.uri); OutputStream out = new FileOutputStream(part)) {
            if (in == null) throw new FileNotFoundException("No such file: " + path);
            copy(in, out);
        }
        if (!part.renameTo(target)) throw new IOException("Couldn't save " + path);
        return null;
    }

    private void write(String from, Uri to) throws IOException {
        // "t" empties it first: a shorter file would otherwise keep the old end.
        try (InputStream in = new FileInputStream(Uri.parse(from).getPath()); OutputStream out = resolver.openOutputStream(to, "wt")) {
            if (out == null) throw new IOException("Couldn't write to the folder.");
            copy(in, out);
        }
    }

    JSObject copyOut(String from, String id, String path) throws IOException {
        Uri at = folder(id, dirOf(path), true);
        String name = nameOf(path);
        Entry left = child(at, name + ".part");
        Uri part = left != null ? left.uri : create(at, PLAIN, name + ".part");
        write(from, part);
        Entry old = child(at, name);
        try {
            if (old != null) DocumentsContract.deleteDocument(resolver, old.uri);
            if (DocumentsContract.renameDocument(resolver, part, name) == null && child(at, name) == null) throw new UnsupportedOperationException();
        } catch (UnsupportedOperationException | IllegalStateException e) {
            // Not every provider can rename. Readers check what they get, so writing in place is safe too.
            Entry now = child(at, name);
            write(from, now != null ? now.uri : create(at, PLAIN, name));
            DocumentsContract.deleteDocument(resolver, part);
        }
        return null;
    }

    JSObject remove(String id, String path) throws IOException {
        Uri at = folder(id, dirOf(path), false);
        Entry file = at == null ? null : child(at, nameOf(path));
        if (file == null || file.isFolder) return null;
        DocumentsContract.deleteDocument(resolver, file.uri);
        for (String dir = dirOf(path); !dir.isEmpty(); dir = dirOf(dir)) {
            Uri folder = folder(id, dir, false);
            boolean[] empty = { folder != null };
            if (folder != null) {
                children(folder, (e) -> empty[0] = false);
            }
            if (!empty[0]) break;
            DocumentsContract.deleteDocument(resolver, folder);
        }
        return null;
    }
}
