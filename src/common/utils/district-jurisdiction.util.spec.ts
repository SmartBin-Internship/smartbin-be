import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../enums/role.enum';
import {
  toCanonicalDistrictId,
  getCanonicalDistrictVariants,
  buildDistrictWhereClause,
  isMatchingDistrict,
  assertDistrictJurisdiction,
  matchKnownDistrict,
  toCanonicalDistrictName,
  extractDistrictFromLocation,
} from './district-jurisdiction.util';

describe('DistrictJurisdictionUtil', () => {
  describe('toCanonicalDistrictId', () => {
    it('should return null for empty / null / undefined input', () => {
      expect(toCanonicalDistrictId(null)).toBeNull();
      expect(toCanonicalDistrictId(undefined)).toBeNull();
      expect(toCanonicalDistrictId('')).toBeNull();
      expect(toCanonicalDistrictId('   ')).toBeNull();
    });

    it('should lowercase and trim the input', () => {
      expect(toCanonicalDistrictId('  Daun Penh  ')).toBe('daun penh');
      expect(toCanonicalDistrictId('CHAMKAR MON')).toBe('chamkar mon');
    });

    it('should normalize hyphens/underscores to spaces', () => {
      expect(toCanonicalDistrictId('Stueng-Mean-Chey')).toBe(
        'stueng mean chey',
      );
      expect(toCanonicalDistrictId('Sen_Sok')).toBe('sen sok');
    });

    it('should produce distinct IDs for distinct districts', () => {
      const meanChey = toCanonicalDistrictId('Mean Chey');
      const stuengMeanChey = toCanonicalDistrictId('Stueng Mean Chey');
      expect(meanChey).not.toEqual(stuengMeanChey);
    });

    it('should normalize transliteration aliases like Tuol/Toul Kork and BKK', () => {
      expect(toCanonicalDistrictId('Tuol Kork')).toBe('toul kork');
      expect(toCanonicalDistrictId('Khan Tuol Kork')).toBe('toul kork');
      expect(toCanonicalDistrictId('Tuol Kouk')).toBe('toul kork');
      expect(toCanonicalDistrictId('Doun Penh')).toBe('daun penh');
      expect(toCanonicalDistrictId('BKK1')).toBe('boeung keng kang');
      expect(toCanonicalDistrictId('Boeung Keng Kang')).toBe(
        'boeung keng kang',
      );
    });
  });

  describe('matchKnownDistrict', () => {
    it('should match canonical and aliased district names', () => {
      expect(matchKnownDistrict('Daun Penh')).toBe('Daun Penh');
      expect(matchKnownDistrict('Khan Daun Penh')).toBe('Daun Penh');
      expect(matchKnownDistrict('Tuol Kork')).toBe('Toul Kork');
      expect(matchKnownDistrict('tuol kouk')).toBe('Toul Kork');
      expect(matchKnownDistrict('doun penh')).toBe('Daun Penh');
      expect(matchKnownDistrict('BKK1')).toBe('Boeung Keng Kang');
    });

    it('should return null for unknown district / location strings', () => {
      expect(matchKnownDistrict(null)).toBeNull();
      expect(matchKnownDistrict('')).toBeNull();
      expect(matchKnownDistrict('Building A, Rooftop Sector 1')).toBeNull();
      expect(matchKnownDistrict('Riverside Walk')).toBeNull();
    });
  });

  describe('toCanonicalDistrictName', () => {
    it('should return Title Case canonical name for known districts', () => {
      expect(toCanonicalDistrictName('tuol kork')).toBe('Toul Kork');
      expect(toCanonicalDistrictName('Khan Tuol Kork')).toBe('Toul Kork');
      expect(toCanonicalDistrictName('doun penh')).toBe('Daun Penh');
      expect(toCanonicalDistrictName('bkk1')).toBe('Boeung Keng Kang');
    });

    it('should clean prefix for unknown districts', () => {
      expect(toCanonicalDistrictName('Khan Custom Area')).toBe('Custom Area');
      expect(toCanonicalDistrictName('District 1')).toBe('District 1');
    });
  });

  describe('extractDistrictFromLocation', () => {
    it('should extract district from bullet, hyphen, comma, or mention patterns', () => {
      expect(
        extractDistrictFromLocation('Khan Daun Penh • (Embassy of Canada)'),
      ).toBe('Daun Penh');
      expect(extractDistrictFromLocation('Route 01 - Daun Penh')).toBe(
        'Daun Penh',
      );
      expect(
        extractDistrictFromLocation('Central Market, Khan Daun Penh'),
      ).toBe('Daun Penh');
      expect(extractDistrictFromLocation('Building A, Sen Sok')).toBe(
        'Sen Sok',
      );
      expect(extractDistrictFromLocation('Khan Tuol Kork • (Street 528)')).toBe(
        'Toul Kork',
      );
    });

    it('should return null when location does not match a known district', () => {
      expect(extractDistrictFromLocation('  Riverside Walk  ')).toBeNull();
      expect(
        extractDistrictFromLocation('Building A, Rooftop Sector 1'),
      ).toBeNull();
      expect(extractDistrictFromLocation('Headquarters Office')).toBeNull();
    });
  });

  describe('getCanonicalDistrictVariants', () => {
    it('should return empty array for null', () => {
      expect(getCanonicalDistrictVariants(null)).toEqual([]);
    });

    it('should return all alias and prefix variants for Toul Kork', () => {
      const variants = getCanonicalDistrictVariants('Tuol Kork');
      expect(variants).toContain('toul kork');
      expect(variants).toContain('tuol kork');
      expect(variants).toContain('khan toul kork');
      expect(variants).toContain('khan tuol kork');
    });

    it('should return all alias and prefix variants for Daun Penh', () => {
      const variants = getCanonicalDistrictVariants('Daun Penh');
      expect(variants).toContain('daun penh');
      expect(variants).toContain('doun penh');
      expect(variants).toContain('khan daun penh');
      expect(variants).toContain('khan doun penh');
    });

    it('should return all alias and prefix variants for Boeung Keng Kang', () => {
      const variants = getCanonicalDistrictVariants('BKK1');
      expect(variants).toContain('boeung keng kang');
      expect(variants).toContain('bkk');
      expect(variants).toContain('bkk1');
      expect(variants).toContain('khan bkk1');
    });
  });

  describe('buildDistrictWhereClause', () => {
    it('should return null for empty district', () => {
      expect(buildDistrictWhereClause('bin.district', 'dist', null)).toBeNull();
    });

    it('should build correct SQL and params with all variants', () => {
      const result = buildDistrictWhereClause(
        'bin.district',
        'subAdminDist',
        'Daun Penh',
      );
      expect(result).not.toBeNull();
      expect(result!.sql).toBe(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDist)',
      );
      expect(result!.params.subAdminDist).toEqual(
        getCanonicalDistrictVariants('Daun Penh'),
      );
    });
  });

  describe('isMatchingDistrict', () => {
    it('should return false if no user district is specified', () => {
      expect(isMatchingDistrict(null, 'Daun Penh')).toBe(false);
      expect(isMatchingDistrict(undefined, 'Daun Penh')).toBe(false);
      expect(isMatchingDistrict('', 'Daun Penh')).toBe(false);
    });

    it('should return true if asset district matches user district exactly (case-insensitive)', () => {
      expect(isMatchingDistrict('Daun Penh', 'daun penh')).toBe(true);
      expect(isMatchingDistrict('Chamkar Mon', 'CHAMKAR MON')).toBe(true);
    });

    it('should return false when user district is a substring of asset district', () => {
      // This is the critical security fix: "Mean Chey" must NOT match "Stueng Mean Chey"
      expect(isMatchingDistrict('Mean Chey', 'Stueng Mean Chey')).toBe(false);
    });

    it('should return false when asset district is a substring of user district', () => {
      expect(isMatchingDistrict('Stueng Mean Chey', 'Mean Chey')).toBe(false);
    });

    it('should ignore locationName even if it contains the user district', () => {
      // Previously this returned true — now locationName is ignored for authz
      expect(
        isMatchingDistrict(
          'Daun Penh',
          'Chamkar Mon',
          'Some place in Daun Penh area',
        ),
      ).toBe(false);
    });

    it('should return false if asset district is null even with matching locationName', () => {
      expect(
        isMatchingDistrict(
          'Daun Penh',
          null,
          'Daun Penh · Riverside Walkway Sector 4',
        ),
      ).toBe(false);
    });

    it('should return false if neither district nor locationName match', () => {
      expect(
        isMatchingDistrict('Daun Penh', 'Chamkar Mon', 'Independence Monument'),
      ).toBe(false);
      expect(isMatchingDistrict('Daun Penh', null, null)).toBe(false);
    });
  });

  describe('assertDistrictJurisdiction', () => {
    it('should do nothing if user is undefined or super_admin', () => {
      expect(() =>
        assertDistrictJurisdiction(
          undefined,
          'Chamkar Mon',
          undefined,
          'create bin',
        ),
      ).not.toThrow();

      expect(() =>
        assertDistrictJurisdiction(
          {
            userId: 'u1',
            email: 'admin@test.com',
            role: UserRole.SUPER_ADMIN,
            district: 'Daun Penh',
          },
          'Chamkar Mon',
          'Chamkar Mon Sector 1',
          'delete bin',
        ),
      ).not.toThrow();
    });

    it('should allow sub_admin if district matches exactly', () => {
      expect(() =>
        assertDistrictJurisdiction(
          {
            userId: 'sub1',
            email: 'sub@test.com',
            role: UserRole.SUB_ADMIN,
            district: 'Daun Penh',
          },
          'Daun Penh',
          'Daun Penh · Central Market',
          'update bin',
        ),
      ).not.toThrow();
    });

    it('should throw ForbiddenException if sub_admin attempts mutation outside district', () => {
      expect(() =>
        assertDistrictJurisdiction(
          {
            userId: 'sub1',
            email: 'sub@test.com',
            role: UserRole.SUB_ADMIN,
            district: 'Daun Penh',
          },
          'Chamkar Mon',
          'Boeung Keng Kang 1',
          'update bin',
        ),
      ).toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException when sub_admin district is a substring of asset district', () => {
      // Critical security: "Mean Chey" sub-admin cannot modify "Stueng Mean Chey" assets
      expect(() =>
        assertDistrictJurisdiction(
          {
            userId: 'sub1',
            email: 'sub@test.com',
            role: UserRole.SUB_ADMIN,
            district: 'Mean Chey',
          },
          'Stueng Mean Chey',
          null,
          'update bin',
        ),
      ).toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException even if locationName contains user district (locationName ignored)', () => {
      expect(() =>
        assertDistrictJurisdiction(
          {
            userId: 'sub1',
            email: 'sub@test.com',
            role: UserRole.SUB_ADMIN,
            district: 'Daun Penh',
          },
          'Chamkar Mon',
          'Located in Daun Penh area',
          'update bin',
        ),
      ).toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if sub_admin has no district assigned and tries mutating districted asset', () => {
      expect(() =>
        assertDistrictJurisdiction(
          {
            userId: 'sub1',
            email: 'sub@test.com',
            role: UserRole.SUB_ADMIN,
            district: null,
          },
          'Chamkar Mon',
          'Boeung Keng Kang 1',
          'update bin',
        ),
      ).toThrow(ForbiddenException);
    });
  });
});
