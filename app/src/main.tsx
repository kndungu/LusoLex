import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import './style.css';
import './redesign.css';
import './celebration.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
