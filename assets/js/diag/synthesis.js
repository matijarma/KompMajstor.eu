import * as api from "./api.js";
import * as session from "./session.js";

const esc = (s = "") => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function renderSnapshot(snapshot) {
  if (!snapshot) return "<p>Presjek nije dostupan. Pokušajte ponovno za par minuta.</p>";
  if (Array.isArray(snapshot.sections)) {
    return snapshot.sections.map((sec) => (
      `<h3>${esc(sec.title)}</h3><p>${esc(sec.body)}</p>`
    )).join("");
  }
  if (typeof snapshot === "string") {
    return `<p>${esc(snapshot).replace(/\n\n/g, "</p><p>")}</p>`;
  }
  return "<p>" + esc(JSON.stringify(snapshot)) + "</p>";
}

function renderQuickWins(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return "<li>Nema brzih pobjeda iz vaših odgovora — nije nužno loše. Razgovor uživo bi mogao otkriti više.</li>";
  }
  return items.map((w) => {
    if (typeof w === "string") return `<li>${esc(w)}</li>`;
    return `<li><b>${esc(w.title || "")}</b> · ${esc(w.body || "")}</li>`;
  }).join("");
}

export async function run({ statusEl, statusText, snapshotBody, quickWinsList, inquiryText, submitBtn }) {
  try {
    statusEl.setAttribute("data-state", "working");
    statusText.textContent = "slažem presjek prema vašim odgovorima…";

    const result = await api.synthesize(session.summary());

    snapshotBody.innerHTML = renderSnapshot(result.snapshot);
    snapshotBody.parentElement?.setAttribute("aria-busy", "false");

    quickWinsList.innerHTML = renderQuickWins(result.quickWins);
    quickWinsList.parentElement?.setAttribute("aria-busy", "false");

    if (inquiryText) {
      inquiryText.value = typeof result.inquiryPrimer === "string"
        ? result.inquiryPrimer
        : "";
      inquiryText.disabled = false;
    }
    if (submitBtn) submitBtn.disabled = false;

    statusEl.setAttribute("data-state", "done");
    statusText.textContent = "presjek je spreman — uredite upit ako želite poslati.";

    session.set("synthesis", result);
    return result;
  } catch (err) {
    statusEl.setAttribute("data-state", "error");
    statusText.textContent = "Presjek nije uspješno izrađen. Možete pokušati osvježiti stranicu, ili nam izravno pisati na info@kompmajstor.eu.";
    if (snapshotBody) snapshotBody.innerHTML = "<p>Presjek nije izrađen.</p>";
    if (quickWinsList) quickWinsList.innerHTML = "<li>—</li>";
    if (inquiryText) inquiryText.disabled = true;
    if (submitBtn) submitBtn.disabled = true;
    throw err;
  }
}
