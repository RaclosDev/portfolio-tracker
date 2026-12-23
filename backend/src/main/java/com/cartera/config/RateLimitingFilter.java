package com.cartera.config;

import org.springframework.web.util.UrlPathHelper;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletRequestWrapper;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HexFormat;
import java.util.List;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Límite de intentos en las rutas de entrada ({@code /api/auth/password/**}, {@code /api/auth/google/**} y
 * {@code /api/auth/passkeys/**}), por IP y en total: frena que se prueben contraseñas a ciegas. También en los logos públicos y en los informes de
 * errores del navegador, que son anónimos. Ventana fija en memoria (una sola instancia).
 * <p>
 * El resto de la API, que va con sesión, tiene un tope por cuenta (ver {@link #MAX_USER_REQUESTS_PER_MINUTE}): con el
 * registro abierto, cualquiera con una cuenta podía pedir cotizaciones en bucle y ocupar los hilos del servidor. Ese
 * tope está muy por encima de lo que pide la web, que ya sondea cada dos segundos; lo estricto se queda en lo que de
 * verdad cuesta (restaurar una copia, el aviso de prueba, las velas de toda la historia).
 * <p>
 * En producción la IP es la de {@code CF-Connecting-IP} ({@code app.rate-limiting.client-ip-header}): la escribe
 * Cloudflare, por donde entra todo el tráfico de Render, y pisa la que mande el cliente. X-Forwarded-For llega allí
 * como «visitante, Cloudflare, proxy interno de Render»: con el último valor, todos los visitantes compartían cupo y
 * los intentos de uno dejaban fuera al resto (medido el 22-dic-2026).
 * <p>
 * Sin esa cabecera, la IP sale de X-Forwarded-For contando saltos desde la derecha
 * ({@code app.rate-limiting.trusted-proxy-hops}): el primer valor lo escribe el cliente y se puede inventar. Todo se
 * lee de la petición original porque {@code ForwardedHeaderFilter} ya ha sustituido la dirección y quitado cabeceras.
 */
@Component
public class RateLimitingFilter extends OncePerRequestFilter {

    private static final String AUTH_PREFIX = "/api/auth/";
    private static final String GLOBAL = "*";
    private static final String LOGO_PREFIX = "/api/public/logo/";
    /** Logos por IP y minuto: una lista larga pide decenas a la vez, pero no cientos. */
    static final int MAX_LOGOS_PER_MINUTE = 240;
    private static final String LOGOS = "/api/public/logos";
    /** Peticiones de varios logos (hasta 60 cada una) por IP y minuto: tres listas de cientos de valores. */
    static final int MAX_LOGO_LISTS_PER_MINUTE = 20;
    /** El widget de Android se pone al día cada media hora o al tocarlo. */
    private static final String WIDGET = "/api/widget";
    static final int MAX_WIDGET_PER_MINUTE = 20;
    /** La app de Android cambia de token muy de tarde en tarde. */
    private static final String NATIVE_TOKEN = "/api/push/native-token";
    static final int MAX_NATIVE_TOKENS_PER_MINUTE = 20;
    private static final String CLIENT_ERRORS = "/api/client-errors";
    private static final String CLIENT_VITALS = "/api/client-errors/vitals";
    /** Informes de errores del navegador por IP y minuto: cada página manda como mucho 5. */
    static final int MAX_CLIENT_ERRORS_PER_MINUTE = 20;
    /** Recuperar la contraseña manda un correo (pedir el enlace) o prueba un token (usarlo): topes por IP y hora. */
    static final int MAX_PASSWORD_FORGOT_PER_HOUR = 10;
    static final int MAX_PASSWORD_RESET_PER_HOUR = 20;
    private static final String REGISTER = "/api/auth/password/register";
    /**
     * Cuentas nuevas por hora entre todas las IP: lo que tarda en llenarse la base de datos si alguien las crea en
     * serie. Cuenta las que se crean de verdad (201), no los intentos: la pantalla de acceso prueba a registrar
     * cuando la contraseña no vale, y antes cada contraseña mal escrita de cualquiera gastaba un hueco de todos.
     */
    static final int MAX_ACCOUNTS_CREATED_PER_HOUR = 30;

    /**
     * Peticiones por cuenta y minuto, sumando todos sus dispositivos. La web sondea sola: la lista o la cartera en
     * pantalla cada 2 s (30/min) y cada gráfico abierto otras 30/min de precio en directo más sus velas. Una sesión
     * normal (dos pestañas a la vista, cada una con su lista y un gráfico) son unas 130/min; la más cargada que
     * permite la interfaz (dos ventanas con cuatro gráficos cada una y el móvil) ronda las 400, y pasar deprisa de
     * un valor a otro añade picos de varios cientos. 1.800 son unas catorce veces el uso normal y cuatro veces el
     * más cargado: nadie que use la web lo ve, y quien lance un bucle se queda en 30 peticiones por segundo.
     */
    static final int MAX_USER_REQUESTS_PER_MINUTE = 1_800;
    /**
     * Restaurar una copia (subida o de las guardadas) por cuenta cada diez minutos: cada una borra y vuelve a escribir
     * todos los datos de la cuenta y guarda antes otra copia de varios megas.
     */
    public static final int MAX_RESTORES_PER_10_MINUTES = 10;
    /** Avisos de prueba por cuenta cada diez minutos: cada uno sale hacia todos los dispositivos de la cuenta. */
    static final int MAX_PUSH_TESTS_PER_10_MINUTES = 20;
    /**
     * Velas de toda la historia por cuenta y minuto: decenas de años de datos pedidos a la fuente. El gráfico las pide
     * una vez por valor al alejarse hasta el principio (cuatro a la vez con cuatro gráficos) y las guarda seis horas.
     */
    static final int MAX_FULL_HISTORIES_PER_MINUTE = 30;
    private static final String BEARER_PREFIX = "Bearer ";

    private final boolean enabled;
    private final Cache<String, AtomicInteger> logins = window(Duration.ofMinutes(15));
    private final Cache<String, AtomicInteger> passkeyLogins = window(Duration.ofMinutes(15));
    private final Cache<String, AtomicInteger> registrations = window(Duration.ofHours(1));
    private final Cache<String, AtomicInteger> passwordResets = window(Duration.ofHours(1));
    private final Cache<String, AtomicInteger> burst = window(Duration.ofMinutes(1));
    private final Cache<String, AtomicInteger> logoRequests = window(Duration.ofMinutes(1));
    private final Cache<String, AtomicInteger> clientErrors = window(Duration.ofMinutes(1));
    private final Cache<String, AtomicInteger> userRequests = window(Duration.ofMinutes(1));
    private final Cache<String, AtomicInteger> fullHistories = window(Duration.ofMinutes(1));
    private final Cache<String, AtomicInteger> restores = window(Duration.ofMinutes(10));
    private final Cache<String, AtomicInteger> pushTests = window(Duration.ofMinutes(10));

    private final int trustedProxyHops;
    /** Cabecera con la IP del visitante que escribe el proxy de entrada; vacía si no lo hay (en local). */
    private final String clientIpHeader;
    private final JwtUtil jwtUtil;

    public RateLimitingFilter(@Value("${app.rate-limiting.enabled:true}") boolean enabled,
                              @Value("${app.rate-limiting.trusted-proxy-hops:1}") int trustedProxyHops,
                              @Value("${app.rate-limiting.client-ip-header:}") String clientIpHeader,
                              JwtUtil jwtUtil) {
        this.enabled = enabled;
        this.trustedProxyHops = trustedProxyHops;
        this.clientIpHeader = clientIpHeader;
        this.jwtUtil = jwtUtil;
    }

    private static Cache<String, AtomicInteger> window(Duration length) {
        return Caffeine.newBuilder().expireAfterWrite(length).maximumSize(10_000).build();
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!enabled) return true;
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        return !limitedByIp(request.getMethod(), path) && bearerToken(request, path) == null;
    }

    /** Rutas anónimas con tope por IP: los logos públicos, los informes de errores y las de entrada. */
    private static boolean limitedByIp(String method, String path) {
        if ("GET".equalsIgnoreCase(method)) return path.startsWith(LOGO_PREFIX) || path.equals(LOGOS) || path.equals(WIDGET);
        if (!"POST".equalsIgnoreCase(method)) return false;
        if (isClientReport(path) || path.equals(NATIVE_TOKEN)) return true;
        return path.startsWith(AUTH_PREFIX) && !path.startsWith("/api/auth/session/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        if (limitedByIp(request.getMethod(), path) && !allowedForIp(path, clientIp(request))) {
            reject(response, "Demasiados intentos. Espera unos minutos y vuelve a probar.");
            return;
        }
        if (!allowedForUser(request, path)) {
            reject(response, "Demasiadas peticiones seguidas. Espera un minuto y vuelve a probar.");
            return;
        }
        chain.doFilter(request, response);
        if (path.equals(REGISTER) && response.getStatus() == HttpStatus.CREATED.value()) {
            take(registrations, GLOBAL, MAX_ACCOUNTS_CREATED_PER_HOUR);
        }
    }

    private static void reject(HttpServletResponse response, String message) throws IOException {
        response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
        response.setHeader("Retry-After", "60");
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write("{\"error\": \"" + message + "\"}");
    }

    /**
     * Topes por cuenta de la API con sesión. La cuenta sale del access token, que se comprueba aquí porque este filtro
     * va antes que el de la sesión; una petición sin token válido no gasta nada y la rechaza después la seguridad.
     */
    private boolean allowedForUser(HttpServletRequest request, String path) {
        String token = bearerToken(request, path);
        if (token == null) return true;
        String user = jwtUtil.verify(token).map(Object::toString).orElse(null);
        if (user == null) return true;
        if (!take(userRequests, user, MAX_USER_REQUESTS_PER_MINUTE)) return false;
        String method = request.getMethod();
        if ("POST".equalsIgnoreCase(method)) {
            if (path.equals("/api/backup") || (path.startsWith("/api/snapshots/") && path.endsWith("/restore"))) {
                return take(restores, user, MAX_RESTORES_PER_10_MINUTES);
            }
            if (path.equals("/api/push/test")) return take(pushTests, user, MAX_PUSH_TESTS_PER_10_MINUTES);
        } else if ("GET".equalsIgnoreCase(method) && path.startsWith("/api/market/candles/")
                && "max".equals(request.getParameter("range"))) {
            return take(fullHistories, user, MAX_FULL_HISTORIES_PER_MINUTE);
        }
        return true;
    }

    /** El access token de una petición a la API, o null si no lleva. */
    private static String bearerToken(HttpServletRequest request, String path) {
        if (!path.startsWith("/api/")) return null;
        String header = request.getHeader(HttpHeaders.AUTHORIZATION);
        return header != null && header.startsWith(BEARER_PREFIX) ? header.substring(BEARER_PREFIX.length()) : null;
    }

    private boolean allowedForIp(String path, String ip) {
        // El total es solo un techo de seguridad: alto para que un único atacante no deje fuera a todos.
        boolean allowed;
        if (path.startsWith(LOGO_PREFIX)) {
            // Logos públicos (cada ISIN desconocido cuesta una búsqueda a una API externa): tope por IP.
            allowed = take(logoRequests, ip, MAX_LOGOS_PER_MINUTE);
        } else if (path.equals(LOGOS)) {
            allowed = take(burst, "logos|" + ip, MAX_LOGO_LISTS_PER_MINUTE);
        } else if (path.equals(WIDGET)) {
            allowed = take(burst, "widget|" + ip, MAX_WIDGET_PER_MINUTE);
        } else if (path.equals(NATIVE_TOKEN)) {
            allowed = take(burst, "native-token|" + ip, MAX_NATIVE_TOKENS_PER_MINUTE);
        } else if (isClientReport(path)) {
            // Anónimo: sin tope, cualquiera llenaría el log y la cuota de Sentry.
            allowed = take(clientErrors, ip, MAX_CLIENT_ERRORS_PER_MINUTE) && take(clientErrors, GLOBAL, 300);
        } else {
            allowed = take(burst, ip, 30) && take(burst, GLOBAL, 600);
            if (allowed && path.equals("/api/auth/password/login")) allowed = take(logins, ip, 10);
            // Una firma de llave no se puede adivinar, pero cada intento cuesta una verificación: mismo techo holgado.
            if (allowed && path.equals("/api/auth/passkeys/login")) allowed = take(passkeyLogins, ip, 30);
            if (allowed && path.equals(REGISTER)) {
                allowed = take(registrations, ip, 5) && count(registrations, GLOBAL) < MAX_ACCOUNTS_CREATED_PER_HOUR;
            }
            if (allowed && path.equals("/api/auth/password/forgot")) {
                allowed = take(passwordResets, "forgot|" + ip, MAX_PASSWORD_FORGOT_PER_HOUR)
                        && take(passwordResets, "forgot|" + GLOBAL, 200);
            }
            if (allowed && path.equals("/api/auth/password/reset")) {
                allowed = take(passwordResets, "reset|" + ip, MAX_PASSWORD_RESET_PER_HOUR);
            }
        }
        return allowed;
    }

    /** La IP del visitante según el proxy de confianza (no la que manda el navegador); de una IPv6, solo su red. */
    public String clientIp(HttpServletRequest request) {
        return network(address(request));
    }

    private String address(HttpServletRequest request) {
        ServletRequest original = request;
        while (original instanceof ServletRequestWrapper wrapper) original = wrapper.getRequest();
        HttpServletRequest raw = original instanceof HttpServletRequest http ? http : request;
        if (!clientIpHeader.isBlank()) {
            String ip = raw.getHeader(clientIpHeader);
            if (ip != null && !ip.isBlank()) return ip.trim();
        }
        if (trustedProxyHops > 0) {
            List<String> hops = new ArrayList<>();
            Enumeration<String> headers = raw.getHeaders("X-Forwarded-For");
            while (headers != null && headers.hasMoreElements()) {
                for (String hop : headers.nextElement().split(",")) {
                    if (!hop.isBlank()) hops.add(hop.trim());
                }
            }
            if (!hops.isEmpty()) return hops.get(Math.max(0, hops.size() - trustedProxyHops));
        }
        return raw.getRemoteAddr();
    }

    /**
     * Una conexión IPv6 dispone de una red /64 entera y puede estrenar dirección en cada petición: contando por
     * dirección, el tope no frenaría a nadie. Una IPv4 se queda como está.
     */
    private static String network(String ip) {
        if (ip == null || ip.indexOf(':') < 0) return ip;
        try {
            // Con «:» solo puede ser una dirección escrita con cifras: no se pregunta al DNS.
            byte[] bytes = InetAddress.getByName(ip).getAddress();
            return bytes.length == 16 ? HexFormat.of().formatHex(bytes, 0, 8) + "/64" : ip;
        } catch (UnknownHostException e) {
            return ip;
        }
    }

    /** Lo que manda el navegador sin sesión: errores y tiempos de carga comparten tope. */
    private static boolean isClientReport(String path) {
        return path.equals(CLIENT_ERRORS) || path.equals(CLIENT_VITALS);
    }

    private static boolean take(Cache<String, AtomicInteger> counters, String key, int max) {
        return counters.get(key, k -> new AtomicInteger()).incrementAndGet() <= max;
    }

    /** Cuánto lleva gastado un contador, sin gastar. */
    private static int count(Cache<String, AtomicInteger> counters, String key) {
        AtomicInteger counter = counters.getIfPresent(key);
        return counter == null ? 0 : counter.get();
    }
}
