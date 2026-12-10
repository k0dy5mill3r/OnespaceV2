package app.onespace.device;

import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.MlKitException;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognition;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModel;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModelIdentifier;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizer;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizerOptions;
import com.google.mlkit.vision.digitalink.recognition.Ink;
import com.google.mlkit.vision.digitalink.recognition.RecognitionContext;
import com.google.mlkit.vision.digitalink.recognition.WritingArea;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;

/** ML Kit's recognizer, which works on the phone once its language model (about 20 MB) is there. Call it off the main thread. */
final class Handwriting {

    private Handwriting() {}

    private static DigitalInkRecognitionModel model() {
        Locale locale = Locale.getDefault();
        DigitalInkRecognitionModelIdentifier id = identifier(locale.toLanguageTag());
        if (id == null) id = identifier(locale.getLanguage());
        return DigitalInkRecognitionModel.builder(id != null ? id : DigitalInkRecognitionModelIdentifier.EN_US).build();
    }

    private static DigitalInkRecognitionModelIdentifier identifier(String tag) {
        try {
            return DigitalInkRecognitionModelIdentifier.fromLanguageTag(tag);
        } catch (MlKitException e) {
            return null;
        }
    }

    static boolean isReady() throws Exception {
        return Tasks.await(RemoteModelManager.getInstance().isModelDownloaded(model()));
    }

    static void prepare() throws Exception {
        if (!isReady()) Tasks.await(RemoteModelManager.getInstance().download(model(), new DownloadConditions.Builder().build()));
    }

    static String read(JSONArray strokes, float width, float height, String before) throws Exception {
        Ink.Builder ink = Ink.builder();
        for (int i = 0; i < strokes.length(); i++) ink.addStroke(stroke(strokes.getJSONArray(i)));
        RecognitionContext context = RecognitionContext.builder().setPreContext(before).setWritingArea(new WritingArea(width, height)).build();
        DigitalInkRecognizer recognizer = DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model()).build());
        try {
            var result = Tasks.await(recognizer.recognize(ink.build(), context));
            return result.getCandidates().isEmpty() ? "" : result.getCandidates().get(0).getText();
        } finally {
            recognizer.close();
        }
    }

    private static Ink.Stroke stroke(JSONArray points) throws JSONException {
        Ink.Stroke.Builder stroke = Ink.Stroke.builder();
        for (int i = 0; i + 1 < points.length(); i += 2) stroke.addPoint(Ink.Point.create((float) points.getDouble(i), (float) points.getDouble(i + 1)));
        return stroke.build();
    }
}
