import { createContext, useContext } from 'react';
import { db } from './db';

export const StudyDatabaseContext = createContext(db);
export function useStudyDatabase() { return useContext(StudyDatabaseContext); }
