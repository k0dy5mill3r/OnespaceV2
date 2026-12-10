package app.onespace.device;

import android.net.Uri;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;

/** HTTPS to Google Drive and OneDrive. Files go straight to and from storage. capacitor.ts checks the address. */
final class Cloud {

    private static final int REDIRECTS = 5;

    private Cloud() {}

    static JSObject request(String method, String url, JSObject headers, String text, String file, String to) throws IOException {
        HttpURLConnection connection = open(method, url);
        try {
            for (Iterator<String> names = headers.keys(); names.hasNext(); ) {
                String name = names.next();
                connection.setRequestProperty(name, headers.getString(name));
            }
            if (file != null) {
                File from = new File(Uri.parse(file).getPath());
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(from.length());
                try (InputStream in = new FileInputStream(from); OutputStream out = connection.getOutputStream()) {
                    copy(in, out);
                }
            } else if (text != null) {
                byte[] body = text.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(body);
                }
            }
            // OneDrive sends downloads to another server, which must not get the token.
            for (int i = 0; i < REDIRECTS && method.equals("GET") && isRedirect(connection.getResponseCode()); i++) {
                URL next = new URL(connection.getURL(), connection.getHeaderField("Location"));
                connection.disconnect();
                connection = open(method, next.toString());
            }
            int status = connection.getResponseCode();
            boolean good = status >= 200 && status < 300;
            String reply = "";
            try (InputStream in = good ? connection.getInputStream() : connection.getErrorStream()) {
                if (in != null && good && to != null) {
                    try (OutputStream out = new FileOutputStream(new File(Uri.parse(to).getPath()))) {
                        copy(in, out);
                    }
                } else if (in != null) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    copy(in, out);
                    reply = new String(out.toByteArray(), StandardCharsets.UTF_8);
                }
            }
            String location = connection.getHeaderField("Location");
            return new JSObject().put("status", status).put("location", location != null ? location : "").put("text", reply);
        } catch (IOException e) {
            throw new IOException("The cloud can't be reached. Check the internet connection.", e);
        } finally {
            connection.disconnect();
        }
    }

    private static HttpURLConnection open(String method, String url) throws IOException {
        if (!url.startsWith("https://")) throw new IOException("Only secure addresses are allowed.");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setRequestMethod(method);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(60_000);
        return connection;
    }

    private static boolean isRedirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[1 << 16];
        for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) out.write(buffer, 0, n);
    }
}
