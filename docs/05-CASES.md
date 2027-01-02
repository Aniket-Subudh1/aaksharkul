# 05 · Cases

Every situation the platform must handle, checked on 17 Dec 2026 against the documents, the code and how other platforms work. The owner asked for it: "find out am i missing a edge case or feature scope … find all the possible cases , scenario and based on that we need to plan things ahead".

**How to use it.** Before a milestone starts, read its rows here and check that its file covers each one. When a new situation is found, add a row: the situation, what happens, and the requirement that builds it, or why nothing does. A row is never deleted; it is answered.

**Where** names the requirement (01 §12) and its milestone. **Built** means it works today. **Not planned** means the owner or the research decided against it, with the reason.

## 1. Who uses the platform, and through which door

There are two doors (01 §6.5). The **main site** is for people who teach and run things; they sign in with a password. A **workspace's address** is for its students; they sign in with a code sent by e-mail, or with an ID and a PIN.

| Person | Main site | A workspace's address |
|---|---|---|
| Visitor | The marketplace and a page per course (M21); sign up to teach | The workspace's public page; sign in |
| Student with an e-mail | Signs in and is taken to their school; with several, chooses one | Home, courses, tests, live classes, results of that workspace |
| Student with an ID and a PIN | Cannot sign in | The same as any student |
| Test candidate | – | Only the tests they were given |
| Meeting guest | – | Only that meeting |
| Teacher, Assistant | What their permissions and their courses give | "You teach here", with **Open your teaching desk** |
| Owner, Admin, Support, Dean, Head of department, a custom role | The same | The same |
| Superadmin | The console; enters a workspace with a reason, for an hour | – |
| Parent | – (M26 asks their consent by e-mail) | – |

One person may be several of these at once. The door decides which: on a workspace's address everyone is a learner, whatever they are elsewhere.

## 2. People, roles and permissions

| # | Situation | What happens | Where |
|---|---|---|---|
| P1 | One person has different roles in different workspaces | One account, one membership per workspace; the switcher | Built (WSP-03) |
| P2 | One person has several roles in one workspace | They have all the permissions of all of them; nothing is ever denied | Built (WSP-05) |
| P3 | A teacher is also a student in a colleague's course | On the main site they teach; the course they take opens on the workspace's address | LRN-03, M19 |
| P4 | Someone writes a role with more power than they have, or gives themselves one | Refused. Nobody gives, changes or takes away more than they hold; nobody changes their own roles | WSP-14, M19 |
| P5 | Who may change the bank account | Only someone the Owner gave `store.payouts` | WSP-14, M19 |
| P6 | A teacher or an admin leaves | Removing them asks who takes over their courses, tests, questions and meetings to come. Nothing is deleted | WSP-15, M19 |
| P7 | A guest teacher or an examiner for a month | An optional last day on the membership; after it they cannot sign in to that workspace | WSP-16, M19 |
| P8 | Someone builds lessons but must not see students or marks | The **Content editor** role (`courses.build`) | WSP-14, M19 |
| P9 | Someone at the front desk adds students and gives new PINs | The **Front desk** role; by P4 they cannot make anyone a teacher or an admin, or reset one | WSP-14, M19 |
| P10 | An accountant sees sales and nothing else | The **Accounts** role (`store.sales`) | WSP-14, M19 |
| P11 | Someone helps mark or watch one test | Added to that test as a helper, as an assistant is to a course | TST-03, M20b |
| P12 | The Owner cannot be reached, or has died | The superadmin transfers the workspace with a reason; the old owner is told by e-mail and has 7 days to object | WSP-18, M19 |
| P13 | The Owner sells or hands over the workspace | Transfers it themselves with their password | WSP-05, M19 |
| P14 | A staff password is stolen | On a browser not seen before, an Owner, an Admin, the superadmin and anyone with `store.payouts` also type an e-mailed code | WSP-19, M19 |
| P15 | A role is changed while its holder is signed in | It counts from their next click: roles are read on every request | Built |
| P16 | A role is deleted while people hold it | Refused until they have another | WSP-05, M19 |
| P17 | The platform grows and needs support or finance staff | The superadmin flag is stored as a list of platform roles; only `superadmin` exists | WSP-18, M19 |
| P18 | An institute has several branches | A membership limited to the branch's batches | WSP-06, M23. A "branch" of its own: not planned until an institute asks |
| P19 | A teacher wants to see what a student sees | **See it as a student** on a course or a test; nothing is recorded | SMP-13, M20 |

