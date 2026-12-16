# Video, live classes and hosting: cost notes (India first)

Researched 16 Dec 2026. Prices are USD unless marked and must be re-checked on the vendors' pages before a purchase; bitrates and scaling factors marked as assumptions are assumptions.

How to read these notes:

- Every source was fetched on 16 Dec 2026. A page's own date is given where the page states one.
- "3P" marks a third-party page (a blog, a comparison site, a competitor), not the vendor's own price list.
- "Inference" marks a conclusion drawn from the cited findings. It has no source of its own.
- Currency conversion uses ₹90 = $1. This rate is an assumption and was not fetched.
- The existing system these notes are written against: a Next.js standalone server (measured at about 165 signed-in pages a second per process, and 300 requests a second at p95 36 ms on a laptop with four processes), MongoDB, Redis with BullMQ, recorded lectures as MP4 on Cloudflare R2 with a worker-made 480p copy played by browser range requests, and live classes on self-hosted LiveKit.

## 1. Recorded video

### Takeaway

Cloudflare R2 with free egress is about 7 to 280 times cheaper per learner than any managed video service priced here. The one thing the current setup lacks is adaptive bitrate, which the existing worker can add.

### Cited findings

**Object storage (current approach)**

- Cloudflare R2 standard storage is $0.015 per GB-month. It rises to $0.0185 on 1 Jan 2027 for new pay-as-you-go subscriptions and on 15 Mar 2027 for existing ones. Contract customers keep their rate until renewal. https://developers.cloudflare.com/r2/pricing/
- R2 Class A operations (writes, lists) are $4.50 per million. Class B operations (reads) are $0.36 per million. Egress is free. https://developers.cloudflare.com/r2/pricing/
- The R2 free tier is 10 GB of storage, 1 million Class A and 10 million Class B operations a month. https://developers.cloudflare.com/r2/pricing/
- R2 Infrequent Access storage is $0.01 per GB-month, with a $0.01 per GB retrieval fee and dearer operations ($9.00 and $0.90 per million). https://developers.cloudflare.com/r2/pricing/

**Managed video services**

