# IPL Auction Simulator

Full-stack MERN + Socket.IO application for running live IPL-style player auctions, managing team squads and Playing XIs, simulating 11v11 matches, and tracking tournament standings.

## Features

- **Authentication & Role-Based Access**: JWT-based login for `admin` and `team` accounts, plus account settings and admin user management.
- **Real-Time Live Auction**: Socket.IO-powered bidding with server-side countdown timers (`FIRST_BID_SECONDS = 15`, `BID_SECONDS = 10`), tiered bid increments (`+5`, `+10`, `+20`, `+25` lakh), and automatic state persistence/recovery in MongoDB.
- **Squad & Purse Rules**: Enforces a starting purse of **125 Cr (12,500 lakh)** per team, maximum squad size of **25 players**, and maximum **8 overseas players**.
- **Player Directory & Scoring**: Filterable player pool with skill attributes and an auto-computed overall rating (`server/utils/score.js`).
- **Playing XI & 11v11 Match Simulator**: Teams can configure their Playing XI and simulate matches (`server/services/playMatch.js`, `server/utils/matchSim.js`).
- **Tournament Hub**: Schedule matches and track live points table and standings (`server/utils/standings.js`).

## Run Locally

### 1. Database
Create a free cluster on MongoDB Atlas (or run MongoDB locally) and copy the connection string.

### 2. Server
```bash
cd server
npm install
cp .env.example .env     # set MONGO_URI and JWT_SECRET
npm run seed             # creates admin, teams, players
npm run dev              # http://localhost:5000
```

Other server scripts:
- `npm test` — run unit tests
- `npm run fillsquads` — auto-fill team squads for testing matches/tournaments
- `npm run lint` — run ESLint

### 3. Client (new terminal)
```bash
cd client
npm install
cp .env.example .env
npm run dev              # http://localhost:5173
```

Other client scripts:
- `npm run build` — production build
- `npm run lint` — run ESLint

### Default Logins (from seed)
| Who | Username | Password |
|-----|----------|----------|
| Admin | `admin` | `admin123` |
| Teams | `mum`, `che`, `blr`, `kol` | `team123` |

> Change these passwords before deploying publicly.

## Folder Structure
```text
server/
  index.js          Express + HTTP + Socket.IO entry point
  auction.js        Live auction state machine, timers, and persistence
  config.js         Shared constants (STARTING_PURSE = 12500 lakh)
  seed.js           Demo data seeder
  fillSquads.js     Helper script to populate squads
  models/           User, Team, Player, AuctionState, Lineup, Match, Tournament
  routes/           auth, users, players, teams, lineups, matches, tournaments
  services/         playMatch.js
  utils/            score.js, matchSim.js, standings.js, password.js, token.js
client/src/
  App.jsx           Client-side routing and main shell
  api.js            Fetch helper + session storage
  socket.js         Socket.IO hook (useAuction)
  pages/            Login, AdminDashboard, TeamDashboard, Lineup, Matches, Tournament, Players, AdminUsers, Account
```
