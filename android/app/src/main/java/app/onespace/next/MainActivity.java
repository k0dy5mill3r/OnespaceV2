package app.onespace.next;

import android.view.MotionEvent;
import android.view.MotionEvent.PointerCoords;
import android.view.MotionEvent.PointerProperties;
import com.getcapacitor.BridgeActivity;

/**
 * Keeps the S Pen's side button from the WebView, and tells the page about it with the window event "spen-barrel".
 * A pen that touches with its button held belongs to the WebView otherwise: it selects text or opens a menu, and the
 * page never learns of the touch. So the page gets the same touch from a pen without a button.
 */
public class MainActivity extends BridgeActivity {

    private static final int BARREL = MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_SECONDARY;
    /** Samsung's own actions while the button is held: 211 to 214, in the order of down, up, move and cancel. */
    private static final int SPEN_DOWN = 211;
    private static final int SPEN_CANCEL = 214;

    private boolean pressed = false;

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent event) {
        if (!isPen(event)) return super.dispatchGenericMotionEvent(event);
        watchBarrel(event);
        int action = event.getActionMasked();
        // These would be a right click.
        if (action == MotionEvent.ACTION_BUTTON_PRESS || action == MotionEvent.ACTION_BUTTON_RELEASE) return true;
        MotionEvent plain = withoutButton(event);
        boolean handled = super.dispatchGenericMotionEvent(plain);
        plain.recycle();
        return handled;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (!isPen(event)) return super.dispatchTouchEvent(event);
        watchBarrel(event);
        MotionEvent plain = withoutButton(event);
        boolean handled = super.dispatchTouchEvent(plain);
        plain.recycle();
        return handled;
    }

    private static boolean isPen(MotionEvent event) {
        return event.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS;
    }

    private static boolean isSamsungs(int action) {
        return action >= SPEN_DOWN && action <= SPEN_CANCEL;
    }

    private void watchBarrel(MotionEvent event) {
        boolean now = (event.getButtonState() & BARREL) != 0 || isSamsungs(event.getActionMasked());
        if (now == pressed || getBridge() == null) return;
        pressed = now;
        getBridge().getWebView().evaluateJavascript("window.dispatchEvent(new CustomEvent('spen-barrel', { detail: { pressed: " + now + " } }))", null);
    }

    /** The same event with the button let go, and everything in between that Android put into it. */
    private static MotionEvent withoutButton(MotionEvent event) {
        int action = event.getAction();
        boolean samsungs = isSamsungs(action);
        if ((event.getButtonState() & BARREL) == 0 && !samsungs) return MotionEvent.obtain(event);
        int count = event.getPointerCount();
        int history = event.getHistorySize();
        PointerProperties[] pointers = new PointerProperties[count];
        for (int i = 0; i < count; i++) {
            pointers[i] = new PointerProperties();
            event.getPointerProperties(i, pointers[i]);
        }
        MotionEvent plain = null;
        for (int h = 0; h <= history; h++) {
            PointerCoords[] at = new PointerCoords[count];
            for (int i = 0; i < count; i++) {
                at[i] = new PointerCoords();
                if (h < history) event.getHistoricalPointerCoords(i, h, at[i]);
                else event.getPointerCoords(i, at[i]);
            }
            long time = h < history ? event.getHistoricalEventTime(h) : event.getEventTime();
            if (plain == null) {
                plain = MotionEvent.obtain(
                    event.getDownTime(), time, samsungs ? action - SPEN_DOWN : action, count, pointers, at, event.getMetaState(), event.getButtonState() & ~BARREL,
                    event.getXPrecision(), event.getYPrecision(), event.getDeviceId(), event.getEdgeFlags(), event.getSource(), event.getFlags()
                );
            } else {
                plain.addBatch(time, at, event.getMetaState());
            }
        }
        return plain;
    }
}
