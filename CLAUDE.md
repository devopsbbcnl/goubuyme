# GoBuyMe — Monorepo Root

GoBuyMe is a Nigerian food & goods delivery super-app. Three independent apps share one backend.

## Repository layout

```
gobuyme6/
├── backend/                ← Express + TypeScript + Prisma + PostgreSQL API (port 5000)
├── gobuyme-mobile/         ← Expo/React Native customer · vendor · rider app
├── gobuyme-admin-nextjs/   ← Next.js 15 admin dashboard (port 3000)
├── photos/                 ← Static image assets
├── uploads/                ← Runtime file uploads
└── GBM_MCP.txt             ← Master product spec (brand, design system, coding standards)
```

Each sub-app has its own `CLAUDE.md`:
- `gobuyme-mobile/CLAUDE.md` — screens, contexts, navigation, MapLibre quirks, running instructions
- `gobuyme-admin-nextjs/CLAUDE.md` — pages, design tokens, running instructions

---

## Design system (shared across all apps)

```
Primary orange:  #FF521B
Dark bg:         #0E0E0E   surfaces: #1A1A1A / #222 / #2A2A2A
Light bg:        #F7F5F3   surfaces: #FFF / #F2F0EE / #E8E5E2
Border radius:   4px (all rectangles) · 999px (pills) · 9999px (circles)
Font:            Plus Jakarta Sans 400 / 500 / 600 / 700 / 800
```

---

## Backend

**Location:** `backend/`  
**Stack:** Node.js · TypeScript · Express v4 · Prisma v5 · PostgreSQL · Socket.io v4

### Running locally

```bash
cd backend
npm run dev           # ts-node-dev with hot reload on port 5000
npx prisma studio     # DB browser at localhost:5555
npx prisma migrate dev  # apply pending migrations
```

### Key libraries

| Purpose | Library |
|---|---|
| ORM | Prisma v5 |
| Auth | JWT (access 15 m / refresh 30 d) + bcryptjs + OTPLib MFA |
| OAuth | Google OAuth 2.0 |
| Payments | Paystack |
| Email | Resend |
| File storage | Cloudinary |
| Real-time | Socket.io |
| Validation | Joi |
| Logging | Winston + Daily Rotate File |
| Monitoring | Sentry v8 |
| Push notifications | Expo Server SDK |
| Scheduled jobs | node-cron |

### Environment variables (`backend/.env`)

```
PORT=5000
NODE_ENV=development
DATABASE_URL=postgresql://postgres:password123@localhost:5432/gobuyme_db
JWT_ACCESS_SECRET=...
JWT_REFRESH_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
PAYSTACK_SECRET_KEY=...
PAYSTACK_PUBLIC_KEY=...
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
RESEND_API_KEY=...
DELIVERY_BASE_FEE=500
DELIVERY_PER_KM_RATE=100
DELIVERY_MAX_FEE=3000
RIDER_NET_CUT=0.85
PLATFORM_CUT=0.15
COMMISSION_TIER_1_RATE=0.03
COMMISSION_TIER_2_RATE=0.075
INSTANT_PAYOUTS_ENABLED=false
DEFAULT_VENDOR_RADIUS_KM=10
```

### API route groups

| Prefix | Count | Auth |
|---|---|---|
| `POST /api/v1/auth/*` | 13 endpoints | Public / JWT |
| `GET/PATCH /api/v1/vendors/*` | 30+ endpoints | Public / Vendor JWT |
| `/api/v1/*` (customer) | 8 endpoints | Customer JWT |
| `/api/v1/orders/*` | 3 endpoints | Customer JWT |
| `/api/v1/riders/*` | 12 endpoints | Rider JWT |
| `/api/v1/payments/*` | 4 endpoints | JWT |
| `/api/v1/admin/*` | 30+ endpoints | SUPER_ADMIN / OPERATIONS_ADMIN / SUPPORT_ADMIN |
| `/api/v1/notifications/*` | 2 endpoints | JWT |
| `/api/v1/offers/*` | 2 endpoints | SUPER_ADMIN |

**Socket.io namespaces:**
- `/orders` — order status updates (real-time to customer)
- `/riders` — rider GPS location streaming

