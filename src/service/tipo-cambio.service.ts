// src/service/tipo-cambio.service.ts
// Dólar observado del día (CLP por USD).
// Fuente principal: API BDE del Banco Central de Chile (serie F073.TCO.PRE.Z.D, token en BCCH_API_TOKEN).
// Respaldo: mindicador.cl (sin token; toma los datos del Banco Central).
// Se guarda en memoria 1 hora para no consultar en cada apertura de un modal.

export type FuenteDolar = "BCCH" | "MINDICADOR";

export interface DolarObservado {
    valor: number;      // CLP por 1 USD
    fecha: string;      // YYYY-MM-DD del dato publicado
    fuente: FuenteDolar;
}

const SERIE_DOLAR_OBSERVADO = "F073.TCO.PRE.Z.D";
const URL_BCCH = "https://si3.bcentral.cl/SieteRestWS/SieteRestWS.ashx";
const URL_MINDICADOR = "https://mindicador.cl/api/dolar";
const TIMEOUT_MS = 8000;
const CACHE_MS = 60 * 60 * 1000;

let cache: { dato: DolarObservado; hasta: number } | null = null;
let enCurso: Promise<DolarObservado> | null = null;

/** Fecha YYYY-MM-DD en Santiago, desplazada `dias` días. */
function fechaSantiago(dias = 0): string {
    const d = new Date(Date.now() + dias * 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Santiago",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(d);
}

/** Valor razonable para CLP/USD (evita guardar basura si una fuente responde mal). */
function valorValido(n: number): boolean {
    return Number.isFinite(n) && n >= 100 && n <= 10000;
}

type RespuestaBcch = {
    Codigo?: number;
    Descripcion?: string;
    Series?: {
        Obs?: Array<{ indexDateString?: string; value?: string; statusCode?: string }>;
    };
};

async function desdeBancoCentral(): Promise<DolarObservado> {
    const token = process.env.BCCH_API_TOKEN?.trim();
    if (!token) throw new Error("BCCH_API_TOKEN no configurado");

    // Últimos 15 días: el dólar observado no se publica en fines de semana ni feriados.
    const params = new URLSearchParams({
        token,
        function: "GetSeries",
        timeseries: SERIE_DOLAR_OBSERVADO,
        firstdate: fechaSantiago(-15),
        lastdate: fechaSantiago(1),
    });

    const resp = await fetch(`${URL_BCCH}?${params.toString()}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`Banco Central respondió HTTP ${resp.status}`);

    const json = (await resp.json()) as RespuestaBcch;
    if (json.Codigo !== 0) {
        // La descripción no incluye el token; se registra solo el código.
        throw new Error(`Banco Central respondió Codigo ${String(json.Codigo)}`);
    }

    const obs = (json.Series?.Obs ?? []).filter(
        (o) => o.statusCode === "OK" && valorValido(Number(o.value))
    );
    const ultima = obs[obs.length - 1];
    if (!ultima?.indexDateString) throw new Error("Banco Central sin observaciones recientes");

    // indexDateString viene como DD-MM-YYYY.
    const [dd, mm, yyyy] = ultima.indexDateString.split("-");

    return {
        valor: Number(ultima.value),
        fecha: `${yyyy}-${mm}-${dd}`,
        fuente: "BCCH",
    };
}

type RespuestaMindicador = {
    serie?: Array<{ fecha?: string; valor?: number }>;
};

async function desdeMindicador(): Promise<DolarObservado> {
    const resp = await fetch(URL_MINDICADOR, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!resp.ok) throw new Error(`mindicador respondió HTTP ${resp.status}`);

    const json = (await resp.json()) as RespuestaMindicador;
    const ultimo = json.serie?.[0]; // viene ordenada de más reciente a más antigua
    if (!ultimo?.fecha || !valorValido(Number(ultimo.valor))) {
        throw new Error("mindicador sin datos válidos");
    }

    return {
        valor: Number(ultimo.valor),
        fecha: ultimo.fecha.slice(0, 10),
        fuente: "MINDICADOR",
    };
}

async function consultar(): Promise<DolarObservado> {
    try {
        return await desdeBancoCentral();
    } catch (errBcch: unknown) {
        console.warn(
            "[tipo-cambio] Banco Central no disponible, se usa mindicador:",
            errBcch instanceof Error ? errBcch.message : errBcch
        );
        return await desdeMindicador();
    }
}

/** Dólar observado más reciente (con caché de 1 hora). Lanza error si ninguna fuente responde. */
export async function obtenerDolarObservado(): Promise<DolarObservado> {
    if (cache && cache.hasta > Date.now()) return cache.dato;

    // Si ya hay una consulta en curso, se espera la misma.
    if (!enCurso) {
        enCurso = consultar()
            .then((dato) => {
                cache = { dato, hasta: Date.now() + CACHE_MS };
                return dato;
            })
            .finally(() => {
                enCurso = null;
            });
    }

    try {
        return await enCurso;
    } catch (err) {
        // Si fallan ambas fuentes, se devuelve el último dato conocido aunque esté vencido.
        if (cache) return cache.dato;
        throw err;
    }
}