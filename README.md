# Secret Santa

People tap their name (or "Add me"), make up a code, and build a wishlist of at least
4 ideas. Takealot links show the item's name, picture and price. When the organiser draws
names, everyone unwraps who they're buying for and sees that person's wishlist.

- **Sign-up page:** `index.html`
- **Organiser page:** `admin/` (needs the organiser code). Shows who has joined and whose
  wishlist is ready. The organiser can add people by name (they make up their own code on
  their first visit), fix names, reset forgotten codes, remove people, and draw or undo the
  draw. It never shows who has whom.
- **Changes after the draw** keep everyone in one circle. Removing someone hands their person
  to whoever was buying for them. Adding someone slots them in through a giver who hasn't
  opened their gift yet. Only that one giver's person changes, and they see a "Plans changed"
  note and unwrap again.

## How it's built

- Static site (no build step) on GitHub Pages: `index.html`, `app.js`, `admin/`, `admin.js`,
  `shared.js`, `styles.css`.
- Data in Supabase (the bible-guesser project, `config.js`). Tables live in the private
  schema `santa`; the site only calls the `public.santa_*` functions in
  `supabase/setup.sql`, which check each person's sign-in token or the organiser code.
  Matches are stored encrypted. The draw puts everyone in one circle, so nobody gets
  themselves and no two people swap with each other.

## Setting up the database

Paste `supabase/setup.sql` into Supabase → SQL Editor → Run, after replacing
`__ADMIN_CODE__` with the organiser code you want. Running it again keeps all data. It adds
any new columns and replaces the functions and the organiser code. Run it again after every
change to `setup.sql`.

## Working on it locally

```
npm install
npm test        # runs setup.sql in PGlite and checks the whole flow, including the circle
npm run test:ui # clicks through both pages in headless Edge against a fresh local server
npm run dev     # http://localhost:8787, organiser code: local-admin
```

On localhost the site talks to the dev server's in-memory database, not Supabase.
`node dev/shots.mjs` (with the dev server running) saves phone and desktop screenshots.
