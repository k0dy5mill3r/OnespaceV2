package app.onespace.next;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.MotionEvent.PointerCoords;
import android.view.MotionEvent.PointerProperties;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The S Pen's side button against a real WebView, which takes a touch that starts with the button held for itself. */
@RunWith(AndroidJUnit4.class)
public class PenButtonTest {

    private static final int BUTTON = MotionEvent.BUTTON_STYLUS_PRIMARY;
    private static final String TEXT = "The quick brown fox jumps";

    private ActivityScenario<MainActivity> scenario;
    private MainActivity activity;
    private long downAt;

    @Before
    public void openNote() throws Exception {
        scenario = ActivityScenario.launch(MainActivity.class);
        scenario.onActivity((a) -> activity = a);
        await("!!document.querySelector('main')");
        js("window.log = []; for (const t of ['pointerdown','pointermove','pointerup','pointercancel','contextmenu','spen-barrel']) window.addEventListener(t, (e) => log.push(t + ':' + (e.pointerType ?? '') + ':' + (e.buttons ?? e.detail?.pressed)), true)");
        js("location.hash = '#/today'");
        await("[...document.querySelectorAll('main button')].some((b) => b.innerText.trim() === 'New note')");
        js("[...document.querySelectorAll('main button')].find((b) => b.innerText.trim() === 'New note').click()");
        await("!!document.querySelector('[data-block] textarea')");
        js("(() => { const t = document.querySelector('[data-block] textarea'); t.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, '" + TEXT + "'); t.dispatchEvent(new Event('input', { bubbles: true })); t.blur(); })()");
        await("document.querySelector('[data-block] textarea').value === '" + TEXT + "'");
        Thread.sleep(1500);
        js("log.length = 0");
    }

    @After
    public void close() {
        scenario.close();
    }

    @Test
    public void erasesTextWhileHeldAcrossTouches() throws Exception {
        float[] line = line();
        hover(line[0], line[1], 0);
        hover(line[0], line[1], BUTTON);
        press(line[0], line[1]);
        stroke(line[0], line[0] + 60, line[1], BUTTON, 0);
        await("document.querySelector('[data-block] textarea').value.length < " + TEXT.length());
        int left = text().length();
        stroke(line[0], line[0] + 60, line[1], BUTTON, 0);
        await("document.querySelector('[data-block] textarea').value.length < " + left);
        assertEquals("no ink", "0", strokes());
        assertEquals("no menu", "false", js("!!document.querySelector('[role=menu]')"));

        // Let go: it writes again, and the text stays.
        String after = text();
        hover(line[0], line[1], 0);
        stroke(line[0], line[0] + 100, line[1] + 120, 0, 0);
        await("document.querySelectorAll('[data-sheet] > svg')[0].querySelectorAll('path').length === 1");
        assertEquals(after, text());
    }

    @Test
    public void erasesWhenTheButtonComesWithTheTouch() throws Exception {
        float[] line = line();
        stroke(line[0], line[0] + 60, line[1], BUTTON, 0);
        await("document.querySelector('[data-block] textarea').value.length < " + TEXT.length());
        assertEquals("no ink", "0", strokes());
    }

    @Test
    public void erasesWithSamsungsOwnActions() throws Exception {
        float[] line = line();
        stroke(line[0], line[0] + 60, line[1], BUTTON, 211);
        await("document.querySelector('[data-block] textarea').value.length < " + TEXT.length());
        assertEquals("no ink", "0", strokes());
    }

    private String text() throws Exception {
        return js("document.querySelector('[data-block] textarea').value");
    }

    private String strokes() throws Exception {
        return js("document.querySelectorAll('[data-sheet] > svg')[0].querySelectorAll('path').length");
    }

    /** The start of the typed line, in the window's pixels. */
    private float[] line() throws Exception {
        String at = js("(() => { const b = document.querySelector('[data-block] textarea').getBoundingClientRect(); return [(b.left + 2) * devicePixelRatio, (b.top + 12) * devicePixelRatio].join(' '); })()");
        int[] origin = new int[2];
        scenario.onActivity((a) -> a.getBridge().getWebView().getLocationInWindow(origin));
        String[] xy = at.split(" ");
        return new float[] { Float.parseFloat(xy[0]) + origin[0], Float.parseFloat(xy[1]) + origin[1] };
    }

    /** One touch, moving right. `first` is the action of its first event: 0, or 211 as Samsung sends it. */
    private void stroke(float from, float to, float y, int buttons, int first) throws Exception {
        downAt = SystemClock.uptimeMillis();
        send(first, from, y, 0.4f, buttons, false);
        for (int i = 1; i <= 12; i++) {
            Thread.sleep(16);
            send(first + 2, from + ((to - from) * i) / 12, y, 0.4f, buttons, false);
        }
        Thread.sleep(16);
        send(first + 1, to, y, 0, buttons, false);
        Thread.sleep(300);
    }

    private void hover(float x, float y, int buttons) throws Exception {
        downAt = SystemClock.uptimeMillis();
        send(MotionEvent.ACTION_HOVER_MOVE, x, y, 0, buttons, true);
        Thread.sleep(200);
    }

    private void press(float x, float y) throws Exception {
        send(MotionEvent.ACTION_BUTTON_PRESS, x, y, 0, BUTTON, true);
        Thread.sleep(200);
    }

    private void send(int action, float x, float y, float pressure, int buttons, boolean generic) {
        PointerProperties pen = new PointerProperties();
        pen.id = 0;
        pen.toolType = MotionEvent.TOOL_TYPE_STYLUS;
        PointerCoords at = new PointerCoords();
        at.x = x;
        at.y = y;
        at.pressure = pressure;
        scenario.onActivity((a) -> {
            MotionEvent event = MotionEvent.obtain(downAt, SystemClock.uptimeMillis(), action, 1, new PointerProperties[] { pen }, new PointerCoords[] { at }, 0, buttons, 1, 1, 0, 0, InputDevice.SOURCE_STYLUS, 0);
            if (generic) a.dispatchGenericMotionEvent(event);
            else a.dispatchTouchEvent(event);
            event.recycle();
        });
    }

    private String js(String code) throws Exception {
        String[] result = new String[1];
        CountDownLatch done = new CountDownLatch(1);
        scenario.onActivity((a) -> {
            WebView view = a.getBridge().getWebView();
            view.evaluateJavascript(code, (value) -> {
                result[0] = value;
                done.countDown();
            });
        });
        assertTrue("The page answers", done.await(20, TimeUnit.SECONDS));
        Object value = new JSONArray("[" + result[0] + "]").get(0);
        return value.toString();
    }

    private void await(String condition) throws Exception {
        for (int i = 0; i < 80; i++) {
            if (js(condition).equals("true")) return;
            Thread.sleep(250);
        }
        throw new AssertionError("Never true: " + condition + "\nEvents: " + js("JSON.stringify(window.log)") + "\nPage: " + js("document.body.innerText.slice(0, 400)"));
    }
}