### Database models (Prisma)

Core: `User` · `Customer` · `Vendor` · `Rider` · `MenuItem` · `Order` · `OrderItem`

Financial: `Earning` · `VendorPayout` · `PayoutBatch` · `PayoutAccount`

Supporting: `Cart` · `CartItem` · `Address` · `VendorPromotion` · `VendorDocument` ·
`VendorLicense` · `RiderDocument` · `Referral` · `Offer` · `AuditLog` ·
`Notification` · `EmailOtp` · `PlatformSetting`

**Key enums:** `Role` · `CommissionTier (TIER_1/TIER_2)` · `ApprovalStatus` · `OrderStatus` ·
`PaymentStatus` · `PaymentMethod` · `PayoutStatus` · `DocumentType/Status` ·
`LicenseType/Status` · `VerificationBadge` · `VendorCategory`

### Commission tiers

- **TIER_1** — 3% platform commission, no vendor promotions, lower cost entry
- **TIER_2** — 7.5% platform commission, vendor promotion cards unlocked
- Tier switch: `PATCH /vendors/me/tier` — downgrade to TIER_1 auto-deactivates all promo cards

### Payout model

- Rider cut: 85% of delivery fee per order
- Platform cut: 15% of delivery fee
- **Instant payouts (2026-12-30, ported from 4FG Monitor); there is no scheduled payout run** (owner decision). Delivery sends each payee's share when `INSTANT_PAYOUTS_ENABLED=true` and the order was paid online. Cash orders wait for a super admin.
- All transfers go through `services/payout.service.ts`: claim records, write a `PayoutBatch` with a unique `reference`, then send. Never call Paystack's transfer API elsewhere, and never re-send `PROCESSING` money. A reconciler (every 5 min) and the webhook confirm outcomes.
- Failed or unsent money: admin order detail **Pay now** or the Payouts page (super admin); saving a bank account yourself sends what was waiting.
- **Admin Payouts page** (super admin, modelled on 4FG Monitor): Balances / Payouts / Earnings / Rider pay; API `/admin/payouts/*` (`controllers/adminPayouts.controller.ts`). Each `PayoutBatch` keeps who it paid and into which account. "Mark paid" (Balances, Rider pay, Payouts and the order pop-up) records money settled outside Paystack: it sends nothing, needs a note, and refuses money in flight or a transfer Paystack holds. There is no cancel: a failed transfer's money returns to Balances by itself. Staff can set a payee's account (name comes from the bank, owner is notified, nothing is sent).

---

## Mobile app

**Location:** `gobuyme-mobile/`  
See `gobuyme-mobile/CLAUDE.md` for full screen inventory, context providers, navigation rules, and MapLibre compatibility notes.

**Quick start:**
```bash
cd gobuyme-mobile
npm install
npx expo start --clear      # Expo Go (maps show placeholder)
npm run android             # Native build (real MapLibre maps)
```

**Environment variables (`gobuyme-mobile/.env`):**
```
EXPO_PUBLIC_API_URL=http://<LAN-IP>:5000/api/v1
EXPO_PUBLIC_SOCKET_URL=http://<LAN-IP>:5000
EXPO_PUBLIC_MAPTILER_KEY=...
EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME=...
EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET=...
EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY=...
```

Use the machine's LAN IP (e.g. `192.168.0.187`), not `localhost` — Android devices cannot reach `localhost`.

### Role routing after login

| Role | Incomplete profile | Not approved | Approved |
|---|---|---|---|
| Customer | — | — | `/(customer)` |
| Vendor | `/vendor-complete-profile` | `/account-not-active` | `/(vendor)` |
| Rider | — | `/account-not-active` | `/(rider)` |

---

## Admin dashboard

**Location:** `gobuyme-admin-nextjs/`  
See `gobuyme-admin-nextjs/CLAUDE.md` for page inventory and component patterns.

**Quick start:**
```bash
cd gobuyme-admin-nextjs
npm install
npm run dev     # → http://localhost:3000
```

**Environment variables (`gobuyme-admin-nextjs/.env.local`):**
```
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
BACKEND_API_URL=http://localhost:5000/api/v1
NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=...
NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET=...
```

