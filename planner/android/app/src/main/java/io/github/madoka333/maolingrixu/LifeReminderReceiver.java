package io.github.madoka333.maolingrixu;
import android.content.*;
public final class LifeReminderReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        if ("io.github.madoka333.maolingrixu.LIFE_REMINDER".equals(i.getAction())) LifeSurfaces.deliver(c, i.getStringExtra("key"));
        else { LifeSurfaces.cancel(c); LifeSurfaces.restore(c); LifeWidget.refresh(c); }
    }
}
