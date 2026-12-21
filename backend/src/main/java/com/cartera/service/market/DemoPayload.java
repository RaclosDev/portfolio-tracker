package com.cartera.service.market;

import com.cartera.dto.market.Candle;
import com.cartera.dto.market.Quote;
import com.cartera.service.market.PublicMarketService.Snapshot;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPOutputStream;

/**
 * Las respuestas de la demo ya convertidas a JSON y comprimidas. La completa pesa 2 MB (cinco años de velas de 24
 * valores): con 0,1 CPU, convertirla en cada visita costaba ~800 ms y retrasaba también la de las cotizaciones, que
 * es la que espera la primera pantalla. Se rehace solo cuando cambia la copia de {@link PublicMarketService}.
 */
@Component
@RequiredArgsConstructor
public class DemoPayload {

    /** El JSON tal cual y en gzip, del snapshot del que sale. */
    public record Encoded(byte[] json, byte[] gzip, Snapshot source) {}

    /**
     * Cierres diarios de un valor, compactos: la primera fecha, los días que pasan de un cierre al siguiente y los
     * cierres. Es lo único que usan la lista, la cartera y su histórico en la demo; las velas enteras (apertura,
     * máximo, mínimo, volumen) solo las pide el gráfico, de una en una ({@code /demo/candles/{símbolo}?interval=1d}).
     */
    public record Closes(String t0, int[] d, double[] c) {}

    /** Cotizaciones y cierres diarios: lo que necesita la demo para arrancar sin el gráfico. */
    public record ClosesBody(Map<String, Quote> quotes, Map<String, Closes> closes, long fetchedAt) {}

    private final PublicMarketService market;
    private final JsonMapper mapper;
    private volatile Encoded full;
    private volatile Encoded quotes;
    private volatile Encoded closes;

    /** Cotizaciones y velas de cinco años. */
    public Encoded full() {
        Snapshot s = market.demo();
        Encoded e = full;
        if (e == null || e.source() != s) full = e = encode(s, s);
        return e;
    }

    /** Solo las cotizaciones: lo que necesita la primera pantalla. */
    public Encoded quotes() {
        Snapshot s = market.demo();
        Encoded e = quotes;
        if (e == null || e.source() != s) quotes = e = encode(new Snapshot(s.quotes(), Map.of(), s.fetchedAt()), s);
        return e;
    }

    /**
     * Cotizaciones y cierres diarios de cinco años, sin el resto de cada vela. La respuesta completa ({@link #full()})
     * pesa 2,4 MB y la demo la bajaba entera aunque no se abriera ningún gráfico.
     */
    public Encoded closes() {
        Snapshot s = market.demo();
        Encoded e = closes;
        if (e == null || e.source() != s) {
            Map<String, Closes> bySymbol = new LinkedHashMap<>();
            s.candles().forEach((symbol, list) -> {
                Closes c = compact(list);
                if (c != null) bySymbol.put(symbol, c);
            });
            closes = e = encode(new ClosesBody(s.quotes(), bySymbol, s.fetchedAt()), s);
        }
        return e;
    }

    /** Solo las velas diarias, en orden; null si no hay ninguna. */
    static Closes compact(List<Candle> candles) {
        List<Candle> daily = candles == null ? List.of() : candles.stream()
                .filter(c -> c.t() != null && c.t().length() == 10 && c.c() > 0).toList();
        if (daily.isEmpty()) return null;
        int[] d = new int[daily.size()];
        double[] c = new double[daily.size()];
        LocalDate prev = LocalDate.parse(daily.getFirst().t());
        for (int i = 0; i < daily.size(); i++) {
            LocalDate day = LocalDate.parse(daily.get(i).t());
            d[i] = (int) ChronoUnit.DAYS.between(prev, day);
            c[i] = daily.get(i).c();
            prev = day;
        }
        return new Closes(daily.getFirst().t(), d, c);
    }

    private Encoded encode(Object body, Snapshot source) {
        byte[] json = mapper.writeValueAsBytes(body);
        ByteArrayOutputStream out = new ByteArrayOutputStream(json.length / 4);
        try (GZIPOutputStream gz = new GZIPOutputStream(out)) {
            gz.write(json);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return new Encoded(json, out.toByteArray(), source);
    }
}
