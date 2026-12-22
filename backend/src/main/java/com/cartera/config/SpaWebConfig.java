package com.cartera.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.EncodedResourceResolver;
import org.springframework.web.servlet.resource.PathResourceResolver;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;
import org.springframework.web.servlet.resource.ResourceResolverChain;
import org.springframework.web.util.UrlPathHelper;

import java.io.IOException;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * La web compilada (frontend/dist, copiada a static/ en el Dockerfile). Los ficheros con hash de assets/ no cambian
 * nunca; index.html y el service worker se revalidan siempre. Las rutas de la SPA (/demo…) devuelven index.html;
 * la API, los ficheros que no existen y lo que piden los escáneres (/.env, /v3/api-docs…) dan un 404 de verdad. Cualquier
 * otra dirección también responde 404, pero con la página de la app ({@link UnknownRouteStatus}).
 *
 * <p>Precomprimidos: el build de Vite deja junto a cada fichero un .br y un .gz, y {@link BrotliFirstResolver} sirve
 * el que acepte el navegador (brotli antes que gzip). Así no se comprime en cada petición con 0,1 CPU, y
 * Cloudflare no recomprime en brotli lo que le llega en gzip. Lo que no tiene precomprimido (la API) lo sigue
 * comprimiendo Tomcat ({@code server.compression}), que no toca una respuesta que ya lleva Content-Encoding.
 */
@Configuration
public class SpaWebConfig implements WebMvcConfigurer {

    private static final String STATIC = "classpath:/static/";
    /** Lo que parece un fichero de la web y no está da 404; lo demás (/demo, /valor/SAN.MC) es una ruta de la SPA. */
    private static final Pattern WEB_EXTENSION = Pattern.compile(
            "(?i:html?|js|mjs|css|map|json|webmanifest|txt|xml|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|br|gz)");
    /**
     * Lo que piden los escáneres de vulnerabilidades: ficheros o carpetas ocultos (/.env, /.git/config), código y
     * configuración de servidor (.php, .yml, .bak…) y documentación de API o paneles que aquí no existen. Con la SPA
     * respondían 200 y parecía que estaban. Las extensiones no chocan con los sufijos de bolsa de los símbolos
     * (SAN.MC, VUSA.L, BRK.B), que sí son rutas de la SPA.
     */
    private static final Pattern PROBE_EXTENSION = Pattern.compile(
            "(?i:php\\d?|aspx?|jspx?|cgi|env|ini|conf|cfg|config|ya?ml|toml|properties|sql|bak|old"
                    + "|orig|swp|log|zip|tgz|tar|rar|7z|pem|key|crt)");
    private static final Pattern PROBE_START = Pattern.compile("(?i:v[23]/api-docs|swagger|wp-|cgi-bin|phpmyadmin|actuator)");

    /**
     * Las direcciones que la web entiende: las de {@code frontend/src/routes.ts} y {@code features/auth/safeNext.ts}, y
     * las mismas dentro de la demo. SpaWebTest comprueba que las pestañas de la cartera sean las de ese fichero. Se
     * admiten además /valor/SAN.MC y /cartera/SAN.MC, enlaces antiguos a la ficha de un valor: la web los lleva a la
     * última pantalla.
     */
    private static final Pattern SPA_ROUTE = Pattern.compile(
            "(?:demo(?:/|$))?(?:|login|registro|recuperar|reset-password"
                    + "|lista(?:/(?:visitados|0*[1-9]\\d*))?"
                    + "|cartera(?:/(?:resumen|abiertas|exposicion|dividendos|cerradas|registro|renta))?"
                    + "|(?:cartera|valor)/(?:\\^|%5E)?[A-Z0-9][A-Z0-9.=-]{0,30})/?");

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new UnknownRouteStatus());
    }

    /** Lo que ni es de la API, ni parece un fichero, ni lo piden los escáneres: recibe index.html. */
    static boolean servesIndex(String path) {
        if (path.startsWith("api/") || path.equals("api")) return false;
        if (path.startsWith(".") || path.contains("/.") || PROBE_START.matcher(path).lookingAt()) return false;
        // Solo se compara lo que hay tras el último punto. Una expresión sobre la dirección entera la recorría una vez por
        // cada «/.» que trajera: cualquiera, sin cuenta, podía mandar una larga y ocupar la CPU.
        String extension = path.substring(path.lastIndexOf('.') + 1);
        return extension.length() == path.length()
                || !WEB_EXTENSION.matcher(extension).matches() && !PROBE_EXTENSION.matcher(extension).matches();
    }

    /**
     * Una dirección que no existe responde 404 en vez de 200, con la misma página: quien se equivoca al escribirla ve la
     * app igual que antes (la portada o su última pantalla), y el service worker enseña la respuesta tal cual, sea cual
     * sea su estado. Se pone antes de servir la página porque quien la sirve no toca el estado.
     */
    static final class UnknownRouteStatus implements HandlerInterceptor {
        @Override
        public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
            if (handler instanceof ResourceHttpRequestHandler) {
                String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request).replaceFirst("^/+", "");
                if (servesIndex(path) && !SPA_ROUTE.matcher(path).matches()) response.setStatus(HttpStatus.NOT_FOUND.value());
            }
            return true;
        }
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/assets/**")
                .addResourceLocations(STATIC + "assets/")
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePublic().immutable())
                .resourceChain(true)
                .addResolver(new BrotliFirstResolver());
        registry.addResourceHandler("/**")
                .addResourceLocations(STATIC)
                .setCacheControl(CacheControl.noCache())
                // Los ficheros del jar tienen todos la fecha de 1980: con Last-Modified, el navegador recibía un 304
                // tras cada despliegue y se quedaba con el index.html (y el front) anterior.
                .setUseLastModified(false)
                .resourceChain(true)
                .addResolver(new BrotliFirstResolver())
                .addResolver(new SpaResolver());
    }

    static final class SpaResolver extends PathResourceResolver {
        @Override
        protected Resource getResource(String path, Resource location) throws IOException {
            Resource found = super.getResource(path, location);
            if (found != null) return found;
            if (!servesIndex(path)) return null;
            return super.getResource("index.html", location);
        }
    }

    /**
     * {@link EncodedResourceResolver} prueba las codificaciones en el orden de Accept-Encoding, y los navegadores mandan
     * «gzip, deflate, br, zstd» (Cloudflare, «gzip, br»): gzip ganaba siempre. Aquí brotli va primero si se acepta.
     */
    static final class BrotliFirstResolver extends EncodedResourceResolver {
        @Override
        protected Resource resolveResourceInternal(HttpServletRequest request, String requestPath,
                                                   List<? extends Resource> locations, ResourceResolverChain chain) {
            return super.resolveResourceInternal(request == null ? null : new BrotliFirst(request), requestPath,
                    locations, chain);
        }
    }

    static final class BrotliFirst extends HttpServletRequestWrapper {
        BrotliFirst(HttpServletRequest request) {
            super(request);
        }

        @Override
        public String getHeader(String name) {
            String value = super.getHeader(name);
            if (value == null || !HttpHeaders.ACCEPT_ENCODING.equalsIgnoreCase(name)) return value;
            List<String> codings = Arrays.stream(value.split(",")).map(String::trim).filter(c -> !c.isEmpty()).toList();
            return Stream.concat(codings.stream().filter(BrotliFirst::isBrotli), codings.stream().filter(c -> !isBrotli(c)))
                    .collect(Collectors.joining(", "));
        }

        static boolean isBrotli(String coding) {
            String c = coding.toLowerCase(Locale.ROOT);
            return c.equals("br") || c.startsWith("br;");
        }
    }
}
