# Who's that?

<span style="color:#8b949e">Run: Friday, December 18, 2026, 8:54 PM MST</span>

Pause Netflix or HBO Max on your iPhone and press one button. You get the cast of the episode you're watching, with photos and character names. Guest stars come first, because they're usually the "who *is* that?" face. Tap anyone to see their age, a short bio and what else they've been in.

## How it works

The iPhone can't see the video itself. Netflix and HBO Max black it out of every screenshot. The text on the paused screen (show title, season and episode) isn't blacked out, though:

1. The **whos-that** Shortcut takes a screenshot, reads its text, and opens the page with that text.
2. The page (`index.html`, `app.js`) finds the show and episode in the text. It then gets that episode's cast from [TMDB](https://www.themoviedb.org), a free movie and TV database.
3. Each actor's photo is the one most like how they looked on screen. Each photo carries a label saying which kind it is:
   - **In the show:** a photo of the actor in character, from [TVmaze](https://www.tvmaze.com), a free TV database. It may come from a later season.
   - **2016 photo** (or another year): a dated photo from [Wikimedia Commons](https://commons.wikimedia.org), taken within about two years of filming.
   - No label: TMDB's current headshot, used when neither of the above exists.

## One-time setup

1. **Get a TMDB key (free).** Make an account at themoviedb.org, then go to *Settings → API* and request a key (choose Developer, personal use). Copy the long **API Read Access Token**. The page asks for it the first time and keeps it in Safari on your phone.
2. **Install the Shortcut.** Get `shortcut/whos-that.shortcut` onto the iPhone: AirDrop it from the Mac, or open it on the Mac if your shortcuts sync through iCloud. Tap **Add Shortcut**.
3. **Put it on a button.**
   - Action button (iPhone 15 Pro and later): *Settings → Action Button →* swipe to **Shortcut** *→ whos-that*
   - Any iPhone: *Settings → Accessibility → Touch → Back Tap → Double Tap → whos-that* (then tap the back of the phone twice).
4. The first time you run it, iOS asks whether the Shortcut may open the page. Choose **Always Allow**.

## Using it

Pause the show and tap the screen once so the title and episode are showing, then press the button. If it picks the wrong show, tap **Wrong show?** and search. You can also change the season and episode by hand.

## If the Shortcut file won't import

Build it in the Shortcuts app with these four actions, in order:

1. **Take Screenshot**
2. **Extract Text from** *Screenshot*
3. **URL Encode** *Text from Image*
4. **Open URLs**: `https://russellane.github.io/whos-that/#ocr=` followed by *URL Encoded Text*

## Rebuilding the Shortcut

```
python3 shortcut/make_shortcut.py https://russellane.github.io/whos-that/ /tmp/unsigned.shortcut
shortcuts sign --mode anyone --input /tmp/unsigned.shortcut --output shortcut/whos-that.shortcut
```

Cast data and photos come from TMDB. This app uses the TMDB API but is not endorsed or certified by TMDB.
