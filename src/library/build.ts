import axios from "axios";
import { DuaEntry, SeerahEntry } from "../models/types";
import { TafsirDocument } from "../models/tafsir.types";
import { Passage } from "./passage";

const HADITH_URL = "https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions";
const HADEETHENC_URL = "https://hadeethenc.com/api/v1";
const QURAN_URL = "https://quranenc.com/api/v1/translation/sura/english_saheeh";

export interface Verse {
  surah: number;
  ayah: number;
  arabic: string;
  translation: string;
  footnotes: string;
}

interface HadithRecord {
  hadithnumber: number;
  arabicnumber?: number;
  text: string;
  grades: { name: string; grade: string }[];
  reference: { book: number; hadith: number };
}

interface HadithEdition {
  metadata: { name: string; sections: Record<string, string> };
  hadiths: HadithRecord[];
}

const COLLECTIONS = [
  { id: "bukhari", name: "Sahih al-Bukhari", grader: null },
  { id: "muslim", name: "Sahih Muslim", grader: null },
  { id: "abudawud", name: "Sunan Abi Dawud", grader: "Al-Albani" },
  { id: "tirmidhi", name: "Jami` at-Tirmidhi", grader: "Al-Albani" },
  { id: "nasai", name: "Sunan an-Nasa'i", grader: "Al-Albani" },
  { id: "ibnmajah", name: "Sunan Ibn Majah", grader: "Al-Albani" },
  { id: "malik", name: "Muwatta Malik", grader: "Salim al-Hilali" },
];

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

const tidy = (text: string): string =>
  text.replace(ARABIC, " ").replace(/\s+/g, " ").trim();

/* ---------- Quran ---------- */

export async function fetchVerses(): Promise<Verse[]> {
  const verses: Verse[] = [];
  const surahs = Array.from({ length: 114 }, (_, i) => i + 1);
  for (let i = 0; i < surahs.length; i += 6) {
    const pages = await Promise.all(
      surahs.slice(i, i + 6).map((s) => axios.get(`${QURAN_URL}/${s}`, { timeout: 30000 }))
    );
    for (const page of pages) {
      for (const row of page.data.result) {
        verses.push({
          surah: Number(row.sura),
          ayah: Number(row.aya),
          arabic: row.arabic_text,
          translation: row.translation,
          footnotes: row.footnotes || "",
        });
      }
    }
  }
  if (verses.length !== 6236) {
    throw new Error(`Expected 6236 verses but received ${verses.length}.`);
  }
  return verses;
}

const GROUP_CHARS = 700;
const GROUP_MAX = 8;

/** Overlapping groups of neighbouring verses, so each is searched in context. */
export function buildQuran(verses: Verse[], surahNames: Map<number, string>): Passage[] {
  const passages: Passage[] = [];
  for (let s = 1; s <= 114; s++) {
    const surah = verses.filter((v) => v.surah === s).sort((a, b) => a.ayah - b.ayah);
    let start = 0;
    while (start < surah.length) {
      let end = start;
      let length = 0;
      while (
        end < surah.length &&
        end - start < GROUP_MAX &&
        (length < GROUP_CHARS || end - start < 2)
      ) {
        length += surah[end].translation.length;
        end += 1;
      }
      const group = surah.slice(start, end);
      const first = group[0].ayah;
      const last = group[group.length - 1].ayah;
      const range = first === last ? `${first}` : `${first}-${last}`;
      const name = surahNames.get(s) || `Surah ${s}`;
      const footnotes = group.map((v) => v.footnotes).filter(Boolean).join("\n");
      passages.push({
        id: `quran-${s}-${first}`,
        type: "quran",
        citation: `Quran ${name} ${s}:${range}`,
        text:
          group.map((v) => `(${v.ayah}) ${v.translation}`).join("\n") +
          (footnotes ? `\n\n${footnotes}` : ""),
        arabic: group.map((v) => `${v.arabic} (${v.ayah})`).join(" "),
        url: `https://quran.com/${s}/${range}`,
        searchText: `Quran, ${name}. ${group.map((v) => v.translation.replace(/\[\d+\]/g, "")).join(" ")}`,
        verses: group.map((v) => `${s}:${v.ayah}`),
      });
      if (end >= surah.length) break;
      // Overlap by about a third, so no story is always cut at the same verse.
      start = Math.max(start + 1, end - Math.max(1, Math.floor(group.length / 3)));
    }
  }
  return passages;
}

/* ---------- Tafsir ---------- */

const CHUNK_CHARS = 1500;

