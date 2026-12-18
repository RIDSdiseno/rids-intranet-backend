import type {
    NivelAfinidadMercadoPublico,
} from "@prisma/client";


const PALABRAS_CLAVE: Array<{
    terminos: string[];
    puntos: number;
}> = [

        {
            // Rubro principal RIDS (16-12): pesa más que la venta de equipos
            terminos: [
                "soporte informatico",
                "soporte informático",
                "soporte ti",
                "soporte computacional",
                "soporte tecnico informatico",
                "soporte a usuarios",
                "mesa de ayuda",
                "help desk",
                "helpdesk",
                "helpdesk",
                // Sin «servicios informáticos»: es el nombre de la categoría UNSPSC 8111 y calzaba en todo ítem de esa familia
                "asistencia tecnica informatica",
                "outsourcing informatico",
                "outsourcing ti",
            ],
            puntos: 40,
        },

        {
            // Rubro principal RIDS (16-12)
            terminos: [
                "mantencion computadores",
                "mantención computadores",
                "mantenimiento computadores",
                "mantencion de computadores",
                "mantenimiento de computadores",
                "mantencion de equipos computacionales",
                "mantenimiento de equipos computacionales",
                "mantencion de equipos informaticos",
                "mantenimiento de equipos informaticos",
                "mantencion informatica",
                "mantenimiento informatico",
                "mantenimiento informático",
            ],
            puntos: 30,
        },

        {
            terminos: [
                "notebook",
                "laptop",
                "computador",
                "computadores",
                "pc",
                "pc de escritorio",
                "computador de escritorio",
                "computadores de escritorio",
                "equipamiento computacional",
                "equipos computacionales",
            ],
            puntos: 15,
        },

        {
            terminos: [
                "servidor",
                "servidores",
                "storage",
                "almacenamiento nas",
                "equipo nas",
                "servidor nas",
                "storage nas",
            ],
            puntos: 15,
        },

        {
            // Sin «red»/«redes» sueltos: calzaban con agua potable, salud, redes húmedas, etc.
            terminos: [
                "red de datos",
                "puntos de red",
                "punto de red",
                "cableado de red",
                "red de comunicaciones",
                "redes de comunicaciones",
                "redes de datos",
                "red lan",
                "red wifi",
                "red inalámbrica",
                "red informática",
                "redes informáticas",
                "red computacional",
                "sd-wan",
                "sdwan",
                "switch",
                "switches",
                "router",
                "routers",
                "wifi",
                "cableado estructurado",
                // Instalación y materiales de red (16-12): sin «instalación de redes» suelto (redes de agua, gas…)
                "instalacion de red de datos",
                "instalacion de puntos de red",
                "red estructurada",
                "cableado utp",
                "cable utp",
                "patch panel",
                "patch cord",
                "rj45",
                "rack de comunicaciones",
                "rack de red",
                "gabinete de comunicaciones",
                "access point",
                "access points",
                "puntos de acceso inalambrico",
                "materiales de red",
                "insumos de red",
                "equipos de red",
                "equipamiento de red",
            ],
            puntos: 25,
        },

        {
            terminos: [
                "microsoft 365",
                "office 365",
                "licencias microsoft",
                "licenciamiento microsoft",
                "licencias office",
                "licencias de office",
                "licencias windows",
                "licencias de windows",
            ],
            puntos: 15,
        },

        {
            terminos: [
                "ciberseguridad",
                "firewall",
                "antivirus",
                "seguridad informatica",
                "seguridad informática",
                "seguridad perimetral",
            ],
            puntos: 20,
        },

        {
            // Rubro RIDS (16-12): fibra óptica y telecomunicaciones
            terminos: [
                "fibra optica",
                "telecomunicaciones",
                "enlace de datos",
                "enlace dedicado",
                "telefonia ip",
                "central telefonica",
            ],
            puntos: 15,
        },

        {
            // Rubro RIDS (16-12): control de asistencia / biométricos
            terminos: [
                "control de asistencia",
                "reloj control",
                "relojes control",
                "biometrico",
                "biometricos",
                "biometrica",
                "biometricas",
                "control de acceso",
            ],
            puntos: 15,
        },

        {
            // Rubro RIDS (16-12): cámaras / CCTV
            terminos: [
                "cctv",
                "videovigilancia",
                "video vigilancia",
                "camaras de seguridad",
                "camaras ip",
                "camara ip",
            ],
            puntos: 15,
        },

        {
            terminos: [
                "desarrollo web",
                "desarrollo software",
                "sistema web",
                "aplicacion web",
                "aplicación web",
            ],
            puntos: 15,
        },

    ];


