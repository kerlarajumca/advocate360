export const textSizes = [
  { value: '100', label: 'Standard' },
  { value: '115', label: 'Comfortable' },
  { value: '130', label: 'Large' },
  { value: '150', label: 'Extra large' },
] as const;

export type TextSize = typeof textSizes[number]['value'];
const preferenceKey = 'advocate360.text-size';

export function getTextSize(): TextSize {
  try {
    const saved = localStorage.getItem(preferenceKey);
    return textSizes.find(({ value }) => value === saved)?.value ?? '100';
  } catch {
    return '100';
  }
}

export function applyTextSize(size: TextSize) {
  document.documentElement.style.setProperty('--app-text-scale', String(Number(size) / 100));
}

export function saveTextSize(size: TextSize) {
  applyTextSize(size);
  try {
    localStorage.setItem(preferenceKey, size);
  } catch {
    return false;
  }
  return true;
}
