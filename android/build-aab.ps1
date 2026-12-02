# Genera el .aab firmado para Google Play: rehace el proyecto de Bubblewrap, le añade el código nativo
# (native-login/apply.mjs) y compila. El resultado queda en android\app-release-bundle.aab.
#
# Las contraseñas de la clave de subida (cartera-upload.keystore) se guardan cifradas con DPAPI en
# .claves-firma: solo tu usuario de Windows en este PC puede descifrarlas. Si no existe, se piden una vez.
# Bubblewrap las lee de estas variables, que solo existen mientras dura este script.
Remove-Item Env:NoDefaultCurrentDirectoryInExePath -ErrorAction SilentlyContinue
Set-Location $PSScriptRoot

if (-not (Test-Path 'cartera-upload.keystore')) {
    Write-Error 'Falta android\cartera-upload.keystore (la clave de subida). Ver android\README.md.'
    exit 1
}
$claves = Join-Path $PSScriptRoot '.claves-firma'
if (-not (Test-Path $claves)) {
    $almacen = Read-Host 'Contraseña del almacén de claves (keystore)' -AsSecureString
    $clave = Read-Host 'Contraseña de la clave (key)' -AsSecureString
    @(
        (ConvertFrom-SecureString $almacen),
        (ConvertFrom-SecureString $clave)
    ) | Set-Content -Path $claves -Encoding ascii
}
$guardadas = Get-Content -Path $claves
$env:BUBBLEWRAP_KEYSTORE_PASSWORD = [System.Net.NetworkCredential]::new('', (ConvertTo-SecureString $guardadas[0])).Password
$env:BUBBLEWRAP_KEY_PASSWORD = [System.Net.NetworkCredential]::new('', (ConvertTo-SecureString $guardadas[1])).Password

try {
    bubblewrap update --skipVersionUpgrade
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    node native-login/apply.mjs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    bubblewrap build --skipPwaValidation
} finally {
    Remove-Item Env:BUBBLEWRAP_KEYSTORE_PASSWORD, Env:BUBBLEWRAP_KEY_PASSWORD -ErrorAction SilentlyContinue
}