**Admin roles:**
- `SUPER_ADMIN` — full access including settings, offers, payout triggers
- `OPERATIONS_ADMIN` — vendor/rider approvals, order management
- `SUPPORT_ADMIN` — read-only customer/order views

---

## Completed features (Phase 1)

### Auth & onboarding
- Splash → onboarding (3 slides) → role select → register → OTP verify → role tab group
- Google OAuth, JWT access + refresh tokens, MFA/2FA via OTPLib
- Vendor post-signup complete-profile flow (cover/logo, hours, tier selection, document upload, menu seed)
- Rider/vendor approval gate (`/account-not-active` with polling)

### Customer app
- Home screen with auto-scrolling promo carousel (vendor promos + static platform cards)
- Vendor discovery, search, vendor detail with menu tabs
- Cart with qty controls, checkout (address + 3 payment methods), Paystack WebView
- Live order tracking (MapLibre + Socket.io), 5-step progress bar
- Saved addresses CRUD, order history, favorites
- Profile, edit profile (avatar upload), notifications toggles, settings (dark/light)
- Offers & promos, rate-app screen, privacy/security (change password, delete account)
- Full privacy policy + terms of service (NDPR/NDPA, effective May 1 2025)

### Vendor app
- Dashboard: open/close toggle, stat grid, bar chart, order cards (Accept/Reject/Ready)
- Menu CRUD with Cloudinary image upload
- Order management with status filters
- Edit profile (business info + cover image)
- Promotions: tier-gated promo card system — TIER_1 sees locked UI, TIER_2 can create/toggle/delete; one active at a time; image spec guide (1080×580 px, 1.86:1, 60 px safe zone)
- Earnings (via dashboard tab)

### Rider app
- Dashboard: online/offline toggle with animated ripple, stat grid, bar chart, recent deliveries
- Available jobs list with vendor photo strip + route dots
- Active delivery with MapLibre live map, animated progress bar, GPS streaming (Socket.io)
- Profile with inline edit (name / phone / vehicle / plate)
- Earnings: today/week/month/all-time, weekly bar chart, payout history, pending payout banner
- Notifications toggles, settings (dark mode, delivery prefs)

### Admin dashboard (Next.js)
- Dashboard overview (KPI cards, sparklines, bar chart)
- Vendor management (approval/tier controls)
- Rider management
- Order management (filterable by status)
- Customer list (read-only)
- Payouts (summary cards + table)
- Audit log viewer
- Platform settings (fees, rates)
- Three admin roles with scoped permissions

### Backend services
- Commission calculation (TIER_1 3%, TIER_2 7.5%)
- Delivery fee calculation by distance
- Instant payouts on delivery
- Referral credits (free delivery for successful referrals)
- Push notifications (Expo Server SDK)
- Transactional email (Resend: welcome, OTP, notifications)
- Vendor promotion public endpoint for customer carousel
- Audit logging
- KYC document upload for vendors and riders

---

## SMOIS — social media operations (admin module)

Internal workspace for the social media department, inside the admin console (`/smois`).
Backend: `/api/v1/admin/smois/*` (`routes/smois.routes.ts`, `controllers/smois/`, `services/smois/`).
Spec: `SMOIS_Detailed_PRD_v1.0.docx` (kept out of git; ask the owner for a copy).

