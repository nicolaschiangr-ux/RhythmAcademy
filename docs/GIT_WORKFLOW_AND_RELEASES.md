# Flujo de trabajo en GitHub y gestión de versiones — RhythmAcademy

Guía práctica para trabajar de forma remota desde múltiples equipos, mantener versiones sincronizadas entre TypeScript y Rust/Tauri, y publicar releases sin errores.

---

## 1. Primera publicación en GitHub

El repositorio local ya está configurado con:
- Rama principal: **`main`**
- Remoto `origin`: `https://github.com/nicolaschiangr-ux/RhythmAcademy.git`
- Autor para nuevos commits: `nicolaschiangr-ux <nicolas.chiang.r@gmail.com>`

### Si el repositorio todavía no existe en GitHub
1. Crea un repositorio vacío llamado **`RhythmAcademy`** en tu cuenta `nicolaschiangr-ux` (sin `README`, sin `.gitignore`, sin licencia).
2. Sube la rama principal:
   ```bash
   git push -u origin main
   ```
3. Activa **GitHub Pages** en `Settings → Pages → Build and deployment → Source: GitHub Actions`.
4. (Opcional) En `Settings → Secrets and variables → Actions → Variables`, crea:
   - `VITE_CLASSROOM_API_URL` = URL `/exec` de tu Web App de Google Apps Script (ver [DEPLOY_CLASSROOM_GUIDE.md](./DEPLOY_CLASSROOM_GUIDE.md)).

---

## 2. Trabajo remoto diario (multi-equipo)

Antes de empezar a trabajar en cualquier computador:
```bash
git checkout main
git pull --rebase origin main
```

Para cada cambio o mejora, usa una rama corta:
```bash
git checkout -b feat/nombre-del-cambio
# ...editar, probar y commitear...
npm run version:check
npm test
git push -u origin feat/nombre-del-cambio
```

Abre un **Pull Request** hacia `main`. El workflow [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) ejecutará automáticamente:
- `npm run version:check`
- `npm run typecheck`
- `npm test` (incluye auditoría de reglas permanentes)
- `npm run build:student` y `npm run build:teacher`
- `cargo test --manifest-path src-tauri/Cargo.toml` en Windows

Al hacer merge a `main`, [`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml) publicará automáticamente:
- **App Estudiante:** `/`
- **App Docente:** `/docente/`

---

## 3. Manejo unificado de versiones (SemVer)

La versión oficial vive sincronizada en estos archivos (verificada por `scripts/version-sync.mjs`):
- `package.json`
- `packages/score-compiler/package.json`
- `packages/judge-core/package.json`
- `src-tauri/tauri.conf.json`
- `src-tauri/Cargo.toml` (`[package].version`)
- `package-lock.json` (raíz y workspaces)

### Verificar sincronización
```bash
npm run version:check
```

### Subir de versión
```bash
npm run version:bump -- patch   # ej. 3.0.0 -> 3.0.1 (correcciones)
npm run version:bump -- minor   # ej. 3.0.0 -> 3.1.0 (nuevas funciones)
npm run version:bump -- major   # ej. 3.0.0 -> 4.0.0 (cambios de contrato)
# o explícitamente:
npm run version:bump -- 3.1.0
```

> `scripts/build-role.mjs` lee `package.json` e inyecta automáticamente `VITE_APP_VERSION` en ambos builds (Estudiante y Docente), salvo que se defina una variable explícita.

---

## 4. Publicar una nueva versión (Web + `.exe` Windows)

1. Actualiza la versión si corresponde:
   ```bash
   npm run version:bump -- patch
   ```
2. Actualiza [`CHANGELOG.md`](../CHANGELOG.md) moviendo los cambios de `[Unreleased]` a la nueva versión.
3. Ejecuta las verificaciones locales:
   ```bash
   npm run version:check
   npm test
   npm run build:student
   npm run build:teacher
   ```
4. Haz commit, crea el tag anotado y sube con `--follow-tags`:
   ```bash
   git add -A
   git commit -m "chore(release): v3.0.0"
   git tag -a v3.0.0 -m "Release v3.0.0"
   git push origin main --follow-tags
   ```

Al detectar el tag `v*`, [`.github/workflows/release-desktop.yml`](../.github/workflows/release-desktop.yml):
1. Valida que el tag coincida exactamente con `package.json` (`version:check` + guardia de tag).
2. Ejecuta `npm test` y `cargo test`.
3. Compila ambos ejecutables Windows nativos (`--features tauri/custom-protocol`):
   - `RhythmAcademy-teacher-win-x64.exe`
   - `RhythmAcademy-student-win-x64.exe`
4. Crea automáticamente el **GitHub Release** con notas autogeneradas y ambos `.exe` adjuntos.

---

## 5. Convención de commits
- `feat:` nueva característica (`minor`)
- `fix:` corrección de error (`patch`)
- `ci:` / `chore:` / `docs:` / `test:` mantenimiento y automatización
- `feat!:` o `BREAKING CHANGE:` cambio incompatible de contrato (`major`)
