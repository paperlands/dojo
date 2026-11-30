import "phoenix_html";

import { Socket } from "phoenix";
import { LiveSocket } from "phoenix_live_view";
import {hooks as colocatedHooks} from "phoenix-colocated/dojo"
import  Hooks  from "./hooks/index.js";

let csrfToken = document
  .querySelector("meta[name='csrf-token']")
  .getAttribute("content");

let liveSocket = new LiveSocket("/live", Socket, {
  longPollFallbackMs: 5000,

  heartbeatIntervalMs: 5000,
  params: () => {
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem("session") || "{}") || {};
    } catch (_) {
      stored = {};
    }
    let session = {...stored, active: true};
    return {
      _csrf_token: csrfToken,
      locale: (session.settings && session.settings.locale) ||
              Intl.NumberFormat().resolvedOptions().locale,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      timezone_offset: -new Date().getTimezoneOffset(),
      session: session
    };
  },
  metadata: {
    keydown: (event, element) => {
      return {
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
      };
    },
  },
    hooks: {...colocatedHooks, ...Hooks}
});

const FLOURISHES = Object.freeze({

});

window.addEventListener("phx:flourish", (event) => {
  const name = event.detail?.name;
  const run = name != null ? FLOURISHES[name] : null;
  if (typeof run !== "function") return;
  const el = event.detail?.to
    ? document.querySelector(event.detail.to)
    : document.body;
  if (!el) return;
  run(el, event.detail);
});

window.addEventListener("dojo:yoink", (event) => {
  if ("clipboard" in navigator) {
    const text = event.target.textContent;
    alert("Code copied!");
    navigator.clipboard.writeText(text);
  } else {
    alert("Sorry, your browser does not support clipboard copy.");
  }
});

liveSocket.connect();

liveSocket.enableDebug();

window.addEventListener("phx:live_reload:attached", ({ detail: reloader }) => {

  reloader.enableServerLogs();
  window.liveReloader = reloader;
});

window.liveSocket = liveSocket;
