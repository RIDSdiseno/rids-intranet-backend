import type {
    NivelAfinidadMercadoPublico,
} from "@prisma/client";


const PALABRAS_CLAVE: Array<{
    terminos: string[];
    puntos: number;
}> = [

        {
            terminos: [
                "soporte informatico",
                "soporte informático",
                "soporte ti",
                "mesa de ayuda",
                "help desk",
                "helpdesk",
            ],
            puntos: 25,
        },

        {
            terminos: [
                "mantencion computadores",
                "mantención computadores",
                "mantenimiento computadores",
                "mantenimiento informatico",
                "mantenimiento informático",
            ],
            puntos: 20,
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
                "nas",
            ],
            puntos: 15,
        },

        {
            terminos: [
                "redes",
                "red",
                "red de datos",
                "redes de datos",
                "red lan",
                "red wifi",
                "red inalámbrica",
                "red informática",
                "redes informáticas",
                "red computacional",
                "switch",
                "router",
                "wifi",
                "cableado estructurado",
            ],
            puntos: 15,
        },

        {
            terminos: [
                "microsoft 365",
                "office 365",
                "licencias microsoft",
                "licenciamiento",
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
            ],
            puntos: 20,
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
                        texto,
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
     * Una licitación sin ninguna señal TI
     * no puede convertirse en oportunidad
     * solo por monto o plazo.
     */
    const tieneAfinidadTecnica =
        scoreAfinidad > 0;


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