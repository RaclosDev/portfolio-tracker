import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { useState } from 'react';

const LABELS = { continue_with: 'Continuar con Google', signin_with: 'Acceder con Google', signup_with: 'Registrarse con Google' };

/** Botón de Google Identity Services: entrega al callback el ID token que el servidor verifica. */
export function GoogleSignInButton({ clientId, text = 'continue_with', onCredential, onError }: {
  clientId: string;
  text?: 'continue_with' | 'signin_with' | 'signup_with';
  onCredential: (credential: string) => void;
  onError: () => void;
}) {
  // Un bloqueador o la red no dejan cargar el botón de Google: el hueco se quedaba vacío.
  const [down, setDown] = useState(false);
  if (down) {
    return (
      <div>
        <button type="button" className="btn" disabled>{LABELS[text]}</button>
        <p className="muted small" role="status">Google no está disponible ahora. Inténtalo más tarde.</p>
      </div>
    );
  }
  return (
    <GoogleOAuthProvider clientId={clientId} locale="es" onScriptLoadError={() => setDown(true)}>
      <div className="login__google-gis">
        <GoogleLogin
          text={text}
          shape="pill"
          width={320}
          onSuccess={({ credential }) => (credential ? onCredential(credential) : onError())}
          onError={onError}
        />
      </div>
    </GoogleOAuthProvider>
  );
}
