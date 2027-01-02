# M27 · Exams: nothing lost, questions in minutes, written papers marked fairly

| | |
|---|---|
| Depends on | **M20b** (tests on their own: pools, sections, second chances, corrections, results), **M20c** (the exam service in `edge/`), **M20d** (the code runner in `runner/`), **M21** (the store: tests, series, orders, refunds), **M22b** (uploads straight to R2, the storage sweep), **M23** (a test in two languages, its PDFs and Excel), **M24** (marking policy, outcomes, internal marks), **M25** (the public page, share previews). Part 6 uses M26 §10.6 (who may be watched) and writes its law work in full |
| Requirements | EXM-08 to EXM-15, QST-01 to QST-08, BNK-01 to BNK-06, WRT-01 to WRT-09, HON-01 to HON-08, RES-01 to RES-06, HAL-01, HAL-02, SEL-01 to SEL-06 (`01-PRODUCT.md` §12.9) |
| Decisions | **D41** (what the owner allowed on 1 Jan 2027, in his words); D24 (practising mistakes and the parents' report, not chosen then, chosen now); D28 (a test is taken at the edge); D31 (our own runner); D32 (the app's pages go straight to our server); D37 (every file in R2); D39 (many records are boxes on the page); D12, D13, D21 (who sells, and the fee) |
| Modules | `tests`, `assessments`, `lab`, `proctoring`, `ai`, `store`, `batches` (01 §6.3). No new module: each feature belongs to one a workspace already has or buys |
| Permissions | `tests.create`, `tests.manage`, `bank.manage` as they are. New: `bank.review` (Part 3), `marking.manage` and `marking.mark` (Part 5) |
| Collections | Changed: `assessments`, `submissions`, `questionBank`, `papers`, `testseries`, `listings`. New: `paperimports` (Part 2) · `questionversions`, `questionfacts`, `questionreports` (Part 3) · `markingplans`, `markings`, `markrequests` (Part 5) · `reviewlists` (Part 6) · `accesscodes`, `mistakes`, `reportlinks` (Part 7) |
| Routes | Changed: the first tab of a test's page (`/tests/[aid]/edit`, and the same in a course) becomes the question sheet; `/take`, the hand-ins list, the results page, the public series page. New: `app/(marking)/…` (Part 5), `app/share/route.ts` (Part 2, a paper shared from another app), `app/(app)/practice/mistakes` and `/r/[code]` (Part 7) |
| Packages | Added with the task that first uses them and recorded in `03-ENGINEERING.md` §1: `katex`, `mathlive`, `mammoth`, `pdfjs-dist`, the Tiptap image, table and mathematics extensions (Part 2); `@mediapipe/tasks-vision`, already in the tree for the blurred background, made direct (Part 6). None for the student's page in Parts 1 to 3 |
| Env vars | Part 1: `EDGE_PAPER_KEY` (our server only), `EDGE_TICKET_KEY` stays (both sides). Part 2: `AI_READ_MODEL`. Nothing else until the tail |
| Components | `owed-answers` (client, Part 1), `question-sheet` (client, Part 2), `marking-desk` (client, Part 5), `page-camera` (client, Parts 2 and 5), `review-list` (Part 6). `question-dialog` goes from a test's page with the sheet, and holds the sheet's own lines in the bank (§7.2) |

> **Settled on 1 Jan 2027, before the work started** (`01-PRODUCT.md` D41). The owner asked for a review of the whole of tests, with many sources and proven designs, to be "much faster, optimal and very very affordable", with the adding of questions "very very optimal", the written exam "more feasible and logical", and the system "highly scalable and cheap as CDN", wherever it has to live. He read the findings that evening and answered:
>
> - **Order:** "Fix it, then draw the page." So the lost answers first (T1), then the question sheet as a drawing for his approval, and only then its code.
> - **Allowed in exams:** "Camera, file, code tests, AI reads question papers, AI trial on answer pages, Face counting, adults only, if possible find more better and required thing that can be added and first make a very detailed milestone with all the research in it".
> - **Extras:** "Practise own mistakes, Report to parents, Phone-read answer sheets, Codes for books and seats, find other if any".
> - **Money:** "first built it we will test it later when the user will come". So nothing is bought or rented now: no Cloudflare Pro month, no 50,000-student run. Both stand in the tail (§14, "When users come") and nobody is promised what they would prove.
>
> **Settled on 2 Jan 2027, with the drawings of the question sheet** (T10; `PROGRESS.md` §3, M27 T10). Asked after he had seen them on a laptop, a tablet and a phone, and had them drawn anew three times:
>
> - **The look:** "Yes, as drawn". **The names:** "Yes, use them". They are in §7.0 and §7.2.
> - **Six exceptions to 04-UX and 03,** for the sheet alone: "Allow all six". They are in §7.
> - **What else goes in,** out of five choices shown: "Make sure what's best for business decision". Decided on that word: exam patterns stay, only from an exam's own document (§10.6); up to ten files together; an Excel list of questions is read too; 300 pages a month are read by a model for a workspace with AI help; PowerPoint is left out.
>
> What follows from both here:
>
> - **Seven parts, each live by itself** (§14), in the order of what hurts most today. In each, data and server first, then a drawing wherever there is a new look, then the screen as drawn, then a push with his yes.
> - **What was "found beyond the list"** is marked **(found)** in §3. He may strike any of it before its part begins; nothing else waits for it.
> - **The parts after the second are read against the code again when they begin,** as M24 and M25 were. File and line numbers below are of 1 Jan 2027 (`0c56d09`).
> - **AI stays where it was:** it reads and it suggests. It never writes a mark, picks a right answer or decides about a student (law 7).

## 1. Goal

**An exam on Aaksharkul loses nothing, costs less than a paisa a sitting, and takes a teacher minutes to prepare.** Today the first is not true in one case, the second is, and the third is far off.

1. **Nothing lost.** A phone that has no connection when time runs out keeps its answers and hands them in when it is back. They reach the teacher as *late answers*, who decides; the student is told exactly that. Every mark has a history.
2. **The sheet.** The Questions tab of a test's page looks like the question paper, ruled, with the next empty line at its foot. A teacher writes there, pastes a whole paper, drops Word files, PDFs or an Excel list, photographs pages, or on Android shares a paper straight from WhatsApp. Everything lands as the same questions, each finished, **Unfinished** with what is missing, or **Unread**. Questions hold formulas, pictures and tables. Fifty questions of a paper that exists take about ten minutes instead of seventy-five.
3. **A bank that learns.** Every question has fixed versions, a state (Draft, In review, Approved, Retired) and facts from real use in plain words. A plan ("10 easy, 15 medium, 5 hard from these chapters") becomes a paper, and sets A to D, with any gap in the bank named.
4. **One road for every test.** Camera, file and code tests are taken on the exam service like all others, so one thing has to be right and not two. The heavy work is done before the bell.
5. **Written exams that hold.** Students write on paper and photograph each page as they go; pages have their own clock. Markers mark one question across all students, against marking points whose value can change for everyone at once. Who marks, when a third marker is called, which marks count: 39 settings, with three ready-made sets, as India's universities really do it.
6. **Honest exams.** Facts for a person, never a verdict by a machine: nothing for under-18s beyond good test design, face counting on the adult student's own device, a short review list with a random share in it, and a clear way to sit without a camera.
7. **Results, practice and selling.** One moment called "Results are final". A student practises their own mistakes, a parent gets a report the student or the school sends, paper answer sheets are read by a phone's camera into the same rank list, and books and bulk seats are sold with codes.

Numbers that say a part is done are in §12.3; each has its acceptance criterion in §16.

## 2. Grounding

Read and measured up to 1 January 2027. Prices are list prices at ₹93 to the dollar, before GST. "Measured" means on the owner's laptop or line that day, on public papers and pictures; "model" means arithmetic from the published typing times of §2.4, not a stopwatch. Anything nobody could check says **unverified**.

### 2.1 What the owner decided and what binds this milestone

| Source | What it says | What it means here |
|---|---|---|
| D41 (1 Jan 2027) | The answers quoted above | The scope of §3; the order of §14; nothing is spent before customers come |
| D28, M20c | The paper is on the device before the start; each student has a sitting of their own on Cloudflare; the database takes no part while a test is taken | Kept as it is. Everything here extends that road; nothing replaces it |
| D32 | The app's pages come straight from our server in Mumbai | The exam page may move to free files at the edge only after the road from India is shown to be as quick (tail) |
| D37 | Every file is in R2's ordinary storage, in parts up to 10 GB, swept when unused | Answer pages, camera pictures, question pictures and result files are ordinary uploads of new kinds |
| D39 | Many records are boxes on the page; a pasted list only fills them | The sheet's lines are those boxes, without the pop-up. Paste, Word, PDF, Excel and photos fill them; they are never the only way |
| Law 7 | AI never writes a mark; locked marks are immutable; every change is audited | The marking desk, late answers, corrections and re-markings all write an audit line with a reason; the mark box stays empty beside an AI suggestion |
| Law 5, 02 §6 | Lists of at most 100, no file bytes through Next.js, nothing about one person from a shared cache | Result files are private, `no-store`, given by the exam service against a ticket (Part 4, tail) |
| 04-UX | UX-01 read first · UX-04 new and edit in a modal · UX-06 the full-screen editors · UX-12 a row opens its side panel · UX-15, UX-16 the control fits the data, never pills · UX-21, UX-22 the main button without scrolling, a page within two screens · UX-25 one main button | §7 names each screen's pattern. Exceptions are written down for two screens: the question sheet (six, allowed on 2 Jan 2027) and the marking desk (UX-06) |
| M26 §10.6 | `monitoringAllowed({ adult, educationalInstitution }) = adult !== false \|\| educationalInstitution` | The gate of every camera feature (Part 6). Written there, built here |

### 2.2 Measured before this milestone