function normalizar(
    texto: string
): string {

    return texto
        .normalize("NFD")
        .replace(
            /[\u0300-\u036f]/g,
            ""
        )
        .toLowerCase();
}

/*
 * Frases que se quitan del texto antes de buscar palabras clave:
 * usan «red» u otras palabras TI en otro sentido (16-12, decisión de Lel).
 */
const FRASES_IGNORADAS = [
    "red de salud",
    "red hospitalaria",
    "red asistencial",
    "red de urgencia",
    "red de alcantarillado",
    "red alcantarillado",
    "alcantarillado",
    "red de agua",
    "agua potable",
    "redes humedas",
    "red humeda",
    "redes secas",
    "red seca",
    "red electrica",
    "redes electricas",
    "red vial",
    "red de gas",
    "red de frio",
    "red de incendio",
    "red hat",
    "sla_pc",
    // Nombre del segmento UNSPSC 43 que viene en la categoría de todos los ítems TI:
    // sin esto, «telecomunicaciones» sumaba +15 a cualquier computador o software.
    "telecomunicaciones y radiodifusion",
    // Lo mismo en la familia 8311 («Servicios básicos y de información pública / Telecomunicaciones / …»),
    // que Mercado Público usa también para mesas de ayuda y otros servicios.
    "informacion publica / telecomunicaciones",
];

function quitarFrasesIgnoradas(texto: string): string {
    let t = texto;
    for (const frase of FRASES_IGNORADAS) t = t.split(frase).join(" ");
    return t;
}

/*
 * Categorías UNSPSC (4 primeros dígitos de CodigoCategoria) del rubro RIDS.
 * Si la licitación trae ítems con categoría y NINGUNO está aquí, no suma afinidad.
 * 4321 equipos informáticos · 4322 redes/comunicaciones · 4323 software · 4320/4319 componentes y comunicación
 * 8111 servicios informáticos · 8116 servicios TI / telecom · 8311 telecomunicaciones · 4617 seguridad (CCTV, control de acceso)
 */
const FAMILIAS_TI = ["4319", "4320", "4321", "4322", "4323", "8111", "8116", "8311", "4617"];

/*
 * Familias donde el nombre NO rescata la licitación aunque mencione un término TI
 * (ej. «traducción de documentos … en materia de ciberseguridad»).
 * 8210 publicidad · 8211 escritura, edición y traducción.
 */
const FAMILIAS_SIN_RESCATE_POR_NOMBRE = ["8210", "8211"];

/** 2612 (alambres y cables) solo cuenta si el texto habla de fibra óptica. */
function categoriaEsTi(codigo: string, texto: string): boolean {
    const familia = codigo.replace(/\D/g, "").slice(0, 4);
    if (FAMILIAS_TI.includes(familia)) return true;
    if (familia === "2612" && texto.includes("fibra optica")) return true;
    return false;
}

function escaparRegex(
    value: string
): string {

    return value.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
    );
}


function contieneTermino(
    texto: string,
    termino: string
): boolean {

    const terminoNormalizado =
        normalizar(
            termino
        ).trim();


    if (
        !terminoNormalizado
    ) {
        return false;
    }


    /*
     * Para expresiones de varias palabras:
     *
     * soporte informatico
     * microsoft 365
     * mesa de ayuda
     *
     * hacemos coincidencia directa.
     */
    if (
        terminoNormalizado.includes(" ")
    ) {

        return texto.includes(
            terminoNormalizado
        );
    }


    /*
     * Para palabras individuales:
     *
     * pc
     * nas
     * wifi
     * switch
     *
     * se exige palabra completa para evitar
     * falsos positivos.
     */
    const expresion =
        new RegExp(
            `(^|[^a-z0-9])${escaparRegex(
                terminoNormalizado
            )}([^a-z0-9]|$)`,
            "i"
        );


    return expresion.test(
        texto
    );
}


