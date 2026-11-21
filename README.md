# QuizLAN 🚀
### **Offline LAN-Based Multi-Team Real-Time Quiz Platform**
> *"One Network. Every Team. Zero Internet."*

QuizLAN is a server-authoritative, real-time quiz platform designed to conduct multi-team competitions **completely offline** over a local Wi-Fi router or mobile hotspot. No internet connection, cloud databases, external APIs, or physical buzzer hardware are required.

---

## 🌟 Key Highlights

- **100% Offline Operation**: Operates strictly within a Local Area Network (LAN). Internet is completely optional.
- **Server-Authoritative Quiz Engine**: Timers, answer locks, evaluations, and scores are managed solely by the host server. Participant browsers can never tamper with the timing or score calculations.
- **Answer Key Security**: Correct answers are kept securely on the server and are stripped before questions are broadcast to participant devices.
- **One Device = One Team**: Designed specifically for team-based competitions (assigns unique IDs like `T01`, `T02`, `T03`).
- **Zero App Installation**: Participating teams only need a web browser (Chrome, Safari, Firefox, Edge, Android) to connect.
- **Instant QR Code Joining**: The host automatically displays a local QR code and LAN IP URL so teams can join with a single scan.
- **Stage Projector / Auditorium View**: Includes a dedicated big-screen mode (`/projector`) with giant synchronized timers, response distribution bars, and an animated 3D podium.
- **Synthesized Offline Audio FX**: Built-in Web Audio sound engine provides real-time sound effects (ticks, urgent countdown, lock buzzers, correct/wrong chimes, and victory fanfares) without needing external audio files.
- **PDF Results Export**: Download print-friendly reports with final scores and each team's selected option by round and question.

---

## 🏗️ System Architecture

```text
                         LOCAL WI-FI NETWORK (ROUTER / HOTSPOT)
                                       │
                                       │
                              ┌────────▼────────┐
                              │  HOST COMPUTER  │
                              │                 │
                              │ Node.js Server  │
                              │ Express HTTP    │
                              │ Socket.IO Hub   │
                              │ Quiz Engine     │
                              │ Authoritative   │
                              │      Timer      │
                              └────────┬────────┘
                                       │
          ┌────────────────────────────┼────────────────────────────┐
          │                            │                            │
          ▼                            ▼                            ▼
  ┌───────────────┐            ┌───────────────┐            ┌───────────────┐
  │ TEAM 1 DEVICE │            │ TEAM 2 DEVICE │            │STAGE PROJECTOR│
  │  (Smartphone) │            │   (Tablet)    │            │  (Auditorium) │
  │ /participant  │            │ /participant  │            │  /projector   │
  └───────────────┘            └───────────────┘            └───────────────┘
```

---

## 📁 Directory Structure

```text
Quiz_LAN/
├── package.json               # Dependencies (express, socket.io, qrcode)
├── server.js                  # Entry point, LAN IP discovery, HTTP & Socket.IO server
├── data/
│   └── quizzes/
│       └── quiz.json          # Default 10-question technical challenge
├── server/
│   ├── quizEngine.js          # Central quiz lifecycle state machine
│   ├── teamManager.js         # Team registration, session tokens & state
│   ├── timer.js               # Authoritative server countdown timer
│   ├── evaluator.js           # Answer evaluation and score calculation
│   └── socket.js              # Real-time WebSocket event dispatcher
├── public/
│   ├── index.html             # Central landing portal & network hub
│   ├── css/
│   │   └── common.css         # Futuristic dark glassmorphism design system
│   ├── js/
│   │   └── audio.js           # 100% offline synthesized Web Audio FX
│   ├── host/                  # Quiz Master control dashboard
│   │   ├── index.html
│   │   ├── host.css
│   │   └── host.js
│   ├── participant/           # Mobile-first team interface
│   │   ├── index.html
│   │   ├── participant.css
│   │   └── participant.js
│   └── projector/             # Big-screen auditorium display
│       ├── index.html
│       ├── projector.css
│       └── projector.js
└── test/
    └── quizEngine.test.js     # Automated test suite
```

---

## 🚀 Quick Start Guide

### Prerequisites
- Node.js (version 18 or newer)
- A Wi-Fi router or laptop mobile hotspot

### 1. Installation
In the project directory, run:
```bash
npm install
```

### Host password
Start QuizLAN with `npm start`, then open the Host Panel on the same computer at `http://localhost:3000/host`. On the first visit after each server start, create and confirm a host password. The server keeps only its bcrypt hash in memory. The password is cleared when the server stops, so create a new one after restarting QuizLAN. Later visits and temporary Wi-Fi interruptions use the same password; each authenticated login session still expires after inactivity or eight hours, and signing in again replaces the previous host session.

For safety, first-time password creation is available only from the computer running QuizLAN over `localhost`. Other devices on the LAN can join the quiz and use the projector, but cannot initialize host access. After setup, the host can sign in from a trusted LAN address. The old `QUIZLAN_HOST_PASSWORD_HASH` environment setting is no longer read; remove it from any saved startup configuration.

The server accepts browser origins for its local interface addresses and localhost. If the Host Panel is served through a custom hostname or HTTPS reverse proxy, set `QUIZLAN_TRUSTED_ORIGINS` to a comma-separated list of exact origins (scheme, host, and port), and set `QUIZLAN_TRUST_PROXY=1` only when the server is behind a trusted TLS-terminating proxy.

