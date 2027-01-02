/**
 * Questions with a known answer, for measuring search. Each is marked by the
 * verses that answer it, by words an answering hadith must contain, or both.
 * These are labels for scoring and are never shown to users.
 */
export interface TestQuestion {
  question: string;
  verses?: string;
  words?: RegExp;
}

export const TEST_QUESTIONS: TestQuestion[] = [
  // Stories
  { question: "What did satan did that made Allah sent him away from paradise?", verses: "7:11-13 2:34 15:31-35 17:61 18:50 38:74-78 20:116" },
  { question: "Which prophet was swallowed by a whale and why?", verses: "37:139-148 21:87-88 68:48-50" },
  { question: "How did Pharaoh die?", verses: "10:90-92 20:78 26:63-66 28:40 2:50 7:136 8:54 17:103 43:55 51:40" },
  { question: "Who built the Kaaba?", verses: "2:125-127 22:26 3:96" },
  { question: "What happened to the people of Lot?", verses: "7:80-84 11:77-83 15:58-76 26:160-175 27:54-58 29:28-35 54:33-39" },
  { question: "How did Yusuf end up in Egypt?", verses: "12:15-21" },
  { question: "Why did the son of Noah drown?", verses: "11:42-46" },
  { question: "Was Jesus crucified according to Islam?", verses: "4:157-158 3:55" },
  { question: "How was Ibrahim saved from the fire?", verses: "21:68-70 29:24 37:97-98" },
  { question: "Why did Adam and his wife leave the garden?", verses: "2:35-36 7:19-24 20:117-123" },
  // Belief
  { question: "Why did Allah create us?", verses: "51:56" },
  { question: "Will Allah forgive me if I have sinned a lot?", verses: "39:53 4:110 25:70 66:8 3:135" },
  { question: "What is the one sin Allah does not forgive?", verses: "4:48 4:116" },
  { question: "What are the five pillars of Islam?", words: /(based|built|founded|raised) (on|upon) (the following )?\(?five/i },
  { question: "What does Islam say about going to fortune tellers?", words: /(visits?|goes to|resorts to|comes to|consults) (an? |the )?.?(arraf|soothsayer|fortune.?teller|diviner|kahin)/i },
  { question: "Can anyone else know when the Day of Judgment will come?", verses: "7:187 31:34 33:63 79:42-44 41:47" },
  { question: "Are there things written about each person before birth?", words: /(angel)[^]{0,400}(livelihood|provision|sustenance)/i },
  { question: "Is Muhammad the last prophet?", verses: "33:40", words: /no prophet after me|(seal|last) of the prophets/i },
  // Worship
  { question: "How do I perform wudu?", verses: "5:6", words: /(washed|washing) his (face|forearms)[^]{0,300}(head|feet)/i },
  { question: "What breaks the fast in Ramadan?", verses: "2:187" },
  { question: "Who is allowed not to fast in Ramadan?", verses: "2:184-185" },
  { question: "Who can receive zakat?", verses: "9:60" },
  { question: "Who must pay zakat?", verses: "9:103", words: /less than five|five (awaq|awsuq|wasq|uqiya|camels)/i },
  { question: "Is Hajj compulsory for every Muslim?", verses: "3:97" },
  { question: "Can I pray sitting down if I am sick?", words: /(stand)[^]{0,120}(sitting|sit)[^]{0,120}(side|lying)/i },
  { question: "Can travellers shorten their prayers?", verses: "4:101" },
  { question: "What can I do if there is no water for wudu?", verses: "4:43 5:6" },
  { question: "When is Laylatul Qadr?", verses: "97:1-5", words: /(night of qadr|lailat.?ul.?qadr|night of decree|night of power)[^]{0,200}(last ten|odd)/i },
  { question: "Does Allah answer our prayers directly?", verses: "2:186 40:60" },
  // Family
  { question: "How should I treat my parents?", verses: "17:23-24 31:14-15 46:15 29:8 4:36" },
  { question: "Which women is a man not allowed to marry?", verses: "4:22-24" },
  { question: "How long must a widow wait before she marries again?", verses: "2:234" },
  { question: "How many wives can a Muslim man have?", verses: "4:3" },
  { question: "How is inheritance shared between sons and daughters?", verses: "4:11" },
  { question: "How many times can a man divorce and take back his wife?", verses: "2:229-230" },
  { question: "How long should a mother breastfeed her baby?", verses: "2:233 31:14 46:15" },
  { question: "What should a couple do when their marriage is breaking down?", verses: "4:35 4:128" },
  // Money and food
  { question: "Is it allowed to take interest on a loan?", verses: "2:275-279 3:130 30:39" },
  { question: "Should I write down a loan I give to a friend?", verses: "2:282" },
  { question: "What does Islam say about cheating when weighing goods?", verses: "83:1-3 17:35 55:9 6:152 11:84-85 26:181-183" },
  { question: "Can a Muslim drink alcohol or gamble?", verses: "5:90-91 2:219" },
  { question: "Which foods are haram?", verses: "5:3 2:173 6:145 16:115" },
  { question: "Is it wrong to waste money?", verses: "17:26-27 7:31 25:67" },
  // Character
  { question: "Is it a sin to talk about someone behind their back?", verses: "49:12" },
  { question: "Is suicide forbidden in Islam?", verses: "4:29-30", words: /(kill|killed|commits? suicide|throws?).{0,40}himself/i },
  { question: "How can I control my anger?", verses: "3:134 42:37", words: /(not (get|become|be) angry|controls? (himself|his anger)|(angry|anger)[^]{0,120}(sit down|lie down|silent|ablution|refuge|suppress|restrain))/i },
  { question: "How should I deal with people who make fun of others?", verses: "49:11" },
  { question: "How do Muslims keep patient during hardship?", verses: "2:153-157 94:5-6 3:200" },
  { question: "What does the Quran say about killing an innocent person?", verses: "5:32 4:93 17:33 6:151" },
  { question: "Should men and women lower their gaze?", verses: "24:30-31" },
  { question: "Is it okay to be friends with a neighbour and how should I treat them?", verses: "4:36", words: /(kind|good|generous|honou?r)[^.]{0,80}neighbou?r|neighbou?r[^.]{0,80}(kind|good|heir|inherit|harm|trouble)/i },
];

/** Written after the search was tuned on the questions above, to check that it also helps elsewhere. */
export const FRESH_QUESTIONS: TestQuestion[] = [
  { question: "Is magic allowed in Islam?", verses: "2:102" },
  { question: "Can I marry someone who is not Muslim?", verses: "2:221 5:5 60:10" },
  { question: "What is the punishment for stealing?", verses: "5:38" },
  { question: "How was Jesus born without a father?", verses: "3:45-47 19:16-22 3:59" },
  { question: "Who were the young men who slept in a cave?", verses: "18:9-26" },
  { question: "How should a Muslim woman dress?", verses: "24:31 33:59" },
  { question: "What should I say when someone dies?", verses: "2:156" },
  { question: "Is it a sin to break a promise?", verses: "16:91 17:34 5:1", words: /(promise|covenant)[^]{0,80}(breaks?|betrays?|treacher)|breaks? (it|his promise)/i },
  { question: "What happens to our souls when we sleep?", verses: "39:42 6:60" },
  { question: "Can I lie to make peace between two people?", words: /(liar|lie|lying)[^]{0,160}(reconcil|peace|conciliat)|(reconcil|peace|conciliat)[^]{0,160}(liar|lie\b)/i },
  { question: "Is there a reward for fasting six days in Shawwal?", words: /six[^]{0,40}shaww?al/i },
  { question: "Should I eat with my right hand?", words: /eats?[^.]{0,60}(left|right) hand|(left|right) hand[^.]{0,60}eats?/i },
];