## 3. Students: signing in and staying in

| # | Situation | What happens | Where |
|---|---|---|---|
| S1 | A new student opens the teacher's address | E-mail, code, name once, in | LRN-02, M19 |
| S2 | The same e-mail studies with two teachers | The same account behind both; neither teacher sees the other, nor does either page say so | LRN-03, M19 |
| S3 | A student has no e-mail | The teacher gives an ID and a PIN, on a printed sheet | LRN-07, M19 |
| S4 | Two children share a parent's e-mail | Each has an ID and a PIN of their own | LRN-07, M19 |
| S5 | A student with an ID later gets an e-mail | They add it in Profile and confirm it with a code; both ways of signing in then work | LRN-07, M19 |
| S6 | Someone tries PINs, or a classmate locks a student out on the day of a test | Five wrong tries lock that ID for 15 minutes, and only that ID; twenty in a day lock it until it gets a new PIN. Giving a new PIN unlocks it at once | LRN-07, M19 |
| S7 | A student mistyped their e-mail, or lost the mailbox | **Move to another e-mail**, by the workspace: its records move once the new address confirms. Other schools are untouched | WSP-17, M19 |
| S8 | A student has two accounts in one workspace | The same: the records of one move to the other | WSP-17, M19 |
| S9 | A person changes their own e-mail | Profile. On the main site their password and a code to the new address; on a workspace's address a code to the old one and one to the new, and never for an account that has a password (else a student's session could take over a teacher's account) | WSP-17, M19 |
| S10 | A shared or lab computer | "This is a shared computer": signed out when the browser closes, after three hours without doing anything (a NEET paper alone takes 3 hours 20), and after handing in a test | LRN-08, M19 |
| S11 | A whole class signs in from one network | Counted per link or workspace, and only wrong codes are limited | Test links: built (17 Dec 2026). Address: LRN-08, M19 |
| S12 | 500 students want a code in the same minute | Codes go ahead of every other mail; the day before a test its students are told to sign in early; an ID and PIN need no mail | LRN-08, M19; TST-08, M20b |
| S13 | The code does not arrive, or a stranger asks for codes in other people's names | "Send a new code" after a minute; codes to people the workspace does not know are limited each hour; an address that does not exist is shown to the teacher on People | LRN-02, LRN-08, M19; LCH-09, M26 |
| S14 | A stranger signs in where only added people may join | After the code: "You have not been added to … yet." Before it, nothing is said | LRN-05, M19 |
| S15 | A student signed in on the main site | One school: taken there. Several: "Choose your school". No second code | LRN-06, M19 |
| S16 | A student is removed or suspended by the teacher | They are told by name of the workspace, with its contact. Their receipts and certificates stay theirs | WSP-04, M19; STO-17, M21 |
| S17 | A student opens the address and has no course | "You have no courses here yet", with what the workspace offers | LRN-04, M19; STO-02, M21 |
| S18 | A student under 18 | A parent's consent by e-mail; no tracking | LCH-04, M26 |
| S19 | A student leaves and wants their data, or wants it erased | Export and erasure on request | LCH-04, M26 |
| S20 | A student opens a link meant for the main site, or a link to the main site from before | The main site sends them on to their school's address, signed in if they are signed in there | LRN-06, M19 |
| S21 | A teacher opens their own students' address | They can sign in there as any student may, see only what a student sees, and get **Open your teaching desk** | LRN-03, M19 |
| S22 | A student wants to sign in with Google, or with a code by SMS | Not planned. Google sign-in costs nothing and may come later; an SMS costs Rs 0.15 to 0.25 plus GST and needs registration with the telecom operators | – |

## 4. Students: learning

