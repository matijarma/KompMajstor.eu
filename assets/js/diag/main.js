import * as session from "./session.js";
import * as motion from "./motion.js";
import * as api from "./api.js";
import * as radial from "./radial-map.js";
import * as pain from "./pain-card.js";
import * as timeline from "./timeline-slider.js";
import * as synthesis from "./synthesis.js";

const TOTAL_STAGES = 6;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const app = $("#diagApp");
if (!app) {
  console.warn("[diag] diagApp container missing — abort");
} else {
  motion.applyMotionAttr(app);
  bootstrap();
}

function bootstrap() {
  const stages = $$(".diag-stage", app);
  const progressSteps = $$(".diag-progress__step");
  const progressLabel = $("#diagProgressLabel");

  let current = 0;
  function go(to) {
    current = Math.max(0, Math.min(TOTAL_STAGES - 1, to));
    stages.forEach((s) => s.setAttribute("data-active", s.dataset.stage == String(current) ? "true" : "false"));
    progressSteps.forEach((step, i) => {
      step.setAttribute("data-state", i < current ? "done" : i === current ? "active" : "");
    });
    if (progressLabel) progressLabel.textContent = `korak ${current + 1} / ${TOTAL_STAGES}`;
    app.setAttribute("data-stage", String(current));
    // Scroll to top of stage for clarity
    const stageEl = stages.find((s) => s.dataset.stage == String(current));
    if (stageEl) stageEl.scrollIntoView({ behavior: motion.isMotionOn() ? "smooth" : "auto", block: "start" });

    if (current === 5) {
      // Synthesis stage: render captcha late (tokens expire in ~5 min) and trigger LLM call
      ensureTurnstile();
      runSynthesis();
    }
  }

  // Universal nav buttons
  stages.forEach((stage) => {
    stage.querySelectorAll('[data-action="next"]').forEach((btn) => {
      btn.addEventListener("click", () => go(current + 1));
    });
    stage.querySelectorAll('[data-action="back"]').forEach((btn) => {
      btn.addEventListener("click", () => go(current - 1));
    });
  });

  // ---- Stage 1: Radial map ------------------------------------------------
  const nextBtn1 = $("#diagNextBtn");
  radial.init({
    board: $("#diagRadialBoard"),
    marker: $("#diagRadialMarker"),
    readout: $("#diagRadialReadout"),
    onChange: (ctx) => {
      session.set("context", ctx);
      if (nextBtn1) nextBtn1.disabled = false;
      const hint = nextBtn1?.parentElement?.querySelector(".diag-actions__hint");
      if (hint) hint.textContent = `${ctx.label} — možete dalje`;
    },
  });
  nextBtn1?.addEventListener("click", () => go(1));

  // ---- Stage 2: Icon grid -------------------------------------------------
  const iconGrid = $("#diagIconGrid");
  const dontKnow = $("#diagDontKnow");
  const stackNote = $("#diagStackNote");
  const stackSelected = new Set(session.get().stack.selected || []);

  iconGrid?.querySelectorAll(".diag-icon").forEach((btn) => {
    const id = btn.dataset.id;
    if (stackSelected.has(id)) btn.setAttribute("data-selected", "true");
    btn.addEventListener("click", () => {
      const isOn = btn.getAttribute("data-selected") === "true";
      btn.setAttribute("data-selected", isOn ? "false" : "true");
      if (isOn) stackSelected.delete(id);
      else stackSelected.add(id);
      session.update("stack", { selected: Array.from(stackSelected) });
    });
  });
  dontKnow?.addEventListener("change", (e) => {
    session.update("stack", { dontKnow: e.target.checked });
  });
  stackNote?.addEventListener("input", (e) => {
    session.update("stack", { note: e.target.value });
  });

  // ---- Stage 3: Pain cards ------------------------------------------------
  const painRatings = { ...(session.get().pains.ratings || {}) };
  pain.init({
    root: $("#diagPains"),
    onChange: (id, rate) => {
      painRatings[id] = rate;
      session.update("pains", { ratings: { ...painRatings } });
    },
  });

  const painNote = $("#diagPainNote");
  const clarifyBox = $("#diagClarify");
  const clarifyText = $("#diagClarifyText");
  const CLARIFY_MIN_CHARS = 30;
  const CLARIFY_MAX_CALLS = 3;
  let clarifyTimer = null;
  let clarifyCalls = 0;
  let lastClarifiedNote = "";

  painNote?.addEventListener("input", (e) => {
    const value = e.target.value;
    session.update("pains", { note: value });
    clearTimeout(clarifyTimer);

    const trimmed = value.trim();
    if (trimmed.length < CLARIFY_MIN_CHARS) {
      clarifyBox.hidden = true;
      session.set("clarify", null);
      return;
    }
    if (clarifyCalls >= CLARIFY_MAX_CALLS || trimmed === lastClarifiedNote) return;

    clarifyTimer = setTimeout(async () => {
      lastClarifiedNote = trimmed;
      clarifyCalls += 1;
      const followup = await api.clarify(trimmed);
      if (followup && followup.question) {
        clarifyText.textContent = followup.question;
        clarifyBox.hidden = false;
        session.set("clarify", followup);
      } else {
        clarifyBox.hidden = true;
        session.set("clarify", null);
      }
    }, 2500);
  });

  // ---- Stage 4: Timeline + chips -----------------------------------------
  const timecostChips = new Set(session.get().timecost.chips || []);
  $("#diagChips")?.querySelectorAll(".diag-chip").forEach((chip) => {
    const id = chip.dataset.id;
    if (timecostChips.has(id)) chip.setAttribute("data-selected", "true");
    chip.addEventListener("click", () => {
      const isOn = chip.getAttribute("data-selected") === "true";
      chip.setAttribute("data-selected", isOn ? "false" : "true");
      if (isOn) timecostChips.delete(id);
      else timecostChips.add(id);
      session.update("timecost", { chips: Array.from(timecostChips) });
    });
  });

  timeline.init({
    track: $("#diagTimelineTrack"),
    handle: $("#diagTimelineHandle"),
    readoutValue: $("#diagTimelineValue"),
    onChange: (years) => session.update("timecost", { years }),
  });

  // ---- Stage 5: Wish ------------------------------------------------------
  const wish = $("#diagWish");
  wish?.addEventListener("input", (e) => session.set("wish", e.target.value));

  // ---- Stage 6: Synthesis + submit ---------------------------------------
  const mailtoLink = $("#diagMailto");
  function updateMailto() {
    if (!mailtoLink) return;
    const text = $("#diagInquiryText")?.value || "";
    const subject = encodeURIComponent("Upit (procjena · kompmajstor.eu)");
    const body = encodeURIComponent(text.slice(0, 1800));
    mailtoLink.href = `mailto:info@kompmajstor.eu?subject=${subject}&body=${body}`;
  }
  $("#diagInquiryText")?.addEventListener("input", updateMailto);

  let synthesisDone = false;
  async function runSynthesis() {
    if (synthesisDone) return;
    synthesisDone = true;
    try {
      await synthesis.run({
        statusEl: $("#diagSynthStatus"),
        statusText: $("#diagSynthStatusText"),
        snapshotBody: $("#diagSnapshotBody"),
        quickWinsList: $("#diagQuickWinsList"),
        inquiryText: $("#diagInquiryText"),
        submitBtn: $("#diagSubmitBtn"),
      });
      updateMailto();
      showKeepsake();
    } catch {
      synthesisDone = false;
    }
  }

  // ---- Keepsake: printable presjek + copy-as-text -------------------------
  function refCode() {
    const started = session.get().startedAt || Date.now();
    const d = new Date(started);
    const mmdd = String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
    const tail = (started % 46656).toString(36).toUpperCase().padStart(3, "0");
    return `PRC-${mmdd}-${tail}`;
  }

  function keepsakeText() {
    const parts = [];
    parts.push(`KompMajstor · presjek stanja · ${refCode()} · kompmajstor.eu`);
    parts.push("");
    const snap = $("#diagSnapshotBody");
    if (snap) parts.push(snap.innerText.trim());
    parts.push("");
    parts.push("Brze pobjede:");
    $$("#diagQuickWinsList li").forEach((li) => parts.push(`- ${li.innerText.trim()}`));
    const inquiry = $("#diagInquiryText")?.value?.trim();
    if (inquiry) {
      parts.push("");
      parts.push("Pripremljeni upit:");
      parts.push(inquiry);
    }
    return parts.join("\n");
  }

  function showKeepsake() {
    const box = $("#diagKeepsake");
    if (box) box.hidden = false;
    const code = refCode();
    const refEl = $("#diagRefCode");
    if (refEl) refEl.textContent = code;
    const meta = $("#diagPrintMeta");
    if (meta) meta.textContent = `${code} · ${new Date().toLocaleDateString("hr-HR")}`;
  }

  $("#diagPrintBtn")?.addEventListener("click", () => window.print());
  $("#diagCopyBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(keepsakeText());
      btn.textContent = "kopirano ✓";
    } catch {
      btn.textContent = "kopiranje nije uspjelo";
    }
    setTimeout(() => { btn.textContent = "kopiraj tekst"; }, 2600);
  });

  // Turnstile loads only when stage 6 activates — the flow takes ~5 min and
  // tokens expire in ~300 s, so an early-rendered widget would go stale.
  let turnstileLoaded = false;
  function ensureTurnstile() {
    if (turnstileLoaded) return;
    const turnstileDiv = $("#diagTurnstile");
    const siteKey = turnstileDiv?.dataset.sitekey || turnstileDiv?.dataset.sitekeySlot;
    if (!siteKey || siteKey === "TURNSTILE_SITE_KEY") return;
    turnstileLoaded = true;
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    s.async = true;
    s.defer = true;
    document.head.appendChild(s);
    turnstileDiv.classList.add("cf-turnstile");
    turnstileDiv.dataset.sitekey = siteKey;
    turnstileDiv.dataset.action = turnstileDiv.dataset.action || "procjena_submit";
  }

  const submitBtn = $("#diagSubmitBtn");
  const submitStatus = $("#diagSubmitStatus");
  submitBtn?.addEventListener("click", async () => {
    submitBtn.disabled = true;
    submitStatus.removeAttribute("data-state");
    submitStatus.textContent = "šaljem upit…";
    try {
      const tokenInput = document.querySelector('input[name="cf-turnstile-response"]');
      const turnstileToken = tokenInput?.value || "";
      await api.submit({
        summary: session.summary(),
        synthesis: session.get().synthesis,
        inquiryText: $("#diagInquiryText").value,
        contactName: $("#diagContactName").value,
        contactEmail: $("#diagContactEmail").value,
      }, turnstileToken);
      submitStatus.setAttribute("data-state", "ok");
      submitStatus.textContent = "Upit je poslan. Javljamo se istog ili idućeg radnog dana.";
      $("#diagInquiryText").disabled = true;
    } catch (err) {
      submitStatus.setAttribute("data-state", "error");
      submitStatus.textContent = err?.body?.error || "Slanje nije uspjelo. Možete nas direktno kontaktirati na info@kompmajstor.eu.";
      submitBtn.disabled = false;
    }
  });

  // Start
  go(0);
}
