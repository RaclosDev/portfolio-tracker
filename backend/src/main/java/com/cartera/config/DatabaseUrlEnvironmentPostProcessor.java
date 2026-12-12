package com.cartera.config;

import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Neon y Render dan la base de datos como {@code postgresql://usuario:clave@host/bd?sslmode=require}. Si DATABASE_URL
 * viene así, se traduce a la URL JDBC con su usuario y contraseña; una URL {@code jdbc:} se deja como está.
 *
 * <p>Si la URL es la del <b>pooler de Neon</b> ({@code ep-…-pooler.….neon.tech}), las migraciones de Flyway van por la
 * conexión directa (el mismo host sin {@code -pooler}), como recomienda Neon. El pooler es PgBouncer en modo
 * transacción: no conserva nada de la sesión entre transacciones, y Flyway depende de la sesión (fija el search_path
 * del esquema antes de migrar y toma un candado para que no migren dos a la vez). Por el pooler, una migración podía
 * acabar creando sus tablas en {@code public}. La aplicación sigue por el pooler, que es para lo que está.
 */
public class DatabaseUrlEnvironmentPostProcessor implements EnvironmentPostProcessor, Ordered {

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment env, SpringApplication app) {
        String url = env.getProperty("DATABASE_URL");
        Map<String, Object> props = toDatasource(url);
        if (props.isEmpty() && url != null && url.startsWith(JDBC)) {
            // URL jdbc: con PGUSER y PGPASSWORD aparte: Flyway usa los mismos.
            String direct = directNeonUrl(url);
            if (direct != null) {
                props.put("spring.flyway.url", direct);
                props.put("spring.flyway.user", "${spring.datasource.username}");
                props.put("spring.flyway.password", "${spring.datasource.password}");
            }
        }
        if (!props.isEmpty()) env.getPropertySources().addFirst(new MapPropertySource("databaseUrl", props));
    }

    static Map<String, Object> toDatasource(String url) {
        Map<String, Object> props = new HashMap<>();
        if (url == null || !(url.startsWith("postgres://") || url.startsWith("postgresql://"))) return props;
        URI uri = URI.create(url);
        String port = uri.getPort() > 0 ? ":" + uri.getPort() : "";
        String query = uri.getRawQuery() != null ? "?" + uri.getRawQuery() : "";
        String jdbc = JDBC + uri.getHost() + port + uri.getRawPath() + query;
        props.put("spring.datasource.url", jdbc);
        String direct = directNeonUrl(jdbc);
        if (direct != null) props.put("spring.flyway.url", direct);
        String info = uri.getRawUserInfo();
        if (info != null) {
            int colon = info.indexOf(':');
            String user = decode(colon < 0 ? info : info.substring(0, colon));
            props.put("spring.datasource.username", user);
            if (direct != null) props.put("spring.flyway.user", user);
            if (colon >= 0) {
                String password = decode(info.substring(colon + 1));
                props.put("spring.datasource.password", password);
                if (direct != null) props.put("spring.flyway.password", password);
            }
        }
        return props;
    }

    private static final String JDBC = "jdbc:postgresql://";
    /** El host del pooler de Neon: el identificador del endpoint acabado en -pooler, bajo neon.tech. */
    private static final Pattern NEON_POOLER = Pattern.compile("^(ep-[a-z0-9-]+?)-pooler(\\.[a-z0-9.-]+\\.neon\\.tech)(?=[:/?]|$)");

    /** La URL JDBC de la conexión directa de Neon si {@code jdbcUrl} es la de su pooler; si no, null. */
    static String directNeonUrl(String jdbcUrl) {
        if (jdbcUrl == null || !jdbcUrl.startsWith(JDBC)) return null;
        Matcher m = NEON_POOLER.matcher(jdbcUrl.substring(JDBC.length()));
        return m.find() ? JDBC + m.replaceFirst("$1$2") : null;
    }

    private static String decode(String s) {
        return URLDecoder.decode(s.replace("+", "%2B"), StandardCharsets.UTF_8);
    }

    @Override
    public int getOrder() {
        return Ordered.LOWEST_PRECEDENCE;
    }
}