function splitText(text: string): string[] {
  // Long lines are cut between sentences.
  const pieces = text
    .split("\n")
    .flatMap((line) =>
      line.length <= CHUNK_CHARS ? [line] : line.match(/[^.!?]+[.!?]*\s*|[.!?]+/g) || [line]
    );
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current && current.length + piece.length > CHUNK_CHARS) {
      chunks.push(current.trim());
      current = "";
    }
    current += (current && !/\s$/.test(current) ? "\n" : "") + piece;
  }
  // A short ending reads better with the part before it.
  if (current.trim()) {
    if (chunks.length > 0 && current.length < 200) chunks[chunks.length - 1] += `\n${current.trim()}`;
    else chunks.push(current.trim());
  }
  return chunks;
}

export function buildTafsir(docs: TafsirDocument[], surahNames: Map<number, string>): Passage[] {
  // The same section is stored once for every verse it covers.
  const sections = new Map<string, string[]>();
  for (const doc of docs) {
    const verse = doc.source.split("Surah ")[1];
    sections.set(doc.text, [...(sections.get(doc.text) || []), verse]);
  }

  const passages: Passage[] = [];
  for (const [text, verses] of sections) {
    const [surah, first] = verses[0].split(":").map(Number);
    const last = Number(verses[verses.length - 1].split(":")[1]);
    const range = first === last ? `${first}` : `${first}-${last}`;
    const name = surahNames.get(surah) || `Surah ${surah}`;
    splitText(text).forEach((chunk, i) => {
      const words = tidy(chunk);
      if (words.length < 40) return;
      passages.push({
        id: `ibnkathir-${surah}-${first}-${i + 1}`,
        type: "tafsir",
        citation: `Tafsir Ibn Kathir on ${name} ${surah}:${range}`,
        text: chunk,
        arabic: "",
        url: `https://quran.com/${surah}:${first}/tafsirs/en-tafisr-ibn-kathir`,
        searchText: `Tafsir Ibn Kathir on Quran ${name}. ${words}`,
        verses,
      });
    });
  }
  return passages;
}

/* ---------- Hadith ---------- */

const WEAK = /da.?if|mawdu|munkar|shadh|batil|malool|very/i;
const SOUND = /sahih|hasan|agreed|mutawatir/i;
const isSound = (grade: string): boolean => SOUND.test(grade) && !WEAK.test(grade);

/**
 * Returns the grade to show, or null when the hadith should not be used. The
 * main grader must call it sahih or hasan, and at least half of all the graders
 * listed must agree.
 */
export function usableGrade(grades: HadithRecord["grades"], grader: string): string | null {
  const given = grades.filter((g) => g.grade && g.grade !== "-");
  const main = given.find((g) => g.name === grader) || given.find((g) => isSound(g.grade));
  if (!main || !isSound(main.grade)) return null;
  if (given.filter((g) => isSound(g.grade)).length * 2 < given.length) return null;
  return `${main.grade}, ${main.name}`;
}

/** Sahih Muslim is cited as "8a": 8.01 in the data means the first part of 8. */
function publishedNumber(collection: string, hadith: HadithRecord): string | null {
  if (collection !== "muslim") return String(hadith.hadithnumber);
  if (!hadith.arabicnumber) return null;
  const whole = Math.floor(hadith.arabicnumber);
  const part = Math.round((hadith.arabicnumber - whole) * 100);
  if (part === 0) return String(whole);
  return part <= 26 ? `${whole}${String.fromCharCode(96 + part)}` : String(whole);
}