// ==========================================
// UBICACIÓN (región de la unidad compradora)
// ==========================================
// Cerca de Santiago suma, lejos resta. Se compara por palabras clave
// sobre el nombre normalizado que entrega Mercado Público
// (ej. «Región Metropolitana de Santiago», «Región del Libertador General Bernardo O´Higgins»).
const PUNTOS_REGION: Array<{
    claves: string[];
    etiqueta: string;
    puntos: number;
}> = [
        { claves: ["metropolitana", "santiago"], etiqueta: "Metropolitana", puntos: 15 },
        { claves: ["valparaiso"], etiqueta: "Valparaíso", puntos: 8 },
        { claves: ["higgins", "libertador"], etiqueta: "O'Higgins", puntos: 8 },
        { claves: ["coquimbo"], etiqueta: "Coquimbo", puntos: 0 },
        { claves: ["maule"], etiqueta: "Maule", puntos: 0 },
        { claves: ["nuble"], etiqueta: "Ñuble", puntos: -5 },
        { claves: ["biobio", "bio bio", "bio-bio"], etiqueta: "Biobío", puntos: -5 },
        { claves: ["araucania"], etiqueta: "Araucanía", puntos: -5 },
        { claves: ["los rios"], etiqueta: "Los Ríos", puntos: -10 },
        { claves: ["los lagos"], etiqueta: "Los Lagos", puntos: -10 },
        { claves: ["atacama"], etiqueta: "Atacama", puntos: -10 },
        { claves: ["antofagasta"], etiqueta: "Antofagasta", puntos: -10 },
        { claves: ["arica", "parinacota"], etiqueta: "Arica y Parinacota", puntos: -15 },
        { claves: ["tarapaca"], etiqueta: "Tarapacá", puntos: -15 },
        { claves: ["aysen", "aisen", "ibanez"], etiqueta: "Aysén", puntos: -15 },
        { claves: ["magallanes", "antartica"], etiqueta: "Magallanes", puntos: -15 },
    ];


