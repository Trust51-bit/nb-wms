const QTY_DECIMALS = 1000;

/** Half a thousandth: quantities closer than this are considered equal. */
export const QTY_TOLERANCE = 0.0005;

/** Rounds a quantity to 3 decimals, removing floating point noise. */
export function roundQty(n: number): number {
  return Math.round((n + Number.EPSILON) * QTY_DECIMALS) / QTY_DECIMALS;
}
