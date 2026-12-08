/**
 * Pages laid out like the real seller files, with invented people.
 *
 * Every coordinate below was taken from an actual Meesho / Flipkart / Amazon
 * document (22 September 2026). The real files carry customers' names and
 * addresses and are not in this repository; if a marketplace changes its
 * layout, these fixtures are what gets updated beside the format.
 *
 * One thing they cannot copy: the rupee sign. This writer emits Latin-1 with a
 * standard font, and ₹ is not in it, so amounts here carry whatever that byte
 * renders as. The formats never match on the currency mark itself — which is
 * right anyway, since sellers print ₹, "Rs." and nothing at all.
 */
import type { Piece } from './pdfBytes';

export interface Order {
  readonly sku: string;
  readonly qty: number;
  readonly orderId: string;
  /** As printed on the page. */
  readonly orderDate: string;
  readonly total: string;
  readonly cod?: boolean;
}

/** Meesho: a shipping label, then the tax invoice, one order to a page. */
export function meeshoPage(o: Order): Piece[] {
  return [
    { x: 19, y: 30, text: 'Customer Address' },
    { x: 261, y: 30, text: o.cod ? 'COD: Check the payable amount on the app' : 'Prepaid: Do not collect cash' },
    { x: 19, y: 47, text: 'A Customer' },
    { x: 19, y: 97, text: 'Kolkata, West Bengal, 743127' },
    { x: 19, y: 124, text: 'If undelivered, return to:' },
    { x: 19, y: 140, text: 'TheFarmerIndia' },
    { x: 20, y: 306, text: 'Product Details' },
    { x: 19, y: 325, text: 'SKU' }, { x: 203, y: 325, text: 'Size' }, { x: 298, y: 325, text: 'Qty' },
    { x: 345, y: 325, text: 'Color' }, { x: 439, y: 325, text: 'Order No.' },
    { x: 19, y: 341, text: o.sku }, { x: 203, y: 341, text: 'Free Size' }, { x: 298, y: 341, text: String(o.qty) },
    { x: 345, y: 341, text: 'Multicolor' }, { x: 439, y: 341, text: `${o.orderId}_1` },
    { x: 266, y: 361, text: 'TAX INVOICE' }, { x: 495, y: 361, text: 'Original For Recipient' },
    { x: 18, y: 381, text: 'BILL TO / SHIP TO' },
    { x: 228, y: 381, text: 'Sold by : BANBHAR FARMTECH PRIVATE LIMITED' },
    { x: 228, y: 422, text: 'Purchase Order No.' }, { x: 355, y: 422, text: 'Invoice No.' },
    { x: 441, y: 422, text: 'Order Date' }, { x: 508, y: 422, text: 'Invoice Date' },
    { x: 228, y: 434, text: o.orderId }, { x: 355, y: 434, text: '4grau2711263' },
    { x: 441, y: 434, text: o.orderDate }, { x: 508, y: 434, text: '22.09.2026' },
    { x: 19, y: 457, text: 'Description' }, { x: 132, y: 457, text: 'HSN' }, { x: 177, y: 457, text: 'Qty' },
    { x: 199, y: 457, text: 'Gross Amount' }, { x: 267, y: 457, text: 'Discount' },
    { x: 334, y: 457, text: 'Taxable Value' }, { x: 447, y: 457, text: 'Taxes' }, { x: 537, y: 457, text: 'Total' },
    { x: 19, y: 475, text: 'TheFarmer Garden tool set' },
    { x: 132, y: 493, text: '820190' }, { x: 177, y: 493, text: String(o.qty) },
    { x: 199, y: 493, text: `Rs.${o.total}` }, { x: 267, y: 493, text: 'Rs.22.00' },
    { x: 334, y: 493, text: `Rs.${o.total}` }, { x: 537, y: 493, text: `Rs.${o.total}` },
    { x: 19, y: 561, text: 'Total' }, { x: 447, y: 561, text: 'Rs.0.00' }, { x: 537, y: 561, text: `Rs.${o.total}` },
  ];
}

