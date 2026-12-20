import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { UpdateNotice } from './update-notice';
import { App } from './app';
import './style.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /><UpdateNotice /></StrictMode>);
