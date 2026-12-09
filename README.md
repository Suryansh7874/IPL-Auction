# IPL Auction Simulator

Full-stack MERN + Socket.IO application for running live IPL-style player auctions, managing team squads and Playing XIs, simulating 11v11 matches, and tracking tournament standings.

---

## Implemented Features

### Authentication & Security
- **JWT + `httpOnly` Cookie Auth**: Login, logout, and password change endpoints (`admin` and `team` roles) using `httpOnly`, `Secure`, `SameSite` cookies (cross-origin ready for Vercel + Render).
- **Request Validation**: Schema validation on auth endpoints using `zod`.
- **Rate Limiting & Hardening**: `helmet`, strict `cors` with `credentials: true`, `express-rate-limit`, `100kb` JSON body limit, and production environment variable checks on startup.
- **User Management**: Account settings page and Admin user management panel.

### Real-Time Live Auction
- **Socket.IO Bidding Engine**: Server-authoritative live bidding with countdown timers (`FIRST_BID_SECONDS = 15`, `BID_SECONDS = 10`) and tiered bid increments (`+5`, `+10`, `+20`, `+25` lakh).
- **State Persistence & Recovery**: Auction state is persisted to MongoDB (`AuctionState`) and automatically restored on server restart.
- **Squad & Purse Guardrails**: Enforces **125 Cr (12,500 lakh)** starting purse, **25-player** max squad size, and **8-overseas** max limit on both server and client UI.
- **Role-Specific Dashboards**: Admin Control Room and Team Auction Arena with live connection status.

### Players, Lineups, Matches & Tournaments
- **Player Directory & Scoring**: Filterable player pool with skill attributes and auto-computed overall rating (`server/utils/score.js`).
- **Playing XI**: Teams can select and save their Playing XI.
- **11v11 Match Simulator**: Simulates matches from saved lineups (`server/services/playMatch.js`, `server/utils/matchSim.js`).
- **Tournament Hub**: Schedule matches and view live points table and Net Run Rate standings (`server/utils/standings.js`).

### Frontend, Mobile & DevOps
- **Client-Side Routing & Code Splitting**: URL-synced navigation (`history.pushState` / `popstate`), `React.lazy` + `Suspense` page splitting, and `client/vercel.json` SPA rewrite rules.
- **Mobile Optimization**: Responsive `<= 768px` layout with a fixed bottom navigation bar, safe-area inset support, thumb-friendly bid button, `44px+` tap targets, and scrollable tables.
- **Testing, Linting & CI/CD**: Unit tests via `node --test`, ESLint + Prettier formatting, DB-backed `/api/health` check, and GitHub Actions CI (`.github/workflows/ci.yml`).

---

## Technologies Used & Their Purpose

### Frontend (`client/`)
| Technology | Purpose |
|---|---|
| **React 18** | Component-based UI, hooks, and `React.lazy` / `Suspense` code splitting. |
| **Vite 5** | Fast development server and optimized production bundler. |
| **Socket.IO Client** | Real-time bidirectional WebSocket/polling communication for live auction bids and timers. |
| **CSS3 (Custom + Media Queries)** | Responsive desktop sidebar and mobile-first bottom navigation (`<= 768px`). |
| **Vercel** | Static frontend hosting with SPA rewrite support (`client/vercel.json`). |

### Backend (`server/`)
| Technology | Purpose |
|---|---|
| **Node.js & Express 4** | REST API server, routing, and middleware pipeline. |
| **Socket.IO 4** | Real-time auction state broadcasting, countdown timers, and bid handling. |
| **MongoDB & Mongoose 8** | NoSQL database (MongoDB Atlas) and ODM schemas for Users, Teams, Players, Lineups, Matches, Tournaments, and AuctionState. |
| **JSON Web Tokens (`jsonwebtoken`)** | Stateless authentication tokens stored in `httpOnly` cookies. |
| **bcryptjs** | Secure password hashing and comparison. |
| **cookie-parser** | Parses `httpOnly` JWT cookies from incoming HTTP requests. |
| **zod** | Request body schema validation with clear error messages. |
| **helmet** | Sets secure HTTP response headers. |
| **cors** | Configures cross-origin resource sharing with `credentials: true` for Vercel ↔ Render. |
| **express-rate-limit** | Protects API and login endpoints from brute-force and abuse. |
| **express-async-errors** | Catches async route errors without crashing the server. |
| **dotenv** | Loads environment variables from `.env` in local development. |
| **Render** | Backend Node.js hosting with `/api/health` monitoring. |

### Testing, Code Quality & CI/CD
| Technology | Purpose |
|---|---|
| **Node Test Runner (`node --test`)** | Built-in zero-dependency unit testing for server utilities and config. |
| **ESLint 9** | Static code analysis for both `server/` and `client/`. |
| **Prettier** | Consistent code formatting across the repository (`.prettierrc`). |
| **GitHub Actions** | Automated CI pipeline running lint, tests, and production builds on push/PR. |

---

## Run Locally

### 1. Database
Create a free cluster on MongoDB Atlas (or run MongoDB locally) and copy the connection string.

### 2. Server
```bash
cd server
npm install
cp .env.example .env     # set MONGO_URI, JWT_SECRET, CLIENT_URL
npm run seed             # creates admin, teams, players
npm run dev              # http://localhost:5000
```

Other server scripts:
- `npm test` — run unit tests
- `npm run fillsquads` — auto-fill team squads for testing matches/tournaments
- `npm run lint` / `npm run format` — lint or format code

### 3. Client (new terminal)
```bash
cd client
npm install
cp .env.example .env     # set VITE_API_URL=http://localhost:5000/api
npm run dev              # http://localhost:5173
```

Other client scripts:
- `npm run build` — production build
- `npm run lint` / `npm run format` — lint or format code

### Default Logins (from seed)
| Who | Username | Password |
|---|---|---|
| Admin | `admin` | `admin123` |
| Teams | `mum`, `che`, `blr`, `kol` | `team123` |

> Change these passwords before deploying publicly.
