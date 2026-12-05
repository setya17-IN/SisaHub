'use strict';

/** Pemetaan baris database (snake_case, numeric sebagai string dari pg)
 *  ke bentuk JSON kontrak (docs/openapi.yaml). */

const num = (v) => (v === null || v === undefined ? null : Number(v));
const int = (v) => (v === null || v === undefined ? null : Number.parseInt(v, 10));
const iso = (v) => (v instanceof Date ? v.toISOString() : v);

function profileToApi(r) {
  return {
    id: r.id,
    full_name: r.full_name,
    email: r.email,
    phone: r.phone ?? null,
    role: r.role,
    account_type: r.account_type,
    organization_name: r.organization_name ?? null,
    bio: r.bio ?? null,
    avatar_url: r.avatar_url ?? null,
    city: r.city ?? null,
    province: r.province ?? null,
    latitude: num(r.latitude),
    longitude: num(r.longitude),
    is_verified: r.is_verified,
    is_active: r.is_active,
    show_contact_after_accept: r.show_contact_after_accept,
    created_at: iso(r.created_at),
  };
}

function partySummary(r, prefix) {
  return {
    id: r[`${prefix}_id`],
    full_name: r[`${prefix}_full_name`],
    organization_name: r[`${prefix}_organization_name`] ?? null,
    avatar_url: r[`${prefix}_avatar_url`] ?? null,
    city: r[`${prefix}_city`] ?? null,
    is_verified: r[`${prefix}_is_verified`],
  };
}

function categoryToApi(r) {
  const out = {
    id: r.id,
    name: r.name,
    slug: r.slug,
    description: r.description ?? null,
    is_active: r.is_active,
  };
  if (r.material_count !== undefined) out.material_count = int(r.material_count);
  return out;
}

function categoryRef(r, prefix = 'cat') {
  return {
    id: r[`${prefix}_id`],
    name: r[`${prefix}_name`],
    slug: r[`${prefix}_slug`],
  };
}

/**
 * Pilihan kolom untuk kueri material. Mengasumsikan alias:
 * m = materials, c = categories (kategori material), o = profiles (pemilik).
 * is_favorite diisi terpisah oleh handler (satu kueri per halaman).
 */
const MATERIAL_COLUMNS = `
  m.id, m.owner_id, m.title, m.description, m.condition, m.status,
  m.quantity_available, m.quantity_total, m.unit, m.price_type, m.price,
  m.handover_method, m.city, m.province, m.latitude, m.longitude, m.tags,
  m.moderated_by_admin, m.ai_confidence, m.created_at, m.updated_at,
  c.id AS cat_id, c.name AS cat_name, c.slug AS cat_slug,
  cs.slug AS ai_suggested_slug,
  o.id AS own_id, o.full_name AS own_full_name,
  o.organization_name AS own_organization_name, o.avatar_url AS own_avatar_url,
  o.city AS own_city, o.is_verified AS own_is_verified,
  o.created_at AS own_joined_at,
  (SELECT coalesce(avg(rv.rating), 0) FROM reviews rv WHERE rv.reviewee_id = o.id) AS own_rating_avg,
  (SELECT count(*)::int FROM reviews rv WHERE rv.reviewee_id = o.id) AS own_review_count,
  (SELECT mi.image_url FROM material_images mi WHERE mi.material_id = m.id ORDER BY mi.created_at ASC LIMIT 1) AS cover_image_url,
  (SELECT count(*)::int FROM favorites f WHERE f.material_id = m.id) AS favorite_count
`;

const MATERIAL_JOINS = `
  FROM materials m
  JOIN categories c ON c.id = m.category_id
  JOIN profiles o ON o.id = m.owner_id
  LEFT JOIN categories cs ON cs.id = m.ai_suggested_category_id
`;

function materialOwner(r) {
  return {
    id: r.own_id,
    full_name: r.own_full_name,
    organization_name: r.own_organization_name ?? null,
    avatar_url: r.own_avatar_url ?? null,
    city: r.own_city ?? null,
    is_verified: r.own_is_verified,
    rating_average: num(r.own_rating_avg) ?? 0,
    review_count: int(r.own_review_count) ?? 0,
    joined_at: iso(r.own_joined_at),
  };
}

function materialSummary(r, { isFavorite = null, distanceKm = undefined } = {}) {
  const out = {
    id: r.id,
    title: r.title,
    category: categoryRef(r),
    condition: r.condition,
    status: r.status,
    quantity_available: num(r.quantity_available),
    quantity_total: num(r.quantity_total),
    unit: r.unit,
    price_type: r.price_type,
    price: r.price === null || r.price === undefined ? null : int(r.price),
    city: r.city,
    province: r.province,
    distance_km: distanceKm !== undefined ? distanceKm : num(r.distance_km),
    cover_image_url: r.cover_image_url ?? null,
    tags: r.tags || [],
    owner: materialOwner(r),
    favorite_count: int(r.favorite_count) ?? 0,
    is_favorite: isFavorite,
    created_at: iso(r.created_at),
  };
  return out;
}

/**
 * Lokasi untuk respons. Publik: koordinat dibulatkan ~1 km dan
 * is_approximate=true (kontrak GET /materials). Presisi hanya untuk pemilik,
 * admin, atau pihak permintaan setelah accepted (ditentukan handler).
 */
function materialLocation(r, { precise = false } = {}) {
  if (r.latitude === null || r.latitude === undefined || r.longitude === null || r.longitude === undefined) {
    return null;
  }
  const lat = Number(r.latitude);
  const lng = Number(r.longitude);
  if (precise) return { latitude: lat, longitude: lng, is_approximate: false };
  const round = (v) => Math.round(v * 100) / 100;
  return { latitude: round(lat), longitude: round(lng), is_approximate: true };
}

