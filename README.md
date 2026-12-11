# Compound Money

Your own private money app: net worth, spending, budgets, investments, loans, savings goals and trips, filled in automatically from your bank accounts. It runs on your phone like a regular app.

Nobody hosts this for you and nobody else sees your data: you get your own copy, in your own free accounts, connected to your banks through your own Plaid account.

## Set it up by pasting one prompt

You don't need to code. Claude does the clicking; you only sign in, paste two keys, and choose a password.

1. Open Claude: the **Claude in Chrome** extension is best, because Claude can then click for you. The Claude desktop app or plain claude.ai work too. If Claude can't click yet, the prompt has it tell you how to turn that on, or it guides you click by click instead.
2. Copy the whole box below (the copy button is at its top right) and paste it into Claude.
3. Follow along. It takes about 20 minutes, and Claude tells you each time it needs you.

```text
Set up my own copy of Compound Money, a private budgeting and net worth app, and get it working for me. I don't code and I'm new to AI, so do as much as you can yourself and tell me in plain words when you need me. The guide is https://github.com/ctrang-git/compound-money#readme.

BEFORE WE START
- Check whether you can see and click in my web browser. If you can't, tell me in a few plain steps how to turn that on where I'm talking to you: in Chrome, install the "Claude in Chrome" extension from the Chrome Web Store, sign in with my Claude account and pin it, then open it and paste this prompt again; in the Claude desktop app, turn on its computer control and allow Google Chrome when it asks. If I'd rather not, or it isn't available to me, say so and guide me click by click instead. Nothing else needs to be connected.
- When you first open a site (dashboard.plaid.com, vercel.com, github.com, my app's address), you may need my permission to act there. Tell me when to allow it.

HOW TO WORK WITH ME
- If you can control my web browser, do the clicking and reading yourself, one step at a time, and tell me in a sentence what you're doing. If you can't, guide me instead: one or two actions at a time, naming each button exactly, and wait for me to say "done".
- Stop and hand over to me whenever a step needs me to: sign in to an account, create an account or confirm my email, copy and paste a key, choose or type a password, or use my phone. Tell me exactly what to type where, then wait.
- Never ask me to paste a key or password into this chat, and never type, read out, or take a screenshot of one yourself. If my keys or passwords are visible on screen, look away from that part of the page.
- Use plain words. If you must use a term like "environment variable", say "a setting Vercel keeps for the app".
- What I'll end up with: a web address for my app, a password I chose, and the app on my phone's home screen. We try it with Plaid's practice banks first, then switch to my real banks (Step 6), which often works the same day.

STEP 1. PLAID (the service that connects to banks)
1. Open https://dashboard.plaid.com/signup. If I already have a Plaid account, open https://dashboard.plaid.com instead and ask me to sign in. If not, I create one (you hand over to me). Plaid may ask for a company name and what I'm building: tell me to put my own name and "a personal budgeting app for my own accounts".
2. Open https://dashboard.plaid.com/developers/keys. Tell me to find two things there and keep the tab open: the "client_id", and the secret in the "Sandbox" row. Don't reveal or read the secret yourself. Then go straight on to Step 2: I paste them in at Step 2.5.

STEP 2. DEPLOY (Vercel runs the app; Neon stores its data; both free)
1. Open this link: https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fctrang-git%2Fcompound-money&project-name=compound-money&repository-name=compound-money&env=PLAID_CLIENT_ID%2CPLAID_SECRET&envDescription=Paste%20the%20client_id%20and%20the%20Sandbox%20secret%20from%20dashboard.plaid.com%20%E2%86%92%20Developers%20%E2%86%92%20Keys.&envLink=https%3A%2F%2Fgithub.com%2Fctrang-git%2Fcompound-money%23if-you-set-it-up-yourself&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%5D
2. If Vercel asks me to sign in, I click "Continue with GitHub" (hand over: I sign in, or create a free GitHub account if I don't have one, and allow Vercel when GitHub asks).
3. "New Project" shows a "Private Repository Name" box with a lock (it's private). Leave everything as it is and click "Create". If it says the name is taken, add "-2" to the end and click "Create" again.
4. Under "Add Products", Neon is listed. Click "Add". Leave every setting as it is (the region, any switches, and the "Free" plan). Click "Continue", then "Create", then "Done". Wait a few seconds until Neon shows a checkmark and the boxes under "Add Environment Variables" turn on.
5. Hand over to me: paste the client_id into the PLAID_CLIENT_ID box and the Sandbox secret into the PLAID_SECRET box, then click "Deploy". (Vercel shows them in plain text, so don't look at those boxes once I've typed.)
6. Wait until Vercel shows "Deployed to Production" (or "Congratulations") with a picture of the app; it usually takes under two minutes. If it sits on "Preparing deployment…" for more than five minutes, tell me and check the guide's troubleshooting table.

STEP 3. OPEN THE APP
1. Click the picture of the app (or "Visit" under it); the app opens in a new tab. The address looks like https://compound-money-something.vercel.app. Tell me the address and ask me to bookmark it.
2. The first screen says "Your app is ready" and asks for a password. Hand over: I choose a new one I'll remember (10 or more characters; if Chrome offers a saved password, I ignore it) and type it twice, then press "Save and open". If instead it says "Almost there", read what it lists and help me fix exactly that, then press "Check again".

STEP 4. ADD A PRACTICE BANK
1. On the first screen ("Add your first bank", in the Net worth tab), click "Add a bank account". Plaid's window opens.
2. If Plaid first asks for a phone number, click "Continue without phone number". Search for "First Platypus" and pick the plain "First Platypus Bank" (not the "OAuth" ones). Hand over: I sign in with username user_good and password pass_good (Plaid's practice login, not my real one), then I click through Plaid's screens until its window closes. The last one says the app "is building something new" and asks me to "Share data": that's normal for a personal app, and I click it. If Plaid then offers to "Connect faster next time", I click "Finish without saving".
3. Give it up to half a minute after Plaid closes: the screen still says "Add your first bank" while it saves, then accounts, balances and a net worth appear. Purchases follow within a minute (press "Sync" at the top if Spending is still empty). Show me around in a few sentences: Net worth, Investments, Spending (purchases sorted into categories; anything unsure waits in Needs review, and filing one teaches the app), and Plan (savings goals and trips).

STEP 5. PUT IT ON MY PHONE
Hand over: on my phone I open the app's address and sign in with my password, then:
- iPhone (Safari): Share → Add to Home Screen → Add.
- Android (Chrome): ⋮ → Add to Home screen (or Install app).
It then opens from its own icon like any app.

STEP 6. MY REAL BANKS
1. Open https://dashboard.plaid.com/developers/keys. If there's a Production secret, go on. If Plaid asks me to request Production access first, hand over to me for that form (personal budgeting app, my own accounts) and wait until it's granted.
2. In Plaid → Build → API, next to "Allowed redirect URIs" click "Configure", then "Add new URI", type my app's address followed by /money/oauth (for example https://compound-money-something.vercel.app/money/oauth), and click "Save changes". Leave any address already there. You can type this one yourself: it's an address, not a key. Plaid then asks for my Plaid password: hand over to me for that. Banks that sign you in on their own website need this address.
3. In my app: Net worth → the gear → "Remove" next to each practice bank, then "Disconnect" to confirm.
4. In Vercel: my project → Environment Variables (in the left sidebar, or under Settings) → PLAID_SECRET → ⋯ → Edit (orange "Needs Attention" labels on that page are normal). Hand over: I paste the Production secret from Plaid → Build → Keys and click "Save". Then Deployments → the top one → ⋯ → Redeploy, and "Redeploy" again in the box that opens.
5. In my app, "Add a bank account" now shows my real banks; I sign in to mine.
6. If my bank is missing (Chase especially) or won't finish signing in: in the Plaid dashboard, help me complete the company profile and, if offered, the security questionnaire. Some big banks only appear after those, and Plaid's review of them can take a while.

IF SOMETHING GOES WRONG
Read the guide's "If something goes wrong" table (https://github.com/ctrang-git/compound-money#if-something-goes-wrong) and the app's own screen, tell me in one sentence what it means, and do or tell me the one next step.

Start with Step 1: ask me whether I already have a Plaid account.
```

