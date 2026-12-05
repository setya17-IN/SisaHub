'use strict';

const { query } = require('./db');
const { num, int } = require('./mappers');

/**
 * Agregasi dampak dari reuse_records (satu-satunya sumber angka, sesuai
 * kontrak ImpactSummary). Bila userId diisi → dampak pribadi (tanpa
 * active_users & active_cities); bila null → publik.
 */
async function buildImpact({ userId = null, months = 6 } = {}) {
  const params = [];
  let scope = '';
  if (userId) {
    params.push(userId);
    scope = `WHERE (rr.owner_id = $1 OR rr.requester_id = $1)`;
  }

  const totals = await query(
    `SELECT count(*)::int AS transactions,
            count(DISTINCT rr.material_id)::int AS materials_reused,
            coalesce(sum(rr.estimated_weight_kg), 0) AS weight
       FROM reuse_records rr ${scope}`,
    params
  );

  const byUnit = await query(
    `SELECT rr.unit, sum(rr.confirmed_quantity) AS total
       FROM reuse_records rr ${scope}
      GROUP BY rr.unit ORDER BY rr.unit`,
    params
  );

  const monthly = await queryMonthly(months, scope, params);

  const settings = await query(
    'SELECT co2e_kg_per_kg FROM impact_settings WHERE id = 1'
  );
  const co2eFactor =
    settings.rows.length > 0 ? num(settings.rows[0].co2e_kg_per_kg) : null;
  const weight = num(totals.rows[0].weight) || 0;
  const co2e = co2eFactor === null ? null : weight * co2eFactor;

  const data = {
    completed_transactions: totals.rows[0].transactions,
    materials_reused: totals.rows[0].materials_reused,
    totals_by_unit: byUnit.rows.map((r) => ({ unit: r.unit, total: num(r.total) })),
    estimated_weight_kg: weight,
    estimated_co2e_kg: co2e,
    monthly: monthly.map((r) => ({
      month: r.month,
      transactions: r.transactions,
      estimated_weight_kg: num(r.weight) || 0,
      estimated_co2e_kg: co2eFactor === null ? null : (num(r.weight) || 0) * co2eFactor,
    })),
    as_of: new Date().toISOString(),
  };

  if (!userId) {
    const active = await query(
      `SELECT count(DISTINCT uid)::int AS active_users
         FROM (
           SELECT owner_id AS uid FROM reuse_records
           UNION SELECT requester_id AS uid FROM reuse_records
         ) s`
    );
    const cities = await query(
      `SELECT count(DISTINCT m.city)::int AS active_cities
         FROM reuse_records rr JOIN materials m ON m.id = rr.material_id`
    );
    data.active_users = active.rows[0].active_users;
    data.active_cities = cities.rows[0].active_cities;
  }

  return data;
}

async function queryMonthly(months, scope, baseParams) {
  const scopeMonthly = scope
    ? `${scope} AND rr.completed_at >= date_trunc('month', now()) - make_interval(months => $2)`
    : `WHERE rr.completed_at >= date_trunc('month', now()) - make_interval(months => $1)`;
  const params = scope ? [...baseParams, months - 1] : [months - 1];
  const { rows } = await query(
    `SELECT to_char(date_trunc('month', rr.completed_at), 'YYYY-MM') AS month,
            count(*)::int AS transactions,
            coalesce(sum(rr.estimated_weight_kg), 0) AS weight
       FROM reuse_records rr ${scopeMonthly}
      GROUP BY 1 ORDER BY 1`,
    params
  );
  return rows;
}

async function getAssumptions() {
  const factors = await query(
    `SELECT c.slug AS category, f.unit, f.kg_per_unit, f.updated_at
       FROM impact_weight_factors f
       JOIN categories c ON c.id = f.category_id
      ORDER BY c.slug, f.unit`
  );
  const settings = await query('SELECT * FROM impact_settings WHERE id = 1');
  const s = settings.rows[0];
  return {
    weight_factors: factors.rows.map((r) => ({
      category: r.category,
      unit: r.unit,
      kg_per_unit: num(r.kg_per_unit),
    })),
    co2e_kg_per_kg: s ? num(s.co2e_kg_per_kg) : null,
    notes: s ? s.notes || [] : [],
    updated_at: s ? s.updated_at : new Date().toISOString(),
  };
}

module.exports = { buildImpact, getAssumptions };
