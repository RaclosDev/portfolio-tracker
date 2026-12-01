# Credential Manager carga por reflexión el proveedor de Google Play Services.
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** { *; }
