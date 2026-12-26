# Sideboard

Match tracker and deck builder for Pokémon TCG, Yu-Gi-Oh and Star Wars Unlimited. A plain website, for PC and phone.
Your data is kept in the browser of each device, and syncs through a Supabase project if you set that up.

## Putting it online

1. Put these files in a GitHub repository. Free accounts need it to be public for Pages. Your decks and matches are never in it.
2. In the repository: Settings > Pages > Source "Deploy from a branch", branch `main`, folder `/docs`, Save.
3. Open the address it shows. On a phone, use Share > Add to Home Screen, and always open it from there: on iPhone the Home Screen app and Safari keep separate data.

## Syncing

1. Make a free project at supabase.com.
2. SQL Editor > New query: paste `supabase/setup.sql`, Run.
3. Authentication > Sign In / Providers: keep "Allow new users to sign up" on, so people can make their own account in the app. For only yourself, turn it off and add your account under Authentication > Users (tick "Auto Confirm User").
4. Same page, Email: turn "Confirm email" off, unless you set up your own email service (SMTP). Supabase's built-in email only reaches members of your Supabase project.
5. Copy the Project URL and the **publishable** key (Project Settings > API Keys) into `docs/config.js`. Both are safe to publish. Never use the secret key.
6. In the app, on each device: Data > create an account, or sign in.

Every device keeps a full copy and works offline. If the same thing is changed on two devices, the later change wins.
Supabase pauses free projects after about a week without use. Nothing is lost: press Resume in its dashboard and the app catches up.

## Bringing in older data

In the app: Data > Open a backup or database. It takes a Sideboard backup (.json), or a copy of a .db file with the tracker's tables.

## Working on it

- `docs/` is the site. `docs/js/platform.js` is the ground under it (database, files, web requests); `sync.js` does syncing; the rest is the tracker.
- `npm install`, then `npm run build` (styles, from `src/`), `npm test`, `npm run serve` (http://localhost:8123).
- When a file is added to `docs/`, add it to the list in `docs/sw.js` too.
- The card lists in `docs/data/` are made by the scripts in `scripts/`; a GitHub Action refreshes them weekly. Yu-Gi-Oh's is downloaded by the app from YGOPRODeck once and kept for 14 days.
- No banlist checks: left out on purpose.

## Sources

Pokémon cards: [TCGdex](https://github.com/tcgdex/cards-database) (MIT), with gaps filled from [pokemon-tcg-data](https://github.com/PokemonTCG/pokemon-tcg-data). Yu-Gi-Oh: YGOPRODeck. Star Wars Unlimited: swu-db.com. Pokémon pictures: Limitless.
Built with sql.js, daisyUI and Tailwind CSS (MIT) and Space Grotesk (OFL). Card names, text and pictures belong to their publishers; this is an unofficial tool.