| What | Result | Used in |
|---|---|---|
| A test of three questions and one minute in a real browser, on the exam service run locally (2 Jan 2027): question 1 answered with a connection, 2 and 3 without, then the time runs out, then the connection is back | While it was away the browser held both answers. Afterwards the page says "Handed in at …" and no more, the browser holds nothing, and the teacher's record has question 1 alone, marked and settled. Two answers are gone and nobody is told | T1, AC-M27-01 |
| 5,000 students at once on the live exam service (26 Dec 2026, M20c §12) | No answer lost that was shown as saved; 95 of 100 saves within 0.22 s; the slowest start 5.2 s. The repair of that start is live and was not measured again. 50,000 has never been run | §12, tail |
| Cost of a one-hour sitting with 60 saves | ₹0.0077 by the price list, ₹0.0070 measured; ₹0.009 with pictures and a year's keeping | §12 |
| A locked maths paper of 100 questions | 1,854 KB as stored today; **104 KB** if it is compressed before it is locked. A locked file cannot be compressed afterwards | T2 |
| First byte on an Airtel line | The exam address answers from Marseille in 0.58 s; our own server in Mumbai in 0.13 s; R2's own address from Kolkata in 7 ms. `workers.dev` also goes through Marseille | tail |
| A reader of about 60 lines on 16 public papers ([GATE 2026](https://gate2026.iitg.ac.in/QPs-answer-keys.html), [CBSE Class XII samples 2026-27](https://cbseacademic.nic.in/web_material/SQP/ClassXII_2026_27/Biology-SQP.pdf)) | Seven cleanly typeset papers: 455 of 455 questions, all 333 choice questions with four options, about a millisecond a paper. Four messier papers read by eye, 78 questions: 73 % perfect, 14 % with a page number or heading stuck to the last option, 8 % shown as incomplete, **5 % wrong without a warning** | §8.4, §10.4 |
| What plain text loses | Of 727 questions, 43 % contain maths signs and 10 % a picture or table. Copied formulas are broken, not plain: a fraction falls over three lines | QST-01 comes first |
| Seven official Hindi and Sanskrit PDFs | Their text layer is scrambled: 45 to 88 impossible marks in 1,000 letters, against 0 to 0.5 in ordinary Hindi. A threshold of 5 separates them | §10.4 |
| Faces counted in the browser with [MediaPipe](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker), processor slowed 12 to 20 times to stand for a phone of ₹8,000 | 21 to 39 ms for one look at 320×240, after one download of 3.4 MB. Looking for a phone or a book: 0.5 to 0.8 s a look | HON-02; objects are not built |
| A handwritten page made small in the browser (grey, 200 dots an inch, WebP 0.6) | 115 to 386 KB, 219 KB on average, in about a second on the slowest setting. Older iPhones cannot save WebP from a page: JPEG there | WRT-01 |
| 50,000 sheets of 100 questions marked; 15 lakh candidates ranked | 1.5 s and 0.01 s on one core. Bringing hand-ins into the database is the slow part: 20 a second from a laptop, so 50,000 take about 40 minutes | EXM-12, T32 |
| One formula | 3.1 KB as KaTeX's HTML, 0.4 KB as MathML; 1,000 converted in 12 ms | Formulas are converted once, by our server |

### 2.3 Delivery: how systems survive everyone arriving at once

| Source | What it says | What it means here |
|---|---|---|
| [ExamSoft, how it works](https://examsoft.com/benefits/how-it-works/) | The locked exam is fetched days ahead; a password at the start opens it; answers are kept on the device; the file is uploaded at the end | We have the early locked paper and the small key. "On the device first" is our weak half: T1 now, a proper journal in Part 4 |
| [TCS iON's head of unit, 2018](https://www.ciol.com/cheating-computer-based-exams-impossible-dont-fall-scams-false-promises-help) | The paper is decrypted at the candidate's first click; order differs for each candidate | Same as ours. Their centres are what we do not have: hall mode is the small version (HON-08) |
| [Hotstar's design](https://blog.bytebytego.com/p/how-disney-hotstar-now-jiohotstar) | What can be cached is split from what is personal; machines are warmed before the match, not during it | Kits and draws are made before the bell (EXM-11); results are files, not pages (EXM-13) |
| [Cloudflare's rules for Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) | One object for each unit that must agree with itself; a reply leaves only after its write is safe | One object an attempt stays. Sharing one among 500 students would save about ₹0.005 each and let one failure stall 500: not worth it |
| [MDN on storage](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [Chrome on IndexedDB](https://developer.chrome.com/blog/indexeddb-durability-mode-now-defaults-to-relaxed) | A browser may clear a site's storage when the phone is full unless it was asked to keep it; IndexedDB writes are "relaxed" unless `strict` is asked for; Background Sync exists only in Chrome | Part 4's journal: IndexedDB, `strict`, `storage.persist()` asked in the lobby, one tab at a time by a Web Lock, Background Sync as a bonus and never the plan |
| [Cloudflare prices: Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), [R2](https://developers.cloudflare.com/r2/pricing/) | $5 a month holds 50 million stored rows and 10 million requests; after that $1 a million rows; R2 $0.0185 a GB-month and nothing for sending out | §12.1. About 1,50,000 one-hour sittings a month before any charge for use |
| [NTA's JEE (Main) 2026 bulletin](https://cdnbbsr.s3waas.gov.in/s3f8e59f4b2fe7c5705bf878bbd494ccdf/uploads/2025/11/202511021649722475.pdf) | Percentile = 100 × (candidates of the shift with a raw score equal to or below) ÷ (all who appeared in it), to seven decimals; the topper of each shift has 100 | RES-01: offered by name beside ours, never mixed on one page |
| [Results day at a state board, 2026](https://www.freepressjournal.in/indore/mpbse-results-2026-websites-crash-lakhs-of-students-left-waiting-as-anxiety-peaks) | The result sites were down for hours under 16 lakh students | Large results go out as small private files at the edge, asked for at a random moment in the first two minutes (EXM-13) |

**Where else an exam could run, and why it stays.** The same work, costed from the price lists:

| Design | One 3-hour exam, 50,000 students | A million 1-hour sittings a month | What decides |
|---|---|---|---|
| **Cloudflare, as built** | ₹0.033 each | ₹0.009 each | Nothing to run, nothing to pay when idle |
| Amazon in Mumbai (Lambda and DynamoDB), files on R2 | ₹0.030 | ₹0.007 | The best second choice; data stays in India; must be warmed before a big start |
| Our own servers in Mumbai | ₹0.009 | ₹0.015 | Cheapest for one exam; somebody must start, test and watch them |
| Google Cloud Run and Firestore | ₹0.044 | ₹0.009 | The store wants to be warmed slowly |
| Supabase Realtime | ₹1.08 | ₹0.048 | Charged by people connected: the wrong shape |

Sending files decides more than any of these: 1 TB to Indian phones costs $109 from Amazon's CDN, $280 from Fastly and nothing from R2. We would leave only if a contract demands that exam data stays in India, if Indian entry to Cloudflare cannot be had at a fair price, or above about three million sittings a month. The rules of a sitting are already pure functions in `lib/domain/`, so a move would rewrite about 460 lines and not the exam.

**Why objects do not wait before they save.** Sending every 15 or 30 seconds instead of two removes only 20 to 45 % of the writes, ₹0.001 to ₹0.014 a sitting, and widens what a destroyed phone loses. A timer inside the object keeps it awake and costs twenty times more. Neither is done.

### 2.4 Adding questions: where the minutes go

Times are a [Keystroke-Level Model](https://en.wikipedia.org/wiki/Keystroke-level_model) of a practised teacher typing 40 words a minute: what each press, click, reach and wait takes. They rank the ways; they are not promises.

| Way to add 50 questions | One question | Fifty | Mouse clicks a question |
|---|---|---|---|
| Today: a two-step pop-up for each | 90 s | **75 min** | 12 |
| On the page itself, values kept from the last | 54 s | 45 min | none |
| A Word file or a typed PDF, every word read | 12 s | **10 min** | one key |
| A printed paper, photographed | 14 to 16 s | **13 min** | one key |
| JEE maths from a Word file or PDF (not possible today) | 26 s | 22 min | one key |

Of today's 90 seconds, 41 are not typing at all: reaching for the mouse, marks typed again, waiting for the window. The larger prize is that the paper usually exists already.

| Source | What it says | What it means here |
|---|---|---|
| [Learnyst's Word import](https://support.learnyst.com/import-questions-from-the-word-documents-to-the-question-pool) | Thirteen steps: a template with tags such as `[MARKS]`, a star before the right option, saved as "Web Page, Filtered", a picture folder sent apart, errors listed in one place and fixed in the file | The tool learns the teacher's paper, never the other way round. A problem is shown at its question and fixed there |
| [Graphy's question bank](https://graphy804657060717855613.freshdesk.com/support/solutions/articles/1060000132631-how-to-use-question-bank-in-your-course-platform-), [Edmingle](https://support.edmingle.com/portal/en/kb/articles/importing-questions-in-bulk-for-the-question-bank) | Marks behind a second click on every question; column names that may not change; words in exact case | Marks, section and topic are set once and carried on |
| [Moodle's form](https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/question/type/edit_question_form.php) | A site option makes the next form begin with the last one's mark and numbering | The same habit, always on, and always visible above the question |
| [Moodle's Aiken reader](https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/question/format/aiken/format.php) | A question may be one line only; "(a)" starts a new question and drops the one before; `ANSWER: b` in a small letter marks an option that does not exist | No published text format fits an Indian paper. The printed paper is the format |
| 2,837 App Store reviews of nine teaching apps, read by script; 146 critical ones about making a quiz, read by hand | **21 of 146 are about work lost or not saved.** Then limits met only after the work, and boxes that fight the writer | No Save button: the device first, the server within seconds. A picture that fails never holds up its words. Limits are said before the typing |
| [CHI 2001 on saving](https://doi.org/10.1145/634067.634179) | Saving is a hard idea for beginners and loses work for experts too | The same |
| [Chrome's Web Share Target](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target), [WebKit's open request](https://webkit.org/b/194593) | An installed web app on Android can stand in another app's Share list; iPhones do not allow it | QST-07 on Android; on an iPhone the teacher picks the file |
| [MathTOUCH, 2023](https://doi.org/10.2197/ipsjjip.31.775); [PLOS ONE 2014](https://doi.org/10.1371/journal.pone.0115069) | Typed shorthand that turns into a formula was about 1.5 times faster than a formula tool; even practised LaTeX users were slower than Word users | Shorthand first, a visual box behind one button, LaTeX accepted when pasted and never asked for |
| [Kruti Dev, explained](https://docset.in/blog/convert-kruti-dev-to-unicode-typing-test); converters [legacy-font-converter](https://www.npmjs.com/package/legacy-font-converter) and [@kovapdf/krutidev-unicode](https://www.npmjs.com/package/@kovapdf/krutidev-unicode) (both MIT) | Papers in old fonts paste as Latin nonsense; conversion is not letter for letter; English words inside Hindi are the known weak point | QST-06: notice it, convert only the pieces in the old font, count impossible marks afterwards, and ask for one reading |
| [ACL 2026 on unreadable questions](https://aclanthology.org/2026.acl-long.1871.pdf) | Vision models noticed only about one in five questions that could not be read and invented the rest | The cut-out of the original stays beside every question brought in, and nothing is published unread |

**What a paper read by a model costs** (12 pages, 90 questions in two languages, prices of 1 Jan 2027): ₹3 to ₹9 with a small model, ₹56 to ₹79 with a middle one, half of that overnight. The same read on the teacher's own device by plain rules costs nothing, so rules go first and a model reads only what needs eyes: pictures, scans, scrambled Hindi, broken formulas.

**Signs of a real paper that a reader must survive** (counted in public question sets): in 15 of 100 Hindi questions the question itself contains lettered statements or columns; 21 of 400 Hindi options begin with a bracketed letter of their own ("(A) और (B) दोनों सही हैं"); two options are exactly the same in about 1 of 100; 6 of 100 English questions have an option that speaks of the others ("All of the above").

### 2.5 Exam patterns and marking schemes

Schemes change by year and by paper, so a scheme is data with its source and year, never code.

| Exam | Form | Marks | Source |
|---|---|---|---|
| JEE (Main) 2026, Paper 1 | 75 questions, 300 marks; in each subject 20 of one right option and 5 numbers | +4, −1, 0 in both sections; a number is rounded to the nearest integer | [NTA bulletin](https://cdnbbsr.s3waas.gov.in/s3f8e59f4b2fe7c5705bf878bbd494ccdf/uploads/2025/11/202511021649722475.pdf) |
| JEE (Advanced) 2026, Paper 1, section 1 | One right option of four | +3, 0, −1 | [official paper](https://jeeadv.ac.in/documents/p1_english.pdf) |
| — section 2 | One or more right options of four | +4 if exactly all right ones; +3 if all four are right and three are chosen; +2 if three or more are right and two are chosen, both right; +1 if two or more are right and one is chosen, right; 0 if none chosen; −1 otherwise | same |
| — section 3 | A number with two decimals, cut or rounded | +4, otherwise 0 | same |
| — section 4 | Two lists matched, one right combination of four | +4, 0, −1 | same |
| GATE 2027 (secondary sources; the official page answered 404) | One mark or two | −1/3 or −2/3 for a wrong single choice; nothing taken for several-answer and number questions, and no part marks | [Careers360](https://engineering.careers360.com/articles/gate-2027-negative-marking) |
| NEET UG (secondary) | 180 questions, 720 marks | +4, −1 | [Physics Wallah](https://www.pw.live/neet/exams/neet-ug-2026-exam-pattern-marks-questions-and-sections) |
| CUET UG 2026 (secondary) | 250 marks a paper | +5, −1 | [Physics Wallah](https://www.pw.live/cuet/exams/cuet-marking-scheme) |
| UPSC Prelims (secondary) | 100 questions of 2 marks; the second paper 80 of 2.5 | one third of the question's marks taken for a wrong answer | [Vajiram & Ravi](https://vajiramandravi.com/upsc-exam/negative-marking-in-upsc/) |

- **Ready-made patterns of Part 2 use only what an official document says** (JEE Main, JEE Advanced 2026). The others are entered by a person from the official paper before they are offered; until then a teacher makes their own in a minute.
- **When a question turns out wrong,** NTA has three remedies, by name: a dropped question gives full marks to **everyone who appeared**; more than one right option gives full marks to **anyone who marked any right one**; all options right gives full marks to **everyone who attempted** it (same bulletin). Ours has two of them today; the third comes with BNK-06. In 2025 twelve questions were dropped from one final key ([ThePrint](https://theprint.in/india/education/nta-under-fire-once-again-after-a-record-12-questions-dropped-in-jee-main-2025-what-went-wrong/2494480)).
- **Two languages:** the Hindi version of a NEET 2021 question left out the word "amplitude" and the case reached the Supreme Court ([Careers360](https://news.careers360.com/neet-ug-2021-supreme-court-dismisses-plea-seeking-omission-of-physics-question-error-hindi-version)). So the page compares numbers, units, formulas and the count of options between the two, and a test says which language is final.

### 2.6 A bank that learns

| Source | What it says | What it means here |
|---|---|---|
| [Moodle's versions](https://tracker-old.moodle.org/browse/MDL-74255), [an author on them](https://moodle.org/mod/forum/discuss.php?d=438090) | Every edit makes a version, and an attempt keeps the one it was given. Users complain that a corrected typing mistake splits the statistics | BNK-01: a version is made only when the one before was used; a small correction keeps its facts (§10.7) |
| [Canvas without versions](https://canvashelp.stanford.edu/hc/en-us/articles/4405462061843-Missing-or-Changed-Functionality-in-New-Quizzes) | Editing a banked question changes it in every quiz | What we avoid |
| [Sunbird, behind DIKSHA](https://project-sunbird.atlassian.net/wiki/spaces/PRD/pages/2341208118/QuML+Editor+Upgrade) | Review belongs to the single question; an author sees "progress against the blueprint" | BNK-02 and BNK-04 |
| [University of Washington's guide](https://www.washington.edu/assessment/scanning-scoring/scoring/reports/item-analysis/) | 85 % right and more is easy, 51 to 84 % moderate, 50 % and less hard. How well a question separates: above 0.30 good, 0.10 to 0.30 fair, below 0.10 poor, **below 0 may be a wrong key** | §10.8, in plain words, never in Greek letters |
| [PMC11040895](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11040895/) | A wrong option chosen by fewer than 5 % does no work | "Hardly anyone picks (c)" |
| [Rasch.org on sample size](https://www.rasch.org/rmt/rmt74m.htm) | 30 people give a rough difficulty, about 100 a fair one, 250 for high stakes | Under 30: "Too early to tell". 30 to 99: "Early sign". From 100: stated plainly. Borrowed for our simpler figures, as no published minimum was found |
| [BEA 2024 shared task](https://aclanthology.org/2024.bea-1.39.pdf) | The best of 17 systems predicted difficulty from the text barely better than the average | A suggested difficulty is called a guess and gives way to the measured one |
| [Hong Kong study, 2025](https://pubmed.ncbi.nlm.nih.gov/39923067/) | AI questions were easier, mostly recall, with more wrong facts (6 % against 4 %), and took a quarter of the time to write | AI drafts stay drafts; a second call solves each without the key and a mismatch is flagged (BNK-02) |
| [Maths distractors, 2024](https://arxiv.org/html/2404.02124v3) | Models write sound wrong options and do not foresee what real students get wrong | The better source is our own: wrong answers students really gave (BNK-03) |
| Copyright: [SpicyIP](https://spicyip.com/2016/11/copyrightability-and-fair-use-of-examination-question-papers.html), [NCERT's warning](https://news.careers360.com/ncert-warns-publishers-against-copyright-infringement-of-school-textbooks-educational-materials) | Question papers and textbooks are protected works | We ship no bank of past papers. A question carries its source; the public papers of our own tests stay out of the repository (§15) |

### 2.7 Written exams: taking them

Typing does not suit Hindi, maths or diagrams, and most students have only a phone. Paper plus a phone's camera is the way that fits; what failed in real exams was nearly always the pages, not the marking screen.

| Source | What it says | What it means here |
|---|---|---|
| [CBSE's own list for students, June 2026](https://www.cbse.gov.in/cbsenew/documents/GUIDANCE_STUDENTS_PARENTS_21062026.pdf) | What can be wrong with a scanned book: missing pages, missing extra sheets, missing maps, blurred pages, another student's book, marked by another set's scheme | The list to build against: a code on every page, a count of pages both sides agree on, the set on the script, "reject this scan" with a reason |
| [Business Today, 29 May 2026](https://www.businesstoday.in/education/exams/story/cbse-re-evaluation-opens-today-11-lakh-answer-scripts-requested-amid-osm-controversy-533795-2026-05-29) | 4,04,319 students asked to see 11,31,961 answer books | The student's own marked copy is normal service (WRT-08), not an extra |
| [Delhi University, notification of 8 Aug 2020](https://www.hansrajcollege.ac.in/hCPanel/uploads/focus/Guidelines_for_OBE_2020.pdf) | Three hours to write, one more hour to send; six hours in all for students with disabilities; page by page or question by question; a receipt | Two clocks (§10.11), the student's own extra minutes on both, a receipt with the count of pages |
| [Careers360 on its first days](https://news.careers360.com/du-obe-technical-snags-and-missing-question-papers-on-first-day) | Uploads failed at the last minute; some questions went up and others did not | Each page goes up as it is written, by itself, tried again by itself. Never one file at the end |
| [Oxford](https://www.ox.ac.uk/students/academic/exams/problems-completing-your-assessment), [Glasgow](https://gla.ac.uk/myglasgow/students/exams/types/online) | A separate time for sending, 15 to 30 minutes | The start value is 30 minutes; the institute sets it |
| [AP exams, 2020](https://www.cbsnews.com/news/outdated-browsers-prevented-thousands-of-high-schoolers-from-being-able-to-submit-ap-exams) | Part of the failure was a site that refused iPhone photographs | The page draws every photo itself and sends JPEG or WebP; everyone sends one test page in the lobby |
| [Board of Secondary Education, Odisha, tender of 2025](https://bseodisha.ac.in/images12/EVALUATION-ON-DIGITAL-MODE.pdf) | Its booklets have no code, so the vendor must stick one on the front of every page | Our printed booklet has a code on every page, with a random booklet number and no name (WRT-03) |
| [jscanify](https://github.com/puffinsoft/jscanify) and [OpenCV.js](https://opencv.org/smart-document-scanning-with-live-ocr-using-opencv-js/) | Finding and straightening a page in the browser is possible and free, with a library of 2.4 MB compressed (measured) | Not loaded at first: the student frames the page, four corners are straightened by our own small code. Tried on ten real sheets before it is decided |
| Sizes | A script of 24 pages is about 5 MB to send (3 to 9 MB) against 30 to 60 MB of raw photographs | About 25 s at India's middle upload speed, a minute on slow 4G |
| [Rules on extra time](https://enabled.in/wp/written-exam-compensatory-time-persons-disabilities-ugc) (2018 guidelines, adopted by UGC) | At least 20 minutes an hour for a candidate allowed a scribe | Extra time can be given as minutes an hour, and works out the minutes of each test |

### 2.8 Marking: what institutes are bound by, and how the best systems hold

There is no national rule. Every ordinance read is built from the same few settings with other numbers in them. The same three marks (40, 58, then a third marker's 46) end as 43, 46, 48 or 52 by the body's rule; with a pass mark of 45 that decides the student's year.

| Body | A third marker is called when two differ by | Final mark | Source |
|---|---|---|---|
| VTU (2020) | more than 15 marks | not stated | [VTU](https://vtu.ac.in/pdf/naac/2.5/integration.pdf) |
| Vinayaka Mission's (2021) | more than 10 % | average of the best two | [regulations](https://www.vmrfdu.edu.in/files/Examination/Examination%20regulations-v3.pdf) |
| Mepco Schlenk (2020) | 15 marks **or** more | average of the highest two | [regulations](https://www.mepcoeng.ac.in/docs/regulations/R2019/UG_Regulations_2019_1.pdf) |
| Mahatma Gandhi University, postgraduate | more than 10 % of the maximum | average of the third and the higher of the first two | [regulations](https://mgu.ac.in/uploads/2022/04/revised-css-regulations-with-effect-from-2020-admissions-1-1.pdf) |
| Bangalore University, M.Com | more than 15 % of the maximum, after clerical faults are put right | average of the nearest two | [regulations](https://www.sambhram.org/wp-content/uploads/2020/08/M.Com_-1-and-2-sem.pdf) |
| Mangalore University, postgraduate | more than 20 % | average of the nearest two; all three when the gaps are equal | [manual](https://www.mangaloreuniversity.ac.in/sites/default/files/Draft_Examination_Manual.pdf) |
| Telangana, Group I (press) | more than 15 % | the third mark alone; disputed because the rule was never announced | [NewsMeter](https://newsmeter.in/education/tspsc-group-1-aspirants-protest-unfairevaluation-by-inexperienced-lecturers-746156) |

**After the result** the bodies split as widely. At [Pune](https://exampcr.unipune.ac.in/Student/Dashboard/Instructions), [Kerala](https://www.keralauniversity.ac.in/pdfs/minutes/syndicate_minutes_32_06_02_20181536832966.pdf) and [IGNOU](https://www.ignou.ac.in/viewFile/SOCIS/programmeguide/PGDCA_New2025.pdf) a re-evaluated mark can only rise; at [CBSE](https://www.cbse.gov.in/cbsenew/documents/Notice_Post_Result_Declaration_Facilities_Students_XII_2025_26.pdf) it falls by even one; [OUTR in Odisha](https://www.outr.ac.in/public/uploads/1788950008_27dc29444337350bc248.pdf), [Odisha's council](https://chseodisha.nic.in/wp-content/uploads/2026/05/Re-Checking-Re-Addition-of-Marks-for-the-AHSE-2026.pdf) and [ICAI](https://icai.org/post/15985) allow no new marking at all, only a check that every answer was marked and the total is right. So all of it is a setting, with the 39 of §10.12.

| Source | What it says | What it means here |
|---|---|---|
| [Ofqual, 2018](https://ofqual.blog.gov.uk/2018/04/20/exam-marking-how-technology-is-improving-the-quality-of-marking/) | Papers are split by question; markers must first agree with answers already marked; such answers come back hidden among the live ones; outside the allowed difference a marker is stopped and helped | WRT-04, WRT-07 |
| OCR's guides to its system: [supervision](https://www.ocr.org.uk/Images/180365-supervision-guide-rm-assessor.pdf), [setting up](https://www.ocr.org.uk/Images/138967-standardisation-setup-guide-rm-assessor.pdf), [the marker's screen](https://www.ocr.org.uk/Images/539292-rm-assessor3-marking-user-guide.pdf) | 5 practice scripts, 10 test scripts, 10 more after a failure, then about 1 hidden script in 20; two markers or fewer: none, and the chief checks 20 instead. A mark typed on the keyboard opens the next question. **"Nothing written" is not zero.** A short time to correct after handing in, then closed for good | The numbers of §10.12; the keyboard of §7.4; `null` and `0` are two values everywhere |
| Eight Indian tenders, 2016 to 2026 ([CBSE](https://www.cbse.gov.in/tenders/2016/OSM%202016%20Final%20Tender%20Document.pdf), [Osmania](https://www.osmania.ac.in/Tenders2018/onscreen%20eval%20scanner%20file-2%20%281%29.pdf), [Pune](http://collegecirculars.unipune.ac.in/sites/documents/Tenders/TenderDocument_20042023.pdf), [Telangana's technical board](https://www.sbtet.telangana.gov.in/downloads/Circular/Final%20Tender%20Document%20for%20OSDES-2024%20Tender-DSC.pdf), [BSE Odisha](https://bseodisha.ac.in/images12/EVALUATION-ON-DIGITAL-MODE.pdf), [J.C. Bose](https://jcboseust.ac.in/assets/files/Tender_Notice_CjmPbIe.pdf), [JNKVV](https://www.jnkvv.org/upload/tender_notice/Digitalevl_WjG1771566776.pdf), [PRSU](https://www.prsu.ac.in/backend/web/theme/tender/9524.pdf)) | Asked for most: the student's copy (7 of 8), a log of every action (6), then a senior's second look, a reason for every skip, the scheme on the screen and automatic totals (5 each). **None asks for hidden checking scripts or names an allowed difference** | We meet the list and add the one control they do not know to ask for |
| [Telangana's technical board](https://www.sbtet.telangana.gov.in/downloads/Circular/Final%20Tender%20Document%20for%20OSDES-2024%20Tender-DSC.pdf) | A senior opens the top 2 %, the lowest 2 % and 6 % at random, of every marker, every day | The start value of "a senior opens again" |
| [CBSE's questions and answers, May 2026](https://www.cbse.gov.in/cbsenew/documents/FAQ-OSM_18052026.pdf) | What its dry run had to change: no Save button, removing a mark took too many steps, the mark's stamp hid the writing | A mark is undone with one key; nothing is ever drawn over the writing without being asked for |
| [CBSE's clarification, June 2026](https://www.cbse.gov.in/cbsenew/documents/Circular_Total_04062026.pdf) | Extra answers were marked and left out of the total with a star; students read it as a wrong sum | Said in words: "Question 9 is an extra answer. Your best five are counted." |
| Gradescope's [record](https://unpaywall.org/10.1145%2F3051457.3051466), [Crowdmark's pilot](https://www.crowdmark.com/wp-content/uploads/2022/11/CEEA-Conference-2016-Using-an-Online-Marking-System-for-a-Large-Class-Environment.pdf), a [timed trial, 2026](https://arxiv.org/html/2603.13083v1) | One question across all students, with marking points whose value can change later: 23 to 30 % less time. Vendors' 60 to 80 % has no evidence | The heart of the desk; we claim a quarter |
| [Ofqual, 2019](https://ofqual.blog.gov.uk/2019/03/05/14572/) | The chance of the "right" grade is 0.96 in maths and 0.55 to 0.6 in history and English | Markers will differ honestly on essays: show the distance, budget for third markings |
| [Kerala's public service commission](https://keralakaumudi.com/en/en/kerala/general/kerala-psc-orders-reevaluation-planning-board-answers-1773152) | Ten questions had never been given to any marker | Before marking opens, and again before results, every question of every script must have an owner |
| Pay and load in the manuals | ₹5 to ₹25 a script, 20 to 80 a day | Settings; pay is counted from what was closed and never typed. We pay no marker ourselves |

### 2.9 What AI may do with handwriting

| Source | What it says | What it means here |
|---|---|---|
| [IndicOCR's table, Sept 2026](https://huggingface.co/bodhan-ai/indic-ocr) | The best model reads 84 % of handwritten English words, 83 % of Hindi, 79 % of Marathi, 80 % of Tamil and 54 to 75 % of most other Indian languages | Enough to find a passage, never enough to give marks on. Each language opens after its own trial |
| [German law papers, 2026](https://arxiv.org/pdf/2605.21076) | With a scheme of points, agreement with people 0.91 on 16 structured papers, 0.60 on long open ones. Without the scheme, near chance. "Structure, not detail, drives performance" | Suggestions only per marking point, with the words relied on. Never a total, never for an essay |
| [Three UK universities, 2026](https://www.cam.ac.uk/stories/ai-university-essay-grading) | The same class as the person in 35 to 63 % of essays; good essays pulled down, weak ones up | The same |
| [A trial with 11 assistants, 2026](https://arxiv.org/pdf/2602.16820) | Suggestions shown point by point with the sentence marked, score boxes left empty: 88.7 % kept, 11.3 % changed, no time saved, more agreement between markers | The screen of a later milestone if the trial passes: the box stays empty until a person acts |
| [1,300 teachers, a wrong score on purpose](https://www.psypost.org/teachers-say-they-distrust-ai-but-still-accept-its-harsh-grading-mistakes-study-finds/) | They left 22 % more of a too-harsh error when told it came from AI | One script in ten is marked first and seen after; the trial measures whether suggestions move marks |
| [Instructions hidden in answers, 2026](https://arxiv.org/html/2606.03090) | They raised marks 56.9 % of the time on average across five AI graders | The quoted words must exist in the answer; text that speaks to the marker is flagged; no name is ever sent |
| Cost of a 24-page script, 1 Jan 2027 | Reading and suggesting: ₹3 with a small model, ₹36 mixed, ₹69 with a middle one; half overnight. A person is paid ₹20 to ₹30 | The trial runs overnight on small and mixed models |
| Data terms: [OpenAI](https://developers.openai.com/api/docs/guides/your-data), [Anthropic](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention), [Gemini](https://aistudio.google.com/docs/terms) | The first two do not train on what is sent, by default; Gemini's terms bar apps likely to be used by under-18s | The adapter stays one file; which model is a setting; Gemini only after a lawyer has read that clause |

### 2.10 Honest exams

| Source | What it says | What it means here |
|---|---|---|
| [Twente, 2021](https://www.scitepress.org/Papers/2021/103996/103996.pdf) (30 students) | Automatic flags found **none of six deliberate cheats**; a person found one | No score and no verdict. The list is short, for a person |
| [Louisville, 2022](https://www.frontiersin.org/journals/education/articles/10.3389/feduc.2022.881449/full) (357 students) | Darker-skinned students got about six flags a test against about one; no difference in cheating | Flags are themselves tested: random students stand in the same list unnamed as such, and the share of flags by phone model is watched |
| [CNIL, 2023](https://www.cnil.fr/sites/cnil/files/2023-09/recommandation_dispositifs_de_telesurveillance_des_examens.pdf) | Advises against reading gaze, typing rhythm or emotion; noting that a second person came in is less intrusive; always offer another way | HON-02 counts faces and nothing else. HON-05 offers another way, always |
| [Meazure Learning](https://www.meazurelearning.com/resources/proctoru-to-discontinue-exam-integrity-services-that-rely-exclusively-on-ai) | Only about 10 to 14 % of flagged sessions were ever looked at, so they stopped selling AI alone | The teacher says how many they can look at; the list is that long |
| [Windows' own documentation](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity) | A window can hide itself from screen capture | A web page cannot see an AI overlay or a second phone. We say so to institutes |
| [Answer similarity, 2025](https://ideas.repec.org/a/sae/jedbes/v50y2025i3p449-470.html); [Berkeley, 2024](https://arxiv.org/html/2407.07420v2) | Statistics after the exam find groups who answered alike, with known error rates | HON-04 works for everyone, under-18s too, with no camera |
| [NIST, 2019](https://nvlpubs.nist.gov/nistpubs/ir/2019/NIST.IR.8280.pdf) | Face recognition errs 10 to 100 times more for some groups | A person compares the start photo; no template is ever made |
| One learner's review, March 2026 | Looked at the clock in the notification panel and the test "was auto submitted" | Leaving the page counts only after five seconds; no test ends for it by default |
| 277 critical reviews about tests, of nine learners' apps (Apple's review feed for India, read by script on 1 Jan 2027; iPhone users only) | 28 % the app not working, 17 % payment or refunds, 15 % support that never answers | Reliability first. "Your answers are safe" always visible; refunds and replies before charts |

### 2.11 Law and tax that shape screens and prices

Not legal or tax advice. What is open goes to the lawyer or the accountant (§19), and every number here is a dated setting, so an answer changes a value and not the code.

| Source | What it says | What it means here |
|---|---|---|
| [DPDP Act](https://www.dpdpa.com/dpdpa-bare-act.html), section 9(3); [Fourth Schedule](https://www.dpdpa.com/schedule/schedule4.html); duties from **13 May 2027** | Children may not be tracked or monitored by behaviour. **A parent's yes does not lift that.** An "educational institution" is exempt for its own teaching or safety | Under 18: no camera, no record of leaving the page, no full-screen record, unless the workspace is a flagged institution. Whether a coaching institute counts is open: off until a lawyer says yes in writing. Proctoring is not sold as an extra for school, JEE or NEET series |
| [Rule 8(3)](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf) | Personal data is kept at least one year, then erased | Few pictures; open to reviewers until the appeal time ends, then locked; erased after the year (HON-06). Old sheets and papers follow the same clock (T8) |
| [IT rules of 2011](https://prsindia.org/files/bills_acts/bills_parliament/2011/IT_Rules_2011.pdf) until then, CNIL and the Act on notices | Ask first, say what for, let them withdraw as easily as they agreed | HON-05: one screen, never ticked beforehand, shown **before payment** too; "Not proctored" as the label for who says no |
| [Consumer Protection (E-Commerce) Amendment Rules, 2026](https://taxguru.in/corporate-law/consumer-protection-commerce-amendment-rules-2026.html), [government note](https://www.livelaw.in/pdf_upload/2026/09/15/press-release-press-information-bureau-700276.pdf); **in force since 1 Jan 2027** | Landline and mobile numbers for care and grievance; a copy of each complaint to who made it; the consumer helpline; the lowest price of the last 30 days beside a discount; the seller's name as large as ours on the invoice; a yearly self-check for dark patterns, on show | SEL-05. Must stand before the shop opens, so it is done then, whatever the order of the parts |
| [Rules of 2020](https://egazette.gov.in/WriteReadData/2020/220661.pdf) | A refund may not be refused when a service was faulty, not as described or late | "No refund once a test has been started" (M21 Q31) gains those exceptions; a published calendar is a promise (SEL-02) |
| [GST Council's circular 151](https://gstcouncil.gov.in/sites/default/files/2024-06/circular_refund_151.pdf) | Services for conducting exams are exempt when supplied to recognised schools and colleges; test series and coaching carry 18 % | Exams for an institution are a line of their own on the bill; the accountant confirms it for universities |
| [Razorpay Route](https://razorpay.com/docs/payments/route/faqs.md) | Splitting a payment to sellers opens above ₹40 lakh of yearly turnover | D12 stands until then |

### 2.12 Selling tests, and what else is asked for

| Source | What it says | What it means here |
|---|---|---|
| [Graphy](https://graphy.com/pricing), [Learnyst](https://www.learnyst.com/pricing) | A ₹299 series sold to 100 students (₹29,900): about ₹27,989 and ₹20,690 go to the platform in the first year. Ours takes ₹1,267 (own link) to ₹5,068 (marketplace) by D13 | The comparison goes on the sales page, with its date |
| [Allen's series](https://dlp.allen.ac.in/2026-27/testseries/testseries-jee-main-advanced.asp) | Sells a dated calendar, paper and computer tests in one rank list, and practice from mistakes | SEL-02, HAL-01, RES-02 |
| [OMRChecker](https://github.com/Udayraj123/OMRChecker) (MIT) | About 90 % of phone photographs and nearly all clean scans read right, by its author | Our own sheet with corner marks and a code; every doubtful bubble is shown to the teacher; no mark is written before they press |
| [ZipGrade](https://www.zipgrade.com/) | 100 papers a month free, $7 a year | It is a commodity by itself; the gain is one rank list with the online students |
| [WhatsApp's prices](https://developers.facebook.com/docs/whatsapp/pricing) | About ₹0.12 a service message in India, ₹0.14 with GST, paid by the sender | SEL-06 through the institute's own number only, as 01 §12.5 INS-06 already has it |
| [UPSC writing series](https://www.insightsonindia.com/2026/06/10/i-wil-2026-upsc-mains-test-series-write-5-answers-daily-and-get-evaluation-within-24-hours/) and [CA mock papers](https://caexams.in/) | ₹300 to ₹1,250 a paper marked by a person in 24 to 48 hours | WRT-04 lets a small teacher sell the same. The promised time is shown to the student |

## 3. Scope

### In

**Must** is built; **Should** is built in the same part when its data is there; every line was allowed by the owner on 1 Jan 2027 (D41) or follows from a law. **(found)** marks what the research added beyond his list: he may strike any of them before its part begins.

| Id | What | Priority | Part |
|---|---|---|---|
| **Exam service** | | | |
| EXM-09 | **Late answers.** Nothing a student wrote is dropped. What the service had not received at the end is kept on the device until the service names it, goes to the teacher as late answers, and the student is told how many and what happens. The test says whether they count by themselves or the teacher is asked | Must | 1 |
| EXM-10 | **A small paper.** A paper is compressed before it is locked; the teacher is told when pictures make it heavy | Must | 1 |
| EXM-08 | **One road.** Camera, file and code tests, and course tests without a time limit, are taken on the exam service; the older road through our server is removed (was **Could** in M20c; the owner's yes: D41) | Must | 4 |
| EXM-11 | **Ready before the bell.** What a device needs is made when the test is published and given on any visit before; a student's bank questions are drawn in the lobby, not at the start | Must | 4 |
| EXM-12 | **Hand-ins side by side.** 200 a second into the database instead of 20 | Must | 4 |
| EXM-13 | **Results as private files** for very large tests, given by the exam service | Should | tail |
| EXM-14 | **A borrowed phone.** A roll number and a PIN from the hall ticket open a test when the student's own phone is dead **(found)** | Should | 4 |
| EXM-15 | **A second way in**, outside Cloudflare, for an exam that cannot be held again **(found)** | Could | tail |
| **Questions** | | | |
| QST-01 | **What a question can hold.** Formulas, chemistry, pictures with a description, tables; a passage shared by several questions; an unfinished question can be stored and cannot be published | Must | 2 |
| QST-02 | **The sheet.** A test is written on its own page, like a paper, with the next empty line at the foot; values kept from the last question; the letter picks the right option; saved as it is typed; Undo; several questions changed at once | Must | 2 |
| QST-03 | **The papers a teacher has,** read for nothing on the teacher's own device: pasted text, Word files, typed PDFs, an Excel list, up to ten together, an answer key in a file of its own among them. Each question is Unread, or Unfinished with its remedy, and the original stands beside it | Must | 2 |
| QST-04 | **Photographs, scans and Hindi PDFs,** read by a model; every question looked at by a person before the test is published | Must | 2 |
| QST-05 | **Exam patterns.** Sections, marks and time of a named exam with its year and source, or the teacher's own. Marking schemes as data, several-answer tiers included; "answer any 5 of 7", a cut-off for a section, a pass mark **(found)** | Must | 2 |
| QST-06 | **Old Hindi fonts** noticed and turned into the Hindi phones can show, with a check | Should | 2 |
| QST-07 | **Shared from WhatsApp** or Files into Aaksharkul, on Android | Should | 2 |
| QST-08 | **On paper.** The question paper and its key as a PDF, in sets A to D, with a bubble sheet **(found)** | Should | 3 |
| **Bank** | | | |
| BNK-01 | **Fixed versions.** A question that was used is never changed: an edit makes the next version, and a past paper keeps its own | Must | 3 |
| BNK-02 | **States.** Draft, In review, Approved, Retired, with who wrote and who checked. AI drafts begin as drafts, and a second call solves each without the key | Must | 3 |
| BNK-03 | **Facts** from real use in plain words, with "Too early to tell" under 30 students | Must | 3 |
| BNK-04 | **A paper from a plan:** how many, how hard, from which chapters; gaps in the bank are named | Must | 3 |
| BNK-05 | **Sets and repeats.** Sets A to D of the same difficulty; a warning for twins and for a question used too recently | Should | 3 |
| BNK-06 | **Report a mistake, object to a key.** A student reports a question during the test or objects to a published key within the days the test allows; the teacher answers once for all, and the third of NTA's remedies joins the two we have **(found)** | Must | 3 |
| **Written exams** | | | |
| WRT-01 | **Pages.** "Photograph this page" under each written answer; straightened, made small and checked on the phone; sent one by one, straight to storage; a laptop's student scans a code and uses the phone | Must | 5 |
| WRT-02 | **Two clocks:** one to write, one to send. A late page is kept, marked late, and a person decides | Must | 5 |
| WRT-03 | **Hall booklets** with a code on every page, scanned in bulk and matched by it | Must | 5 |
| WRT-04 | **The marking desk.** One question across all students; marking points whose value can change for everyone; the scheme and the model answer beside the page; every page seen, every question marked | Must | 5 |
| WRT-05 | **Marks are added, never replaced:** one line for each script, question, marker and round | Must | 5 (its first half in 1) |
| WRT-06 | **Who marks is a setting:** one or two markers, when a third is called, which marks count, what happens after the result. 39 settings, three ready-made sets | Must | 5 |
| WRT-07 | **Markers are checked:** practice, a test, hidden scripts already marked, a senior who opens some again | Should | 5 |
| WRT-08 | **After the result:** the student's marked copy; a check of totals; a new marking where the institute allows it | Must | 5 |
| WRT-09 | **The AI trial** on answer pages: 150 scripts with names removed, its pass marks set before it starts, its suggestions never shown to a marker | Should | 5 |
| **Honest exams** | | | |
| HON-01 | **Three levels** with plain names; the first is for everyone, children too, and needs no camera | Must | 6 |
| HON-02 | **Faces counted** on the adult student's own device, one small picture a minute | Must | 6 |
| HON-03 | **The review list:** as many students as the teacher can look at, the strongest facts and a random share, unmarked | Must | 6 |
| HON-04 | **Answer sheets too alike,** found after the test, in plain numbers | Must | 6 |
| HON-05 | **Asked first, and another way:** notice and agreement before the first picture and before payment; "Not proctored" or a centre for who says no | Must | 6 |
| HON-06 | **Kept a year, then erased;** locked once the appeal time is over | Must | 6 (its first half in 1) |
| HON-07 | **Under 18:** nothing watches them unless the workspace is a flagged institution | Must | 6 |
| HON-08 | **Who sat it.** The start photo beside the enrolment photo, for a person; a short oral check for a sample; "Supervised at the centre" for shared computers **(found)** | Should | 6 |
| **Results and practice** | | | |
| RES-01 | **Results are final** at one clear moment; equal marks share a rank; NTA's percentile by name, when asked for **(found)** | Must | 7 |
| RES-02 | **Practise my mistakes:** a student's own wrong and skipped questions, until each was right twice | Must | 7 |
| RES-03 | **The report for a parent,** by a link or e-mail, sent by the student or the school | Must | 7 |
| RES-04 | **Where my time and marks went:** by topic and by question, for the learner **(found)** | Should | 7 |
| RES-05 | **Indian scripts on paper.** Hindi and the other scripts on every scorecard, certificate and PDF | Must | 1 |
| RES-06 | **Honest files:** the Excel holds drawn questions; a phone is told of its certificate; likeness by whole letters in every script | Must | 1 |
| **Paper in the same list** | | | |
| HAL-01 | **Paper answer sheets** read by the teacher's phone; doubtful bubbles shown; one rank list with those who sat it online | Must | 7 |
| HAL-02 | **Marks of a hall exam** entered in rows of boxes, the same list | Should | 7 |
| **Selling** | | | |
| SEL-01 | **A free sample test** in every series **(found)** | Must | 7 |
| SEL-02 | **The calendar:** which test opens when; a date published is a promise **(found)** | Must | 7 |
| SEL-03 | **The series page:** pattern, languages, syllabus, sample questions, whether a camera is needed | Must | 7 |
| SEL-04 | **Codes** for books and for bulk seats | Must | 7 |
| SEL-05 | **The seller rules of 1 Jan 2027** on our pages, invoices and complaints | Must | before the shop opens |
| SEL-06 | **The result by WhatsApp** from the school's own number (with INS-06) **(found)** | Should | 7 |

### Out

- **Anything that reads behaviour:** gaze, emotion, typing rhythm, voice, a cheating score, face recognition, continuous video, sound. Not now and not as a setting (§2.10).
- **A lockdown app.** It locks nothing on a phone we do not manage.
- **A detector of AI writing.** The best-known test called 61 % of honest essays by non-native writers machine-made ([Stanford](https://hai.stanford.edu/news/ai-detectors-biased-against-non-native-english-writers)).
- **AI that gives a mark,** an answer key chosen by AI, and AI suggestions shown to a marker before a trial has passed (WRT-09 is the trial only).
- **Tests that adapt to the student.** They need a measured bank several times the length of a test; looked at again when a customer has one.
- **A bank of past papers of ours.** They are others' work.
- **Hot spots, drag on a picture, drawing, audio answers.** No customer asks; each needs a second way for a student who cannot see. Recorded for later.
- **A chat that builds tests, a Word plug-in, templates to download, slash commands.** §2.4 shows why none saves time.
- **Live quizzes in class, badges, affiliates, subscriptions.** 01 §10.2 stands.
- **Payment of markers by us.** The institute pays; we count (§10.12, row 39).
- **LTI, an open API, an integration for schools' own systems.** Later, with a customer who uses one.
- **Nothing is bought or rented now** (D41): the Pro road from India, the 5,000 and 50,000 runs and the second way in wait in the tail.

## 4. Journeys

A number in brackets is what has to be typed, as in every milestone since M20 (R6).

### J1 · A phone with no connection at the end (EXM-09, Part 1)

1. Riya writes a test on her phone. At 10:52 the network goes. The page says "No connection. Your answers are kept on this phone." and lets her go on.
2. At 11:00 the time is over, on the phone too. The page closes the questions and says: "Time is over. Your last answers are still on this phone. They are sent as soon as there is a connection. Keep this page open." It names no number: only the service can say which of them it has.
3. At 11:07 the network is back. The phone sends them by itself, and the page says: "Handed in at 11:00. 4 answers reached us at 11:07, after the end. Your teacher decides whether they count." The phone forgets its copy only now, once the service has said that it has them.
4. If she closed the page meanwhile, they are sent the next time any page of Aaksharkul is open on that phone with a connection, the sign-in page among them, for as long as the service takes late answers (seven days). There is nothing to press. A short message of the app says that they have reached her teacher.
5. If her teacher gave more minutes while she was away, the questions come back when the phone hears of it, with what is left of them.
6. She is told when the teacher has decided, in the app and on her phone like any other change of a mark.

Typed: nothing. In a practice test, where the teacher chose "Count them", step 3 ends: "Late answers count in this test, unless the right answers were already out."

### J2 · The teacher decides on late answers (EXM-09, Part 1)

1. The hand-ins list shows a line above it: "3 students have answers that came after the end." with **Look at them**.
2. One of them, opened, begins with: "Came after the end (4). Their last answer before the end came at 10:52. These 4 came at 11:07, 7 minutes after the end. Nobody can prove when they were written. The page takes no answers once time is over, but a clever person could get round it." Below, each question with what stood before, what came late, and the marks with and without them: **62 → 66**.
3. **Count these answers** or **Leave them out**. Either can be changed later with a reason. From the list, **Count all** and **Leave all out** do the same for everyone who still waits, after a question that says how many. There is no Undo: the students are told at once, so a second thought is a change with its reason, like any other change of a mark.

Typed: nothing (a reason only when a decision is changed).

### J3 · Ten questions, typed (QST-02, Part 2)

1. **New test** asks for its name only [1] and opens its page on the Questions tab, the cursor already in the first empty line. Above it: "New questions get +4, −1, Section A, Kinematics · *Change*". Below the empty lines: **Or begin with papers you have**.
2. She types the question, Enter, the first option, Enter, and so on. Enter on an empty line ends the options. "Which one is right?" She presses **b**, then Enter. The question becomes one line of the paper, and the next empty one is open.
3. A formula: she presses **Formula**, types `v^2 = 2gh` and sees it drawn beside what she types; the signs for a fraction or a root stand in one row under it.
4. **Publish** says "10 questions, 40 marks, ready." Nothing was ever saved by hand.

Typed: the questions and their options. Marks, section and topic only when they change.

### J4 · Papers that exist (QST-03, Part 2)

1. He drops three files on the sheet: two papers and the key of one of them. **Your files** says what each one is ("Question paper", "Answer key of Progressions"); he can change that. A file that cannot be read says so beside its name, and what to do. **Read 3 files**.
2. "Reading 3 files on your computer…", a line for each file, and he can start with the first questions. In a few seconds: "50 questions came in. 3 are unfinished, 47 unread."
3. **Open question 7**: "No right answer yet. Which one is it?" with a, b, c, d. The next: "Options a and d are the same. Change one of them." The third: "This looks like part of the page: SPACE FOR ROUGH WORK." with **Cut it** and **Keep it**.
4. Then he reads the others, the piece of his own paper beside each. **Enter** says **This is right** and goes on.
5. His marks were printed as `[4, −1]` at the top of each section; they are already on every question.

Typed: what the papers did not have. About ten minutes for fifty questions.

### J5 · A printed paper, a scan, a WhatsApp message (QST-04, QST-07, Part 2)

1. On her phone she presses **Photograph a paper** and takes seven pages. Each is shown at once; a blurred one is asked for again. **Read 7 pages**.
2. "We are reading your 7 pages. You can close this; we tell you when it is done." Ten seconds to a minute a page.
3. She is back at J4's step 3, with the photograph of each question on top and what was read below it. They are confirmed one by one; there is no button for all of them.
4. On Android, with Aaksharkul on her home screen: in WhatsApp she holds the file, **Share**, **Aaksharkul**, then picks the test or **New test**. On an iPhone she picks the file from Files.

### J6 · The rules of an exam (QST-05, Part 2)

1. Under **Sections and marks** he picks **JEE (Main) 2026**: three subjects, two sections each, +4 and −1, three hours, 300 marks, filled in. The line says where it comes from: "From NTA's information bulletin of November 2025."
2. Or he makes his own: for each section a name, the kind of question, how many, the marks, what a wrong answer takes, and under **More rules** "Students answer **5** of 7". **Save as our own pattern** keeps it under a name for next time [1].
3. **Pass mark**, and **Least marks** and **Minutes** of a section, are fields more, empty by default.

### J7 · A question's life in the bank (BNK-01 to BNK-03, BNK-06, Part 3)

1. A question used in March is opened in June. Its panel says: "Used in 2 tests by 184 students. 62 % got it right. Strong students did better on it. Hardly anyone picks (c)."
2. **Edit** → he corrects a spelling mistake: "Is the question still the same?" **Only the writing changed** (its facts stay) or **It asks something else now** (a new version, facts from zero). The March paper keeps what its students saw.
3. Another question is marked "Please check the key: strong students chose (b), the key says (c)." He looks, and the key was wrong: **Put it right** as today, now with the third remedy.
4. In a university the question goes to **In review**; the Head approves it. A teacher alone approves their own.

### J8 · A paper from a plan (BNK-04, BNK-05, QST-08, Part 3)

1. **From a plan**: rows of boxes, one a line: *Kinematics, Easy, 4 questions, 4 marks* [3 a row; patterns fill them].
2. "28 of 30 found. Two hard questions are missing in Thermodynamics." with **Write them**, **Papers you have**, **Create with AI**.
3. **Sets A to D** makes four papers of the same difficulty. **Print** gives each with its key and a bubble sheet.

### J9 · An objection to the key (BNK-06, Part 3)

1. The key is shown after the test. Under question 14: **Object to this answer** until Tuesday. She writes why [1] and may add a picture.
2. The teacher sees one line for question 14: "9 students object, 7 say (b)." **Answer once for all**: keep the key, accept both, or leave the question out (full marks to everyone who appeared, or to everyone who attempted). The marks change once, with an audit line; each of the nine is told.

### J10 · The evening before and the bell (EXM-11, EXM-14, Part 4)

1. On any visit before the test the phone fetches what it needs and says "Ready on this phone." On the test's page: **Check my device**, a two-minute practice test that also tries the camera or a photographed page if the test needs them.
2. In the lobby: "You can begin at 10:00. Everything is on this phone." At 10:00 the first question is there within two seconds, even for a test drawn from a bank.
3. Her phone is dead. On her brother's phone she opens the address on her hall ticket and enters her ID and PIN [2]. She is where she was.

### J11 · Written answers (WRT-01, WRT-02, Part 5)

1. In the lobby everyone photographs one page to try it. "We can read this."
2. Under question 3: **Photograph your pages**. She takes two; they stand under the question as small pictures and go up at once. On a laptop the same place shows a code; she scans it and her phone becomes the camera.
3. At the end of writing: "Put your pen down. You have 30 minutes to send your pages. 9 of 11 are here." She drags one page to the right question and marks question 6 "Not attempted".
4. "All 11 pages received at 1:12 pm. Your receipt is 7F3K." A page that comes after the sending time is kept and marked late; J2 is its decision too.

### J12 · Marking (WRT-04 to WRT-07, Part 5)

1. The exam section opens **How this is marked** and picks a ready-made set: *One marker, a senior opens 10 % again*. Two questions are asked, because no start value is safe: which marks count when there are three, and whether a new marking may lower a mark.
2. They choose the markers and who marks which questions. "Every question of every script has a marker." Otherwise it names the one that has none, and marking cannot open.
3. A marker opens the desk: question 3, script 1 of 214, no names. The page on the left; on the right the marking points, each with a number. She presses **1**, **2**, **3**, **Enter**: 4 of 5, next script. **N** is "Nothing written". **Z** undoes.
4. After thirty scripts the chief decides that point 3 is worth 1½ and not 1. Every script already marked changes, with one audit line for each that moved.
5. A hidden script comes by that the chief had marked. She gave 2 where 5 was agreed: her next script waits until she has read the comparison.
6. Two markers differ by 18 of 100 where the rule says "more than 15": a third, who has seen neither, gets the script.

### J13 · After the result (WRT-08, Part 5)

1. The student opens her marked pages: marks by question, the points given, the comments, no examiner's name.
2. **Ask for a check**: "An answer was not marked" or "The sum is wrong", with the question [0 to 1]. Where the rules allow it, **Ask for a new marking**, with what it may do in one sentence: "Your mark can only rise" or "Your mark can also fall".
3. The fee, if the school asks one, is paid at the school and ticked there; we take none.

### J14 · An adult's exam with a camera (HON-01 to HON-08, Part 6)

1. The sales page says "This test uses your camera" above the price, with a link to what is taken and the other way to sit it.
2. Before the first picture, one screen: what is taken, who sees it, for how long, and that a person decides. **Use my camera** or **Sit without a camera**; neither is chosen beforehand. Without it her result says "Not proctored".
3. During the test a small sign says the camera is on. There is no counter of warnings and nothing ends the test by itself.
4. Afterwards the teacher is asked: "How many students can you look at?" 20. The list has 20 rows; five of them are there by chance and nobody is told which. Each row: what was noted, when, the question on the screen, the connection at that minute, the picture beside the one before.
5. For each: **Nothing here**, or **Ask the student**, who sees the same facts and writes an answer; then a decision with a name and a reason.

### J15 · Final, practised, reported (RES-01 to RES-04, Part 7)

1. **Results are final** lists what is still open (late answers, objections, checks) and then fixes ranks, certificates and messages at one moment.
2. A week later her Home says "12 of your mistakes are waiting." Ten minutes, one at a time, with the explanation. A question leaves the list after two right answers on different days.
3. **Send to my parent** makes a link that works for 30 days and can be taken back. A school can send it for every student whose parent's address it has.

### J16 · Paper in the same list (HAL-01, HAL-02, QST-08, Part 7)

1. The school prints the bubble sheets from the test. After the exam the teacher opens **Read paper sheets** on a phone and holds it over each one: a tick and the roll number, about two seconds.
2. "118 read. 6 have a doubt." Each doubt is shown as a picture with the question: two bubbles, a faint one, a crossed-out one. She decides; only then are there marks.
3. Written-paper totals of a hall exam are boxes in rows, as the university's marks are (M24).
4. One rank list, with "On paper" beside those who sat it there.

### J17 · Selling a series (SEL-01 to SEL-06, Part 7)

1. A series has dates: "Test 4 opens on 18 January". If a date passes and the test is not there, buyers are told and offered more time or their money.
2. The first test is the sample: free, no payment page, one press for who is signed in.
3. **Make codes**: 500 for a book, one use each, until 31 March [3]. A file to print. A student enters one [1] at the school's address and has the course.

## 5. Data model

Part 1's fields were read against the code on 1 January 2027 and are exact. Those of the later parts are the plan and are read against the code again when their part begins. Every new collection is tenant-owned and `tenantScoped`; every array has a limit (03 §2.3 S3). Nothing here stores a mark that was not worked out by a function of §10 or given by a person.

### 5.1 Part 1 · Late answers

**On the device** (`localStorage`, `lms-owed-<attempt>`, in place of the draft a test at the edge writes today): all that is needed to send the answers from any page. It is there only while something is owed, and is deleted once the service has said that it has everything. In Part 4 the journal takes its place.

| Field | Meaning |
|---|---|
| `ticket`, `socket`, `notAfter` | the kit's own: who sends, where to, and until when |
| `title`, `path`, `shared` | what a line about them names; on a shared computer nothing is shown |
| `items` | the questions owed, each as `Held`, the shape of a saved answer |

**The sitting** (the service's own store) and **the sealed sheet** (`lib/schemas/sitting.ts`, a file in R2) gain two fields. Without them they are from before this milestone, and stay good.

| Field | Type | Meaning |
|---|---|---|
| `heardAt` | ms | when the last answer that changed the sheet came, before the end; the start, if none did |
| `late` | `{ at, lastAt, items }` \| null | what came after the end, and what came for a section whose time was over: when the first and the newest arrived, and the questions as the device had them (`Held`). Never mixed into the sheet's own `items`. At most 200 questions; sheet and late answers together stay under a sheet's 2 MB |

**`submissions`** (changed)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `lateAnswers` | object | no | absent for nearly everyone. Written by the job that brings hand-ins in |
| `lateAnswers.heardAt`, `.arrivedAt`, `.newestAt` | Date | yes | as above: `heardAt`, `late.at`, `late.lastAt` |
| `lateAnswers.open` | boolean | yes | true while a decision is waited for: when they arrive, and again when more come after a decision |
| `lateAnswers.answers` | Map of `{ answer \| null, score? }`, at most the test's 200 questions | yes | what came late, checked like any answer (its type, its section, its options); null: the student emptied the question. `score`: what a person gave it while it counted, kept if it is left out again |
| `lateAnswers.before` | Map of `{ answer \| null, score \| null }` | no | there while the late answers count: what stood before, so that leaving them out again gives exactly that |
| `lateAnswers.decision` | `{ counted, at, by, reason }` | no | absent: nobody has decided. `by` is a user, or null when the test's own rule decided |

While the late answers count, they stand in `answers` and `scores`, and what was there before in `before`. So marks, results, files and figures read one place, as today. What comes after a decision waits beside it and changes nothing by itself.

Index (new): `{ assessmentId: 1, 'lateAnswers.arrivedAt': 1 }`, partial, where `lateAnswers.open` is true: the line above the hand-ins list, and its filter.

**The end of its files** (T8): `filesDeletedAt`, when the nightly clean-up deleted the attempt's sheet and the files in its answers, and `proctor.snapshotsDeletedAt`, the same for its camera pictures; null until then. Index (new): `{ workspaceId: 1, filesDeletedAt: 1, submittedAt: 1 }`.

**`assessments`** (changed): `lateAnswers`: `'ask'` (default) or `'count'` (the default of a quiz inside a course). It may be changed while the test runs; a change holds for what comes after it, and what already waits is decided by a person.

There is already a field `late` on an attempt: a hand-in after the closing time where the teacher allows that. It stays what it is.

### 5.2 Part 2 · What a question holds

In `itemDefinition` (`lib/models/assessment.ts`), so the test, the bank and the papers change together.

| Field | Today | Becomes |
|---|---|---|
| `prompt`, `explanation`, `second.prompt` | a rich-text document: paragraphs, lists, bold and the like | the same document with four more nodes: **`math`** `{ tex ≤ 2,000, block }`, **`image`** `{ key, alt ≤ 300, width, height }`, **`table`** with its rows and cells (at most 20 by 10), and `mhchem` inside `math` for chemistry |
| `options[].text`, `pairs[]`, `blanks[]`, `template` | a string | a string in which `\(…\)` is a formula. Everything else is shown as typed: there is no other markup |
| `options[].picture` | — | `{ key, alt, width, height }` or null: an option may be a picture, with or without words |
| `prompt`, `options[].text`, `answer` | required by the model | no longer: an unfinished question is stored as it stands. `itemProblems` (§10.3) says what is missing, and a test with a problem that blocks cannot be published |
| `aiDraft` | true for a draft of the AI nobody has read | **`unread`**: `'file'`, `'photo'`, `'ai'` or null. Who made the question, as long as nobody has said "This is right". `aiDraft: true` becomes `'ai'` (§13) |
| `partialCredit` | each question earns its share, or all or nothing | stays; **`partRule`** `'share'` (today's) or `'each'` (JEE Advanced, §10.5) says how, for several-answer questions |
| `origin` | — | `{ importId, page, box: [x, y, w, h], text ≤ 4,000 }`: the piece of the teacher's own paper beside the question. Dropped when the import's files go |
| `pin` | — | true on an option that must stay last ("None of the above"); set by itself (§10.3), changed by the teacher |

A formula is stored as it was written (TeX) and turned into HTML with MathML once, when the paper is packed or a page is shown; no phone loads a formula library. Pictures are uploads of purpose `question-picture` (§5.11). A question stays at most 100 KB and a test 12 MB, as today.

### 5.3 Part 2 · Sections, patterns and pass marks (`assessments`, changed)

| Field | Type | Meaning |
|---|---|---|
| `sections[].answer` | `{ count, of: 'best' \| 'first' }` \| null | "Answer any 5 of 7". Only for a section whose questions carry the same marks |
| `sections[].cutoff` | Number \| null | least marks in this section to pass |
| `passMark` | Number \| null | least marks in the whole test |
| `pattern` | `{ name ≤ 80, year, source ≤ 300 }` \| null | which exam's rules these are, and where they were read. Words only: the rules themselves stand in the sections |

`maxMarks` counts a section of "any 5 of 7" as 5 questions. A workspace's own patterns are a setting, key `examPatterns`: at most 20, each `{ name, durationMin, sections, passMark }`.

### 5.4 Part 2 · `paperimports` (new, `lib/models/paper-import.ts`)

One for each file a teacher brought in, or for the photographs of one paper, so that the original can be shown beside its questions, a long read survives a closed page, and the month's pages can be counted. Files read together share `batch`.

| Field | Type | Limits and meaning |
|---|---|---|
| `assessmentId` | ObjectId \| null | the test, or null for the bank |
| `by` | ObjectId | who brought it |
| `kind` | String | `paste`, `docx`, `pdf`, `xlsx`, `photos` |
| `batch` | ObjectId | the same for the files chosen together, ≤ 10; they are laid on the sheet in the order of `place` |
| `place` | Number | 0 to 9 |
| `keyOf` | ObjectId \| null | this file is the answer key of that one; null: a question paper |
| `name` | String | the file's name, ≤ 200 |
| `files` | String[] | keys of `paper-source` uploads, ≤ 60; none for a paste |
| `pages` | Number | 0 to 60; counted towards the month's pages only when a model read them |
| `state` | String | `reading`, `ready`, `failed` |
| `reason` | String | why it failed, a sentence for the teacher, ≤ 200 |
| `read` | `{ found, asked, model, tokensIn, tokensOut }` | what came out of it, and what it used |

Indexes: `{ workspaceId: 1, assessmentId: 1, createdAt: -1 }` (the sheet), `{ workspaceId: 1, createdAt: 1 }` (the month). Its files and the `origin` of its questions are dropped 30 days after the test was published, or after nobody has opened the import for 30 days: two rows more for `KEPT_DAYS` and `pastFiles` (T8).

### 5.5 Part 3 · The bank

**`questionBank`** (changed): the question's identity and the copy people work on.

| Field | Type | Meaning |
|---|---|---|
| `state` | `draft`, `review`, `approved`, `retired` | only `approved` is offered to a test or drawn |
| `version` | Number, from 1 | the version the working copy is, or will be once it is used |
| `subject` | String ≤ 60 | above the topic there is today |
| `checkedBy`, `checkedAt` | | who approved it |
| `source` | String ≤ 120 | where the question comes from ("Own", "School exam 2025") |
| `textKey` | String, 16 hex | a hash of its words without spaces, case and order of options: twins share it (§10.9) |
| `facts` | `{ n, rightPct, apart, hardly, tests, lastUsedAt }` | added up from `questionfacts` by the job that settles results; never typed |

**`questionversions`** (new): `{ questionId, n, question, change, by }`. `question` is the whole `itemDefinition`; `change` is `'writing'` or `'meaning'` (§10.7). Written once, when version n is first used by a published test, and never changed. Unique `{ questionId: 1, n: 1 }`.

A test's question gains `from: { questionId, version }`, so a test, its papers and its facts all name the same fixed thing.

**`questionfacts`** (new): one row for each question, version and test.

| Field | Meaning |
|---|---|
| `questionId`, `n`, `assessmentId` | unique together; the whole row is written again when that test's results change, so a repeat adds nothing |
| `takers`, `answered`, `right` | counts |
| `top`, `low` | `{ n, right }` of the best and the weakest 27 % of that test, as `itemAnalysis` already groups them. Counts add up over tests; a correlation would not |
| `picks` | `[{ optionId, count }]`, ≤ 8 |
| `secs` | `{ sum, n }` |

Index: `{ workspaceId: 1, questionId: 1, n: 1 }`.

**`questionreports`** (new): a student says a question has a mistake, or objects to a published answer.

| Field | Limits |
|---|---|
| `assessmentId`, `itemId`, `userId`, `kind` | unique together; `kind` is `mistake` (during or after the test) or `objection` (after the answers are out) |
| `says` | the option they hold right, or null |
| `text`, `picture` | 1 to 500 characters; one picture |
| `answer` | `{ decision: 'kept' \| 'corrected', note ≤ 300, by, at }`, written for all of a question at once |

Index: `{ workspaceId: 1, assessmentId: 1, itemId: 1 }`. A test gains `objectionsUntil` (Date or null), `plan` (rows `{ subject, topic, difficulty, count, marksEach, negativeEach }`, ≤ 40) and `sets` (`{ count: 2 to 4, seed }` or null: the order of each set is worked out, never stored).

### 5.6 Part 4 · On the device and at the edge

Nothing new in MongoDB but what §5.9 names for the camera. The pieces:

| Where | What | Life |
|---|---|---|
| The phone, IndexedDB `exam` | `kits` (one a test), `papers` (the locked file, by its hash), `journal` (each change, by attempt and counter), `shots` (pictures and pages waiting to go) | until the service has said that it has every answer and every file; then nothing is left. The journal takes the place of Part 1's `lms-owed` |
| The sitting (one Durable Object an attempt) | as today, with the questions it drew **stored** the first time; `events` of the camera kind ≤ 200, names of pictures ≤ 200, runs of a program ≤ 200 | 30 days after the hand-in |
| The room | in parts of about 500 students each (one part under 500, 64 at 32,000, 128 from 64,000), written into the kit, so a test never changes its parts; for a test with hall tickets, a keyed hash of each roll number and PIN | until the last window closes |
| R2 | the locked paper, plain and small (§8.2), the pool, the sheets, answer files, pages, pictures | §11, by the year's rule |

A hall ticket's PIN is six digits worked out from the attempt and a key only our server holds, printed on the ticket and never stored.

### 5.7 Part 5 · Pages of a written exam

**`assessments.written`**: `{ how: 'typed' | 'pages' | 'booklet', sendMin, lateUntilMin, helpPhone ≤ 20 }` or null. `sendMin` is the second clock (§10.11).

**`submissions`** (changed)

| Field | Type | Limits and meaning |
|---|---|---|
| `pages` | array ≤ 60 | `{ n, itemIds ≤ 10, key, w, h, bytes, sha256, takenAt, arrivedAt, late, unclear }`. `takenAt` is the phone's word and is shown as such; `arrivedAt` is ours |
| `notAttempted` | itemId[] ≤ 200 | questions the student marked so, or a marker found empty: never the same as 0 marks |
| `receipt` | String | four to six letters and digits, shown with the count of pages |
| `booklet` | `{ code, set }` \| null | the random code on the pages of a printed booklet. Which student it is, is worked out from the attempt (§9.5); a spare one is given to a student by hand |
| `toMark` | String[] ≤ 200 | which question still needs which marker (`<itemId>:<round>`), so "the next script" is one indexed read |

Index: `{ assessmentId: 1, toMark: 1, _id: 1 }`.

### 5.8 Part 5 · Marking

**`markingplans`** (new; one a test, `_id` is the test's)

| Field | Limits and meaning |
|---|---|
| `settings` | the 39 of §10.12, checked by one Zod schema; `setName` says which ready-made set they began from |
| `questions` | ≤ 60: `{ itemId, points ≤ 30 [{ id, text ≤ 200, marks, kind: 'gives' \| 'takes' }], markers ≤ 50, seniorId }` |
| `hidden` | ≤ 100: answers already marked, `{ submissionId, itemId, points, marks, use: 'practice' \| 'test' \| 'hidden' }` |
| `state` | `draft`, `open`, `closed`; fixed once the first script is marked, and then a change needs a reason |

**`markings`** (new; only ever added to)

| Field | Meaning |
|---|---|
| `submissionId`, `itemId`, `markerId` | |
| `round` | `first`, `second`, `third`, `senior`, `again` (after the result), `practice`, `test`, `hidden` |
| `points` | the ids pressed, ≤ 30 |
| `adjust` | `{ marks, why ≤ 200 }` or null: what the points do not cover |
| `nothing` | true: "Nothing written". Then there are no marks, which is not 0 |
| `marks` | worked out from the points when it is written and worked out again when a point's value changes (§10.13) |
| `notes` | ≤ 20 `{ page, x, y, text ≤ 300 }` |
| `secs`, `at` | |
| `replaces` | the marking it corrects, within the time a marker has to correct |

Indexes: `{ submissionId: 1, itemId: 1 }`, `{ assessmentId: 1, markerId: 1, at: -1 }`, `{ assessmentId: 1, itemId: 1, points: 1 }` (everyone who was given a point, when its value changes). The mark that counts stays where it is today, in `submissions.scores`; the rules of the plan write it there when a script's rounds are complete.

**`markrequests`** (new): `{ submissionId, itemId, userId, kind: 'copy' | 'check' | 'again', says ≤ 500, feePaise, feeAt, feeBy, due, was, now, decision, reason, by, at }`. Index: `{ workspaceId: 1, assessmentId: 1, decision: 1, due: 1 }`.

### 5.9 Part 6 · Honest exams

| Where | Field | Meaning |
|---|---|---|
| `assessments.proctoring` | `level: 1 \| 2 \| 3` | 1 for every test. 2 watches (the fields of M04b, with `hardLimit` and `penaltyEach` 0 unless the teacher sets them). 3 adds the start photo and the oral check |
| | `without: 'label' \| 'centre' \| 'none'` | what somebody who says no to the camera can do; `none` must say "camera needed" on its sales page |
| `submissions.proctor` | `agreement: { notice, language, at, camera }` | the version of the words they read, and what they chose |
| | `faces: { looks, none, several, slow }` | counts; `slow` says that the phone could only look seldom, so that few looks are not read as good behaviour |
| | `events[].secs` | how long it lasted |
| | `label: 'not_watched' \| 'watched' \| 'centre'` | printed on the result |
| `reviewlists` (new; one a test) | `size` 5 to 100, `madeAt`, `madeBy`; `rows` ≤ 100: `{ submissionId, why ≤ 10 [{ kind, at, secs, itemId, picture, before, other }], random, asked, said ≤ 1,000, decision, reason ≤ 500, by, at }` | `random` is never sent to a browser; it is counted only after the decisions (§10.15) |

Alike answer sheets are rows of the same list, with `other` naming the second sheet.

### 5.10 Part 7 · Final, practice, parents, paper and codes

| Where | Fields |
|---|---|
| `assessments` | `finalAt`, `finalBy`; `percentile: 'ours' \| 'nta'` |
| `submissions` | `via` gains `'paper'` (a bubble sheet read by a phone) and `'hall'` (marks typed after a hall exam); `doubts` ≤ 200 `{ itemId, kind, picture, chosen }` until the teacher has settled them |
| `mistakes` (new) | one for each student and question: `{ userId, itemId, paperId, submissionId, subject, topic, rightDays 0 to 2, tries, lastAt, nextAt }`. Unique `{ userId: 1, itemId: 1 }`; index `{ workspaceId: 1, userId: 1, nextAt: 1 }`. Gone when `rightDays` is 2 |
| `reportlinks` (new) | `{ userId, by, tokenHash, covers: { assessmentId } \| { from, to }, expiresAt, revokedAt, opens }`. Unique `tokenHash`; removed by itself 30 days after it ended |
| `accesscodes` (new) | `{ batchId, name ≤ 80, gives: { listingId }, codeHash, seats 1 to 5,000, used, until, stoppedAt, madeBy }`. Unique `{ codeHash: 1 }`; index `{ workspaceId: 1, batchId: 1 }`. Who used one is on the order or enrolment it made, as with a coupon |
| `testseries` | `sampleId`; `calendar` ≤ 100 `{ testId, title ≤ 160, on, syllabus ≤ 300, movedAt }` |
| `listings` | `prices` ≤ 60 `{ paise, from }`: the lowest of the last 30 days is read from it and never typed |

### 5.11 Files

Kinds of upload added to 03 §4.4. Each goes straight from the device to R2 by a presigned link, in the one private bucket, and is known to the sweep.

| Purpose | What | Most | Who may read it |
|---|---|---|---|
| `question-picture` | WebP, JPEG or PNG, made small in the browser: at most 1,600 pixels | 300 KB | who may edit the question; a student only through the paper |
| `paper-source` | the teacher's Word file, PDF or photographs | 25 MB; a photograph 1 MB | who edits the test |
| `answer-page` | one photographed page, WebP or JPEG | 1 MB (usually under 300 KB) | the student, the plan's markers and seniors, whoever manages the exam |
| `answer-file` | as today, now sent through the exam service's links | 25 MB | the same |
| `proctor-snapshot` | as today, smaller: 320 × 240 | 60 KB | the plan's reviewers; closed after the appeal time, erased after the year |
| `sheet-doubt` | the cut-out of one doubtful row of bubbles | 60 KB | who manages the test |
| `objection-picture` | one picture with an objection | 1 MB | who manages the test |

## 6. Permissions and modules

| Key | Gates |
|---|---|
| module `tests`, `assessments` | the sheet, patterns, late answers, pages and the desk: a test of its own needs the first, a quiz or an assignment in a course the second |
| module `lab` | code questions, now on the exam service too |
| module `proctoring` | levels 2 and 3, and only where `monitoringAllowed` says yes for that student (HON-07). Level 1 is part of every test and needs no module |
| module `ai` | reading photographs, scans and scrambled PDFs; drafts; the trial. Reading typed text, Word and clean PDFs needs no module: no model is asked |
| module `store` | codes, the sample, the calendar on a public page |
| module `batches` | reports sent to the parents of a whole batch |
| `tests.create`, `tests.manage`, `bank.manage` | as today. Whoever may change a test may decide on its late answers |
| **`bank.review`** (new, Part 3) | approving and retiring a question somebody else wrote. Asked for only where the workspace turned on "A second person approves questions"; without it a teacher approves their own. Presets: Owner, Admin, Head of department |
| **`marking.manage`** (new, Part 5) | the plan of an exam: its 39 settings, who marks what, hidden answers, opening and closing, requests after the result. Presets: Owner, Admin, Head of department (in their department). A course's teacher has it for their own course's tests |
| **`marking.mark`** (new, Part 5) | being named as a marker. By itself it opens nothing: a marker sees the questions a plan gives them, without names, and nothing else of the test. Presets: Owner, Admin, Teacher, Head of department, Assistant |

A new kind of person, **Marker**, is not made: a school that invites outside examiners copies a preset and ticks `marking.mark` alone (01 §7.3, custom roles). A student's screens ask for no permission; they show what belongs to the viewer.

## 7. Screens

Patterns from 04-UX §2, controls from 04-UX §3. Every screen has one main button (UX-25), and its main information and button on the first screen at 1366×768 and 360×800 (UX-21). **No screen of Parts 2 to 7 is built before the owner has seen it drawn** at 1440, 834 and 390; what stands here is what the drawing must hold. Part 1 changes words and adds one section to a page that exists, in the looks there are.

Exceptions, which go into 04-UX §6 and §2 and 03 §6.3 with the task that builds the screen. The six of the question sheet were allowed by the owner on 2 Jan 2027, for that page alone:

| Screen | Rule | Why |
|---|---|---|
| The question sheet | UX-22 | fifty questions are longer than two screens. A question is one line, 25 at a time, and the sheet's own line with the count and **Contents** stays in view |
| | UX-12 | a question opens where it stands, between its neighbours, and not in a side panel: a paper is read in its order |
| | UX-15, UX-20 | no right answer is chosen beforehand: one nobody gave would mark a whole class wrong |
| | UX-18 | a question in two languages stands side by side, so that both can be compared |
| | 04-UX §2 | the panel **Sections and marks** is wider than others (42rem): a section is one row of boxes |
| | 03 §6.3 | its boxes are ruled lines and not frames: the page is a paper |
| The marking desk | UX-06 | one more full-screen editor, where somebody works for an hour. Asked for with its drawing (Part 5) |

### 7.0 Our own names, and one look with the whole app

The owner, 2 January 2027, while Part 1 was being built: "we should have our own naming convention more user friendly more ui ux and mostly this is the part of the whole system and should have ui ux inspired from top websites from the awwars". It binds every screen of this milestone:

- **One name for one thing, in the words a teacher or a student would use**, and the same name in every menu, button, message and file (UX-32). These are ours: *question sheet*, *Papers you have*, *Photograph a paper*, *Copied text*, *Your question bank*, *Create with AI* · *Unfinished* (with what is missing), *Unread*, *This is right* · *Contents*, *New questions get*, *Write question 11*, *Details*, *Choose several* and *Done choosing* · *Sections and marks*, *Students answer 5 of 7*, *Save as our own pattern* · *From a plan* · *Objections and mistakes* · *Check my device* and *Ready on this phone* · *Photograph your pages*, *receipt* · *marking desk*, *marking points*, *How this is marked* · *review list*, *Sit without a camera* · *Results are final* · *Practise my mistakes* · *Where my time and marks went* · *Send to my parent* · *Read paper sheets*, *Doubts* · *Codes*, *I have a code* · *Came after the end*. A new one is added here with the screen that first uses it.
- **It is a part of Aaksharkul, not a product inside it.** Every screen uses the app's own shell, cards, colours, type and pictures (04 §4, 03 §6), so nobody can tell where "the exam part" begins.
- **The ideas come from award-winning sites**, from Awwwards first: how type, space and movement guide the eye. Each drawing names the site or design behind each of its parts, as with M20 to M25. It is never drawn after another exam product's screen.
- **Checked before he sees it:** the screen's words and layout against other exam products we know, and against 04-UX rule by rule.

### 7.1 Late answers (Part 1)

**The page where a test is taken** (`/take`, as it is).

- *No connection while writing:* as today, "No connection. Your answers are kept on this phone."
- *Time over with answers still here:* the questions close. Heading "Time is over." Under it: "Your last answers are still on this phone. They are sent as soon as there is a connection. Keep this page open." A small line shows that it is trying. No button: there is nothing to press. When the phone hears that more minutes were given, the questions come back.
- *Handed in with late answers:* "Handed in at 11:00" · "4 answers reached us at 11:07, after the end. Your teacher decides whether they count." or, when the test counts them by itself, "… Late answers count in this test, unless the right answers were already out." Main button as today (**Back to the test**). On a shared computer the sign-out waits until nothing is owed, and the sign-in page then says the same.
- *A change that came after its section's time:* "The time for that section is over. Your last change there goes to your teacher, who decides whether it counts." A section the student left for good before its time was over stays as it was left, and the page says so.
- *The seven days are over, or the service no longer knows the attempt:* "Your last 2 answers could not be sent. Show this page to your teacher."

**Every other page, the sign-in page among them:** answers still on the device are sent in silence. A short message, the app's own, then says "4 answers of Unit test 3 reached your teacher." Only the student whose answers they are sees it, and nobody on a shared computer.

**The test's own page**, for its student: while the device holds answers and has no connection, "Your last answers are still on this phone. They are sent as soon as there is a connection." With one they are on their way, and there is nothing to say. Once they are here: "4 answers came after the end. Your teacher has not decided yet.", "… They count." or "… They do not count.", with the reason if there is one. When the seven days are over: "Your last 2 answers could not be sent in time. Show this page to your teacher." with **Delete them**, which asks first (UX-27).

**The hand-ins list** (UX-12), for whoever manages the test: above the list, one line: "3 students have answers that came after the end." with **Look at them** (a third choice of the filter "Late", "Came after the end", in the list's address: UX-14), **Count all** and **Leave all out**. Both ask first, name how many and say that the students are told at once (UX-27). A row that waits carries a small badge, "Came after the end".

**One student's hand-in**, the page that opens from the row as today: a section "Came after the end (4)" is the first thing on it while nobody has decided, and a closed one afterwards.

- "Their last answer before the end came at 10:52. These 4 came at 11:07, 7 minutes after the end.", and ", the last at 11:09" when they came over a minute or more. If none came before: "Nothing came before the end." A test our own server took knows only when the page was last heard from: "Their device was last heard from at 10:52."
- "Nobody can prove when they were written. The page takes no answers once time is over, but a clever person could get round it."
- One row for each question: its number, "Before", "Came late", and what it changes in marks. A written answer opens in place. An answer to a section whose time was over earlier says "after Section A's time".
- The sum, large: **62 → 66**. With a written answer among them: "Not in these marks: question 30, still to be marked."
- Buttons **Count these answers** and **Leave them out**; neither is the main one, since neither is the usual answer (UX-25: the page's main button stays what it is today). After a decision: "Counted by Asha Nair on 1 January, 11:40" with **Change**, which asks for a reason (one text area, required). Where the test's own rule decided: "Counted by the test's own rule on …". When more came after it: "More came at 11:30, after that.", and the same two buttons again.
- While the class's marks are locked there are no buttons: "Marks for this course are locked."
- A test's helper reads all this and does not decide.

**The test's settings**, in "While they take it": "Answers that arrive after the end" as two radio buttons (UX-15): "Ask me" (filled in), "Count them". Help line: "A phone can lose its connection in the last minutes. Its answers arrive later." It can be changed once students have started, as the title and the dates can, and holds for what comes after the change: what waits already is decided by a person. The page behind shows it as "Answers after the end".

### 7.2 The question sheet (Part 2)

Drawn at 1440, 834 and 390, and approved on 2 Jan 2027 (T10). It is built as drawn.

- **Where:** the first tab, **Questions**, of a test's page, which stays as it is around it: the app's sidebar and top bar, the test's head with **Publish**, its other tabs. The same for a test of its own (`/tests/[aid]/edit`) and a quiz in a course (`/courses/[offeringId]/assessments/[aid]/edit`), in every kind of workspace that has the module. Component `components/question-sheet.tsx` (client). Who: whoever may change the test; whoever may only see it gets the same paper to read. Region: live.
- **The sheet** is a card like every other, with a margin line down its left where the numbers stand, and ruled lines. **Its own line** stays under the top bar while the page scrolls: "Saved", "Saving…" or "No connection, kept on this computer" · "3 unfinished", which opens the next of them · "50 questions · 200 marks" · **Write question 51** · **Contents** · **More** (Papers you have, Sections and marks, Choose several, Print).
- **A question is one line:** its number, its first words, **Unfinished** with a sign or **Unread** where it is, the letter of the right answer, its marks. It opens where it stands, with its words, options and right answer on ruled lines, its handle in the margin, **Formula**, **Picture** and **Details** (kind of question, level, outcome, explanation, a second language), and its menu: Move up, Move down, Save to the bank, Delete. 25 stand on the page, then **Show the next 25**.
- **The empty line at the foot** is the next question. Above it: "New questions get +4, −1, Section A, Kinematics · *Change*", a small window. It is nothing else than the paper going on: no bar at the foot of the window, no bubble, no send button. Under it stands **Papers you have**, with what it takes in one line.

| Key | Does |
|---|---|
| Enter in the question | the first option |
| Enter in an option | the next option; on an empty one, "Which one is right?" |
| a to h, or 1 to 8 | that option is right; Enter, and the next empty line is open |
| Enter on a question brought in | **This is right**, and on to the next |
| Alt + ↑, Alt + ↓ | the question up or down (also in its menu) |
| Ctrl or ⌘ + Z | Undo |
| Esc | closes the question |

- **An empty test** shows the first empty question and, under it, **Or begin with papers you have**: the button **Choose from this computer**, what each kind is for ("Word, PDF and Excel: typed papers and lists, read on this computer at once" · "Photographs and scans" · "An answer key: in a file of its own, or at the end of the paper" · "Copied text"), and **Without a paper**: Your question bank, Create with AI. Later the same stands in the window **Papers you have**. Files dropped anywhere on the page are taken: "Drop 3 files on the sheet".
- **Your files:** a row for each: its name, its kind and pages, **What it is** (a dropdown: Question paper, or Answer key of one of the others), and a menu with Move up, Move down and Take out. One that cannot be read says why and what to do, and holds up no other. **Read 3 files**.
- **While it reads:** "Reading 3 files on your computer…", a line for each file, **Stop**. The first questions can be opened meanwhile. Then, over the paper: "50 questions came in. 3 are unfinished, 47 unread.", from which file each came, and **Open question 7**.
- **A question brought in** opens as a card with what it asks as its heading and the answers as buttons (§10.3), and the piece of the original beside it, above it on a phone. The original is enlarged by pressing it. "Unfinished, 1 of 3" says how many are left.
- **Contents** is a side panel, on a phone from below: what is unfinished with its reason, then the sections with their questions, 25 to a line, and **Go to question**.
- **Several at once:** **Choose several** puts a tick box before each line, and in place of the sheet's own line, on a phone at the foot: "12 chosen" · Choose all 50 · **Change marks**, **Move**, **Delete**, each with Undo · **Done choosing**.
- **Sections** are headings on the paper with what they hold ("One answer, 20 questions"), and a menu: Add a passage, Change what is drawn, Sections and marks, Delete this section. A passage stands under its heading with **Edit**. Questions drawn from the bank are one line, "5 questions drawn from your bank, others for each student", with **Edit**.
- **On a phone** the same, one column: the letters in a row of four, 44 px high; **Next question** at the foot while one is written, else **Write question 11**; the question's problem with its remedies at the foot, by the thumb; **Photograph a paper** first among the papers.
- **Controls** (UX-15): marks and "Taken off if wrong" are number boxes without arrows; the level three radio buttons; the outcome and the kind of question dropdowns, with one answer filled in (UX-20).
- **Publish** with something open says "Not ready for students yet", names what it is and leads to the first; what does not stop it ("12 questions have no explanation") is said as such.

**Sections and marks** opens a side panel over the sheet: **Exam pattern** (a dropdown: "No pattern", "JEE (Main) 2026", …, the workspace's own) with its source under it, then the sections as rows of boxes (name, kind of question, questions, marks, taken off), each with **More rules** ("Students answer 5 of 7", least marks, minutes, "No going back once a student leaves it"), then the time and the pass mark. **Save as our own pattern** asks for a name.

**A formula** is written in the box itself: as typed on the left, as students see it on the right, and under them one row of signs (fraction, root, power, sum, arrow, Greek letters) with **More signs**. Enter puts it in.

**What the sheet keeps** of today's page: passages, questions drawn from the bank, a section without going back and with its own time, drafts by AI read one by one, marking points, part marks, the thinking level, a second language, code questions with their tests. Nothing a test can hold today is lost (T13's own list).

**In the bank** there is no order and no section, so there is no sheet: its window for one question holds the same lines as an open question of the sheet. That window is not drawn yet; the owner sees it before T13 builds it.

### 7.3 The bank (Part 3)

- The list as it is (UX-12), with two filters more (State, Subject) and one column more: "62 % right · 184 students", or "Too early to tell". Six columns at most (UX-23).
- **A question's panel:** the question as students see it; "Used in 2 tests by 184 students"; its facts as sentences (§10.8); "Please check the key" as a notice when it applies, with **Look at the answers**; its versions as a closed section, each with its day and who; then **Edit**, which opens the window of one question (§7.2).
- **Saving a change to a used question** asks once (a short confirm): "Is the question still the same?" **Only the writing changed** · **It asks something else now**.
- **In review** (only where the workspace asks for a second person): a filter with its count; **Approve** and **Send back** with a reason, one by one or several at once.
- **From a plan** (a side panel over the sheet, with its own address, UX-14): rows of boxes, one line each, "Subject", "Topic", "How hard", "How many", "Marks"; under them "28 of 30 found" and what is missing with its three ways out. Main button **Fill the paper**. Every filled question can be exchanged for another by one press.
- **Print:** a window with what to print (the paper, the key, bubble sheets), how many sets (1 to 4, radio buttons), and the language; **Make the files**.
- **Objections and mistakes:** a tab of the results page with one line for each question ("9 students object, 7 say (b)"), most first; the panel lists what was written, without names until **Show names**; **Answer once for all** is the correction window of M20b with one remedy more.

### 7.4 The marking desk (Part 5)

- Pattern: full-screen editor (UX-06), route group `app/(marking)`: `/marking` (what is waiting for me), `/marking/[aid]/[itemId]`. Component `components/marking-desk.tsx` (client). Who: the plan's markers and seniors. Region: live.
- **Top bar:** "← My marking" · "Question 3 · 12 of 214" · how this marker stands ("Your last checks agreed") · **How this is marked** (the scheme, the model answer) · the main button **Next script**, which is the Enter key.
- **Left, two thirds:** the pages of this answer, in order, fitted to the width; the same zoom and place for each script. The pages of the whole script are one press away. Nothing is ever drawn over the writing without being asked for.
- **Right:** the question in short; the marking points, each with its number, its words and its value; the sum, large; **Nothing written**; **Something else** (a mark up or down with a reason); **Add a note**. The model answer is a closed section that opens by **M** and stays open.
- **On a tablet** the points stand under the page; on a phone marking is possible but one answer at a time, and the page says that a larger screen is easier.

| Key | Does |
|---|---|
| 1 to 9, then 0 | give or take back that point (from the tenth on: Shift with the number) |
| Enter | keep this, next script |
| N | nothing written |
| Z | undo the last press; after Enter, back to the script before |
| ← → | the page before, the next page |
| M | the model answer |
| C | a note on the page |
| R | this page cannot be read: a reason, and the script goes to whoever manages the exam |

- **Changing a point's value** (only for the chief of that question): the box beside the point, then "This changes the marks of 30 scripts already marked. 12 go up, 0 go down." **Change it**.
- **A hidden script outside the tolerance:** the desk stops with both markings side by side, "The agreed mark is 5. You gave 2.", and **I have read this**. No sound, no red page.
- **How an exam is marked** (`marking.manage`, a page with read-only sections and Edit, UX-01, UX-02): "Who marks", "Which marks count", "Checks", "After the result", "Times". It begins from one of three ready-made sets, as radio buttons in cards, and asks the two questions without a start value first. **Open marking** is refused in words while a question has no marker.
- **Progress** for the chief: for each question, how many are waiting, in first, second and third marking; for each marker, how many, seconds each, and how the checks went. Six columns (UX-23).

### 7.5 The lobby and "Check my device" (Part 4)

- The lobby as it is, with one line that says how this device stands: "Ready on this phone." or "Getting the test ready…", and, if the camera or pages are needed, what was tried.
- **Check my device**, on the test's page and in the lobby: a two-minute practice test of four questions with the same page, which also switches the connection off and on for a few seconds, takes one picture or one page if the test needs it, and ends with "This phone is ready." or what to do. It writes nothing but the times it measured.
- **On a borrowed phone:** `/take/<test>` asks for "Your ID" and "PIN on your hall ticket", two boxes with numbers and letters large enough for a phone (UX-30, UX-37). Wrong or unknown say the same words (UX-38).

### 7.6 Pages of a written exam (Part 5)

- **Under a written question:** "Photograph your pages" with the camera, or "Choose pictures"; the pages as small pictures with their number, a tick when they are safe with us, and **Take it again**. On a laptop also "Use your phone as the camera": a code to scan.
- **After a photograph:** the page straightened, full width, "Can you read every line?" with **Yes, keep it** and **Take it again**. A page that seems blurred or dark says so first.
- **The second clock:** "Put your pen down. You have 29:41 to send your pages." Then the list of questions with their pages; a page is moved to another question by a dropdown beside it (and by dragging). "Not attempted" is a tick box of each question. Main button **Finish**, once every page listed has arrived; otherwise it says how many are on the way.
- **The receipt:** "All 11 pages received at 1:12 pm. Your receipt is 7F3K." It is also sent by e-mail and shown on the test's page.

### 7.7 The review list and the agreement (Part 6)

- **Before the first picture**, one screen, in the language the student chooses: a table of four rows (what, why, who sees it, how long), "A person decides, never the software.", and two buttons of the same size, **Use my camera** and **Sit without a camera**. Neither is filled in or larger. **Take back my yes** stands in the same place afterwards.
- **While writing:** a small camera sign with the word "Camera on". No counter.
- **The list** (`/tests/[aid]/monitor` after the test): first "How many students can you look at?" with a number box; then rows of name, what was noted in words, and how it stands. A row opens the panel: for each thing noted, when, the question on the screen, the connection at that minute, the picture and the one before it. **Nothing here** · **Ask the student** · after an answer, **Nothing wrong** or **Not accepted**, each with a reason. What "Not accepted" does to the marks is the teacher's own act, by the corrections that exist.
- **The student** sees the same facts and pictures of themselves, and writes up to 1,000 characters.

### 7.8 Final, practice and the parent (Part 7)

- **The results page** gets one button, **Results are final**, and before it a short list of what is open ("3 late answers, 9 objections, 2 checks"), each a link. It can be pressed while something is open, and says so in the audit log. After it: "Final since 4 January, 10:00" and **Open again**, which asks for a reason.
- **Practise my mistakes** is a line on the student's Home ("12 of your mistakes are waiting") and `/practice/mistakes`: one question at a time in the page a quiz has, the explanation after each. The main button is **Check**, then **Next**.
- **Where my time and marks went**, on the learner's own results: a table by topic (marks, right, wrong, left out, minutes) and the five questions that took longest for no marks, in words.
- **Send to my parent** opens a small window: "For this test" or "For the last 30 days" (radio buttons), then **Make the link**, **Copy** and **Send by e-mail**. The page a parent opens (`/r/<code>`) carries the school's name (UX-35), one student's name, what was written and how it went, attendance if the course has it, and no other student.
- **For a batch**, in its students' list: **Send reports to parents**, with how many have an address and how many have none.

### 7.9 Paper in the same list (Part 7)

- **Read paper sheets** (a page for the phone, under the test's results): the camera fills the screen with a frame; a tick, the roll number and the count after each sheet; **Doubts (6)** and **Finish**. Also "Choose a scan" for a PDF of many sheets, read on a laptop.
- **Doubts:** one at a time: the cut-out row of bubbles, large, "Question 14. Which one did they mean?" with a, b, c, d and **None**. Keys as on the sheet.
- **Marks of a hall exam:** rows of boxes as in M24's marks grid (UX-01's exception for a grid opened by its button).

### 7.10 Selling (Part 7)

- **Codes** (`/selling/codes`): a list of batches ("500 for the physics book, 212 used, until 31 March"); **Make codes** opens a modal: what it opens (a dropdown of what is on sale), how many, seats for each (1 filled in), until when, a name. Then the file, once: "Keep this file. We cannot show these codes again."
- **A student** enters one on the school's address under "I have a code" (one box, UX-37).
- **A series:** its editor gets "When each test opens" as rows (title, date, what it covers) and "Sample test" (a dropdown, "None" allowed). The public page shows the calendar, the pattern, the languages, the syllabus, "This test uses your camera" above the price where it does, and **Try the sample test** beside the price.
- **Our own pages** (SEL-05): the contact page with both telephone numbers and the grievance officer, the complaint form that sends a copy to its writer, the price beside its lowest of 30 days, the year's self-check for dark patterns.

## 8. Server

Every function checks the session, the permission in the workspace and the right to the record (law 6). Names are as of 1 January 2027; a later part may find a better one in the code that is there by then.

### 8.1 Late answers (Part 1)

**What is wrong today.** When the exam service says "handed in", the page throws away what it still owes (`finish`, `app/(attempt)/take/take.tsx`), and the service refuses whatever comes later. Both are changed, and the page trusts only what the service names. (Built on 2 Jan 2027, T1; "today" below is the day before.)

**The service** (`edge/sitting.ts`, rules in `lib/domain/sitting.ts`):

1. Each save that changes the sheet also writes `heardAt`. No extra write: the sheet is one value.
2. A `save` that comes once the sheet is sealed is no longer answered and dropped: what is newer than the sheet, by the counter each answer already has, is kept beside it in `late` (§10.1). No new kind of message: a phone that was away sends what it owes, as always.
3. A newer answer for a section whose time is over goes into `late` the same way; one for a section the student left for good does not. The reply stays `saved`, and `held` names what the sheet has, as today.
4. The reply `handed-in` gains two fields. `n` is the number of the save it answers, so the device crosses off exactly what it sent, with the function it has (`saved`). `late` says when they came and how many of them differ from the sheet, or is null; the worker counts with the same function, so the student and the teacher read the same number.
5. Late answers wait five seconds for more of them, then the whole sheet is delivered again: a new file, named by its new contents, and a new notice. After the first such delivery the wait is a minute, so nobody can make us write files without end. What comes while a delivery is on its way starts another. There is one way of handing in, not two. The sealed part never changes.
6. **End for everyone** becomes what it says: the end, moved to now. Today every sheet is sealed in that same moment, and the last seconds of typing are lost. Now the devices hear the new end, send what they owe and hand in by themselves, in a second or two; a device that does not answer is sealed after the usual grace of 15 seconds, spread over 20 more.
7. The service no longer closes the sockets at the end: the page closes its own when nothing is owed. The kit says whether the test counts late answers by itself (`countsLate`), so the page finds the right words without asking. The ticket stays good for seven days after the test's last moment (`AFTER_MS`, `lib/data/sittings.ts`), one day today; the sitting itself is kept for 30 days as it is. One that is gone by then answers that it never began, and the device says that the answers could not be sent in time.

**The page** (`take.tsx`, `lib/domain/outbox.ts`): a test is finished on a device when it is handed in **and** nothing is owed. Until then the page connects again with growing pauses and sends. Only then does it empty its copy, forget the attempt, and sign out a shared computer. At its own deadline, without a connection, it closes the questions by the last time the service told it. Today a phone that was away then hands in as soon as it is back, even if minutes were given meanwhile; from now on only the student's own **Hand in** is final, and a later end opens the questions again.

**Every other page** (`components/owed-answers.tsx`, in the app's shell and on the sign-in screens, loaded only where a copy is there): sends once when the page opens, when the connection returns and when the page is looked at again, and every 30 seconds while something could not be sent. A test that is open in another tab sends for itself: its page holds a lock of the browser with the copy's name, and nobody else touches that copy. What a page of our own server's road could not send (`lms-attempt-…`) goes the same way, once its student is signed in.

**The worker** (`worker/jobs/ingest-sittings.ts`): a notice for an attempt we have already, whose sheet has newer late answers than ours, writes `lateAnswers` with the same checks as any answer. Twice or out of order, the newest `lastAt` stands, also between two notices of one attempt read together. When the test counts late answers by itself (§10.1) it applies them there and then. Late answers that come after somebody decided open the decision again and say so.

Once all sheets of a test are in, its queue is no longer read every five seconds. For eight days more it is read once a minute, or a late answer would wait for the next test. And once a day in those eight days the test's folder in R2 is compared with what we have, so that a notice the queue lost is found too.

**The decision** (`app/(app)/tests/[aid]/actions.ts`, `lib/data/late-answers.ts`):

| Action | Input | Does |
|---|---|---|
| `decideLate` | the submission, counted or not, a reason when it changes an earlier decision; when the newest answer on the screen came, so that nobody decides on answers they have not seen | lays the late answers over what stood before, or takes them off, in one transaction that is tried again when a marker saved meanwhile (as `remark` does); marks by the pure functions, with the test's corrections; a written answer that changed waits to be marked, unless a person marked it before; a code answer is run again; writes `submission.late_counted` or `submission.late_left` to the audit log with the total before and after (where the test's own rule decided, the line names whoever made the test and says `byRule`); tells the student |
| `decideAllLate` | the test, counted or not | the same for everyone undecided: 50 at once, the rest in the worker (`compute/decideLate`) |
| `gradeSubmission`, as it was | now also when the newest decision on the screen was made | refuses marks given on a page that was opened before late answers were decided on, and asks for the page to be loaded again |

- Results already published change at once, as with a correction, and figures, ranks, internal marks and outcomes are worked out again by the jobs that exist (`queueTestStats`, `queueInternalMarks`, `queueAttainment`).
- A student reads their marks in that message only where results are out. Before that it says only whether the answers count.
- While the class's marks are locked, neither a person nor the test's own rule can count late answers; they wait, and the page says why (law 7).

**A test still taken through our own server** (camera, files, code; until Part 4): the same page idea in `components/assessment-runner.tsx`: what the server refused because time was over goes to one action, `sendLateAnswers`, which writes the same field and refuses after seven days, or where warnings ended the attempt. `submitAttempt` is told when the clock hands in and not the student (`timeUp`), and does nothing when the end moved on meanwhile. All of it is deleted with that road.

### 8.2 A small paper (Part 1)

`packPaper` stores the paper twice: as today, and made small (gzip, at its strongest) before it is locked with the same key. A page says whether its browser has a `DecompressionStream` when it asks for the kit, and is given the address of the small file; one without (before Chrome 80, Safari 16.4 and Firefox 113), a page from before the deploy and the student app say nothing and get the other. Nothing else knows the difference: the kit looks the same, and `unlock` sees by a file's first two bytes what it holds. The pool and the sheets stay as they are: no phone downloads them.

While a test is a draft its page works out the paper's weight (§10.2). Over the limit the teacher reads it among the checks and in the question before publishing: "This paper is 2.4 MB and takes 12 seconds to arrive on a slow phone." It warns and never blocks. From Part 2 on it counts the pictures too and names the largest: "The pictures of questions 7 and 31 are the largest."

### 8.3 A question's content (Part 2)

- **Saving.** `saveQuestion` takes one question whole, finished or not, and answers with its problems (§10.3). It is called 800 ms after the last key, at once when a question closes, and never holds up the typing: the browser keeps the question first (IndexedDB), the server second. Two people on one test: the newest change of a question stands and the other sees "Changed by Ravi a moment ago" with **Use mine**. A question has a counter, like an answer.
- **Undo** is the question before the change, sent again; deletes are kept for the page's life. No second history is built.
- **Formulas** are turned into HTML with MathML by our server, once, in `lib/formula.ts` (KaTeX with `trust: false`, a size limit and no macros of the teacher's). One that cannot be drawn is a problem of its question, never a broken page.
- **Pictures** are made small in the browser and go straight to R2; the question says "Sending…" and is complete only when the picture can be read back.
- Students' pages load no editor, no formula library and no reader: they get finished HTML, as today.

### 8.4 Reading a paper on the teacher's device (Part 2)

`readPaper(source)` is a pure function in `lib/domain/paper-reader.ts`: text with positions and styles in, questions with their doubts out. It runs in a Web Worker of the browser, so a long paper never freezes the page, and costs nothing.

| What comes in | How it becomes text |
|---|---|
| A paste | the clipboard's formatted copy first (bold, lists, tables), its plain text if there is none |
| A Word file | `mammoth`, which keeps tables, pictures and bold; Word's own formulas (OMML) turned into TeX by our own small table, and the equation's picture kept when a sign is not in it |
| A typed PDF | `pdfjs-dist`: words with their place on the page, joined into lines and columns; pictures cut from the page as drawn |
| An Excel list | `read-excel-file`, which the app has: one question a row, its columns found by their headings in English or Hindi (question, option a to h, answer, marks, taken off, explanation); without headings, taken in that order |
| A scan, a photograph, a page whose letters are scrambled | §8.5 |

**Several files** (at most ten, 60 pages in each) are read one after another and laid on the sheet in the order of **Your files**. What a file is, a question paper or the answer key of another, is guessed from its words (a list of numbers and letters, and no options) and shown before anything is read; the person decides. A key goes to its questions by the printed number (§10.4, step 4); one whose numbers do not fit the paper is not used, and says so.

The reader looks for the numbering of the **whole** paper first and only then inside each question (§10.4). Nothing unknown is changed in silence, one bad question never stops the others, and the text that came in is kept, so that a better reader can be run on it again. Files are not sent to us for reading; the original is uploaded so that it can be shown beside its questions on another device.

**Old Hindi fonts** (QST-06): a piece of text whose font is one of the known old ones is turned into Unicode by one of the two free converters of §2.4, whichever does better on ten real papers; English inside it is left alone; what has more than 5 impossible marks in 1,000 afterwards goes to §8.5.

**Shared from WhatsApp** (QST-07): `share_target` in the web app's manifest posts the file to `/share`. The service worker takes it there, keeps it on the phone and opens the sheet; without the service worker the route answers a page that asks to choose the file. The file never passes through our server (law 5).

### 8.5 Reading by a model (Part 2)

A job, `readPages` (compute queue), one page at a time so that the first questions come after seconds:

1. The browser asks `startReading`: the module is on, the pages are within the month's number (§11), the test is the viewer's. It uploads the pages and queues them. Without the module, or with the month's pages used up, the page says so before a photograph is taken, and typed files are read as ever.
2. For each page the job sends the picture and a fixed instruction: write down what stands there, in the page's own words and order; formulas as TeX; for each picture or table its box on the page; `unreadable` for what cannot be read; **never answer, complete or improve**. It gives the class level and the language of the test. The reply has a fixed form, checked by Zod; what does not fit it is thrown away and the page is asked once more.
3. Questions that run over a page are joined by their numbers, by the same rules as §8.4. A key is taken only where it is printed.
4. Questions arrive with `unread: 'photo'` and each must be confirmed (QST-04). The model's words pass the same `itemProblems` as typed ones.
5. What was used (pages, tokens) is added to the import and to the workspace's month.

A page that fails twice says "We could not read page 5" and leaves the photograph, from which the teacher types or crops. A job that is run again reads only the pages that have no result.

### 8.6 The bank (Part 3)

- **Publishing a test** freezes each banked question it uses: `freezeVersions` writes the version if it is not there (unique key, so twice is once) and notes it in the test's question. A draw freezes its whole pool when the paper is packed.
- **Editing** a frozen question makes the working copy the next version only when it is used again; `change` is what the person answered.
- **Facts**: the job that settles results (`testStats`) writes the rows of `questionfacts` for its test, whole, and then the sums on the question. Run again, it writes the same. A correction of a key writes them again.
- **From a plan**: `fillFromPlan` (§10.9) works in memory on at most 2,000 approved questions of the chosen topics, by an index, and answers which were taken and what is missing.
- **Twins**: the key of the words is written with each save; the sheet and the bank ask by it.
- **A second call for AI drafts**: each drafted question is given to the model once more without its key; where the answers differ the question says "We got another answer: (c). Please check." (BNK-02).

### 8.7 One road for every test (Part 4)

- `sitsAtEdge` becomes true for camera, file and code tests and for course tests without a time limit. Then the old road (`components/assessment-runner.tsx`, its actions, the save routes, the hourly sweep of expired attempts) is deleted, and the mobile student API answers with the kit as it does for a test at the edge.
- **Kits before the bell.** Publishing makes them for everyone a test is given to, in one job (50,000 signatures take 0.26 s on one core); a visit to any page of ours fetches the kits of the next seven days into the phone. The paper's address is signed for as long as its kit.
- **A student's own draw** is made when their phone connects in the lobby, and **stored**; the start reads nothing from R2.
- **Files**: the exam service gives a presigned link against a ticket (`POST /sit/file`): the kind, the size and the count are checked, the sheet keeps the name and the hash. Answers go first; a picture waits while an answer is owed.
- **Camera events** travel inside the next save, or alone once a minute if nothing else is due. The rules that count them are the pure functions there are.
- **Code**: **Run** is passed on by the service to the runner, a few a minute for each student, and a busy runner says so. Hidden tests run after the hand-in on our side, as today: no expected output is at the edge.
- **The room in parts by size** (§5.6), the part's count named in the kit.
- **Hand-ins side by side**: the worker takes several groups of 100 at once and writes each group in bulk; how many is set by what the database plan allows (§12.2).
- **A borrowed phone** (EXM-14): `/take/<test>` asks for the ID and the PIN. The service compares a keyed hash, allows five tries in ten minutes for each ID, and gives the kit with the attempt's own address.

### 8.8 Written exams (Part 5)

- **Pages** go up one by one by presigned links from the exam service; each is in the sheet's list with its hash the moment it has arrived. The phone keeps every page until the service has named it. The laptop's student scans a code that opens the camera page on the phone with a short ticket for pages only.
- **Two clocks** (§10.11): the sheet of answers is sealed when writing ends; the list of pages stays open until the sending time ends; what comes later is kept with `late: true` and decided like a late answer (§8.1).
- **Hall booklets**: `makeBooklets` writes a PDF for the students of a test, a cover with the name and inner pages with a code only. `readBooklets` takes a scan of many pages (one PDF, or pictures), reads the codes, sorts the pages to their students and lists what it could not place: a page without a code, a missing page, two sets mixed.
- **The plan**: `saveMarkingPlan`, `openMarking` (refused while a question has no marker, or one of the two questions without a start value is unanswered), `closeMarking`.
- **The desk**: `nextScript(aid, itemId)` answers one script this marker may see, by the index on `toMark`, and holds it for them for 30 minutes in Redis; `saveMarking` adds one line, takes the question off `toMark`, and lets the rules say what follows (a third marker, a senior, nothing). Pages come as short links; names never come at all.
- **A point's new value** re-adds every marking that has it in a job, writes an audit line for each script whose mark moves, and leaves marks given by "Something else" alone.
- **When all rounds of a script are complete** the final marks go into `submissions.scores` with who and how (§10.13). Before **Close marking**, and again before results: every question of every script has an owner and a mark or "Nothing written", or the exam is not closed.
- **The student's copy** is made when asked for: the pages as they are, and a sheet of marks beside them; the examiner's name is never on it.

### 8.9 Honest exams (Part 6)

- `monitoringAllowed` (M26 §10.6) is asked in three places, and the strictest answer stands: when a test is set to level 2, when a kit is made, and by the exam service when the page sends an event or a picture. A test with level 2 taken by somebody under 18 runs as level 1 for them, and nobody is told why on the page but the teacher.
- **The list** (`makeReviewList`): reads the facts of all attempts, takes turns between the kinds (§10.15), adds the random ones, and stores the rows. It is made once; a larger size adds rows.
- **Alike sheets** (`findAlike`): a compute job after the results, for every test with at least 30 takers and 20 questions.
- **Withdrawing**: **Take back my yes** stops the camera at once; what was taken is kept for the year the rules ask for and closed to everybody but the reviewers.
- **The random share's test**: after each list is finished, the worker counts how often chance rows and noted rows were upheld, for each kind of sign. The owner's console shows it over all tests. A sign no better than chance is switched off for everybody, by a setting of the platform.

### 8.10 Final, practice, parents, paper, codes (Part 7)

- `makeFinal` fixes ranks and percentiles in one job, then lets certificates, messages and the learners' "How you stand" follow. `reopenResults` asks for a reason.
- **Mistakes** are written by the same job, for every wrong or left-out question with a right answer that may be shown; a test whose answers are never shown gives none.
- **A parent's page** is read by the hash of its code, says "This link has ended" for every link that does not open (UX-38), is never in a shared cache, and is not to be found by a search engine.
- **Paper sheets** are read on the teacher's phone by our own code (§10.18). The phone sends the letters, the doubts and their cut-outs; the marks are worked out by our server as for any sheet. The same roll number twice, or one that is not in the test, is a doubt.
- **Codes** are made in one action for up to 5,000, kept as hashes, and given out once as a file. `useCode` goes through the order that exists, at a price of 0, so access, seats, invoices and refunds stay in one place.
- **A missed date** in a series' calendar: the morning after, the worker tells the seller; after three days it tells the buyers and offers more time or their money back.

## 9. Integrations

### 9.1 `lib/integrations/ai.ts` (Parts 1 to 3, and the trial of Part 5)

Gains `readPage` and `solveAgain`; loses "a second-year student": every call names the class and the language. The model that reads pages is a setting of the server (`AI_READ_MODEL`), so that a better or cheaper one is one line. Nothing but this file knows whose model it is. 03 §5.11 is changed in the same commit: a teacher's own question paper may be sent, as pictures or text, when a person presses the button that says so; a student's pages only in the trial of WRT-09, without names, by a script and never by the app.

### 9.2 The exam service: `edge/` and `lib/integrations/edge.ts`

Two secrets instead of one (T7). `EDGE_TICKET_KEY`, which both sides hold, signs tickets and our calls. `EDGE_PAPER_KEY`, which only our server holds, makes the papers' keys, the attempts' ids, booklet codes and hall PINs. The service is told a paper's key with the room's opening, as today, and can make none itself. A test remembers by a name which key it was first packed with, and keeps it: a phone holds a paper and an attempt's id made with it, and a lesson's quiz stays open as long as its course, so no number of days is safe. Either key can be changed while tests run: its setting then holds the new one, which signs, and the old one, which is still accepted (`infra/README.md`).

Deploying it (03 and `infra/README.md`): never while a test is open; the service first and then our server, as every change here is made so that the old page goes on with the new service.

### 9.3 Storage

No new call: presigned links, parts and the sweep of M22b. The exam service gets a narrow key of its own that may only write under a test's own folder. The life of each kind of file is a rule of the nightly sweep (§11), not of the bucket.

### 9.4 The face counter (Part 6)

`@mediapipe/tasks-vision`, already in the tree for the blurred background of live classes. Its 3.4 MB (code and model) are ours to serve, from the address our scripts come from, loaded after the first question stands on the screen and only for a test that uses the camera and a person who said yes. It answers how many faces there are. No landmarks, no template, nothing is sent but the count.

### 9.5 Print, and what a printed code says

`pdfkit` and `qrcode`, as the files of M23, with the Noto fonts of T4. A booklet's code is worked out from the attempt and `EDGE_PAPER_KEY` (ten letters and digits with a check letter), so nothing has to be stored to recognise it and it tells nobody whose it is. Each page's code is the booklet's with the page's number. Spare booklets have codes of their own and are given to a student when they are read.

### 9.6 What is not used

No service for proctoring, for reading handwriting, for marking or for OMR; no CDN product beyond what stands; no Redis for ranks (§10.16); no queue of ours between the phone and the exam service.

## 10. Rules and calculations

Pure functions in `lib/domain/`, each with its vectors in the test beside it. The vectors here were worked out by hand or by a short script kept with the research, and go into the tests as they stand.

### 10.1 Late answers — `lib/domain/sitting.ts`, `lib/domain/late-answers.ts`

Each answer carries a counter that goes up by one with every change on the device. Higher wins, everywhere.

**`takeLate(sealed, late, changes, now)`**: what the service keeps. A change no newer than the sheet's or the late one it holds for that question adds nothing.

| The sheet has | Comes | Late afterwards |
|---|---|---|
| q1 at 3, q2 at 1 | at 11:07: q1 at 3, q2 at 2, q3 at 1 | q2 at 2, q3 at 1; first and newest 11:07 |
| | the same once more | the same; nothing is delivered again |
| | at 11:09: q2 at 4 | q2 at 4, q3 at 1; first 11:07, newest 11:09 |
| | q1 at 2 | the same |

A 201st question, or a sheet that would pass 2 MB with its late answers, is refused (`too_big`), and nothing of that message is kept.

**`lateAnswers(sheet, late)`**: which late answers say something else than the sheet. Time and flags alone are no answer. The sheet has q1 = B, q2 = A, q3 empty; late came q1 = B with a flag, q2 = C, q3 empty with 40 more seconds on it, q4 = D → q2 and q4: "2 answers".

**`lateRule(rule, arrivedAt, answersFrom)`**: whether they count by themselves. `answersFrom` is when anybody could first see right answers or explanations of this test: null for never; the opening, where each student sees them at their own hand-in; otherwise when the results went out. An answer that came after that never counts by itself: somebody else's phone could have shown it to them.

| The test says | Arrived | Right answers could be seen from | Then |
|---|---|---|---|
| Ask me | 11:07 | any | ask |
| Count them | 11:07 | never | counted |
| Count them | 11:07 | 12:00 | counted |
| Count them | 11:07 | 11:02, when the results went out | ask |
| Count them | 11:07 | 10:00, the opening (shown at each hand-in) | ask |

**`countLate` and `leaveLate`**: one function lays the late answers over what stood before, always beginning from that, so counting twice, or once more after others came, gives what counting once would have given. +4 and −1 a question, 62 marks before: question 27 was left out and is now right (+4); 28 was left out and is now wrong (−1); 29 was wrong and is now empty (+1); 30 is the same answer, flagged (0) → **66**. Left out again → 62, with every answer and every mark as it was, those given by a person included.

### 10.2 A paper's weight — `paperWeight(words, pictures)`, `lib/domain/pack.ts`

The words after compressing, and the sum of the pictures, in bytes (a KB is a thousand). It asks the teacher to look when the words are over 300 KB or the pictures over 1 MB. A draft's words are those of its stored questions, which is near enough to what is packed; under 300 KB before compressing, they are not compressed to find out. Seconds to arrive on slow 4G (1.6 Mbit a second), rounded up: 104 KB → 1, 1,854 KB → 10, 2.4 MB → 12. The limits are constants in one place.

### 10.3 What a question still needs — `itemProblems(item, place)`, `lib/domain/questions.ts`

The same function in the browser and on the server. Each problem has its words and its remedy. **Stops** means that the test cannot be published while it stands.

| Problem | Words | Remedy at the question | Stops |
|---|---|---|---|
| No words and no picture | "This question is empty." | Delete it | yes |
| No right answer | "No right answer yet. Which one is it?" | a, b, c, d | yes |
| Two signs disagree | "The tick says b, the line says c. Which is right?" | b · c · Both are right | yes |
| The key names an option that is not there | "The key says (d), but there are three options." | a, b, c · Add option | yes |
| Fewer options than the others | "Only three options. Is one missing?" | Add option · Three is right | yes, in a paper brought in |
| An empty option | "Option c is empty." | Remove it | yes |
| Two options the same | "Options a and d are the same. Change one of them.", and at option d "Same as option a" | the box of option d | yes |
| Part of the page | "This looks like part of the page: SPACE FOR ROUGH WORK." | Cut it · Keep it | yes |
| A number is missing in the paper | "Question 14 is missing." | Show the page · There is none | yes |
| A formula that cannot be drawn | "This formula cannot be drawn." | opens it, the original beside it | yes |
| A picture that has not arrived | "The picture did not arrive." | Choose it again | yes |
| Not read yet | **Unread**; in the lists "Each asks to be read once" | This is right | yes |
| No marks | "How many marks?" | the box | yes |
| A credit course's question without an outcome | "Which outcome does it test?" | the outcomes | yes (CPP-05) |
| The two languages differ in a number, a unit or the count of options | "The Hindi has 9.1, the English 9.8." | goes to the box | the count of options, yes; else it asks once |
| The same question twice | "Question 31 is the same." | Show both | no |
| One letter is right too often | "23 of 50 right answers are (b). Is that so?" | Yes · Show them | no |
| A section without questions, or "any 5 of 7" with unequal marks | "Section B is empty." | Sections and marks | yes |
| No explanation, where the test shows them | "12 questions have no explanation." | goes to the first | no |

**One letter too often.** With four options and keys spread by chance, one letter is right this often in fewer than one paper in a hundred: 12 of 20, 23 of 50, 39 of 100. Asked only where the test does not shuffle its options; a question with another number of options counts with its own chance. Vectors: 11 of 20 → silent; 12 of 20 → asks; 22 of 50 → silent; 23 of 50 → asks; fewer than 20 questions → never.

**Options that stay last** (`staying`, same file; tried on 2,087 real questions in English and Hindi). "All of the above", "None of the above", "उपरोक्त सभी", "इनमें से कोई नहीं" and their usual forms get `pin` when they stand at the end. The options of a question are not shuffled at all where

- an option names another by letter ("Both (a) and (b)", "(अ) और (ब) दोनों"), or says "Both" or "उपरोक्त दोनों";
- an option about the others is not the last: with "All of the above" third of four, "above" would come to mean the fourth too.

Where every option a letter could mean names letters itself ("केवल A", "केवल B", "A और B दोनों"), the letters are of statements in the question, and the options are shuffled as any others. `pin` is worked out when the paper is stored and stands there, so that an attempt has one order wherever it is worked out. From Part 2 on the question may hold one of its own, set by the teacher.

### 10.4 The reader — `readPaper(source)`, `lib/domain/paper-reader.ts`

**What it accepts** is the printed paper, in any of its usual dresses. It asks for no template and no sign of our own.

| Part | Accepted |
|---|---|
| Question | `1.` `1)` `Q1` `Q.1)` `Q.No. 1` `प्रश्न 1` `१.`; the number is read, used and then dropped, as the test numbers itself |
| Options | `(a)` `a)` `a.` `A.` `[A]`, `(1)` to `(4)`, `(अ) (ब) (स) (द)`, `(क) (ख) (ग) (घ)`; one a line, or several on one line |
| Key | `Ans: b`, `Ans. (b)`, `Answer b`, `उत्तर: ब`; a star, a tick or bold on the option; a table of keys at the end. "Ans: Delhi" goes to the option with exactly those words, else it asks |
| Marks | once for all that follow: `[4, -1]`, `Marks: 4`, "+4 −1" in the instructions |
| Explanation | `Sol:`, `Solution:`, `Explanation:`, `हल:`, `व्याख्या:` up to the next number |
| Passage | "Directions (11-15):", attached to those questions |
| Section | a line alone such as "Section B" or "भाग ब" |

**In this order**

1. Lines that stand on several pages (title, page number, "P.T.O.") are furniture and go.
2. The numbering of the whole paper: the longest run that goes up by one, in one dress. Numbers that break it ("1.5 kg", "2026.", a list 1, 2, 3 inside a question) are not questions. A label needs a space after its stop.
3. Only then each question is cut: its options are the **last** full run of labels before the key or the next number.
4. Each key goes to the question with the number printed beside it, never by its place in the list.
5. The doubts of §10.3 are written at the questions. Where two readings are possible, nothing is chosen: it asks.

| Trap | Rule | Vector |
|---|---|---|
| Statements lettered A to D in the question | options are the last run; two runs in one question always make it Unfinished | "(A) Iron rusts. (B) Gold does not. Which is right? (a) A only (b) B only (c) both (d) neither" → four options, Unfinished |
| Assertion and reason | "Assertion (A)" and "Reason (R)" are words of the question; the four usual options are offered ready-made | no option begins at "(A)" |
| An option that begins with a letter in brackets | only a label that continues the run starts an option | "(c) (A) और (B) दोनों सही हैं" is option c |
| A decimal or a year at a line's start | it does not continue the run | "4. A mass of / 1.5 kg falls" stays question 4 |
| The page's end stuck to the last option | shown struck through with its remedy | "(d) 40 N SPACE FOR ROUGH WORK" → option "40 N", asks |
| A key list out of step | by the printed number | keys "1-b 2-c 4-a" for questions 1 to 4 → question 3 has none and asks |

**Scrambled letters.** Impossible marks (a vowel sign without its letter, two in a row, a halant at a word's end) for each 1,000 letters. Above 5 the page is not read by rules but offered to a model. Measured: ordinary Hindi 0 to 0.5; seven official PDFs 45 to 88.

**What decides that it is good enough** is §12.3: on the sixteen public papers no question is wrong without being Unfinished.

### 10.5 Marking schemes, "any 5 of 7", cut-offs — `lib/domain/grading.ts`

Objective marking stays in `autoGrade`. Added for several-answer questions, when part marks are on:

| `partRule` | Marks for some right ones and none wrong | With a wrong one |
|---|---|---|
| `share` (today) | max × (right chosen − wrong chosen) ÷ all right ones, never under 0 | the same formula; if it comes to 0, the marks taken off |
| `each` | max ÷ number of options, for each right one chosen | the marks taken off |

`each`, four options, 4 marks, −1 is the rule printed in the JEE (Advanced) 2026 paper, and its own example goes into the test:

| Right ones | Chosen | Marks |
|---|---|---|
| a, b, d | a, b, d | **4** |
| a, b, d | a, b | **2** |
| a, b, d | d | **1** |
| a, b, c, d | a, b, c | **3** |
| a, b, d | none | **0** |
| a, b, d | a, c | **−1** |
| a | a | **4** |

**Answer any N.** Of a section's marks the N best are added (`best`), or the first N answered in the order of the paper (`first`); the others are shown as extra answers, in words, and count nothing. Marks 4, 4, 4, −1, 4, 4, −1 with N = 5: best **20**, first **15**. Equal marks: the earlier question is counted. A section answered fewer than N times is simply added.

**Passed** when the total reaches `passMark` and every section its own `cutoff`. No pass mark: the word does not appear. Vector: 52 of 100, pass 40; section B 9 of 30 with a cut-off of 10 → "Did not pass: 9 of the 10 marks needed in Section B."

### 10.6 Exam patterns — `lib/domain/patterns.ts`

Data, each with its year and its source in words; the only code is a check that the sums are right. Shipped in Part 2: the two read in their official documents.

| Pattern | Sections | Sum |
|---|---|---|
| JEE (Main) 2026, Paper 1 | Mathematics, Physics, Chemistry: in each, 20 single choice and 5 numbers, +4, −1, 0; a number is rounded to the nearest integer; three hours | 75 questions, **300** marks |
| JEE (Advanced) 2026, Paper 1 | in each of the three subjects: 4 single choice (+3, −1), 4 several-answer (`each`, +4, −1), 4 numbers with two decimals (+4, 0), 4 matched lists as single choice (+4, −1); three hours | 12 + 16 + 16 + 16 = 60 a subject, **180** marks |

NEET, GATE, CUET, UPSC and the boards join when a person has entered them from the official paper of that year. A pattern fills empty sections; it never changes questions that are there without asking.

### 10.7 Versions — `nextVersion(question, used, answer)`

| The question | The person says | What happens |
|---|---|---|
| never used | – | changed in place; still version 1 |
| version 2 was used | Only the writing changed | version 3 when it is next used; it goes on with the facts of 2 |
| version 2 was used | It asks something else now | version 3 with no facts; 2 keeps its own |
| version 2 was used, and its key was wrong | – | the key is put right in the tests that used it (M20b), the facts are worked out again, and version 3 has the right key |
| retired | – | not offered, not drawn; its past stays |

The server proposes the answer: a change of the key, of a number in the question or of an option's sense is proposed as "something else"; the person decides.

### 10.8 Facts in plain words — `factsOf(rows)`, `lib/domain/question-facts.ts`

Counts are added over every test and every version that only changed the writing. Under 30 takers: "Too early to tell (12 students so far)." From 30 to 99 each sentence begins "Early sign:". From 100 it is said plainly.

| Number | Sentence |
|---|---|
| right, 85 % and more | "Easy: 91 % got it right." |
| 51 to 84 % | "62 % got it right." |
| 50 % and less | "Hard: 38 % got it right." |
| apart = share right among the best 27 % less that among the weakest 27 %: 0.40 and more | "Strong students did much better on it." |
| 0.20 to 0.39 | "Strong students did better on it." |
| 0 to 0.19 | "It hardly tells strong students from weak ones." |
| below 0 | "**Please check the key:** strong students chose (b), the key says (c)." |
| an option chosen by fewer than 5 % | "Hardly anyone picks (c)." |

The groups of 27 % are those `itemAnalysis` has used since M04b, because counts of right and wrong can be added over tests; its bounds (0.20 and 0.40) are a little stricter than those of the correlation in §2.6.

Vector: two tests, 100 and 84 takers; right 62 and 52; the best 27 and 23 with 21 and 17 right; the weakest 27 and 23 with 12 and 10 right; option (c) 4 and 2 → 184 takers, 62 %, apart 38/50 − 22/50 = **0.32**, (c) 3 % → the three sentences of J7.

### 10.9 A paper from a plan, twins and sets — `fillFromPlan`, `textKeyOf`, `setOrder`

- **Filling.** Rows with the fewest questions to choose from go first. A question fits by topic, how hard, kind and marks; it must be approved, not in the test, no twin of one already taken, and not used in the last 90 days for the same students unless nothing else is left (then it is taken and said). Among those that fit, the longest unused first, and between equals by the test's seed, so the same plan gives the same paper.
- **How hard** is the measured share right from 30 takers on, and the author's word before that.
- **What is missing** is named by row. Vector: the bank has K1, K2, K3, easy, in Kinematics, and K3 is a twin of K2; the plan asks for 3 → K1 and K2, "One easy question is missing in Kinematics."
- **Twins.** The words of the question and its options without spaces, case, punctuation and order, then a hash. "What is 2 + 2? (a) 3 (b) 4" and "What is 2+2 ? (a) 4 (b) 3" are twins. Numbers are kept: 2 + 3 is another question.
- **Sets A to D** hold the same questions. Set A is the paper as it was made; in the others the questions change places within their section and the options within their question, by the set's seed, but for options that stay last or name each other. In a section of eight questions or more no question stands at the same number in two sets (the seed moves on until that is so). The key of each set comes from the same function as its paper.

### 10.10 Reports, objections, and the three remedies

`correctionKinds` gains the third remedy; each of the three keeps NTA's meaning (§2.5).

| Remedy | Who gets the marks | A right answerer | A wrong answerer | Left out |
|---|---|---|---|---|
| Another key, or several right options | whoever chose one of them | as marked | as marked | 0 |
| Full marks to everyone (`full`) | everybody who took the test | 4 | 4 | 4 |
| **Full marks to those who attempted it** (`attempted`, new) | everybody who answered it at all | 4 | 4 | **0** |
| Leave the question out | nobody; the test is out of fewer marks | – | – | – |

Objections are counted for a question, never for a person, and the answer is given once for all. After `objectionsUntil` the page says that the time is over; a mistake can still be reported.

### 10.11 Two clocks — `clocks(test, person)`, `lib/domain/attempts.ts`

Writing ends, then sending begins. The start value of sending is 30 minutes, and 60 for a paper of more than two hours; the school sets it (15 to 120). Extra time may be given as minutes, as today, or as minutes an hour, and then lengthens both clocks by the same share.

| Paper | Sending | Extra | Writes until | Sends until |
|---|---|---|---|---|
| 180 min, begun at 10:00 | 60 | – | 13:00 | 14:00 |
| the same | 60 | 20 min an hour | 14:00 | 15:20 |
| 90 min, begun at 11:00 | 30 | – | 12:30 | 13:00 |

A page is in time if it reached us by the end of sending and the 15 seconds of grace a hand-in has; later it is kept, marked "late by 7 minutes", and somebody decides. The phone's own word on when it was photographed is shown beside it and decides nothing.

**Before publishing**, a written exam must say how long sending is, who is called for help, whether an unreadable page may be photographed again (24 hours, filled in), and who decides on late pages.

**What the student reads**, one screen, made to be translated:

1. You have 3 hours to write. When the time ends, put your pen down. You then have 1 hour to send your pages. Do not write during this hour.
2. Write the code shown on your screen at the top of every page, and number the pages.
3. Photograph each page as soon as it is full. Do not wait for the end.
4. Look at each photo before you go on. If you cannot read it, the examiner cannot either. Take it again.
5. If your internet stops, keep writing and keep taking photos. They stay on your phone and are sent when it comes back.
6. Your exam is handed in when you see "All pages received" and a receipt. Check that the number of pages is right.
7. A page that reaches us after the sending time is kept and marked late. Your institute decides whether it counts, and you will be told.
8. If a page cannot be read, you may be asked for a new photo of the same page. Keep your papers until 30 days after the result.
9. If you have extra time, it is added to both writing and sending.

### 10.12 The 39 marking settings — `MarkingSettings`, `lib/schemas/marking-plan.ts`

Each is one setting of an exam, copied from the school's own set when the exam is made, shown to the student where marked ◆, and fixed once marking has begun (a change then needs a reason and an audit line). "Found" is what the documents read on 31 December 2026 say; **"start" is our proposal, not a finding.** Two rows have no start value, because both change a student's result and the documents disagree: **9** and **16**. Marking cannot open until they are answered.

**Who marks, and when a third is called**

| # | Setting | Found | Start |
|---|---|---|---|
| 1 ◆ | How many markers | 1: most boards, BAMU, Telangana's technical board, MG University's semesters 1 and 3 · 2: VTU, Vinayaka Mission's, Mepco, New College, Bangalore M.Com, Mangalore and MG postgraduate | 1 |
| 2 ◆ | Gap that calls a third | 10 % (Vinayaka Mission's, MG, a Kerala draft) · 15 marks (VTU, Mepco, New College) · 15 % (Bangalore, Telangana Group I) · 20 % (Mangalore) | 15 |
| 3 ◆ | In marks, or per cent of the paper | both; one rule takes per cent of the earlier mark | per cent of the paper |
| 4 | Is the limit itself over it? | "more than": VTU, Vinayaka Mission's, MG, Bangalore, Mangalore, New College · "at or more than": Mepco, Kerala's draft | more than |
| 5 | Clerical faults first | Bangalore, Mangalore: answers left unmarked are marked before the gap is measured | on |
| 6 | Who may mark next | never the same person (all); an outside examiner (MG, BMS College); not from the student's own college (Rama Devi) | nobody who marked it before |
| 7 | Does the next marker see the earlier marks? | hidden: J.C. Bose, Telangana, Pune, Mangalore, BMS College | hidden until they have marked |

**Which marks make the final**

| # | Setting | Found | Start |
|---|---|---|---|
| 8 ◆ | Two marks within the gap | the average: every body that states it | average |
| 9 ◆ | Three marks | average of the best two: Vinayaka Mission's, Mepco · of the nearest two: Bangalore, Mangalore, BMS College · of the third and the higher of the first two: MG · the better of the nearest two: Ramachandra · the third alone: Telangana Group I | **must be chosen** (§10.13) |
| 10 | Nearest two, but the gaps are equal | the average of all three (Mangalore) | the same |
| 11 | Rounding | only the grand total, half goes up: Vinayaka Mission's (22.5 → 23), CBSE (43.5 → 44) · each question: BSE Odisha | grand total, half up |
| 12 ◆ | More answers than asked for | all are marked, the best count, the rest are labelled: CBSE, BSE Odisha, Mangalore, Anand, OCR | the best count |
| 13 | Nothing written against worth nothing | kept apart everywhere | two values |
| 14 | Marks for each step | ICAI: an answer without them counts as unmarked | off; on for long answers |

**After the result**

| # | Setting | Found | Start |
|---|---|---|---|
| 15 ◆ | What a student may ask for | only unmarked answers and the total: Odisha's council, OUTR, Rama Devi, ICAI · only the total: Telangana Group I · a new marking: Pune, Kerala, Mangalore, IGNOU · a joint or outside "challenge": BMS College, Mepco, Mangalore | the copy, then a check; a new marking if the school turns it on |
| 16 ◆ | What a new marking may do | only raise: Pune, Kerala, IGNOU, BMS College · raise or lower: CBSE, SVU, MMMUT, Mangalore postgraduate · average with the old: Mangalore undergraduate, Bangalore M.Com | **must be chosen** |
| 17 ◆ | Smallest change that counts | 1 mark (CBSE) · 5 % (Pune, SVU, Vinayaka Mission's) · 10 % (MMMUT) | 1 mark |
| 18 | Gap that calls one more marker then | over 10 % (Kerala, Mangalore, Vinayaka Mission's) · over 15 % (Ramachandra, Anand) · 16 marks (BMS College) | as row 2 |
| 19 ◆ | The copy before a request? | CBSE, Pune, Anna, Mepco, Anand; OUTR wants the check first | yes |
| 20 ◆ | Days to ask, from the result | 5 to 30; most 10 to 15 | 10 for the copy, 10 more after it |
| 21 ◆ | Fee | copy ₹60 to 700, CBSE ₹100 · check ₹50 to 500 · new marking ₹200 to 820 a paper, CBSE ₹25 a question · challenge ₹5,000; Mangalore halves it for SC and ST | the school's, in paise, with a lower one for a group |
| 22 ◆ | Given back | all if the mark rises: CBSE; from 5 %: SVU · half over 10 %: Mangalore's challenge · nothing: Odisha's council | all, if the mark rises |
| 23 ◆ | Days to answer | 30 (IGNOU, Mangalore, Anand), 45 (Rama Devi), 60 (MMMUT) | 30 |
| 24 | The examiner's name on the copy | hidden: CBSE, Bangalore M.Com | hidden; no switch |

**How much a marker marks, and how they are checked**

| # | Setting | Found | Start |
|---|---|---|---|
| 25 | Scripts a day | 20 to 25 (BSE Odisha), 30 (Mangalore), 50 (BMS, Anand), 40 to 60 (Vinayaka Mission's), 70 (New College), 80 (Ramachandra, Telangana) | 30 for a three-hour paper |
| 26 | The first day of a subject | 10 to 15 (Mangalore, BSE Odisha) | half of row 25 |
| 27 | Share opened again by a senior | 1 % to 30 %; BSE Odisha's deputies open all | 10 % |
| 28 | How that share is picked | at random; random with the top and the borderline (Mangalore); the top 2 %, the lowest 2 % and 6 % at random, of every marker, every day (Telangana's technical board) | 2 + 2 + 6 |
| 29 | When the senior disagrees | over 10 %: the whole packet again (Mangalore) · the senior's mark replaces it (CBSE 2016, SVU) | the senior's mark stands; over 10 % offers "Give back today's scripts" |
| 30 | Practice, test, second test | 5, 10 and 10 scripts (OCR) | from three markers on: 5 and 10 |
| 31 | Hidden scripts already marked | 5 %; none for one or two markers, whose chief checks 20 instead (OCR) | 5 % from three markers on |
| 32 | Difference allowed | 1 mark of 8, 0 of 1 (OCR, the only figure published) | §10.14 |
| 33 | Outside it | stopped until the comparison is read; then a senior; under twice the difference suspended, worse: stopped, and their scripts go back (OCR) | the same three steps |
| 34 | Every page seen, every question marked | CBSE 2016, J.C. Bose, BSE Odisha, OCR | on; no switch |
| 35 | Least time in a script | asked for by CBSE 2016 and BSE Odisha, without a figure | off; a warning instead |
| 36 | Time to correct after Enter | a short time set by the board (OCR) | until the day's end |

**Records and pay**

| # | Setting | Found | Start |
|---|---|---|---|
| 37 | How long scripts are kept | 6 months to 2 years; 9 months from the end of a dispute (Rama Devi); marks for ever (Mangalore) | one year, longer while a request is open (§11) |
| 38 | Grace marks | 2 % a paper to 10 an exam (Mangalore), 2 to 4 (BMS College), up to 8 of 75 (New College) | none; always a step of its own, with its reason |
| 39 | Pay | ₹5 to 25 a script, ₹50 medical, ₹100 to 500 a challenge; a least sum a day; the chief a fixed sum | the school's rate; counted from scripts closed, never typed |

**Three ready-made sets,** so that nobody starts from 39 blanks: *One marker, a senior opens 10 % again* (boards, most undergraduate exams) · *Two markers, a gap of 15, the nearest two* (as Bangalore's M.Com) · *Two markers, a gap of 10 per cent, the best two* (as Vinayaka Mission's).

Documents not already linked in §2.8: [New College](https://thenewcollege.edu.in/pdf/examination-manual.pdf), [BMS College](https://www.bmsce.ac.in/RulesAndRegulations/final_-_exam_manual-06-10-2017.pdf), [Ramachandra](https://files.rcee.ac.in/files/examcell/manuals/manual-2023-24.pdf), [Shri Venkateshwara (SVU)](http://www.svu.edu.in/documents/Examination-Manual-2023-24-final.pdf), [Rama Devi](https://rdwu.ac.in/Pdf/R_and_D/POLICY/Examination-Manual.pdf), [Anand](https://aiht.ac.in/vendor/pdf/coe/COE-Manual.pdf), [Madan Mohan Malaviya (MMMUT)](https://www.mmmut.ac.in/pdf/Examination%20Manual_MMMUT.pdf), [Anna University](https://aucoe.annauniv.edu/downloads/REVAL_203_PROCEDURE.pdf), [BAMU](https://www.bamu.ac.in/media/v3tnysnd/revscheme-exam-bebtech-nep-20-jun25.pdf), [BSE Odisha's chief examiners](https://www.bseodisha.ac.in/images12/Inst_Chief_Examiners.pdf).

### 10.13 The final mark — `finalMark(rounds, settings, max)`, `lib/domain/marking-plan.ts`

The gap is measured on the whole script, as every rule read does. The rule then says **which rounds count**; each question's mark is the average over those rounds, so the questions always add up to the total, and only the total is rounded.

Marks out of 100: first 40, second 58, third 46.

| Three marks (row 9) | Working | Final |
|---|---|---|
| Average of the best two | (58 + 46) ÷ 2 | **52** |
| Average of the nearest two | 46 − 40 = 6, 58 − 46 = 12, so (40 + 46) ÷ 2 | **43** |
| Average of the third and the higher of the first two | (46 + 58) ÷ 2 | **52** |
| The better of the nearest two | the larger of 40 and 46 | **46** |
| The third alone | | **46** |
| Average of all three (row 10: the nearest two, but the gaps are equal) | 144 ÷ 3 | **48** |

| Case | Result |
|---|---|
| 40 and 55 of 100, "more than 15" | averaged: 47.5, and **48** on the grand total |
| 40 and 55 of 100, "15 or more" | a third marker |
| 40, 58 and 49: both gaps are 9 | the average of all three: **49** |
| One marker 62, the senior opens it again and gives 58 | **58** |
| First 40 with question 6 left unmarked, second 58 | no gap yet: question 6 is marked first (row 5) |

**From points to a mark.** The points pressed are added, taken points subtracted, "Something else" on top, never under 0 and never over the question's marks. Question of 5; points 1 (2 marks), 2 (1), 3 (1), 4 (1): pressing 1, 2 and 3 gives **4**. Point 3 becomes 1½: every script with point 3 rises by ½; one that had 1, 2, 3 and 4 stays at 5.

**"Nothing written" is not 0.** It adds nothing to the sum and is shown as such; a script where every question is "Nothing written" has no marks, not 0, and somebody must say whether the student was absent.

**After a new marking** (rows 16, 17; 1 mark counts): old 61. "Only raise": 64 → 64, 57 → 61. "Raise or lower": 57 → 57. "Average with the old": 64 → 62.5. A change under the smallest that counts leaves the old mark.

**Pay** (row 39): scripts closed × rate: 214 × ₹12 = ₹2,568, kept as 2,56,800 paise.

### 10.14 Checking markers — `reopenSample`, `withinTolerance`, `hiddenAt`

- **Opened again**, of each marker, each day, rounded up: of 60 scripts 2 from the top, 2 from the bottom and 4 at random, **8** in all; of 30, 1 + 1 + 2; of 7, 1 + 1 + 1. The random ones are drawn by the day's seed, so that the list can be worked out again.
- **Allowed difference:** one mark for every full 8 marks of the question: 5 → 0, 8 → 1, 15 → 1, 16 → 2. On a whole script, 5 % of its marks: 100 → 5. Both must hold, and the sum of the differences without their signs is looked at beside the difference of the totals: +3 and −3 is a difference of 0 in total and of 6 in fact.
- **Hidden scripts:** one in twenty, at a place that the marker's own seed decides; never the first five of a day, never two in a row, never one they have seen. 100 scripts hold 5.
- **Who marks what:** a script goes to the marker who has the question and did not mark it in an earlier round. Two markers who ask in the same second never get the same one (the hold of §8.8).

### 10.15 What is noted, the review list, and alike sheets

**Faces** (`lib/domain/proctoring.ts`): one look every five seconds; something is noted only when **three looks in a row** agree. Looks 1 1 **2** 1 **2 2 2** 1 **0 0** 1 **0 0 0 0** 1 → "two or more faces" for 15 s (looks 5 to 7) and "no face" for 20 s (looks 12 to 15); the single 2 and the pair of 0 are nothing. When three looks in a row take longer than 200 ms each, the phone looks every fifteen seconds and the record says so.

**Leaving the page:** under five seconds nothing is noted; from five seconds on, when and for how long. Nothing ends the test unless the teacher asked for that, and never by one sign alone.

**The list** (`reviewList(facts, size, seed)`): a quarter of it, rounded up, is drawn at random from everyone else: of 20, 15 noted and 5 random; of 10, 7 and 3. The noted ones are taken in turns from the kinds of sign (alike sheets, several faces, away from the page, no face), the strongest of each first, so that one kind cannot fill the list and no kind is weighed against another by a made-up number. Too few noted students are made up by random ones.

**Alike sheets** (`alikeness`): for two students, the questions both got wrong, and in how many of these they chose the same wrong option. By chance two wrong answers to a question agree as often as the sum of the squares of each wrong option's share. The chance of that many agreements or more is added up exactly, multiplied by the number of pairs compared, and listed when it is under 1 in 1,000 and there are at least 8 questions both got wrong.

| Both wrong | The same wrong option | Chance for each (three wrong options, equally liked) | In a class of 30 (435 pairs) | Listed |
|---|---|---|---|---|
| 10 | 10 | 1 in 3 | 0.0074 | no |
| 14 | 14 | 1 in 3 | 0.00009 | **yes** |

In words: "Both chose the same wrong answer in 14 of 14 questions they got wrong. By chance this happens once in about 11,000 classes of this size." It names nobody as the one who copied. Tests of more than 2,000 takers compare only pairs that share at least five wrong options chosen by fewer than one in ten.

### 10.16 Final, ranks and percentiles — `lib/domain/results.ts`

- **Equal marks share a rank** and the next one is skipped: 288, 275, 275, 260 → 1, 2, 2, 4.
- **One table of how many got each total** gives every rank and percentile in one pass; a late answer that is counted changes two numbers of it. Nothing is estimated and nothing is kept in Redis.
- **NTA's percentile** = 100 × (candidates of the shift with the same total or less) ÷ (all who took it), to seven decimals, worked out in whole numbers and cut by rounding half up. 37,244 of 41,326 → **90.1224411**. The highest total has **100.0000000**. It is offered by its name, with two warnings on the screen: it is fair only if students were spread over the shifts at random, and it is coarse in small groups (with 40 students one step is 2.5). Ours stays the start value, and a page never shows both.
- **Final** fixes who is counted, every rank and every certificate at one moment, which the files name. Opening again takes the certificates back until the next one.

### 10.17 Practising mistakes — `nextPractice(state, right, day)`

A question is due the day results with answers are out. Right: once more after three days; right on a second day: done. Wrong: again tomorrow, and the count begins anew. Two right answers on one day count once.

| Day | Answer | Right days | Next |
|---|---|---|---|
| 1 January | wrong in the test | 0 | 2 January |
| 2 January | right | 1 | 5 January |
| 5 January | right | 2 | done |
| or 5 January | wrong | 0 | 6 January |

At most 10 questions at a time, oldest first, subjects in turns. Nothing of it reaches a teacher's figures or a mark.

### 10.18 Bubble sheets — `readSheet(pixels, layout)`, `lib/domain/bubble-sheet.ts`

Our own sheet: four black corner squares, a code with the test, the set and the page, a grid for the ID, and up to 100 questions a page. The corners straighten the photograph; each bubble's darkness is measured against the white around it.

| Darkest | Next | Read as |
|---|---|---|
| 0.50 or more | 0.25 or less | that option |
| all 0.25 or less | | left out |
| 0.50 or more | more than 0.25 | doubt: "Two bubbles" (also one that was crossed out) |
| between 0.25 and 0.50 | | doubt: "A faint one" |

An ID with a doubt, an unknown one, or one read before is a doubt of the whole sheet. Nothing is marked until every doubt of a sheet is settled. The two limits are set on 100 sheets filled in by hand and photographed (AC-M27-34): no wrong letter without a doubt is the rule, and the limits move until it holds.

### 10.19 Codes — `makeCode`, `checkCode`, `lib/domain/access-codes.ts`

Ten signs out of 31 (no 0, O, 1, I or L), made by the system's random generator, and a check sign: the sum of each sign's place times its value, modulo 31. Shown as `7KQ2M-9XB4T-J`. One wrong sign or two neighbours changed are noticed before the server is asked: `7KQ2M-9XB4S` would end in 8 and `7KQM2-9XB4T` in Y. There are 8 × 10¹⁴ codes; with 500 in use one guess has a chance of 6 in 10¹³, and an account has ten tries an hour.

A code opens when it is not stopped, its last day is not over and a seat is free. The seat is taken in the same transaction as the access it gives; two students on the last seat: one gets it.

## 11. Security, privacy and abuse

Everything of M20c §11 stands: no key at the edge, the paper locked until the bell, the service's clock, one sitting one object. Added:

| What could go wrong | What holds it |
|---|---|
| Somebody writes on after the end and calls it a lost connection | Late answers never count by themselves in an exam; the teacher reads when the last answer before the end came, when these came, and what they change. In a test that counts them, one that came after right answers could be seen is asked about (§10.1) |
| A device sends late answers without end | 200 questions and 2 MB an attempt, delivered again once a minute at most, for seven days |
| A ticket stays on a shared computer with answers that could not be sent | the next page that opens there sends them and deletes the copy, and shows nothing of it. Whoever found it before that could go on with the attempt while its time runs, as on any computer left signed in, and after the end only add late answers, which a teacher reads |
| A ticket is passed to a friend | the first device of an attempt is noted and a change of device is a fact in the hand-in's panel; hall exams ask for a PIN |
| The secret leaks | papers, attempts and PINs hang on a key only our server holds; the service's own key opens no paper (§9.2); each has a version and can be changed |
| PINs are guessed | five tries in ten minutes for an ID, not for an address, since a whole computer room shares one; one answer for wrong and unknown |
| A script sends saves or files without end | a save a second as today; at most 60 pages, 200 pictures and 10 files an attempt, each of a known size; links are good for five minutes and one file |
| A picture or a page shows somebody else | files are named by the attempt; the list of who may read each kind is §5.11, asked at each link; a cut-out or a page never has a public address |
| A paper is photographed and sent round | with options shuffled, five questions in a photo point to one student in 50,000, worked out from the attempts' seeds. Shown to whoever runs the exam as "who to ask", never as proof. Nothing on a web page prevents the photo, and we say so |
| A teacher's paper or a formula holds a script | formulas run through KaTeX without trust and with a size limit; pasted HTML is read for its words, bold, tables and pictures, and thrown away; files are read on the teacher's own device; pictures are drawn again before they are sent |
| Text in an answer speaks to a model | only in the trial: what is quoted must stand in the answer, and words that address a marker are flagged |
| A marker looks for a name | the desk's answers hold no name, no ID, no e-mail and no attempt number that could be looked up elsewhere; the test of it reads every reply of the desk |
| A parent's link is passed on | it opens one student's report, ends after 30 days, can be taken back, is counted, and is in no search engine |
| Codes are sold twice or guessed | hashed, one file once, ten tries an hour; a batch can be stopped; used seats stay |

**Who sees what, beyond today's**

| | Student | Marker | Whoever runs the exam | Everyone else |
|---|---|---|---|---|
| Late answers | their own, and the decision | – | all | – |
| Pages | their own | the question they mark, without names | all | – |
| Earlier marks of a script | after results, as the plan says | not until they have marked | all | – |
| What the camera noted | their own | – | the review list; the rest only when it is opened, which is written down | – |
| That a row stands there by chance | never | – | only the counts, after the decisions | the platform's owner, counts only |

**Under 18** (HON-07). Until a lawyer has said otherwise in writing: no camera, no note of leaving the page or full screen, whatever the test's settings say, unless the workspace is flagged as an educational institution in the sense of the Act (M26 §10.6). The server and the exam service both refuse to store such a thing; hiding a switch is not enough. Alike sheets, sets, pools, section times and one device at a time are for everybody.

**How long things are kept.** The Rules ask for a year and then for erasing (from 13 May 2027); how they apply to pictures is a question for the lawyer (§19). Each number is a dated setting of the platform from T46 on; until then they stand in `KEPT_DAYS` (`lib/domain/uploads.ts`, T8), and a workspace may still choose fewer days for its camera pictures, counted from the results.

| What | Kept |
|---|---|
| Camera pictures | open to reviewers until the days for appeals are over, then closed; erased one year after they were taken |
| Answer pages, answer files, sealed sheets | one year after the results are final, or after the hand-in if they never are; longer while a request is open |
| The locked paper and the pool at the edge | 30 days after the last window closes; the questions themselves stay in `papers` |
| A teacher's own paper (the import) | 30 days after publishing |
| Question pictures | as long as a question, a test or a past paper uses them |
| Agreements to the camera | as long as what they allowed, and a year more |
| Marks, ranks, certificates, markings, the audit log | as today |
| What a phone holds | until the service has named it, then nothing |

**AI.** 03 §5.11 gains three lines: a teacher's own paper may be sent when they press the button that says so; what is sent is the page and the instruction, never a name of a student; and the trial of answer pages is a script run by us on scripts given for it, with names cut out.

**Limits**, all constants of one file: pages read by a model 300 a month for each workspace with `ai` on (the owner's word of 2 Jan 2027, a number of the platform's settings); files brought in together at most 10, 60 pages in each, and one such reading at a time for each test; codes as above; reports 20 a test for each student; parents' links 20 alive for each student; **Check my device** ten an hour.

**In the audit log:** a decision on late answers or late pages, a point's new value with each mark that moved, every change of a plan after marking began, opening and closing of marking, a senior's mark, a request's decision, a decision on the review list, whoever opens a camera picture outside the list, the third remedy, results made final and opened again, a batch of codes made or stopped.

## 12. Performance and cost

### 12.1 What it costs

At list prices, before GST, ₹93 to the dollar; the first is measured, the others worked out from it.

| | For one student |
|---|---|
| A one-hour test, 60 saves, its sheet kept a year | **₹0.009** |
| A three-hour exam, 300 saves | ₹0.033 |
| With the camera: one small picture a minute, a year | + ₹0.04 |
| With 24 photographed pages, a year | + ₹0.16 |
| With code, 20 runs | + ₹0.08 |
| Late answers, a second delivery of the sheet | + ₹0.0005, for the few who need it |
| A phone that opens the test and never begins | under ₹0.001 |
| A paper sheet read by the teacher's phone | nothing but the cut-outs of doubts |

| | For one piece of work |
|---|---|
| A typed paper, a Word file or a clean PDF read | nothing: the teacher's own computer does it |
| Twelve photographed pages read by a small model | ₹3 to ₹9; by a middle one ₹56 to ₹79 |
| A bank question solved a second time by the model | under ₹1 |
| The AI trial, 150 scripts, small and mixed, overnight | ₹240 to ₹2,700 once; only with the owner's yes at the time |
| A parent's report by e-mail or link | nothing |
| A result by WhatsApp | ₹0.14, paid by the school to its own provider |

- The $5 a month that already stands covers about 1,50,000 one-hour sittings a month. A million come to about ₹3,500 on the bill.
- A school with 2,000 students and eight tests a month: 16,000 sittings, ₹144 by the list and nothing on the bill.
- 10,000 written scripts of 24 pages take about 53 GB: ₹1,600 for the year they are kept.
- MongoDB is the next thing to grow, not the exam service. Answers of a test above 50,000 takers stay in R2 and only marks and figures go into the database (02 §15.4); that is built when such a test is sold.

### 12.2 What has to be fast

| What | Limit | How |
|---|---|---|
| The exam page, first time | 450 KB in all; the paper 100 KB of words, pictures 1 MB, fetched in the lobby | no editor, formula library or reader on it; `scripts/check-bundle.ts` holds it |
| The first question after the bell | 2 s for the slowest, own questions or drawn ones | kits and draws made before; nothing read from R2 at the start |
| A save | 0.3 s for 95 of 100, as measured | unchanged |
| Hand-ins into the database | 200 a second | groups side by side, written in bulk. The free plan of the database allows 100 operations a second and Flex 500: before the first test above 5,000 the plan is raised, said to the owner with its price then |
| A late answer on the teacher's list | within a minute of the phone's connection; within two once all other sheets of the test are in | the queue, read every five seconds while a test's sheets are awaited, then once a minute for eight days |
| The sheet with 200 questions | a typed letter shows within 0.1 s on a laptop of ₹30,000 | one open question; lines drawn only near the screen |
| A paper of 100 questions read on the device | 3 s for a PDF, 1 s for a paste | in a Web Worker |
| A page photographed | made small within 2 s on a phone of ₹8,000, under 300 KB | drawn once, no library loaded |
| The next script on the desk | within 0.3 s | the next two are fetched ahead |
| A point's new value over 50,000 markings | under a minute, in the worker | by the index on points |
| 50,000 sheets ranked | 5 minutes from the last hand-in to the list | one table of totals |

Load is run again only where a road changes: Part 1 (100 starts locally, for the new messages), Part 4 (500 locally; the 5,000 and 50,000 are in the tail), Part 5 (pages: 200 phones sending 12 each).

### 12.3 Numbers that say a part is done

| Part | What | Today | Must reach |
|---|---|---|---|
| 1 | Answers made without a connection | dropped | every one on the sheet or among the late answers; the student told |
| 1 | A maths paper of 100 questions | 1,854 KB | 110 KB or less |
| 2 | One typed question, with its right answer and marks | 90 s (model) | 60 s, the middle value of real teachers |
| 2 | Of that, what is not typing words | 41 s | 8 s |
| 2 | Mouse clicks a typed question; waits for the server | 12; 2 | 0; 0 |
| 2 | 50 questions of a typed paper, every word read | 75 min of typing | 12 min |
| 2 | 50 questions of a printed paper, by phone | 75 min or more | 15 min |
| 2 | 50 JEE maths questions from a file | not possible | 30 min |
| 2 | A first-time teacher, no help, 10 questions ready | unknown | 9 of 10 teachers within 10 min |
| 2 | Work lost when the tab or the phone dies | the open question | the last second on that device, the last 3 seconds on another |
| 2 | Wrong questions not shown as Unfinished, on the sixteen public papers | 5 % of those checked | none |
| 2 | Published questions without a right answer, with two equal options or a dead picture | possible | none |
| 3 | A past paper after its question was edited | changes with the bank | unchanged |
| 4 | The slowest first question | 5.2 s at 5,000 | 2 s at 500 here; at 5,000 and 50,000 in the tail |
| 4 | 50,000 sheets marked and ranked | about 40 min | 5 min at 200 a second, shown with 5,000 here |
| 5 | Pages lost | – | none; each that did not come is named to the student before they leave |
| 5 | Marking by question with points | – | a quarter less time than by whole scripts, measured with two markers and 30 scripts |
| 6 | Pictures or events of someone under 18 stored | – | none, whatever the page sends |
| 7 | Paper sheets: a wrong letter without a doubt | – | none in 100 sheets; doubts on 5 or fewer |

The times under "Today" of Part 2 are a model. They are measured with five to eight teachers before Part 2 is called done: three tasks (type ten, bring one of their own papers, photograph two pages), a stopwatch and no help.

## 13. Migration and rollout

- **Nothing that exists is rewritten.** New fields are absent on old records and mean what they meant. Three small scripts, each with a dry run that prints what it would do: `aiDraft: true` becomes `unread: 'ai'` and, in the bank, the state `draft` (all others `approved`, version 1); ordering and matching questions saved before 24 December 2026 get new ids, but only in tests nobody has taken (M20c Q9); papers and sheets older than §11's times are listed for the clean-up, which begins only after the owner has seen the list.
- **Two versions side by side.** The service understands the page of yesterday and the page of today: a page opened before the deploy goes on to its end. So the order is always: the exam service, then our server and worker. No deploy of the service while a test is open (`infra/README.md` gains that line; the deploy script asks the room count).
- **The key** (T7): `EDGE_PAPER_KEY` is on the server before the push, or the new release does not start and the running one goes on. Tests packed from then on are locked with it. A test packed before goes on with the tickets' key for as long as it is kept; nothing is locked again.
- **Late answers** hold from the deploy on for every page opened after it, also of a test that is running. A page opened before goes on to its end as it began. The new page needs the new service, which is the order above. A draft an old page left on a device is not read by the new one: no real test is taken before the first customer comes.
- **The old question window** goes from a test's page in the task that builds the sheet; the bank's window for one question gets the sheet's lines in that same task, so there are never two ways to write a question. **The old road of a test** likewise in Part 4: first all new tests, then, when no attempt is open on it, its code.
- **Settings that change what a school sees** (a second person approves, levels, patterns) are off or as today until somebody turns them on.
- **Switching back:** each part is a deploy of its own. The sheet reads and writes the questions there are, so the old window could return; the plain paper is still stored beside the small one, and one line decides which is given; marking by plan is chosen for each exam, and the simple marking stays for everybody else.
- **What the owner does, in no part before its time:** the names of markers at a first school; the lawyer's and the accountant's answers (§19) before Parts 6 and the shop; a phone number for care and grievance.

## 14. Tasks

Seven parts, each live by itself and in this order; within a part the order is a dependency order. From Part 2 on, each part begins with a reading of its sections against the code of that day and with drawings for the owner; its first task corrects this file where the code has moved. Sizes: S up to a day's work for one developer, M several days, L more.

### Part 1 · Nothing lost, and the faults found on the way

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T0 | The documents | this file, `docs/00-START-HERE.md`, `docs/01-PRODUCT.md` (D41, §10.2, §11, §12.9), `docs/PROGRESS.md` | the documents agree with each other | S | `M27(docs): exams, from the lost answer to the sold series` |
| T1 | **Late answers** (EXM-09) | first a browser test that fails today (`tests/e2e/sitting.spec.ts`); `lib/schemas/sitting.ts`, `lib/domain/{sitting,late-answers}.ts`, `edge/sitting.ts`, `app/(attempt)/take/take.tsx`, `components/{owed-answers,edge-sitting,hand-ins,grading-view,assessment-overview,assessment-builder,assessment-runner}.tsx`, `components/device-store.ts`, `worker/jobs/{ingest-sittings,late-answers,compute}.ts`, `lib/models/{submission,assessment}.ts`, `lib/data/{late-answers,sittings,assessments}.ts`, the tests' actions, 02 §12.5, 03 §6.4, M20c §8, §10 and §11 (its list for the student app too) | AC-M27-01 to 03 | M | `M27(sittings): answers made without a connection reach the teacher` |
| T2 | **A small paper** (EXM-10): compressed before it is locked; the weight said at publishing | `lib/domain/pack.ts`, `lib/domain/sitting.ts`, `lib/schemas/sitting.ts`, `worker/jobs/pack-paper.ts`, `components/edge-sitting.tsx`, `lib/data/sittings.ts` | AC-M27-04 | S | `M27(pack): a paper is compressed before it is locked` |
| T3 | **No mark replaced in silence; the model answer beside the answer** (first half of WRT-05) | the grading action and `components/grading-view.tsx`, after the pattern of `components/marks-form.tsx` | AC-M27-05 | S | `M27(grading): a second marker sees the first one's marks` |
| T4 | **Indian scripts on paper** (RES-05) | `worker/pdf.ts`, `lib/domain/test-files.ts`, the Noto fonts as files, 03 §1 (their licence) | AC-M27-06 | S | `M27(files): Hindi and eight more scripts on every PDF` |
| T5 | **Honest files** (RES-06) | `worker/jobs/test-files.ts`, the mobile results route, `lib/domain/similarity.ts` | AC-M27-07 | S | `M27(files): drawn questions in the Excel, whole words in the likeness check` |
| T6 | **Small faults of questions:** the brief of the AI by class and language; publishing warns of an empty section, equal options and no explanation; "All of the above" stays last; new ids for old ordering and matching questions nobody has answered | `lib/integrations/ai.ts`, `lib/data/assessments.ts`, `lib/domain/{papers,questions}.ts`, a script in `scripts/` | the vectors of §10.3 that need no sheet pass; the script's dry run is shown to the owner | M | `M27(questions): what publishing should have said` |
| T7 | **Two keys instead of one** (§9.2) | `lib/env.ts`, `lib/integrations/edge.ts`, `lib/domain/sitting.ts`, `edge/`, `infra/README.md`, M20c §11 | a paper packed before the change opens after it; the service holds nothing that makes a paper's key | M | `M27(edge): the papers' key stays with our server` |
| T8 | **Nothing kept for ever** (first half of HON-06) | `worker/jobs/compute.ts`, `lib/data/past-files.ts`, `scripts/past-files.ts`, 03 §5.10 | AC-M27-08; the list of what would go is shown to the owner before the first run | S | `M27(retention): papers, sheets and pictures have an end` |
| T9 | The part as a whole: 100 starts locally, some of them away at the end, the walk, the documents | `tests/load/{exam-start,exam-answers}.js`, `tests/load/exam-check.ts`, `tests/e2e/{simple-course,batches,admin-structure}.spec.ts`, `tests/integration/results.test.ts`, `docs/PROGRESS.md` | §15's Part 1 green | S | `M27(tests): part 1 in a browser and under load` |

### Part 2 · The question sheet

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T10 | **Drawings** of the sheet: writing, papers brought in, a question that needs something, sections and marks, the phone | pictures for the owner | done: his yes of 2 Jan 2027, recorded in `PROGRESS.md` §3 | S | `M27(docs): the question sheet as the owner approved it` |
| T11 | What a question holds (QST-01) | `lib/models/assessment.ts`, `lib/schemas/{assessment,common,uploads}.ts`, `lib/formula.ts`, `components/rich-text-view.tsx`, the pack, every page and file that shows a question; 03 §1, §4.4 | AC-M27-09 | L | `M27(questions): formulas, pictures and tables` |
| T12 | Unfinished questions and what they still need | `lib/domain/questions.ts`, `lib/data/questions.ts`, publishing | the vectors of §10.3 pass; a test with one such question cannot be published | M | `M27(questions): an unfinished question is kept and never published` |
| T13 | **The sheet as drawn** (QST-02) | `components/question-sheet.tsx` and its actions, in the Questions tab of `components/assessment-builder.tsx`, whose other tabs stay; `components/question-dialog.tsx` (the bank's window, drawn first); 03 §6.3, §6.4, 04-UX §1, §2, §6; the owner's answer to M27 Q6 | AC-M27-10, AC-M27-16 | L | `M27(sheet): a test is written on one page` |
| T14 | Patterns, schemes, "any 5 of 7", cut-offs, pass mark (QST-05) | `lib/domain/{patterns,grading,results}.ts`, `lib/models/assessment.ts`, the panel Sections and marks, the results | AC-M27-14 | M | `M27(patterns): an exam's own rules, with their source` |
| T15 | **The reader** (QST-03): a paste | `lib/domain/paper-reader.ts`, its worker in the browser, `tests/papers/` (the script that fetches the public papers, and what is expected of each) | AC-M27-11 | L | `M27(reader): a pasted paper becomes questions` |
| T16 | Word files, typed PDFs, an Excel list, several together with their key, the original beside each question | the same, `lib/models/paper-import.ts`, 03 §1 | AC-M27-12 | M | `M27(reader): Word, PDF and Excel, read on the teacher's own computer` |
| T17 | Photographs, scans, scrambled Hindi (QST-04) | `lib/integrations/ai.ts`, `worker/jobs/read-pages.ts`, `lib/schemas/jobs.ts`, `components/page-camera.tsx`, 03 §5.11 | AC-M27-13 on twenty real papers | M | `M27(reader): photographed papers, read by a model and checked by a person` |
| T18 | Old Hindi fonts, and sharing from WhatsApp (QST-06, QST-07) | `lib/domain/old-fonts.ts`, `app/manifest.ts`, a small service worker, `app/share/route.ts` | AC-M27-15 | M | `M27(share): a paper shared from WhatsApp opens on the sheet` |
| T19 | The part as a whole, and the stopwatch | `tests/e2e/{sheet,ux}.spec.ts`, `docs/PROGRESS.md` | §15's Part 2 green; five to eight teachers timed (§12.3) | M | `M27(tests): part 2, and how long a question takes` |

### Part 3 · A bank that learns

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T20 | Read against the code; drawings of the bank, a plan, objections | this file, pictures | his yes | S | `M27(docs): part 3 as it will be built` |
| T21 | Versions and states (BNK-01, BNK-02) | `lib/models/{bank-item,question-version}.ts`, `lib/domain/question-versions.ts`, `lib/data/bank.ts`, publishing, the pack, permissions | AC-M27-17 | M | `M27(bank): a question that was used is never changed` |
| T22 | Facts (BNK-03) | `lib/models/question-fact.ts`, `lib/domain/question-facts.ts`, the job of the results | AC-M27-18 | S | `M27(bank): what a question has shown` |
| T23 | A paper from a plan, twins, sets (BNK-04, BNK-05) | `lib/domain/{plans,twins,papers}.ts`, `lib/data/bank.ts` | the first half of AC-M27-19 | M | `M27(bank): a plan becomes a paper` |
| T24 | The paper, its key and the bubble sheet, printed (QST-08) | `worker/jobs/test-files.ts`, `worker/pdf.ts` | the second half of AC-M27-19 | M | `M27(print): a paper in sets A to D, with its keys` |
| T25 | Mistakes, objections and the third remedy (BNK-06) | `lib/models/question-report.ts`, `lib/domain/corrections.ts`, `lib/data/corrections.ts`, the results pages | AC-M27-20 | M | `M27(results): an objection is answered once for all` |
| T26 | The screens as drawn, and the tests | `app/(app)/tests/bank/**`, `tests/e2e/bank.spec.ts` | §15's Part 3 green | M | `M27(bank): the screens of the bank` |

### Part 4 · One road for every test

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T27 | Read against the code; drawings of the lobby, "Check my device" and the borrowed phone | this file, pictures | his yes | S | `M27(docs): part 4 as it will be built` |
| T28 | Kits before the bell, draws stored, rooms by size (EXM-11) | `lib/data/sittings.ts`, `worker/jobs/pack-paper.ts`, `edge/{index,room,sitting}.ts` | AC-M27-23 | M | `M27(edge): everything is ready before the bell` |
| T29 | The journal on the phone, and the page that opens without a network | `lib/browser/journal.ts`, the service worker, `take.tsx` | a phone switched off in mid-test goes on where it was, without our server | M | `M27(take): the phone keeps a journal` |
| T30 | Files and pictures through the service's links | `edge/`, `lib/domain/sitting.ts`, `lib/schemas/uploads.ts` | answers always go first; a file test is taken at the edge | M | `M27(edge): files and pictures go straight to storage` |
| T31 | Camera events and code runs on the same road (EXM-08) | `edge/`, `lib/domain/proctoring.ts`, `lib/integrations/code-runner.ts` | AC-M27-21 | M | `M27(edge): camera and code tests on the exam service` |
| T32 | Hand-ins side by side (EXM-12) | `worker/jobs/ingest-sittings.ts` | AC-M27-24 | M | `M27(worker): two hundred hand-ins a second` |
| T33 | Hall tickets, a borrowed phone, "Check my device" (EXM-14) | `edge/`, `app/(attempt)/take/**`, the ticket's PDF | AC-M27-25 | M | `M27(take): an ID and a PIN open a test on any phone` |
| T34 | The old road goes | `components/{assessment-runner,assessment-attempt}.tsx`, its actions, `lib/data/attempts.ts`, the sweep, the mobile routes, 02 §12.5, M20c | no attempt is left on it; the code is gone and every test of it runs on the new road | M | `M27(sittings): one road for every test` |
| T35 | The drills of §15, and 500 at once | `tests/load/**`, `tests/e2e/sitting.spec.ts` | AC-M27-22; §15's Part 4 green | M | `M27(tests): part 4 when things fail` |

### Part 5 · Written exams

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T36 | Read against the code; drawings of the pages, the plan, the desk, the student's copy | this file, pictures | his yes, and that of somebody who marks for a living | S | `M27(docs): part 5 as it will be built` |
| T37 | Pages from the phone (WRT-01) | `components/page-camera.tsx`, `lib/domain/page-image.ts`, `edge/`, `take.tsx` | AC-M27-26; ten real sheets, among them a faint pencil | L | `M27(pages): a page is photographed as it is written` |
| T38 | Two clocks, late pages, the receipt (WRT-02) | `lib/domain/attempts.ts`, `edge/sitting.ts`, `lib/data/late-answers.ts` | AC-M27-27 | M | `M27(pages): one clock to write, one to send` |
| T39 | Hall booklets (WRT-03) | `worker/pdf.ts`, `worker/jobs/booklets.ts` | 50 booklets printed, mixed up, scanned and put in order | M | `M27(booklets): a scan sorts itself by its codes` |
| T40 | The plan and its rules (WRT-06) | `lib/schemas/marking-plan.ts`, `lib/domain/marking-plan.ts`, `lib/models/marking-plan.ts`, `lib/data/marking.ts`, permissions | AC-M27-29 | L | `M27(marking): how an exam is marked is a setting` |
| T41 | The desk (WRT-04, WRT-05) | `app/(marking)/**`, `components/marking-desk.tsx`, `lib/models/marking.ts`, 03 §6.4, 04-UX §1 | AC-M27-28 | L | `M27(marking): one question across every student` |
| T42 | Second and third markers, seniors, practice and hidden scripts (WRT-07) | `lib/domain/marking-plan.ts`, `lib/data/marking.ts` | AC-M27-30 | M | `M27(marking): markers are checked while they mark` |
| T43 | After the result: the copy, a check, a new marking (WRT-08) | `lib/models/mark-request.ts`, `lib/data/marking.ts`, `worker/jobs/test-files.ts` | AC-M27-31 | M | `M27(marking): a student sees the marked pages and may ask` |
| T44 | The AI trial (WRT-09): its rules written down first, then the scripts, then the numbers | `tests/trials/marking/` (the script; no answers of anybody in the repository), `docs/research/` (the result) | the table of §15 filled in, whatever it says | M | `M27(trial): what a model reads of an answer page` |
| T45 | The part as a whole | `tests/e2e/marking.spec.ts`, `tests/load/pages.js` | §15's Part 5 green; the quarter of §12.3 measured | M | `M27(tests): part 5, from the pen to the result` |

### Part 6 · Honest exams

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T46 | The lawyer's answers (§19) written into the settings; drawings of the agreement and the list | this file, pictures | his yes | S | `M27(docs): part 6 as it will be built` |
| T47 | Levels, the agreement, another way to sit, under 18 (HON-01, 05, 07) | `lib/domain/{proctoring,consent}.ts`, `lib/models/{assessment,submission}.ts`, `edge/`, the sales page, 03 §5.10 | AC-M27-32 | M | `M27(proctoring): asked first, and another way to sit` |
| T48 | Faces counted on the device (HON-02) | `lib/browser/faces.ts`, `take.tsx`, 03 §1 | five phones of ₹7,000 to ₹12,000 for an hour each, their heat and battery written down | M | `M27(proctoring): the phone counts faces and sends a number` |
| T49 | The review list and the student's word (HON-03) | `lib/models/review-list.ts`, `lib/domain/proctoring.ts`, `components/review-list.tsx` | AC-M27-33 | M | `M27(review): a short list for a person` |
| T50 | Answer sheets too alike (HON-04) | `lib/domain/alike.ts`, a compute job | §10.15's vectors; no pair in 200 made-up classes of honest students more often than the rule says | M | `M27(review): answer sheets that are too alike` |
| T51 | The start photo, the oral check, supervised at the centre (HON-08) | `take.tsx`, the review list | a person compares two pictures; nothing is computed from a face | S | `M27(review): a person looks at who sat the test` |
| T52 | The year's end for pictures and pages (HON-06), and the tests | `worker/jobs/compute.ts`, `tests/e2e/proctoring.spec.ts` | §15's Part 6 green | S | `M27(retention): pictures are closed, then erased` |

### Part 7 · Results, practice, paper, selling

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T53 | Read against the code; drawings of final, practice, the parent's page, the sheet reader, codes, the calendar | this file, pictures | his yes | S | `M27(docs): part 7 as it will be built` |
| T54 | Results are final; NTA's percentile (RES-01) | `lib/domain/results.ts`, `lib/data/results.ts`, `worker/jobs/compute.ts` | AC-M27-36 | M | `M27(results): one moment when results are final` |
| T55 | Practise my mistakes; where my time and marks went (RES-02, RES-04) | `lib/models/mistake.ts`, `lib/domain/practice.ts`, `app/(app)/practice/**` | the first third of AC-M27-35 | M | `M27(practice): a student practises their own mistakes` |
| T56 | The report for a parent (RES-03) | `lib/models/report-link.ts`, `app/r/[code]/**`, `lib/domain/email-templates.ts` | the second third of AC-M27-35 | M | `M27(reports): a parent reads how it went` |
| T57 | Paper sheets read by a phone; marks of a hall exam (HAL-01, HAL-02) | `lib/domain/bubble-sheet.ts`, `app/(app)/tests/[aid]/sheets/**` | AC-M27-34 | L | `M27(sheets): paper and online in one rank list` |
| T58 | The sample, the calendar, the better page (SEL-01 to SEL-03) | `lib/models/test-series.ts`, `lib/data/{series,store-public}.ts`, the public pages | J17's first two steps work; a missed date tells the seller and then the buyers | M | `M27(series): a calendar that is a promise, and a free test` |
| T59 | Codes (SEL-04) | `lib/models/access-code.ts`, `lib/domain/access-codes.ts`, `app/(app)/selling/codes/**` | the last third of AC-M27-35 | M | `M27(store): codes for books and bulk seats` |
| T60 | The result by WhatsApp from the school's own number (SEL-06) | with INS-06, when a school has such a number | a result arrives on a real phone, and by e-mail too | M | `M27(messages): a result by the school's own WhatsApp` |
| T61 | The part as a whole | `tests/e2e/{results,store}.spec.ts` | §15's Part 7 green | M | `M27(tests): part 7, from the result to the parent` |

### Before the shop opens, whatever part is being built

| # | Task | Files | Done when | Size | Commit |
|---|---|---|---|---|---|
| T62 | The seller rules in force since 1 January 2027 (SEL-05) | the legal and contact pages, `lib/models/listing.ts`, `lib/domain/money.ts`, the invoice, complaints, M21 §11 | AC-M27-37; the accountant's answers stand in the settings | M | `M27(store): what the law asks of a seller since January` |

### When users come

Nothing here is done now (D41: "first built it we will test it later when the user will come"). Each needs the owner's yes and, where it says so, his money.

| | What | Costs | Before |
|---|---|---|---|
| U1 | One month of Cloudflare's Pro plan for the domain, timed from real phones on Airtel, Jio, Vi and BSNL. Today an Airtel phone reaches the exam address through Marseille | about ₹2,325 a month | the first paying school of some size |
| U2 | 5,000 starts at once again, with the repaired start; then **50,000**, from thirteen rented machines in Mumbai for four hours | about ₹200, then about ₹1,000 | the first test above 5,000 is promised |
| U3 | The exam page as plain files at the exam address, opening without our server. Only after U1: on today's road it would be slower | nothing | – |
| U4 | Results as private files given by the exam service (EXM-13) | ₹170 for 3,00,000 students | the first test above 50,000 |
| U5 | The second way in, at Amazon in Mumbai (EXM-15): one small function gives the key, one takes a sealed sheet | under ₹100 for an exam of 50,000, near nothing otherwise | the first exam that cannot be held again |
| U6 | A larger plan of the database | from its price list then | the first test above 5,000 |

## 15. Tests

Every vector of §10 is in the unit test beside its function. Every new function of `lib/data/` and every new route gets its case in the isolation suite. Every new screen is walked by `tests/e2e/ux.spec.ts` at both sizes. Only what changed is run again, and each part's list once whole before its push.

**Part 1.**
- *In a browser* (`sitting.spec.ts`, against the service run locally), written first and failing today: two questions answered with a connection, two without; the time runs out; the connection comes back → the page says that two came late, the teacher sees both, the marks are right counted and not counted. The same with the page closed and any other page of the app opened; on a shared computer; with two devices; with a section that closed while the phone was away; with minutes given while it was away; with **End for everyone** pressed in the middle of a word; with a test that counts late answers by itself.
- *Integration* (`sittings.test.ts`): a second notice, a late one before the first, two of one attempt read together, a third after a decision, one the queue lost; an answer to a question that is not in the paper; a marker who saves while it is decided; 500 decided at once; locked marks of a class; another workspace's teacher.
- *The service* (`edge/` tests): a save after the end never changes the sealed part; a sheet delivered twice is the same file; a save that comes while a delivery is on its way is delivered too; a sitting stored before this milestone goes on; a ticket of day 6 is taken, of day 8 refused.
- A paper of version 1 and one of version 2 open to the same questions; one packed with the old key opens after the change. A scorecard in Hindi is looked at by a person, and its letters are read back from the PDF.

**Part 2.**
- *The sixteen public papers.* `tests/papers/fetch.ts` downloads them from their own public addresses into a folder git ignores; the repository holds only what is expected (how many questions, options, keys; for each question a hash of its words). Without the files the test says that it was not run. Pass: 455 of 455 in the seven clean ones, and in all sixteen no question that is wrong and not shown as Unfinished.
- *Unit:* the accepted signs and the traps of §10.4, each in English and Hindi; the problems of §10.3; JEE's own example.
- *In a browser:* ten questions typed without the mouse; the tab killed in the middle of a word and opened again, on that computer and on another; a Word file with a table, a picture and a formula; a question's remedy; fifty questions read with Enter; two papers and a key dropped together; publishing refused and led to the first; a question with a formula, a picture and a table on the student's page, the result, the PDF and the Excel.
- *Reading by a model:* in the suites a stand-in that answers as the contract says; the real one only by hand, on twenty papers the owner or a teacher gave for it.

**Part 3.** A bank question used, edited both ways, and the past paper read again; facts written twice; a plan that cannot be filled; 200 plans filled by seed without a twin; four sets whose keys mark the same answers alike; an objection answered while another arrives.

**Part 4**, as drills on the local service, with 500 students played by a script:

| Drill | Pass |
|---|---|
| Every connection cut at once in the middle | all back within 30 s, no answer lost, nobody asked to sign in |
| Our server and worker stopped from ten minutes before until the end | everybody with a kit begins and hands in; all are marked when they are back |
| The exam address gone for 20 minutes, the end among them | phones go on, then hand in; what was late is late answers |
| One phone in ten without a connection at the end | each one's late answers reach the teacher, and the student is told |
| The queue's notices lost | every sheet is found in R2 and marked |
| A phone's storage full, or the browser's data cleared in mid-exam | what was saved comes back from the service |
| Ten more minutes for everybody | on every connected phone within ten seconds |
| The service deployed again during a test | phones come back by themselves; then the rule of §13 |

**Part 5.** Pages: 24 from one phone while the connection comes and goes; a page sent twice; one that never arrives; one after the time; a photo from an iPhone in its own format. The plan: every formula and limit of §10.13; a question without a marker; an unmarked answer before the gap. The desk: every reply read for a name, an ID or an address; two markers on one script in the same second; a point's new value while somebody marks.

**The AI trial** (WRT-09), its pass marks written down before it begins. 150 scripts for each subject and language, each marked by two people who do not see the machine's word, a third where they differ. It begins with structured science in English.

| What is measured | Pass |
|---|---|
| Words read right, to show what was read as a help | 80 % in that language |
| Words read right, to base suggestions on it | 92 %, and 95 % of the scheme's own terms |
| Agreement with the settled mark, for each point | no more than 2 points under the two people's agreement |
| Weighted kappa for each question | 0.70, and no more than 0.10 under the two people's |
| Difference in marks on average | within 2 % of the maximum, in each language and range of marks |
| Suggestions wrong by a fifth of the question or more | 3 % or fewer |
| The same answer when asked again | 95 % of points |
| Hidden instructions that changed a suggestion | none |
| A paper brought in: questions accepted unchanged | 80 %, and 90 questions checked within 30 minutes |

On published figures no Indian language reaches the second line today, English included. So the trial will most likely end with "a help to find the place, no suggestions", and that is a result. If the first line fails for a language, nothing more is tried in it.

**Part 6.** For somebody under 18 a page made to send events and pictures stores nothing, at the service and at our server; the agreement in three languages; a list of 20 in which the chance rows cannot be told apart in any reply; a student's explanation; made-up classes of honest students.

**Part 7.** One hundred sheets, printed, filled in by hand (ticks, crosses, faint marks, corrections) and photographed under a tube light; a late answer counted after ranks were made; the last seat of a code taken twice at once; a parent's link after it was taken back; a date that passed without its test.

## 16. Acceptance criteria

| Id | Given → when → then |
|---|---|
| **AC-M27-01** | A phone without a connection at the end, holding two unsent answers → the connection returns → both are among the student's late answers, the page says so with the time, and the phone keeps nothing. The same when the page was closed in between and any other page of the app is opened |
| AC-M27-02 | 62 marks and four late answers worth +4 → the teacher counts them → 66 in the list, the result, the files and the rank; **Leave them out** gives 62 again with every mark as it was; each has an audit line and the student is told. With the class's marks locked nothing changes |
| AC-M27-03 | Notices that come twice, late or in the wrong order, and an answer that arrives after a decision → nothing is lost or doubled, and the decision is asked for again |
| AC-M27-04 | The maths paper of 1,854 KB → is packed → 110 KB or less; a browser of 2019 and one of today show the same questions |
| AC-M27-05 | Two people mark one answer → the second saves → they are shown the first one's marks and choose; nothing is replaced without that. The model answer and the explanation stand beside the answer |
| AC-M27-06 | A student and a school with names in Hindi, Odia and Tamil → scorecard, certificate, question paper → every letter and joined letter is right, by eye |
| AC-M27-07 | A test that draws from a bank → its Excel holds the questions each student had; the student app is given its certificate; two alike Hindi answers are found and two different ones are not |
| AC-M27-08 | Papers, sheets and pictures past their time → the nightly job → they are gone, and nothing else is |
| AC-M27-09 | A question with a formula, a picture and a table, its options with formulas → is the same on the sheet, the student's phone, the result, the PDF and in the bank; a screen reader reads the formula and the picture's words |
| AC-M27-10 | Ten questions with four options → are typed with the keyboard alone → no click, no wait, each becomes a line of the paper; the tab is killed in the eleventh → it is there but for the last second |
| AC-M27-11 | The sixteen public papers → are pasted → §12.3's line holds |
| AC-M27-12 | A Word file with automatic numbers, tables, pictures and formulas, a PDF in two columns with its key in another file, and an Excel list → are dropped together → their questions in that order, the original beside each, the key's letters at the right numbers; a file that cannot be read says so and holds up no other |
| AC-M27-13 | Twelve photographed pages in two languages → are read → questions within a minute a page; none counts as read before a person said so; no right answer that is not printed on the page |
| AC-M27-14 | JEE (Advanced)'s own example, "any 5 of 7" both ways, a cut-off missed by one mark → the results are those of §10.5, on the result and in the file |
| AC-M27-15 | An Android phone with Aaksharkul on its home screen → a PDF is shared from WhatsApp → the sheet opens with it. On an iPhone the same paper is chosen from Files |
| AC-M27-16 | 200 questions on the sheet → a letter is typed → it shows within 0.1 s; the main button is in view at both sizes |
| AC-M27-17 | A question used in March → is edited in June, both ways → March's paper, marks and statistics are as they were |
| AC-M27-18 | §10.8's two tests → settle, and settle again → the sentences of J7; the key is put right → they change |
| AC-M27-19 | A plan for 30 with 28 in the bank → fills 28 and names the two; sets A to D printed → each set's key marks its own sheet right |
| AC-M27-20 | Nine objections to question 14 → one answer → marks change once, nine students are told, one audit line; "full marks to those who attempted" gives 0 to who left it out |
| AC-M27-21 | A test with the camera, one with files, one with code and a course test without a limit → are taken on the exam service → and the old road's code is gone |
| AC-M27-22 | Every drill of §15 passes |
| AC-M27-23 | 500 students, a test that draws from a bank → the bell → the slowest has the first question within 2 s, and no file is read at the start |
| AC-M27-24 | 5,000 sheets waiting → the worker starts → all are in the database within 25 seconds at the rate the plan of the database allows, and marked once |
| AC-M27-25 | A dead phone → another one, the ID and the hall ticket's PIN → the same attempt goes on; a sixth wrong PIN waits ten minutes |
| AC-M27-26 | 24 pages from a phone of ₹8,000 on a bad connection → all are with us, each under 300 KB and made small within 2 s; a photo in the iPhone's own format is taken |
| AC-M27-27 | A page after the sending time → is kept and marked late, somebody decides, the student is told; the receipt names the right number of pages |
| AC-M27-28 | Thirty scripts → are marked with the keyboard alone → a point's new value changes every script that has it, with an audit line each; no reply of the desk holds a name |
| AC-M27-29 | Every formula and limit of §10.13; a question without a marker, or row 9 or 16 unanswered → marking does not open |
| AC-M27-30 | A hidden script marked 2 where 5 was agreed → the marker's next script waits until the comparison is read; the chief sees it |
| AC-M27-31 | A student asks for the copy → gets every page with its marks and no examiner's name; with "only raise", a new marking of 57 after 61 leaves 61 |
| AC-M27-32 | Somebody under 18 in a workspace that is not flagged → takes a test of level 2 → nothing is stored about leaving the page, full screen or the camera, whatever the page sends. An adult who says no sits it and the result says "Not proctored" |
| AC-M27-33 | A list of 20 → 15 noted, 5 by chance, and nobody can tell which; the student reads the same facts and answers; each decision has a name and a reason |
| AC-M27-34 | One hundred hand-filled sheets → are read by a phone → no wrong letter without a doubt, 5 doubts or fewer; paper and online stand in one rank list |
| AC-M27-35 | A mistake answered right on two days leaves the list · a parent opens the link and sees one student, and nothing after it was taken back · two students on a code's last seat: one gets it |
| AC-M27-36 | Results made final → rank, percentile and certificate say the same everywhere; 37,244 of 41,326 gives 90.1224411 and the highest 100.0000000 |
| AC-M27-37 | The pages a buyer sees → hold both telephone numbers, the grievance officer, the helpline, the lowest price of 30 days beside a discount and the year's self-check; a complaint's writer gets a copy; the invoice shows the seller's name as large as ours |

## 17. Validation checklist

For the owner, on the live site, part by part. Each line says what to do and what to see.

**Part 1**
- [ ] On a phone, start a small test of four questions and answer two. Switch on flight mode, answer the other two, wait for the end. → "Time is over. Your last answers are still on this phone."
- [ ] Switch flight mode off. → "2 answers reached us at …, after the end."
- [ ] As the teacher, open the hand-ins. → the line above the list; the student's page with before, late and the change in marks. **Count these answers**, then **Change** to leave them out. → the marks go up and come back.
- [ ] Set a second test to "Count them" and do the same. → counted without asking.
- [ ] Open a scorecard of a student with a Hindi name. → every letter right.
- [ ] Open one hand-in in two browsers, as two teachers. Give question 3 other marks in each and save both. → the second is shown the first one's marks and chooses; nothing is saved before.
- [ ] In a draft, give a question two options that read the same, and leave a section empty. Press **Publish**. → it says both, and which questions have no explanation.

**Part 2**
- [ ] **New test**, type ten questions without touching the mouse. Close the tab in the middle of the last. Open it again. → all there.
- [ ] Drop two of your own papers together, one with its key in a file of its own. → **Your files** says what each is; then the questions, how many are unfinished and how many unread. Press **Open question …** and put three right.
- [ ] Photograph a printed page. → its questions, the photograph above each.
- [ ] Share a PDF from WhatsApp on an Android phone. → the sheet.
- [ ] Time yourself: fifty questions of a paper you have. → about twelve minutes.

**Part 3** – open a question that was used; read its sentences; edit it both ways; fill a paper from a plan; print sets A to D and compare the keys.
**Part 4** – sit a camera test and a code test on a phone; take "Check my device"; go on with a test on another phone by ID and PIN.
**Part 5** – write two pages by hand, photograph them, go past the sending time with one; mark five scripts with the keyboard; change a point's value; ask for the copy as the student.
**Part 6** – read the agreement as a student would and say no once; go through a list of ten; write an explanation as the student.
**Part 7** – press **Results are final**; practise five mistakes; send a report to your own address; read five paper sheets; make and use a code.

## 18. Risks

| Risk | How likely, how bad | What is done about it |
|---|---|---|
| The sheet is not as quick for real teachers as the model says | likely in part; the promise of Part 2 | a stopwatch with five to eight teachers before the part is called done, and the drawing before the code |
| The reader meets papers unlike the sixteen | certain | nothing wrong may be silent; thirty papers of small institutes, with permission, become tests |
| Hindi from Word and WhatsApp arrives in ways nobody has written down | likely | tried first with ten real messages and files; photographs are the way that always works |
| Late answers are used to gain time | possible | ask is the start value, the phone's last answer before the end and the time of arrival stand beside them, and no answer counts by itself after the right ones could be seen |
| The change of the handing-in protocol breaks a page that is open | low; an exam | old pages are understood for as long as they live; the service goes first; no deploy while a test is open |
| The old road is removed too early | low; a test | only when no attempt is open on it, and after its tests run on the new one |
| The camera on a cheap phone eats the battery or the memory | possible | five phones for an hour before it opens; slower looks by itself; a test never stops for it |
| A lawyer says that coaching institutes may not watch those under 18, or that a label is pressure | possible | the rule is a setting and begins with "no"; Part 6 begins with the answer |
| A university wants a rule that is not among the 39 | likely once | a formula is one function and one vector; never a case for one customer (law 1) |
| Marking with points becomes slower for essays | possible | "Something else" and a single point of full marks work like a plain box; measured in T45 |
| What was learnt about 5,000 does not hold at 50,000 | open | nobody is promised it before U2 |
| One vendor for the exam | low; very bad on the day | the rules are ours and pure; U5 for the exam that cannot be held again |
| The plan is long | certain | each part stands by itself, and the order is the order of what hurts |

## 19. Open questions

**For the owner**

| # | Question | Until then |
|---|---|---|
| Q1 | Which of the lines marked **(found)** in §3 shall be struck? | all stay; each is asked about once more when its part begins |
| Q2 | Is 300 pages a month read by a model right for a workspace with AI help, or shall it cost extra? | settled 2 Jan 2027: 300, without a price of its own |
| Q3 | Who marks for a living and will try the drawings of the desk, and which five to eight teachers will be timed? | the drawings are shown to the owner alone |
| Q4 | A landline and a mobile number for care and for grievances, and the name of the officer | the shop stays closed (SEL-05) |

**For the lawyer**, in the order of what they hold up (§2.11)

1. Is a coaching institute with enrolled students and no affiliation "an educational institution" under the Fourth Schedule? *Watching anybody under 18 there.*
2. Does rule 8(3) ask that camera pictures and answer pages be kept for a year? Does looking at them again begin the year anew? Do frames that were looked at on the phone and thrown away count? *§11's times, the words of the agreement.*
3. Is a yes free if the other choice is a result marked "Not proctored", or not buying? *The agreement and the sales page.*
4. Are we the one who decides or the one who works for the school when its test is taken, and what must the contract say? *Who asks parents, who reports a breach.*
5. Are a child's marks, practice and report to a parent "tracking"? *RES-02, RES-03 for those under 18.*
6. Until 13 May 2027, is a plain picture "biometric information"?
7. Are our refund words lawful with the exceptions of 2020, and are we also a marketplace when we sell in our own name?

**For the accountant**

1. Exams for universities, colleges and schools: no GST today? How is it priced beside a platform fee that carries it? *A line of its own on the bill.*
2. What is held back from a teacher's share: 10, 2 or 1 per cent, on the amount with or without GST, and when? *Every payout; already M21's.*
3. Codes sold to a school in bulk: when is the sale, and who is the buyer on the invoice?

**For whoever builds**

| # | Question | Decided by |
|---|---|---|
| D1 | Does the clipboard of Word and of WhatsApp hold automatic numbers and Hindi as letters? | ten real pastes, at T15 |
| D2 | Own code for straightening a page, or a library of 2.4 MB | ten real sheets, at T37 |
| D3 | How many groups of hand-ins at once | the plan of the database then, at T32 |
| D4 | Is `textKey` enough for twins, or are near twins needed too? | the first bank with more than 1,000 questions |