- **Phase 1 is built:** accounts + assignments, content (brief + a version per platform account) with review/approval, calendar (drag to reschedule), publishing records, tasks (incl. recurring), activity log (CSV export), dashboard, in-app + email alerts.
- **Phase 2 is built except live connectors:** manually recorded metric snapshots and post readings (always labelled manual), growth/period comparison, KPI targets, staff scorecard + evaluations, weekly/monthly/quarterly/annual reports (draft from records, commentary, approval, CSV + print), integration-readiness page with a platform capability matrix. Pure rules live in `services/smois/analytics.ts` (unit-tested); DB aggregation in `insights.ts`.
- **Phase 3 is built:** shared inbox + contacts (staff log what reached a platform account; response targets on a business-hours clock, duplicate-reply guard, escalation, NDPA-style anonymise), campaigns (lifecycle, paid vs organic results kept apart, evaluation summary), media/brand library (approval, versions, expiry, usage; expired/rejected assets are blocked from content), social listening (staff-logged mentions, sentiment is a label, reputation-spike alert), competitor observations. Pure rules in `services/smois/community.ts` (unit-tested).
- **Phase 4 is built:** AI assistance (off until a super admin enables it; per-person daily limit; drafts only; every number in a reply is checked against the data it was given, see `services/smois/aiGuard.ts`; usage logs never store questions or answers), follower forecasts and best posting times (`predict.ts`, estimates that refuse on thin data), workflow suggestions (`improve.ts`, fixed rules), automated alerts (target status changes, unusual reach/engagement).
- **Testing AI locally:** the real key is disabled in dev, so start the backend with `SMOIS_AI_PROVIDER=stub` exported (non-production only). Do not edit backend files while a stub run is in progress: ts-node-dev hot reload drops the variable and calls go to the real service.
- **Connector scaffolding is built, no platform is live:** `services/smois/connectors/` (rules, Meta provider skeleton, sync engine), encrypted tokens, consent flow, signed webhooks, sync-job history, Connect/Sync/Disconnect on the Integrations page. Meta metrics and inbound are switched off (`capabilities`) until the app is reviewed; see `backend/docs/smois-connectors.md`.
- **Not built:** reading real platform data (needs developer-app credentials and platform review), automated inbox/listening feeds, any real call to the AI service has not been exercised from this machine. Accounts are `MANUAL`; publishing is a manual record. Never fake integrations or metrics: missing readings stay null and show as "Not recorded", never 0.
- **Individual targets** are only allowed for measures a person's own work decides (posts published, task rates, approval rate, report compliance), never shared audience growth.
- **Access:** `Role.SOCIAL_MEDIA` = SMOIS-only staff. Everyone else needs a `SmoisMember` row (super admins implicit). Capabilities live in `services/smois/workflow.ts` `can()`; routes use `smoisAuth(capability)`.
- **Rules to keep:** nobody approves their own submission (setting `allowSelfApproval`); material edits after approval return to review; managers only work on accounts they are currently assigned to.
- **Audit:** SMOIS activity is `AuditLog` rows with entity `Smois*`, append-only via DB trigger (UPDATE/DELETE raise). Test cleanup must `ALTER TABLE audit_logs DISABLE TRIGGER USER` first.
- Write new notifications through `notifyMany` (`controllers/smois/common.ts`); it handles in-app, push and the per-user email switch.

## Lead finder (CRM, vendor prospecting)

Admin page `/crm/lead-finder`; backend `/api/v1/admin/crm/prospecting/*` (`controllers/crm/prospecting.controller.ts`, `services/crm/prospecting/`).

- **Flow:** staff type a plain-language request → Google Places Text Search (`places.ts`) → each business's own website is read for email/phone/WhatsApp (`enrich.ts`, public hosts only) → businesses already on GoBuyMe or already leads are set aside → fit score out of 100 with reasons → staff review → "Add to pipeline" creates a `Lead` (source `PROSPECTING`) in `/crm/pipeline`.
- **Pure rules** (request parsing, category mapping, contact extraction, scoring, vendor matching, message drafts, rewrite fact-check) live in `services/crm/prospecting/rules.ts` and are unit-tested.
- **Nothing is sent automatically.** Suggested WhatsApp/email/call text is shown on the prospect and on the lead page; staff send it themselves. Every draft says where we found the business and how to decline. The one exception is a **lead broadcast** (below), which a super admin starts by hand after a preview.
- **Social profiles** (Instagram, TikTok, X, Facebook, YouTube, WhatsApp, website) are read from the business's site into `Prospect` and copied to the `Lead` when added. They are opened and messaged by hand: no platform allows cold DMs through an API, so never build bulk DMs.
- **Lead broadcasts** (`/crm/lead-broadcasts`, `services/crm/leadBroadcast.service.ts`, pure rules in `outreach.ts`): staff-confirmed bulk SMS (Termii `generic` route) and email (Resend) to pipeline leads. Preview first, send is super-admin only, and the engine reuses the claim/batch pattern of customer campaigns. Safeguards to keep: opt-out link in every message (`/stop/<code>`, public `POST /marketing/lead-stop`), `OutreachSuppression` list keyed by phone/email so opt-outs survive lead deletion and re-discovery, per-lead frequency cap, per-channel daily cap, eligibility re-checked at send time, mobile numbers only, SMS limited to 2 pages. Staff can mark a lead opted out but only the person can opt back in. Termii cannot receive replies, so "reply STOP" is not offered. Env: `LEAD_BROADCAST_FREQUENCY_CAP_HOURS`, `LEAD_SMS_DAILY_CAP`, `LEAD_EMAIL_DAILY_CAP`, `SMS_COST_PER_PAGE_NGN`.
- **Never guess a contact or a rating:** missing values stay null and show as "Not recorded" / "No contact found".
- **Spend:** `PROSPECTING_DAILY_REQUEST_CAP` limits Google requests per 24 hours; runs reserve their worst case before starting. Saved searches can repeat daily/weekly (`jobs/prospectingJob.ts`).
- **Retention:** unactioned prospects are deleted after `PROSPECT_RETENTION_DAYS` (180); dismissed ones keep only name + place id so they stay dismissed.
- **Testing locally:** export `PROSPECTING_PLACES_PROVIDER=stub` (non-production only) for made-up businesses marked TEST. No real Google call has been made from this machine yet.

