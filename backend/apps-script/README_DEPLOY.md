# Guía de despliegue — RhythmAcademy Classroom Cloud (Google Apps Script v3.0)

Este backend serverless usa **un único Google Sheet** como base de datos relacional normalizada (6 hojas), firma recibos con **HMAC-SHA256** (`RA-YYYY-XXXX-XXXX`) y envía comprobantes por correo con `MailApp`.

## Despliegue rápido en 3 pasos

1. **Crear Sheet + pegar los 4 `.gs`:** En un Google Sheet nuevo abre **Extensiones → Apps Script**, crea `SchemaSetup.gs`, `CryptoReceipt.gs`, `EmailTemplates.gs` y `Code.gs` copiando el contenido de `backend/apps-script/`, y guarda.
2. **Inicializar base de datos y secretos:** Selecciona `setupDatabase` y pulsa **Ejecutar** (1 clic, autoriza Google Sheets y `MailApp`). Copia tu `TEACHER_API_KEY` desde el registro de ejecución o en **Configuración del proyecto → Propiedades de la secuencia de comandos**.
3. **Publicar como Aplicación Web y diagnosticar:** Ve a **Implementar → Nueva implementación → Aplicación web** (*Ejecutar como: Yo*, *Acceso: Cualquier usuario*), copia la URL terminada en `/exec`, pégala en **Panel Docente → Conexión** y pulsa **Probar conexión / Diagnóstico en vivo**.

> Mientras no configures una URL real, RhythmAcademy degrada de forma limpia al curso local **`DEMO-2026`** (`demo-teacher-key`).

## Archivos incluidos

| Archivo | Función |
| :--- | :--- |
| `SchemaSetup.gs` | Crea de forma idempotente las 6 hojas (`Courses`, `Units`, `Assignments`, `Students`, `Submissions`, `AuditLog`), estilos editoriales, validaciones y propiedades iniciales. |
| `CryptoReceipt.gs` | Payload canónico `v3|...`, HMAC-SHA256 en hex minúscula, generación de código `RA-YYYY-XXXX-XXXX`, comparación en tiempo constante e iniciales privadas. |
| `EmailTemplates.gs` | Plantillas HTML y texto plano de alto contraste + envío seguro vía `MailApp` respetando la cuota diaria. |
| `Code.gs` | Enrutador HTTP `doGet` / `doPost` (`text/plain;charset=utf-8` sin preflight CORS), bloqueo `LockService`, idempotencia por UUID, límites de intentos/plazos y analítica. |

---

## 1. Crear el Google Sheet y copiar el código

1. Crea un nuevo Google Sheet en tu cuenta institucional o personal (ej. `RhythmAcademy Classroom DB v3`).
2. Abre **Extensiones → Apps Script**.
3. Elimina el archivo `Código.gs` / `Code.gs` por defecto (o reutilízalo).
4. Crea exactamente 4 archivos de secuencia de comandos y copia su contenido íntegro:
   - `SchemaSetup.gs`
   - `CryptoReceipt.gs`
   - `EmailTemplates.gs`
   - `Code.gs`
5. Guarda el proyecto (**Ctrl + S**).

---

## 2. Ejecutar `setupDatabase()` (1 clic)

1. En el editor de Apps Script, selecciona la función **`setupDatabase`** en la barra superior.
2. Haz clic en **Ejecutar** y concede los permisos solicitados (Google Sheets y envío de correos).
3. Al finalizar, el script habrá:
   - Creado las 6 hojas con el orden exacto de columnas de `ScoreIR / Classroom v3.0`.
   - Aplicado encabezados `#111111` / `#FFFFFF` en negrita, congelado la fila 1, configurado anchos, formato de texto plano en fechas/códigos y listas desplegables/casillas.
   - Generado `HMAC_SECRET` y `TEACHER_API_KEY` **solo si no existían**.
   - Registrado el evento `setup_database` en `AuditLog`.
4. Abre el registro de ejecución (**Registro de ejecución**) para copiar tu `TEACHER_API_KEY` inicial.

---

## 3. Revisar Propiedades de la secuencia de comandos

1. Ve a **Configuración del proyecto** (icono de engranaje) → **Propiedades de la secuencia de comandos**.
2. Confirma que existen:
   - `HMAC_SECRET` — **Nunca lo compartas con estudiantes ni lo rotes** si ya existen comprobantes emitidos (invalidaría las firmas históricas).
   - `TEACHER_API_KEY` — Clave secreta que usarás en el panel docente de RhythmAcademy. Puedes cambiarla por una frase secreta propia si lo prefieres.

> **Importante:** volver a ejecutar `setupDatabase()` es seguro; no borra filas ni sobrescribe `HMAC_SECRET` ni `TEACHER_API_KEY`.

---

## 4. Desplegar como Aplicación Web

1. Haz clic en **Implementar → Nueva implementación**.
2. Tipo de implementación: **Aplicación web**.
3. Configura:
   - **Descripción:** `RhythmAcademy Classroom v3.0`
   - **Ejecutar como:** **Yo** (tu cuenta propietaria del Sheet).
   - **Quién tiene acceso:** **Cualquier usuario** (necesario para que estudiantes puedan enviar intentos y verificar recibos sin iniciar sesión en Google).
4. Haz clic en **Implementar** y copia la **URL de la aplicación web** (`https://script.google.com/macros/s/.../exec`).

> Cada vez que modifiques alguno de los archivos `.gs`, debes ir a **Implementar → Gestionar implementaciones → Editar → Nueva versión** para publicar los cambios.

---

## 5. Verificación rápida

1. Abre en el navegador:
   ```text
   https://script.google.com/macros/s/TU_DEPLOYMENT_ID/exec?action=health
   ```
   Debe devolver:
   ```json
   { "ok": true, "data": { "status": "ok", "version": "3.0.0", "configured": true, ... } }
   ```
2. En RhythmAcademy (`/RhythmAcademy/docente/`):
   - Abre **Panel Docente → Conexión**, pega la **URL de la aplicación web** y tu `TEACHER_API_KEY`.
   - Pulsa **Probar conexión / Diagnóstico en vivo** para comprobar latencia, disponibilidad CORS (`text/plain`), estado de las 6 hojas (`sheets_ready`), cuota de `MailApp` y autenticación docente.
   - Guarda con **Guardar y conectar** (o fija `VITE_CLASSROOM_API_URL` en variables de entorno/GitHub Actions al compilar).
