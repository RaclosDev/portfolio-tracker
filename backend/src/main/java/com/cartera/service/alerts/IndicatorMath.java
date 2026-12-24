package com.cartera.service.alerts;

import java.util.List;
import java.util.Map;

/**
 * Los indicadores que admiten avisos, calculados igual que en el gráfico (indicators.ts): medias simple, exponencial
 * y ponderada, RSI, MACD y Bollinger. Devuelve la cifra de la última vela (la de hoy, con el precio en directo).
 * Con desplazamiento ({@code off}) la línea va corrida a la derecha: la de hoy es la de {@code off} velas atrás.
 */
public final class IndicatorMath {

    /** Indicadores con aviso y sus líneas. */
    public static final Map<String, List<String>> LINES = Map.of(
            "sma", List.of("v"), "ema", List.of("v"), "wma", List.of("v"),
            "rsi", List.of("v", "ma"), "macd", List.of("macd", "signal", "hist"), "bb", List.of("upper", "mid", "lower"));

    private IndicatorMath() {
    }

    /** Valor de la línea {@code line} del indicador en la última vela; {@code null} si aún no hay velas bastantes o va corrida a la izquierda. */
    public static Double last(String kind, Map<String, Double> params, String line, double[] closes) {
        if (closes.length == 0) return null;
        int n = (int) Math.round(param(params, "n", 20));
        Double[] out = switch (kind) {
            case "sma" -> sma(box(closes), n);
            case "ema" -> ema(box(closes), n, 2.0 / (n + 1));
            case "wma" -> wma(box(closes), n);
            case "rsi" -> {
                Double[] r = rsi(closes, (int) Math.round(param(params, "n", 14)));
                yield "ma".equals(line) ? sma(r, (int) Math.round(param(params, "ma", 14))) : r;
            }
            case "macd" -> macd(closes, (int) Math.round(param(params, "fast", 12)), (int) Math.round(param(params, "slow", 26)),
                    (int) Math.round(param(params, "signal", 9)), line);
            case "bb" -> bollinger(closes, n, param(params, "k", 2), line);
            default -> null;
        };
        int at = closes.length - 1 - (int) Math.round(param(params, "off", 0));
        return out == null || at < 0 || at >= out.length ? null : out[at];
    }

    private static double param(Map<String, Double> p, String key, double def) {
        Double v = p == null ? null : p.get(key);
        return v == null || !Double.isFinite(v) ? def : v;
    }

    private static Double[] box(double[] v) {
        Double[] out = new Double[v.length];
        for (int i = 0; i < v.length; i++) out[i] = v[i];
        return out;
    }

    /** Media simple de las últimas {@code n} cifras seguidas sin huecos. */
    static Double[] sma(Double[] v, int n) {
        Double[] out = new Double[v.length];
        double sum = 0;
        int run = 0;
        for (int i = 0; i < v.length; i++) {
            Double x = v[i];
            if (x == null) {
                sum = 0;
                run = 0;
                continue;
            }
            sum += x;
            run++;
            if (run > n) sum -= v[i - n];
            if (run >= n) out[i] = sum / n;
        }
        return out;
    }

    /** Media exponencial sembrada con la simple de las primeras {@code n}, como en el gráfico. */
    static Double[] ema(Double[] v, int n, double alpha) {
        Double[] out = new Double[v.length];
        Double prev = null;
        double sum = 0;
        int run = 0;
        for (int i = 0; i < v.length; i++) {
            Double x = v[i];
            if (x == null) {
                if (prev == null) {
                    sum = 0;
                    run = 0;
                }
                continue;
            }
            if (prev == null) {
                sum += x;
                if (++run == n) out[i] = prev = sum / n;
            } else {
                out[i] = prev = prev + alpha * (x - prev);
            }
        }
        return out;
    }

    static Double[] wma(Double[] v, int n) {
        Double[] out = new Double[v.length];
        double den = n * (n + 1) / 2.0;
        for (int i = n - 1; i < v.length; i++) {
            double s = 0;
            boolean ok = true;
            for (int k = 0; k < n; k++) {
                Double x = v[i - k];
                if (x == null) {
                    ok = false;
                    break;
                }
                s += x * (n - k);
            }
            if (ok) out[i] = s / den;
        }
        return out;
    }

    static Double[] rsi(double[] c, int n) {
        Double[] gain = new Double[c.length];
        Double[] loss = new Double[c.length];
        for (int i = 1; i < c.length; i++) {
            gain[i] = Math.max(c[i] - c[i - 1], 0);
            loss[i] = Math.max(c[i - 1] - c[i], 0);
        }
        Double[] g = ema(gain, n, 1.0 / n);
        Double[] l = ema(loss, n, 1.0 / n);
        Double[] out = new Double[c.length];
        for (int i = 0; i < c.length; i++) {
            if (g[i] == null || l[i] == null) continue;
            out[i] = l[i] == 0 ? (g[i] == 0 ? 50 : 100) : 100 - 100 / (1 + g[i] / l[i]);
        }
        return out;
    }

    static Double[] macd(double[] c, int fast, int slow, int signal, String line) {
        Double[] f = ema(box(c), fast, 2.0 / (fast + 1));
        Double[] s = ema(box(c), slow, 2.0 / (slow + 1));
        Double[] m = new Double[c.length];
        for (int i = 0; i < c.length; i++) if (f[i] != null && s[i] != null) m[i] = f[i] - s[i];
        if ("macd".equals(line)) return m;
        Double[] sig = ema(m, signal, 2.0 / (signal + 1));
        if ("signal".equals(line)) return sig;
        Double[] h = new Double[c.length];
        for (int i = 0; i < c.length; i++) if (m[i] != null && sig[i] != null) h[i] = m[i] - sig[i];
        return h;
    }

    static Double[] bollinger(double[] c, int n, double k, String line) {
        Double[] mid = sma(box(c), n);
        if ("mid".equals(line)) return mid;
        Double[] out = new Double[c.length];
        for (int i = 0; i < c.length; i++) {
            if (mid[i] == null) continue;
            double s = 0;
            for (int j = i - n + 1; j <= i; j++) s += (c[j] - mid[i]) * (c[j] - mid[i]);
            double sd = Math.sqrt(s / n);
            out[i] = "upper".equals(line) ? mid[i] + k * sd : mid[i] - k * sd;
        }
        return out;
    }
}
