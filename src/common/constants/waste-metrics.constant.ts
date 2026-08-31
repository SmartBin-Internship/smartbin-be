/**
 * Waste Mass Estimation Constants
 *
 * Physical & Municipal Solid Waste (MSW) Benchmarks:
 * - Standard municipal smart bin nominal capacity: 120 Liters
 * - Uncompacted Municipal Solid Waste (MSW) density: ~0.18 kg/L (EPA / World Bank standard range: 0.12 - 0.20 kg/L)
 * - Nominal full bin capacity: 120 Liters * 0.18 kg/L = 21.6 kg
 *
 * Conversion formula:
 * Estimated Mass (kg) = NOMINAL_BIN_CAPACITY_KG * (fill_level_percentage / 100.0)
 */
export const WASTE_ESTIMATION = {
  /** Standard nominal bin volume in liters */
  NOMINAL_BIN_VOLUME_LITERS: 120,

  /** Average uncompacted municipal solid waste density in kg/L */
  WASTE_DENSITY_KG_PER_LITER: 0.18,

  /** Nominal mass capacity of a standard bin at 100% fill (120 L * 0.18 kg/L = 21.6 kg) */
  NOMINAL_BIN_CAPACITY_KG: 21.6,
} as const;
