package dev.vela.charts;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;

import java.text.DateFormat;
import java.util.Date;

/**
 * The home-screen widget: the watchlist and the open trades (two tabs over one list), in the
 * site's dark panel style. The list is filled by {@link WidgetService}; the alert service
 * refreshes it about once a minute, and after each sync with the PC.
 */
public class WatchlistWidget extends AppWidgetProvider {
    static final String TAB = "dev.vela.charts.WIDGET_TAB";
    static final String REFRESH = "dev.vela.charts.WIDGET_REFRESH";
    private static final int SELECTED_INK = 0xFF151619; // --vela-selected-fg
    private static final int MUTED = 0xFF868A96; // --vela-fg-muted

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] ids) {
        for (int id : ids) draw(ctx, manager, id);
        manager.notifyAppWidgetViewDataChanged(ids, R.id.list);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (TAB.equals(intent.getAction()) && id != AppWidgetManager.INVALID_APPWIDGET_ID) {
            prefs(ctx).edit().putBoolean("trades-" + id, intent.getBooleanExtra("trades", false)).apply();
            AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
            draw(ctx, manager, id);
            manager.notifyAppWidgetViewDataChanged(id, R.id.list);
        } else if (REFRESH.equals(intent.getAction())) {
            refreshAll(ctx);
        }
    }

    /** Fetch fresh prices into every widget on the home screen. */
    static void refreshAll(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        int[] ids = manager.getAppWidgetIds(new ComponentName(ctx, WatchlistWidget.class));
        if (ids.length == 0) return;
        for (int id : ids) draw(ctx, manager, id);
        manager.notifyAppWidgetViewDataChanged(ids, R.id.list);
    }

    static boolean showsTrades(Context ctx, int id) {
        return prefs(ctx).getBoolean("trades-" + id, false);
    }

    /** The list just loaded fresh prices: show when. */
    static void loaded(Context ctx, int id) {
        prefs(ctx).edit().putLong("updated-" + id, System.currentTimeMillis()).apply();
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget);
        v.setTextViewText(R.id.updated, updated(ctx, id));
        AppWidgetManager.getInstance(ctx).partiallyUpdateAppWidget(id, v);
    }

    private static void draw(Context ctx, AppWidgetManager manager, int id) {
        boolean trades = showsTrades(ctx, id);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget);
        Intent rows = new Intent(ctx, WidgetService.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        rows.setData(Uri.parse(rows.toUri(Intent.URI_INTENT_SCHEME))); // one list per widget
        v.setRemoteAdapter(R.id.list, rows);
        v.setEmptyView(R.id.list, R.id.empty);
        v.setTextViewText(R.id.empty, trades ? "No open trades. Add one with Buy or Sell in Vela." : "Your watchlist is empty. Add symbols in Vela.");
        tab(v, R.id.tab_watchlist, !trades);
        tab(v, R.id.tab_trades, trades);
        v.setOnClickPendingIntent(R.id.tab_watchlist, broadcast(ctx, id, TAB, false, 1));
        v.setOnClickPendingIntent(R.id.tab_trades, broadcast(ctx, id, TAB, true, 2));
        v.setOnClickPendingIntent(R.id.refresh, broadcast(ctx, id, REFRESH, trades, 3));
        v.setTextViewText(R.id.updated, updated(ctx, id));
        // A row opens its symbol in the app (WidgetService fills in which).
        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setPendingIntentTemplate(R.id.list, PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE));
        manager.updateAppWidget(id, v);
    }

    /** The selected tab is the site's inverse chip; the other is muted text. */
    private static void tab(RemoteViews v, int view, boolean on) {
        v.setInt(view, "setBackgroundResource", on ? R.drawable.widget_tab_on : 0);
        v.setTextColor(view, on ? SELECTED_INK : MUTED);
    }

    private static PendingIntent broadcast(Context ctx, int id, String action, boolean trades, int slot) {
        Intent i = new Intent(ctx, WatchlistWidget.class).setAction(action).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra("trades", trades);
        return PendingIntent.getBroadcast(ctx, id * 4 + slot, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static String updated(Context ctx, int id) {
        long at = prefs(ctx).getLong("updated-" + id, 0);
        return at == 0 ? "" : DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(at));
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("widget", Context.MODE_PRIVATE);
    }
}
