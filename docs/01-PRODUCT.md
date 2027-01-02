# 01 · Product

What Aaksharkul is, who it is for, what its owner decided, and what is in and out of scope. Every milestone file cites this document. The research behind it is in `research/` (16 Dec 2026): the six notes in `research/2026-12-notes/` and the report `research/2026-12-product-and-architecture.md`.

## 1. What Aaksharkul is

- **A learning platform for three kinds of customer**, India first and then worldwide:
  - a **teacher** (or a trainer, or a small team) who teaches and sells courses;
  - a **coaching or training institute** that runs batches of students;
  - a **university or college**.
- **Publisher:** Devsomeware Private Limited. **Owner:** Aniket, who is also the platform's superadmin.
- **History:** built from October to December 2026 as the learning system of one university. On 16 Dec 2026 the owner made it a product. That customer is gone; its data and everything made only for it are removed (M19 T2); what was built for it stays as optional modules (§6.3).
- **What it must be**, in the owner's words: "the best in the world", "extremely cheap for student", tech "which cost pennies for very high load", and simple for "someone who isnt into tech".

## 2. What the owner asked for

Each request is quoted from the owner's messages of 16 Dec 2026 (R11 and R12: 17 Dec), unchanged except for the omissions marked "…".

| # | Request | In his words |
|---|---|---|
| R1 | Speed at very high load, cheaply (built in M18) | "make it blazing fast shouldnt load on every load and also on every click on every filter … reduce the latency almost to 0 for almost handling lakhs of user at a time … research about the system design and the best practice for the website from the big companies big research papers using the latest tech, make sure its very cheap yet very optimal and highly scallable" |
| R2 | A product for different customers, from research | "analyze the complete lms perfectly based on the colleages and university present all across the world especially india because we have to sell it single users who sell courses and also university which has different patterns and structure so research about it" |
| R3 | Remove what a customer does not need; reduce complexity | "remove all the unncessary things like co po mapping or something in the lms because currently its so complex its very hard to use for someone who isnt not into tech … single person wont need … co po or department programs and all so based on that divide it" |
| R4 | A superadmin and workspaces of different kinds | "we need to make a superadmin then by which we can create a workspace … if a single person then it will be different, if its a university it will be different and if its something else it will be different" |
| R5 | Features grouped so access can be given per request | "things should be properly grouped so that we ca give the access of particular thing a user asks for" |
| R6 | Fewer forms | "so many forms to fill in this lms makes it very wierd" |
| R7 | Selling, like Udemy | "we need a feature like udemy aswell we we can sell the courses for the teachers and all" |
| R8 | Research to world standard | "so much research in detail … be the best in the world very best in the world with best architecure follow the best books, system design articles, the new tested tech to make it scalable and extremely cheap for student and the most imp the market reseach which will decide what we need in our product" |
| R9 | New documents | "delete the existing docs and milestone it has and make really really detailed milestone for the new stuff we are gonna do" |
| R10 | Build on everything decided | "take reference of each research and all my prompts in detail and all decisions we took to proceed with and all my answers and based on that we need to proceed" |
| R11 | Students come for a teacher, not for a workspace; some customers only run tests (17 Dec 2026) | "the dashboard suppose to be different for student because he wont be sigining in for workspace it will only for the course or test … the wont be willing be to let them create the a workspace they will want just to login signin or create account where they can sell there course , test series … even if they continue with our domain aakhsarkul how will student from different workspace will login to there respective workspace , and in future there can be a situation where they can only use the platform to conduct tests only not any lms feature" |
| R12 | Every case planned ahead (17 Dec 2026) | "find out am i missing a edge case or feature scope … multiple roles and persmission … branding stuff and also there can be things for the stundents find all the possible cases , scenario and based on that we need to plan things ahead" |

## 3. Decisions

Taken by the owner on 16 Dec 2026 (D18 to D30: 17 Dec; D31: 19 Dec; D32: 27 Dec; D33 and D34: 28 Dec), in answer to the questions shown. Where he wrote his own answer it is quoted in full. A milestone that implements a decision cites its number.

