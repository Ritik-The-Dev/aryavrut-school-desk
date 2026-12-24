const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Format integer paise as Indian rupees, e.g. 1234500 -> "₹12,345". */
export function formatInr(paise: number): string {
  return inr.format(paise / 100);
}

/** Compact whole-rupee formatting for CSV and inputs. */
export function paiseToRupees(paise: number): number {
  return Math.round(paise) / 100;
}

export function rupeesToPaise(value: string | number): number | null {
  const text = String(value).trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
}

export function formatRupeesPlain(paise: number): string {
  const rupees = paiseToRupees(paise);
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(rupees);
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function underThousand(value: number): string {
  if (value === 0) return '';
  if (value < 20) return ONES[value];
  if (value < 100) {
    const ten = Math.floor(value / 10);
    const rest = value % 10;
    return `${TENS[ten]}${rest ? ` ${ONES[rest]}` : ''}`;
  }
  const hundred = Math.floor(value / 100);
  const rest = value % 100;
  return `${ONES[hundred]} hundred${rest ? ` ${underThousand(rest)}` : ''}`;
}

/** Indian-numbering amount in words, e.g. 1200000 paise -> "Twelve thousand rupees only". */
export function amountInWords(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const remainder = paise % 100;
  if (rupees === 0 && remainder === 0) return 'Zero rupees only';
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10_000_000);
  const lakh = Math.floor((rupees % 10_000_000) / 100_000);
  const thousand = Math.floor((rupees % 100_000) / 1_000);
  const rest = rupees % 1_000;
  if (crore) parts.push(`${underThousand(crore)} crore`);
  if (lakh) parts.push(`${underThousand(lakh)} lakh`);
  if (thousand) parts.push(`${underThousand(thousand)} thousand`);
  if (rest) parts.push(underThousand(rest));
  let words = parts.join(' ');
  if (rupees > 0) words = `${words} rupee${rupees === 1 ? '' : 's'}`;
  if (remainder > 0) {
    words = `${words}${words ? ' and ' : ''}${underThousand(remainder)} paise`;
  }
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} only`;
}
