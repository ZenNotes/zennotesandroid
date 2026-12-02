package md.zennotes;

import android.app.Activity;
import android.view.WindowManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keeps the screen on while a long Cloud sync runs (src/bridge/keep-awake.ts).
 * The sync engine runs in the WebView, and a screen that times out sends the
 * app to the background, where Android soon freezes it and the sync stops
 * part way. FLAG_KEEP_SCREEN_ON belongs to this window only: it needs no
 * permission, and it has no effect once the app is off screen. The jsName
 * matches the one the iPhone shell would use for isIdleTimerDisabled.
 */
@CapacitorPlugin(name = "KeepAwake")
public class KeepAwakePlugin extends Plugin {

    @PluginMethod
    public void hold(PluginCall call) {
        setKeepScreenOn(call, true);
    }

    @PluginMethod
    public void release(PluginCall call) {
        setKeepScreenOn(call, false);
    }

    private void setKeepScreenOn(PluginCall call, boolean on) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (on) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }
}