### LAN firewall
QuizLAN must listen on the LAN interface for participant and projector devices, so keep the server bound to the host computer and configure its firewall to allow inbound TCP port 3000 only on the Private profile and from the trusted quiz LAN subnet. Do not create a public port-forward for QuizLAN. CORS/origin checks do not replace firewall rules or host authentication.

### 2. Start the Server
```bash
npm start
```

### Windows desktop app for hosts
To create the distributable, run `npm install` on the development computer, then run `npm run make:desktop`. Share the complete `out/make/squirrel.windows/x64` folder with the host, not just the setup file. They run `QuizLAN-1.0.0 Setup.exe`; the installer bundles the application and runtime, so the host does not install Node.js/npm or use a command prompt. Launching QuizLAN starts the LAN server and opens the Landing page. Participants join from their phone browsers using the QR code; they do not install the desktop app. The app keeps quiz files in the host’s user profile and stops the server when the app closes.

The first launch may trigger a Windows Firewall prompt. Allow QuizLAN on the trusted Private network so phones on the same Wi-Fi can connect. The installer is currently unsigned; Windows may show a publisher warning until the distributable is signed with the college’s code-signing certificate.

When the server starts, it automatically detects your local Wi-Fi / Ethernet IPv4 address and prints:
```text
======================================================
       QuizLAN: OFFLINE REAL-TIME QUIZ PLATFORM       
       "One Network. Every Team. Zero Internet."     
======================================================
Server running on port: 3000
Local Access:          http://localhost:3000
Host Dashboard:        http://localhost:3000/host

LAN Access Points (Share with participants on same Wi-Fi):
  -> [Wi-Fi] Participant Join: http://192.168.1.10:3000/participant
  -> [Wi-Fi] Stage Projector:  http://192.168.1.10:3000/projector
======================================================
```

---

## 🎮 Competition Day Workflow

### Step 1: Network Setup
1. Connect the Host laptop to your Wi-Fi router (internet access is not needed).
2. Connect all participant devices (smartphones, tablets) to the same Wi-Fi network.

### Step 2: Open Host Dashboard
On the host laptop, open:
```text
http://localhost:3000/host
```
*(Or click "Quiz Master (Host)" from the main page at `http://localhost:3000`)*.

### Step 3: Connect Teams
- Click the **"Join QR Code"** button on the host dashboard (or display the **Stage Projector** at `http://localhost:3000/projector` on a secondary screen/projector).
- Teams scan the QR code or type the address into their mobile browser (e.g., `http://192.168.1.10:3000/participant`).
- Teams enter their **Team Name** and join. Unique IDs (`T01`, `T02`, etc.) are assigned automatically.

### Step 4: Run the Competition
1. **Start Quiz**: Click `🚀 START QUIZ COMPETITION` once all teams have joined.
2. **Question Countdown**: Questions and 4 options appear on all screens simultaneously. The server timer counts down.
3. **Answering**: Each team taps their chosen option. The host and projector track live submissions in real-time (`Answered: 4 / 5 Teams`).
4. **Lock & Evaluation**: When the timer reaches zero, answers lock immediately. The server evaluates all responses against the answer key and calculates scores.
5. **Answer Reveal**: Displays the correct answer, explanation, response distribution, and points awarded.
6. **Progression**: Click `Next Question` (or enable `Auto-Advance` in Settings).
7. **Final Podium**: When the final question ends, the 3D champions podium is displayed, and results can be exported to a multi-page PDF.

---

## 📝 Custom Quiz Format

Quizzes are stored in JSON format inside `data/quizzes/`. You can edit `data/quizzes/quiz.json` or upload custom quiz files directly through the Host Dashboard:

```json
{
  "title": "College Tech Fest Quiz 2026",
  "description": "Round 1 - Technical Fundamentals",
  "defaultDuration": 15,
  "defaultMarks": 10,
  "negativeMarking": 0,
  "allowChangeAnswer": false,
  "questions": [
    {
      "id": "Q001",
      "question": "Which protocol is used for secure encrypted communication across the World Wide Web?",
      "options": [
        "HTTP",
        "FTP",
        "HTTPS",
        "SMTP"
      ],
      "correctAnswer": 2,
      "marks": 10,
      "duration": 15,
      "category": "Networking",
      "explanation": "HTTPS uses TLS/SSL encryption to secure HTTP communications."
    }
  ]
}
```
*Note: `correctAnswer` is zero-indexed (`0 = A`, `1 = B`, `2 = C`, `3 = D`).*

---

## 🧪 Running Tests

To verify that the state machine, timers, answer sanitization, and scoring engine work correctly:
```bash
npm test
```

---

## 🛡️ Security Model

- **No Client-Side Scoring**: Participant devices never compute scores.
- **Answer Key Protection**: `correctAnswer` is never sent in the question payload.
- **Strict Server Timestamping**: Answer submissions are rejected if `Date.now() > endsAt`.
- **Session Tokens**: Reconnection uses cryptographically generated session tokens stored in `localStorage` to prevent duplicate impersonation.

---

## 📜 License
MIT License - Developed for offline competitions, fests, and workshops.
