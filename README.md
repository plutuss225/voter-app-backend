# Voter App Backend

Node.js + Express backend starter with interactive Swagger UI (`OpenAPI 3.0.3`), MySQL/MariaDB connection pooling (`mysql2`), and JWT-based Admin Authentication.

## Setup

```bash
npm install
cp .env.example .env
```

Update `.env` with your database connection settings (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`) and `JWT_SECRET`.

## Seed Data

- Seed first admin (optional CLI):

```bash
npm run seed:admin -- admin@example.com YourStrongPass123 "Super Admin"
```

- Seed dummy Indian party -> ward -> family -> voter data (`3` parties, `4` wards, `10` families, `40` voters including `20` people in `PTY-DL-01` Ward `24`):

```bash
npm run seed:voters
```

## Run

- Development (watch mode): `npm run dev`
- Production: `npm start`
- Tests: `npm test`

## Endpoints

- `GET /api-docs` — Swagger UI
- `GET /api-docs.json` — Raw OpenAPI JSON spec
- `GET /api/health` — Service & database health check
- `GET /api/health/db` — Dedicated database connectivity check
- `POST /api/admin/register` — Register an admin account
- `POST /api/admin/login` — Admin login (email + password -> JWT)
- `GET /api/admin/me` — Get authenticated admin profile (`BearerAuth`)
- `POST /api/admin/change-password` — Change authenticated admin password (`BearerAuth`)
- `GET /api/admin/dashboard/stats` — Admin dashboard stats (`totalVoters`, `totalWards`, `totalBooths`) (`BearerAuth` Admin only, auto-scoped by `partyCode`)
- `GET /api/admin/dashboard/wards` — Admin dashboard `WardDefinition[]` list (`id`, `name`, `zone`, `totalElectors`, `pendingBloAudit`, `boothsCount`, `amfCompliantBooths`, `slaCompliance`, `eroOfficer`) (`BearerAuth` Admin only)
- `GET /api/admin/dashboard/voter-distribution` — Admin dashboard `VoterDistributionSegment[]` (`loyal`, `opposition`, `neutral`, `others`) with percentages summing to 100 (`BearerAuth` Admin only)
- `GET /api/admin/reports/stats` — Admin report page summary stats (`totalVoters`, `visitedVoters`, `pendingVoters`, `totalBooths`) (`BearerAuth` Admin only, auto-scoped by `partyCode`, filterable by `wards` and `date` / `startDate` / `endDate` only)
- `GET /api/admin/reports/status-colors` — Admin report page status color counts and per-ward breakdown (`BearerAuth` Admin only, auto-scoped by `partyCode`, filterable by `wards` and `date` / `startDate` / `endDate` only)
- `GET /api/admin/field-executives` — Admin route to list field executives of their party with `visitedVotersCount`, `supportiveVotersCount`, `search`, `isActive`, and pagination (`BearerAuth` Admin only)
- `GET /api/admin/field-executives/:id` — Admin route to get full details of a field executive with status, `visitStats` breakdown, and `visitedVoters` (`BearerAuth` Admin only)
- `POST /api/field-executives/signup` — Field executive signup (`name`, `phone`, `email`, `password`, `partyCode`)
- `POST /api/field-executives/signin` — Field executive signin (phone or email + `password`)
- `GET /api/field-executives/me` — Get authenticated field executive profile (`BearerAuth`)
- `GET /api/field-executives/my-party` — Get assigned party, wards, and voter stats (`totalVoters`, `visitedVoters`, `supportiveVoters`) (`BearerAuth`)
- `GET /api/field-executives/voters` — Get ward voters by `wardName` with Marathi/English `search` and scroll-view batching (`20` on first load, `10` per subsequent batch) (`BearerAuth`)
- `GET /api/field-executives/voters/:id` — Get full voter details by ID including family details and members, scoped to the field executive's party (`BearerAuth`)
- `PATCH /api/field-executives/voters/:id/status` — Update voter color code and automatically apply the same color code to all members of that voter's family (`BearerAuth`)
- `PATCH /api/field-executives/voters/:id/vip` — Mark or unmark a voter as VIP (`isVip`, defaults to `true`) (`BearerAuth`)
- `GET /api/field-executives/reports/stats` — Executive ward-wise report stats (`totalVoters`, `visitedVoters`, `pendingVoters`, `byWard`) (`BearerAuth`)
- `GET /api/field-executives/reports/visits-trend` — Executive area-wise visit trend in `AreaProgress[]` format (`{ name, percentage, visitedCount, totalCount }`) (`BearerAuth`)
- `GET /api/field-executives/reports/ward-progress` — Executive ward-wise progress in percentage (`BearerAuth`)
- `GET /api/parties` — List parties with ward, family, and voter counts (scoped to token `partyCode` when signed in)
- `GET /api/parties/party-code` — Get `partyCode` (and basic account info) for the authenticated admin or field executive (`BearerAuth`)
- `GET /api/parties/me` — Get full party data bundle (`party`, `wards`, `families`, `voters`) for the signed-in admin or field executive (`BearerAuth`)
- `POST /api/parties` — Create a party with a unique `partyCode` (`BearerAuth`)
- `GET /api/parties/:partyCode` — Get a party with its wards
- `GET /api/parties/:partyCode/wards` — List wards under a party
- `POST /api/parties/:partyCode/wards` — Create a ward under a party (`BearerAuth`)
- `GET /api/parties/:partyCode/wards/:wardNo` — Get a party's ward with families and voters
- `GET /api/parties/:partyCode/wards/:wardNo/voters` — List people under a party's ward
- `POST /api/parties/:partyCode/wards/:wardNo/voters` — Add a voter under a party's ward (`BearerAuth`)
- `GET /api/booths` — List polling booths with `search`, `ward`/`wardNo`, `wardId`, `isActive`, `partyCode`, and pagination (`page`, `limit`)
- `GET /api/booths/:id` — Get polling booth by ID
- `POST /api/booths` — Create a polling booth (`BearerAuth` Admin only)
- `PUT / PATCH /api/booths/:id` — Update a polling booth (`BearerAuth` Admin only)
- `DELETE /api/booths/:id` — Delete a polling booth (`BearerAuth` Admin only)
- `GET /api/wards` — List wards with pagination (`page`, `limit`), `search`, `ward`/`wardNo`, `status`/`colorCode`, `state`, `city`, and `partyCode` filters
- `GET /api/wards/stats` — Get ward statistics (`totalWards`, `totalPollingBooths`, `listedVotersCount`, `totalFamilies`, `statusBreakdown`)
- `GET /api/wards/:wardNo` — Get a ward with all its families and voters (e.g. `/api/wards/24`)
- `GET /api/wards/:wardNo/families` — List families under a ward
- `GET /api/wards/:wardNo/voters` — List people (voters) under a ward
- `GET /api/families` — List Indian voter families (filterable by `search`, `state`, `city`, `wardNo`)
- `GET /api/families/:id` — Get a family with all member voters
- `GET /api/voters` — List Indian voters with pagination (`page`, `limit`), `search`, `ward`/`wardNo`, `colorCode`/`status`, `familyId`, `state`, `city`, and `partyCode` filters
- `GET /api/voters/status-colors` — List supported voter status colors (`green`/`loyal`, `red`/`opponent`, `yellow`/`doubted`, `white`/`other`, `chocolate`, `orange`, `blue`, `violet`, `pink`)
- `GET /api/voters/:id` — Get a voter by ID with family info
- `PATCH /api/voters/:id/status` — Update voter color-coded status (`BearerAuth`)
- `GET /api/polls` — List polls
- `GET /api/polls/:id` — Get poll by ID
- `POST /api/polls` — Create a poll
- `POST /api/polls/:id/vote` — Cast a vote
