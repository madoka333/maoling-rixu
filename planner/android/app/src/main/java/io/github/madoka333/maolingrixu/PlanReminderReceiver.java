package io.github.madoka333.maolingrixu;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Explicit alarm target and system-only boot/time broadcasts; never exported. */
public final class PlanReminderReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if ("io.github.madoka333.maolingrixu.PLAN_REMINDER".equals(action)) {
            if (intent.getData() != null && "maolingrixu-reminder".equals(intent.getData().getScheme())
                && "alarm".equals(intent.getData().getAuthority()))
                PlanReminders.deliver(context, intent.getData().getLastPathSegment());
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            PlanReminders.restore(context);
        }
    }
}
