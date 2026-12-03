package dev.vela.charts;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Last price and today's change for a symbol as the pages save it (the Watchlist panel's numbers:
 * the last close against the previous daily close), from public sources that need no keys:
 * Binance, and Yahoo for NSE and US stocks.
 */
final class Quotes {
    static final class Quote {
        final double last;
        final double change; // percent, from the previous daily close

        Quote(double last, double change) {
            this.last = last;
            this.change = change;
        }
    }

    /** Exchange prefixes the US symbol lists give (stocks.ts). */
    private static final Set<String> US = new HashSet<>(Arrays.asList("NASDAQ", "NYSE", "NYSEARCA", "AMEX", "BATS", "OTC", "IEXG", "US"));
    private static final String[] ORDER = {"binance", "nse", "us"}; // the pages' provider order: a bare symbol is the first one's that has it

    /** "provider:ticker", or null when no source knows the symbol. Remembered once found. */
    static String source(Context ctx, String symbol) {
        SharedPreferences known = ctx.getSharedPreferences("sources", Context.MODE_PRIVATE);
        String found = known.getString(symbol, null);
        if (found != null) return found;
        int colon = symbol.indexOf(':');
        if (colon > 0) {
            String prefix = symbol.substring(0, colon).toLowerCase(Locale.ROOT);
            String ticker = symbol.substring(colon + 1);
            if (Arrays.asList(ORDER).contains(prefix)) found = prefix + ":" + ticker;
            else if (US.contains(prefix.toUpperCase(Locale.ROOT))) found = "us:" + ticker;
        } else {
            for (String provider : ORDER) {
                if (quote(provider, symbol) != null) {
                    found = provider + ":" + symbol;
                    break;
                }
            }
        }
        if (found != null) known.edit().putString(symbol, found).apply();
        return found;
    }

    static Quote quote(String source) {
        int colon = source.indexOf(':');
        return quote(source.substring(0, colon), source.substring(colon + 1));
    }

    static Quote quote(String provider, String ticker) {
        try {
            switch (provider) {
                case "binance": {
                    JSONArray days = new JSONArray(AlertService.get("https://api.binance.com/api/v3/klines?symbol=" + enc(ticker) + "&interval=1d&limit=2"));
                    if (days.length() == 0) return null;
                    double last = days.getJSONArray(days.length() - 1).getDouble(4);
                    double prev = days.length() > 1 ? days.getJSONArray(0).getDouble(4) : last;
                    return new Quote(last, (last / prev - 1) * 100);
                }
                case "nse":
                    return yahoo(ticker + ".NS");
                case "us":
                    return yahoo(ticker.replace('.', '-')); // BRK.B is BRK-B there
                default:
                    return null;
            }
        } catch (IOException | JSONException | RuntimeException e) {
            return null;
        }
    }

    private static Quote yahoo(String symbol) throws IOException, JSONException {
        JSONObject r = new JSONObject(AlertService.get("https://query1.finance.yahoo.com/v8/finance/chart/" + enc(symbol) + "?range=5d&interval=1d"))
                .getJSONObject("chart").getJSONArray("result").getJSONObject(0);
        double last = r.getJSONObject("meta").getDouble("regularMarketPrice");
        JSONArray closes = r.getJSONObject("indicators").getJSONArray("quote").getJSONObject(0).getJSONArray("close");
        double prev = last;
        for (int i = closes.length() - 2; i >= 0; i--) {
            if (!closes.isNull(i)) {
                prev = closes.getDouble(i);
                break;
            }
        }
        return new Quote(last, (last / prev - 1) * 100);
    }

    private static String enc(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e); // UTF-8 always exists
        }
    }

    /** The live values of a shared list (saved.ts), oldest first; empty when there is none. */
    static List<Object> live(Store store, String key) {
        JSONObject items = Store.items(store.value(key));
        List<Object[]> found = new ArrayList<>();
        if (items != null) {
            for (Iterator<String> it = items.keys(); it.hasNext(); ) {
                JSONObject item = items.optJSONObject(it.next());
                if (item == null || item.optInt("d") == 1 || !item.has("v")) continue;
                found.add(new Object[] {item.optDouble("c", 0), item.opt("v")});
            }
        }
        Collections.sort(found, (a, b) -> Double.compare((Double) a[0], (Double) b[0]));
        List<Object> out = new ArrayList<>();
        for (Object[] f : found) out.add(f[1]);
        return out;
    }

    /** Whether the store has the shared list at all (an emptied watchlist is not a missing one). */
    static boolean has(Store store, String key) {
        return Store.items(store.value(key)) != null;
    }
}