**What it costs:** Vercel (runs the app) and Neon (stores its data) are free at personal scale. Plaid is free too: practice banks cost nothing, and Plaid's free allowance of real-bank connections (10) covers linking your own banks.

---

## If you set it up yourself

The same steps, without Claude.

**1. Plaid keys.** Create an account at [dashboard.plaid.com/signup](https://dashboard.plaid.com/signup) (for company, put your own name; for use case, "a personal budgeting app for my own accounts"). Open **Build → Keys** and keep the page open: you need the **client_id** and the **Sandbox** secret.

**2. Deploy.** Click this button:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fctrang-git%2Fcompound-money&project-name=compound-money&repository-name=compound-money&env=PLAID_CLIENT_ID%2CPLAID_SECRET&envDescription=Paste%20the%20client_id%20and%20the%20Sandbox%20secret%20from%20dashboard.plaid.com%20%E2%86%92%20Developers%20%E2%86%92%20Keys.&envLink=https%3A%2F%2Fgithub.com%2Fctrang-git%2Fcompound-money%23if-you-set-it-up-yourself&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%5D)

- Sign in with **Continue with GitHub** (it helps you make a free GitHub account if you need one).
- On **New Project**, leave everything as it is and click **Create**. The lock means your copy is private.
- Under **Add Products**, Neon is listed: click **Add**, leave every setting as it is (region, switches, the **Free** plan), click **Continue**, **Create**, then **Done**. Wait until Neon shows a checkmark and the boxes below turn on.
- Paste your **client_id** into `PLAID_CLIENT_ID` and your **Sandbox secret** into `PLAID_SECRET`. Vercel shows them in plain text, so don't share your screen here. Click **Deploy** and wait for "Deployed to Production" (or "Congratulations"), usually under two minutes.

