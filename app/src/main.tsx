import { emailReturn, EmailReturn } from './email-access';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import './style.css';
import './redesign.css';
import './celebration.css';
import './practice-redesign.css';

const result = emailReturn();
createRoot(document.getElementById('root')!).render(<StrictMode>{result ? <EmailReturn result={result}/> : <App />}</StrictMode>);
