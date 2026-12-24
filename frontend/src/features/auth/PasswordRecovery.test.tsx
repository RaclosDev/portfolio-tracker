import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// El cliente de la API mira la dirección al cargarse: sin navegador, una mínima.
vi.stubGlobal('window', { location: { pathname: '/', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', { getItem: () => null });
// Vitest no carga sin navegador un fichero de `public` incrustado.
vi.mock('../../components/appIcon.ts', () => ({ APP_ICON: '/favicon.svg' }));

let pages: typeof import('./PasswordRecovery.tsx');
beforeAll(async () => {
  pages = await import('./PasswordRecovery.tsx');
});

const render = (url: string, element: React.ReactNode) =>
  renderToStaticMarkup(<MemoryRouter initialEntries={[url]}>{element}</MemoryRouter>);

describe('/recuperar', () => {
  it('pide el correo con la tarjeta común sobre el fondo de /login', () => {
    const html = render('/recuperar', <pages.ForgotPasswordPage />);
    expect(html).toContain('pt-acceso__card');
    expect(html).toContain('← Volver');
    expect(html).toContain('class="fam-access"');
    expect(html).toContain('<h1 id="forgot-title" class="fam-access__title">Recupera tu contraseña</h1>');
    expect(html).toMatch(/<input[^>]*class="fam-access__input"[^>]*type="email"/);
    expect(html).toContain('class="fam-access__btn fam-access__btn--primary"');
    expect(html).toContain('Enviar enlace');
    expect(html).toContain('href="/login"');
  });

  it('trae el correo que ya se había escrito en el acceso', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={[{ pathname: '/recuperar', state: { email: 'ana@example.com' } }]}>
        <pages.ForgotPasswordPage />
      </MemoryRouter>,
    );
    expect(html).toContain('value="ana@example.com"');
  });
});

describe('/reset-password', () => {
  it('con el token del enlace pide la contraseña nueva, con «Mostrar» y la pista de las reglas', () => {
    const html = render('/reset-password?token=abc', <pages.ResetPasswordPage signedIn={false} />);
    expect(html).toContain('Elige tu contraseña');
    expect(html).toMatch(/<span class="fam-access__password"><input[^>]*class="fam-access__input"[^>]*type="password"/);
    expect(html).toMatch(/autocomplete="new-password"/i);
    expect(html).toContain('class="fam-access__btn fam-access__toggle"');
    expect(html).toContain('Mostrar</button>');
    expect(html).toContain('class="fam-access__hint">Al menos 12 caracteres.');
    expect(html).toContain('Cambiar contraseña');
    // El token no se escribe en la página.
    expect(html).not.toContain('abc');
  });

  it('sin token explica que el enlace no vale y lleva a pedir otro', () => {
    const html = render('/reset-password', <pages.ResetPasswordPage signedIn={false} />);
    expect(html).toContain('Enlace no válido');
    expect(html).toContain('href="/recuperar"');
    expect(html).not.toContain('<form');
  });
});