**3. Open the app.** Click the picture of your app (or **Visit**); it opens in a new tab. Its address looks like `compound-money-something.vercel.app`: bookmark it. The first screen asks you to **choose a password** (10+ characters, one you haven't used elsewhere; ignore any saved password Chrome offers).

**4. Add a practice bank.** Tap **Add a bank account**. If Plaid asks for a phone number, choose **Continue without phone number**. Search for First Platypus, pick the plain **First Platypus Bank** (not the OAuth ones) and sign in with username `user_good`, password `pass_good`. Those are Plaid's practice login, not yours. Plaid's last screen says the app "is building something new": that's normal for a personal app, so press **Share data**. Your test accounts and net worth appear, and spending follows within a minute (press **Sync** if not). If Plaid offers to "Connect faster next time", choose **Finish without saving**; the app then takes up to half a minute to fill in.

**5. Put it on your phone.** Open the address on your phone and sign in, then:
- **iPhone (Safari):** Share → **Add to Home Screen** → **Add**.
- **Android (Chrome):** ⋮ → **Add to Home screen** (or **Install app**).

**6. Switch to your real banks** (when you're ready):
1. Open Plaid → **Build → Keys**. If there's a **Production** secret, you're set. If Plaid asks you to request Production access first, fill in that form (personal budgeting app, your own accounts). Many new accounts can connect real banks right away.
2. In Plaid → **Build → API**, next to **Allowed redirect URIs** click **Configure** → **Add new URI**, and add your app's address followed by `/money/oauth` (then **Save changes**; Plaid asks for your Plaid password), for example `https://compound-money-something.vercel.app/money/oauth`. Banks that sign you in on their own website (Chase, Capital One, Bank of America and others) need it to work from your phone. The app also shows you this exact address when it's needed.
3. In the app: Net worth → ⚙︎ → **Remove** each practice bank, then **Disconnect**.
4. In Vercel → your project → **Environment Variables** (in the left sidebar, or under Settings), edit `PLAID_SECRET` (⋯ → **Edit**; orange "Needs Attention" labels there are normal) and paste your **Production** secret. Then **Deployments** → the top one → **⋯** → **Redeploy**, and **Redeploy** again in the box that opens. The app notices the switch by itself.
5. **Add a bank account** now lists real banks. History fills in over a few minutes, up to two years where your bank allows.
6. If your bank is missing (Chase especially) or won't finish signing in, complete Plaid's **company profile** and, if offered, the **security questionnaire**. Some big banks only appear after those, and their review can take a while.

---

## Everyday use

- **It updates itself.** Plaid tells the app when new transactions arrive, and it also checks once a day. **Sync** (top of Net worth) pulls right away.
- **Spending sorts itself.** Purchases go into categories by type. Anything it's unsure of waits in **Needs review**: file it once and that store's later purchases follow. Rename, recolor or add categories under Spending → Categories.
- **Cards and loans** show their APR, minimum payment and due date when your bank reports them.
- **Banks ask you to sign in again** every so often. A notice appears on Net worth with **Reconnect**.
- **Hide balances** with the eye on the Net worth card.

## If something goes wrong

| What you see | What to do |
|---|---|
| **Almost there** with a list | Something's missing. Do exactly what it lists, then press **Check again**. Settings changed in Vercel need a **Redeploy** (Deployments → the top one → ⋯ → Redeploy). |
| "PLAID_CLIENT_ID / PLAID_SECRET don't work together" | Copy both again from Plaid → Build → Keys; look for a missing character or an extra space. |
| Stuck on "Preparing deployment…" for over five minutes | Refresh the page. If your copy on GitHub is still empty, start again from the Deploy button. |
| "Sign in first" right after choosing your password, even after signing in again | Your copy is from before a fix: **Redeploy** (Deployments → the top one → ⋯ → Redeploy), then sign in. |
| Forgot your password | In Vercel → Environment Variables, add `APP_PASSWORD` with a new password, then Redeploy and sign in with it. |
| A big bank is missing or fails on your phone | Do Step 6.2 (the redirect address) and 6.6 (Plaid's company profile and security questionnaire). |
| A bank keeps asking you to sign in | Tap **Reconnect** and sign in. If it repeats right after a fresh link, remove the older copy of that bank in Settings. |
| Nothing new for days | Tap **Sync**. If a bank shows an error, Reconnect it. |
| A bank "didn't sync because of a problem in this app" | Tap **Sync** once. If it stays, it's a bug in the app rather than your bank: Reconnect won't help. Open an issue at github.com/ctrang-git/compound-money/issues. |

When asking Plaid for help, include the **request id** the app shows in its error message.

## Privacy and safety

- **Your data stays yours.** Transactions and balances live only in your own Neon database. The app only reads (transactions, investments, loans); it can never move money.
- **Bank access is encrypted.** The key Plaid issues for each bank is encrypted before it's saved and never reaches your phone or browser. You type your bank password into Plaid, never into this app.
- **Your password protects everything.** Anyone with your app's address and password could see your finances, so use one you don't use anywhere else. After 10 wrong tries in 15 minutes, sign-in pauses.

## Getting updates

When a new version comes out, follow the update note in the release. Vercel redeploys on its own and your data stays put.

---

<details>
<summary><b>For developers</b></summary>

- **Stack.** React + TypeScript (Vite) PWA in `src/`; one Node function in `server/` (router, Plaid sync, webhooks, Postgres via `pg`); pure money logic in `shared/`. `scripts/build.mjs` emits Vercel's Build Output API (`.vercel/output`), so the function runs exactly as bundled; the daily cron is in its `config.json`.
- **Settings.** Only `PLAID_CLIENT_ID` and `PLAID_SECRET` are required. Optional overrides: `PLAID_ENV` (otherwise detected from the keys), `APP_PASSWORD` (overrides the password chosen in the app; the reset path), `APP_SECRET` (otherwise generated and kept in the database; set it only before linking banks), `DATABASE_URL`.
- **Local.** `cp .env.example .env`, put Sandbox keys in with `plaid keys write --env sandbox --gitignore`, then `npm install` and `npm run dev`. With no `DATABASE_URL` it uses PGlite (embedded Postgres) in `.data/`.
- **Tests.** `npm test` (unit tests, an end-to-end server test on in-memory Postgres with a faked Plaid, and a first-run test); `npm run typecheck`.
- **Database.** `server/schema.ts` is the whole schema, idempotent; it runs on the first request after a deploy. Bump `SCHEMA_VERSION` when you change it.
- **Plaid.** `PLAID_PLAN.md` records the product choices and integration rules followed. Webhooks are verified (ES256 JWT + body hash) at `/api/plaid/webhook`.
- **The prompt.** `SETUP-PROMPT.md` is the source of the prompt in this README; a test keeps the two identical.

</details>
