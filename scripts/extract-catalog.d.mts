export function extractCatalog(appJs: string): {
  packageExtras: Record<string, number>;
  deliveryFees: Record<string, number>;
  products: { id: string; name: string; price: number; options: string[]; choicePrices?: Record<string, number> }[];
};