| # | Question | Decision | What it means |
|---|---|---|---|
| D1 | How fresh must screens be? (M18) | **"Fast, records live"** | Lists, menus, course structure and counts may be remembered and are refreshed the moment they change. Marks, attendance, grades, tests in progress, live classes, proctoring, the audit log and every access check are always read live |
| D2 | The database was far from the app (M18) | **"Local for dev, measure server"** | Development uses a local database; the server's distance is measured, not assumed |
| D3 | "Lakhs of users" (M18) | **"Scale-ready code + proof"** | Code that scales by adding servers, proved by load tests; no hosting spend until it is needed |
| D4 | What happens to the old customer? | "its complete fresh for aquiring multiple types of user so old things go we need new better things and better cheap very scalable tech which cost pennies for very high load" | No obligation to the old customer. Its data, importers, labels and wording go. Technology is chosen by its cost at high load |
| D5 | CO-PO, attainment, internal marks, grade sheets, exam exchange? | **"Optional modules, off by default"** | A teacher or institute never sees them. A university workspace gets them only when the superadmin turns them on; they can be charged for. **One exception, D20:** the Owner chooses between courses and tests, only courses, and only tests |
| D6 | How do accounts and roles work? | "workspace could be based on the university or person or etc, lets say a university admin make a workspace and then he can add any email into it as per there required role which will also be very flexible where he can write his role and permission he is assigned with and along with that person can create his own workspace for his team or for his group of student, and i am superadmin who can view all workspaces and manage each and everything" | One account (an e-mail) can belong to many workspaces. A workspace's admin adds people by e-mail with a role, and can write roles of their own: a name and the permissions it gives. Anyone can create a workspace. The superadmin sees and manages every workspace |
| D7 | Who receives a learner's money? (first answer) | "Platform collects, auto-splits" | **Replaced by D12**: the research found automatic splitting closed to a new company in India |
| D8 | Rewrite or reshape? | **"Reshape this codebase"** | Keep the stack and the measured speed; change what is needed |
| D9 | How does a workspace come into being? | **"Instant self-serve"** | Anyone signs up and creates one at once. The superadmin can also create one for a customer |
| D10 | How does a teacher start a course? | **"One box, then a checklist"** | The title is the only field. Everything else has a default and is shown as a checklist; what is required is checked when the course is published |
| D11 | Which customer first? | **"Solo teacher and selling"** | Build order: teachers and selling, then institutes, then universities |
| D12 | How does selling work at launch? | **"Platform is the seller"** | Aaksharkul sells the course, issues the invoice and pays the workspace its share on a schedule from its own account. 18 % GST applies to every sale; the platform carries refunds; tax is deducted on payouts. Automatic splitting comes once the platform's turnover passes Rs 40 lakh. A chartered accountant confirms the details before the first sale |
| D13 | What does Aaksharkul charge? | **"No fixed fee; 5% own link, 20% marketplace"** | Free to start. The platform keeps 5 % of a sale when the learner came through the teacher's own link or coupon, 20 % when the marketplace brought them. Payment processing (about 2.2 %) is the platform's cost. The system records where each sale came from |
| D14 | How is a workspace reached on the web? | "they can have subaddress after paying some amount they will be provide it under there domain and later on we will provide a webbuilder where they can create there own landing page which will have few templates as well they can customize logo and name and everything it will be in react and can be hosted on r2 for cheap" | **Changed by D18:** a sub-address is free. The customer's own domain and the site builder (templates, logo, name and more, written in React, published to R2) are the paid add-on. People who teach switch workspace from the menu on the main site. **Changed by D40:** the landing page is put together by our own server, and only its pictures are in R2 |
| D15 | What protects paid videos? | **"Free deterrents now, DRM later"** | At launch: links that expire, video cut into streaming pieces instead of one downloadable file, a moving watermark with the learner's name and phone number, and a limit on simultaneous sign-ins. Paid DRM later, as an add-on a workspace can buy |
| D16 | What happens to the old documents? | **"Delete all, write a new set"** | The first build's documents, milestones and progress log are deleted (they remain in git at commit `e70b4ed`). This set replaces them. Code comments that cited old sections lose those citations |
| D17 | The plan "Aaksharkul as a product" | **Approved** | The roadmap M19–M26 (§11) and the design in `02-ARCHITECTURE.md` |
| D18 | Should every teacher get their own address free? | "1st one if it doesnt cost us any amount 2nd if we have to pay for it because we dont want to make loss" (the first: **"Free address, paid extras"**) | Every workspace has `<name>.<the platform's domain>`. It costs nothing more: Cloudflare proxies wildcard names on every plan and its free certificate covers them; the one cost is the platform's own domain, needed anyway. "Powered by Aaksharkul" shows on it. Paid: their own domain, the site builder, removing our name |
| D19 | How does a student sign in on a teacher's address? | **"6-digit code by e-mail"**, and **"Yes, ID and PIN"** for those without an e-mail | No password for students: an e-mail and a code, signed in for 30 days; or an ID and a PIN the teacher gives them. On a shared computer, until the browser closes, the test is handed in, or nothing has been done for three hours. A code costs $0.10 per 1,000 e-mails. Teachers and staff keep their password |
| D20 | What a workspace is for: who decides? | **"Teacher picks when creating"**; later the same day, "look it could be only course aswell" | "Courses and tests", "Only courses" or "Only tests", changed later in Settings. With only tests nothing about courses appears, and tests and series can be sold on their own. With only courses there are no separate tests or test series; quizzes and assignments inside a course stay |
| D21 | Who is the seller on a teacher's own-brand site? | **"Our company for now"** | D12 stands. "Sold by Devsomeware Private Limited" shows where a student pays and on the invoice; the workspace's brand everywhere else. The teacher's own payment account is a later option for paid plans |
| D22 | Students a teacher adds by hand after taking the money elsewhere? | **"Free up to 100 by hand"** | Students who buy here never count. Above 100 added by hand, a small monthly price per student, set later (Q-P5) |
| D23 | May a teacher see their students' phone numbers? | **"Yes, if the student agrees"** | A tick when buying or joining shares the number with that workspace only |
| D24 | Which student features get a place in the plan? | **"Ask a question under a lesson"** | Questions and answers under a lesson (M20). Offered and not chosen: practising mistakes, a report for parents, an Android app of the teacher's own. **Changed by D41:** the first two are built in M27 |
| D25 | Where does the low cost come from? | "I want it to be reliable technically not by using some cheap cloud provider" | From how the system is built, on mainstream platforms that stay up. No bargain hosts. D4 stands among those platforms: cost at high load decides the technology |
| D26 | Who runs the database? | "Self host will be problematic I guess I am using mongo db atlas free on rightnow" | MongoDB stays on Atlas, managed, and moves up a plan only when a limit is near (`02-ARCHITECTURE.md` §15.4). Running our own is looked at again when Atlas's large plans are needed, not before |
| D27 | Is live teaching part of the base product? | "live class and meeting is premium feature which not every body will have so mostly recorded lectures is gonna be there" | Live classes and meetings are a paid extra: `live` is off until the superadmin turns it on, priced above its measured cost (Q-P11), and outside the base cost. Recorded lessons are the normal case Existing workspaces lose it too until the superadmin turns it on for them; nothing is deleted (asked on 18 Dec 2026, "Off for everyone") |
| D28 | How is a test taken when tens of thousands sit it together? | At the edge of the network, "more optimal and better", so that it "can still handle the scale" | The paper is on the device before the start, answers are stored on Cloudflare near the student, and hand-ins reach the database through a queue. The database takes no part while a test is taken (M20c) |
| D29 | What is served from the CDN? | "we can also put many heavy things on cdns which will significantly make it cheaper" | Everything heavy or the same for everyone: video, files, pictures, scripts, the background-blur engine, test papers, and pages every visitor sees alike. Never a record, and nothing about one person (`02-ARCHITECTURE.md` §6.5) |
| D30 | Which video qualities are kept? | Approved with the plan of 17 Dec 2026 | 240p, 360p and 480p for every video; 720p when the workspace turns it on. Half of what a video hour stores is its 720p copy |
| D31 | Who runs a learner's code? | A code runner of our own "where it can use cloudflare architecture to execute the code", "very very and real cheap"; "the system design should be top notch research about it , so it would cost us pennies to run it" (19 Dec 2026) | Learners' code is compiled and run by a small service of ours on Cloudflare: an open-source sandbox in containers that are paid for by the second, sleep when nobody runs code and open in number with the load. Judge0 goes. A trial on Cloudflare decides first (M20d) |
| D32 | How do the app's pages reach a visitor? | "everything loads so slow"; of three ways shown with their measurements he chose "Go direct now" (27 Dec 2026) | Straight to our server. Behind Cloudflare's free plan a click from his Airtel line went through France and took about 0.5 s; straight to the server in Mumbai it takes 0.06 s. Cloudflare stays where it earns its place: the tests' edge service, on an address of its own, and R2. The shield in front of the app, and a test started while our server is down, are given up knowingly. This replaces EDG-01 and sets EDG-02's CDN aside until traffic asks for it |
| D33 | How does a lesson's video reach a student, and who chooses its limits? | The plan of M22, approved on 28 Dec 2026; "Workspace owner, free" and "2 devices" of the choices shown | Straight from R2's own address, by links that expire. From his Airtel line that address answers from Kolkata in 7 ms, and an address of ours at Cloudflare from Marseille in 164 ms, so D29's caching of video at the edge waits until R2's reads cost about $1,000 a month. 720p is off until a workspace's Owner or Admin turns it on, free for now. Two devices play at once unless the workspace says otherwise, from 1 to 5. Lesson progress is saved by our server a quarter as often, not by the edge service |
| D34 | What does the institute milestone hold, and what do its schools pay? | Three choices shown on 28 Dec 2026; he took the recommended one each time: "Later, on its own", "Keep 100, you raise it", "Sell one batch at a time" | Very large live classes (INS-04) leave M23 for a step of their own, M23b, begun when a school wants to pay for live classes; until then a batch in a workspace with live classes holds 1,000. The 100 students added by hand for free (D22) hold for institutes too, and the superadmin raises the number for one workspace. A course page sells one batch at a time and moves to another in one click; a buyer does not choose a batch |
| D35 | What comes after institutes, and how is the platform opened for selling? | Three choices shown on 29 Dec 2026; he took the recommended one each time: "Get ready to sell", "A parent buys for them", "On the live server, one night" | M26 is built in two parts, and its first part before M24: what must stand before the first paid sale (copies of the database, alerts, known faults closed, mail from our own domain, the load the server holds). Until its second part, which the law wants by 13 May 2027, whoever pays says they are 18 or older, and a parent buys for a child through the gift that exists (STO-22). The load is measured on the live server, before there are customers, on a database of its own |
| D36 | What is kept of a video a teacher uploads, and where? | "we will encode it and store in R2 , make it properly why would we pay 9 dollars for it" (29 Dec 2026, on a bill of $9.92 for six operations in R2's Infrequent Access class). Offered to delete originals after 30 days, he first took it and then said: "deleting in 30 days would be very bad as a bussiness desicion so better make industry grade time"; of three choices shown he took "Keep while the video exists" | The qualities students watch and the file the teacher uploaded, both in R2's ordinary storage. The original stays for as long as a lesson holds it, as Mux, Vimeo's paid plans and Kajabi keep theirs, so any video can be made again; it goes when the teacher deletes or replaces the video. No storage class charged by the started million of operations is used. Infrequent Access is looked at again when originals pass about 1,200 GB, where what it saves in a month passes its smallest charge |
| D37 | Where are files kept, and what do we build to keep them cheaply? | "make a special storage on top of r2 with proper research so we can provide all best service with minimal cost"; "keep everything in r2 as of try to make it cheap later we will think of other as we know r2 is already cheap" (29 Dec 2026) | Everything stays in R2's ordinary storage, and nothing is built for another store. On top of it a layer of our own, after what Mux, YouTube and Facebook do: videos arrive in parts that go on after a break, each file has a record of who uses it, what nobody uses goes by itself, and the size and the cost are shown (M22b). AWS is looked at for originals when the owner's credits there arrive; students watch from Cloudflare either way |
| D38 | What does the university pack hold beyond its text of December? | "plan next", "follow all research and rules"; the plan approved on 30 Dec 2026, after the milestone was read against the code and against the rule books of five universities and colleges | Three parts, each live by itself: a university and its term set up, marks by its own rules, then outcomes, the survey and files. Added: least marks to pass (today full internal marks and nothing in the exam is a pass), several marking policies by starting year and programme, the best of a part's tests, a term's classes made in one go with their teachers, and a file of grade sheets (UNI-07, UNI-09, UNI-10). A new university starts from 40 + 60 for theory, 50 + 50 for practical and project, 35 % in the exam to pass, no minimum attendance, NBA's 11 outcomes at 80/20. The students' survey starts with nothing chosen, an exception to `04-UX.md` §3. Second sittings, CGPA across terms, grace marks and barring from an exam stay with the exam section's own system |
| D39 | How does a university bring its lists: departments, programmes, courses, people, who teaches what? | "Make sure to follow all ui ux rules especially the input fields once it should be easy to understand and fill no third party reliance" (30 Dec 2026, while part 1 of M24 was being drawn; the plan he had approved that day said pasted lists). The drawings made after it, shown with six points, approved the same day: "Yes continue" | Every list is filled in on the page, in rows: one fact to a box, a dropdown for what is here already, a new row by itself, and what is wrong said under its own box. Nobody needs a spreadsheet or any other tool; pasting from one fills the rows and an Excel file is read as it is, both only as shortcuts. Teachers are chosen batch by batch. Adding never changes what is here: that is each record's own Edit. The six points: the menu shows Academic structure and Classes in place of five items; a long list may scroll in its own box (`04-UX.md` §6); the set-up list goes once its seven steps are done; people are short cards on a phone, in every workspace; every place that takes a list as a file has the same file box; a class is marked No teacher, Not open yet, No students, No course plan, Ready or Closed |
| D40 | How do a school's own domain and its landing page reach a visitor, and in what order is the add-on built? | "DO WHATEVER IS MUCH EFFECTIVE AND BUDGET FRIENDLY AND OPTIMAL"; of the three parts he took "Share previews first" (31 Dec 2026; the plan approved that evening, after the milestone of mid-December was read against the code) | Straight from our own server, as every page since D32. An own domain is one more name our server fetches a free certificate for, and the landing page is a page of the app, built from what the school published, with its pictures in R2. No Cloudflare product, no second bucket and no cost for each domain. At its domain provider a school adds one record, which both proves the domain is its own and leads it to us. Three parts, each live by itself: a shared link shows a title, a description and a picture, and search engines are let in once selling is open (for every workspace, paying or not); then the own domain, with our name taken off; then the landing page from three templates. Mail from a school's own domain waits for the mail service of M26. One certificate serves every address, as the certificate service gives one domain 50 new ones a week |
| D41 | What becomes of tests and exams? | "much, faster optimal and very very affordable"; "the question creation flow … very very optimal"; "how can we make the written exam more feasible and logical"; "highly scalable and cheap as cdn". After the findings, in a form on 1 Jan 2027: "Fix it, then draw the page"; "Camera, file, code tests, AI reads question papers, AI trial on answer pages, Face counting, adults only, if possible find more better and required thing that can be added and first make a very detailed milestone with all the research in it"; "Practise own mistakes, Report to parents, Phone-read answer sheets, Codes for books and seats, find other if any"; on money: "first built it we will test it later when the user will come" | M27, in seven parts, each live by itself. First nothing a student wrote is lost: answers made without a connection reach the teacher, who decides. Then a test is written on one page, or read from the paper a teacher already has. Then a bank with fixed versions and facts, one road on the exam service for every test (EXM-08), photographed written answers with a marking desk whose rules are settings, honest exams without verdicts (nobody under 18 is watched unless the school is an educational institution in the law's sense), and practice, parents' reports, paper sheets and codes. Practising mistakes and the parents' report change D24. AI reads papers and is tried on answer pages without names; it never marks. Nothing is bought or rented before customers come |

## 4. Who it is for, and what the research says each needs

Figures are from the research notes, with the note named. Items marked "(unverified)" there stay unverified here.

### 4.1 Teachers who sell

- **How many:** about 4.1 million creators in India in 2025, two thirds outside the metros (ISB–Hashfame, July 2026, read through a search summary; Kofluence puts it at 4.0–4.4 million). `creator-and-coaching-market.md` §1.
- **What they pay today:**

  | Tool | Fixed price | Cut of each sale |
  |---|---|---|
  | Graphy | Rs 24,999–99,999 a year | 10–5 %, at least Rs 10 a sale |
  | TagMango | Rs 0–35,000 a month | 10–0 %; EMI and DRM only on dear plans |
  | Exly | Rs 0–1,08,000 a year | 10–3 % |
  | Classplus | from Rs 19,999 a year | live classes metered by credits |
  | Topmate | none | 10 % own link, 20 % marketplace, plus at least 2 % for payments |
  | Udemy | none | keeps 63 % of sales it brings, 3 % of the teacher's own coupon sales |

  `creator-and-coaching-market.md` §2.
- **What they complain about:** support that stops after payment; credits and caps; apps published under the vendor's developer account, so leaving loses the app; multi-year plans; features held back for expensive plans. Much of this evidence comes from competitors and is to be re-checked. §3.
- **What they need first:** a course page, video lessons and quizzes, a price, checkout with UPI, a GST invoice, a payout, tracking of their own link and coupons, and protection against casual piracy (Telegram is the main channel for pirated test-prep video; DRM does not stop screen recording; a per-learner watermark traces leaks). §4; `video-live-and-hosting-cost.md` §2.

### 4.2 Coaching and training institutes

- **Market:** Indian test preparation is about $14.8 billion in FY26, growing 12–15 % a year; 27 % of Indian students take private coaching; JEE and NEET are nearly 70 % of undergraduate entrance preparation. `creator-and-coaching-market.md` §1.
- **Needs:** batches with dates; live classes for large audiences (one platform claims 60,000–100,000 students in a class; press figure); test series without caps; bulk enrolment; staff roles; piracy protection; Hindi and other languages (Hindi-medium batches sell for less than half the English price). §4–§5.
- **Payments:** institutes often have their own payment gateway and GST status, which suits a "pay to the institute's own account" option later. `payments-tax-and-law-india.md` §8.

### 4.3 Universities and colleges

- **How many:** 1,289 universities and 48,246 colleges (AISHE 2023-24); about 96 % of colleges are affiliated, so their university owns the curriculum and the final exam. `universities-and-regulation.md` §2.
- **Accreditation:** the NBA accredits programmes on outcome-based education. Its 2025 Tier-II format lists **11 programme outcomes** (the first build hard-coded 12) and computes PO attainment as **80 % direct plus 20 % indirect**. Faculty compute this in Excel. It matters to a few thousand programmes (2,016 accredited in 2022), not to every college: "off by default" fits. §1, §2, §6.
- **Not to hard-code:** NAAC's new binary framework has not launched; no single national 75 % attendance rule exists (each university sets its own); SWAYAM credits are capped at 40 % a semester; the APAAR id is becoming compulsory at institutions. §1.
- **Price today:** about Rs 200–1,200 per student a year; faculty training and resistance are the main barriers. §3, §6.
- **Abroad, later:** WCAG 2.1 AA (US public-university deadlines moved to April 2027 and 2028), a VPAT or HECVAT, and LTI 1.3. Nothing found says an Indian sale depends on them. §4.

### 4.4 Learners

- **What they pay:** about Rs 400–600 for a course, under Rs 1,000 a year for unlimited tests, Rs 2,000–5,000 for a full-year live batch. `creator-and-coaching-market.md` §5.
- **How they learn:** mostly on Android phones on mobile data with daily caps; low bandwidth and data cost are the main problems. An hour of lecture video costs a learner about Rs 2 at 480p and Rs 0.8 at 240p (TRAI's Rs 6.95 per GB). `product-and-usability-evidence.md` §2; `video-live-and-hosting-cost.md` §1.
- **What makes them finish:** paying (about 60 % of paying learners finish, against 5–13 % of free ones), short videos, quizzes inside lessons, and a strong first two weeks. Forums are used by under 10 %; badges and leaderboards lowered motivation in the best-known study; nudge engines barely move completion at scale. `product-and-usability-evidence.md` §2, §6.

### 4.5 What every teacher actually uses

Teachers use a learning system mostly to hand out content: 58 % mainly store content, and few use advanced features (EDUCAUSE, 2014 and 2017). The core is **content, announcements, an assignment or quiz with a simple score, and a student list**. Everything else is a module. `product-and-usability-evidence.md` §1.

## 5. How Aaksharkul wins

From the research's list of gaps (`creator-and-coaching-market.md` §6, `universities-and-regulation.md` §6), each tied to a decision:

| # | Promise | Against | Decision or milestone |
|---|---|---|---|
| W1 | No fixed fee; 5 % on the teacher's own sales | Graphy, TagMango, Exly cost a teacher 12–17.5 % of Rs 5 lakh a year of sales | D13, M21 |
| W2 | A fair marketplace: the platform keeps 20 % of what it brings | Udemy keeps 63 % | D13, M21 |
| W3 | No minimum fee on small prices | Graphy's Rs 10 minimum is 20 % of a Rs 49 item | D13, M21 |
| W4 | No credits and no caps on live classes or tests | Classplus credits; Learnyst caps mock tests at 50–200 | M20, M23 |
| W5 | The teacher's data is theirs: exportable, and any app built later is published under their name | Apps under the vendor's account | M21, M26 |
| W6 | Published support and payout times | Support that stops after payment | M21, M26 |
| W7 | Public prices, no long contracts | Sales-led pricing, 7-year plans | M21 |
| W8 | Usable without training: one field to start, a checklist after | 58 required entries before a student saw one lesson and one quiz in the first build | D10, M20 |
| W9 | Cheap for the learner: video that adapts to a weak connection, 240p to 720p | A single 480p copy | D15, M22 |
| W10 | Universities: outcomes done to the 2025 NBA format, configurable, with exports that do not assume a format | Excel by hand | D5, M24 |
| W11 | Cheap to run: about a US cent per learner a month at a million learners | Managed video and live services cost about 30 times more | `video-live-and-hosting-cost.md` §6, `02-ARCHITECTURE.md` §15 |

## 6. Workspaces, kinds and modules

### 6.1 Workspace

A customer's own space: its name, people, courses, tests, settings and sales. Anyone signed in creates one with its name (D9) and one choice: courses and tests, only courses, or only tests (D20). Each has an address of its own for its students (§6.5, D18); the people who teach in several switch between them from the menu on the main site. The customer's own domain is a paid add-on (M25).

A workspace is **active** or **suspended**. Only the superadmin suspends one; its members cannot use it and its public pages are hidden until it is restored.

### 6.2 Kinds

A kind is the starting set of modules and words. The superadmin can change a workspace's kind and modules at any time.

| Kind | For | Starts with |
|---|---|---|
| **Individual** | A teacher, a trainer, a team or a study group (D6: "his own workspace for his team or for his group of student") | Every self-serve workspace starts here |
| **Institute** | A coaching or training institute | Set by the superadmin, or on request |
| **University** | A university or college | Set by the superadmin, or on request |

### 6.3 Modules

A module is a group of features that can be given to a workspace (R5). With a module off, nothing of it appears anywhere: no menu item, course tab, form field, setting, permission or job. Only the superadmin turns modules on or off (D5), with one exception: the Owner turns `courses` and `tests` on or off (D20).

| Key | Name on screen | What it adds | Individual | Institute | University | Built |
|---|---|---|---|---|---|---|
| `core` | The workspace | People and groups, roles, the brand, settings, notices, notifications, the activity log | always | always | always | yes; split from `courses` in M20 |
| `courses` | Courses | Courses, lessons (video, PDF, link), students in a course, join links, announcements, questions under a lesson, the course checklist | on, or off with "Only tests" | on | on | yes; reshaped in M20 |
| `assessments` | Quizzes and assignments | Quizzes, assignments, the question bank, grading with a simple score | on | on | on | yes |
| `live` | Live classes | Live classes, meetings, attendance from who was present, recordings; broadcast for large classes later | on request (paid) | on request (paid) | on request (paid) | yes; a paid extra from M20 (D27); broadcast in M23b |
| `tests` | Tests | Tests for chosen people, groups or anyone with a link; the shared question bank; test series; scorecards and test certificates | on, or off with "Only courses" | on | on | yes; reshaped in M20b |
| `store` | Selling | Price, a page for each course, test or series, checkout, coupons, own-link tracking, earnings, reviews, course certificates | on | on | off | M21 |
| `batches` | Batches | A course run for a group of students, with dates; bulk invites; a series given to a batch | off | on | on | M23 |
| `structure` | Academic structure | Schools, departments, programmes and their yearly intakes, terms, sections, course codes and credits | off | off | on | yes; reshaped in M24 |
| `evaluation` | Internal marks | The marking policy, internal marks, records, locks, grade sheets, marks exchange with the exam section | off | off | on request | yes; reshaped in M24 |
| `outcomes` | Outcomes (CO-PO) | Course outcomes, programme outcomes, their mapping, attainment | off | off | on request | yes; reshaped in M24 |
| `lab` | Coding | Coding questions and the code runner | off | on request | on request | yes; the runner our own from M20d (D31) |
| `proctoring` | Proctoring | Full screen, camera snapshots and warnings in tests | off | on request | on request | yes |
| `projects` | Projects | Project groups, a task board, GitHub, reviews | off | on request | on request | yes |
| `engagement` | Engagement | An engagement score and trend for each student | off | on request | on request | yes |
| `ai` | AI help | Drafting questions; suggesting outcomes and levels (a person always confirms) | off | on request | on request | yes |
| `site` | Own site | The workspace's own domain, the site builder, and our name removed (paid) | off | off | off | M25 |

"On request" means off until the superadmin turns it on. Live classes and meetings are on request for every kind and paid for (D27); their price is Q-P11. Paid DRM (D15) becomes a module when it is built.

**What needs `courses`:** `assessments`, `batches`, `structure`, `evaluation`, `outcomes`, `projects` and `engagement` mean nothing without courses, so they are off while `courses` is. `live` (meetings), `tests`, `store`, `lab`, `proctoring`, `ai` and `site` stand on their own. Turning `courses` off hides courses and deletes nothing; it is refused while students have access to one. Turning `tests` off hides tests and test series in the same way; it is refused while a test is open, or a student's paid access to a test or a series runs (M21). Quizzes and assignments inside a course are `assessments`, not `tests`, and stay.

### 6.4 Words by kind

The same thing is named for the person looking at it (R3). The code keeps one name.

| In the code | Individual | Institute | University |
|---|---|---|---|
| Offering (a run of a course) | not shown: each course has one open run | Batch | Class (term and section) |
| Faculty | Teacher | Teacher | Faculty |
| Students page | Students | People | People |

### 6.5 Two doors

A student comes for a teacher's course or test, not for a workspace (R11). So there are two doors, with one account behind them:

| | The main site | A workspace's address |
|---|---|---|
| For | People who teach and run things; from M21 the marketplace | That workspace's students |
| Looks like | Aaksharkul | The workspace: its name and its building or logo; "Powered by Aaksharkul" small at the foot (D18) |
| Signing in | E-mail and password | An e-mail and the code sent to it, or an ID and a PIN from the teacher (D19) |
| Inside | What their permissions and courses give, and the switcher | Home, courses, tests, live classes and results: only what the workspace has on |
| Never shows | – | The switcher, "Create a workspace", another workspace, the marketplace |

- **What is separate is the session, not the account.** A session made on a workspace's address works only there, and only as a learner: it carries no permission, even for someone who teaches there. So a student's 30-day session can never reach marks or money.
- **Nobody learns about another school.** Signing in always answers "We sent a code". Only after the code does the page say anything about the person.
- **Who may join:** anyone, or only people the workspace added. Universities start with the second, the others with the first; the Owner changes it.
- **A student who signs in on the main site** (a buyer from the marketplace, say) is taken to their school, or chooses one when they have several, with no second code.
- **Every link a student gets** (an invitation, a test, a course to join, a notice, a purchase) is on the workspace's address.

Who sees what through which door: `05-CASES.md` §1. Other platforms do the same; the sources are in its §10.

## 7. People, roles and permissions

### 7.1 Account, membership, role

- **Account:** one per e-mail address on the whole platform: name, e-mail, a password for those who teach, an optional phone number (asked at checkout, used for the video watermark, D15) and, for the platform's own staff, their platform role. A student without an e-mail has an account of the workspace that made it.
- **Membership:** an account in a workspace. It holds the person's roles there, an optional scope (§7.4), and the details that workspace keeps about them: a roll number, an employee id, a batch and section, a department, the groups they are in, and, for a student without an e-mail, the ID and PIN they sign in with. Each detail is asked for only when the module that needs it is on.
- **Role:** belongs to a workspace: a name, one line saying who it is for, and a set of permissions.

### 7.2 Permissions

Fixed in code (`lib/schemas/permissions.ts`, M19), grouped by module, each with the words shown on screen. A permission of a module that is off has no effect and is not shown.

| Module | Key | On screen |
|---|---|---|
| core | `workspace.settings` | Change the workspace's name, logo and settings |
| core | `members.view` | See people and their enrolments |
| core | `members.manage` | Invite, remove and change people |
| core | `members.reset` | Send a password reset link; give a new PIN |
| core | `roles.manage` | Create and change roles |
| core | `members.contact` | See the phone numbers students agreed to share |
| core | `notices.send` | Send a notice to everyone or to a group |
| core | `audit.view` | See the activity log |
| core | `reports.view` | See the workspace's reports |
| courses | `courses.create` | Create courses and teach them |
| courses | `courses.build` | Build the lessons of every course, without its students or marks |
| courses | `courses.manage` | Run every course: change it, choose its teachers, enrol students |
| courses | `courses.view` | See every course and its records without changing them |
| live | `meetings.host` | Host meetings |
| tests | `tests.create` | Create tests and share them |
| tests | `tests.manage` | Run every test: change it, watch it, mark it, publish its results |
| tests | `bank.manage` | Add and change questions in the shared question bank |
| store | `store.manage` | Set prices, coupons and the pages that sell |
| store | `store.sales` | See sales and earnings |
| store | `store.refund` | Give a student their money back |
| store | `store.payouts` | Change the bank account that payouts go to |
| batches | `batches.manage` | Create batches and add students to them |
| structure | `structure.manage` | Change schools, departments, programmes and terms |
| evaluation | `evaluation.manage` | Set the marking policy, lock and unlock marks, exchange marks, publish grade sheets |
| evaluation | `evaluation.view` | See internal marks and grade sheets |
| outcomes | `outcomes.manage` | Set programme outcomes and see attainment |
| engagement | `engagement.view` | See engagement scores |
| site | `site.manage` | Set the workspace's own domain and build its site (M25) |

The six keys `members.contact`, `notices.send`, `courses.build`, `tests.manage`, `bank.manage` and `store.refund` were added on 17 Dec 2026 (WSP-14); each takes effect in the milestone that builds what it opens.

What a person may do **inside one course or test** comes from it, not from a role: a course's teachers teach it, its assistants help in it, its enrolled students learn in it; a test's owner runs it and its helpers watch and mark.

### 7.3 Presets

Every workspace starts with the presets of its kind. Presets cannot be changed; a custom role starts as a copy of one.

| Preset | Who it is for | Permissions | Kinds |
|---|---|---|---|
| Owner | The person who created the workspace | All | all |
| Admin | Someone who runs the workspace with the owner | All except `store.payouts` | all |
| Teacher | Teaches courses | `courses.create`, `meetings.host`, `tests.create` | all |
| Assistant | Helps in the courses they are added to | none beyond the courses they are in | all |
| Student | Learns | none beyond the courses they are in | all |
| Support | Answers people's questions | `members.view`, `members.reset` | institute, university |
| Content editor | Builds lessons and questions, without students or marks | `courses.build`, `bank.manage` | institute, university |
| Front desk | Adds students and gives new PINs | `members.view`, `members.manage`, `members.reset`, `members.contact`, `batches.manage` | institute, university |
| Accounts | Looks after the sales | `store.sales`, `store.refund` | institute |
| Dean | Oversees a school | `courses.view`, `reports.view`, `evaluation.view`, `engagement.view`, within their school | university |
| Head of department | Runs a department | `courses.manage`, `reports.view`, `evaluation.view`, `engagement.view`, within their department | university |

Where a workspace has no courses (M20b Q8), Teacher reads "Makes and runs tests" and Assistant "Helps with the tests they are added to".

**Custom roles** (D6): a workspace with `roles.manage` copies a preset, names it, and ticks permissions from a list grouped by module (only modules that are on are listed). Permissions only add; a person with several roles has all their permissions; there are no deny rules; a workspace has at most 20 custom roles. This follows GitHub and Notion and avoids Moodle's hundreds of overridable capabilities. `product-and-usability-evidence.md` §7; `multi-tenant-architecture-and-roles.md` §3.

The Owner preset is held by one person at a time. It passes when the owner transfers it, or, when the owner cannot be reached, when the superadmin does so with a reason and seven days' notice (WSP-18).

**Nobody gives more than they have** (WSP-14). A role can be given, changed or taken away, and a person removed or suspended, only by someone who holds every permission involved, over at least the same scope. Nobody changes their own roles. `store.payouts` is given by the Owner alone. So a Front desk can add students, and assistants (who can do nothing until a teacher adds them to a course), but never a teacher or an admin.

### 7.4 Scope

A membership applies to the whole workspace unless it names schools or departments (University) or batches (Institute). It may have a last day, for a guest teacher or an examiner (WSP-16). A permission held through a scoped membership applies only to records inside its scope: a Dean sees their school's courses, a Head of department runs their department's courses. `multi-tenant-architecture-and-roles.md` §3.

### 7.5 Superadmin

A platform role on the owner's account, outside every workspace (D6). Platform roles are stored as a list, so support or finance staff can be added later; `superadmin` is the only one built. At `/platform` the superadmin:

- lists every workspace with its kind, modules, members, courses, storage and sales;
- creates a workspace for a customer (name, kind, owner's e-mail);
- changes a workspace's kind and modules;
- suspends and restores a workspace, saying whether its students keep what they paid for (M21);
- transfers a workspace whose owner cannot be reached;
- enters a workspace to act in it, giving a reason; a banner shows while inside, and the entry and every change made are written to that workspace's activity log with the superadmin as the actor (`multi-tenant-architecture-and-roles.md` §4);
- sees the platform's health: queues, failed jobs, storage;
- runs payouts (M21) and sets the platform's selling rules (refund window, payout schedule).

### 7.6 Learners across workspaces

A learner who studies with several teachers has one account and one session for each address (§6.5). On a workspace's address they see that workspace and nothing else. On the main site, **My learning** lists their schools and the courses in each; opening one takes them to its address. A workspace where someone is only a student does not appear in the switcher, and someone who is only ever a student sees no switcher at all. This keeps the Udemy-like experience for those who come through the marketplace (R7) without a learner ever having to understand workspaces.

## 8. Selling

The platform is the seller (D12). In short; M21 has the detail and the test vectors.

- **Who pays whom:** the learner pays Aaksharkul; Aaksharkul issues the invoice with GST; the workspace earns its share; payouts are made to the workspace's bank account on a schedule, after the refund window. The workspace pays its own teachers.
- **The money rule (D13):**
  - the price is what the learner pays, GST included;
  - taxable value = price ÷ 1.18;
  - platform fee = 5 % of the taxable value when the sale came through the workspace's own link or coupon, otherwise 20 %;
  - workspace share = taxable value − platform fee;
  - the payment gateway's charge is paid by the platform out of its fee;
  - tax deducted on payouts is applied as the accountant confirms.
- **Worked example, a Rs 499 course** (illustrative; M21 fixes rounding to the paisa):

  | | Own link or coupon | Marketplace |
  |---|---|---|
  | GST inside the price (499 − 499 ÷ 1.18) | 76.12 | 76.12 |
  | Taxable value | 422.88 | 422.88 |
  | Platform fee | 21.14 (5 %) | 84.58 (20 %) |
  | Workspace share | 401.74 | 338.30 |
  | Gateway charge borne by the platform (2 % of 499 = 9.98, plus 18 % GST 1.80) | 11.78 | 11.78 |
  | Platform keeps before its own taxes | 9.36 | 72.80 |

  Gateway rate: `payments-tax-and-law-india.md` §1. Whether the platform can claim back the GST on the gateway charge is for the accountant.
- **Proposed numbers, each a superadmin setting:** refund window 7 days; payouts weekly, once the refund window has passed.
- **What can be sold:** a course, a test or a test series (STO-15), with access always, for a number of days or until a last day (STO-16).
- **Students added by hand** (D22): up to 100 are free. Those who bought here never count.
- **Not at launch:** a teacher's own payment account (D21; an option for paid plans later), automatic splitting (after Rs 40 lakh of turnover), instalments and EMI, bundles, subscriptions, affiliates. Bundles and instalments have only vendor evidence (`product-and-usability-evidence.md` §5).
- **Required by law before the first sale:** the seller's legal name and address, a grievance officer, published refund and cancellation terms, complaints acknowledged in 48 hours and resolved in a month (Consumer Protection (E-Commerce) Rules 2020, `payments-tax-and-law-india.md` §5). For content, the IT Rules as changed on 20 Feb 2026 are stricter: three hours after an order, two for an intimate image, seven days for a complaint (STO-21, `05-CASES.md` §9).

## 9. Simplicity rules

Applied to every screen (R3, R6, D10). From `product-and-usability-evidence.md` §3–§4.

1. **Creating anything asks for its name only.** Everything else has a default and is changed in place.
2. **What is required is checked when publishing**, shown as a checklist with what is done (Udemy asks for its requirements at publish time, not to start a draft).
3. **A field belongs to a module.** With the module off the field is not shown and not required.
4. **Words follow the kind** (§6.4).
5. **Advanced options are one level down, never two** (more than two levels "typically has low usability", NN/g).
6. **About eight fields at most on a form** (most checkouts need about eight; field count hurts more than the number of steps, Baymard).
7. **Defaults over choices; plain words over jargon.** "Thinking level (Bloom)", course outcomes, "Counts toward", "T-P-Pj credits", "offering" and "section" appear only in the modules that need them.
8. **Target:** from sign-up to a course on sale in under 10 typed entries (the first build needed 58 before a student saw one lesson and one quiz).
9. **Every screen stays fast:** the M18 rules (`02-ARCHITECTURE.md` §6) apply to every new screen.

## 10. Scope

### 10.1 In

By milestone (§11). Everything the first build made stays, as part of a module (§6.3): content and lessons, live classes and meetings with attendance, quizzes, assignments, tests, records, the code runner and proctoring, projects with GitHub, internal marks, grade sheets, marks exchange, outcomes and attainment, engagement, AI help, and the student mobile app's API.

### 10.2 Out

Nothing here is built without the owner's approval recorded in `PROGRESS.md`.

| Out | Why |
|---|---|
| Automatic splitting of a payment | Closed until the platform's turnover passes Rs 40 lakh (D12) |
| Paid DRM | Later, as an add-on (D15) |
| Instalments and EMI, bundles, subscriptions, affiliates, abandoned-checkout messages | Only vendor evidence; after the first selling release |
| Badges and leaderboards, discussion forums, nudge engines | Little use or measured harm (`product-and-usability-evidence.md` §6) |
| SCORM, xAPI, LTI, a VPAT or HECVAT | Needed only abroad; nothing found ties an Indian sale to them |
| A database per workspace | Shared collections; a large customer may get its own later (`02-ARCHITECTURE.md` §7) |
| Anything made for one customer only | A customer's need becomes a setting or a module any workspace can have |
| SSO and student-information-system links; admissions, institutional fees, hostel, library, timetable generation | Not asked for |
| A user interface in languages other than English | Content may be in any language; the interface is English for now |
| Native apps beyond the existing student app's API; offline viewing | Not asked for. An Android app under the teacher's own name was offered on 17 Dec 2026 and not chosen (D24) |
| Signing in with Google; sign-in codes by SMS | E-mail codes, and IDs with PINs, cover every student (D19). Either may come later |
| Branches as a thing of their own; moving a course between workspaces | Nobody asked; a membership limited to batches covers a branch (`05-CASES.md`) |
| WhatsApp and SMS sent by the platform | E-mail and in-app notices are the default; one marketing WhatsApp per learner would cost more than all infrastructure (`video-live-and-hosting-cost.md` §5). A workspace's own WhatsApp is its own cost |
| AI that writes a mark, an attendance record or a grade; AI verdicts of cheating | Marks are sacred (AGENTS.md law 7) |
| Reading gaze, emotion, voice or typing rhythm; face recognition; a cheating score; continuous video of an exam | Little use, measured unfairness, and the law on children (D41; `milestones/M27-exams.md` §2.10, §2.11) |
| A bank of past papers of ours; tests that adapt to the student | Others' work; and a measured bank must come first (`milestones/M27-exams.md` §3) |
| Learners' code run in the student's browser, or sent to a code-running service | Marks must come from a runner of ours, and learners' code stays with us (D31; `milestones/M20d-runner.md` §2.1) |
| A server from a bargain host; a database we run ourselves | D25, D26. Our own database is looked at again only when Atlas's large plans are needed (`02-ARCHITECTURE.md` §15.4) |
| The web application on Cloudflare Workers, or any other serverless rewrite | The adapter does not yet support `proxy.ts` and Cache Components fully, and a Worker opens a new database connection for every request (`02-ARCHITECTURE.md` §17, ADR-38). One small service at the edge takes the bursts instead (D28) |

## 11. Roadmap

Built in this order (D11), but for M26: its first part came before M24 (D35), and its second, which the law wants by 13 May 2027, goes between the parts of M27. Each milestone has its own file in `milestones/`.

| # | Milestone | What exists at the end |
|---|---|---|
| M19 | **Workspaces and roles** | Sign-up; a workspace in one step; memberships, presets and custom roles; every query scoped to its workspace; an address for each workspace where its students sign in; the superadmin console; the old customer's code and data gone |
| M19b | **The edge and the bill** | The main site behind Cloudflare; scripts, styles and the large files of the live room from the CDN; files on R2; a copy of the database every six hours; lighter pages; the server as scripts |
| M18b | **Every action fast** | The app's pages straight from the server (D32); pop-ups that open and close without asking the server; no pause after a save; a click's Redis beside the server |
| M20 | **Simple course and modules** | The module registry gating menus, tabs, forms, settings and jobs; a course from one field and a checklist; announcements and notices; questions under a lesson; quizzes as steps in a course; the workspace's brand; plain words by kind |
| M20b | **Tests on their own** | A workspace with only tests, or only courses; tests for chosen people and groups; helpers and a shared question bank; a wrong answer put right; 200 questions; a second chance; test series |
| M20c | **Sittings at the edge** | An objective test is started, answered and handed in on Cloudflare, with our server and the database out of the way; 50,000 starts in one second |
| M20d | **The code runner** | Learners' code compiled and run by our own service on Cloudflare, which costs nothing while nobody runs code; Judge0 gone. Independent of M20b and M20c |
| M21 | **Store and marketplace** | Pages for courses, tests and series, and the marketplace; checkout with the platform as seller; orders and invoices; coupons and own-link tracking; refunds; earnings and payouts; reviews; course certificates; the legal pages; reports and takedown |
| M22 | **Video delivery and protection** | Adaptive streaming from R2; expiring links; the moving watermark; a limit on simultaneous sign-ins |
| M23 | **Institutes** | Batches with dates; an earlier batch's lessons in a new one; thousands of students from a file; a test or a series for a batch; questions in two languages; reminders |
| M23b | **Large live classes** | A class for thousands, broadcast as video; begun when a school wants to pay for live classes (D34) |
| M24 | **University pack** | A university set up in rows filled in on the page, its people also from one file; a term's classes in one go; marking policies with least marks to pass; programme outcomes configurable (11 by default); 80/20 attainment and a survey; the attendance rule as a setting; the APAAR id; exports that assume no format |
| M25 | **Own domain and site builder** | For every workspace, a shared link that shows its title and picture. Then the paid add-on: the workspace's own domain, a landing page from templates, our name removed, all from our own server (D40) |
| M26 | **Hardening and launch** | Part 1, ready to sell: load and isolation proved, copies of the database and alerts, mail that stops when it bounces. Part 2: DPDP duties in place before 13 May 2027; support and payout commitments published |
| M27 | **Exams** | Nothing a student wrote is lost; a test written on one page, or read from a paper the teacher has; a bank with fixed versions and facts; one road for every test; photographed written answers and a marking desk; honest exams; practice, parents' reports, paper sheets, codes. In seven parts, each live by itself (D41) |

## 12. Requirement register

One line per requirement; the milestone file holds the detail and the acceptance criteria. Priority: **Must** is built in its milestone; **Should** is built unless the milestone records why not; **Could** waits for the owner.

### 12.1 Workspaces and roles (M19)

| ID | Requirement | Priority |
|---|---|---|
| WSP-01 | Sign up with name, e-mail and password, confirmed by a code e-mailed to that address | Must |
| WSP-02 | Create a workspace with one field, its name; the creator becomes its Owner; it starts as Individual | Must |
| WSP-03 | One account belongs to many workspaces and switches between them from the menu; a link can name its workspace | Must |
| WSP-04 | Add people by e-mail with a role, one at a time or from a CSV file; an e-mail without an account is invited | Must |
| WSP-05 | Presets per kind; custom roles copied from a preset with a checklist of permissions, at most 20; permissions only add | Must |
| WSP-06 | A membership can be scoped to schools, departments or batches; its scoped permissions apply only inside the scope | Must |
| WSP-07 | Nothing of one workspace can be read or written from another: every query is scoped in one place, and a query with no workspace in scope fails | Must |
| WSP-08 | Codes and names are unique within a workspace; e-mail is unique on the platform | Must |
| WSP-09 | The superadmin lists, creates, suspends and restores workspaces and sets their kind and modules | Must |
| WSP-10 | The superadmin enters a workspace with a reason; a banner shows; the entry and every change are in that workspace's activity log | Must |
| WSP-11 | A learner sees all their courses, in every workspace, on one page | Must |
| WSP-12 | Nothing of the old customer remains: its importers, labels, wording and data | Must |
| WSP-13 | The student app's sign-in carries the workspace, and its routes are scoped like the web | Must |
| WSP-14 | Nobody gives, changes or takes away more power than they hold, or changes their own roles; the new permissions and the Content editor, Front desk and Accounts presets | Must |
| WSP-15 | Removing or suspending someone who teaches asks who takes over their courses, tests, questions and meetings | Must |
| WSP-16 | A membership can have a last day | Should |
| WSP-17 | A person changes their own e-mail; a workspace moves a student's records in it to another e-mail, once that address confirms | Must |
| WSP-18 | The superadmin transfers a workspace whose owner cannot be reached; platform roles are a list | Must |
| WSP-19 | On a new browser, an Owner, an Admin, the superadmin and anyone who may change the bank account also type an e-mailed code | Must |

**Students' door** (M19 T7b; §6.5)

| ID | Requirement | Priority |
|---|---|---|
| LRN-01 | Every workspace has a free address of its own, `<name>.<the platform's domain>`, that looks like the workspace | Must |
| LRN-02 | A student signs in there with an e-mail and the code sent to it, with no password; someone new gives their name once | Must |
| LRN-03 | That session works only on that address, carries no permission, and never shows another workspace | Must |
| LRN-04 | The student's own area: a home, and a menu with only what the workspace has on | Must |
| LRN-05 | A workspace lets anyone join, or only the people it added | Must |
| LRN-06 | A student who signs in on the main site reaches their school with no second code, choosing when they have several | Must |
| LRN-07 | A student without an e-mail signs in with an ID and a PIN from the workspace | Must |
| LRN-08 | Shared computers, a whole class on one network, and codes that leave before any other mail | Must |

### 12.1b The edge and the bill (M19b)

| ID | Requirement | Priority |
|---|---|---|
| EDG-01 | The app's pages go straight to the server (D32; from 26 to 27 Dec 2026 the main site was behind Cloudflare and the server answered Cloudflare only). The server takes a visitor's address from Cloudflare's header only when Cloudflare itself is asking | Must |
| EDG-02 | Scripts, styles, fonts, icons, artwork and the live room's background-blur engine come from one host, for every address: a CDN when the setting names one, our own server since D32 | Must |
| EDG-03 | What the edge holds is cleared by tag the moment it changes; a deploy clears what keeps its name from build to build. Pages that are the same for everyone are cached by the same means from M21 | Must |
| EDG-04 | No signed-in page and no record can be cached at the edge, and a test proves it for every signed-in route | Must |
| EDG-05 | Files are on R2 | Must |
| EDG-06 | A copy of the database goes to R2 every six hours; every week one is restored and checked | Must |
| EDG-07 | A page's cost is cut (aim: 5 ms of server time and 100 KB) and the load bar of `02-ARCHITECTURE.md` §15.2 is measured again | Must |
| EDG-08 | The server is set up, doubled and deployed from scripts in the repository, and a deploy fails no request | Must |
| EDG-09 | An alert when the site is down, and when the database reaches 70 % of its plan's size or speed | Should |
| EDG-10 | Database operations a page are counted and cut; indexes no query uses are removed. Compressing traffic to the database was measured and left off (M19b §8.3) | Should |

### 12.1c Every action fast (M18b)

| ID | Requirement | Priority |
|---|---|---|
| SPD-01 | The app's pages reach a visitor straight from the server (D32) | Must |
| SPD-02 | A **New** button on the page that holds its pop-up opens it without asking the server; the pop-up's address still opens it on arrival | Must |
| SPD-03 | After a save a pop-up closes at once, with its short message at the foot of the screen, and a create loads one page | Must |
| SPD-04 | Closing a pop-up without saving asks the server nothing | Should |
| SPD-05 | What a click needs of Redis (rate limits, cache marks, spent links, the app's sign-outs) is kept beside the server; the queues stay where they are | Must |
| SPD-06 | A teacher's page waits two seconds at most for a room's counts from the edge service | Should |
| SPD-07 | The common actions are measured by one script, before and after | Should |

### 12.2 Simple course and modules (M20)

| ID | Requirement | Priority |
|---|---|---|
| SMP-01 | A module registry, with `courses` a module of its own: a workspace's modules decide its menu, course tabs, form fields, settings, the permissions offered and the jobs that run | Must |
| SMP-02 | "New course" asks for a title only; it creates the course and its open run and lands inside it | Must |
| SMP-03 | A checklist on the course shows what is left; publishing checks what is required | Must |
| SMP-04 | Words follow the workspace's kind; academic fields are hidden unless their module is on | Must |
| SMP-05 | A teacher adds students to a course by e-mail, or shares a join link | Must |
| SMP-06 | Announcements: a teacher posts a notice to a course's students, in the app and by e-mail | Must |
| SMP-07 | A quiz can be a step between lessons in a course's modules | Should |
| SMP-08 | A course is complete for a learner when every published step is done | Must |
| SMP-09 | Settings show only the groups of the modules that are on, with plain labels | Must |
| SMP-10 | A teacher can export their course's students and their progress | Should |
| SMP-11 | The workspace's brand: its logo, main colour, contact and address, shown wherever a student would see ours; an empty workspace can be deleted | Must |
| SMP-12 | A student asks a question under a lesson; its teacher or an assistant answers there | Should |
| SMP-13 | A teacher sees a course or a test as a student does, and nothing is recorded | Must |
| SMP-14 | A notice to everyone in the workspace, or to a group | Must |
| SMP-15 | Groups: named lists of students, used to give tests and send notices | Must |

### 12.2b Tests on their own (M20b)

| ID | Requirement | Priority |
|---|---|---|
| TST-01 | "Courses and tests", "Only courses" or "Only tests", chosen when a workspace is made and changed in Settings; with only tests nothing about courses appears, with only courses nothing about separate tests | Must |
| TST-02 | A test is given to chosen people, groups, batches or everyone, besides by link | Must |
| TST-03 | A test belongs to the workspace: `tests.manage` runs any, helpers watch and mark one; a shared question bank | Must |
| TST-04 | A wrong answer is put right after the test: another answer, full marks for all, or the question left out; everyone is marked again and every change is in the activity log | Must |
| TST-05 | A test holds up to 200 questions | Must |
| TST-06 | One person or a group gets a second chance, with dates of its own | Must |
| TST-07 | A test series: tests in an order on a timetable, given or sold together, with a results summary | Must |
| TST-08 | 5,000 students start a test within a minute, under load test (for objective tests, delivered and raised by EXM-07) | Must |

### 12.2c Sittings at the edge (M20c)

| ID | Requirement | Priority |
|---|---|---|
| EXM-01 | An objective test's paper, without answers, is packed once and is on the student's device, locked, before the start | Must |
| EXM-02 | Starting, saving an answer and handing in need neither our web server nor the database | Must |
| EXM-03 | An answer is shown as saved only once it is stored; no answer sent is lost, also while our server or the database is down | Must |
| EXM-04 | The service's clock decides; the deadline hands in by itself; extra minutes and an early end reach a test in progress | Must |
| EXM-05 | Hand-ins reach the database in batches through a queue, and are marked by the same pure functions | Must |
| EXM-06 | The teacher sees how many have started and handed in while the test runs | Must |
| EXM-07 | 50,000 students start in one second, under load test, and a sitting costs under Rs 0.01 | Must |
| EXM-08 | Coding questions and proctoring events are taken through the service too, and with them tests that take files and course tests without a time limit (M27; the owner's yes: D41) | Must |

### 12.2d The code runner (M20d)

| ID | Requirement | Priority |
|---|---|---|
| RUN-01 | Learners' code is compiled and run by a service of our own on Cloudflare, in a sandbox with no network inside a machine of its own; none of it runs on our servers or at a third party's code-running service | Must |
| RUN-02 | A program is compiled once and run on every test of its question; the reply gives each test's status, output, time and memory. Expected outputs never leave our server | Must |
| RUN-03 | The runner costs nothing while nobody runs code: its machines sleep within a minute of the last run and wake by themselves | Must |
| RUN-04 | It grows with the number of people running code and shrinks again; when it is full a run waits or is told "busy", and marking a hand-in never takes the last free seat from someone pressing Run | Must |
| RUN-05 | A fault of the runner is never a mark: a run it could not complete is tried again, and no test is stored as failed because of it | Must |
| RUN-06 | A list of attacks (an endless loop, memory, processes, output, the disk, the network, the file system, other runs, namespaces) is run against every image before it is used, and each is refused | Must |
| RUN-07 | Load proof: 1,000 programs in a minute, then 10,000 in five, 95 in 100 answered within 5 seconds and none lost; a program costs under Rs 0.01 by the bill | Must |
| RUN-08 | Six languages: C, C++, Java, JavaScript, Python and SQL (a SQL question's tests are tables and its answer a query, in SQLite's dialect). The owner, 27 Dec 2026: "Add python and other all languages aswell" | Must |

### 12.3 Store and marketplace (M21)

| ID | Requirement | Priority |
|---|---|---|
| STO-01 | A course can be listed with a price (or free), a short summary, a cover and preview lessons (a test or a series: STO-15) | Must |
| STO-02 | A public course page and a public page per workspace, readable without signing in | Must |
| STO-03 | A marketplace that lists published courses from every workspace, with search | Must |
| STO-04 | Checkout with UPI and cards through one payment adapter; the learner's account is made or found during checkout | Must |
| STO-05 | A paid order enrols the learner at once, even if the gateway's confirmation arrives late or twice | Must |
| STO-06 | A GST invoice for every sale, issued by the platform as seller | Must |
| STO-07 | Coupons and the workspace's own link; each sale records whether it was own-link or marketplace | Must |
| STO-08 | An earnings ledger: for each sale, GST, the platform fee at 5 % or 20 %, and the workspace's share, to the paisa | Must |
| STO-09 | Refunds within the refund window reverse the enrolment and the earning | Must |
| STO-10 | Payouts: the superadmin produces the bank file for the earnings that are due and marks them paid | Must |
| STO-11 | Reviews and ratings from learners who bought the course | Must |
| STO-12 | A course completion certificate with a public check page | Must |
| STO-13 | The seller's details, terms, refund policy, privacy notice and grievance officer, published | Must |
| STO-14 | A workspace's sales page: orders, refunds, earnings and payouts | Must |
| STO-15 | A test or a test series is sold on its own, with or without courses in the workspace | Must |
| STO-16 | Access to what is sold lasts always, a number of days, or until a last day; results, receipts and certificates stay after it | Must |
| STO-17 | A student who paid is not removed before a refund; suspending a workspace says whether its students keep what they paid for or are refunded | Must |
| STO-18 | Someone with `store.refund` gives a student their money back while the payout has not left | Must |
| STO-19 | Up to 100 students added by hand are free; students who bought here never count | Must |
| STO-20 | A student may share their phone number with the workspace, when buying or joining | Must |
| STO-21 | Anyone reports a page; the superadmin hides a lesson, a page or a workspace at once; the IT Rules' times are kept and shown | Must |
| STO-22 | One person pays for another, who learns | Should |

### 12.4 Video delivery and protection (M22)

| ID | Requirement | Priority |
|---|---|---|
| VID-01 | Each uploaded video is packaged as adaptive streaming at 240p, 360p and 480p, and at 720p when the workspace turns it on (D30), or up to the source's height if lower | Must |
| VID-02 | The player picks the quality for the connection and lets the learner choose; phones start low | Must |
| VID-03 | Playlists and segments are reached only by links that expire | Must |
| VID-04 | A moving watermark shows the learner's name and phone number (or e-mail) over the video | Must |
| VID-05 | A workspace sets how many devices may play at once per learner; the oldest is stopped | Must |
| VID-06 | No downloadable file of a paid video is exposed to a learner | Must |
| VID-07 | Existing videos are repackaged without a teacher doing anything | Must |
| VID-08 | Originals are kept, in ordinary storage, for as long as a lesson holds them, for re-packaging only (D36) | Should |
| VID-09 | Video pieces reach a student from the nearest address R2 has, never through our domain while that is the longer way (D33). Caching them at the edge, their links checked there, comes when R2's reads cost about $1,000 a month (D29) | Should |
| VID-10 | Pictures (covers, photos, logos) are sized once when uploaded and served from R2; the web server resizes none (D29) | Should |
| VID-11 | A video that plays asks the database for nothing between saves: "still playing" is kept in the server's own Redis, and progress is saved after half a minute, then every two minutes, on pause, on leaving and at the end (D33; first asked for through the edge service, D28) | Should |
| VID-12 | A teacher sends a lesson's video of up to 10 GB, as phones and screen recorders make them (MP4, MOV, WebM). A connection that breaks only pauses it, the same file chosen again goes on from where it stopped, and a lesson takes it only once the store has all of it (M22b, D37) | Must |
| VID-13 | Every video file in the store has a record of whose it is and whether a lesson took it. What no lesson uses goes by itself; what a lesson holds never does (M22b) | Must |
| VID-14 | The superadmin sees how much each workspace's videos take and what that costs a month, and the total (M22b; the video part of LCH-07) | Should |

### 12.5 Institutes (M23)

| ID | Requirement | Priority |
|---|---|---|
| INS-01 | Batches: a run of a course for a group, with start and end dates, its own teachers and students | Must |
| INS-02 | A new batch can copy the modules and lessons of another batch of the same course (files are shared, not copied) | Must |
| INS-03 | Up to 10,000 students added to a batch from one file, and a join link per batch | Must |
| INS-04 | Live classes for large audiences: the class is broadcast as streaming video; a learner can be brought on to speak. A step of its own, M23b (D34) | Must |
| INS-05 | A test series (TST-07) given to a batch, with ranks across a batch of 50,000 | Must |
| INS-06 | Live and test reminders by e-mail and in the app; WhatsApp only through the workspace's own account | Should |
| INS-07 | A question in two languages, with a switch for the student | Should |

### 12.6 University pack (M24)

| ID | Requirement | Priority |
|---|---|---|
| UNI-01 | Structure: schools, departments, programmes, batches and sections, terms and courses, set up in a short guided sequence of rows filled in on the page, and its students and teachers the same way or from one file (D39) | Must |
| UNI-02 | Internal marks by the workspace's own marking policy, with locks, grade sheets and marks exchange by CSV | Must |
| UNI-03 | Programme outcomes and specific outcomes configurable per programme; 11 POs by default (NBA 2025) | Must |
| UNI-04 | Attainment with direct and indirect weights set per workspace, 80/20 by default; indirect attainment from course-exit surveys | Must |
| UNI-05 | The attendance threshold is a workspace setting | Must |
| UNI-06 | The APAAR id on a student's membership | Should |
| UNI-07 | Exports of outcomes, attainment, marks, attendance and grade sheets as CSV and Excel, assuming no accreditation format | Must |
| UNI-08 | Credits earned through SWAYAM recorded against a programme, within the 40 % cap | Could |
| UNI-09 | Several marking policies, each from a starting year and for chosen programmes or single courses, with least marks to pass for internal marks, the exam and both together, the best of a part's tests, and an exam whose paper is marked out of more than it counts for | Must |
| UNI-10 | A term in one go: a semester for each course of a programme; the term's classes made with their students; their teachers chosen batch by batch; classes opened, closed or taken away together; who comes later joins their section's classes by themselves | Must |

### 12.7 Own domain and site builder (M25)

| ID | Requirement | Priority |
|---|---|---|
| SIT-01 | The paid add-on: asked for by the Owner, turned on by the superadmin, with a last paid day. The sub-address itself is free and built as LRN-01 | Must |
| SIT-02 | A workspace's own domain, connected by one record at its domain provider, with its certificate issued automatically | Must |
| SIT-03 | The workspace's own domain opens that workspace, with the same sign-in as its sub-address (LRN-02, LRN-06) | Must |
| SIT-04 | A site builder: a few templates; name, logo, colours, sections and courses chosen by the workspace; published at the workspace's address, its pictures in R2 (D40) | Must |
| SIT-05 | A link to a public page shows its title, description and picture where it is shared, and search engines can read a workspace's public pages once selling is open. For every workspace, with or without the add-on | Should |
| SIT-06 | With the add-on, "Powered by Aaksharkul" goes and mail is sent from the workspace's own domain (the mail once the mail service of M26 is in place, D40) | Must |

### 12.8 Hardening and launch (M26)

| ID | Requirement | Priority |
|---|---|---|
| LCH-01 | The isolation suite passes for every data-layer function, and on the real servers | Must |
| LCH-02 | The load target holds on the real servers, with the measured cost per learner | Must |
| LCH-03 | Backups every night, a restore tried, and alerts for failure | Must |
| LCH-04 | DPDP duties in place before 13 May 2027: itemised notice, consent, an age gate and verifiable parental consent for children, no tracking of children, breach reporting, logs kept a year, a person's data exported or erased on request | Must |
| LCH-05 | Published support and payout commitments | Must |
| LCH-06 | Per-workspace limits so one customer cannot slow the others | Must |
| LCH-07 | The cost of each workspace (storage, video, live) visible to the superadmin | Should |
| LCH-08 | The Owner exports everything in the workspace and can close it, with 30 days to change their mind | Must |
| LCH-09 | Mail that bounces is shown and stops; each workspace has its own sender record, so one bad list never stops another's mail | Must |

### 12.9 Exams (M27)

Allowed by the owner on 1 Jan 2027 (D41). ° marks what the research found beyond his list: he may strike any of them before its part begins. EXM-08 (§12.2c) is built here too. Which part builds what: `milestones/M27-exams.md` §3.

| ID | Requirement | Priority |
|---|---|---|
| | **Exam service** | |
| EXM-09 | Late answers. Nothing a student wrote is dropped. What the service had not received at the end is kept on the device until the service names it, goes to the teacher as late answers, and the student is told how many and what happens. The test says whether they count by themselves or the teacher is asked | Must |
| EXM-10 | A small paper. A paper is compressed before it is locked; the teacher is told when pictures make it heavy | Must |
| EXM-11 | Ready before the bell. What a device needs is made when the test is published and given on any visit before; a student's bank questions are drawn in the lobby, not at the start | Must |
| EXM-12 | Hand-ins side by side. 200 a second into the database instead of 20 | Must |
| EXM-13 | Results as private files for very large tests, given by the exam service | Should |
| EXM-14° | A borrowed phone. A roll number and a PIN from the hall ticket open a test when the student's own phone is dead | Should |
| EXM-15° | A second way in, outside Cloudflare, for an exam that cannot be held again | Could |
| | **Questions** | |
| QST-01 | What a question can hold. Formulas, chemistry, pictures with a description, tables; a passage shared by several questions; an unfinished question can be stored and cannot be published | Must |
| QST-02 | The sheet. A test is written on its own page, like a paper, with the next empty line at the foot; values kept from the last question; the letter picks the right option; saved as it is typed; Undo; several questions changed at once | Must |
| QST-03 | The papers a teacher has, read for nothing on the teacher's own device: pasted text, Word files, typed PDFs, an Excel list, up to ten together, an answer key in a file of its own among them. Each question is Unread, or Unfinished with its remedy, and the original stands beside it | Must |
| QST-04 | Photographs, scans and Hindi PDFs, read by a model, 300 pages a month for a workspace with AI help; every question looked at by a person before the test is published | Must |
| QST-05° | Exam patterns. Sections, marks and time of a named exam with its year and source, or the teacher's own. Marking schemes as data, several-answer tiers included; "answer any 5 of 7", a cut-off for a section, a pass mark | Must |
| QST-06 | Old Hindi fonts noticed and turned into the Hindi phones can show, with a check | Should |
| QST-07 | Shared from WhatsApp or Files into Aaksharkul, on Android | Should |
| QST-08° | On paper. The question paper and its key as a PDF, in sets A to D, with a bubble sheet | Should |
| | **Bank** | |
| BNK-01 | Fixed versions. A question that was used is never changed: an edit makes the next version, and a past paper keeps its own | Must |
| BNK-02 | States. Draft, In review, Approved, Retired, with who wrote and who checked. AI drafts begin as drafts, and a second call solves each without the key | Must |
| BNK-03 | Facts from real use in plain words, with "Too early to tell" under 30 students | Must |
| BNK-04 | A paper from a plan: how many, how hard, from which chapters; gaps in the bank are named | Must |
| BNK-05 | Sets and repeats. Sets A to D of the same difficulty; a warning for twins and for a question used too recently | Should |
| BNK-06° | Report a mistake, object to a key. A student reports a question during the test or objects to a published key within the days the test allows; the teacher answers once for all, and the third of NTA's remedies joins the two we have | Must |
| | **Written exams** | |
| WRT-01 | Pages. "Photograph this page" under each written answer; straightened, made small and checked on the phone; sent one by one, straight to storage; a laptop's student scans a code and uses the phone | Must |
| WRT-02 | Two clocks: one to write, one to send. A late page is kept, marked late, and a person decides | Must |
| WRT-03 | Hall booklets with a code on every page, scanned in bulk and matched by it | Must |
| WRT-04 | The marking desk. One question across all students; marking points whose value can change for everyone; the scheme and the model answer beside the page; every page seen, every question marked | Must |
| WRT-05 | Marks are added, never replaced: one line for each script, question, marker and round | Must |
| WRT-06 | Who marks is a setting: one or two markers, when a third is called, which marks count, what happens after the result. 39 settings, three ready-made sets | Must |
| WRT-07 | Markers are checked: practice, a test, hidden scripts already marked, a senior who opens some again | Should |
| WRT-08 | After the result: the student's marked copy; a check of totals; a new marking where the institute allows it | Must |
| WRT-09 | The AI trial on answer pages: 150 scripts with names removed, its pass marks set before it starts, its suggestions never shown to a marker | Should |
| | **Honest exams** | |
| HON-01 | Three levels with plain names; the first is for everyone, children too, and needs no camera | Must |
| HON-02 | Faces counted on the adult student's own device, one small picture a minute | Must |
| HON-03 | The review list: as many students as the teacher can look at, the strongest facts and a random share, unmarked | Must |
| HON-04 | Answer sheets too alike, found after the test, in plain numbers | Must |
| HON-05 | Asked first, and another way: notice and agreement before the first picture and before payment; "Not proctored" or a centre for who says no | Must |
| HON-06 | Kept a year, then erased; locked once the appeal time is over | Must |
| HON-07 | Under 18: nothing watches them unless the workspace is a flagged institution | Must |
| HON-08° | Who sat it. The start photo beside the enrolment photo, for a person; a short oral check for a sample; "Supervised at the centre" for shared computers | Should |
| | **Results and practice** | |
| RES-01° | Results are final at one clear moment; equal marks share a rank; NTA's percentile by name, when asked for | Must |
| RES-02 | Practise my mistakes: a student's own wrong and skipped questions, until each was right twice | Must |
| RES-03 | The report for a parent, by a link or e-mail, sent by the student or the school | Must |
| RES-04° | Where my time and marks went: by topic and by question, for the learner | Should |
| RES-05 | Indian scripts on paper. Hindi and the other scripts on every scorecard, certificate and PDF | Must |
| RES-06 | Honest files: the Excel holds drawn questions; a phone is told of its certificate; likeness by whole letters in every script | Must |
| | **Paper in the same list** | |
| HAL-01 | Paper answer sheets read by the teacher's phone; doubtful bubbles shown; one rank list with those who sat it online | Must |
| HAL-02 | Marks of a hall exam entered in rows of boxes, the same list | Should |
| | **Selling** | |
| SEL-01° | A free sample test in every series | Must |
| SEL-02° | The calendar: which test opens when; a date published is a promise | Must |
| SEL-03 | The series page: pattern, languages, syllabus, sample questions, whether a camera is needed | Must |
| SEL-04 | Codes for books and for bulk seats | Must |
| SEL-05 | The seller rules of 1 Jan 2027 on our pages, invoices and complaints | Must |
| SEL-06° | The result by WhatsApp from the school's own number (with INS-06) | Should |

## 13. The first build's requirement ids

Comments, tests and commits of the first build name requirement ids such as `CE-06` or `TP-07`. Their text is in git: `git show e70b4ed:docs/01-PROJECT-CONTEXT.md` (§7). The same commit holds the first build's milestones (`docs/milestones/`), open questions (`Q-nn`) and assumptions (`A-nnn`) in `docs/PROGRESS.md`.

| Prefix | Covered | Now in |
|---|---|---|
| `CRS`, `SKL` | Courses, content, skill courses | `courses` (in `core` until M20) |
| `COM` | Communication | `courses` for a course's, `core` for a workspace's |
| `ATT`, `LIV` | Attendance, live classes | `live` |
| `ASG`, `REC` | Assignments, records | `assessments`, `evaluation` |
| `CE`, `EXM` | Continuous evaluation, exams | `evaluation` |
| `LAB` | Code runner, proctoring | `lab`, `proctoring` |
| `PRJ` | Projects | `projects` |
| `CPP` | CO-PO-PSO | `outcomes` |
| `ENG` | Engagement | `engagement` |
| `DSH` | Dashboards | `reports.view`, by module |
| `ADM`, `SUP`, `ROL` | Administration, support, roles | `core`; roles replaced by permissions in M19 |
| `TP` | Test platform | `tests` |
| `MOB` | Student app API | `core` |
| `NFR` | Non-functional | `03-ENGINEERING.md` |

## 14. Glossary

| Word | Meaning |
|---|---|
| Workspace | A customer's own space on the platform (§6.1) |
| Kind | Individual, Institute or University: a workspace's starting modules and words (§6.2) |
| Module | A group of features a workspace has or does not have (§6.3) |
| Account | A person: one per e-mail on the platform |
| Membership | An account in a workspace, with roles, an optional scope and the workspace's details about them |
| Role, preset, permission | A named set of permissions; a fixed role every workspace starts with; one thing a person may do (§7) |
| Scope | The schools, departments or batches a membership is limited to (§7.4) |
| Superadmin | The platform's owner, above every workspace (§7.5) |
| Course | What is taught and sold: its title, description, cover and outcomes |
| Run | A course taught to a group over a time: one open run for an Individual, a batch for an Institute, a class for a University. `Offering` in the code |
| Classroom | The code's name for a course page's data (`lib/data/classroom.ts`) |
| Address, door | `<name>.<the platform's domain>`, where a workspace's students sign in; the main site is the other door (§6.5) |
| ID and PIN | What a student without an e-mail signs in with, on one workspace's address |
| Group | A named list of a workspace's students |
| Test series | Tests in an order on a timetable, given or sold together |
| Step | A lesson or a quiz in a course's module, in order |
| Test | An assessment of its own, outside any course: given to chosen people, or shared by a link, possibly with outside candidates |
| Listing | A course, a test or a test series offered for sale: price, summary, cover, and for a course its preview lessons |
| Order, earning, payout | A learner's purchase; the workspace's share of it; a payment of due earnings to the workspace |
| Own-link sale, marketplace sale | A sale through the workspace's own link or coupon (5 % fee), or any other sale (20 % fee) |
| Candidate | A person outside the workspace let into a test by its link |
