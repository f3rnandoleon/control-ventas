/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Script de auditoría y reconciliación de saldos negativos en NivelStock
 * ocasionados por pedidos web/WhatsApp asignados a una sucursal sin stock.
 *
 * Uso:
 *   node scripts/reconcile-negative-branch-stock.js           # Solo diagnóstico (--dry-run)
 *   node scripts/reconcile-negative-branch-stock.js --apply   # Aplica la corrección de saldos negativos
 */
const fs = require("fs");
const path = require("path");
const dns = require("dns");
const mongoose = require("mongoose");

const projectRoot = path.join(__dirname, "..");
const envPath = path.join(projectRoot, ".env.local");
const APPLY = process.argv.includes("--apply");

if (process.env.MONGODB_DNS_SERVERS) {
  const dnsServers = process.env.MONGODB_DNS_SERVERS
    .split(",")
    .map((server) => server.trim())
    .filter(Boolean);
  if (dnsServers.length > 0) {
    dns.setServers(dnsServers);
  }
}

function getMongoUrl() {
  let url = process.env.MONGODB_URL;
  if (!url && fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf8");
    const match = content.match(/^MONGODB_URL=(.*)$/m);
    if (match?.[1]?.trim()) {
      url = match[1].trim().replace(/^['"]|['"]$/g, "");
    }
  }

  if (!url) {
    throw new Error("No se encontró MONGODB_URL en .env.local");
  }

  if (url.includes("cluster0.z7gxvd8.mongodb.net")) {
    const authMatch = url.match(/mongodb\+srv:\/\/([^@]+)@/);
    if (authMatch) {
      const auth = authMatch[1];
      return `mongodb://${auth}@ac-ut9r8my-shard-00-00.z7gxvd8.mongodb.net:27017,ac-ut9r8my-shard-00-01.z7gxvd8.mongodb.net:27017,ac-ut9r8my-shard-00-02.z7gxvd8.mongodb.net:27017/?ssl=true&replicaSet=atlas-110gix-shard-0&authSource=admin&retryWrites=true&w=majority&appName=Cluster0`;
    }
  }

  return url;
}

async function main() {
  const mongoUrl = getMongoUrl();
  console.log(`Conectando a MongoDB (${APPLY ? "MODO APPLY" : "MODO DRY-RUN"})...`);
  await mongoose.connect(mongoUrl);
  const db = mongoose.connection.db;

  const sucursales = await db.collection("sucursals").find({}).toArray();
  const sucMap = new Map(sucursales.map((s) => [s._id.toString(), `${s.nombre} (${s.codigo})`]));

  const productos = await db.collection("productos").find({}).toArray();
  const allNiveles = await db.collection("nivelstocks").find({}).toArray();

  const nivelesByVar = new Map();
  for (const n of allNiveles) {
    const list = nivelesByVar.get(n.varianteId) || [];
    list.push(n);
    nivelesByVar.set(n.varianteId, list);
  }

  let negativeFixed = 0;
  let otherDesyncs = 0;

  for (const prod of productos) {
    for (const v of prod.variantes || []) {
      const list = nivelesByVar.get(v.varianteId) || [];
      if (list.length === 0) continue;

      const negs = list.filter((n) => Number(n.stockFisico || 0) < 0);
      const positives = list
        .filter((n) => Number(n.stockFisico || 0) > 0)
        .sort((a, b) => Number(b.stockFisico || 0) - Number(a.stockFisico || 0));

      if (negs.length > 0) {
        const totalDeficit = negs.reduce((s, n) => s + Math.abs(Number(n.stockFisico || 0)), 0);
        const totalPositive = positives.reduce((s, n) => s + Number(n.stockFisico || 0), 0);

        console.log(`\n[NEGATIVO] ${prod.nombre} - ${prod.modelo} | ${v.color}/${v.talla} (${v.varianteId})`);
        console.log(
          `  Antes -> Producto.stock=${v.stock} | ` +
            list.map((n) => `${sucMap.get(n.sucursalId.toString())}=${n.stockFisico}`).join(" ; ")
        );

        let remainingDeficit = totalDeficit;
        const plan = [];

        for (const neg of negs) {
          plan.push({
            _id: neg._id,
            sucursal: sucMap.get(neg.sucursalId.toString()),
            from: Number(neg.stockFisico),
            to: 0,
          });
        }

        for (const pos of positives) {
          if (remainingDeficit <= 0) break;
          const avail = Math.max(0, Number(pos.stockFisico || 0) - Number(pos.stockReservado || 0));
          const deduct = Math.min(remainingDeficit, avail);
          if (deduct > 0) {
            plan.push({
              _id: pos._id,
              sucursal: sucMap.get(pos.sucursalId.toString()),
              from: Number(pos.stockFisico),
              to: Number(pos.stockFisico) - deduct,
            });
            remainingDeficit -= deduct;
          }
        }

        console.log(
          `  Plan  -> ` +
            plan.map((p) => `${p.sucursal}: ${p.from} -> ${p.to}`).join(" | ") +
            (remainingDeficit > 0 ? ` (ADVERTENCIA: déficit sin cubrir = ${remainingDeficit}, totalPos=${totalPositive})` : "")
        );

        if (APPLY) {
          for (const step of plan) {
            await db.collection("nivelstocks").updateOne(
              { _id: step._id },
              { $set: { stockFisico: step.to, updatedAt: new Date() } }
            );
          }

          // Recalcular stock global de la variante desde los NivelStock actualizados
          const updatedLevels = await db
            .collection("nivelstocks")
            .find({ varianteId: v.varianteId })
            .toArray();
          const newVarStock = updatedLevels.reduce(
            (sum, n) => sum + Math.max(0, Number(n.stockFisico || 0)),
            0
          );

          await db.collection("productos").updateOne(
            { _id: prod._id, "variantes.varianteId": v.varianteId },
            { $set: { "variantes.$.stock": newVarStock } }
          );

          // Recalcular stockTotal del producto
          const refreshedProd = await db.collection("productos").findOne({ _id: prod._id });
          const newStockTotal = (refreshedProd.variantes || []).reduce(
            (sum, variant) => sum + Number(variant.stock || 0),
            0
          );
          await db.collection("productos").updateOne(
            { _id: prod._id },
            { $set: { stockTotal: newStockTotal } }
          );
        }

        negativeFixed++;
      } else {
        const sumFisico = list.reduce((s, n) => s + Number(n.stockFisico || 0), 0);
        if (Number(v.stock || 0) !== sumFisico) {
          otherDesyncs++;
          console.log(`\n[DESFASE SIN NEGATIVO] ${prod.nombre} - ${prod.modelo} | ${v.color}/${v.talla} (${v.varianteId})`);
          console.log(
            `  Producto.stock=${v.stock} vs suma NivelStock=${sumFisico} | ` +
              list.map((n) => `${sucMap.get(n.sucursalId.toString())}=${n.stockFisico}`).join(" ; ")
          );
        }
      }
    }
  }

  console.log(`\n=== RESUMEN ===`);
  console.log(`Variantes con saldo negativo detectadas${APPLY ? " y reconciliadas" : ""}: ${negativeFixed}`);
  console.log(`Otros desfases sin negativos (requieren verificación manual): ${otherDesyncs}`);
  if (!APPLY && negativeFixed > 0) {
    console.log(`Ejecuta con --apply para aplicar las correcciones en MongoDB.`);
  }

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("Error en reconciliación:", err);
  process.exit(1);
});
