// src/app.ts
import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import { api } from "./routes.js";
import { parserCuerpoAgente } from "./middlewares/agent-body-encoding.js";
import { prisma } from "./lib/prisma.js";

//import path from "path";

import { UPLOADS_DIR } from "./config/paths.js";

//import { asyncLocalStorage } from "./lib/request-context.js";

//import { startTeamViewerCron } from "./jobs/teamviewer.cron.js";

/* ========= Helpers ========= */
function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, ""); // quita espacios y "/" al final
}

function normalizeOriginList(raw?: string): string[] {
  if (!raw || raw.trim() === "") {
    return ["http://localhost:5173"];
  }
  return raw
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);
}

function makeCorsOriginValidator(allowed: string[]): cors.CorsOptions["origin"] {
  const allowedNormalized = allowed.map(normalizeOrigin);

  return (origin, cb) => {
    if (!origin) return cb(null, true);

    const norm = normalizeOrigin(origin);

    const isAllowed = allowedNormalized.some(a => norm.startsWith(a));

    if (isAllowed) {
      return cb(null, true);
    }

    console.warn("[CORS] Not allowed:", origin);

    return cb(null, false);
  };
}

const app = express();

console.log("[ENV] CORS_ORIGIN raw =", process.env.CORS_ORIGIN);

app.set("prisma", prisma);

/* ========= Base ========= */
app.set("trust proxy", 1);

app.set("json replacer", (_key: string, value: unknown) =>
  typeof value === "bigint" ? value.toString() : value
);

/* ========= Seguridad ========= */
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: false,
  })
);

/* ========= CORS ========= */
const allowedOrigins = [
  "https://rids-intranet.netlify.app",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:8100",
  "http://localhost:3000",
  "capacitor://localhost",
  "ionic://localhost",
  "https://localhost",
  "https://rids.cl",
  "https://www.rids.cl",
];

console.log("[CORS] allowedOrigins =", allowedOrigins);

const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {

    if (!origin) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.warn("[CORS] blocked origin =", origin);
    return callback(null, false);
  },
  credentials: true,
  methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "Cache-Control",
    "Pragma",
    "Expires",
    "X-Empresa-Id",
  ],
  optionsSuccessStatus: 204,
};

app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));

/*
 * Endpoints públicos: límite bajo.
 * Debe ir ANTES del parser general. Si este parser ya leyó
 * el body, el de 60 MB lo omite.
 *
 * 128 KB alcanza para la ficha completa (24 campos,
 * textareas de hasta 2000 caracteres con tildes).
 */
app.use(
  ["/api/public", "/api/proteccion-datos/publico"],
  express.json({ limit: "128kb" })
);

/*
 * Agente de inventario: los agentes antiguos (PowerShell 5.1) envían el JSON en
 * Windows-1252. Este parser lo detecta y lo convierte a UTF-8 (si no, cada tilde
 * quedaba como «�»). Debe ir ANTES del parser general: al leer el body, el de
 * 60 MB lo omite.
 */
app.use(
  [
    "/api/equipos/agent/inventory",
    "/api/equipos/agent/uninstall",
    "/api/equipos/agent/registro",
    "/api/equipos/agent/update/resultado",
  ],
  parserCuerpoAgente
);

/* ========= Parsers ========= */
app.use(express.json({ limit: "60mb" }));
app.use(express.urlencoded({ extended: true, limit: "60mb" }));
app.use(cookieParser());

/* ========= Logs ========= */
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));

/* ========= Healthcheck ========= */
app.get("/health", (_req, res) => res.status(200).send("ok"));

/* ========= Archivos estáticos (uploads) ========= */
app.use(
  "/uploads",
  express.static(UPLOADS_DIR, {
    maxAge: "7d",
    setHeaders: (res) => {
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    },
  })
);

/* ========= Rutas ========= */
app.use("/api", api);

/* ========= 404 ========= */
app.use((_req, res) => {
  res.status(404).json({ ok: false, error: "Not Found" });
});

/* ========= Error handler ========= */
app.use((
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  console.error("[API ERROR]", err);

  if ((err as any)?.type === "entity.too.large") {
    return res.status(413).json({
      ok: false,
      error: "El archivo es demasiado grande para ser procesado.",
    });
  }

  const code = (err as { status?: number })?.status ?? 500;
  const msg = (err as { message?: string })?.message ?? "Internal Server Error";

  res.status(code).json({
    ok: false,
    error: msg,
  });
  {
    return
  }
});

export default app;