/** Flipkart: label and invoice on one page; the item row starts with a serial number. */
export function flipkartPage(o: Order): Piece[] {
  return [
    { x: 193, y: 38, text: 'STD' }, { x: 216, y: 38, text: `Delhivery E2E ${o.cod ? 'COD' : 'Prepaid'}` },
    { x: 216, y: 50, text: o.orderId }, { x: 314, y: 50, text: o.cod ? 'COD' : 'Prepaid' },
    { x: 264, y: 188, text: 'Shipping/Customer address:' },
    { x: 264, y: 197, text: 'Name: A Customer,' },
    { x: 193, y: 253, text: 'Sold By:' }, { x: 214, y: 253, text: 'BANBHAR FARMTECH PRIVATE LIMITED,' },
    { x: 258, y: 285, text: 'SKU ID | Description' }, { x: 389, y: 285, text: 'QTY' },
    { x: 192, y: 294, text: '1' }, { x: 198, y: 294, text: o.sku },
    { x: 235, y: 294, text: '| THEFARMER 6 Teeth Hand Cultivator / Rake' }, { x: 389, y: 294, text: String(o.qty) },
    { x: 52, y: 400, text: 'Tax Invoice' }, { x: 114, y: 400, text: 'Order Id:' },
    { x: 228, y: 400, text: 'Invoice No:' }, { x: 330, y: 400, text: 'GSTIN: 09AANCB9440R1ZP' },
    { x: 114, y: 410, text: o.orderId }, { x: 228, y: 410, text: 'NUAN7QU270000050' },
    { x: 114, y: 420, text: 'Order Date:' }, { x: 152, y: 420, text: `${o.orderDate}, 03:46 PM` },
    { x: 228, y: 420, text: 'Invoice Date:' }, { x: 269, y: 420, text: `${o.orderDate}, 03:47` },
    { x: 100, y: 552, text: 'Product' }, { x: 203, y: 552, text: 'Description' }, { x: 277, y: 552, text: 'Qty' },
    { x: 516, y: 552, text: 'Total' },
    { x: 55, y: 575, text: 'THEFARMER 6 Teeth Hand Cultivator' }, { x: 130, y: 575, text: `| ${o.sku}` },
    { x: 281, y: 575, text: String(o.qty) }, { x: 515, y: 575, text: o.total },
    { x: 474, y: 607, text: `TOTAL PRICE: ${o.total}` },
    { x: 55, y: 611, text: `TOTAL QTY: ${o.qty}` }, { x: 486, y: 611, text: 'All values are in INR' },
  ];
}

/** Amazon: a tax invoice; the item row carries the ASIN and the seller SKU. */
export function amazonPage(o: Order & { readonly unitPrice: string; readonly tax: string }): Piece[] {
  return [
    { x: 310, y: 28, text: 'Tax Invoice/Bill of Supply/Cash Memo' },
    { x: 420, y: 44, text: '(Triplicate for Supplier)' },
    { x: 43, y: 112, text: 'Sold By :' }, { x: 463, y: 112, text: 'Billing Address :' },
    { x: 43, y: 125, text: 'BANBHAR FARMTECH PRIVATE LIMITED' }, { x: 511, y: 125, text: 'A Customer' },
    { x: 43, y: 339, text: 'Order Number:' }, { x: 123, y: 339, text: o.orderId },
    { x: 427, y: 339, text: 'Invoice Number :' }, { x: 519, y: 339, text: 'IN-986' },
    { x: 43, y: 354, text: 'Order Date:' }, { x: 105, y: 354, text: o.orderDate },
    { x: 423, y: 369, text: 'Invoice Date :' }, { x: 496, y: 369, text: o.orderDate },
    { x: 44, y: 396, text: 'Sl.' }, { x: 344, y: 396, text: 'Unit' }, { x: 397, y: 396, text: 'Net' },
    { x: 434, y: 396, text: 'Tax' }, { x: 515, y: 396, text: 'Total' },
    { x: 60, y: 402, text: 'Description' }, { x: 380, y: 402, text: 'Qty' },
    { x: 44, y: 407, text: 'No' }, { x: 344, y: 407, text: 'Price' }, { x: 515, y: 407, text: 'Amount' },
    { x: 48, y: 422, text: '1' }, { x: 60, y: 422, text: 'THEFARMER Garden Shears, Roll Cut Pruning Secateur' },
    { x: 60, y: 430, text: `Gardening with Orange Handles | B0G6V52PD9 ( ${o.sku} )` },
    { x: 344, y: 430, text: `₹${o.unitPrice}` }, { x: 386, y: 430, text: String(o.qty) },
    { x: 397, y: 430, text: `₹${o.unitPrice} 5%` }, { x: 455, y: 430, text: 'IGST' },
    { x: 482, y: 430, text: `₹${o.tax} ₹${o.total}` },
    { x: 60, y: 441, text: 'HSN:82013000' },
    { x: 44, y: 456, text: 'TOTAL:' }, { x: 483, y: 456, text: `₹${o.tax} ₹${o.total}` },
    { x: 43, y: 473, text: 'Amount in Words:' },
  ];
}

/**
 * A real Meesho page where the customer's address wraps: one extra line lands
 * BETWEEN the "Purchase Order No." labels and their values.
 */
export function meeshoPageWithWrappedAddress(o: Order): Piece[] {
  return [
    ...meeshoPage(o),
    { x: 18, y: 435, text: 'from Hotel V Grand, Madurai, Tamil Nadu, 625007' },
  ];
}

/**
 * A real Amazon page where the product name wraps so far that "B0H2N7CLQ3 ("
 * and "TF-GTK-067 )" end up on different lines — with the amounts between them.
 */
export function amazonPageWithSplitSku(o: Order & { readonly unitPrice: string; readonly tax: string }): Piece[] {
  return [
    ...amazonPage(o).filter((piece) => !piece.text.includes('( ')),
    { x: 60, y: 430, text: 'Soil Loosening, Weeding, Lawn & Yard Cleaning | B0H2N7CLQ3 (' },
    { x: 60, y: 437, text: `${o.sku} )` },
  ];
}
