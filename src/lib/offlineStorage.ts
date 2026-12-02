import { ResearchFolder, SavedArticleRecord } from '../types';

const SAVED_ARTICLES_KEY = 'prosmack_offline_saved_articles_v1';
const FOLDERS_KEY = 'prosmack_offline_research_folders_v1';

export function persistOfflineNewsCache(
  folders: ResearchFolder[],
  savedArticles: SavedArticleRecord[]
): void {
  try {
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders));
    localStorage.setItem(SAVED_ARTICLES_KEY, JSON.stringify(savedArticles));
  } catch {
    // Storage quota unavailable
  }
}

export function loadOfflineNewsCache(): {
  folders: ResearchFolder[];
  savedArticles: SavedArticleRecord[];
} {
  try {
    const foldersRaw = localStorage.getItem(FOLDERS_KEY);
    const savedRaw = localStorage.getItem(SAVED_ARTICLES_KEY);
    return {
      folders: foldersRaw ? (JSON.parse(foldersRaw) as ResearchFolder[]) : [],
      savedArticles: savedRaw ? (JSON.parse(savedRaw) as SavedArticleRecord[]) : [],
    };
  } catch {
    return { folders: [], savedArticles: [] };
  }
}
