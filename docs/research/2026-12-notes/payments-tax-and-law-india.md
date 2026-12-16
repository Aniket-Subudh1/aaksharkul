# Payments, tax and law for the marketplace (India first)

Researched 16 Dec 2026. Research notes, not legal or tax advice; a chartered accountant must confirm the items listed in section 9 before the first paid sale.

**Headline:** Razorpay Route auto-split, the first candidate, is closed to a new platform. RBI lets a payment aggregator pay a third party on a merchant's direction only when that merchant has turnover above Rs 40 lakh (or exports above Rs 5 lakh). Razorpay applies this to "your business" and cut off Route for non-qualifying accounts on 1 Jan 2026. Launch needs option (b) or (c) in section 8.

"Secondary" means the statute or notification itself was not read. "Inference" means the point is reasoned from the cited findings and has no source of its own.

## 1. Split-payment products and gateway fees

- **Razorpay Route eligibility:** platform turnover above Rs 40 lakh domestic or Rs 5 lakh export in FY26 or FY25, plus confirmation that the linked account directly provides the service. A turnover self-declaration is accepted without GST returns, and "no business category has been exempted". Below the threshold, Razorpay suggests settling to your own account and paying out via RazorpayX. [Route FAQ](https://razorpay.com/docs/payments/route/faqs.md), read 16 Dec 2026.
- **Route mechanics:** linked accounts need name, email and a bank account or UPI ID, with penny-test verification. Settlement to linked accounts takes 2 working days; UPI-ID transfers are capped at Rs 1 lakh. Reversals are INR only, and a refund can reverse its transfers by API. [Linked accounts](https://razorpay.com/docs/payments/route/linked-account.md), [FAQ](https://razorpay.com/docs/payments/route/faqs.md), read 16 Dec 2026.
- **Razorpay fees:** 2% platform fee on domestic cards, UPI, net banking, wallets and EMI; 2.15% on corporate cards; up to 3% international; 18% GST on fees; no setup or annual fee. Route adds 0.25% of the transferred amount; Subscriptions add 0.9%. Standard settlement is T+2. [Pricing](https://razorpay.com/pricing/), read 16 Dec 2026.
- **Cashfree Easy Split:** 0.2% per split on top of gateway charges, and up to 5 vendors per order. Vendors get one payout a day (standard, instant or on-demand), which can be deferred up to 45 days and paid to a UPI ID. Refunds debit vendors pro rata; disputed amounts are withheld from the platform, not the vendor. The page states no turnover rule. [Easy Split FAQ](https://www.cashfree.com/docs/payments/split/faq.md), read 16 Dec 2026.
- **PayU, Easebuzz, PhonePe:** all offer split settlement, with no public pricing. [PayU](https://docs.payu.in/docs/split-settlments), [Easebuzz](https://easebuzz.in/use-cases/marketplace/), [PhonePe](https://business.phonepe.com/split-settlements), read 16 Dec 2026. Nothing was found on Paytm.
- **Stripe:** invite-only in India since May 2024, including new connected accounts. "Separate charges and transfers" is unsupported, and destination charges work only when platform and connected account are both in India. [Invite-only](https://support.stripe.com/questions/stripe-accounts-are-invite-only-in-india), [marketplaces](https://support.stripe.com/questions/stripe-india-support-for-marketplaces), undated pages read 16 Dec 2026.
- **Merchant of record abroad:** Paddle and Lemon Squeezy charge about 5% + $0.50. Lemon Squeezy bank payouts to India run through Stripe. One blog reports Lemon Squeezy closing (no sign-ups from 16 Nov 2026, processing ends 31 Mar 2027); this is unverified. [Winvesta](https://www.winvesta.in/blog/businesses/lemon-squeezy-payouts-india-paypal-bank-fees), [Beancount, 22 Nov 2026](https://beancount.io/blog/2026/11/22/paddle-vs-lemon-squeezy-vs-gumroad-merchant-of-record-guide.md), both secondary.

## 2. RBI rules

- **Payment Aggregator Directions** (issued 15 Sep 2025, page "updated as on November 11, 2026"), [RBI](https://rbi.org.in/Scripts/BS_ViewMasterDirections.aspx?Id=12896):
  - A non-bank needs RBI authorisation, with net worth of Rs 15 crore at application and Rs 25 crore by the third year (para 6(a)).
  - "A PA business shall not carry out marketplace business" (para 10(b)).
  - A marketplace must not accept payments for a seller not onboarded on its platform (para 13(f)).
  - Merchant funds sit in an escrow account at a scheduled commercial bank (para 16(a)).
  - Table 1, debit (iv) is the Rs 40 lakh third-party payout rule; the third party must be the payee that "interfaces with the payer".
  - Settlement timing is "as per the agreement"; the text read has no fixed T+1.
  - Refunds go to the original payment method (para 10(f)).
  - Merchants may not store card credentials (Annexure 1, para 2.1).
- **E-mandate Framework, 2026** (21 Apr 2026, effective immediately, replaces eight circulars from 2019 to 2024), [RBI](https://www.rbi.org.in/Scripts/FS_Notification.aspx?Id=13374):
  - It covers cards, wallets and UPI, with extra authentication at registration.
  - Recurring debits up to Rs 15,000 need no further authentication. The Rs 1 lakh limit covers only insurance, mutual funds and credit-card bills, so education stays at Rs 15,000.
  - The issuer sends a notice 24 hours before each debit; the customer can withdraw at any time and pays no charge.
- **Inference:** holding learners' money for teachers in the platform's own account is aggregation without a licence. The clean routes are a licensed aggregator's split product, or the platform being the seller.

## 3. GST

- **Rate and exemption:** commercial online courses and coaching are taxed at 18%. The entry 66 exemption (Notification 12/2017-Central Tax (Rate), 28 Jun 2017) covers only an "educational institution" giving legally recognised qualifications; private coaching is outside it. [GST Council flyer](https://www.gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/GST_Education_Services.pdf). The 18% rate reportedly survived the 22 Sep 2025 rate changes ([Busy](https://busy.in/gst-rates/online-education/), secondary).
- **The platform is an e-commerce operator** (section 2(45)) and must register whatever its turnover (section 24(x)). [GST Council TCS FAQ, 30 Nov 2018](https://www.gstcouncil.gov.in/sites/default/files/2024-02/faqs_tcs.pdf), Q2 and Q5.
- **TCS under section 52:** applies where the operator collects the consideration. The rate is 0.5% of net taxable value from 10 Jul 2024, down from 1% (Notification 15/2024-Central Tax; [Mondaq](https://www.mondaq.com/india/sales-taxes-vat-gst/1516974/reduction-in-rate-of-gst-collected-by-the-e-commerce-operators), secondary). Same FAQ:
  - No TCS on exempt supplies (Q14).
  - Deposit and GSTR-8 by the 10th of the next month, plus annual GSTR-9B (Q22, Q25).
  - TCS registration is needed in each State or Union Territory where suppliers are located (Q8).
- **Seller registration relief:** service suppliers selling through an operator are exempt from compulsory registration up to Rs 20 lakh aggregate turnover (Rs 10 lakh in special category States) under Notification 65/2017-Central Tax, 15 Nov 2017. The operator collects no TCS on them (FAQ Q6, Q7; [notification](https://gstcouncil.gov.in/node/3992)).
- **Commission:** the platform's commission is taxed at 18% under the general services rate; an unregistered teacher cannot claim credit for it (inference; no source fetched).
- **Learners abroad:** section 13 of the IGST Act puts the place of supply at the recipient's location. The "minimal human intervention" test was removed from the OIDAR definition on 1 Oct 2023, so online education may now fall within it. [India Briefing](https://www.india-briefing.com/news/indias-oidar-taxation-shift-key-changes-effective-october-1-2023-29757.html), secondary. No source was found on how a recorded course is classified or zero-rated.

## 4. Income tax

- **Rate:** section 194-O was cut from 1% to 0.1% on 1 Oct 2024 (Finance (No. 2) Act 2024). [Income Tax Department](https://incometaxindia.gov.in/w/section-194-o-6).
- **New numbering:** from 1 Apr 2026 it is section 393(1), Table Sl. No. 8(v) of the Income-tax Act 2025, still 0.1% of gross. Resident individuals and HUFs are exempt up to Rs 5 lakh a year if they give PAN or Aadhaar; deduction is at credit or payment, whichever is earlier. [TDSMAN, Nov 2026](https://blog.tdsman.com/2026/11/tds-on-e-commerce-transactions-section-3931-194o/), secondary.
- **No PAN:** 5% under old section 206AA. [Income Tax Department](https://www.incometaxindia.gov.in/w/higher-deduction-of-tax-at-source-in-certain-cases-section-206aa-and-section-206ab-). The 2025 Act equivalent could not be verified.
- **Forms from 1 Apr 2026:** Form 140 replaces 26Q and Form 131 replaces 16A. [Income Tax Department](https://www.incometaxindia.gov.in/documents/d/guest/fn-140).
- **Udemy:** its [India withholding FAQ](https://support.udemy.com/hc/en-us/articles/26659221900695-India-Instructor-Withholding-Tax-Frequently-Asked-Questions) returned 403 on 16 Dec 2026. Instructor forum posts report 1% TDS credited by Udemy Inc under an Indian TAN, which predates the cut. [Udemy community](https://community.udemy.com/en/discussion/134149/udmey-inc-crediting-1-tds-to-indian-instructors), anecdotal.

## 5. Consumer law

Consumer Protection (E-Commerce) Rules, notified 23 Jul 2020 ([PRS](https://prsindia.org/billtrack/prs-products/rules-and-regulations-review-3851)); duties as summarised by [LiveLaw](https://www.livelaw.in/columns/consumer-protection-in-the-online-marketplace-an-analysis-of-consumer-protection-e-commerce-rules-2020-161516) (secondary).

- **Every entity (rule 4):** display legal name, address and grievance officer; acknowledge complaints in 48 hours and resolve in one month; record only explicit consent; charge no cancellation fee unless it bears one itself.
- **Marketplace (rule 5):** take a seller undertaking; display seller name, address, customer-care number and rating; disclose refund and cancellation terms, payment modes, chargeback options and ranking parameters.
- **Seller (rule 6):** have a written contract with the platform, its own grievance officer, and refund when the service is not as described.
- **Chargebacks:** the customer's rights remain unaffected (aggregator directions, para 18(h), [RBI](https://rbi.org.in/Scripts/BS_ViewMasterDirections.aspx?Id=12896)). On Cashfree the platform carries the disputed amount ([Easy Split FAQ](https://www.cashfree.com/docs/payments/split/faq.md)).

## 6. Data protection

- **Dates:** the DPDP Rules 2025 were notified 13 Nov 2025. The Board and definitions started that day, consent-manager registration on 13 Nov 2026, and the substantive duties (notice, consent, security, children's data, rights) start 13 May 2027. [AZB, 19 Nov 2025](https://www.azbpartners.com/bank/update-indias-digital-personal-data-protection-framework-comes-into-effect/).
- **Duties:** itemised notice; encryption and access controls; a detailed breach report to the Board within 72 hours, alongside CERT-In's 6-hour rule; logs kept for one year (same source).
- **Children:** verifiable parental consent, including checking that the parent is an adult. Section 9(3) bans tracking, behavioural monitoring and targeted advertising directed at children, with a penalty up to Rs 200 crore. Educational institutions have a limited exemption for educational and safety purposes. [Section 9](https://dpdpa.com/dpdpa2023/chapter-2/section9.html), [Taxmann](https://www.taxmann.com/post/blog/childrens-data-verifiable-parental-consent-dpdp).
- **Inference:** by 13 May 2027 the platform needs an age gate, a parent-consent flow and no ad trackers on minors' accounts. A commercial marketplace probably cannot rely on the institution exemption; a university workspace might.

## 7. Competitor charges and unit economics

| Platform | Charge to teacher | Source |
|---|---|---|
| Udemy | Teacher keeps 37% of marketplace sales, 97% via own link | [Supatutor, 2026](https://supatutor.in/resources/guides/udemy-for-instructors-review/), secondary |
| Graphy (India) | Rs 24,999 a year plus 10% or Rs 10 per sale | [Edmingle](https://www.edmingle.com/blog/graphy-vs-classplus/), secondary |
| Classplus | From Rs 19,999 a year; fees undisclosed | Same |
| Exly | Free plan 10%; $59 a month 5%; higher plans 0% | [Exly blog, 2025](https://exlyapp.com/blog/?p=5400) |
| TagMango | Free plan about 10%, falling to 5% and 0% | [TagMango](https://tagmango.com/graphy-alternative) |
| Teachable | Starter $39 a month plus 7.5%; 0% above | [Learning Revolution, 2026](https://www.learningrevolution.net/teachable-pricing/) |
| Thinkific | 0% on paid plans, plus processing (one source says 5/2/1%) | [Rework](https://resources.rework.com/tools/lms-training/thinkific-vs-teachable) |

Worked arithmetic for option (a), computed for these notes and not taken from a source: 10% commission is illustrative and taken on the ex-GST value; Razorpay rates from section 1; GST-inclusive price; TDS on gross.

| Rs | 499, unregistered teacher | 499, registered | 4,999, unregistered | 4,999, registered |
|---|---|---|---|---|
| GST inside price | 0 | 76.12 | 0 | 762.56 |
| Gateway 2% (plus 18% GST) | 9.98 | 9.98 | 99.98 | 99.98 |
| Commission 10% | 49.90 | 42.29 | 499.90 | 423.64 |
| GST on commission | 8.98 | 7.61 | 89.98 | 76.26 |
| TCS 0.5% | 0 | 2.11 | 0 | 21.18 |
| TDS 0.1% (nil under Rs 5 lakh with PAN) | 0.50 | 0.50 | 5.00 | 5.00 |
| Transfer to teacher | 439.62 | 446.49 | 4,404.12 | 4,472.92 |
| Route fee 0.25% | 1.10 | 1.12 | 11.01 | 11.18 |
| Platform keeps | 38.82 | 31.19 | 388.91 | 312.48 |
| Teacher earns after own GST | 440.12 | 380.59 | 4,409.12 | 3,812.80 |

Gateway plus Route cost about 2.2% of the price, so a 5% commission leaves under 3%. Udemy's 37% on Rs 499 is at most Rs 185 to the teacher.

## 8. Options and compliance load

- **(a) Split, teacher as seller.**
  - Lightest tax on small teachers: no GST under Rs 20 lakh and 0.1% TDS.
  - Platform load: GST registration, possibly per State; monthly GSTR-8; quarterly Form 140 and Form 131 certificates; PAN capture; marketplace duties under rule 5.
  - Blocked until turnover exceeds Rs 40 lakh.
- **(b) Platform as merchant of record.**
  - Open from day one; teachers are paid as vendors from the platform's own funds.
  - The platform charges 18% GST on every sale, even for unregistered teachers, so Rs 76 of a Rs 499 sale goes to tax.
  - A university's exemption is likely lost if the platform resells its course.
  - No TCS or 194-O, but payouts attract TDS on fees or royalty at the far higher professional/royalty rate (rate not sourced).
  - The platform carries all refund and chargeback liability.
- **(c) Teacher's own gateway, platform bills a fee.**
  - The platform never touches learner money, so no section 52 TCS; an institution's exemption and invoicing stay intact.
  - Every teacher must pass gateway KYC, which is heavy for non-technical individuals, and there is no automatic split.
  - It suits institutes and universities.
- **Inferred sequence:** (c) for institutions and (b) for solo teachers at launch, moving to (a) once turnover passes Rs 40 lakh.

## 9. What a chartered accountant must confirm

- Whether the Rs 40 lakh test applies at every aggregator, and whether a self-declared projection is accepted.
- Whether per-State TCS registration is still required (the FAQ is from 2018).
- Who issues the learner's invoice under option (a).
- Whether TDS is computed on the GST-inclusive amount.
- Whether 194-O/393 still applies when learners pay the teacher directly under option (c).
- The no-PAN rate under the 2025 Act.
- Whether reverse charge on copyright licences applies to course content under option (b).
- Export and OIDAR treatment for learners abroad.
- Which university courses meet entry 66.

## 10. Conflicts and gaps

- **UPI fee:** Razorpay's page shows a 2% platform fee and also "zero MDR".
- **Settlement:** the 2025 directions leave timing to the agreement; older T+1 rules may be superseded. What the 11 Nov 2026 update changed could not be seen (it cites a 15 Jun 2026 net-worth circular).
- **TDS return form:** the TDSMAN article still says 26Q; the Department says Form 140.
- **DPDP:** one search summary put the children's rules in force from Nov 2025; AZB and SCC say 13 May 2027.
- **Competitor pricing:** all from third-party blogs. Udemy's own pages returned 403, so the 37%/97% split, its subscription share and its refund policy are unverified against Udemy itself.
- **Not found or not researched:** Paytm split; PayPal India fees; PayU, Easebuzz and PhonePe pricing; card tokenisation rules; typical Indian course refund policies; the fate of the 2021 draft e-commerce amendments.
- **Unreadable primary pages:** ClearTax (410), the CBIC portal (certificate error) and the Notification 65/2017 PDF. Its content is taken from the GST Council FAQ.
