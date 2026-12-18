import { useId, useState } from 'react';
import { getTextSize, saveTextSize, textSizes, type TextSize } from '../text-size';

export function TextSizeSettings() {
  const id = useId();
  const [size, setSize] = useState(getTextSize);
  const [message, setMessage] = useState('');

  function change(value: TextSize) {
    setSize(value);
    setMessage(saveTextSize(value) ? 'Text size saved on this browser.' : 'Text size applied for this visit.');
  }

  return <section className="dashboard-panel company-editor text-size-settings" aria-labelledby={id}>
    <h2 id={id}>Appearance</h2>
    <label>Text size
      <select value={size} onChange={(event) => change(event.target.value as TextSize)}>
        {textSizes.map(({ value, label }) => <option key={value} value={value}>{label} ({value}%)</option>)}
      </select>
    </label>
    <p className="text-size-preview">Case details · Next hearing <strong>15 January</strong></p>
    <p role="status">{message}</p>
  </section>;
}
