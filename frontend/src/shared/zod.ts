import { z } from 'zod';

/** zod con los mensajes en español. Los esquemas lo importan de aquí para que la configuración vaya siempre con ellos. */
z.config(z.locales.es());

export { z };
