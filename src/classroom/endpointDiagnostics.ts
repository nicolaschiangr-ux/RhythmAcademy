import type {
  ClassroomHealthStatus,
  EndpointDiagnosticCheck,
  EndpointDiagnosticReport,
  IClassroomBackend,
} from '../contracts/classroomTypes';
import { DEMO_JOIN_CODE, DEMO_TEACHER_API_KEY, LocalMockBackend } from './backendClient';

export interface AppsScriptUrlValidation {
  valid: boolean;
  normalizedUrl: string;
  warning?: string;
  error?: string;
}

export function validateAppsScriptUrl(rawUrl: string): AppsScriptUrlValidation {
  const normalizedUrl = rawUrl.trim();
  if (!normalizedUrl) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'No se ingresó una URL. El sistema degradará limpiamente al modo Demo Local (DEMO-2026).',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    return {
      valid: false,
      normalizedUrl,
      error: 'La URL no tiene un formato válido. Ejemplo: https://script.google.com/macros/s/.../exec',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalizedUrl,
      error: 'La URL de producción debe usar HTTPS (https://script.google.com/...).',
    };
  }

  const isGoogleHost =
    parsed.hostname === 'script.google.com' || parsed.hostname === 'script.googleusercontent.com';
  const endsWithDev = parsed.pathname.endsWith('/dev');
  const endsWithExec = parsed.pathname.endsWith('/exec');

  if (endsWithDev) {
    return {
      valid: true,
      normalizedUrl,
      warning:
        'La URL termina en /dev (modo prueba privada). Para estudiantes y producción usa la URL terminada en /exec.',
    };
  }

  if (!isGoogleHost) {
    return {
      valid: true,
      normalizedUrl,
      warning: `Host personalizado detectado (${parsed.hostname}). Verifica que responda el contrato JSON v3 y CORS.`,
    };
  }

  if (!endsWithExec) {
    return {
      valid: true,
      normalizedUrl,
      warning: 'Las implementaciones públicas de Google Apps Script suelen terminar en /exec.',
    };
  }

  return { valid: true, normalizedUrl };
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export interface DiagnoseEndpointParams {
  apiUrl: string;
  teacherApiKey: string;
  useLocalMock: boolean;
  backend?: IClassroomBackend;
  fetchImpl?: typeof fetch;
}

/**
 * Live connectivity & configuration diagnostics for RhythmAcademy Classroom Cloud.
 * Never throws: returns structured pass/warn/fail checks suitable for TeacherDashboard.
 */
