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
