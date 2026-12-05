# QuizBox

> **Softcom '27 Hackathon — Team: `I_am_Speed` | Track: Jugaad 2.0 (Innovation Through Constraints)**
> *Zero-dependency, offline-first classroom quiz server that runs on any teacher's laptop over a local hotspot or offline router — blocking internet cheating while delivering instant Top 5 leaderboards and Excel-ready CSV results.*
>
> - **Live Cloud Demo (No Login Required):** https://quizbox-theta.vercel.app/
> - **GitHub Repository:** https://github.com/23PWCIV6057/QuizBox

---

## The Problem & The Jugaad

Running a traditional paper quiz in a university or college lecture hall wastes time on distribution, invites copying, disrupts time limits during manual collection, and leaves the teacher with stacks of papers to grade. Meanwhile, cloud quiz platforms (Kahoot, Google Forms) fail when classroom Wi-Fi is weak or students have no mobile data — and giving students internet opens the door to Google and ChatGPT.

**QuizBox turns the constraint into the anti-cheating mechanism:**
- The teacher runs a single, zero-dependency local server on their laptop (`node server.js`).
- Students connect to the teacher's **offline Wi-Fi hotspot** or a **cheap offline router with no internet cable** — physically blocking Google, ChatGPT, and WhatsApp.
- Clicking **Host Quiz** displays **2 projector-ready QR codes**:
  1. **QR #1 (Wi-Fi Auto-Connect):** Connects phones directly to the offline hotspot/router.
  2. **QR #2 (Quiz Join Link):** Opens the student join page — with a large readable short URL underneath for phones with broken cameras.
- Questions stay locked in the waiting room until the teacher confirms everyone has joined and clicks **Start Quiz**.
- Each student receives questions and MCQ options in a **unique cryptographically shuffled order**, one question at a time, with **server-enforced per-question timers** and **zero speed bonus**.
- When the quiz ends, the **Top 5 Leaderboard** displays immediately, short answers can be reviewed in 1 click, and all results download as an **Excel-ready CSV**.

## Target Users

1. **Primary Host — University & College Lecturers / School Teachers:**
   Instructors conducting 10–15 minute scheduled or pop quizzes in classrooms of 15–80 students with unreliable campus Wi-Fi, frequent power/internet drops, and zero budget for paid EdTech subscriptions or IT setup. Non-technical teachers launch QuizBox with a single double-click (`Start-QuizBox.bat` / `.sh` / `.command`) — no terminal or coding required.
2. **End Participants — Classroom Students on Everyday Smartphones:**
   Students using entry-level Android/iOS phones with **zero mobile data balance**, **zero app installation**, **zero account sign-up**, and even **broken phone cameras** (supported via high-contrast short join URLs like `http://10.42.0.1:8080/q/AB12`).

---

## Quick Start (Local Offline Mode — Zero Terminal Required!)

**For Non-Technical Teachers (Double-Click Launch):**
No terminal or coding needed — simply double-click the launcher for your OS, and QuizBox starts offline and opens your Teacher Portal automatically:
- **Windows:** double-click `Start-QuizBox.bat`
- **Ubuntu / Linux:** double-click `Start-QuizBox.sh`
- **macOS:** double-click `Start-QuizBox.command`

*(Or from a terminal if preferred: `node server.js` — zero `npm install` needed!)*

1. Open **Teacher Admin Portal**: `http://localhost:8080/admin`
2. Set your **Admin PIN** on first launch (never hardcoded; stored as a salted PBKDF2-SHA256 hash).
3. Create a quiz (MCQ and/or Short Answer, custom timer per question) or click **Load Sample Quiz**.
4. Click **Host Quiz** and project the two QR codes:
   - **Small Class (up to ~15 students):** Enable your laptop's built-in Wi-Fi Hotspot (Ubuntu / Windows) with Ethernet/internet disconnected.
   - **Full Lecture Hall (30–80 students):** Connect your laptop to any basic Wi-Fi router with **no WAN/internet cable** plugged in.

---

## Security & Data Isolation

- **No Hardcoded Credentials:** Teacher sets their own Admin PIN on first run, stored with 100,000-iteration **PBKDF2-SHA256 + 16-byte random salt** and verified with `crypto.timingSafeEqual`.
- **Brute-Force Protection:** Admin login is rate-limited per IP and authenticated via `HttpOnly; SameSite=Strict` HMAC-SHA256 signed cookies.
- **Strict Student Isolation:** Each student receives an opaque 24-byte session token. `/api/student/state` only returns **one active question at a time** with `correctIndex` and `acceptedKeywords` stripped — students can never inspect future questions, answer keys, or other students' answers.
- **Server-Authoritative Timers:** Question deadlines are enforced on the server, so refreshing or disconnecting cannot extend time, while accidental crashes resume cleanly via local token recovery.
- **Wi-Fi Password Privacy:** Hotspot credentials used to generate QR #1 are processed strictly in RAM and never written to disk.
- **CSV Formula-Injection Protection:** Exported Excel CSVs include a UTF-8 BOM and neutralize leading `=`, `+`, `-`, `@` characters.

---

## Lean Machine Award Benchmarks

Run `npm run bench` to reproduce these measured numbers on your machine:

| Metric | Measured Value |
|---|---|
| External npm dependencies | **0** (`dependencies: {}`) |
| Total application source size | **145.0 KB** (14 files, including custom QR SVG engine) |
| Student page payload | **29.0 KB raw / 7.9 KB gzipped** |
| Per-question API payload | **409 bytes** |
| 60 concurrent students joining | **86 ms total** |
| 60 concurrent students fetching Q1 | **28 ms total** |
| JS Heap memory | **9.1 MB** (78.5 MB total RSS with Node v22) |
| Internet data required in class | **0 bytes** |

---

## Running Tests

```bash
npm test
```

Verifies admin authentication, non-plaintext PIN hashing, Wi-Fi QR RAM-only handling, waiting-room lock, answer-key & peer data isolation, randomized quiz completion, Top 5 leaderboard, and Excel CSV formula-injection neutralization.

---

## Deploying to Vercel (Cloud Demo Mode)

QuizBox includes `vercel.json` and `api/index.js` for zero-config Vercel deployment so judges can test the full Teacher + Student workflow online:
- For multi-instance persistence on Vercel, optionally set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (uses Node's built-in `fetch`, still **0 npm dependencies**).