/** Puntos por región. Sin región o no reconocida → 0 (no premia ni castiga). */
export function puntosUbicacionMercadoPublico(
    region?: string | null
): { puntos: number; etiqueta: string | null } {

    const texto =
        normalizar(region ?? "")
            .replace(/[´'`]/g, "")
            .replace(/\s+/g, " ")
            .trim();

    if (!texto) {
        return { puntos: 0, etiqueta: null };
    }

    const encontrada =
        PUNTOS_REGION.find((r) =>
            r.claves.some((clave) => texto.includes(clave))
        );

    return encontrada
        ? { puntos: encontrada.puntos, etiqueta: encontrada.etiqueta }
        : { puntos: 0, etiqueta: null };
}


export function calcularScoreMercadoPublico({
    nombre,
    descripcion,
    items,
    montoEstimado,
    fechaCierre,
    region,
}: {
    nombre?: string | null;
    descripcion?: string | null;

    items?: Array<{
        nombre?: string | null;
        descripcion?: string | null;
        categoria?: string | null;
        /** CodigoCategoria UNSPSC del ítem (ej. «43211500»). */
        codigoCategoria?: string | null;
    }>;

    montoEstimado?: number | null;

    fechaCierre?: Date | null;

    /** RegionUnidad del comprador. */
    region?: string | null;
}) {

    const texto =
        normalizar(
            [
                nombre,
                descripcion,

                ...(items ?? [])
                    .flatMap(
                        (
                            item
                        ) => [
                                item.nombre,
                                item.descripcion,
                                item.categoria,
                            ]
                    ),
            ]
                .filter(Boolean)
                .join(" ")
        );

    // Sin las frases que usan «red» (u otras) en otro sentido: alcantarillado, red de salud, Red Hat…
    const textoBusqueda =
        quitarFrasesIgnoradas(texto);


    /*
     * Separamos la afinidad tecnológica
     * de la conveniencia comercial.
     */
    let scoreAfinidad =
        0;

    let scoreComercial =
        0;


    const coincidencias =
        new Set<string>();


    // ==========================================
    // AFINIDAD TECNOLÓGICA
    // ==========================================

    for (
        const grupo of
        PALABRAS_CLAVE
    ) {

        const encontrada =
            grupo.terminos.find(
                (
                    termino
                ) =>
                    contieneTermino(
                        textoBusqueda,
                        termino
                    )
            );


        if (
            encontrada
        ) {

            scoreAfinidad +=
                grupo.puntos;

            coincidencias.add(
                encontrada
            );
        }
    }

    /*
 * Categoría de los ítems (solo con detalle; el prefiltro no trae ítems):
 * si hay códigos UNSPSC y ninguno es del rubro, no hay afinidad aunque haya palabras clave.
 */
    const codigosCategoria = (items ?? [])
        .map((i) => String(i.codigoCategoria ?? "").trim())
        .filter(Boolean);

    // Si la palabra clave está en el NOMBRE de la licitación, una categoría mal elegida
    // por el comprador (ej. computadores en 7317) no la descarta.
    const nombreBusqueda = quitarFrasesIgnoradas(normalizar(nombre ?? ""));
    const nombreConTermino =
        !codigosCategoria.some((c) =>
            FAMILIAS_SIN_RESCATE_POR_NOMBRE.includes(c.replace(/\D/g, "").slice(0, 4))
        ) &&
        PALABRAS_CLAVE.some((g) =>
            g.terminos.some((t) => contieneTermino(nombreBusqueda, t))
        );

    const categoriaFueraDeRubro =
        codigosCategoria.length > 0 &&
        !nombreConTermino &&
        !codigosCategoria.some((c) => categoriaEsTi(c, textoBusqueda));

    const tieneAfinidadTecnica =
        scoreAfinidad > 0 && !categoriaFueraDeRubro;


    if (
        !tieneAfinidadTecnica
    ) {

        return {
            score:
                0,

            scoreAfinidad:
                0,

            scoreComercial:
                0,

            scoreUbicacion:
                0,

            tieneAfinidadTecnica:
                false,

            nivel:
                "BAJA" as NivelAfinidadMercadoPublico,

            coincidencias:
                [],
        };
    }


    // ==========================================
    // MONTO
    // ==========================================

    if (
        montoEstimado &&
        montoEstimado >=
        20_000_000
    ) {

        scoreComercial +=
            15;

    } else if (
        montoEstimado &&
        montoEstimado >=
        5_000_000
    ) {

        scoreComercial +=
            10;

    } else if (
        montoEstimado &&
        montoEstimado >=
        1_000_000
    ) {

        scoreComercial +=
            5;
    }


    // ==========================================
    // PLAZO
    // ==========================================

    if (
        fechaCierre
    ) {

        const dias =
            Math.ceil(
                (
                    fechaCierre.getTime() -
                    Date.now()
                ) /
                86_400_000
            );


        if (
            dias >=
            5
        ) {

            scoreComercial +=
                10;

        } else if (
            dias >=
            2
        ) {

            scoreComercial +=
                5;
        }
    }


    // ==========================================
    // UBICACIÓN
    // ==========================================

    const ubicacion =
        puntosUbicacionMercadoPublico(
            region
        );

    const scoreUbicacion =
        ubicacion.puntos;

    if (
        ubicacion.etiqueta &&
        ubicacion.puntos !== 0
    ) {

        coincidencias.add(
            `Ubicación: ${ubicacion.etiqueta} (${ubicacion.puntos > 0 ? "+" : ""}${ubicacion.puntos})`
        );
    }


    // ==========================================
    // SCORE FINAL
    // ==========================================

    const score =
        Math.max(
            0,
            Math.min(
                100,
                scoreAfinidad +
                scoreComercial +
                scoreUbicacion
            )
        );


    let nivel:
        NivelAfinidadMercadoPublico;


    if (
        score >=
        85
    ) {

        nivel =
            "MUY_ALTA";

    } else if (
        score >=
        65
    ) {

        nivel =
            "ALTA";

    } else if (
        score >=
        40
    ) {

        nivel =
            "MEDIA";

    } else {

        nivel =
            "BAJA";
    }


    return {
        score,

        scoreAfinidad,

        scoreComercial,

        scoreUbicacion,

        tieneAfinidadTecnica,

        nivel,

        coincidencias:
            Array.from(
                coincidencias
            ),
    };
}