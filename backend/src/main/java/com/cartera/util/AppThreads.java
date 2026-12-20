package com.cartera.util;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Hilos de la aplicación: <b>siempre de plataforma, nunca virtuales</b>.
 *
 * <p>Los hilos virtuales colgaron el servidor dos veces (3 y 12 de diciembre de 2026). Con Java 25, cargar una clase
 * deja al hilo virtual clavado a su hilo portador, y el contenedor de Render tiene un solo procesador
 * ({@code -XX:ActiveProcessorCount=1}), o sea un solo portador. El 12/12: dos peticiones registraron un error a la vez,
 * las dos se quedaron clavadas cargando una clase de Sentry y esperando el candado del jar, que tenía un tercer hilo
 * virtual al que ya no le quedaba portador donde seguir. Nadie soltó nada y el servidor dejó de contestar 5 horas.
 *
 * <p>Un hilo de plataforma que espera un candado no le quita el procesador a nadie: lo reparte el sistema operativo.
 * Para lo que hace esta aplicación (decenas de esperas de red a la vez, no miles) cuestan lo mismo.
 * {@code NoVirtualThreadsTest} impide que vuelvan a entrar.
 */
public final class AppThreads {

    private AppThreads() {
    }

    /**
     * Un hilo nuevo por tarea, como el ejecutor de hilos virtuales al que sustituye pero de plataforma: sin cola
     * ni tope, así que una tarea que espera a otras del mismo ejecutor no se bloquea con ellas. Vale en
     * {@code try-with-resources}: {@code close()} espera a que acaben.
     */
    public static ExecutorService perTask(String name) {
        return Executors.newThreadPerTaskExecutor(Thread.ofPlatform().daemon().name(name + "-", 1).factory());
    }

    /** Arranca una tarea en segundo plano en su propio hilo (demonio: no retiene el apagado). */
    public static Thread start(String name, Runnable task) {
        return Thread.ofPlatform().daemon().name(name).start(task);
    }
}
