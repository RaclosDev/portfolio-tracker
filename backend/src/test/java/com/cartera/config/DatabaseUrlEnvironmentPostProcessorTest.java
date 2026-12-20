package com.cartera.config;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class DatabaseUrlEnvironmentPostProcessorTest {

    @Test
    void neonUrlBecomesJdbcWithCredentials() {
        var props = DatabaseUrlEnvironmentPostProcessor.toDatasource(
                "postgresql://neondb_owner:a%2Fb+c@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require");
        assertThat(props)
                .containsEntry("spring.datasource.url",
                        "jdbc:postgresql://ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require")
                .containsEntry("spring.datasource.username", "neondb_owner")
                .containsEntry("spring.datasource.password", "a/b+c");
    }

    @Test
    void keepsPortAndLeavesJdbcUrlsAlone() {
        assertThat(DatabaseUrlEnvironmentPostProcessor.toDatasource("postgres://u:p@localhost:5434/cartera"))
                .containsEntry("spring.datasource.url", "jdbc:postgresql://localhost:5434/cartera");
        assertThat(DatabaseUrlEnvironmentPostProcessor.toDatasource("jdbc:postgresql://localhost:5434/cartera")).isEmpty();
        assertThat(DatabaseUrlEnvironmentPostProcessor.toDatasource(null)).isEmpty();
    }

    /** Por el pooler de Neon no se conserva la sesión, y Flyway depende de ella: migra por la conexión directa. */
    @Test
    void lasMigracionesVanPorLaConexionDirectaDeNeon() {
        var props = DatabaseUrlEnvironmentPostProcessor.toDatasource(
                "postgresql://neondb_owner:a%2Fb+c@ep-proud-hat-b9bff7h5-pooler.c-7.eu-central-1.aws.neon.tech/neondb?sslmode=require");
        assertThat(props)
                .containsEntry("spring.datasource.url",
                        "jdbc:postgresql://ep-proud-hat-b9bff7h5-pooler.c-7.eu-central-1.aws.neon.tech/neondb?sslmode=require")
                .containsEntry("spring.flyway.url",
                        "jdbc:postgresql://ep-proud-hat-b9bff7h5.c-7.eu-central-1.aws.neon.tech/neondb?sslmode=require")
                .containsEntry("spring.flyway.user", "neondb_owner")
                .containsEntry("spring.flyway.password", "a/b+c");
    }

    @Test
    void soloSeTocaElHostDelPoolerDeNeon() {
        assertThat(DatabaseUrlEnvironmentPostProcessor.directNeonUrl("jdbc:postgresql://ep-x-pooler.eu-central-1.aws.neon.tech:5432/neondb"))
                .isEqualTo("jdbc:postgresql://ep-x.eu-central-1.aws.neon.tech:5432/neondb");
        // Conexión directa, otra base de datos, o «-pooler» en otra parte de la URL: Flyway usa la de siempre.
        assertThat(DatabaseUrlEnvironmentPostProcessor.directNeonUrl("jdbc:postgresql://ep-x.eu-central-1.aws.neon.tech/neondb")).isNull();
        assertThat(DatabaseUrlEnvironmentPostProcessor.directNeonUrl("jdbc:postgresql://localhost:5434/cartera")).isNull();
        assertThat(DatabaseUrlEnvironmentPostProcessor.directNeonUrl("jdbc:postgresql://db-pooler.ejemplo.com/cartera")).isNull();
        assertThat(DatabaseUrlEnvironmentPostProcessor.directNeonUrl("jdbc:postgresql://ep-x.eu.aws.neon.tech/mi-pooler.neon.tech")).isNull();
        assertThat(DatabaseUrlEnvironmentPostProcessor.toDatasource("postgres://u:p@localhost:5434/cartera"))
                .doesNotContainKey("spring.flyway.url");
    }

    @Test
    void conUrlJdbcYCredencialesAparteTambien() {
        var env = new org.springframework.mock.env.MockEnvironment()
                .withProperty("DATABASE_URL", "jdbc:postgresql://ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require")
                .withProperty("spring.datasource.username", "neondb_owner")
                .withProperty("spring.datasource.password", "secreta");
        new DatabaseUrlEnvironmentPostProcessor().postProcessEnvironment(env, null);
        assertThat(env.getProperty("spring.flyway.url")).isEqualTo("jdbc:postgresql://ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require");
        assertThat(env.getProperty("spring.flyway.user")).isEqualTo("neondb_owner");
        assertThat(env.getProperty("spring.flyway.password")).isEqualTo("secreta");
    }
}
