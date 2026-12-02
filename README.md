# RIDS CRM (RIDS.CL): backend

API REST del CRM interno de Asesorías RIDS: helpdesk (ticketera), empresas, equipos y agente de inventario, finanzas (CxC, cobranza, conciliación), cotizaciones y funnel, Mercado Público, Ley PD, protección de datos, agenda, taller y reportes.

## Stack

- Node.js **20** + Express 4 + TypeScript (ESM, `NodeNext`: los imports relativos llevan `.js`).
- Prisma **6.19** + PostgreSQL (Railway). `relationMode = "prisma"`.
- Microsoft Graph (correo entrante/saliente, calendario, SharePoint), Supabase Storage y Cloudinary (archivos), Socket.IO (tiempo real), node-cron (tareas programadas).
- LibreOffice (Word → PDF) y Playwright Chromium (PDF desde HTML), incluidos en la imagen Docker.

## Preparar el entorno

```powershell
npm install
copy .env.example .env    # y completa los valores (pídelos; no se comparten por git)
npx prisma generate
npm run dev               # http://localhost:4000
```

> ⚠ Si tu `.env` usa el `DATABASE_URL` de producción, **todo lo que hagas en local afecta a producción** (incluidos `db push`, scripts y crons). Usa una base de desarrollo cuando puedas y desactiva los crons en local (ver «Crons»).

## Scripts de npm

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor en modo desarrollo (`tsx watch`, carga `.env`). |
| `npm run build` | `prisma generate` + `tsc -p tsconfig.build.json` → `dist/`. |
| `npm start` | Ejecuta `dist/server.js` (producción). |
| `npm run prisma:validate` | Valida `prisma/schema.prisma`. |
| `npx tsc --noEmit -p tsconfig.build.json` | Revisión de tipos sin compilar. |

## Base de datos (Prisma)

- Los cambios de esquema se aplican con **`npx prisma db push`**. **No se usan migraciones**: la carpeta `prisma/migrations` es histórica y no se debe ejecutar `prisma migrate` (ni `npm run prisma:deploy`).
- Agregar tablas o columnas opcionales es seguro. **Agregar valores a un enum rompe el backend que esté corriendo con el cliente anterior**: despliega el código primero o coordina el cambio.
- `prisma` (en `src/lib/prisma.ts`) audita los cambios en `AuditLog`; `prismaBase` no audita.
- Con `relationMode = "prisma"` no hay cascadas en la base: en SQL manual borra las filas hijas a mano.
- SQL manual: `railway connect Postgres`. Primero un `SELECT` de vista previa y luego `BEGIN … ROLLBACK` antes de cualquier `COMMIT`.
- La conexión debe incluir `?client_encoding=UTF8` (Railway usa WIN1252 por defecto y rompe tildes y ñ).

## Variables de entorno

La lista completa, agrupada y sin valores, está en **`.env.example`**. Las obligatorias para arrancar son `DATABASE_URL` y `JWT_SECRET`.

Para revisar si el código usa alguna variable que falte en `.env.example`:

```powershell
Get-ChildItem src -Recurse -Include *.ts | Select-String -Pattern 'process\.env\.([A-Z0-9_]+)' -AllMatches |
  ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
```

## Estructura

```
src/
├── server.ts          # Arranque: HTTP + Socket.IO + crons
├── app.ts             # Express: middlewares, parsers, CORS
├── routes.ts          # Montaje central de routers (/api/...)
├── routes/            # Routers por módulo
├── controllers/       # Controladores por módulo
├── service/           # Lógica de negocio e integraciones (baseapi = finanzas, agente, leypd, email…)
├── jobs/              # Crons (node-cron)
├── middlewares/       # auth, roles, rate limit, empresa del cliente…
├── lib/               # prisma, mailer, supabase, eventos
├── ms/  google/  fd/  # Graph/SharePoint, Google Workspace, Freshdesk
├── scripts/           # Scripts de mantenimiento (ver abajo)
└── utils/
prisma/schema.prisma   # Modelo de datos
agent-releases/        # Versiones del agente Windows para la autoactualización
assets/                # Logos para PDF y correos
```

