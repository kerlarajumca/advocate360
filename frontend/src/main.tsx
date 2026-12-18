import { createRoot } from 'react-dom/client';
import { LoginPage } from './views/LoginPage';
import { applyTextSize, getTextSize } from './text-size';
import { nativeClient } from './api/client';
applyTextSize(getTextSize());
if (nativeClient) document.documentElement.classList.add('native-client');
createRoot(document.getElementById('app')!).render(<LoginPage />);
