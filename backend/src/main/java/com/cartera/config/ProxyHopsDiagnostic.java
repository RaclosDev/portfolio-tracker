package com.cartera.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletRequestWrapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * TEMPORAL (auditoría del 21-dic, límite de intentos por IP). {@link RateLimitingFilter} toma como IP del visitante el
 * último valor de X-Forwarded-For; si en producción ese valor es el de un proxy interno, todos los visitantes comparten
 * cupo. Tras cada arranque apunta con qué forma llegan las peticiones: cuántos valores trae la cabecera, de qué tipo es
 * cada uno y con cuál coincide CF-Connecting-IP. Con esos datos se corrige el límite y se borra esta clase.
 * <p>
 * Nunca apunta una IP ni parte de ella: solo palabras fijas y posiciones. Cada forma distinta sale una vez (si no, la
 * comprobación de Render y UptimeRobot, que llaman sin parar, llenarían solas las líneas), con {@link #MAX_LINES} como
 * mucho y mirando solo las primeras {@link #MAX_REQUESTS} peticiones.
 */
@Component
@Slf4j
public class ProxyHopsDiagnostic extends OncePerRequestFilter {

    static final int MAX_LINES = 20;
    static final int MAX_REQUESTS = 5_000;
    /** Valores que se describen por petición: la cabecera la puede alargar cualquiera. */
    private static final int MAX_HOPS = 8;

    /** https://www.cloudflare.com/ips-v4 e ips-v6, consultadas el 22-dic-2026. */
    private static final List<String> CLOUDFLARE = List.of(
            "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
            "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
            "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
            "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
            "2a06:98c0::/29", "2c0f:f248::/32");
    private static final List<String> PRIVATE = List.of("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7");
    private static final List<String> RESERVED = List.of("127.0.0.0/8", "::1/128", "169.254.0.0/16", "fe80::/10",
            "100.64.0.0/10", "0.0.0.0/8");
    private static final Pattern IPV4 = Pattern.compile("(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?:\\.(?!$)|$)){4}");
    private static final Pattern IPV6 = Pattern.compile("[0-9a-fA-F:.]*:[0-9a-fA-F:.]*");

    private final AtomicInteger requests = new AtomicInteger();
    private final Set<String> seen = ConcurrentHashMap.newKeySet();

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return requests.get() >= MAX_REQUESTS || seen.size() >= MAX_LINES;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        requests.incrementAndGet();
        note(describe(original(request)));
        chain.doFilter(request, response);
    }

    /** Apunta una forma nueva. Sincronizado para no pasar del máximo con peticiones a la vez. */
    private synchronized void note(String shape) {
        if (seen.size() < MAX_LINES && seen.add(shape)) log.info("Diagnóstico de saltos: {}", shape);
    }

    /** La petición tal como llegó: ForwardedHeaderFilter esconde X-Forwarded-For y cambia la dirección. */
    private static HttpServletRequest original(HttpServletRequest request) {
        ServletRequest raw = request;
        while (raw instanceof ServletRequestWrapper wrapper) raw = wrapper.getRequest();
        return raw instanceof HttpServletRequest http ? http : request;
    }

    /** P. ej. «dominio=propio; X-Forwarded-For=3 [público, Cloudflare, privado]; CF-Connecting-IP=público (posición 1)…». */
    static String describe(HttpServletRequest request) {
        List<String> hops = new ArrayList<>();
        for (String header : Collections.list(request.getHeaders("X-Forwarded-For"))) {
            for (String hop : header.split(",")) if (!hop.isBlank()) hops.add(hop.trim());
        }
        List<String> kinds = new ArrayList<>(hops.stream().limit(MAX_HOPS).map(ProxyHopsDiagnostic::kind).toList());
        if (hops.size() > MAX_HOPS) kinds.add("…");
        String count = hops.size() > MAX_HOPS ? "más de " + MAX_HOPS : String.valueOf(hops.size());
        return "dominio=" + domain(request.getHeader("Host"))
                + "; X-Forwarded-For=" + count + " " + kinds
                + "; CF-Connecting-IP=" + connecting(request.getHeader("CF-Connecting-IP"), hops)
                + "; conexión=" + kind(request.getRemoteAddr());
    }

    private static String connecting(String value, List<String> hops) {
        if (value == null) return "no llega";
        InetAddress ip = parse(value.trim());
        List<Integer> positions = new ArrayList<>();
        for (int i = 0; ip != null && i < Math.min(hops.size(), MAX_HOPS); i++) {
            if (ip.equals(parse(hops.get(i)))) positions.add(i + 1);
        }
        return kind(value.trim()) + (positions.isEmpty() ? " (no coincide con ninguna posición)" : " (posición " + positions + ")");
    }

    /** Por cuál de los dos dominios se ha entrado. El de Render es público aunque no se enseñe en ningún sitio. */
    private static String domain(String host) {
        if (host == null) return "ninguno";
        String name = host.toLowerCase(Locale.ROOT).replaceFirst(":\\d+$", "");
        if (name.endsWith(".onrender.com")) return "onrender.com";
        return name.endsWith(".raclos.es") ? "propio" : "otro";
    }

    static String kind(String value) {
        InetAddress ip = parse(value);
        if (ip == null) return "no es una IP";
        if (inAny(ip, CLOUDFLARE)) return "Cloudflare";
        if (inAny(ip, PRIVATE)) return "privado";
        return inAny(ip, RESERVED) ? "reservado" : "público";
    }

    private static boolean inAny(InetAddress ip, List<String> ranges) {
        return ranges.stream().anyMatch(range -> inRange(ip.getAddress(), range));
    }

    private static boolean inRange(byte[] ip, String range) {
        int slash = range.indexOf('/');
        InetAddress base = parse(range.substring(0, slash));
        if (base == null || base.getAddress().length != ip.length) return false;
        byte[] net = base.getAddress();
        int bits = Integer.parseInt(range.substring(slash + 1));
        for (int i = 0; i < bits; i++) {
            int mask = 0x80 >> (i % 8);
            if ((ip[i / 8] & mask) != (net[i / 8] & mask)) return false;
        }
        return true;
    }

    /** Solo direcciones escritas con cifras: con un nombre, {@code getByName} saldría a preguntar al DNS. */
    private static InetAddress parse(String value) {
        if (value == null || !(IPV4.matcher(value).matches() || IPV6.matcher(value).matches())) return null;
        try {
            return InetAddress.getByName(value);
        } catch (UnknownHostException e) {
            return null;
        }
    }
}