function materialDetail(r, opts = {}) {
  const out = materialSummary(r, opts);
  out.description = r.description;
  out.handover_method = r.handover_method ?? null;
  out.location = materialLocation(r, { precise: !!opts.preciseLocation });
  out.images = (r.images || []).map((im) => ({
    id: im.id,
    image_url: im.image_url,
    created_at: iso(im.created_at),
  }));
  out.ai_suggested_category = r.ai_suggested_slug ?? null;
  out.ai_confidence = num(r.ai_confidence);
  out.updated_at = iso(r.updated_at);
  return out;
}

function requestSummary(r, viewerId) {
  return {
    id: r.id,
    material: {
      id: r.mat_id,
      title: r.mat_title,
      category: r.mat_category_slug,
      unit: r.mat_unit,
      city: r.mat_city,
      status: r.mat_status,
      cover_image_url: r.mat_cover_image_url ?? null,
    },
    direction: r.requester_id === viewerId ? 'outgoing' : 'incoming',
    requested_quantity: num(r.requested_quantity),
    status: r.status,
    requester: partySummary(r, 'req'),
    owner: partySummary(r, 'own'),
    message: r.message,
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

const REQUEST_COLUMNS = `
  rq.id, rq.material_id, rq.requester_id, rq.owner_id, rq.requested_quantity,
  rq.message, rq.status, rq.created_at, rq.updated_at,
  mt.id AS mat_id, mt.title AS mat_title, mc.slug AS mat_category_slug,
  mt.unit AS mat_unit, mt.city AS mat_city, mt.status AS mat_status,
  mt.latitude AS mat_latitude, mt.longitude AS mat_longitude,
  (SELECT mi.image_url FROM material_images mi WHERE mi.material_id = mt.id ORDER BY mi.created_at ASC LIMIT 1) AS mat_cover_image_url,
  rp.id AS req_id, rp.full_name AS req_full_name, rp.organization_name AS req_organization_name,
  rp.avatar_url AS req_avatar_url, rp.city AS req_city, rp.is_verified AS req_is_verified,
  op.id AS own_id, op.full_name AS own_full_name, op.organization_name AS own_organization_name,
  op.avatar_url AS own_avatar_url, op.city AS own_city, op.is_verified AS own_is_verified
`;

const REQUEST_JOINS = `
  FROM requests rq
  JOIN materials mt ON mt.id = rq.material_id
  JOIN categories mc ON mc.id = mt.category_id
  JOIN profiles rp ON rp.id = rq.requester_id
  JOIN profiles op ON op.id = rq.owner_id
`;

/** Aksi yang boleh dilakukan pemanggil pada status saat ini (rekonsiliasi #5). */
function allowedActions(r, viewerId, alreadyReviewed) {
  const actions = [];
  const isOwner = r.owner_id === viewerId;
  const isRequester = r.requester_id === viewerId;
  if (r.status === 'pending') {
    if (isOwner) actions.push('accept', 'reject');
    if (isRequester) actions.push('cancel');
  } else if (r.status === 'accepted') {
    if (isOwner || isRequester) actions.push('cancel');
    if (isRequester) actions.push('confirm');
  } else if (r.status === 'completed') {
    if ((isOwner || isRequester) && !alreadyReviewed) actions.push('review');
  }
  return actions;
}

function reviewToApi(r) {
  return {
    id: r.id,
    request_id: r.request_id,
    material_id: r.material_id ?? null,
    reviewer: {
      id: r.reviewer_id,
      full_name: r.reviewer_full_name,
      account_type: r.reviewer_account_type,
    },
    reviewee_id: r.reviewee_id,
    rating: r.rating,
    comment: r.comment ?? null,
    created_at: iso(r.created_at),
  };
}

function notificationToApi(r) {
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body ?? null,
    link: r.link ?? null,
    is_read: r.is_read,
    created_at: iso(r.created_at),
  };
}

function needToApi(r, matchesCount) {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    category: categoryRef(r),
    quantity: num(r.quantity),
    unit: r.unit,
    city: r.city,
    deadline: r.deadline ? iso(r.deadline).slice(0, 10) : null,
    urgency: r.urgency,
    status: r.status,
    matches_count: matchesCount ?? int(r.matches_count) ?? 0,
    requester: partySummary(r, 'req'),
    created_at: iso(r.created_at),
  };
}

const NEED_COLUMNS = `
  n.id, n.title, n.description, n.quantity, n.unit, n.city, n.deadline,
  n.urgency, n.status, n.created_at,
  c.id AS cat_id, c.name AS cat_name, c.slug AS cat_slug,
  rp.id AS req_id, rp.full_name AS req_full_name, rp.organization_name AS req_organization_name,
  rp.avatar_url AS req_avatar_url, rp.city AS req_city, rp.is_verified AS req_is_verified
`;

const NEED_JOINS = `
  FROM material_needs n
  JOIN categories c ON c.id = n.category_id
  JOIN profiles rp ON rp.id = n.requester_id
`;

module.exports = {
  num,
  int,
  iso,
  profileToApi,
  partySummary,
  categoryToApi,
  categoryRef,
  MATERIAL_COLUMNS,
  MATERIAL_JOINS,
  materialSummary,
  materialDetail,
  materialLocation,
  REQUEST_COLUMNS,
  REQUEST_JOINS,
  requestSummary,
  allowedActions,
  reviewToApi,
  notificationToApi,
  needToApi,
  NEED_COLUMNS,
  NEED_JOINS,
};
