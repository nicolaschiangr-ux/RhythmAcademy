# Changelog — RhythmAcademy

Todos los cambios notables de este proyecto se documentan aquí siguiendo [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y [Versionado Semántico (SemVer)](https://semver.org/lang/es/).

## [Unreleased]

## [3.0.0] — 2026-12-29
### Agregado
- **Classroom Cloud (esquema relacional v3):** 6 entidades normalizadas (`Courses`, `Units`, `Assignments`, `Students`, `Submissions`, `AuditLog`) congeladas en `docs/CLASSROOM_CLOUD_SPEC.md` y `src/contracts/classroomTypes.ts`.
- **Backend gratuito Google Apps Script (`backend/apps-script/`):** `setupDatabase()` en 1 clic, firma `HMAC-SHA256`, código verificable `RA-YYYY-XXXX-XXXX`, correo verificador HTML vía `MailApp`, idempotencia por `client_submission_uuid`, control de `max_attempts` y `due_at_iso`, bloqueo de concurrencia con `LockService` y analítica docente.
- **Capa cliente desacoplada (`src/classroom/`):** interfaz `IClassroomBackend` con `AppsScriptBackend` y `LocalMockBackend` (`DEMO-2026`), criptografía Web Crypto con paridad byte-a-byte con Apps Script, y cola offline `syncQueue.ts` basada en eventos `online`/`visibilitychange` (cero `setInterval`).
- **Arquitectura dual Estudiante / Docente (`VITE_APP_ROLE`):** `StudentPortal`, `CertificationModal`, `TeacherDashboard`, control de permisos por rol (`roleConfig.ts`), certificado imprimible PDF y exportación CSV para Excel / Google Classroom.
- **CI/CD y gestión de versiones:**
  - `scripts/version-sync.mjs` (`version:check`, `version:bump`) sincronizando TypeScript, workspaces y Tauri/Rust.
  - Workflows de GitHub Actions: `ci.yml`, `deploy-pages.yml` (`/` Estudiante y `/docente/` Docente) y `release-desktop.yml` (`.exe` Windows Tauri v2 con guardia de coincidencia tag/versión).
  - `.gitattributes`, `.env.example`, plantilla de Pull Request y guía de flujo remoto `docs/GIT_WORKFLOW_AND_RELEASES.md`.
- **Pruebas:** suite v3 (`tests/v3-classroom-cloud.test.ts`), verificación de sincronización de versiones y suite nativa Rust (`22/22` tests).

### Cambiado
- Resolución dinámica de `rhythm-audio-worklet.js` usando `import.meta.env.BASE_URL` para compatibilidad con subrutas de GitHub Pages.
- Rama principal unificada en `main` y versión del monorepo unificada en `3.0.0` (incluyendo `packages/*`, `src-tauri/tauri.conf.json` y `src-tauri/Cargo.toml`).

## [2.1.0] — 2026-12-27
### Agregado
- Mejoras de motor de audio Web AudioWorklet / Tauri, zoom editorial en `VerovioRenderer`, iconos y esquemas ACL/capabilities de Tauri v2.

## [2.0.0] — 2026-12-26
### Agregado
- Calibración acústica **Loopback** por correlación cruzada y calibración humana **Solo Oído** con guardia **MAD/IQR/SD (`18 ms`)** y candado docente por PIN.
- Precisión Centrada, errores estructurales y diagnóstico pedagógico en `JudgeReport v2`.
- Navegación `D.C.` / `D.S.` / `Segno` / `Coda`, síntesis de referencia *"Escuchar ejemplo"*, subdivisión audible, *Mute Bars*, *Wait Mode*, modo 2 manos (`F` / `J`), modo Classroom Proyector, `.rhythmpack v1.0` y banco curricular de 6 obras.
- Detector de pitch **YIN** en vivo (TS + AudioWorklet + Rust) y evaluación conjunta altura + ritmo.

## [1.0.0] — 2026-12-25
### Agregado
- Compilador MusicXML/MXL racional exacto (`@rhythm-academy/score-compiler`), juez en vivo (`@rhythm-academy/judge-core`), motor de audio dual (Web AudioWorklet + Rust/Tauri v2), renderizador Verovio WASM y 5 Golden Scores.
