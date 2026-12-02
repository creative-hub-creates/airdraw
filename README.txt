FINGER DRAW CAMERA
==================
Files (keep together in the same folder):
  index.html  - page layout
  style.css   - design
  script.js   - camera, drawing and hand tracking
  standalone.html - all-in-one version (same app in a single file)

HOW TO RUN
The camera only works from an https:// link or from localhost.
On a Windows PC you can simply double-click index.html (or standalone.html)
and open it in Chrome or Edge. Phones need an https:// link (see below).
Do NOT open it inside the Teams / OneDrive / SharePoint preview - the camera is blocked there.

Option A - Netlify Drop (easiest, free)
  1. Go to https://app.netlify.com/drop
  2. Drag this whole folder onto the page
  3. Open the https link it gives you on your PC or phone

Option B - GitHub Pages
  Upload the files to a repository, then turn on Pages in Settings.

Option C - Test on your PC
  1. Open a terminal in this folder
  2. Run:  python -m http.server 8000
  3. Open  http://localhost:8000  in Chrome or Edge

BROWSERS
  Windows / Android : Chrome or Edge
  iPhone / iPad     : Safari (iOS 15 or later)
  An internet connection is needed to load hand tracking.

HOW TO DRAW
  Screen     : draw on the screen with finger / mouse / stylus at any time
  Air mode   : point your index finger to draw, make a fist to stop
               (other options: 1 finger draw / 2 fingers move, or Pinch)
               A hand outline appears when your hand is detected;
               the ring turns GREEN when the pen is drawing.
  Glitter    : tap the ✨ Glitter button for a sparkly marker that twinkles
               (tap again to go back to the normal pen)
  Tools      : colours, brush size, eraser, undo, clear, switch camera,
               hide camera, save picture

TROUBLESHOOTING (message shown under the Start button)
  "Camera access was blocked"  -> allow camera in the address-bar icon / device settings, reload
  "used by another app"        -> close Teams/Zoom/Camera app and retry
  "needs a secure page"        -> use https:// link or localhost