| # | Situation | What happens | Where |
|---|---|---|---|
| L1 | A student is stuck on a lesson | **Ask a question** under it; the teacher or an assistant answers there | SMP-12, M20 |
| L2 | A teacher wants to tell everyone something, not one course | A notice to the whole workspace or to a group | SMP-14, M20 |
| L3 | A student needs help with the site | **Help** shows the teacher's contact; ours only for a payment | SMP-11, M20 |
| L4 | A weak connection | Video from 240p up | VID-02, M22 |
| L5 | A student opens the course on three phones | The workspace's limit on devices; the oldest stops | VID-05, M22 |
| L6 | A new lesson is added after someone finished | They stay finished; the new lesson shows | SMP-08, M20 |
| L7 | A forum, badges, leaderboards, reminders to study | Not planned: forums are used by under 10 %, badges lowered motivation (01 §10.2) | – |
| L8 | Practising one's mistakes after a test; a report for parents; an app of the teacher's own | Not planned (the owner, 17 Dec 2026) | – |
| L9 | Watching offline; an interface in Hindi; times outside India | Not planned (01 §10.2, A-P5) | – |

## 5. Tests

| # | Situation | What happens | Where |
|---|---|---|---|
| T1 | A customer only runs tests | They choose "Only tests"; nothing about courses appears anywhere | TST-01, M20b |
| T1b | A teacher only teaches courses | They choose "Only courses"; Tests is in no menu. Quizzes and assignments inside a course stay | TST-01, M20b |
| T2 | They want courses or tests later, or stop wanting them | Settings. Turning either off hides it and deletes nothing; courses are not turned off while students have access to one, tests not while one is open or paid access to one runs | TST-01, M20b |
| T3 | A test for chosen people, a group or a batch | Given to them by name; no link to pass around | TST-02, M20b |
| T4 | The teacher who wrote a test is away | Anyone with `tests.manage` runs it; helpers watch and mark | TST-03, M20b |
| T5 | Teachers share questions | One question bank for the workspace beside each person's own | TST-03, M20b |
| T6 | The answer key was wrong | Correct it, give everyone the marks, or leave the question out. Everyone is marked again, ranks follow, each change is in the activity log | TST-04, M20b |
| T7 | A full NEET paper has 180 questions | Up to 200 questions; 100 today | TST-05, M20b |
| T8 | A student was ill on the day | A second chance for one person or a group, with its own dates | TST-06, M20b |
| T9 | A student needs extra time | Minutes added for that person | Built (TP-07) |
| T10 | The power fails in the hall | Minutes added to everyone still writing; answers are saved as they go | Built (`extendAttempts`) |
| T11 | A set of tests on a timetable | A test series of its own, not a course | TST-07, M20b |
| T12 | 5,000 students start in the same minute | Load-tested before it is promised | TST-08, M20b; LCH-02, M26 |
| T13 | Questions in Hindi and English | Both on one question, with a switch | INS-07, M23 |
| T14 | A hiring test whose result the candidate must not see | Results stay with the teacher until published | Built (TP-11) |
| T15 | Paper tests marked by machine | The teacher's phone reads bubble sheets we print; whoever sat it on paper and online stand in one rank list | HAL-01, M27 |
| T16 | A phone has no connection when time runs out | Its answers stay on the phone, go to the teacher as late answers when it is back, and the student is told. The teacher decides, or the test counts them | EXM-09, M27 |
| T17 | A phone dies, or is lost, in mid-test | The answers that were saved are with us. On another phone: signing in, or the ID and the PIN of the hall ticket | Built for signing in; EXM-14, M27 |
| T18 | The teacher already has the paper, in Word, as a PDF, on paper or in WhatsApp | It becomes questions on the sheet, read on the teacher's own computer, or by a model from photographs; each is looked at once | QST-03, QST-04, QST-07, M27 |
| T19 | The paper is typed in an old Hindi font | Noticed and turned into letters phones can show; what does not come out right is photographed | QST-06, M27 |
| T20 | A question holds a formula, a picture or a table | All three, in the question, its options and its explanation | QST-01, M27 |
| T21 | "Answer any 5 of 7", a cut-off in each section, a pass mark | Settings of a section and of the test | QST-05, M27 |
| T22 | A question is corrected after it was used | The past paper stays as its students saw it; the facts go on or begin anew, as the teacher says | BNK-01, M27 |
| T23 | Students object to the key | Within the days the test allows; answered once for all of them | BNK-06, M27 |
| T24 | Written answers from home | Each page photographed as it is written; one clock to write, one to send; a late page is kept and a person decides | WRT-01, WRT-02, M27 |
| T25 | Answer books of a hall exam | Printed with a code on every page and sorted by it after scanning | WRT-03, M27 |
| T26 | Two markers differ, or a third is called | By the institute's own rule: 39 settings, three ready-made sets | WRT-06, M27 |
| T27 | A student asks to see the marked script, or for a new marking | The copy, a check, a new marking where the institute allows it | WRT-08, M27 |
| T28 | A student under 18 takes a test that uses the camera | Nothing watches them, whatever the test says, unless the workspace is flagged as an educational institution | HON-07, M27 |
| T29 | A student says no to the camera | They sit the test and the result says "Not proctored", or they come to a centre | HON-05, M27 |
| T30 | Two answer sheets are alike | Found after the test in plain numbers, for a person to look at | HON-04, M27 |
| T31 | An exam in several shifts | NTA's percentile by name, with its two warnings | RES-01, M27 |
| T32 | The exam service itself is down on the day | More minutes for everyone, as today; a second way in outside Cloudflare for an exam that cannot be held again | Built (EXM-04); EXM-15, M27's tail |

