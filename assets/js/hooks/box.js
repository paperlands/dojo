import { makeHook } from "../kernel/hook.js"

const Box = makeHook({
  mounted(arena) {
    this.on("initSession", (sess) => this.initSession(sess));
    this.on("mutateSession", (patch) => this.mutateSession(patch));
    this.onBlur = (e) => {
      if (e.target?.id !== "change-name") return;
      const name = e.target.value.trim();
      if (!name) return;
      this.mutateSession({ name });
    };
    if (this.el) arena.on(this.el, "blur", this.onBlur, true);
  },

  initSession(sess) {
    localStorage.setItem("session", JSON.stringify(sess));
  },

  mutateSession(patch) {
    let session = {};
    try {
      session = JSON.parse(localStorage.getItem("session") || "{}") || {};
    } catch {
      session = {};
    }
    for (const [key, val] of Object.entries(patch)) {
      if (val && typeof val === "object" && !Array.isArray(val) &&
          session[key] && typeof session[key] === "object") {
        session[key] = { ...session[key], ...val };
      } else {
        session[key] = val;
      }
    }
    localStorage.setItem("session", JSON.stringify(session));
  },
});

export default Box;
