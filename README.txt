HOLO CARD - SETUP GUIDE (Windows + Cloud)
=========================================

FOLDER LAYOUT (must look exactly like this)
-------------------------------------------
C:\Users\Admin\public\holo-card\
    package.json
    server.js
    .gitignore
    start-windows.bat
    README.txt
    public\
        card.html

Note: server.js and package.json go in "holo-card", NOT inside "public".
Only card.html goes inside "holo-card\public".
Code uses relative paths, so the folder can be anywhere.


PART A - RUN ON YOUR LAPTOP (testing)
-------------------------------------
1. Install Node.js 18 or newer from nodejs.org (LTS). Restart the PC.
2. Check: open Command Prompt and type:  node -v   (should show v18 or higher)
3. Easiest: double-click  start-windows.bat
   OR in Command Prompt:
       cd C:\Users\Admin\public\holo-card
       npm install
       npm start
4. Open in browser:
       http://localhost:3000/c/pietrader      (the card)
       http://localhost:3000/og/pietrader.png (WhatsApp card picture)
       http://localhost:3000/admin?key=change-me  (dashboard)
5. Stop server: Ctrl + C in the window.
Note: phone location needs HTTPS, so test location after cloud deploy (Part C).


PART B - PUT CODE ON GITHUB
---------------------------
1. github.com -> sign up / log in -> "+" -> New repository
   Name: holo-card -> Public or Private -> Create repository.
2. Click "uploading an existing file".
3. Open C:\Users\Admin\public\holo-card in Explorer and drag in:
   package.json, server.js, .gitignore, start-windows.bat, README.txt
   AND the whole "public" folder.
   DO NOT upload "node_modules" or "visits.json".
4. Click "Commit changes".
5. Check on GitHub that you see  public/card.html  (folder kept).


PART C - DEPLOY ON RENDER (free, no credit card)
------------------------------------------------
1. render.com -> Get Started -> Sign up with GitHub.
2. Dashboard -> New + -> Web Service -> connect the "holo-card" repo.
3. Fill in:
     Name:            pietrader-card (this becomes your link name)
     Region:          Singapore (closest to India)
     Branch:          main
     Root Directory:  (leave empty)
     Runtime:         Node
     Build Command:   npm install
     Start Command:   npm start
     Instance Type:   Free
4. Environment Variables -> Add:
     ADMIN_KEY      = your own secret password
     RADIUS_METERS  = 1500   (optional)
5. Click "Deploy Web Service". Wait till status shows "Live" (2-5 min).
6. Your links:
     Card:      https://pietrader-card.onrender.com/c/pietrader
     Dashboard: https://pietrader-card.onrender.com/admin?key=YOUR_ADMIN_KEY
     Health:    https://pietrader-card.onrender.com/health  (shows "ok")


PART D - USE IT
---------------
1. Open the card link once in your own browser first (wakes the free server).
2. Send ONLY the link on WhatsApp. WhatsApp shows the card picture,
   name and "Tap to view the business card".
3. Customer taps -> card opens -> taps "Show nearby offers" -> taps Allow.
   Customer sees "Thank you" instantly.
4. Open your dashboard: visitor, map link, nearest landmark with distance,
   nearest hospital, nearest bus stop, score /100.
   "Processing... refresh" = wait 5-10 seconds and refresh.


CHANGING THINGS
---------------
- Your real phone/email: edit the "pietrader" entry in server.js.
- New client: in server.js inside "clients", copy the pietrader block,
  rename the key (e.g. abc) and change details. Link = /c/abc
- Importance: edit WEIGHTS in server.js (hospital 5, busStop 3, landmark 2).
- After any change: upload the changed file on GitHub (Add file -> Upload,
  same name replaces it) -> Commit. Render redeploys automatically.
- WhatsApp caches the preview: after changing a card send /c/pietrader?v=2


FREE PLAN LIMITS
----------------
- Server sleeps after 15 min idle; first open takes ~1 minute.
- Saved visits are lost on restart/redeploy (fine for testing;
  add a database for real use).
- If Render asks for a card, use Back4app (also no card).
- Location is taken only when the visitor taps Allow.