## Multi-role accounts (customer / vendor / rider on one login)

One `User` can be a customer, a vendor and a rider. Roles come from the profile tables (`Customer`, `Vendor`, `Rider`, each with its own `approvalStatus`); there is no separate roles table. Staff roles (admins, SMOIS, logistics companies) are single-role and never switch.

- **`User.role` is the primary role** (what the account signed up as). **The access token's `role` claim is the active role**, so every `requireRole` guard and `req.user.role` read works unchanged. `User.lastActiveRole` remembers the last experience so the next sign-in reopens it (`resolveLoginRole`, only while the person still qualifies).
- **Rules live in `services/roles.service.ts`** (unit-tested): `getRoleStatuses`, `canActAs`, `resolveLoginRole`, `holdsOtherLiveRole`, `REAL_CUSTOMER`, `summarizeOtherRoles`. A pending vendor/rider can switch (dashboards open while pending, gated server-side); rejected/suspended cannot.
- **Endpoints:** `GET /auth/roles`, `POST /auth/switch-role`, `POST /auth/add-role` (create a vendor/rider profile on an existing account). `/auth/refresh` keeps the switched role while it still qualifies; `/auth/me` returns the active `role` plus `primaryRole`; the socket handshake uses the active role.
- **Suspension is per role** (it sets the profile's `approvalStatus`, never `User.isActive`), so a suspended rider still uses GoBuyMe as a customer. Suspension takes effect at the next refresh/switch (up to 15 min).
- **Admin delete:** deleting a vendor/rider only removes that role when the account holds another live one (live vendor/rider profile, or customer with orders); deleting a customer who is also a vendor/rider is refused (409). Admin lists show "Also: Customer · Rider" via `otherRoles`.
- **A switched-to-customer vendor/rider gets an empty `Customer` row.** Never count those as customers: use `REAL_CUSTOMER` (customer-primary or has orders) in admin lists and analytics.
- **Notifications are role-tagged:** `notifyUser` payloads carry `role`, stored in `Notification.role` (null = every role). The inbox is scoped by the active role (`roleScope`). Tag every new `notifyUser` call for a vendor/rider/customer with `role`. Push `data.role` makes a tap switch to that experience first (mobile `usePushNotifications`).
- **Onboarding funnel events are unique per user + role** (an added role starts its own funnel). Broadcast audiences VENDORS/RIDERS also reach accounts that hold the profile.
- **No self-dealing:** a vendor/branch manager cannot order from their own business, and a rider cannot see or accept their own order or their own store's.
- **Apps:** mobile (`components/RoleSwitcher.tsx`, `app/become-role.tsx`, `AuthContext.switchRole/addRole`), web (`components/ui/RoleSwitcher.tsx`, `app/(shop)/become-role`; the BFF proxy already turns any response carrying `accessToken` into the httpOnly cookies), admin (`components/ui/OtherRoles.tsx`).

## Data intelligence, market intelligence and forecasts (admin Insights)

Ported from 4FG Monitor's data collation framework, Dec 2026, adapted to food/goods delivery. Decisions 2026-12-14: all four phases; **no extra sign-up questions** (so no customer type: segments like students/offices get no penetration figure); keep **only the text of searches that found nothing**. Never invent a figure: anything not collected shows "—" with the reason; no income inference. Every admin role reads; OPERATIONS changes; only SUPER_ADMIN exports (audited `DATA_EXPORTED`).
- **Phase 1** (migration `20261214100000_data_events`): `DataEvent` (`data_events`, common shape + `DataClass` ACTUAL/MEASURED/…/ESTIMATED/PREDICTED/EXTERNAL, ids only, unique `dedupeKey`) and `DataCollectionRun`. Catalogue `services/data/events.ts` (never rename an event; the collector refuses unknown names). Collector `services/data/collector.ts` reads records' own timestamps (users, onboarding_events, vendors, riders, menu items, orders + `order_events`, offers, credit, earnings, payouts, tickets); orders without `order_events` get only their current status, classed ESTIMATED. App analytics stay in `app_events` (counted, not copied). Job every 10 min over the last 3 h (`DATA_EVENTS_ENABLED=false` stops it); **after deploying run "Run a full collection" once**. KPIs `services/data/kpis.ts`, coverage register `register.ts` (**update it when a record is added**), quality `quality.ts`, dictionary from `Prisma.dmmf`. API `/api/v1/admin/data/*`.
- **Phase 2** (migration `20261214110000_data_phase2`): DB triggers write `menu_item_changes` (price, availability, stock) and `availability_changes` (vendors.isOpen, riders.isOnline); baseline rows dated the migration, never backdated; trigger columns default to `timezone('UTC', now())`. `search_misses` (server search with no results; cleaned text, no account, skipped for analytics-off users, emails/phones/links dropped; deleted with app_events retention). `users.signupChannel/Source/Campaign` set once at creation (`services/signupOrigin.ts`): web = `X-Client: web` from the website proxy, app = RN user agent, admin = admin-created. Website source/campaign come from the first landing (`gobuyme-web/lib/signupOrigin.ts`), **only after the visitor accepts the cookie notice** (privacy policy updated on web and mobile).
- **Phase 3** (migration `20261214120000_data_phase3_market`): `ExternalDataset`/`MarketDataPoint` (EXTERNAL), `MarketModel` (TAM/SAM/SOM per segment × stream × place × year; each input cites a figure or a written assumption, else 400 `NEEDS_SOURCE`; edit clears "checked"; summary uses country models, latest year only), `MarketOpportunity` (WON/DROPPED need an outcome), `MarketingSpend` → CAC. Pure rules `services/market/rules.ts`; DB `marketIntel.ts` (by state with HHI, affordability, penetration, signals, acquisition). Customers are placed in the state of the vendors they buy from most. API `/api/v1/admin/market/*` (audited `MARKET_DATA_CHANGED`).
- **Phase 4** (migration `20261214130000_data_phase4_forecasts`): `Prediction` with rule version, range, inputs and outcome. Rules `services/forecast/rules.ts` (REORDER, CHURN 60-day, STOCKOUT within 90 days, DEMAND_ORDERS 7-day per state, needs 4 weeks); `forecasts.ts` makes (honest `asOf` back-tests), resolves, reports accuracy per version, flags anomalies. Daily 04:00 Lagos (`FORECASTS_ENABLED=false` stops it). API `/api/v1/admin/forecasts/*`.
- **Raw SQL dates:** wrap Date params in `utc()` (`services/data/sqlTime.ts`); on a database session in Lagos time a bare Date param is compared an hour off.
- Admin pages `/data`, `/market`, `/forecasts` (shared UI `components/intel/`). Tests `services/__tests__/dataIntelligence.test.ts`.

## Guided tours + getting-started checklist

Built 2026-12-15. A spotlight walkthrough per role, plus a "Get started" list on vendor/rider dashboards.
- **Backend:** `TourProgress` (`tour_progress`, migration `20261215100000_tour_progress`), one row per user per tour. Catalogue + pure rules in `services/tours/rules.ts` (unit-tested, `__tests__/tours.test.ts`): ids `customer.home`, `customer.store`, `customer.checkout`, `customer.tracking`, `vendor.dashboard`, `vendor.menu`, `vendor.orders`, `vendor.earnings`, `vendor.promotions`, `vendor.hours`, `rider.dashboard`, `rider.jobs`, `rider.delivery`, `rider.earnings`, `admin.console`, `admin.vendors`, `admin.riders`, `admin.orders`, `admin.payouts`, `admin.settings`. **Never rename an id; raise `version` to offer a changed tour again.** API `GET /tours`, `PATCH /tours/:tourId` (`{status, step}`), `GET /tours/checklist`, all scoped to the token's active role.
- **Checklist is computed, never stored**, from real records (logo+cover, menu item, hours, payout account, ID / rider photo, documents, payout, gone online). Null for customers, staff and branch managers. Items carry a `target` key; each app maps it to its own route.
- **Steps live in each app**, pointing at that app's elements: mobile `components/tour/tours.ts` (in-house spotlight on react-native-svg, `<TourTarget id>`, `useAutoTour`), web `lib/tours.ts` (Driver.js, `data-tour="..."`), admin `components/tour/AdminTour.tsx` (Driver.js). Missing/hidden targets are skipped (or shown as a centred card on mobile). One id across mobile + web, so finishing on one counts on the other.
- **Replay:** Settings on mobile (all roles), vendor settings / rider profile / customer profile on web, admin Settings.
- When you add a dashboard element worth explaining, add a step in all three apps.
- **Screen tours + built-in help** (2026-12-19, owner's request: every feature should explain what it achieves). A screen tour runs the first time a screen opens and from a "?" button on it (mobile `runNow`, web `runTour`). Modals are out of the spotlight's reach, so forms and sheets carry their own help text instead. Vendor screens done (menu, orders, earnings, promotions, hours; branches and documents have help notes only). Helpers: mobile `components/tour/HelpBits.tsx` (`ScreenHelpButton`, `HelpNote`), web `components/tour/HelpBits.tsx` (`TourHelpButton`, `HelpNote`); a web step with `orCentred` shows centred when its element is missing. The menu shows labelled Drinks / Add-ons buttons, suggestion chips, Required/extra-price explanations, and after a food store (RESTAURANT/BAKERY) adds an item with none, a one-off "Add drinks or choices?" prompt. Copy lives in `gobuyme-mobile/utils/menuHelp.ts` and `gobuyme-web/lib/menuHelp.ts`; keep them in step. Rider screens done (jobs, active delivery, earnings; documents has a help note; the delivery tour only auto-starts before pickup). Website riders can now add a payout account on Earnings: `gobuyme-web/components/payout/PayoutAccountForm.tsx` is shared with vendor settings and looks the account name up from the bank. Customer screens done (store page with a "Drinks & choices" tag on items that have them, checkout, tracking; offers/deals have help notes; the mobile Offers "Apply" button now copies the code, since codes are only entered at checkout). Live ETAs on mobile rider and customer tracking come from `gobuyme-mobile/utils/eta.ts` (GPS distance at the backend's 5 min/km), never a fixed number. Admin done: page tours on Vendors, Riders, Orders, Payouts and Settings (`AdminTour.tsx` holds every admin tour; `useAdminAutoTour(id, enabled)`, `AdminTourHelpButton`). Admin Pay Now (a real, immediate Paystack transfer) shows only to super admins, asks for confirmation and shows errors. All five steps of the owner's plan are built.

## Staff editing a store on the vendor's behalf (admin)

Built 2026-12-23. On the admin Vendors page, the vendor detail lets OPERATIONS_ADMIN and SUPER_ADMIN add, edit, hide or delete menu items (photo, drinks, option groups), switch open/close mode, edit weekly hours and add or end temporary closures. SUPPORT_ADMIN can only view.
- Backend: `/api/v1/admin/vendors/:vendorId/manage/*` (`routes/adminVendorManage.routes.ts`) reuses the vendor's own controllers. `middleware/adminActAsVendor.ts` sets `req.vendorId`, which `actingVendorWhere` already honours, so the vendor's validation is unchanged.
- Every successful change writes an `AuditLog` row `ADMIN_VENDOR_EDIT` (entity `Vendor`, actor = the staff member). The owner and any branch manager get an `ADMIN_STORE_UPDATE` notification at most once per 30 minutes.
- Only the store itself is reachable here: never add payouts, plan tier, documents, branches, logins or orders to this router. There is no "sign in as vendor".
- Admin UI: `components/vendor/StoreManager.tsx` (`MenuItemEditor`, `StoreHoursEditor`), used by `VendorFullDetail.tsx` with `canEdit`.

## Fleet payouts (logistics companies own their riders' bank account)

Owner decision 2026-12-25. A logistics company owns the payout account for its whole fleet; it pays its riders on its own arrangements.
- A rider in a fleet (`Rider.companyId` set) cannot add a bank account: `POST /riders/me/payout-account` returns 403, `GET` returns null. An account saved before joining is kept, unused, and is used again if they leave.
- Each `Earning` records the fleet at delivery time (`Earning.companyId`, migration `20261225100000_company_payouts`), so joining or leaving later never moves money already earned. Earnings from before this change have no company and still go to the rider.
- Instant payout and admin Pay Now pay a fleet's earnings in one transfer to the company's account (`PayoutBatch.companyId`); independent riders are paid as before. Rules in `services/fleetPayout.rules.ts` (unit-tested).
- Admin delete (super admin, `DELETE /admin/companies/:id`): refused while the company is owed money or a fleet rider has a delivery in progress. Riders leave the fleet, open invites are revoked, the account is erased and the company row is kept (renamed) for history.
- Company endpoints: `GET/POST /company/me/payout-account` (POST needs MFA when enabled), `GET /company/me/payouts?days=` (owed, paid, per-rider totals, history). Riders see where they are paid via `payoutVia` on `/riders/me/stats` and `/riders/me/earnings`.
- Apps: mobile company tab `(company)/payouts` (`components/payout/BankAccountForm.tsx`), web `/company/payouts` (shared `PayoutAccountForm`), admin Payouts shows "Company" rows (`c_<id>`), admin Companies shows the masked account and amount waiting.

## Help centre (knowledge base) + Ask assistant

Built 2026-12-28, ported from 4FG Monitor.
- **Backend:** `HelpArticle`, `HelpSearch`, `HelpQuestion` (migration `20261228100000_help_centre`); pure rules `services/help/rules.ts` (body format: `## `, `- `, `1. `, `**bold**`, nothing else); starter articles `services/help/content.ts`, inserted once per slug and never overwritten, so **edit live wording in admin, not in the seed**. Public API `/api/v1/help` (list, search, article, feedback, `POST /ask`); staff `/api/v1/admin/help` (all admin roles read, OPERATIONS writes, SUPER_ADMIN switches Ask; audited). Tests `services/__tests__/help.test.ts`.
- **Ask** (`services/help/ask.service.ts`): answers only from published articles, `claude-haiku-5-5` with thinking off, off until `PlatformSetting.helpAskEnabled`; `HELP_AI_ENABLED=false` forces it off; `HELP_ASK_DAILY_CAP` (500). When off, over the cap or failing, it shows matching articles instead. Never send account or order data to it.
- **Apps:** web `app/(shop)/help/` (public, every role), mobile `screens/help/`, admin `/help-centre`.
- When a feature or rule changes, update the affected help article.

## Security notes

- All routes use Helmet + CORS
- Rate limiting via express-rate-limit
- Passwords hashed with bcryptjs
- JWT secrets in env (never in code)
- Paystack webhook signature verified server-side
- TIER_1 promo creation blocked at API level (403), not just UI
- Admin routes gated by role middleware (SUPER_ADMIN / OPERATIONS_ADMIN / SUPPORT_ADMIN)

---

## Deployment

| App | Target | Notes |
|---|---|---|
| Backend | Any Node host (Railway, Heroku, VPS) | Needs PostgreSQL + env vars |
| Mobile | EAS (Expo Application Services) | `eas build` for iOS/Android; `eas.json` configured |
| Admin | Netlify | `@netlify/plugin-nextjs` configured; `netlify.toml` present |
