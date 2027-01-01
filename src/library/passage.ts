import { Metadata } from "../models/types";

/** One searchable entry of the library. */
export interface Passage {
  /** Stable across rebuilds, such as "quran-7-11" or "bukhari-1". */
  id: string;
  type: Metadata["type"];
  /** What the reader sees, such as "Sunan Abi Dawud 11 (Hasan, Al-Albani)". */
  citation: string;
  /** Shown to the reader and given to the model, exactly as published. */
  text: string;
  arabic: string;
  url: string;
  /** What is searched: names the surah or chapter and leaves the Arabic out. */
  searchText: string;
  /** Verses a Quran or tafsir passage covers, such as ["7:11", "7:12"]. */
  verses: string[];
}

export function toMetadata(passage: Passage): Metadata {
  return {
    id: 0,
    text: passage.text,
    source: passage.citation,
    type: passage.type,
    citation: passage.citation,
    url: passage.url,
    arabic: passage.arabic,
  };
}