export async function diagnoseClassroomEndpoint(
  params: DiagnoseEndpointParams
): Promise<EndpointDiagnosticReport> {
  const start = nowMs();
  const trimmedUrl = params.apiUrl.trim();
  const trimmedKey = params.teacherApiKey.trim();
  const checks: EndpointDiagnosticCheck[] = [];

  // Clean degradation to local demo when mock mode is selected or no URL is configured
  if (params.useLocalMock || !trimmedUrl) {
    const probeBackend =
      params.backend && params.backend.mode === 'local-mock'
        ? params.backend
        : new LocalMockBackend();
    const keyToTest = trimmedKey || DEMO_TEACHER_API_KEY;

    checks.push({
      id: 'mode',
      label: 'Modo activo',
      status: params.useLocalMock ? 'pass' : 'warn',
      detail: params.useLocalMock
        ? `Modo Demo Local activo (${DEMO_JOIN_CODE}). Sin dependencias externas.`
        : `Sin URL configurada: degradación limpia a Modo Demo Local (${DEMO_JOIN_CODE}).`,
    });

    try {
      const courses = await probeBackend.listCourses(keyToTest);
      checks.push({
        id: 'local_courses',
        label: 'Base local relacional y clave docente',
        status: 'pass',
        detail: `${courses.length} curso(s) disponible(s) · clave aceptada.`,
      });
      checks.push({
        id: 'local_crypto',
        label: 'Firma HMAC-SHA256 local',
        status: 'pass',
        detail: 'Comprobantes RA-... se firman localmente en Web Crypto para pruebas de aula.',
      });
      const latencyMs = Math.max(1, Math.round(nowMs() - start));
      return {
        ok: true,
        mode: 'local-mock',
        url: '',
        latencyMs,
        summary: `Diagnóstico Demo Local OK (${latencyMs} ms). Listo para probar con código ${DEMO_JOIN_CODE}.`,
        checks,
        coursesCount: courses.length,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error validando base local.';
      checks.push({
        id: 'local_courses',
        label: 'Base local relacional y clave docente',
        status: 'fail',
        detail: msg,
      });
      const latencyMs = Math.max(1, Math.round(nowMs() - start));
      return {
        ok: false,
        mode: 'local-mock',
        url: '',
        latencyMs,
        summary: `Error en validación local: ${msg}`,
        checks,
      };
    }
  }

  // Real Apps Script endpoint diagnostics
  const validation = validateAppsScriptUrl(trimmedUrl);
  if (!validation.valid) {
    checks.push({
      id: 'url_format',
      label: 'Formato de URL',
      status: 'fail',
      detail: validation.error || 'URL inválida.',
    });
    return {
      ok: false,
      mode: 'apps-script',
      url: trimmedUrl,
      latencyMs: Math.max(1, Math.round(nowMs() - start)),
      summary: validation.error || 'URL de Google Apps Script inválida.',
      checks,
    };
  }

  checks.push({
    id: 'url_format',
    label: 'Formato de URL',
    status: validation.warning ? 'warn' : 'pass',
    detail: validation.warning || 'URL HTTPS válida de Google Apps Script (/exec).',
  });

  const doFetch = params.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) {
    checks.push({
      id: 'runtime',
      label: 'Cliente HTTP',
      status: 'fail',
      detail: 'fetch() no está disponible en este entorno.',
    });
    return {
      ok: false,
      mode: 'apps-script',
      url: validation.normalizedUrl,
      latencyMs: Math.max(1, Math.round(nowMs() - start)),
      summary: 'No hay cliente HTTP disponible para ejecutar la prueba.',
      checks,
    };
  }

  const sep = validation.normalizedUrl.includes('?') ? '&' : '?';
  const healthUrl = `${validation.normalizedUrl}${sep}action=health`;
  let health: ClassroomHealthStatus | undefined;

  try {
    const res = await doFetch(healthUrl, { method: 'GET' });
    const rawText = await res.text();
    type HealthEnvelope = {
      ok?: boolean;
      data?: ClassroomHealthStatus;
      error?: { code?: string; message?: string };
    };
    let envelope: HealthEnvelope | null = null;
    try {
      envelope = JSON.parse(rawText) as HealthEnvelope;
    } catch {
      checks.push({
        id: 'health_get',
        label: 'Endpoint GET ?action=health',
        status: 'fail',
        detail: `HTTP ${res.status}: la respuesta no es JSON válido. Verifica que "Quién tiene acceso" sea "Cualquier usuario".`,
      });
      return {
        ok: false,
        mode: 'apps-script',
        url: validation.normalizedUrl,
        latencyMs: Math.max(1, Math.round(nowMs() - start)),
        summary: 'El servidor respondió contenido no JSON (posible página de inicio de sesión o error de despliegue).',
        checks,
      };
    }

    if (!res.ok || !envelope?.ok || !envelope.data) {
      const code = envelope?.error?.code || `HTTP_${res.status}`;
      const message = envelope?.error?.message || `Error ${code} al consultar salud del servidor.`;
      checks.push({
        id: 'health_get',
        label: 'Endpoint GET ?action=health',
        status: 'fail',
        detail: `${code}: ${message}`,
      });
      return {
        ok: false,
        mode: 'apps-script',
        url: validation.normalizedUrl,
        latencyMs: Math.max(1, Math.round(nowMs() - start)),
        summary: `Fallo en chequeo de salud: ${message}`,
        checks,
      };
    }

    health = envelope.data;
    checks.push({
      id: 'health_get',
      label: 'Endpoint GET ?action=health',
      status: health.configured ? 'pass' : 'fail',
      detail: health.configured
        ? `Servidor activo v${health.version} · HMAC_SECRET y TEACHER_API_KEY configurados.`
        : `Servidor v${health.version} alcanzó respuesta, pero faltan secretos (ejecuta setupDatabase()).`,
    });

    if (typeof health.sheets_ready === 'boolean') {
      checks.push({
        id: 'sheets',
        label: 'Esquema de 6 hojas en Google Sheets',
        status: health.sheets_ready ? 'pass' : 'fail',
        detail: health.sheets_ready
          ? 'Las 6 hojas relacionales (Courses, Units, Assignments, Students, Submissions, AuditLog) están listas.'
          : `Faltan hojas: ${(health.missing_sheets ?? []).join(', ') || 'desconocidas'}. Ejecuta setupDatabase().`,
      });
    }

    if (typeof health.remaining_email_quota === 'number') {
      checks.push({
        id: 'email_quota',
        label: 'Cuota diaria MailApp',
        status: health.remaining_email_quota > 0 ? 'pass' : 'warn',
        detail:
          health.remaining_email_quota > 0
            ? `${health.remaining_email_quota} correos disponibles hoy para recibos RA-...`
            : 'Cuota diaria de correo en 0: las entregas se guardarán con email_status="skipped".',
      });
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Error de red o CORS';
    checks.push({
      id: 'health_get',
      label: 'Endpoint GET ?action=health',
      status: 'fail',
      detail: `No fue posible contactar el servidor: ${detail}`,
    });
    return {
      ok: false,
      mode: 'apps-script',
      url: validation.normalizedUrl,
      latencyMs: Math.max(1, Math.round(nowMs() - start)),
      summary: `Sin conexión al endpoint Apps Script: ${detail}`,
      checks,
    };
  }

  // Optional authenticated POST check (verifies text/plain CORS without preflight + TEACHER_API_KEY)
  let coursesCount: number | undefined;
  if (!trimmedKey) {
    checks.push({
      id: 'auth_post',
      label: 'Autenticación docente POST',
      status: 'warn',
      detail: 'Sin TEACHER_API_KEY ingresada: solo se probó salud pública.',
    });
  } else {
    try {
      const authRes = await doFetch(validation.normalizedUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'list_courses',
          api_key: trimmedKey,
        }),
      });
      const authJson = (await authRes.json()) as {
        ok?: boolean;
        data?: unknown[];
        error?: { code?: string; message?: string };
      };
      if (!authRes.ok || !authJson?.ok || !Array.isArray(authJson.data)) {
        const code = authJson?.error?.code || `HTTP_${authRes.status}`;
        const msg = authJson?.error?.message || 'Clave API docente rechazada.';
        checks.push({
          id: 'auth_post',
          label: 'Autenticación docente POST',
          status: 'fail',
          detail: `${code}: ${msg}`,
        });
        const latencyMs = Math.max(1, Math.round(nowMs() - start));
        return {
          ok: false,
          mode: 'apps-script',
          url: validation.normalizedUrl,
          latencyMs,
          summary: `Servidor alcanzable, pero falló la autenticación docente (${code}).`,
          checks,
          health,
        };
      }
      coursesCount = authJson.data.length;
      checks.push({
        id: 'auth_post',
        label: 'Autenticación docente POST (CORS text/plain)',
        status: 'pass',
        detail: `Clave válida · ${coursesCount} curso(s) leído(s) correctamente sin preflight CORS.`,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Fallo POST';
      checks.push({
        id: 'auth_post',
        label: 'Autenticación docente POST (CORS text/plain)',
        status: 'fail',
        detail: `Error al probar POST autenticado: ${detail}`,
      });
      const latencyMs = Math.max(1, Math.round(nowMs() - start));
      return {
        ok: false,
        mode: 'apps-script',
        url: validation.normalizedUrl,
        latencyMs,
        summary: `Fallo en prueba POST docente: ${detail}`,
        checks,
        health,
      };
    }
  }

  const latencyMs = Math.max(1, Math.round(nowMs() - start));
  const hasFailure = checks.some((c) => c.status === 'fail');
  return {
    ok: !hasFailure,
    mode: 'apps-script',
    url: validation.normalizedUrl,
    latencyMs,
    summary: hasFailure
      ? `Diagnóstico completado con errores (${latencyMs} ms). Revisa los ítems marcados.`
      : `Conexión verificada en vivo (${latencyMs} ms)${
          coursesCount !== undefined ? ` · ${coursesCount} curso(s)` : ''
        }.`,
    checks,
    health,
    coursesCount,
  };
}
