# Guía Rápida de Despliegue — RhythmAcademy Classroom Cloud (10 minutos)

Esta guía cubre el despliegue completo del ecosistema **Estudiante + Docente** usando **Google Sheets + Apps Script** (backend gratuito y sin servidor) y **GitHub Pages** (frontend web estático), más la compilación automática de ejecutables **Windows (Tauri v2)**.

---

## 1. Crear el backend en Google Sheets + Apps Script (~4 min)

1. Crea una hoja nueva en **Google Sheets** (por ejemplo: `RhythmAcademy_DB_2026`).
2. Ve al menú **Extensiones → Apps Script**.
3. En el editor de Apps Script, copia los 4 archivos de [`backend/apps-script/`](../backend/apps-script/) respetando sus nombres:
   - `SchemaSetup.gs`
   - `CryptoReceipt.gs`
   - `EmailTemplates.gs`
   - `Code.gs`
   *(Elimina el contenido por defecto de `Code.gs` antes de pegar el archivo real.)*
4. Guarda el proyecto (**Ctrl+S**).
5. En el selector de funciones superior, elige **`setupDatabase`** y presiona **Ejecutar**.
   - Autoriza los permisos solicitados (Google Sheets + envío de correos).
   - Esto crea automáticamente las 6 hojas relacionales (`Courses`, `Units`, `Assignments`, `Students`, `Submissions`, `AuditLog`), aplica estilos y validaciones.
6. Configura y verifica las **Propiedades del script** en **Configuración del proyecto (⚙️) → Propiedades del script**:
   - `TEACHER_API_KEY`: clave secreta del docente para administrar cursos, unidades, tareas y calificaciones. *(Guárdala en un lugar seguro; la ingresarás en la app Docente.)*
   - `HMAC_SECRET`: clave secreta usada para firmar y verificar los comprobantes criptográficos `RA-YYYY-XXXX-XXXX`. *(No la cambies una vez emitidos recibos o se invalidarán las verificaciones previas.)*
   > Si `setupDatabase()` las generó automáticamente, revisa el registro de ejecución (**Registro de ejecución**) o las Propiedades del script para copiar tu `TEACHER_API_KEY`.
7. Publica el backend como **Aplicación Web**:
   - Haz clic en **Implementar → Nueva implementación**.
   - Tipo: **Aplicación web**.
   - **Ejecutar como:** `Yo` (tu cuenta Google).
   - **Quién tiene acceso:** `Cualquier usuario`.
   - Haz clic en **Implementar** y copia la **URL de la aplicación web** (`https://script.google.com/macros/s/.../exec`).
   - Prueba rápida: abre `<URL>?action=health` en el navegador y verifica que responda `{ "ok": true, ... }`.

---

## 2. Configurar GitHub Pages y `VITE_CLASSROOM_API_URL` (~3 min)

1. En tu repositorio de GitHub, ve a **Settings → Secrets and variables → Actions → Variables** (*Repository variables*).
2. Crea la variable:
   - **Name:** `VITE_CLASSROOM_API_URL`
   - **Value:** la URL `/exec` de tu Aplicación Web de Google Apps Script.
3. Ve a **Settings → Pages**:
   - En **Build and deployment → Source**, selecciona **GitHub Actions**.
4. Haz push a `main` (o `master`), o ejecuta manualmente el workflow **Deploy GitHub Pages (Student + Teacher)** desde la pestaña **Actions**.

