// Visitor analytics (the owner, Oct 29: "give me a way to track metrics, like
// amount of visits, and which buttons were clicked. Get as much information
// as you can. Make this only accessible to me"). PostHog, chosen by the owner,
// with screen recordings on. The data lives in the owner's PostHog project;
// only someone signed in to it can see it.
//
// What it collects: a pageview per visit (referrer, country, device, browser,
// screen, UTM tags), every click (PostHog's autocapture), scroll depth and
// time on page (on leaving), rage clicks, screen recordings, and the site's
// own events below: which page of the site is on screen (`section_view`),
// which card's modal opened and for how long (`modal_open`, `modal_close`),
// which gallery item was picked (`gallery_view`).
//
// Only PRODUCTION counts: aadhav.dev, not the GitHub Pages development copy
// or a local build. The owner's own visits: open aadhav.dev/?notrack once on
// each device and browser (remembered there; ?track undoes it).
//
// Kept off the opening (src/opening.js): the library loads once the window
// has loaded and the browser is idle, and the recorder, whose first full-page
// snapshot is a long task, starts only when the opening is over and the page
// is still. Events before the library has loaded wait in a queue.
// Measured (Firefox, 1440x900, a 464-frame scroll down the whole page, three
// runs each): frames over 20 ms ~67 without analytics, ~72 with it but no
// recorder, ~85 with the recorder (p50 / p90 unchanged, 17.1 / 33.2). The
// recorder is what costs; the owner chose recordings.
// Tested end to end with a stand-in key through `wrangler dev`, the
// requests intercepted: pageview, section views, clicks, modal open/close,
// gallery, page leave and the recording all sent. Headless browsers set
// navigator.webdriver, and PostHog drops a bot's events: hide it to test.
import { whenOpened } from './opening';

// the project's public key (it can only SEND events, not read them)
const KEY = '';
// requests go through aadhav.dev itself (worker/index.js), so content
// blockers that know PostHog's own domain do not drop them
const API = '/ingest';
const UI = 'https://us.posthog.com';

const OPT_OUT = 'analytics-off';
let ph = null;
let on = true;     // false: not counted here, drop events
const queue = [];

function wanted() {
  if (!KEY || location.hostname !== 'aadhav.dev') return false;
  const q = new URLSearchParams(location.search);
  try {
    if (q.has('notrack')) localStorage.setItem(OPT_OUT, '1');
    if (q.has('track')) localStorage.removeItem(OPT_OUT);
    return localStorage.getItem(OPT_OUT) !== '1';
  } catch { return true; }
}

export function track(event, props) {
  if (ph) ph.capture(event, props);
  else if (on && queue.length < 50) queue.push([event, props]);
}

export function startAnalytics() {
  if (!wanted()) { on = false; queue.length = 0; return; }
  const go = () => {
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1));
    idle(async () => {
      const { default: posthog } = await import('posthog-js');
      posthog.init(KEY, {
        api_host: API,
        ui_host: UI,
        person_profiles: 'identified_only',
        capture_pageview: true,      // the first load only; the hash changes are `section_view`
        capture_pageleave: true,     // with scroll depth
        autocapture: true,
        rageclick: true,
        // no scroll-depth listener: it measured ~7 more slow frames in a
        // 464-frame scroll here, and `section_view` already says how far
        // down a visitor got (every page is one screen)
        disable_scroll_properties: true,
        disable_session_recording: true,   // started below, after the opening
        session_recording: { maskAllInputs: true, recordCanvas: false },
      });
      ph = posthog;
      for (const [e, p] of queue.splice(0)) ph.capture(e, p);
      whenOpened(() => ph.startSessionRecording());
    }, { timeout: 4000 });
  };
  if (document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true });
}
