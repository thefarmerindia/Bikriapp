import type { StoredItem } from '../state/store';

/**
 * Seed catalogue — the shop's starting stock list, editable from Manage → Items
 * once the app is running. Items live in state, not in this file.
 *
 * Rates are the CURRENT slabs, 5% and 18%, following GST 2.0. The prototype's seed
 * data still carries 12% and 28%, abolished on 22 September 2025 — precisely why
 * rates belong in a time-versioned table and never a hardcoded column
 * (docs/RESEARCH/005).
 *
 * Costs are set so every price, retail AND wholesale, is profitable once GST has
 * been taken out. An earlier version compared cost against the tax-inclusive shelf
 * price, which made 18% items look healthy while selling below cost.
 */
const mk = (
  id: string, sku: string, barcode: string, name: string, category: string, hsn: string,
  ratePct: number, cost: number, retail: number, wholesale: number | null, minQty: number | null,
  unit = 'PCS',
): StoredItem => ({
  id, sku, unit, barcode, name, category, hsn,
  rateBp: ratePct * 100,
  costPaise: String(cost),
  retailPaise: String(retail),
  wholesalePaise: wholesale === null ? null : String(wholesale),
  wholesaleMinQty: minQty,
  askAtBilling: false,
  active: true,
  imageKey: null,
});

/**
 * Seed labels only. The live lists are `settings.lists` and are edited by the shop
 * under Manage → Lists; nothing should import these at runtime.
 */
export const CATEGORIES = ['Grocery', 'Dairy', 'Personal care', 'Household', 'Snacks'] as const;

export const SEED_ITEMS: readonly StoredItem[] = [
  //  id     sku        barcode          name                            category         hsn   gst%   cost  retail  w'sale minQty
  mk('i1',  'ATT-5K',  '8901234000018', 'Aashirvaad Atta 5kg',          'Grocery',       '1101',  5, 21700, 28500, 26800, 5),
  mk('i2',  'SLT-1K',  '8901234000025', 'Tata Salt 1kg',                'Grocery',       '2501',  5,  2150,  2800,  null, null),
  mk('i3',  'BTR-500', '8901234000032', 'Amul Butter 500g',             'Dairy',         '0405',  5, 22000, 28500,  null, null),
  mk('i4',  'CLG-200', '8901234000049', 'Colgate Strong Teeth 200g',    'Personal care', '3306', 18,  7800, 11500, 10400, 6),
  mk('i5',  'SRF-1K',  '8901234000056', 'Surf Excel Easy Wash 1kg',     'Household',     '3402', 18, 14500, 21500, 19500, 6),
  mk('i6',  'OIL-1L',  '8901234000063', 'Fortune Sunflower Oil 1L',     'Grocery',       '1512',  5, 13600, 17800, 16500, 6),
  mk('i7',  'MAG-12',  '8901234000070', 'Maggi Noodles 12-pack',        'Snacks',        '1902', 18, 11400, 16800, 15200, 3),
  mk('i8',  'TEA-500', '8901234000087', 'Red Label Tea 500g',           'Grocery',       '0902',  5, 21000, 27500, 25800, 4),
  mk('i9',  'BSC-300', '8901234000094', 'Parle-G Biscuits 300g',        'Snacks',        '1905',  5,  2700,  3500,  null, null),
  mk('i10', 'SHP-340', '8901234000100', 'Clinic Plus Shampoo 340ml',    'Personal care', '3305', 18, 16900, 24900, 22500, 4),
  mk('i11', 'RIC-5K',  '8901234000117', 'India Gate Basmati Rice 5kg',  'Grocery',       '1006',  5, 49000, 64500, 60000, 3),
  mk('i12', 'DAL-1K',  '8901234000124', 'Toor Dal 1kg',                 'Grocery',       '0713',  5, 12600, 16500,  null, null),
];