- Cloudflare Stream: $5 per 1,000 minutes stored (prepaid) and $1 per 1,000 minutes delivered. Encoding and ingress are free. Storage is billed on duration, not file size. Billing for WebRTC delivery began on 15 Oct 2026. Page modified 27 Oct 2026. https://developers.cloudflare.com/stream/pricing/
- Bunny Stream: storage from $0.01 per GB, delivery from $0.005 per GB, encoding free, $1 monthly minimum. https://bunny.net/pricing/stream/
- Bunny CDN standard network (119 PoPs): $0.01 per GB in Europe and North America, $0.03 in Asia and Oceania, $0.045 in South America, $0.06 in the Middle East and Africa. https://bunny.net/pricing/cdn/
- Bunny CDN volume network (10 PoPs): $0.005 per GB for the first 500 TB, $0.004 to 1 PB, $0.002 to 2 PB. The page does not list the PoP locations, so an India PoP on the volume network is not confirmed. https://bunny.net/pricing/cdn/
- Mux: 1080p delivery is $0.001 per minute after 100,000 free minutes a month. Storage is $0.003 per minute per month. Basic on-demand encoding is free. Live encoding is $0.03125 per minute. Rates for 720p are lower but not listed. https://www.mux.com/pricing
- Amazon CloudFront flat-rate plans, per distribution: Free ($0, 1M requests, 100 GB), Pro ($15, 10M requests, 50 TB), Business ($200, 125M requests, 50 TB), Premium ($1,000, 500M requests, 50 TB). Transfer between CloudFront and AWS origins is waived on these plans. What happens over the limit was not retrieved. https://aws.amazon.com/cloudfront/pricing/
- Gumlet: Creator $6, Growth $19 and Business $99 a month on annual billing ($149 month to month). Business includes 15,000 storage minutes and a ceiling of 1 million views a month. No per-minute rate is published. Article dated 30 May 2026. https://www.gumlet.com/learn/video-drm-cost/
- VdoCipher (India): the official page showed no plan figures. It confirms prepaid bundles that last one year or until the bandwidth is used, and a free trial of 5 GB, 4 videos and 30 days. https://www.vdocipher.com/site/pricing
- VdoCipher entry price, 3P and conflicting: $149 a year (https://www.softwareadvice.com/digital-rights-management/vdocipher-profile/) against $129 as of May 2026 (https://www.xpay.sh/saas-pricing/vdocipher/).

**What Indian learners pay for data**

- TRAI, Jul–Sep 2026 quarter: the average mobile data subscriber used 29.38 GB a month, and operators earned ₹6.95 per GB. 3P report of TRAI data, found in one source only; the URL attribution comes from search results and should be confirmed. https://telecomtalk.info/indias-mobile-data-use-rose-telco-trai/1014607/
- TRAI, financial year 2025–26: 25.51 GB a month per subscriber, and ₹8.02 per GB (down from ₹8.97). 3P report. https://telecomtalk.info/revenue-per-gb-data-drops-fy26-trai/1012551/
- Many Indian prepaid plans carry a daily cap of 1.5 GB to 3 GB (3P). https://indiaphoneplans.com/blog/data-saving-tips-india

**Data used per hour of video (YouTube, 3P, sources conflict)**

| Resolution | Reported range | Sources |
|---|---|---|
| 240p | 80 to 162 MB | https://cellphoneplans.androidauthority.com/CellPhones/Guides/How-Much-Data-Does-YouTube-Use , https://www.recharge.com/blog/en-au/au/how-much-data-does-youtube-use-2026-au-guide , https://www.circles.life/sg/blog/phone-guide-steps-to-reduce-youtube-data-usage/ |
| 360p | 264 to 300 MB | https://www.circles.life/sg/blog/phone-guide-steps-to-reduce-youtube-data-usage/ , https://www.recharge.com/blog/en-gb?p=44600 |
| 480p | 350 to 600 MB | https://indiaphoneplans.com/blog/data-saving-tips-india , https://www.circles.life/sg/blog/phone-guide-steps-to-reduce-youtube-data-usage/ , https://www.recharge.com/blog/en-au/au/how-much-data-does-youtube-use-2026-au-guide |
| 720p | 0.87 to 1.5 GB, with one outlier near 2 GB | https://www.circles.life/sg/blog/phone-guide-steps-to-reduce-youtube-data-usage/ , https://www.recharge.com/blog/en-gb?p=44600 , https://engadget.com/2260677/what-uses-most-data-smartphone |

- Jio's help page gives up to 0.3 GB an hour at low quality and up to 3 GB an hour at HD. https://jio.com/help/helpful-tips/mobile/data-consumption-for-video-for-differ

### Arithmetic

**Data per hour for lecture video.** GB per hour = kbps × 3,600 ÷ 8 ÷ 1,000,000 = kbps × 0.00045. The bitrates are assumptions for slide-and-talking-head content, which compresses better than the general YouTube figures above. They include audio.

| Rendition | Assumed bitrate | Data per hour | Learner's data cost at ₹6.95 per GB |
|---|---|---|---|
| 240p | 250 kbps | 0.11 GB | ₹0.8 |
| 360p | 450 kbps | 0.20 GB | ₹1.4 |
| 480p | 670 kbps | 0.30 GB | ₹2.1 |
| 720p | 1,400 kbps | 0.63 GB | ₹4.4 |

**Delivery cost per learner per month.** Assumption: 6 hours watched at 480p, which is 6 × 0.30 = 1.8 GB and 360 minutes. For R2 the only charge is read operations; the assumption is HLS with 6-second segments, so 600 segment reads plus about 20 playlist reads an hour, 620 in all.

| Service | Arithmetic | Cost per learner-month |
|---|---|---|
| R2 | 6 h × 620 reads × $0.36 per million | $0.0013 |
| Bunny volume network | 1.8 GB × $0.005 | $0.009 |
| Bunny standard network, Asia | 1.8 GB × $0.03 | $0.054 |
| AWS Mumbai egress (rate unverified, see gaps) | 1.8 GB × $0.109 | $0.196 |
| Cloudflare Stream, or Mux at 1080p | 360 min × $0.001 | $0.36 |

Ratios: $0.009 ÷ $0.0013 is about 7; $0.36 ÷ $0.0013 is about 280.

### Inferences

- Keep recorded video on R2. No managed service comes within a factor of seven on delivery, and storage is also cheaper (see the cost model: 60,000 hours cost about $1,665 a month on R2 against $18,000 on Stream).
- Progressive MP4 has no adaptive bitrate: a learner on a weak connection either buffers or is stuck on whichever copy was chosen. Packaging an HLS ladder (240p to 720p) with ffmpeg in the existing worker fixes this without a new vendor.
- HLS multiplies read operations (hundreds an hour against a handful of range requests for MP4), but at $0.36 per million they remain about a tenth of a cent per learner per month.
- Infrequent Access storage suits originals that are kept only for re-encoding, not renditions that are played.

## 2. Anti-piracy

### Takeaway

Multi-DRM costs about $100 a month as an add-on, but on desktop web it stops downloading, not screen recording. A web-only product can deter and trace leaks; it cannot prevent capture.

### Cited findings

**DRM prices, as collected by Gumlet in May 2026.** Gumlet is a vendor with a commercial interest; article dated 30 May 2026. https://www.gumlet.com/learn/video-drm-cost/

| Vendor and product | Base fee | Per licence or user | Counted as |
|---|---|---|---|
| Gumlet DRM add-on | $99 a month | $0 | Flat on any paid plan |
| Mux DRM add-on | $100 a month | $0.003 per licence, volume discounts | Licences issued |
| Bunny MediaCage Enterprise | $99 a month | $0.005 to 20K, $0.004 to 100K, $0.003 to 500K | Each unique HD playback per device; SD not billed |
| EZDRM Universal DRM | $199.99 a month | Overage on request | Licences or unique users |
| EZDRM Universal Complete | $299.99 a month | Overage on request | Licences or unique users |
| DoveRunner Standard (formerly PallyCon) | $299 for the first 1,000 monthly users | $0.06 per user to 10,000, $0.04 to 20,000 | Monthly active users |
| castLabs DRMtoday Starter | $299 a month | Overage on request | Not stated |
| BuyDRM, Axinom | Not published | Not published | — |

- The same article puts self-built DRM at $10,000 to $50,000 to set up and $500 to $2,000 a month to run, and notes that FairPlay certificates need the Apple Developer Program at $99 a year. https://www.gumlet.com/learn/video-drm-cost/
- Conflict on DoveRunner: another 3P page lists the Standard tier at $499 for a per-licence plan with 20,000 licences included (falling from $0.005 to $0.001 per licence above 3 million) or $299 for a per-user plan. https://www.forasoft.com/learn/video-streaming/articles-streaming/multi-drm-cost-calculator
- The same 3P page gives EZDRM set-up fees of $99.99 and $199.99. EZDRM's own page lists no prices. https://www.ezdrm.com/service-pricing
- Bunny's documentation confirms a $99 monthly base fee plus tiered licence fees, says Enterprise DRM must be activated through sales, and says FairPlay needs a deployment package requested from Apple. https://docs.bunny.net/stream/drm
- Bunny's documentation on the limit of capture blocking: "Screen Grab Protection is not available on Widevine clients with L3 level of security." https://docs.bunny.net/stream/drm
- Bunny Stream's pricing page says the player, transcoding and "all security features" are free; it does not name MediaCage there. https://bunny.net/pricing/stream/

**The Indian piracy pattern**

- Telegram is described as the main channel for pirated test-prep content in India. https://archive.factordaily.com/telegram-turns-go-to-platform-for-test-prep-in-india-but-has-a-piracy-problem/
- One study found more than 5,000 course-piracy groups on Telegram and claimed losses of about ₹2,000 crore. Single source, not independently verified. https://www.storyboard18.com/digital/indias-e-learning-sector-loses-rs-2000-crore-to-piracy-report-50275.htm
- A DRM vendor's customer stories describe the usual attack as paid lessons being downloaded or screen-recorded and reshared on Telegram and WhatsApp. Vendor source. https://www.vdocipher.com/customer-stories/edtech/
- No public source was found that describes what Classplus, Graphy, Physics Wallah or Unacademy use for DRM, watermarking or capture blocking.

### Inferences (engineering judgement; none of these points was sourced in this research)

- Desktop Chrome plays Widevine at the software level (L3). By Bunny's own statement above, capture blocking does not apply there, so DRM on desktop web stops file downloaders and link sharing but not a screen recorder.
- HLS AES-128 encryption hands the key to the browser. It defeats casual download extensions and nothing more.
- The deterrents that cost nothing and catch most leaks on web:
  - short-lived signed URLs for playlists and segments;
  - HLS in place of a single downloadable MP4;
  - a moving on-screen watermark with the learner's name and phone number, so a leaked recording identifies its source;
  - a limit on concurrent sessions per account.
- Real capture blocking needs native apps: Android's FLAG_SECURE with hardware Widevine (L1), and FairPlay on iOS. A web-only product cannot offer it.
- If DRM is added later, a flat add-on ($99 to $100 a month) is cheaper than a per-user plan once there are more than a few thousand learners: DoveRunner at $0.06 a user is $600 for 10,000 users.

## 3. Live classes

### Takeaway

Self-hosted LiveKit on servers with included bandwidth costs under one cent per viewer-hour. HLS segments served from R2 cost under a tenth of a cent, in exchange for several seconds of delay. Every managed option is 5 to 300 times dearer.

### Cited findings

**LiveKit's own benchmark** (16-core c2-standard-16 on Google Cloud, 720p with simulcast). https://docs.livekit.io/home/self-hosting/benchmark/

| Scenario | Publishers | Subscribers | Traffic in / out | CPU |
|---|---|---|---|---|
| Audio-only large room | 10 | 3,000 | 7.3 kBps / 23 MBps | 80% |
| Large video meeting | 150 | 150 | 50 MBps / 93 MBps | 85% |
| Livestream, one publisher | 1 | 3,000 | 233 kBps / 531 MBps | 92% |

- Only the 16-core result is published. The page does not state a video bitrate.

**LiveKit Cloud.** https://livekit.com/pricing

| Plan | Monthly fee | WebRTC minutes included, then overage | Downstream data included, then overage | Concurrent connections | Video transcode overage |
|---|---|---|---|---|---|
| Build | $0 | 5,000 | 50 GB | 100 | — |
| Ship | from $50 | 150,000, then $0.0005 a minute | 250 GB, then $0.12 per GB | 1,000 | $0.02 a minute |
| Scale | from $500 | 1.5 million, then $0.0004 a minute | 3 TB, then $0.10 per GB | 5,000 | $0.015 a minute |

- The page lists no separate HLS egress price; transcode and track egress ($0.001 a minute after the included pool) are the only egress rates shown. https://livekit.com/pricing

**Other managed services**

- 100ms: conferencing $0.004 per participant-minute; live streaming $0.0012 per viewer-minute; recording $0.0135 and encoding $0.04 a minute; 10,000 free minutes a month each for conferencing and streaming. https://www.100ms.live/pricing
- Agora, per 1,000 minutes: HD video $3.99 for hosts and interactive audience, $1.99 for broadcast audience; audio $0.99 and $0.59; Full HD $8.99 and $4.59. The free package is 10,000 minutes a month. Video is billed on the combined resolution of all streams a user subscribes to. https://docs.agora.io/en/realtime-media/video/reference/pricing
- Zoom Video SDK: pay as you go, 10,000 minutes included a month, then $0.0035 a minute. https://explore.zoom.us/docs/en-us/video-sdk-rates.html
- Twilio Video: $0.004 per participant-minute, stated as current in October 2026. https://www.twilio.com/en-us/video/pricing
- Cloudflare RealtimeKit: $0.002 per minute for audio and video participants. https://developers.cloudflare.com/realtime/realtimekit/pricing/
- Cloudflare Stream Live: delivery is billed at the same $1 per 1,000 minutes; a broadcast with no viewers costs nothing to deliver; recordings count as stored minutes. https://developers.cloudflare.com/stream/pricing/

**WebRTC against HLS for large classes**

- Latency: plain HLS is usually put at 10 to 30 seconds (LiveKit's own page says up to 60), low-latency HLS at about 3 to 7 seconds, WebRTC under a second. Sources differ. https://livekit.com/blog/webrtc-vs-hls-livestreaming
- A vendor blog argues that above 100,000 concurrent viewers a WebRTC SFU costs 5 to 15 times more per viewer-hour than CDN-delivered low-latency HLS, and suggests low-latency HLS under 10,000 viewers and cascaded SFU plus HLS from 10,000 to 100,000 (3P). https://www.forasoft.com/blog/article/scale-video-streaming-to-1-million-viewers
- The common edtech pattern, as a vendor describes it: the tutor publishes over WebRTC, the feed is re-streamed as HLS, students watch HLS by default and move to WebRTC when brought on stage. https://100ms.live/blog/live-classroom-webrtc-hls

**How the large Indian platforms scale**

- Physics Wallah: a consultancy case study describes re-working its AWS architecture for up to 100,000 concurrent users in live classes. https://opstree.com/case-study/eliminating-downtime-and-enabling-100k-concurrent-users-for-physicswallah/
- A press article claims 60,000 to 100,000 students per class and over 200,000 concurrent live users. Press figure, not an engineering measurement. https://timestech.in/physics-wallah-hosts-bharats-largest-virtual-classrooms-catering-60k-100k-students-per-class/
- No public engineering source was found for the protocol stack of Physics Wallah or Unacademy.

### Arithmetic

**Bandwidth per subscriber, from the benchmark.** Reading "MBps" as megabytes a second: 531 ÷ 3,000 = 0.177 MB/s = 1.4 Mbit/s per subscriber at 720p. Per hour: 0.177 × 3,600 = 637 MB, so 0.64 GB per subscriber-hour. At 360p the assumption is 450 kbps, so 0.20 GB an hour.

**Subscribers per node (assumption: linear scaling, not benchmarked).** 3,000 subscribers on 16 cores at 92% CPU is about 190 per core at saturation. Derated to 60% CPU, that is about 120 per core.

| Node size | One-to-many subscribers at 720p (derated) |
|---|---|
| 4 vCPU | about 500 |
| 8 vCPU | about 1,000 |
| 16 vCPU | about 2,000 |

**Cost per viewer-hour.** The self-hosted rows use a DigitalOcean CPU-Optimized 8 vCPU node at $168 a month holding 1,000 subscribers; if it is busy 100 hours a month that is 100,000 viewer-hours, so $0.0017 of compute each. Bandwidth beyond the included allowance is priced at $0.01 per GB (3P figure, see hosting). The HLS row assumes 4-second segments: 900 segment reads and 900 playlist reads an hour.

| Option | Arithmetic | $ per viewer-hour |
|---|---|---|
| HLS segments from R2 | 1,800 reads × $0.36 per million; egress free; plus one encoder per class | 0.00065 |
| Self-hosted LiveKit, 360p | 0.20 GB × $0.01 + $0.0017 | about 0.004 |
| Self-hosted LiveKit, 720p | 0.64 GB × $0.01 + $0.0017 | about 0.008 |
| Self-hosted on AWS Mumbai, 720p | 0.64 GB × $0.109 (rate unverified) | about 0.07 |
| LiveKit Cloud Scale, 360p | 60 × $0.0004 + 0.20 GB × $0.10 | 0.044 |
| LiveKit Cloud Scale, 720p | 60 × $0.0004 + 0.64 GB × $0.10 | 0.088 |
| Cloudflare Stream Live | 60 × $0.001 | 0.06 |
| 100ms live streaming | 60 × $0.0012 | 0.072 |
| Agora broadcast audience, HD | 60 × $0.00199 | 0.119 |
| Zoom Video SDK | 60 × $0.0035 | 0.21 |
| 100ms or Twilio conferencing | 60 × $0.004 | 0.24 |

**Bandwidth is the constraint on a self-hosted node, not CPU.** 1,000 subscribers at 720p pull 1,000 × 0.64 = 640 GB an hour. A node's 6,000 GiB monthly allowance is used in about 9.4 hours of full-node streaming; after that every hour costs $6.40 at $0.01 per GB, or about $70 at the AWS Mumbai rate.

### Inferences

- Keep self-hosted LiveKit for interactive classes, on a provider that includes bandwidth. On a hyperscaler the egress alone makes it nearly as dear as a managed service.
- For a class above a few hundred viewers, send one composed stream through LiveKit Egress to HLS segments on R2. Viewers then cost read operations only. Students who need to speak can be promoted to WebRTC.
- Default the live video to 360p or 480p on mobile: it cuts both the platform's bandwidth and the learner's data use to a third of 720p.

## 4. Hosting

### Takeaway

Flat-priced servers with pooled bandwidth beat hyperscalers for this workload. Hetzner is no longer the obvious cheap choice after two 2026 increases, and it has no India location.

### Cited findings

**Hetzner**

- Hetzner announced on 23 Feb 2026 that prices would rise from 1 Apr 2026 for new and existing products, by about 30 to 35% and in some cases more. https://www.hetzner.com/pressroom/statement-price-adjustment
- A second adjustment took effect on 15 Jun 2026 for new orders and rescales; existing servers keep their price. Reported average increases: 158% in the US, 99% in Germany, just under 78% in Singapore. https://heise.de/-11333037
- Monthly prices before and after 15 Jun 2026, excluding VAT (3P table). https://northflank.com/blog/hetzner-cloud-server-price-increases

| Instance | Location | Old | New | Increase |
|---|---|---|---|---|
| CCX13 (dedicated vCPU) | Germany, Finland | €15.99 | €42.99 | 2.69× |
| CCX13 | Singapore | €27.49 | €53.99 | 1.96× |
| CCX33 | Germany, Finland | €62.49 | €138.49 | 2.22× |
| CPX32 (shared AMD) | Germany, Finland | €13.99 | €35.49 | 2.54× |
| CPX32 | Singapore | €32.49 | €48.99 | 1.51× |
| CX33 (shared) | Germany, Finland | €6.49 | €8.49 | 1.31× |
| CAX21 (Arm) | Germany, Finland | €7.99 | €10.49 | 1.31× |

- Singapore includes 0.5 to 5 TB of outbound traffic a month depending on plan; extra traffic is $8.49 per TB (third-party sites quote €7.40; the EU and US rate is about €1). https://www.hetzner.com/cloud-singapore/
- Hetzner's nearest location to India is Singapore.

**DigitalOcean (has a Bangalore data centre).** https://www.digitalocean.com/pricing/droplets

| Droplet | Basic | CPU-Optimized | Included transfer |
|---|---|---|---|
| 2 vCPU / 4 GiB | $24 | $42 | 4,000 GiB |
| 4 vCPU / 8 GiB | $48 | $84 | 5,000 GiB |
| 8 vCPU / 16 GiB | $96 | $168 | 6,000 GiB |

- General Purpose droplets: 2 vCPU / 8 GiB at $63, 4 vCPU / 16 GiB at $126, 8 vCPU / 32 GiB at $252, with the same transfer allowances. https://www.digitalocean.com/pricing/droplets
- The page does not state the overage rate or whether prices differ by region. Third-party roundups give $0.01 per GB, pooled across droplets. https://rackdog.com/blog/egress-fees-index

**Other providers**

- Oracle Cloud: the first 10 TB of internet egress a month is free, and Oracle says services are priced the same in all regions. https://www.oracle.com/cloud/networking/virtual-cloud-network/pricing/ — a third-party index gives the overage as $0.0085 per GB; the rate for India was not verified. https://rackdog.com/blog/egress-fees-index
- AWS Mumbai egress: conflicting. A third-party page says $0.09 per GB for the first 10 TB (https://itforsme.in/pricing/aws-s3-india); a question on AWS re:Post quotes $0.109 (https://repost.aws/questions/QUyCjdjPdER5GbkvF-cQRWJA/can-you-please-confirm-the-exact-data-transfer-out-cost-when-exporting-data-from-amazon-s3-to-an-aws-snowball-device-in-the-mumbai-ap-south-1-region). Neither is AWS's own table. AWS gives 100 GB of egress free a month.
- AWS Lightsail in Mumbai charges $0.13 per GB above the plan's allowance. https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-faq-data-transfer-allowance.html
- Vultr: third-party roundups give $0.01 per GB overage and a free pool of 2 TB per account (another says 3 TB). Vultr's own page could not be fetched. https://rackdog.com/blog/egress-fees-index
- E2E Networks (India): 4 vCPU / 32 GB / 100 GB NVMe at ₹5,629 a month excluding 18% GST. https://www.e2enetworks.com/pricing.md — a competitor's page lists E2E's 4 vCPU / 8 GB at ₹3,421.66 a month. https://cloudpe.com/compare/e2e-network-alternative/

**Database**

- MongoDB Atlas: dedicated M10 from $0.08 an hour ($56.94 a month); Flex from $0.011 an hour, capped at $30 a month, described as for development and testing. Not Mumbai-specific; the page says prices vary by region. Page updated 3 Jun 2026. https://www.mongodb.com/pricing
- A third-party page reports a new "Atlas Infinite" tier in public preview since 29 Sep 2026. Not verified. https://managed-db-pricing.pages.dev/db/mongodb-atlas/

**Serverless and edge**

- Cloudflare Workers: the free plan allows 100,000 requests a day with 10 ms of CPU each. The paid plan is $5 a month with 10 million requests and 30 million CPU-milliseconds, then $0.30 per million requests and $0.02 per million CPU-milliseconds. Requests for static assets are free and unlimited. There is no charge for bandwidth. https://developers.cloudflare.com/workers/platform/pricing/
- Cloudflare's CDN terms say paid services must be used "in order to serve video and other large files via the CDN" and name Stream and Images as examples. R2 was not named in the text retrieved. https://www.cloudflare.com/service-specific-terms-application-services/

### Arithmetic: VPS against Workers for the Next.js server

- Measured: one process renders about 165 signed-in pages a second, so about 6 ms of CPU a page (1 ÷ 165).
- Workers: one million pages cost $0.30 in requests plus 6 million CPU-ms × $0.02 per million = $0.12, so $0.42 per million pages. Assumption: CPU time on Workers matches the measurement.
- VPS: a $48 node (4 vCPU) at the measured 300 requests a second serves 300 × 2,592,000 seconds = 778 million pages a month flat out. At 30% average use that is 233 million pages, so $0.21 per million. At 5% average use it is 39 million pages, so $1.23 per million. Assumption: a droplet vCPU matches a laptop core.

### Inferences

- The two cost about the same per page. Stay on VPS: MongoDB's long-lived connections, BullMQ workers and the standalone server fit a long-running process, and the page cost is a small part of the bill either way.
- Serve static assets and any public, signed-out pages from a CDN so the VPS renders only signed-in pages.
- Run the data tier (MongoDB replica set, Redis) on flat-priced servers until the operational burden justifies a managed service; the managed rates above M10 were not retrieved, so the saving is not quantified here.

## 5. Notifications

### Takeaway

Email is almost free. SMS and WhatsApp are the only lines that scale with learners at a rate that matters, and one marketing WhatsApp message per learner would cost more than all the infrastructure combined.

### Cited findings

- WhatsApp Business in India, per delivered message: marketing ₹0.8631, utility ₹0.115, authentication ₹0.115 (₹2.4971 for businesses outside India). GST at 18% and the provider's fee are extra. Volume tiers apply to utility and authentication only. Meta can change rates up to four times a year. Several third-party sources agree; Meta's own page was not fetched. https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026 — official page: https://developers.facebook.com/docs/whatsapp/pricing
- MSG91 SMS in India (3P, sources differ): about ₹0.15 to ₹0.25 a message plus 18% GST, falling to about ₹0.13 at high volume. DLT registration of the sender and each template is mandatory. https://productgrowth.in/numbers/sms-otp-cost-india/ and https://www.messagecentral.com/en-in/blog/sms-otp-pricing-india
- Amazon SES: $0.10 per 1,000 emails on à-la-carte pricing, plus $0.12 per GB of attachments. https://aws.amazon.com/ses/pricing/
- Since 21 Jul 2026 new SES accounts start on a plan (Essentials, Pro, Enterprise). One third-party source puts Essentials at $0.16 per 1,000; not confirmed. https://aws.amazon.com/about-aws/whats-new/2026/07/amazon-ses-pricing-plans/
- Resend (3P): free for 3,000 emails a month with a limit of 100 a day; Pro is $20 for 50,000. https://costbench.com/compare/amazon-ses-vs-resend/

### Arithmetic

Assumption per learner per month: 4 emails, 1 SMS, 1 WhatsApp utility message. GST and provider fees excluded.

| Channel | Arithmetic | $ per learner-month |
|---|---|---|
| Email | 4 × $0.0001 | 0.0004 |
| SMS | ₹0.20 ÷ 90 | 0.0022 |
| WhatsApp utility | ₹0.115 ÷ 90 | 0.0013 |
| Total | | 0.0039 |

One marketing WhatsApp message per learner: ₹0.8631 ÷ 90 = $0.0096, so $9,590 a month at one million learners. The whole of the rest of the infrastructure at that size is $8,898 (see the cost model: $12,798 less $3,900 of notifications).

### Inferences

- Default every notice to email and in-app. Use WhatsApp utility messages only where delivery matters (fee reminders, class about to start).
- Prefer email or WhatsApp authentication (₹0.115) to SMS for one-time codes; SMS is the dearest of the three and needs DLT registration.
- Marketing messages should be billed to the workspace that sends them, never absorbed by the platform.

## 6. Cost model

### Assumptions

Per monthly active learner:

- **Recorded video:** 6 hours watched at 480p (1.8 GB, 360 minutes).
- **Live:** 20% of learners attend 4 hours each, so 0.8 viewer-hours per learner.
- **Peak live concurrency:** 4% of learners. Derivation: 0.8 viewer-hours spread over about 60 prime-time hours a month is 1.33% on average, times 3 for the peak.
- **Web:** 8 sessions of 15 dynamic requests, so 120 requests; the peak is 10 times the average.
- **Notifications:** 4 emails, 1 SMS, 1 WhatsApp utility message.

For the platform:

- **Catalogue:** 200, 10,000 and 60,000 hours of video at the three sizes, stored at 1.5 GB an hour (original plus renditions). That is 300 GB, 15 TB and 90 TB.
- **Prices:** R2 at the 2027 rate of $0.0185 per GB; servers at DigitalOcean list prices; live video at 360p.
- **Misc.** (backups, monitoring, load balancing) is an assumed figure, not a priced one.

### Monthly cost

| Line | 1,000 learners | 100,000 learners | 1,000,000 learners |
|---|---|---|---|
| Web | $48 | $96 | $288 |
| Worker | included in web | $84 | $504 |
| Database | $30 | $189 | $756 |
| Cache and queue | included in web | $48 | $96 |
| Storage | $5 | $278 | $1,665 |
| Video delivery | $0 | $134 | $1,339 |
| Live | $42 | $672 | $3,750 |
| Notifications | $4 | $390 | $3,900 |
| Misc. (assumed) | $5 | $100 | $500 |
| **Total** | **$134** | **$1,991** | **$12,798** |
| **Per learner per month** | **$0.13** | **$0.020** | **$0.013** |

### How each line was worked out

- **Web.**
  - 1,000: one Basic 4 vCPU droplet ($48) that also runs the worker and Redis.
  - 100,000: 12 million requests a month is 4.6 a second on average and 46 at peak; two $48 nodes, the second for redundancy.
  - 1,000,000: 120 million requests a month ÷ 2,592,000 seconds = 46 a second on average, 463 at peak; six $48 nodes give about 1,800 a second at the measured rate.
- **Worker** (transcoding and jobs). One CPU-Optimized 4 vCPU ($84) at 100,000; three CPU-Optimized 8 vCPU (3 × $168) at 1,000,000. Sizing is an assumption; transcode speed was not measured.
- **Database.** Atlas Flex ($30) at 1,000. A self-hosted three-node replica set after that: 3 × $63 (2 vCPU / 8 GiB) at 100,000 and 3 × $252 (8 vCPU / 32 GiB) at 1,000,000. Sizing is an assumption.
- **Cache and queue.** Self-hosted Redis or Valkey, primary and replica: 2 × $24 at 100,000 and 2 × $48 at 1,000,000.
- **Storage.** (300 − 10 free) GB × $0.0185 = $5; 15,000 GB × $0.0185 = $278; 90,000 GB × $0.0185 = $1,665.
- **Video delivery.** R2 read operations only: 6 h × 620 = 3,720 reads per learner. 3.7 million reads at 1,000 learners fall inside the free 10 million. 372 million × $0.36 per million = $134. 3,720 million × $0.36 per million = $1,339.
- **Live.**
  - 1,000: 40 viewers at peak; one CPU-Optimized 2 vCPU ($42).
  - 100,000: 4,000 at peak; four 8 vCPU nodes (4 × $168 = $672). Bandwidth is 80,000 viewer-hours × 0.20 GB = 16,000 GB, inside the 4 × 6,000 GiB included.
  - 1,000,000, hybrid (assumption: a quarter of viewer-hours are interactive and stay on WebRTC, the rest watch HLS):
    - 10 SFU nodes for 10,000 at peak: $1,680. Their 40,000 GB of traffic is inside the included 60,000 GiB.
    - 20 encoder nodes for 20 large classes at once, at $84: $1,680. Encoder sizing is unverified.
    - HLS reads: 600,000 viewer-hours × 1,800 × $0.36 per million = $389.
    - Total: $3,749, shown as $3,750.
  - 1,000,000, all WebRTC, for comparison: 40 nodes = $6,720 at 360p (160,000 GB, inside the included 240,000 GiB). At 720p traffic is 800,000 × 0.64 = 512,000 GB; less 257,700 GB included leaves 254,300 GB × $0.01 = $2,543, for a total of about $9,260.
- **Notifications.** $0.0039 per learner (section 5) × 1,000, 100,000 and 1,000,000.

### The same workload on managed services, at 1,000,000 learners

| Line | Arithmetic | Monthly cost |
|---|---|---|
| Cloudflare Stream delivery | 360 million minutes × $1 per 1,000 | $360,000 |
| Cloudflare Stream storage | 60,000 h × 60 = 3.6 million minutes × $5 per 1,000 | $18,000 |
| LiveKit Cloud (Scale rates, allowances ignored) | 800,000 viewer-hours × (60 × $0.0004 + 0.20 GB × $0.10) | $35,200 |
| Total for these three lines | | $413,200 |

That is about $0.41 per learner for video and live alone, about 32 times the whole self-run bill of $12,798.

### The four design choices that dominate the bill

1. **Zero-egress video storage.** R2 delivery costs $0.0013 per learner against $0.36 on Stream or Mux and about $0.20 at hyperscaler egress rates.
2. **How live video fans out.** HLS from R2 for large classes and the SFU only for interactive ones, on servers with included bandwidth. Never pay hyperscaler egress for live video.
3. **Which notification channel is the default.** Email and in-app for everything; WhatsApp utility sparingly; marketing messages billed to the workspace.
4. **Flat-priced servers for web and data,** with static shells on a CDN so the servers render only signed-in pages.

## 7. Reliability on a budget

This part was not researched to source level. The points below are inferences, apart from the R2 price already cited.

- A three-node MongoDB replica set spread across the provider's zones gives automatic failover; it is already in the cost model from 100,000 learners.
- Nightly database dumps to R2 cost storage only ($0.0185 per GB-month from 2027, section 1), with free egress when restoring.
- Two web nodes behind a load balancer from 100,000 learners onward, so one can be replaced without downtime.
- Cloudflare in front for CDN, WAF and DDoS protection. The price of the Pro plan was not fetched.
- Monitoring options and prices were not researched.

## Conflicts and gaps

**Conflicts between sources**

- AWS Mumbai egress: $0.09 per GB (third-party) against $0.109 (a re:Post question). Neither comes from AWS's own price table. CloudFront's pay-as-you-go rate for India was not found.
- DoveRunner: $299 for 1,000 monthly users (Gumlet) against $499 with 20,000 licences (Forasoft).
- VdoCipher entry price: $129 against $149 a year, both third-party; the official plan table could not be retrieved.
- Hetzner: sources disagree on whether 2026 had two or three rounds of increases. Its Singapore overage is quoted as $8.49 and as €7.40 per TB.
- YouTube data per hour differs by up to a factor of two between guides.
- Vultr's free bandwidth pool: 2 TB against 3 TB.
- Latency figures for HLS and low-latency HLS vary by source.

**Pages that could not be fetched**

- Oracle networking pricing (403), Vultr pricing (403), Hetzner's price-adjustment documentation (404), VdoCipher's plan table, Meta's WhatsApp rate card.

**Not found or not researched**

- Hosting: prices for Linode/Akamai Mumbai and Chennai, OVH Mumbai, GCP Mumbai and Delhi, Azure India, AWS ap-south-2; Hetzner availability limits; Oracle's egress overage rate for India.
- Database and cache: Atlas M30 and above in Mumbai, managed Redis, Valkey and Dragonfly offerings, managed Postgres.
- Video: ffmpeg transcode cost on CPU against GPU, per-title encoding savings, api.video, AWS MediaConvert, Gumlet per-minute rates, offline-download options.
- Live: Daily, Jitsi, mediasoup, BigBlueButton, Ant Media, Owncast, YouTube unlisted embeds, peer-assisted delivery, the CPU an egress encoder needs, how Physics Wallah and Unacademy actually deliver live classes.
- Anti-piracy: what Classplus, Graphy, Physics Wallah and Unacademy use; sourced statements on Android FLAG_SECURE and iOS capture blocking.
- Reliability: Cloudflare Pro price, monitoring tools.

**Assumptions that carry the cost model**

- LiveKit capacity below 16 cores is linear scaling from the single published benchmark.
- "MBps" in the LiveKit benchmark is read as megabytes a second.
- Lecture bitrates, hours watched, live attendance, peak factors, catalogue size and node sizing are assumptions stated where used.
- The DigitalOcean overage rate ($0.01 per GB) and all WhatsApp, SMS and Resend figures are third-party.
- Whether Cloudflare's CDN terms allow caching HLS segments from R2 on a free plan must be confirmed; serving directly from R2 is covered by R2's own pricing.
- ₹90 = $1 was not fetched.
