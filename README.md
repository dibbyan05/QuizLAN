# QuizLAN

**Offline, LAN-based, multi-team real-time quiz platform**

> *One Network. Every Team. Zero Internet.*

QuizLAN is a server-authoritative quiz platform for running live team competitions entirely over a local network. A single host computer runs the quiz, and participants join from their own phones or tablets using nothing more than a web browser. It needs no internet connection, no cloud services, no external APIs, and no physical buzzer hardware, which makes it well suited to college fests, workshops, classrooms, and auditorium events where connectivity is unreliable or unavailable.

---

## Overview

Running a fair, engaging quiz at scale usually means juggling buzzers, scorekeepers, slides, and a stable internet connection. QuizLAN replaces all of that with one lightweight application:

- The **host** controls the quiz from a dashboard.
- **Teams** answer from their own devices, one device per team.
- The **audience** follows the action on a big-screen projector view with live timers, response charts, and a final podium.

All timing, answer locking, evaluation, and scoring happen on the host server. Participant browsers only display questions and submit answers, so they cannot influence the outcome.

---

## Key Features

| Feature | Description |
|---|---|
| **Fully offline** | Runs on a local Wi-Fi router or laptop hotspot. Internet is optional. |
| **Server-authoritative engine** | Timers, answer locks, evaluation, and scoring are managed solely by the server. |
| **Answer key protection** | Correct answers stay on the server and are stripped from questions before they are broadcast. |
| **One device, one team** | Teams are registered with auto-assigned IDs (`T01`, `T02`, `T03`, …). |
| **Zero installation for players** | Any modern browser works (Chrome, Safari, Firefox, Edge, Android browsers). |
| **QR code joining** | The host displays a QR code and LAN URL so teams can join with a single scan. |
| **Projector / auditorium mode** | A dedicated `/projector` view with a large synchronized timer, live response distribution, and an animated 3D podium. |
| **Offline sound effects** | A built-in Web Audio engine synthesizes ticks, countdown alerts, lock buzzers, correct/wrong chimes, and victory fanfares with no audio files required. |
| **PDF results export** | Print-friendly reports with final scores and each team's selected option by round and question. |
| **Custom quizzes** | Edit the bundled JSON quiz or upload your own through the host dashboard. |
| **Desktop installer** | A Windows installer lets hosts run QuizLAN without installing Node.js or using a terminal. |

---

## System Architecture

```text
                     LOCAL WI-FI NETWORK (ROUTER / HOTSPOT)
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
        ┌──────────────────────────┼──────────────────────────┐
        │                          │                          │
        ▼                          ▼                          ▼
┌───────────────┐          ┌───────────────┐          ┌───────────────┐
│ TEAM 1 DEVICE │          │ TEAM 2 DEVICE │          │STAGE PROJECTOR│
│  (Smartphone) │          │   (Tablet)    │          │  (Auditorium) │
│ /participant  │          │ /participant  │          │  /projector   │
└───────────────┘          └───────────────┘          └───────────────┘
```

**Technology stack:** Node.js, Express, Socket.IO, and a vanilla HTML/CSS/JavaScript front end.

---

## Project Structure

```text
Quiz_LAN/
├── package.json               # Dependencies (express, socket.io, qrcode)
├── server.js                  # Entry point, LAN IP discovery, HTTP & Socket.IO server
├── data/
│   └── quizzes/
│       └── quiz.json          # Default 10-question technical challenge
├── server/
│   ├── quizEngine.js          # Quiz lifecycle state machine
│   ├── teamManager.js         # Team registration, session tokens & state
│   ├── timer.js               # Authoritative server countdown timer
│   ├── evaluator.js           # Answer evaluation and score calculation
│   └── socket.js              # Real-time WebSocket event dispatcher
├── public/
│   ├── index.html             # Landing portal & network hub
│   ├── css/common.css         # Dark glassmorphism design system
│   ├── js/audio.js            # Offline synthesized Web Audio FX
│   ├── host/                  # Quiz Master control dashboard
│   ├── participant/           # Mobile-first team interface
│   └── projector/             # Big-screen auditorium display
└── test/
    └── quizEngine.test.js     # Automated test suite
```

---

## Getting Started

### Prerequisites

- Node.js 18 or newer
- A Wi-Fi router or a laptop mobile hotspot

### Installation

```bash
npm install
```

### Run the server

```bash
npm start
```

On startup, QuizLAN detects the host's local IPv4 address and prints the access points:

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

## Running a Competition

