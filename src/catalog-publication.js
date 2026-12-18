function normalizedNow(now) {
  const parsed = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError("now 必须是有效的日期或时间戳");
  }
  return parsed.toISOString();
}

function hasPositiveLegacySortOrder(product) {
  const sortOrder = Number(product?.sortOrder);
  return Number.isFinite(sortOrder) && sortOrder > 0;
}

function timestampOrNull(value) {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * Adds publication-history fields to legacy catalogue rows.
 *
 * A positive legacy sortOrder is treated as evidence that a hidden product was
 * previously present in the storefront. The supplied `now` is a migration
 * baseline, not an attempt to reconstruct an unknown historical timestamp.
 */
export function migratePublicationHistory(product, now) {
  if (!product || typeof product !== "object" || Array.isArray(product)) {
    throw new TypeError("product 必须是商品对象");
  }

  const migratedAt = normalizedNow(now);
  const published = product.published === true;
  const inferredFromLegacySort = !published && hasPositiveLegacySortOrder(product);
  const everPublished = product.everPublished === true || published || inferredFromLegacySort;

  const migrated = {
    ...product,
    published,
    everPublished,
    firstPublishedAt: timestampOrNull(product.firstPublishedAt),
    lastPublishedAt: timestampOrNull(product.lastPublishedAt),
    lastUnpublishedAt: timestampOrNull(product.lastUnpublishedAt)
  };

  if (!everPublished) return migrated;

  migrated.firstPublishedAt = migrated.firstPublishedAt
    || migrated.lastPublishedAt
    || migratedAt;
  migrated.lastPublishedAt = migrated.lastPublishedAt
    || migrated.firstPublishedAt;

  if (!published && inferredFromLegacySort && !migrated.lastUnpublishedAt) {
    migrated.lastUnpublishedAt = migratedAt;
  }

  return migrated;
}

/**
 * Applies a storefront publication transition without mutating `product`.
 * Repeating the current state is idempotent and does not rewrite timestamps.
 */
export function applyPublicationTransition(product, nextPublished, now) {
  if (typeof nextPublished !== "boolean") {
    throw new TypeError("nextPublished 必须是布尔值");
  }

  const transitionedAt = normalizedNow(now);
  const previousPublished = product?.published === true;
  const migrated = migratePublicationHistory(product, transitionedAt);

  if (previousPublished === nextPublished) return migrated;

  if (nextPublished) {
    return {
      ...migrated,
      published: true,
      everPublished: true,
      firstPublishedAt: migrated.firstPublishedAt || transitionedAt,
      lastPublishedAt: transitionedAt
    };
  }

  return {
    ...migrated,
    published: false,
    everPublished: true,
    firstPublishedAt: migrated.firstPublishedAt || transitionedAt,
    lastPublishedAt: migrated.lastPublishedAt || transitionedAt,
    lastUnpublishedAt: transitionedAt
  };
}

export function isHistoricalPublishedProduct(product) {
  return product?.published !== true && product?.everPublished === true;
}

/**
 * ReloadN currently returns its whole catalogue in one response with no
 * pagination fields, so listAllSupplierProducts() can never mark it
 * "complete". Treat such a listing as trustworthy only when it is a single
 * page per queried type, carries no pagination hints at all, and is clearly
 * below any plausible page-size cap (a silently truncated page would sit at
 * exactly the cap, typically 100 rows).
 */
export function isUnpaginatedFullListing(response, { itemCount, sameQueryScope, maxItems = 100 } = {}) {
  if (!response || response.complete || !sameQueryScope) return false;
  const types = Array.isArray(response.types) ? response.types : [];
  const pagination = Array.isArray(response.pagination) ? response.pagination : [];
  if (!types.length || response.pages !== types.length || pagination.length !== types.length) return false;
  if (!pagination.every((entry) => entry.expectedTotal === null && (entry.strategies || []).length === 0)) return false;
  const count = Number(itemCount);
  return Number.isFinite(count) && count > 0 && count < maxItems;
}

/**
 * Decide what a sync does with a stored product that the supplier did not
 * return this time.
 *  - "retire":    the catalogue is provably complete (existing behaviour).
 *  - "unpublish": still on sale, the listing is a trustworthy unpaginated one,
 *                 and the SKU has been missing for at least missingForMs.
 *  - "keep":      anything else (it will be reported, not changed).
 */
export function missingProductAction(product, { canRetireMissing, unpaginatedFullListing, now, missingForMs }) {
  if (canRetireMissing) return "retire";
  if (!product?.published || !unpaginatedFullListing) return "keep";
  const lastSeen = Date.parse(product.lastSeenAt || product.firstSeenAt || "");
  const nowMs = Date.parse(normalizedNowForMissing(now));
  if (!Number.isFinite(lastSeen) || !Number.isFinite(nowMs)) return "keep";
  return nowMs - lastSeen >= missingForMs ? "unpublish" : "keep";
}

function normalizedNowForMissing(now) {
  return now instanceof Date ? now.toISOString() : String(now || new Date().toISOString());
}
