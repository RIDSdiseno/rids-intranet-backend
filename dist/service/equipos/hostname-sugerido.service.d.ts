export declare const HOSTNAME_MAX = 15;
/** Mayusculas, sin tildes ni caracteres fuera de A-Z / 0-9 (la Ñ pasa a N). */
export declare function normalizarTexto(valor: string): string;
/** Sigla de la empresa: iniciales (hasta 4) o, si es una sola palabra, sus 4 primeras letras. */
export declare function calcularSiglaEmpresa(nombre: string): string;
/**
 * Inicial del primer nombre + primer apellido.
 *   2-3 palabras: Juan Perez [Soto] -> JPEREZ
 *   4+ palabras:  Juan Carlos Perez Soto -> JPEREZ (penultima)
 */
export declare function calcularParteSolicitante(nombre: string): string | null;
export declare function grupoUsaFormatoArea(nombreGrupo: string | null | undefined): boolean;
/** El nombre parece un area: tiene numeros o una palabra de area. */
export declare function esSolicitanteArea(nombre: string): boolean;
/**
 * Primera palabra: hasta 4 letras + sus numeros; resto: inicial + numeros
 * (si la palabra parte con numero, solo el numero: 2DO -> 2).
 * Una sola palabra: completa (Recepcion -> RECEPCION).
 *   Ecografo 1 - Piso 1 -> ECOG1P1 | Rayos1 - Piso 1 -> RAYO1P1
 *   Caja N°2 - Piso 1 -> CAJA2P1 | Box 101 -> BOX101 | Call Center 2 -> CALLC2
 */
export declare function calcularParteArea(nombre: string): string | null;
/** Solicitante de relleno «[SIN SOLICITANTE]»: se trata como equipo sin solicitante. */
export declare function esSolicitanteDeRelleno(nombre: string): boolean;
/** Equipo Mac (marca Apple, agente Mac o macOS): no recibe hostname sugerido. */
export declare function esEquipoMac(datos: {
    marca?: string | null;
    agenteVersion?: string | null;
    sistemaOperativo?: string | null;
}): boolean;
export declare function prefijoTipo(tipo: string): string;
/** Candidato n (1 = sin sufijo), recortando el nombre para respetar el maximo. */
export declare function armarCandidato(base: string, nombre: string, n: number): string;
export type HostnameSugeridoResultado = {
    ok: true;
    idEquipo: number;
    actual: string | null;
    sugerido: string | null;
    coincide: boolean;
    motivo: string | null;
    detalle: {
        prefijo: string | null;
        sigla: string | null;
        parteSolicitante: string | null;
        sinSolicitante: boolean;
    };
};
/**
 * Calcula la sugerencia a partir de los datos ya cargados.
 * `ocupados`: hostnames (en mayusculas) de los otros equipos de la empresa.
 */
export declare function sugerirHostname(params: {
    tipo: string;
    esMac?: boolean;
    hostnameActual: string | null;
    nombreEmpresa: string | null;
    nombreSolicitante: string | null;
    ocupados: Set<string>;
    formatoArea?: boolean;
}): {
    sugerido: string | null;
    motivo: string | null;
    prefijo: string | null;
    sigla: string | null;
    parteSolicitante: string | null;
};
export type HostnameControl = {
    sugerido: string | null;
    coincide: boolean;
    motivo: string | null;
    prefijo: string | null;
    sigla: string | null;
    parteSolicitante: string | null;
    sinSolicitante: boolean;
    repetido: boolean;
    repeticiones: number;
    repeticionesCrm: number;
};
/**
 * Hostname sugerido para TODOS los equipos de las empresas indicadas.
 *
 * Se calcula por empresa completa (no depende de filtros ni busquedas) para que
 * cada equipo reciba un nombre distinto:
 *   1) los equipos cuyo hostname actual ya es valido lo conservan;
 *   2) el resto, en orden de id, toma el primer candidato libre que no este
 *      ocupado por otro equipo ni reservado para otro equipo de la empresa
 *      (correlativos 01, 02, 03... y sufijos 2, 3... para nombres repetidos).
 *
 * El detalle del equipo y el agente usan esta misma funcion, asi que todos
 * muestran la misma sugerencia. Usa 3 consultas en total.
 */
export declare function calcularHostnamesEmpresas(empresaIds: number[]): Promise<Map<number, HostnameControl>>;
/** Carga los datos del equipo y calcula el hostname sugerido. null = equipo no existe. */
export declare function obtenerHostnameSugerido(idEquipo: number): Promise<HostnameSugeridoResultado | null>;
//# sourceMappingURL=hostname-sugerido.service.d.ts.map