1. **Set up the network.** Connect the host laptop and all participant devices to the same Wi-Fi network. Internet access is not required.
2. **Open the host dashboard.** On the host computer, go to `http://localhost:3000/host`.
3. **Connect teams.** Click **Join QR Code** on the dashboard, or show the Stage Projector on a second screen. Teams scan the code or enter the participant URL, type a team name, and join. IDs are assigned automatically.
4. **Start the quiz.** Click **START QUIZ COMPETITION** once every team has joined.
5. **Play each question.**
   - Questions and options appear on all screens simultaneously while the server timer counts down.
   - Teams tap an option; the host and projector show live submission counts.
   - When time runs out, answers lock instantly and the server scores every response.
   - The correct answer, explanation, response distribution, and points awarded are revealed.
6. **Advance.** Click **Next Question**, or enable **Auto-Advance** in Settings.
7. **Crown the winners.** After the final question, the animated podium appears and results can be exported as a multi-page PDF.

---

## Custom Quiz Format

Quizzes are JSON files stored in `data/quizzes/`. Edit `quiz.json` directly or upload your own from the host dashboard.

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
      "options": ["HTTP", "FTP", "HTTPS", "SMTP"],
      "correctAnswer": 2,
      "marks": 10,
      "duration": 15,
      "category": "Networking",
      "explanation": "HTTPS uses TLS/SSL encryption to secure HTTP communications."
    }
  ]
}
```

> `correctAnswer` is zero-indexed: `0 = A`, `1 = B`, `2 = C`, `3 = D`.

---

## Security Model

QuizLAN is designed so that the server is the single source of truth.

- **No client-side scoring.** Participant devices never compute scores.
- **Answer key protection.** `correctAnswer` is never included in the question payload sent to clients.
- **Strict server timestamping.** Submissions are rejected if `Date.now() > endsAt`.
- **Session tokens.** Reconnection uses cryptographically generated session tokens stored in `localStorage`, preventing duplicate impersonation.

### Host authentication

- On the first visit after each server start, the host creates and confirms a password at `http://localhost:3000/host`.
- The server keeps only the bcrypt hash, in memory. The password is cleared when the server stops, so a new one must be created after every restart.
- First-time password creation is allowed **only from the computer running QuizLAN, over `localhost`**. Other LAN devices can join the quiz and view the projector but cannot initialize host access.
- After setup, the host can sign in from a trusted LAN address. Sessions expire after inactivity or eight hours, and signing in again replaces the previous host session.
- The legacy `QUIZLAN_HOST_PASSWORD_HASH` environment variable is no longer read. Remove it from any saved startup configuration.

### Origins and proxies

The server accepts browser origins for its local interface addresses and `localhost`. If the Host Panel is served through a custom hostname or HTTPS reverse proxy:

- Set `QUIZLAN_TRUSTED_ORIGINS` to a comma-separated list of exact origins (scheme, host, and port).
- Set `QUIZLAN_TRUST_PROXY=1` only when the server sits behind a trusted TLS-terminating proxy.

### Firewall guidance

QuizLAN must listen on the LAN interface so participant and projector devices can connect. Keep the server bound to the host computer and configure its firewall to allow inbound **TCP port 3000 only on the Private network profile and from the trusted quiz subnet**. Do not create a public port-forward. Origin checks do not replace firewall rules or host authentication.

---

## Windows Desktop App for Hosts

Hosts who prefer not to use Node.js or a command prompt can use the packaged desktop app.

**Building the distributable** (on the development computer):

```bash
npm install
npm run make:desktop
```

Share the complete `out/make/squirrel.windows/x64` folder with the host, not just the setup file.

**For the host:**

1. Run `QuizLAN-1.0.0 Setup.exe`. The installer bundles the application and runtime, so Node.js and npm are not needed.
2. Launch QuizLAN. It starts the LAN server and opens the landing page.
3. Allow QuizLAN through Windows Firewall on the trusted **Private** network when prompted, so phones on the same Wi-Fi can connect.

Participants still join from their phone browsers via the QR code and never install the app. Quiz files are stored in the host's user profile, and the server stops when the app closes.

> The installer is currently unsigned, so Windows may display a publisher warning until it is signed with a code-signing certificate.

---

## Testing

Verify the state machine, timers, answer sanitization, and scoring engine with:

```bash
npm test
```

---

## Use Cases

- College technical fests and inter-department contests
- Classroom and training-session knowledge checks
- Workshops and corporate events in low-connectivity venues
- Auditorium quiz shows with a live audience display

---

## License

Released under the **MIT License**. Developed for offline competitions, fests, and workshops.
