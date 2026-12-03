package dev.vela.charts;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.regex.Pattern;
import java.util.concurrent.CompletionService;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Syncs the shared values (trades, alerts, watchlist, each symbol's lines and indicators) with
 * the playground server on the PC (scripts/playground-state.mjs, POST /__sync) whenever both are
 * on one local network: the same Wi-Fi, or this device's own hotspot with the PC joined to it. The
 * PC is found at its last known address, else by asking every address of those networks once a
 * minute at most. Away from it, the app works on its own copy.
 */
final class Sync {
    static final int PORT = 5190; // the PC app's server (scripts/playground-app.ps1)
    private static long lastScan;
    private static final String LOCAL = "127.0.0.1:" + PORT;
    /** When the last sync with the PC succeeded (0: not since the app started), and with which address. */
    static volatile long lastOk;
    static volatile String lastHost;

    static boolean run(Context ctx) {
        return run(ctx, false);
    }

    /** Swap shared values with the PC; true when this device's values changed. `now`: look for the PC
     *  again right away (the sync button), not at most once a minute. */
    static synchronized boolean run(Context ctx, boolean now) {
        if (now) lastScan = 0;
        SharedPreferences prefs = ctx.getSharedPreferences("sync", Context.MODE_PRIVATE);
        Store store = Store.get(ctx);
        String host = prefs.getString("server", null);
        String reply = host == null ? null : exchange(host, store.shared().toString(), 2000);
        if (reply == null && !LOCAL.equals(host)) {
            // Plugged into the PC with `adb reverse tcp:5190 tcp:5190`: the PC answers here, Wi-Fi or not.
            reply = exchange(LOCAL, store.shared().toString(), 2000);
            if (reply != null) prefs.edit().putString("server", host = LOCAL).apply();
        }
        if (reply == null) {
            if (System.currentTimeMillis() - lastScan < 60_000) return false;
            lastScan = System.currentTimeMillis();
            host = scan(ctx);
            if (host == null) return false;
            reply = exchange(host, store.shared().toString(), 4000);
            if (reply == null) return false;
            prefs.edit().putString("server", host).apply();
        }
        prefs.edit().putLong("synced", System.currentTimeMillis()).apply();
        lastOk = System.currentTimeMillis();
        lastHost = host;
        boolean changed = false;
        try {
            JSONObject theirs = new JSONObject(reply);
            for (Iterator<String> it = theirs.keys(); it.hasNext(); ) {
                String key = it.next();
                changed |= store.merge(key, theirs.getString(key));
            }
        } catch (JSONException e) {
            return false;
        }
        return changed;
    }

    /** Whether the device is on a local network (a Wi-Fi, or the hotspot it shares): where it reaches the PC. */
    static boolean onWifi(Context ctx) {
        return !localAddresses().isEmpty();
    }

    /** Wi-Fi, a hotspot this device shares (`ap0`, `swlan0`, a second `wlan`), or USB / Ethernet
     *  tethering: never the mobile-data link, whose neighbours are the carrier's. */
    private static final Pattern LOCAL_NETS = Pattern.compile("(wlan|ap|swlan|softap|rndis|usb|eth)[0-9]");

    /** This device's own addresses on its local networks. */
    static List<Inet4Address> localAddresses() {
        List<Inet4Address> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback() || !LOCAL_NETS.matcher(ni.getName()).lookingAt()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.add((Inet4Address) a);
                }
            }
        } catch (SocketException e) {
            // no interfaces to list: no local network
        }
        return out;
    }

    /** POST our shared values; the merged values back, or null when no playground answered. */
    private static String exchange(String host, String body, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL("http://" + host + "/__sync").openConnection();
            c.setConnectTimeout(Math.min(timeoutMs, 800));
            c.setReadTimeout(timeoutMs);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("content-type", "application/json");
            try (OutputStream out = c.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            if (c.getResponseCode() != 200 || !"1".equals(c.getHeaderField("x-vela-playground"))) return null;
            return new String(Store.readAll(c.getInputStream()), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Ask every address of this device's local networks (each a /24) for the playground; its host:port, or null.
     *  shortcut: a network wider than a /24 is asked about its own /24 only; widen the loop if a PC there is missed. */
    private static String scan(Context ctx) {
        List<Inet4Address> own = localAddresses();
        if (own.isEmpty()) return null; // on no local network
        ExecutorService pool = Executors.newFixedThreadPool(48);
        CompletionService<String> done = new ExecutorCompletionService<>(pool);
        int asked = 0;
        for (Inet4Address me : own) {
            byte[] b = me.getAddress();
            String base = (b[0] & 0xff) + "." + (b[1] & 0xff) + "." + (b[2] & 0xff) + ".";
            for (int i = 1; i < 255; i++) {
                if (i == (b[3] & 0xff)) continue;
                final String host = base + i + ":" + PORT;
                done.submit(() -> exchange(host, "{}", 1500) != null ? host : null);
                asked++;
            }
        }
        try {
            for (int i = 0; i < asked; i++) {
                Future<String> f = done.poll(5, TimeUnit.SECONDS);
                if (f == null) break;
                String found = f.get();
                if (found != null) return found;
            }
        } catch (Exception e) {
            return null;
        } finally {
            pool.shutdownNow();
        }
        return null;
    }
}
