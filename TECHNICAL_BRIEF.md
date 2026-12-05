# QuizBox — Technical Brief & Implementation Strategy
**Softcom '27 Hackathon | Theme: Jugaad 2.0 (Innovation Through Constraints)**

---

## 1. The Four Pre-Code Questions

1. **Who exactly is the user?**
   A university or college lecturer in Pakistan conducting an in-class quiz for 30–60 students using basic smartphones in a lecture hall with unreliable or restricted Wi-Fi.
2. **What constraint are we designing around?**
   Zero internet connectivity, low-end student phones (some with broken cameras), zero app installation or student account sign-up, power-cut/disconnect resilience, and classroom cheating.
3. **What is the single moment in their day when the tool is useful?**
   The 15 minutes in class when the teacher wants to run a scheduled or pop quiz, enforce fair per-question timing without paper-collection chaos, prevent copying, and walk out with graded results already in a spreadsheet.
4. **What does success look like after two minutes of use?**
   The teacher clicks **Host Quiz**, projects 2 QR codes (Offline Wi-Fi + Quiz URL), confirms all students in the waiting room, clicks **Start Quiz**, watches students complete randomized timed questions offline, displays the **Top 5 Leaderboard**, and downloads the Excel-ready CSV.

---

## 2. Offline Anti-Cheating Network Architecture

QuizBox turns the *lack of internet* into a physical anti-cheating barrier:
- **Setup A (Small Class, up to ~15 students — Zero Hardware):** Teacher enables their laptop's built-in Wi-Fi Hotspot (Ubuntu/Windows) with Ethernet/internet disconnected. Students connect to the laptop's hotspot (e.g., `10.42.0.1:8080`) and have zero access to Google, ChatGPT, or messaging apps.
- **Setup B (Full Lecture Hall, 30–80 students — Cheap Offline Router):** Teacher connects their laptop to any basic Wi-Fi router with **no WAN/internet cable** plugged in. The router handles 50+ simultaneous devices cleanly over LAN while remaining physically air-gapped from the internet.
- **Zero-Terminal Teacher Onboarding:** Non-technical lecturers never need to open a command line — double-clicking `Start-QuizBox.bat` (Windows), `Start-QuizBox.sh` (Ubuntu/Linux), or `Start-QuizBox.command` (macOS) starts the local server and automatically opens `http://localhost:8080/admin` in their browser. Because QuizBox has zero external dependencies, it can also be packaged as a single-file binary via Node.js 22 SEA for zero-install classroom distribution.
- **2-QR Onboarding + Manual Fallback:**
  - **QR #1** encodes `WIFI:T:WPA;S:<SSID>;P:<PASS>;;` using an embedded zero-dependency ISO/IEC 18004 QR SVG generator (`lib/qr.js`).
  - **QR #2** encodes `http://<LAN_IP>:8080/q/<CODE>` with a giant high-contrast short URL directly underneath for students with broken cameras.

---

## 3. Architecture & Technical Implementation

QuizBox is built with **0 external npm dependencies** using pure Node.js stdlib (`http`, `crypto`, `fs`, `os`, `path`) and Vanilla HTML/CSS/JS:

| Module | Responsibility |
|---|---|
| `server.js` | Standalone offline LAN server (`0.0.0.0:8080`), auto-detects laptop LAN/hotspot IPs (`10.42.0.1`, `192.168.x.x`). |
| `api/index.js` | Thin Vercel serverless entry point reusing the exact same `lib/app.js` handler for mandatory cloud deployment. |
| `lib/app.js` | HTTP router, strict CSP/security headers, 64 KB body cap, Teacher Admin & Student REST APIs. |
| `lib/security.js` | Salted PBKDF2-SHA256 PIN hashing (100k iterations), timing-safe compare, IP rate-limiting, `HttpOnly; SameSite=Strict` HMAC-SHA256 admin cookies, opaque student tokens, CSV formula-injection neutralization. |
| `lib/quiz-engine.js` | Cryptographic Fisher-Yates shuffling of question order & MCQ options per student, server-authoritative per-question timers, accuracy-only scoring (no speed bonus), 1-click short-answer review, UTF-8 BOM Excel CSV export. |
| `lib/qr.js` | Pure-JS ISO/IEC 18004 QR Code SVG generator (Byte mode, EC Level M, Versions 1–10) — works 100% offline with zero CDNs. |
| `lib/store.js` | Atomic write-then-rename disk persistence (`data/quizbox.json`) to survive power cuts, plus zero-dep `fetch()` support for Upstash Redis REST on Vercel. |

---

## 4. Security & Data Privacy (Section 7.4 Compliance)

- **No Hardcoded Secrets:** Admin PIN is chosen by the teacher on first launch and stored exclusively as `{ salt, hash }` (PBKDF2-SHA256).
- **Strict Peer & Answer-Key Isolation:** Students authenticate with a 24-byte random token bound to their `(sessionId, rollNo)`. The server projects only the single active question (`correctIndex` and `acceptedKeywords` stripped). Inspecting DevTools cannot reveal upcoming questions, answers, or classmates' submissions.
- **Transient Wi-Fi Credentials:** Wi-Fi passwords entered to generate QR #1 are never persisted to disk.
- **Minimal Data Collection:** Only `Full Name` and `Roll No / Reg No` are collected for roster identification.
- **Automated Verification:** `npm test` runs an 8-stage security and end-to-end test suite verifying every isolation boundary above.

---

## 5. The Lean Machine Award — Measured Benchmarks

All numbers below were measured directly via `npm run bench` on Ubuntu (Node.js v22.22.1):

- **Footprint:**
  - Total codebase: **145.0 KB** across 14 source files (no build step, no bundler, no `node_modules`).
  - Student page payload: **29.0 KB raw / 7.9 KB gzipped** (loads instantly even on throttled 2G).
  - Server memory: **9.1 MB JS Heap** (78.5 MB RSS including Node runtime).
- **Dependencies:** **0** external runtime or dev dependencies (`dependencies: {}`).
- **Network Use:**
  - **0 bytes of internet data** in classroom mode.
  - **409 bytes** average JSON payload per question fetch.
  - Handled **60 concurrent student joins in 86 ms** and **60 concurrent question fetches in 28 ms**.
- **Hardware:** Runs smoothly on an older Ubuntu laptop and any low-end smartphone browser (tested at 375px mobile viewport with offline/throttled network).

---

## 6. Honest Limits

- A laptop's built-in Wi-Fi hotspot typically supports ~8–20 concurrent phones depending on the Wi-Fi card; for 30–80 students, an inexpensive offline Wi-Fi router (with no internet cable) is recommended.
- Tab-switch detection logs browser visibility changes as a soft indicator for the teacher rather than auto-disqualifying students (to avoid unfair penalties from accidental phone notifications).
- AI is intentionally not used anywhere in QuizBox — deterministic cryptographic shuffling, server-enforced timers, and offline LAN architecture solve the problem faster, cheaper, and more reliably without cloud APIs.
