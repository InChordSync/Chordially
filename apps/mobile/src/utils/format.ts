import { formatDistance, format, parseISO } from 'date-fns';
import { ru } from 'date-fns/locale';

/**
 * Format a Date number of days ago in human-readable format
 * e.g. "2 days ago", "an hour ago", " yesterday"
 */
export function formatRelativeDate(date: Date | string | null): string {
  if (!date) return '--';
  const parsed = typeof date === 'string' ? parseISO(date) : date;
  return formatDistance(parsed, new Date(), { locale: ru, addSuffix: true });
}

/**
 * Format a number with Indian number system (lakhs/crores) or standard format
 * e.g. "1.2K", "1,23,45,678", "1.2M"
 */
export function formatNumber(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '--';
  if (value >= 10000000) {
    // Crores
    return ((value / 10000000).toFixed(1) + 'M').replace(/\.0$/, '');
  }
  if (value >= 100000) {
    // Lakhs
    return ((value / 100000).toFixed(1) + 'L').replace(/\.0$/, '');
  }
  if (value >= 1000) {
    // K
    return ((value / 1000).toFixed(1) + 'K').replace(/\.0$/, '');
  }
  return value.toLocaleString();
}

/**
 * Format a date to a consistent string format
 * e.g. "Jan 20, 2024", "Feb 3, 2024"
 */
export function formatDateShort(date: Date | string | null): string {
  if (!date) return '--';
  const parsed = typeof date === 'string' ? parseISO(date) : date;
  return format(parsed, 'MMM d, yyyy');
}

/**
 * Format a currency value
 * e.g. "₹1,23,456", "$1,234.56"
 */
export function formatCurrency(value: number | null | undefined, currency: string = 'INR'): string {
  if (value == null || Number.isNaN(value)) return '--';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * Format a percentage value
 * e.g. "45%", "0.5%"
 */
export function formatPercentage(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '--';
  return `${Number(value).toFixed(1)}%`.replace(/\.0%$/, '%');
}