## 6. Money

| # | Situation | What happens | Where |
|---|---|---|---|
| M1 | A teacher sells outside the platform and adds the students by hand | Free up to 100 students added by hand; above that a monthly price per student. Students who bought here never count | STO-19, M21 |
| M2 | A teacher removes a student who paid | Refused until the sale is refunded | STO-17, M21 |
| M3 | A workspace is suspended while students have paid courses | The superadmin chooses: they keep what they paid for, or they are refunded | STO-17, M21; WSP-09, M19 |
| M4 | A teacher stops selling a course | Students who have it keep it | Planned (M21 J1) |
| M5 | The teacher wants to give a student their money back | **Refund** on the sale, by someone with `store.refund`, until the payout has left | STO-18, M21 |
| M6 | Access for a year, or until the exam | The seller chooses: always, a number of days, or a last day. Results, receipts and certificates stay after it | STO-16, M21 |
| M7 | A parent pays for a child | "Who will learn?": me, or someone else, by their e-mail or ID | STO-22, M21 |
| M8 | Selling a test or a series without a course | A listing can be a course, a test or a series | STO-15, M21 |
| M9 | A student takes every test of a series, then asks for a refund | Proposed: no refund once a paid test has been started. For counsel | STO-18, M21 |
| M10 | A bank reverses a payment | Shown under Needs attention; the earning is reversed | M21 Q27 |
| M11 | The teacher wants money straight into their own account | Not at launch: our company is the seller (D12). Planned as an option for paid plans | M21 Q29 |
| M12 | A school buys 50 places, or a publisher prints codes in a book | Codes with a number of seats and a last day | SEL-04, M27 |
| M13 | A test of a series does not open on the day that was promised | The seller is told the morning after; after three days the buyers are, with more time or their money back | SEL-02, M27 |

## 7. Branding