## Seguridad y roles

- Roles (modelo `Tecnico`): `ADMIN`, `ADMINISTRACION`, `TECNICO`, `VENTAS` y `CLIENTE`.
- `auth(false)` global + `onlyOwnEmpresa()`; cada router agrega sus guards (`requireAuth`, `onlyRole`, `soloLecturaCliente`, `validarEmpresaParam`). El `CLIENTE` solo lee, y solo recursos de su empresa (o de su grupo con `X-Empresa-Id`).
- Agente de inventario y RIDS-Mant.General: token por equipo (`x-agent-token`, se guarda solo el hash en `AgenteToken`), obtenido con un código de instalación del Dashboard de agentes.
- Nunca subas `.env`, certificados (`src/certs/*.pfx`) ni respaldos de datos (`scripts/*backup*.json`).

## Crons

Se inician en `server.ts`, zona `America/Santiago`. Si el servidor arranca después de la hora, recuperan la ejecución del día.

| Cron | Cómo desactivarlo |
|---|---|
| Resumen de pendientes | `PENDIENTES_RESUMEN_CRON=false` |
| Avisos de Mercado Público | `MERCADO_PUBLICO_AVISOS_CRON=false` |
| Avisos del funnel | `FUNNEL_AVISOS_CRON=false` |
| Avisos de suscripciones/contratos | `SUSCRIPCIONES_AVISO_CRON=false` |
| Sincronización con Outlook (agenda) | Solo corre con `ENABLE_OUTLOOK_SYNC_CRON=true` |
| Lector de correo (ticketera) | Solo corre si existen `EMAIL_USER` y `EMAIL_PASSWORD` |
| Agenda (cierre, notificaciones, recordatorios), alertas SLA, TeamViewer, envío de facturas y cobranza automática | Ver cada archivo en `src/jobs/` y `src/service/baseapi/` |

## Scripts de mantenimiento

Van en `src/scripts/` y se ejecutan con:

```powershell
npx tsx src/scripts/<archivo>.ts            # simulación (por defecto)
npx tsx src/scripts/<archivo>.ts --real     # aplica los cambios
```

Ejemplos: `validar-cxc.ts`, `comparar-duemint.ts`, `importar-equipos-excel.ts`, `probar-sla-escenarios.ts`.

## Agente de inventario: publicar una versión

1. Copiar `send-inventory.ps1`, `rids.ico` y `update-agent.ps1` a `agent-releases/windows/<versión>/` (el `.gitattributes` evita que git cambie sus fines de línea).
2. Desplegar.
3. En Railway: `AGENT_RECOMMENDED_VERSION=<versión>` y liberar con `AGENT_UPDATE_MODO` (`OFF` → `PILOTO` con `AGENT_UPDATE_PILOTO_IDS` → `TODOS`).

Detalle en el README del repositorio del agente.

## Despliegue

- **Producción: Railway**, con el `Dockerfile` (Node 20 + LibreOffice + Playwright; `npm run build` dentro de la imagen). Las variables se configuran en Railway.
- **Imagen Docker:** cada push a `main` publica `ghcr.io/ridsdiseno/rids-intranet-backend` (GitHub Actions, `.github/workflows/docker-image.yml`). `compose.yml` la ejecuta en el servidor propio (migración desde Railway en preparación).
- Antes de hacer push: `npx tsc --noEmit -p tsconfig.build.json` sin errores nuevos.

## Convenciones

- Archivos con **CRLF**, UTF-8.
- Correo saliente siempre con Microsoft Graph (`sendEmail`); la cuenta SMTP está bloqueada.
- Fechas en hora de Chile con `src/utils/fecha-chile.ts`.
- No ejecutar Python desde Node (`child_process`).
- Entregables de trabajo en `Claude outputs/` (excluido del repositorio).