/** Entries that only say another chain reports the same words. */
const isStub = (text: string): boolean =>
  text.length < 40 ||
  (text.length < 250 &&
    /(same|this|similar|like|above|another|different).{0,60}(chain|hadith|tradition|narrat|transmit)/i.test(text) &&
    !/["“‘]/.test(text));

export function buildCollection(
  collection: (typeof COLLECTIONS)[number],
  english: HadithEdition,
  arabic: HadithEdition
): Passage[] {
  const arabicText = new Map(arabic.hadiths.map((h) => [h.hadithnumber, h.text]));
  const passages: Passage[] = [];
  for (const hadith of english.hadiths) {
    const text = hadith.text.trim();
    if (!text || isStub(text)) continue;
    const number = publishedNumber(collection.id, hadith);
    if (!number) continue;
    const grade = collection.grader ? usableGrade(hadith.grades, collection.grader) : "";
    if (grade === null) continue;
    const chapter = (english.metadata.sections[String(hadith.reference.book)] || "").trim();
    passages.push({
      id: `${collection.id}-${hadith.hadithnumber}`,
      type: "hadith",
      citation: `${collection.name} ${number}${grade ? ` (${grade})` : ""}`,
      text,
      arabic: arabicText.get(hadith.hadithnumber) || "",
      url:
        collection.id === "malik"
          ? "" // sunnah.com numbers this book by chapter
          : `https://sunnah.com/${collection.id}:${number}`,
      searchText: `${chapter}. ${tidy(text)}`,
      verses: [],
    });
  }
  return passages;
}

export async function fetchHadith(): Promise<Passage[]> {
  const perCollection = await Promise.all(
    COLLECTIONS.map(async (collection) => {
      const [english, arabic] = await Promise.all(
        ["eng", "ara"].map(
          async (language) =>
            (await axios.get<HadithEdition>(`${HADITH_URL}/${language}-${collection.id}.min.json`)).data
        )
      );
      return buildCollection(collection, english, arabic);
    })
  );
  return perCollection.flat();
}

/* ---------- Hadiths with explanations ---------- */

interface ExplainedHadith {
  id: string;
  title: string;
  hadeeth: string;
  attribution: string;
  grade: string;
  explanation: string;
  hadeeth_ar: string;
  grade_ar: string;
}

const SOUND_ARABIC = /صحيح|حسن/;
const WEAK_ARABIC = /ضعيف|موضوع|منكر/;

/** HadeethEnc.com allows this when its text is unchanged and it is credited with a link. */
export function buildExplainedHadith(hadiths: ExplainedHadith[]): Passage[] {
  return hadiths
    .filter((h) => h.hadeeth && SOUND_ARABIC.test(h.grade_ar) && !WEAK_ARABIC.test(h.grade_ar))
    .flatMap((h) => {
      const source = h.attribution === "Agreed upon" ? "Al-Bukhari and Muslim" : h.attribution;
      const details = [source, h.grade].filter(Boolean).join("; ");
      return splitText(h.explanation || "").map((part, i) => ({
        id: `hadeethenc-${h.id}-${i + 1}`,
        type: "hadith" as const,
        citation: `HadeethEnc.com ${h.id} (${details})`,
        text: `${h.hadeeth.trim()}\n\nExplanation by HadeethEnc.com: ${part}`,
        arabic: h.hadeeth_ar || "",
        url: `https://hadeethenc.com/en/browse/hadith/${h.id}`,
        searchText: `${tidy(h.title)}. ${tidy(h.hadeeth)} ${tidy(part)}`,
        verses: [],
      }));
    });
}

export async function fetchExplainedHadith(): Promise<Passage[]> {
  const get = async <T>(path: string, params: object): Promise<T> =>
    (await axios.get<T>(`${HADEETHENC_URL}/${path}/`, { params: { language: "en", ...params }, timeout: 60000 })).data;

  const roots = await get<{ id: string }[]>("categories/roots", {});
  const ids = new Set<string>();
  for (const root of roots) {
    for (let page = 1, last = 1; page <= last; page++) {
      const list = await get<{ data: { id: string }[]; meta: { last_page: number } }>(
        "hadeeths/list",
        { category_id: root.id, page, per_page: 100 }
      );
      list.data.forEach((h) => ids.add(h.id));
      last = Number(list.meta.last_page);
    }
  }

  const all = [...ids];
  const hadiths: ExplainedHadith[] = [];
  for (let i = 0; i < all.length; i += 20) {
    hadiths.push(
      ...(await get<ExplainedHadith[]>("hadeeths/multiple", { ids: all.slice(i, i + 20).join(",") }))
    );
  }
  if (hadiths.length < 1500) {
    throw new Error(`Expected about 2,000 explained hadiths but received ${hadiths.length}.`);
  }
  return buildExplainedHadith(hadiths);
}

/* ---------- Duas and biography ---------- */

export function buildDuas(duas: DuaEntry[]): Passage[] {
  return duas
    .map((dua, i) => ({ dua, i }))
    .filter(({ dua }) => tidy(dua.english).length >= 10)
    .map(({ dua, i }) => ({
      id: `dua-${i + 1}`,
      type: "dua" as const,
      citation: `Hisn al-Muslim, ${dua.category}`,
      text: dua.english.trim(),
      arabic: dua.arabic,
      url: "",
      searchText: `Dua: ${dua.category}. ${tidy(dua.english)}`,
      verses: [],
    }));
}

export function buildSeerah(entries: SeerahEntry[]): Passage[] {
  return entries.map((entry, i) => ({
    id: `seerah-${i + 1}`,
    type: "seerah" as const,
    citation: `The Sealed Nectar (summary), ${entry.topic}`,
    text: entry.content,
    arabic: "",
    url: "",
    searchText: `Life of the Prophet Muhammad: ${entry.topic}. ${entry.content}`,
    verses: [],
  }));
}
