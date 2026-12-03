package dev.vela.charts;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Fills the widget's list: the watchlist with prices, or the open trades with their P&L. */
public class WidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Rows(getApplicationContext(), intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID));
    }

    /** The pages' default watchlist (watchlist.ts), until one is saved. */
    private static final List<Object> DEFAULTS = Arrays.asList("BTCUSDT", "ETHUSDT", "RELIANCE", "NASDAQ:AAPL");
    private static final int UP = 0xFF089981; // --vela-up
    private static final int DOWN = 0xFFF23645; // --vela-down
    private static final int MUTED = 0xFF868A96;

    private static final class Row {
        String title = "", subtitle = "", value = "", change = "", symbol;
        int valueColor = 0xFFD1D4DC, changeColor = MUTED;
    }

    static final class Rows implements RemoteViewsFactory {
        private final Context ctx;
        private final int id;
        private List<Row> rows = new ArrayList<>();

        Rows(Context ctx, int id) {
            this.ctx = ctx;
            this.id = id;
        }

        @Override
        public void onCreate() {}

        @Override
        public void onDestroy() {}

        /** Runs on a worker thread: fetching prices here is fine. */
        @Override
        public void onDataSetChanged() {
            Store store = Store.get(ctx);
            rows = WatchlistWidget.showsTrades(ctx, id) ? trades(store) : watchlist(store);
            WatchlistWidget.loaded(ctx, id);
        }

        private List<Row> watchlist(Store store) {
            List<Object> symbols = Quotes.has(store, "vela-play:watchlist") ? Quotes.live(store, "vela-play:watchlist") : DEFAULTS;
            List<Row> out = new ArrayList<>();
            for (Object o : symbols) {
                String symbol = String.valueOf(o);
                String source = Quotes.source(ctx, symbol);
                Quotes.Quote q = source == null ? null : Quotes.quote(source);
                Row r = new Row();
                r.symbol = symbol;
                int colon = symbol.indexOf(':');
                r.title = colon > 0 ? symbol.substring(colon + 1) : symbol;
                r.subtitle = (colon > 0 ? symbol.substring(0, colon) : source == null ? "" : source.substring(0, source.indexOf(':'))).toUpperCase(Locale.ROOT);
                r.value = q == null ? "—" : AlertService.fmt(q.last);
                if (q != null) {
                    r.change = String.format(Locale.getDefault(), "%+.2f%%", q.change);
                    r.changeColor = q.change >= 0 ? UP : DOWN;
                }
                out.add(r);
            }
            return out;
        }

        private List<Row> trades(Store store) {
            Map<String, Quotes.Quote> prices = new HashMap<>(); // one fetch per symbol
            List<Row> out = new ArrayList<>();
            for (Object o : Quotes.live(store, "vela-play:positions")) {
                if (!(o instanceof JSONObject)) continue;
                JSONObject p = (JSONObject) o;
                String symbol = p.optString("symbol");
                double entry = p.optDouble("price");
                double amount = p.optDouble("amount");
                boolean buy = "buy".equals(p.optString("side"));
                if (!(entry > 0) || !(amount > 0)) continue;
                if (!prices.containsKey(symbol)) {
                    String source = Quotes.source(ctx, symbol);
                    prices.put(symbol, source == null ? null : Quotes.quote(source));
                }
                Quotes.Quote q = prices.get(symbol);
                double qty = amount / entry;
                Row r = new Row();
                r.symbol = symbol;
                int colon = symbol.indexOf(':');
                r.title = (colon > 0 ? symbol.substring(colon + 1) : symbol);
                r.subtitle = (buy ? "BUY " : "SELL ") + String.format(Locale.getDefault(), "%,.4f", qty) + " @ " + AlertService.fmt(entry);
                if (q == null) {
                    r.value = "—";
                } else {
                    // Unrealised P&L, as on the chart (positions.ts pnl).
                    double pnl = qty * (q.last - entry) * (buy ? 1 : -1);
                    int color = pnl >= 0 ? UP : DOWN;
                    r.value = String.format(Locale.getDefault(), "%+,.2f", pnl);
                    r.valueColor = color;
                    r.change = String.format(Locale.getDefault(), "%+.2f%% · now %s", pnl / amount * 100, AlertService.fmt(q.last));
                    r.changeColor = color;
                }
                out.add(r);
            }
            return out;
        }

        @Override
        public int getCount() {
            return rows.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_row);
            if (position >= rows.size()) return v;
            Row r = rows.get(position);
            v.setTextViewText(R.id.title, r.title);
            v.setTextViewText(R.id.subtitle, r.subtitle);
            v.setTextViewText(R.id.value, r.value);
            v.setTextColor(R.id.value, r.valueColor);
            v.setTextViewText(R.id.change, r.change);
            v.setTextColor(R.id.change, r.changeColor);
            v.setOnClickFillInIntent(R.id.row, new Intent().putExtra("symbol", r.symbol));
            return v;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
