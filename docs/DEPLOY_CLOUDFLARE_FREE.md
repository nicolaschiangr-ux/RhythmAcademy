# Despliegue gratuito: Cloudflare Workers + D1 + R2

Esta guía despliega el adaptador backend alternativo de **RhythmAcademy Classroom Cloud** usando exclusivamente el **plan gratuito (Free Tier)** de Cloudflare. Los adaptadores existentes (`AppsScriptBackend` y `LocalMockBackend`) siguen intactos y no requieren ningún cambio en la UI principal.

---

## 1. Límites del plan Free y optimizaciones incluidas

| Servicio | Cuota gratuita Cloudflare | Cómo lo protege este adaptador |
| :--- | :--- | :--- |
| **Workers** | 100.000 req/día, 10 ms CPU/invocación | TypeScript puro sin dependencias pesadas; Web Crypto nativo (`crypto.subtle`) |
| **D1 (SQLite)** | 5M lecturas/día, 100k escrituras/día, 5 GB | **Índices explícitos** en `join_code`, `(course_id, assignment_id)`, `student_email`, `receipt_code` y `client_submission_uuid` |
| **R2 (Objects)** | 10 GB almacenamiento, $0 egress | Los archivos `.rhythmpack` se suben a R2 y en SQLite solo se guarda `pack_r2_key` |
| **Correo** | Sin servicio de pago | `email_status: 'skipped'` por defecto; hook opcional `EMAIL_RELAY_URL` |

---

## 2. Requisitos previos

1. Cuenta gratuita en [Cloudflare](https://dash.cloudflare.com/sign-up).
2. Node.js 18+ instalado.
3. Iniciar sesión en Wrangler desde la carpeta del Worker:

```bash
cd backend/cloudflare-worker
npx wrangler login
```

---

## 3. Crear base de datos D1 y aplicar esquema

1. Crea la base de datos:

```bash
npx wrangler d1 create rhythm-academy-classroom-db
```

2. Copia el `database_id` que imprime la terminal y pégalo en `backend/cloudflare-worker/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "rhythm-academy-classroom-db"
database_id = "TU_DATABASE_ID_AQUI"
```

3. Aplica las 6 tablas normalizadas (`courses`, `units`, `assignments`, `students`, `submissions`, `audit_log`) y todos los índices explícitos:

```bash
npx wrangler d1 execute rhythm-academy-classroom-db --remote --file=./schema.sql
```

*(Opcional para probar localmente: cambia `--remote` por `--local`.)*

---

## 4. Crear bucket R2 para `.rhythmpack`

```bash
npx wrangler r2 bucket create rhythm-academy-packs
```

Cuando el docente crea o actualiza una asignación mediante `upsert_assignment`, el Worker sube automáticamente el `pack_json` a R2 bajo la clave `packs/<course_id>/<assignment_id>.rhythmpack`, almacena `pack_r2_key` en D1 y deja `pack_json` vacío en SQLite.

---

## 5. Configurar secretos (nunca en texto plano)

Genera dos claves seguras (mínimo 32 caracteres aleatorios) y regístralas como **Secrets** cifrados en Cloudflare:

```bash
npx wrangler secret put HMAC_SECRET
npx wrangler secret put TEACHER_API_KEY
```

> **Importante:** No escribas `HMAC_SECRET` ni `TEACHER_API_KEY` dentro de `wrangler.toml` ni en el repositorio.

Para restringir CORS en producción, edita únicamente `[vars]` en `wrangler.toml`:

```toml
[vars]
CORS_ALLOWED_ORIGINS = "https://tu-dominio-o-github-pages.github.io"
APP_VERSION = "3.0.0"
```

---

## 6. Desplegar el Worker

```bash
npx wrangler deploy
```

Wrangler devolverá la URL pública del Worker, por ejemplo:

```text
https://rhythm-academy-classroom.<tu-subdominio>.workers.dev
```

Verifica el estado con:

```bash
curl "https://rhythm-academy-classroom.<tu-subdominio>.workers.dev?action=health"
```

Respuesta esperada:

```json
{
  "ok": true,
  "data": {
    "status": "ok",
    "provider": "cloudflare-d1",
    "version": "3.0.0",
    "configured": true,
    "r2_enabled": true,
    "email_relay_enabled": false
  }
}
```

---

## 7. Conectar RhythmAcademy

- **Desde la configuración Cloud de la app:** pega tu URL `https://*.workers.dev` en `apiUrl` y tu `TEACHER_API_KEY`. La fábrica `createClassroomBackend()` detecta automáticamente URLs `.workers.dev` y selecciona `CloudflareD1Backend`.
- **Por variable de entorno (build):**
  ```env
  VITE_CLASSROOM_API_URL=https://rhythm-academy-classroom.<tu-subdominio>.workers.dev
  ```
- **Selección explícita en código:**
  ```ts
  createClassroomBackend({
    apiUrl: 'https://mi-dominio-propio.edu/api',
    backendProvider: 'cloudflare-d1',
  });
  ```

---

## 8. Hook opcional de correo gratuito (`EMAIL_RELAY_URL`)

Por defecto, cada entrega se guarda con `email_status: "skipped"` y funciona sin ningún servicio de correo.

Si deseas enviar comprobantes por email gratis usando la cuota diaria de Gmail/Google Apps Script:

1. Publica un Apps Script mínimo que reciba `POST` JSON y llame a `MailApp.sendEmail(...)` (validando opcionalmente un secreto compartido en el header `X-Relay-Secret`).
2. Registra la URL como secreto en Cloudflare:

```bash
npx wrangler secret put EMAIL_RELAY_URL
npx wrangler secret put EMAIL_RELAY_SECRET   # opcional
```

El Worker enviará un `POST` JSON en cada `submit`; si responde HTTP 2xx marcará `email_status: "sent"`, y si falla marcará `email_status: "failed"` **sin bloquear nunca la entrega**.

---

## 9. Migración desde Google Sheets (CSV -> D1)

1. Exporta cada pestaña de tu Google Sheet como CSV dentro de una carpeta (por ejemplo `./sheets-export/`):
   - `Courses.csv`
   - `Units.csv`
   - `Assignments.csv`
   - `Students.csv`
   - `Submissions.csv`
   - `AuditLog.csv`
2. Genera el archivo SQL idempotente (`INSERT OR IGNORE`, en orden de claves foráneas):

```bash
node backend/cloudflare-worker/scripts/migrate-sheets-csv-to-d1.mjs \
  --input ./sheets-export \
  --output ./migration.sql
```

3. Revisa `./migration.sql` y ejecútalo en tu base D1 remota:

```bash
cd backend/cloudflare-worker
npx wrangler d1 execute rhythm-academy-classroom-db --remote --file=../../migration.sql
```

4. **Paridad de recibos históricos:** si reutilizas el **mismo `HMAC_SECRET`** que tenía Google Apps Script (`PropertiesService`), todos los recibos `RA-YYYY-XXXX-XXXX` migrados seguirán verificando byte a byte con `GET ?action=verify&code=...`.
