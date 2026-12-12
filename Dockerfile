# Imágenes base fijadas por digest (las mismas que porrApp); Dependabot (ecosistema docker) las actualiza.

# Etapa 1: la web (React + Vite)
FROM node:26-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS frontend-build
WORKDIR /app/frontend

# Dependencias primero: se reaprovecha la caché mientras no cambie el lockfile
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
RUN npm run build
# El resultado queda en /app/frontend/dist

# Etapa 2: el backend (Spring Boot con el Maven Wrapper, la misma versión de Maven que en local y en la CI)
FROM eclipse-temurin:25-jdk-alpine@sha256:c7c3d0bdf7f2bbc5a05a6712ed334d198360105634ea9adf76fca94f381b1e3f AS backend-build
WORKDIR /app

COPY backend/mvnw backend/pom.xml ./
COPY backend/.mvn ./.mvn
RUN sh ./mvnw dependency:go-offline -B

COPY backend/src ./src

# La web compilada va dentro del .jar como estáticos
RUN rm -rf ./src/main/resources/static
COPY --from=frontend-build /app/frontend/dist ./src/main/resources/static

RUN sh ./mvnw clean package -DskipTests -B

# Etapa 3: imagen de producción (JRE mínimo Alpine)
FROM eclipse-temurin:25-jre-alpine@sha256:e1898fd6a11fc965a994d8ace186fd3585aeb636cf8f05f47a723fcfee0b0918
WORKDIR /app

# Usuario sin privilegios
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

# Horas de silencio, resumen diario y fechas de las órdenes, en hora de España
ENV TZ=Europe/Madrid
RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/$TZ /etc/localtime && \
    echo $TZ > /etc/timezone && \
    apk del tzdata

# El jar queda con dueño root: appuser solo puede leerlo
COPY --from=backend-build /app/target/*.jar app.jar

EXPOSE 8080

ENV SPRING_PROFILES_ACTIVE=prod
ENV LANG=C.UTF-8
ENV LC_ALL=C.UTF-8

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- http://localhost:${PORT:-8080}/actuator/health/liveness > /dev/null || exit 1

# glibc crea una arena de malloc por hilo; con muchos hilos se lleva decenas de MB sin usar.
ENV MALLOC_ARENA_MAX=2

USER appuser:appgroup

# Plan gratuito de Render: 512 MB y 0,1 CPU. Render cuenta la memoria de todo el proceso, no solo el heap, así que
# las partes tienen que sumar menos de 512: heap al 45 % (~230 MB) + metaspace, clases y code cache (~160-175 MB
# medidos) + buffers directos (32) + pilas de hilos, GC y memoria nativa (~40-50). Al 60 % (~300 MB) el heap se
# llenaba con los días y Render reiniciaba la instancia (al 75 % la mataba antes, con 503). Lo de fuera del heap también
# lleva tope, y el GC devuelve al sistema el heap que sobra. El uso real se ve en /api/health (memory.rssMb).
# Con 0,1 CPU, el JIT completo (C2) y un GC con muchos hilos se comen el procesador al arrancar: Spring tardaba
# 180-200 s en levantar (despliegues de 4-5 min) frente a 105-115 s con estos flags (#108). Solo C1, un hilo de
# compilación, GC en serie y 1 procesador.
# Sin hilos virtuales (colgaban el servidor con un solo procesador: ver AppThreads.java). Las peticiones van en
# hilos de plataforma, con la pila a 512 KB: es memoria reservada, solo se ocupa la que el hilo llega a usar.
ENTRYPOINT ["java", "-Dfile.encoding=UTF-8", "-Dsun.jnu.encoding=UTF-8", "-Xss512k", "-XX:MaxRAMPercentage=45.0", "-XX:TieredStopAtLevel=1", "-XX:CICompilerCount=1", "-XX:+UseSerialGC", "-XX:MinHeapFreeRatio=10", "-XX:MaxHeapFreeRatio=30", "-XX:MaxMetaspaceSize=192m", "-XX:ReservedCodeCacheSize=48m", "-XX:MaxDirectMemorySize=32m", "-XX:ActiveProcessorCount=1", "-jar", "app.jar"]
