# Online Ludo — your own game server

No accounts, no database, no extra packages. Just Node.js 18+.

## Run on your computer (to test)
    node server.js
Open http://localhost:3000

## Put it online free (Render)
1. Upload this folder to a new GitHub repository (server.js, package.json, public/index.html).
2. Go to https://render.com → New → Web Service → pick the repository.
3. Runtime: Node · Build command: (leave empty) · Start command: `node server.js` · Instance type: Free.
4. Click Create. You get a link like https://my-ludo.onrender.com — share that link with friends.

Free Render servers sleep after ~15 minutes unused; the first visit then takes up to a minute to load.
Railway, Fly.io, Koyeb or any VPS work the same way: run `node server.js` (it uses the PORT variable they provide).
