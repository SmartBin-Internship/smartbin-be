import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../enums/role.enum';
import { ValidatedUser } from '../types/jwt-payload.type';

export interface RequestUserWithDistrict {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

/**
 * Normalize a free-form district string to a canonical slug-style ID.
 * E.g. "  Daun Penh " -> "daun penh", "Chamkar Mon" -> "chamkar mon"
 *
 * Returns null if the input is empty/nullish.
 */
export function toCanonicalDistrictId(district?: string | null): string | null {
  if (!district || !district.trim()) {
    return null;
  }
  return district
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

/**
 * Return an array of canonical variants for use in SQL `IN` clauses.
 * Currently returns a single canonical ID, but the array form
 * allows future alias expansion without changing call-sites.
 */
export function getCanonicalDistrictVariants(
  district?: string | null,
): string[] {
  const canonical = toCanonicalDistrictId(district);
  if (!canonical) return [];
  return [canonical];
}

/**
 * Build a TypeORM `andWhere` clause that performs exact (canonical) district
 * matching on a column alias like `bin.district` or `gateway.district`.
 *
 * Returns { sql, params } ready to be spread into qb.andWhere(sql, params).
 */
export function buildDistrictWhereClause(
  columnAlias: string,
  paramName: string,
  district?: string | null,
): { sql: string; params: Record<string, string[]> } | null {
  const variants = getCanonicalDistrictVariants(district);
  if (variants.length === 0) return null;
  return {
    sql: `LOWER(TRIM(${columnAlias})) IN (:...${paramName})`,
    params: { [paramName]: variants },
  };
}

/**
 * Check whether an asset's district matches the user's assigned district jurisdiction.
 *
 * Uses canonical exact equality only.  locationName is accepted for backwards
 * compatibility of the function signature but is intentionally ignored —
 * authorization must be based on the explicit `district` column, not free-form text.
 *
 * @deprecated The `assetLocationName` parameter is ignored.  Callers should
 * stop passing it and rely solely on `assetDistrict`.
 */
export function isMatchingDistrict(
  userDistrict?: string | null,
  assetDistrict?: string | null,

  _assetLocationName?: string | null,
): boolean {
  const userCanonical = toCanonicalDistrictId(userDistrict);
  if (!userCanonical) {
    return false;
  }
  const assetCanonical = toCanonicalDistrictId(assetDistrict);
  if (!assetCanonical) {
    return false;
  }
  return userCanonical === assetCanonical;
}

/**
 * Assert that a Sub-Administrator has write/mutate jurisdiction over an asset.
 * Super Admins bypass this check.
 * Sub-Admins are strictly rejected with 403 Forbidden if the asset is outside their designated district.
 *
 * @deprecated The `assetLocationName` parameter is ignored.  Callers should
 * stop passing it and rely solely on `assetDistrict`.
 */
export function assertDistrictJurisdiction(
  user?: RequestUserWithDistrict | ValidatedUser | null,
  assetDistrict?: string | null,
  assetLocationName?: string | null,
  action = 'modify asset',
): void {
  if (!user || user.role === UserRole.SUPER_ADMIN) {
    return;
  }

  if (user.role === UserRole.SUB_ADMIN) {
    const userDistrict = user.district?.trim();
    if (!userDistrict) {
      throw new ForbiddenException(
        'Sub-Administrator does not have an assigned district jurisdiction',
      );
    }

    if (!isMatchingDistrict(userDistrict, assetDistrict, assetLocationName)) {
      throw new ForbiddenException(
        `Forbidden: You do not have permission to ${action} outside your designated district (${userDistrict})`,
      );
    }
  }
}
