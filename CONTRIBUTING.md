# Contribuir

Gracias por el interés. Es un proyecto personal, pero las correcciones y las propuestas son bienvenidas.

## Antes de empezar

- Para un fallo o una idea, abre una [issue](https://github.com/RaclosDev/portfolio-tracker/issues/new/choose) con la plantilla que corresponda.
- Las vulnerabilidades no van en issues públicas: sigue la [política de seguridad](SECURITY.md).
- La participación se rige por el [código de conducta](CODE_OF_CONDUCT.md).

## Entorno local

Requiere Java 21 o posterior, Node.js 22.13 o posterior y Docker. La CI y la imagen de producción usan Java 25 y Node 26; el backend se compila con `--release 21`, así que no se pueden usar APIs de Java posteriores a la 21.

```bash
docker compose up -d                    # PostgreSQL en localhost:5434
cd backend && ./mvnw spring-boot:run    # API en http://localhost:8080
cd frontend && npm ci && npm run dev    # web en http://localhost:5173
```

La [guía de configuración](docs/guia.md) detalla autenticación, notificaciones y despliegue, y [arquitectura](docs/arquitectura.md) explica cómo se reparte el código entre `backend` y `frontend`.

## Antes de abrir un pull request

```bash
cd backend && ./mvnw verify
cd frontend && npm ci && npm run lint && npm run test:coverage && npm run build && npm run presupuesto && npm run e2e
```

`npm run e2e` necesita Chromium de Playwright (`npx playwright install chromium`) y, como `./mvnw verify`, se puede dejar a la CI si no lo tienes. La [CI](.github/workflows/ci.yml) pasa en cada pull request:

- **frontend**: `npm audit` de producción (falla con vulnerabilidades altas; las de desarrollo solo avisan, salvo en la ejecución semanal), lint sin avisos, tests con cobertura mínima (`vite.config.ts`), tipos y compilación y presupuesto de peso (`scripts/presupuesto.mjs`).
- **e2e**: pruebas de extremo a extremo con Playwright en escritorio y móvil, contra la web compilada sin backend (la demo y pantallas con la API simulada), repartidas entre 4 máquinas.
- **backend**: `./mvnw verify` con PostgreSQL en Testcontainers, suelo de cobertura de JaCoCo (`backend/pom.xml`) y SpotBugs.
- **docker-build**: la imagen de producción y Trivy sobre ella (falla con vulnerabilidades críticas o altas que tengan arreglo).
- **e2e-api** (#301): de punta a punta con la API y PostgreSQL reales. La web compilada va dentro del .jar, como en la imagen, y Playwright crea una cuenta, apunta una compra y la ve en la cartera (`frontend/e2e-api/`; en `playwright.api.config.ts` está cómo lanzarlo en local).
- **comprobar**: la puerta que exige la regla de `main`; pasa si pasan las cinco anteriores.

CodeQL analiza el TypeScript y el Java aparte. `main` solo admite cambios por pull request con `comprobar` y los dos análisis de CodeQL en verde, y Render solo despliega un commit de `main` cuando han pasado todas sus comprobaciones.

- Un pull request por cambio, con un título en formato [Conventional Commits](https://www.conventionalcommits.org/es/) en español (`feat(web): …`, `fix(api): …`).
- Acompaña los cambios de comportamiento con sus tests. Si la cobertura sube, sube también el suelo en el mismo PR.
- Si el cambio se nota para quien usa la app o para quien la despliega, añádelo al [registro de cambios](CHANGELOG.md).
- No subas datos reales de carteras, claves ni archivos `.env`.
