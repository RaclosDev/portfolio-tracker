package com.cartera.config;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Los hilos virtuales colgaron el servidor el 3 y el 12 de diciembre de 2026 (ver {@link com.cartera.util.AppThreads}):
 * no pueden volver a entrar sin que alguien lea por qué se quitaron. Los hilos se crean con {@code AppThreads}.
 */
class NoVirtualThreadsTest {

    private static final Pattern VIRTUAL = Pattern.compile(
            "ofVirtual\\s*\\(|newVirtualThreadPerTaskExecutor|startVirtualThread|setVirtualThreads\\s*\\(\\s*true");

    @Test
    void elCodigoNoCreaHilosVirtuales() throws IOException {
        List<String> found = new ArrayList<>();
        try (Stream<Path> files = Files.walk(Path.of("src/main/java"))) {
            for (Path file : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                List<String> lines = Files.readAllLines(file);
                for (int i = 0; i < lines.size(); i++) {
                    if (VIRTUAL.matcher(lines.get(i)).find()) found.add(file + ":" + (i + 1) + "  " + lines.get(i).trim());
                }
            }
        }
        assertThat(found).as("hilos virtuales en el código: usa AppThreads").isEmpty();
    }

    @Test
    void springNoUsaHilosVirtuales() throws IOException {
        for (String name : List.of("application.properties", "application-prod.properties")) {
            Properties props = new Properties();
            try (var in = Files.newBufferedReader(Path.of("src/main/resources", name))) {
                props.load(in);
            }
            assertThat(props.getProperty("spring.threads.virtual.enabled", "false")).as(name).isEqualTo("false");
        }
    }
}
