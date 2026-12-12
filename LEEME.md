# ¿Hay sitio? · Avisador de plazas libres en Renfe

App para el iPhone que vigila trenes de Renfe y te manda una notificación cuando
alguien libera una plaza en un tren que estaba lleno.

- **GitHub Actions** consulta Renfe cada 10 minutos (de 6:00 a 24:00), gratis.
- **GitHub Pages** aloja la app; la instalas en el iPhone desde Safari.
- Los avisos llegan como notificaciones de la propia app (iOS 16.4 o posterior).

## Puesta en marcha (una sola vez, ~15 minutos)

### 1. Cuenta personal de GitHub
Si en el navegador tienes abierta la cuenta de la uni, abre una **ventana privada**
(Ctrl+Mayús+N) o usa el selector de cuentas de GitHub (foto de perfil → *Add account*).
Crea tu cuenta gratis en https://github.com/signup.

### 2. Crear el repositorio y subir los archivos
1. Pulsa **New repository**. Nombre: `avisador-renfe`. Visibilidad: **Public**
   (necesario para que Actions y Pages sean gratis e ilimitados). Pulsa **Create repository**.
2. En la página del repositorio vacío, pulsa **uploading an existing file**.
3. Arrastra **todo el contenido** de la carpeta `avisador-renfe` (las carpetas
   `.github`, `app`, `checker`, `datos` y los archivos sueltos) y pulsa **Commit changes**.
   Comprueba después que aparece la carpeta `.github/workflows`.

### 3. Guardar la clave secreta de los avisos
`Settings` → `Secrets and variables` → `Actions` → **New repository secret**
- Name: `VAPID_PRIVATE_KEY`
- Secret: el contenido del archivo `clave-privada-avisos.txt` (va aparte; **no** lo subas al repositorio).

### 4. Activar la web de la app
`Settings` → `Pages` → *Build and deployment* → Source: **GitHub Actions**.
Después ve a la pestaña `Actions` → **Publicar app** → **Run workflow**.
En un minuto la app estará en `https://TU-USUARIO.github.io/avisador-renfe/`.

### 5. Crear el token para la app
Foto de perfil → `Settings` → `Developer settings` → `Personal access tokens` →
`Fine-grained tokens` → **Generate new token**:
- Repository access: *Only select repositories* → `avisador-renfe`
- Permissions → Repository permissions: **Contents: Read and write** y **Actions: Read and write**
- Copia el token (empieza por `github_pat_`). Pásatelo al iPhone, por ejemplo con una nota.

### 6. Instalar en el iPhone
1. Abre `https://TU-USUARIO.github.io/avisador-renfe/` en **Safari**.
2. **Compartir** → **Añadir a pantalla de inicio**. Abre la app desde el icono.
3. Escribe `TU-USUARIO/avisador-renfe` y pega el token.
4. Pulsa **Activar avisos** y acepta el permiso.
5. Pulsa **Enviar aviso de prueba** (abajo). En 1-2 minutos te llega una notificación.

## Uso
- **Vigilar un viaje**: elige sentido y fecha (puedes repetirlo varias semanas).
- A los pocos minutos aparecen todos los trenes del día con su estado:
  **Plazas**, **Completo** o **Solo plaza H** (lleno salvo la plaza para silla de ruedas).
- Marca con ★ los trenes que te interesan. Sin ninguna ★ te avisa de cualquier tren del día.
- Te avisa **una vez** cuando un tren vigilado pasa de lleno a tener plazas.
  Al tocar la notificación se abre Renfe con la búsqueda ya hecha.
- Los viajes pasados se borran solos.

## Bueno saber
- GitHub a veces retrasa las ejecuciones programadas unos minutos; «Comprobar ahora» lanza una al momento.
- El repositorio es público: cualquiera podría ver qué fechas vigilas (no se ven el token ni la clave).
- GitHub pausa las tareas programadas de un repositorio sin actividad durante 60 días;
  usar la app (añadir viajes) cuenta como actividad. Si se pausa: `Actions` → *Enable workflow*.
- Si Renfe cambia su web y deja de funcionar, la app mostrará «La última comprobación falló».
- Para añadir más estaciones, edita `ESTACIONES` en `checker/renfe_checker.py` y en `app/app.js`
  (los códigos están en el buscador de renfe.com).
