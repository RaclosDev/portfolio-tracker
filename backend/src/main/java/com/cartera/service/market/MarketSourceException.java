package com.cartera.service.market;

import java.util.regex.Pattern;

/**
 * Fallo de una fuente de mercado. Quien lo recibe decide si pausar la fuente por lo que pasó, no por lo que dice el
 * mensaje: el código HTTP con que contestó ({@link #status()}) o que no llegó a contestar ({@link #unreachable()}).
 * El mensaje sigue llevando el código («HTTP 429», «HTTP 503»…) o «timeout» porque se enseña en {@code /api/health};
 * nunca lleva la consulta de la URL (va con los símbolos pedidos).
 *
 * <p>Antes se clasificaba con una expresión regular sobre el mensaje, que lleva la ruta y un trozo de la respuesta:
 * un 404 de {@code …/quoteSummary/500.PA} «tenía un 500» y pausaba Yahoo un minuto para todos.
 */
public class MarketSourceException extends RuntimeException {

    private static final Pattern RATE_LIMIT = Pattern.compile("\\b429\\b|too many requests", Pattern.CASE_INSENSITIVE);
    private static final Pattern OUTAGE =
            Pattern.compile("\\b5\\d\\d\\b|timeout|timed out|fetch failed|ECONN", Pattern.CASE_INSENSITIVE);

    /** Código HTTP con que contestó la fuente; 0 si el fallo no es una respuesta HTTP. */
    private final int status;
    /** La fuente no llegó a contestar: sin conexión, conexión cortada o fuera de plazo. */
    private final boolean unreachable;

    public MarketSourceException(String message) {
        this(message, null, 0, false);
    }

    public MarketSourceException(String message, Throwable cause) {
        this(message, cause, 0, false);
    }

    private MarketSourceException(String message, Throwable cause, int status, boolean unreachable) {
        super(message, cause);
        this.status = status;
        this.unreachable = unreachable;
    }

    /** La fuente contestó con un código que no es 2xx. */
    public static MarketSourceException http(int status, String message) {
        return new MarketSourceException(message, null, status, false);
    }

    /** La fuente no contestó (red caída, conexión cortada o plazo agotado). */
    public static MarketSourceException unreachable(String message, Throwable cause) {
        return new MarketSourceException(message, cause, 0, true);
    }

    public int status() {
        return status;
    }

    public boolean unreachable() {
        return unreachable;
    }

    /** ¿La fuente nos está limitando? */
    public static boolean isRateLimit(Throwable error) {
        if (!fromSource(error)) return RATE_LIMIT.matcher(text(error)).find();
        MarketSourceException known = classified(error);
        return known != null && known.status == 429;
    }

    /** ¿Fallo de la fuente (y no de un símbolo concreto)? Esos pausan la fuente un rato. */
    public static boolean isOutage(Throwable error) {
        if (!fromSource(error)) return OUTAGE.matcher(text(error)).find();
        MarketSourceException known = classified(error);
        return known != null && (known.unreachable || known.status / 100 == 5);
    }

    /**
     * El primer fallo de la cadena que sabe qué pasó (lleva código o es de red). Se mira toda la cadena porque las
     * fuentes envuelven el error original en otro con un mensaje más claro (la credencial de Yahoo, por ejemplo).
     */
    private static MarketSourceException classified(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            if (t instanceof MarketSourceException m && (m.status != 0 || m.unreachable)) return m;
        }
        return null;
    }

    /**
     * ¿Hay en la cadena algún fallo nuestro? Si lo hay, manda lo que diga (y si no dice nada, no es una caída: una
     * ficha ilegible o un símbolo sin datos). Solo los errores ajenos, que no saben decirlo, se siguen leyendo por
     * el texto, como antes.
     */
    private static boolean fromSource(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            if (t instanceof MarketSourceException) return true;
        }
        return false;
    }

    /** Texto corto de un error para el diagnóstico público: sin la consulta de las URL. */
    public static String summary(Throwable error) {
        String s = String.valueOf(error.getMessage()).replaceAll("\\?[^\\s\"')]*", "");
        return s.length() > 200 ? s.substring(0, 200) : s;
    }

    /** Mensaje del error y de sus causas. */
    public static String text(Throwable error) {
        StringBuilder sb = new StringBuilder();
        for (Throwable t = error; t != null && sb.length() < 2000; t = t.getCause()) {
            sb.append(t.getClass().getSimpleName()).append(": ").append(t.getMessage()).append(' ');
        }
        return sb.toString();
    }
}