El workflow [`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml) ejecuta `npm ci`, `npm test` y publica dos aplicaciones separadas en el mismo sitio:

| Rol | Ruta en GitHub Pages | Variable `VITE_APP_ROLE` |
| :--- | :--- | :--- |
| **Estudiantes** | `https://<usuario>.github.io/<repo>/` | `student` |
| **Docente** | `https://<usuario>.github.io/<repo>/docente/` | `teacher` |

> Si el repositorio se llama `<usuario>.github.io`, las rutas serán `/` (Estudiantes) y `/docente/` (Docente). El `AudioWorklet` se resuelve dinámicamente mediante `import.meta.env.BASE_URL`, por lo que funciona correctamente en subrutas.

---

## 3. Uso en el aula: enlaces, comprobantes, cola offline y exportación (~3 min)

### Compartir acceso al curso
1. Abre la app **Docente** (`/docente/`), ingresa tu `TEACHER_API_KEY` (y confirma la URL de la API si la configuras manualmente).
2. Crea el **Curso**, genera o revisa su **`join_code`** (por ejemplo `RITMO-2026`), agrega **Unidades** y publica **Evaluaciones o Prácticas**.
3. Comparte con los estudiantes:
   - El enlace raíz **Estudiante** (`https://<usuario>.github.io/<repo>/`).
   - El **`join_code`** del curso.
   *(Los estudiantes se inscriben con su nombre y correo institucional; no necesitan instalar nada ni conocer la clave docente.)*

### Verificar comprobantes `RA-YYYY-XXXX-XXXX`
- Cada entrega registrada en el servidor genera un sello temporal autoritativo y un código verificable **`RA-YYYY-XXXX-XXXX`** firmado con `HMAC-SHA256` (también enviado por correo si hay cuota diaria disponible en `MailApp`).
- Para comprobar autenticidad sin exponer datos privados, abre:
  `<VITE_CLASSROOM_API_URL>?action=verify&code=RA-YYYY-XXXX-XXXX`
  o usa el verificador integrado en la aplicación. La respuesta pública solo muestra iniciales del estudiante, curso, tarea, intento, puntajes, tendencia y marca temporal del servidor.

### Cola offline en laboratorios sin conexión estable
- Si un computador del laboratorio pierde conexión al enviar una evaluación, la entrega se guarda cifrada con hash de integridad en la **cola offline local** (`localStorage`).
- Al recuperar conexión (evento `online` o al volver a enfocar la pestaña `visibilitychange`), la aplicación reintenta la sincronización automáticamente.
- Gracias a `client_submission_uuid`, los reintentos son **idempotentes**: nunca se duplican entregas ni intentos en el servidor.

### Exportar notas a Excel y Google Classroom
- En el panel **Docente → Calificaciones / Analítica**:
  - **CSV Estándar (Excel):** incluye métricas completas (puntaje absoluto, centrado, desvío medio ms, desviación estándar ms, tendencia, errores estructurales, compases más débiles, `receipt_code` y timestamp).
  - **CSV Google Classroom:** columnas limpias listas para importar o cruzar con tu planilla de Google Classroom.

---

## 4. Compilar ejecutables Windows (Tauri v2 `.exe`) automáticamente

Para generar los instaladores/ejecutables portables de baja latencia de Windows (`teacher` y `student`) con motor nativo `cpal`/`midir`:

1. Asegúrate de tener tus cambios en la rama principal y crea un tag con prefijo `v`:
   ```bash
   git tag v3.0.0
   git push origin v3.0.0
   ```
2. GitHub Actions ejecutará [`.github/workflows/release-desktop.yml`](../.github/workflows/release-desktop.yml) en `windows-latest` para ambos roles (`teacher` y `student`):
   - `npm ci` y `npm test`
   - `cargo test --manifest-path src-tauri/Cargo.toml`
   - Build frontend con `VITE_BASE_PATH=./` y `VITE_OUT_DIR=dist`
   - Build nativo `cargo build --manifest-path src-tauri/Cargo.toml --release --features tauri/custom-protocol`
3. Al finalizar, en **Releases** de GitHub se publicarán automáticamente:
   - `RhythmAcademy-teacher-win-x64.exe`
   - `RhythmAcademy-student-win-x64.exe`

*(También puedes lanzar la compilación sin crear un tag desde **Actions → Release Desktop Executables → Run workflow** y descargar los `.exe` desde los artefactos.)*

---

## Comandos locales por rol

```bash
npm run dev:student     # Desarrollo local en modo Estudiante
npm run dev:teacher     # Desarrollo local en modo Docente
npm run build:student   # Typecheck + build de producción Estudiante
npm run build:teacher   # Typecheck + build de producción Docente
```

Variables opcionales compatibles con `scripts/build-role.mjs`: `VITE_BASE_PATH`, `VITE_OUT_DIR`, `VITE_CLASSROOM_API_URL`, `VITE_APP_VERSION`.