| # | Where a student would see our name | What they see instead | Where |
|---|---|---|---|
| B1 | The address, its sign-in, the student's area, the browser tab and its icon | The workspace's name and building | LRN-01, LRN-04, M19 |
| B2 | The e-mail with the code | From the workspace's name, with its building | LRN-02, M19 |
| B3 | Every other e-mail, notices on the phone, calendar invitations | The workspace's name and logo; replies go to its contact | SMP-11, M20 |
| B4 | Tests, the live room, a meeting's page | The same | SMP-11, M20 |
| B5 | Certificates, result sheets and other files | The workspace's logo and name; its teacher signs | SMP-11, M20 |
| B6 | "Powered by Aaksharkul" at the foot | Stays on the free plan; removed with the paid add-on | SIT-06, M25 |
| B7 | Paying, the invoice | "Sold by Devsomeware Private Limited": the law asks for the seller's name (D12) | STO-13, M21 |
| B8 | A workspace named in Hindi gets an address like `w-k3x9` | The Owner chooses their address; the old one sends visitors on for 90 days | SMP-11, M20 |
| B9 | Their own domain, mail from it, a landing page with a share picture of their choice | Paid add-on. Without it, a link to a course or to the workspace's page still shows its title and its cover or logo | SIT-02, SIT-04, SIT-05, SIT-06, M25 |
| B10 | Someone takes the name or logo of a known institute | Reserved names; **Report this page** on every address; suspended at once | LRN-01, M19; WSP-09, M19; STO-21, M21 |

## 8. The workspace itself

| # | Situation | What happens | Where |
|---|---|---|---|
| W1 | The Owner wants their data out, or to close the workspace | Export everything; close it with 30 days to change their mind. Refused while paid courses run or money is owed | LCH-08, M26 |
| W2 | A workspace made by mistake | **Delete workspace** while it has no students, courses or tests | SMP-11, M20 |
| W3 | One customer runs two brands | Two workspaces, one account | Built |
| W4 | Moving a course from one workspace to another | Not planned | – |
| W5 | One teacher uploads a list of bad addresses | Their mail stops, nobody else's: each workspace has its own sender record | LCH-09, M26 |
| W6 | One workspace floods the platform | Limits per workspace | LCH-06, M26 |

## 9. The law

| # | Situation | What happens | Where |
|---|---|---|---|
| G1 | A court or the government orders something taken down | Within 3 hours (IT Rules as changed on 20 Feb 2026). The superadmin can hide one lesson, page or workspace at once | STO-21, M21 |
| G2 | Someone reports an intimate image | Within 2 hours | STO-21, M21 |
| G3 | Anyone complains | Acknowledged at once; settled in 7 days, or 36 hours when it is about unlawful content. The consumer rules' 48 hours and one month are longer, so these hold | STO-21, M21 |
| G4 | A teacher uploads someone else's course | A complaint as in G3; the lesson is hidden while it is looked at | STO-21, M21 |
| G5 | A disabled candidate | Extra time (T9); pages work with a keyboard and a screen reader | Built; 04-UX |
| G6 | Personal data leaks | The breach notice and its clocks | LCH-04, M26 |

Whether the platform is an "intermediary" under the IT Rules is for counsel (M21 Q30); it is built as if it were.

## 10. Sources

Read on 17 Dec 2026: [Kajabi, logging in to a site](https://help.kajabi.com/en/articles/17301230-log-in-to-a-kajabi-site) · [Teachable, school accounts and Teachable Accounts](https://support.teachable.com/en/articles/11682422) · [Shopify, customer accounts](https://help.shopify.com/en/manual/customers/customer-accounts/new-customer-accounts) and [sign-in on the shop's domain, 21 May 2025](https://changelog.shopify.com/posts/branded-urls-on-customer-login-pages) · [Slack, signing in](https://slack.com/help/articles/212681477) · [Testpress on white label](https://blog.testpress.in/best-white-label-online-test-platform/) · [Graphy, pricing](https://graphy.com/pricing/) · [Cloudflare, wildcard DNS](https://developers.cloudflare.com/dns/manage-dns-records/reference/wildcard-dns-records/) and [free certificates](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/) · [Amazon SES, bounce and complaint limits](https://docs.aws.amazon.com/ses/latest/DeveloperGuide/faqs-enforcement.html), [tenants](https://docs.aws.amazon.com/ses/latest/dg/tenants.html) and [prices](https://aws.amazon.com/ses/pricing/) · [NEET's pattern](https://www.aakash.ac.in/neet-exam-pattern) · [The IT Rules as amended in 2026](https://www.legal500.com/intelligence/india/media-telecoms-it-entertainment/meity-notifies-the-it-amendment-rules-2026).

Not confirmed at a primary source: the IT Rules' text (read through a law firm's note); the IT Rules' 24-hour acknowledgement (read through a search summary).
