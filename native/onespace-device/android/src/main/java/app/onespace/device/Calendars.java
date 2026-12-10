package app.onespace.device;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.IOException;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONException;

/** Calendars from the accounts on the phone, read as the Kotlin app did. */
final class Calendars {

    private final ContentResolver resolver;

    Calendars(ContentResolver resolver) {
        this.resolver = resolver;
    }

    private static String color(int argb) {
        return String.format(Locale.ROOT, "#%06x", argb & 0xffffff);
    }

    private static String text(Cursor c, int column, String otherwise) {
        String value = c.getString(column);
        return value == null || value.trim().isEmpty() ? otherwise : value;
    }

    JSObject list() {
        String[] columns = {
            CalendarContract.Calendars._ID, CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.Calendars.CALENDAR_COLOR, CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.IS_PRIMARY
        };
        JSArray out = new JSArray();
        try (
            Cursor c = resolver.query(
                CalendarContract.Calendars.CONTENT_URI, columns, CalendarContract.Calendars.VISIBLE + " = 1", null,
                CalendarContract.Calendars.ACCOUNT_NAME + ", " + CalendarContract.Calendars.CALENDAR_DISPLAY_NAME
            )
        ) {
            while (c != null && c.moveToNext()) {
                out.put(
                    new JSObject()
                        .put("id", c.getString(0))
                        .put("name", text(c, 1, "Calendar"))
                        .put("account", text(c, 2, ""))
                        .put("isGoogle", "com.google".equals(c.getString(3)))
                        .put("color", color(c.getInt(4)))
                        .put("writable", c.getInt(5) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR)
                        .put("primary", c.getInt(6) == 1)
                );
            }
        }
        return new JSObject().put("calendars", out);
    }

    JSObject events(long from, long to) {
        String[] columns = {
            CalendarContract.Instances.EVENT_ID, CalendarContract.Instances.CALENDAR_ID, CalendarContract.Instances.TITLE,
            CalendarContract.Instances.BEGIN, CalendarContract.Instances.END, CalendarContract.Instances.ALL_DAY,
            CalendarContract.Instances.EVENT_LOCATION, CalendarContract.Instances.DESCRIPTION, CalendarContract.Instances.DISPLAY_COLOR
        };
        Uri.Builder range = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(range, from);
        ContentUris.appendId(range, to);
        JSArray out = new JSArray();
        try (
            Cursor c = resolver.query(
                range.build(), columns, CalendarContract.Instances.VISIBLE + " = 1", null, CalendarContract.Instances.BEGIN + " ASC"
            )
        ) {
            while (c != null && c.moveToNext()) {
                boolean allDay = c.getInt(5) == 1;
                out.put(
                    new JSObject()
                        .put("id", c.getString(0))
                        .put("calendarId", c.getString(1))
                        .put("title", text(c, 2, "(No title)"))
                        .put("begin", allDay ? toLocal(c.getLong(3)) : c.getLong(3))
                        .put("end", allDay ? toLocal(c.getLong(4)) : c.getLong(4))
                        .put("allDay", allDay)
                        .put("location", text(c, 6, ""))
                        .put("description", text(c, 7, ""))
                        .put("color", color(c.getInt(8)))
                );
            }
        }
        return new JSObject().put("events", out);
    }

    JSObject add(JSObject event) throws JSONException, IOException {
        boolean allDay = event.getBoolean("allDay");
        long begin = event.getLong("begin");
        long end = event.getLong("end");
        ContentValues values = new ContentValues();
        values.put(CalendarContract.Events.CALENDAR_ID, Long.parseLong(event.getString("calendarId")));
        values.put(CalendarContract.Events.TITLE, event.getString("title"));
        values.put(CalendarContract.Events.EVENT_LOCATION, event.getString("location"));
        values.put(CalendarContract.Events.DESCRIPTION, event.getString("description"));
        values.put(CalendarContract.Events.DTSTART, allDay ? toUtc(begin) : begin);
        values.put(CalendarContract.Events.DTEND, allDay ? toUtc(end) : end);
        values.put(CalendarContract.Events.ALL_DAY, allDay ? 1 : 0);
        values.put(CalendarContract.Events.EVENT_TIMEZONE, allDay ? "UTC" : TimeZone.getDefault().getID());
        if (resolver.insert(CalendarContract.Events.CONTENT_URI, values) == null) throw new IOException("The calendar didn't accept the event.");
        return null;
    }

    private static Uri uri(String id) {
        return ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, Long.parseLong(id));
    }

    JSObject remove(String id) throws IOException {
        if (resolver.delete(uri(id), null, null) == 0) throw new IOException("The calendar didn't delete the event.");
        return null;
    }

    static Intent view(JSObject event) throws JSONException {
        return new Intent(Intent.ACTION_VIEW, uri(event.getString("id")))
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, event.getLong("begin"))
            .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, event.getLong("end"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    /** All-day events are stored at midnight UTC. Onespace shows them on the local date. */
    private static long toLocal(long utc) {
        TimeZone zone = TimeZone.getDefault();
        long local = utc - zone.getOffset(utc);
        return utc - zone.getOffset(local);
    }

    private static long toUtc(long local) {
        return local + TimeZone.getDefault().getOffset(local);
    }
}
