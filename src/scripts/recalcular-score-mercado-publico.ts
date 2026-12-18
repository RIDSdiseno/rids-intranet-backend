// src/scripts/recalcular-score-mercado-publico.ts
//
// Recalcula score, nivel de afinidad y coincidencias de las licitaciones VIGENTES
// de Mercado Público con la regla actual (palabras TI + monto + plazo + ubicación).
// Vigentes = fechaCierre futura o nula y codigoEstado distinto de 6, 7, 8 y 18
// (el mismo criterio que usan los avisos).
//
// El plazo se vuelve a calcular con la fecha de hoy, igual que en la sincronización.
// Una licitación sin rawJson se recalcula sin ítems (solo nombre y descripción).
//
//   npx tsx src/scripts/recalcular-score-mercado-publico.ts            -> SIMULACIÓN (solo muestra)
//   npx tsx src/scripts/recalcular-score-mercado-publico.ts --detalle  -> además lista cada licitación que cambia
//   npx tsx src/scripts/recalcular-score-mercado-publico.ts --aplicar  -> guarda los cambios

import "dotenv/config";

import { prisma } from "../lib/prisma.js";

import { calcularScoreMercadoPublico } from "../service/mercado-publico/mercado-publico-score.service.js";

const args = process.argv.slice(2);
const aplicar = args.includes("--aplicar");
const detalle = args.includes("--detalle");

const ESTADOS_NO_VIGENTES = [6, 7, 8, 18];

function texto(v: unknown): string | null {
    return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Ítems desde el detalle guardado (mismo mapeo que la sincronización). */
function itemsDesdeRaw(raw: unknown): Array<{ nombre: string | null; descripcion: string | null; categoria: string | null; codigoCategoria: string | null }> {
    if (!raw || typeof raw !== "object") return [];
    const listado = (raw as { Items?: { Listado?: unknown } }).Items?.Listado;
    if (!Array.isArray(listado)) return [];
    return listado.map((item) => {
        const o = (item ?? {}) as Record<string, unknown>;
        return {
            nombre: texto(o.NombreProducto),
            descripcion: texto(o.Descripcion),
            categoria: texto(o.Categoria),
            codigoCategoria: o.CodigoCategoria != null ? String(o.CodigoCategoria) : null,
        };
    });
}

function iguales(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((x, i) => x === b[i]);
}

async function main() {
    console.log(aplicar ? "🔴 MODO APLICAR: se guardarán los cambios\n" : "🟡 SIMULACIÓN: no se modifica nada\n");

    const ahora = new Date();

    const licitaciones = await prisma.oportunidadMercadoPublico.findMany({
        where: {
            OR: [{ fechaCierre: null }, { fechaCierre: { gt: ahora } }],
            AND: [{ OR: [{ codigoEstado: null }, { codigoEstado: { notIn: ESTADOS_NO_VIGENTES } }] }],
        },
        select: {
            id: true,
            codigoExterno: true,
            nombre: true,
            descripcion: true,
            montoEstimado: true,
            fechaCierre: true,
            unidadRegion: true,
            score: true,
            nivelAfinidad: true,
            coincidencias: true,
            rawJson: true,
        },
        orderBy: { id: "asc" },
    });

    const nivelesAntes: Record<string, number> = {};
    const nivelesDespues: Record<string, number> = {};
    const cambios: Array<{
        id: number;
        codigo: string;
        region: string | null;
        antes: string;
        despues: string;
        data: { score: number; nivelAfinidad: (typeof licitaciones)[number]["nivelAfinidad"]; coincidencias: string[] };
    }> = [];

    for (const l of licitaciones) {
        const s = calcularScoreMercadoPublico({
            nombre: l.nombre,
            descripcion: l.descripcion,
            items: itemsDesdeRaw(l.rawJson),
            montoEstimado: l.montoEstimado === null ? null : Number(l.montoEstimado),
            fechaCierre: l.fechaCierre,
            region: l.unidadRegion,
        });

        nivelesAntes[l.nivelAfinidad] = (nivelesAntes[l.nivelAfinidad] ?? 0) + 1;
        nivelesDespues[s.nivel] = (nivelesDespues[s.nivel] ?? 0) + 1;

        if (s.score !== l.score || s.nivel !== l.nivelAfinidad || !iguales(s.coincidencias, l.coincidencias)) {
            cambios.push({
                id: l.id,
                codigo: l.codigoExterno,
                region: l.unidadRegion,
                antes: `${l.score} ${l.nivelAfinidad}`,
                despues: `${s.score} ${s.nivel}`,
                data: { score: s.score, nivelAfinidad: s.nivel, coincidencias: s.coincidencias },
            });
        }
    }

    console.log(`Licitaciones vigentes revisadas: ${licitaciones.length}`);
    console.log(`Con cambios: ${cambios.length}`);
    console.log("Niveles antes  :", nivelesAntes);
    console.log("Niveles después:", nivelesDespues);

    const cambianNivel = cambios.filter((c) => c.antes.split(" ")[1] !== c.despues.split(" ")[1]);
    console.log(`Cambian de nivel: ${cambianNivel.length}\n`);

    const mostrar = detalle ? cambios : cambianNivel;
    for (const c of mostrar) {
        console.log(`#${c.id} ${c.codigo} | ${c.region ?? "(sin región)"} | ${c.antes} -> ${c.despues}`);
    }

    if (!aplicar) {
        console.log("\nSimulación terminada. Para guardar: --aplicar");
        return;
    }

    let guardadas = 0;
    for (const c of cambios) {
        await prisma.oportunidadMercadoPublico.update({
            where: { id: c.id },
            data: c.data,
        });
        guardadas++;
    }

    console.log(`\n✅ Guardadas: ${guardadas}`);
}

main()
    .catch((e) => {
        console.error("❌ Error:", e);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });