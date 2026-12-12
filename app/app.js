"use strict";

// Mismas claves que ESTACIONES en checker/renfe_checker.py
const ESTACIONES = {
  villasequilla: "Villasequilla",
  albacete: "Albacete-Los Llanos",
  madrid: "Madrid (todas)",
  aranjuez: "Aranjuez",
  alcazar: "Alcázar de San Juan",
};
const ESTADO_TXT = { plazas: "Plazas", completo: "Completo", plaza_h: "Solo plaza H" };
const WORKFLOW = "comprobar.yml";

const $ = (s) => document.querySelector(s);
const ajustes = {
  get repo() { return localStorage.getItem("repo") || ""; },
  get token() { return localStorage.getItem("token") || ""; },
  // Solo para pruebas en local: ?api=http://localhost:8787
  get api() { return localStorage.getItem("api") || "https://api.github.com"; },
};
let config = { vigilar: [] }, configSha = null, estado = {};

// ------------------------------------------------------------ GitHub
async function gh(ruta, opciones = {}) {
  const res = await fetch(`${ajustes.api}/repos/${ajustes.repo}${ruta}`, {
    ...opciones,
    cache: "no-store",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${ajustes.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opciones.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) {
    let msg = `GitHub respondió ${res.status}`;
    if (res.status === 401) msg = "El token no es válido o ha caducado. Revísalo en Ajustes.";
    if (res.status === 404) msg = "No encuentro el repositorio o el archivo. Revisa el nombre y los permisos del token.";
    if (res.status === 403) msg = "El token no tiene permiso para esto (necesita Contents y Actions: Read and write).";
    const e = new Error(msg); e.status = res.status; throw e;
  }
  return res.status === 204 ? null : res.json();
}
const b64aTexto = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), (c) => c.charCodeAt(0)));
const textoAb64 = (txt) => { let s = ""; new TextEncoder().encode(txt).forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };

async function leerArchivo(ruta) {
  const r = await gh(`/contents/${ruta}?t=${Date.now()}`);
  return { datos: JSON.parse(b64aTexto(r.content)), sha: r.sha };
}
async function escribirArchivo(ruta, datos, sha, mensaje) {
  const r = await gh(`/contents/${ruta}`, {
    method: "PUT",
    body: JSON.stringify({ message: mensaje, content: textoAb64(JSON.stringify(datos, null, 1) + "\n"), sha }),
  });
  return r.content.sha;
}

// Guarda config.json; si alguien lo cambió mientras tanto, recarga y reintenta.
async function guardarConfig(cambio, mensaje) {
  for (let i = 0; i < 3; i++) {
    const copia = structuredClone(config);
    cambio(copia);
    const hoy = hoyISO();
    copia.vigilar = copia.vigilar.filter((v) => v.fecha >= hoy); // limpia viajes pasados
    try {
      configSha = await escribirArchivo("datos/config.json", copia, configSha, mensaje);
      config = copia;
      pintar();
      return;
    } catch (e) {
      if (e.status !== 409 && e.status !== 422) throw e;
      ({ datos: config, sha: configSha } = await leerArchivo("datos/config.json"));
    }
  }
  throw new Error("No se pudo guardar; inténtalo de nuevo.");
}

// ------------------------------------------------------------ utilidades
const hoyISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fechaBonita = (iso) =>
  new Date(iso + "T12:00:00").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
const haceCuanto = (iso) => {
  if (!iso) return "";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} días`;
};
const idNuevo = () => Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function tostada(txt, ms = 2500) {
  const t = document.createElement("div");
  t.className = "tostada"; t.textContent = txt;
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}
function mostrarError(e) {
  const box = $("#error");
  if (!e) { box.hidden = true; return; }
  box.textContent = e.message || String(e);
  box.hidden = false;
}

// ------------------------------------------------------------ pintar
function pintar() {
  const hoy = hoyISO();
  const viajes = config.vigilar.filter((v) => v.fecha >= hoy).sort((a, b) => (a.fecha + a.origen).localeCompare(b.fecha + b.origen));
  $("#vacio").hidden = viajes.length > 0;
  $("#lista").innerHTML = viajes.map((v) => {
    const st = estado[v.id];
    const horas = new Set(v.horas || []);
    let cuerpo;
    if (!st || !st.trenes) {
      cuerpo = `<p class="pendiente">${st?.error ? "⚠️ " + esc(st.error) : "⏳ Pendiente de la primera comprobación…"}</p>`;
    } else if (!st.trenes.length) {
      cuerpo = `<p class="pendiente">Renfe no muestra trenes para este día.</p>`;
    } else {
      cuerpo = `<ul class="trenes">${st.trenes.map((t) => {
        const on = horas.has(t.salida);
        const filtrado = v.solo_directos && !t.directo;
        return `<li class="tren"${filtrado ? ' style="opacity:.45"' : ""}>
          <button class="estrella ${on ? "on" : ""}" data-viaje="${v.id}" data-hora="${esc(t.salida)}"
            aria-label="${on ? "Dejar de vigilar" : "Vigilar"} el tren de las ${esc(t.salida)}">${on ? "★" : "☆"}</button>
          <div class="tren-info">
            <div class="tren-horas">${esc(t.salida)} → ${esc(t.llegada)}</div>
            <div class="tren-tipo">${esc(t.tipos.join(" + "))} · ${t.directo ? "directo" : "transbordo"}${t.precio ? ` · ${esc(t.precio)} €` : ""}</div>
          </div>
          <span class="pill ${esc(t.estado)}">${ESTADO_TXT[t.estado] || esc(t.estado)}</span>
        </li>`;
      }).join("")}</ul>`;
    }
    const vigila = horas.size ? `Vigilando: ${[...horas].sort().join(", ")}` : "Vigilando: todos los trenes";
    return `<article class="card">
      <div class="viaje-cab">
        <div>
          <div class="viaje-ruta">${esc(ESTACIONES[v.origen] || v.origen)} → ${esc(ESTACIONES[v.destino] || v.destino)}</div>
          <div class="viaje-fecha">${fechaBonita(v.fecha)}</div>
        </div>
        <button class="borrar" data-borrar="${v.id}" aria-label="Dejar de vigilar este viaje">×</button>
      </div>
      ${cuerpo}
      <div class="viaje-meta">${vigila}${v.solo_directos ? " · solo directos" : ""}${st?.comprobado ? ` · último cambio ${haceCuanto(st.comprobado)}` : ""}</div>
    </article>`;
  }).join("");
}

async function cargar() {
  mostrarError(null);
  try {
    const [c, e] = await Promise.all([leerArchivo("datos/config.json"), leerArchivo("datos/estado.json")]);
    config = c.datos; configSha = c.sha; estado = e.datos || {};
    config.vigilar ||= [];
    pintar();
    cargarUltimaEjecucion();
  } catch (e) { mostrarError(e); }
}

async function ultimaEjecucion() {
  const r = await gh(`/actions/workflows/${WORKFLOW}/runs?per_page=1`);
  return r.workflow_runs?.[0] || null;
}

async function cargarUltimaEjecucion() {
  try {
    const run = await ultimaEjecucion();
    if (!run) { $("#ultima").textContent = "Aún no se ha comprobado nada"; return; }
    if (run.status !== "completed") return seguirComprobacion();
    if (run.conclusion === "success") $("#ultima").textContent = `Última comprobación ${haceCuanto(run.updated_at)}`;
    else $("#ultima").textContent = `⚠️ La última comprobación falló (${haceCuanto(run.updated_at)})`;
  } catch { /* no es grave */ }
}

// Mira cada 4 s si GitHub ha terminado la comprobación y recarga en cuanto acaba.
let siguiendo = null;
function seguirComprobacion(desde = Date.now()) {
  clearTimeout(siguiendo);
  let id = null;
  const paso = async () => {
    let run = null;
    try { run = await ultimaEjecucion(); } catch { /* reintenta */ }
    const seg = Math.round((Date.now() - desde) / 1000);
    // La ejecución que nos interesa: la que está en marcha o una creada después de pulsar.
    if (run && !id && (run.status !== "completed" || new Date(run.created_at).getTime() >= desde - 15000)) id = run.id;
    if (run && run.id === id && run.status === "completed") return cargar();
    $("#ultima").textContent = `Comprobando Renfe… ${seg} s`;
    siguiendo = seg < 300 ? setTimeout(paso, 4000) : (cargar(), null);
  };
  paso();
}

// ------------------------------------------------------------ vistas
function mostrarVista() {
  const listo = ajustes.repo && ajustes.token;
  $("#vista-config").hidden = !!listo;
  $("#vista-principal").hidden = !listo;
  if (listo) cargar();
  comprobarAvisos();
}

function rellenarEstaciones() {
  const opts = Object.entries(ESTACIONES).map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
  $("#n-origen").innerHTML = opts; $("#n-destino").innerHTML = opts;
  $("#n-origen").value = localStorage.getItem("ultOrigen") || "villasequilla";
  $("#n-destino").value = localStorage.getItem("ultDestino") || "albacete";
}

// ------------------------------------------------------------ avisos push
const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const instalada = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;

async function comprobarAvisos() {
  $("#aviso-ios").hidden = !(esIOS && !instalada);
  const soporta = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!soporta || !ajustes.token) { $("#aviso-push").hidden = true; return; }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  $("#aviso-push").hidden = !!sub && Notification.permission === "granted" && localStorage.getItem("pushGuardado") === sub.endpoint;
}

function claveAUint8(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function activarAvisos() {
  try {
    const permiso = await Notification.requestPermission();
    if (permiso !== "granted") throw new Error("Sin permiso para notificaciones. Actívalo en Ajustes del iPhone → Notificaciones → ¿Hay sitio?");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveAUint8(window.VAPID_PUBLIC_KEY) }));
    const json = sub.toJSON();
    for (let i = 0; i < 3; i++) {
      const { datos, sha } = await leerArchivo("datos/suscripciones.json");
      const lista = (datos || []).filter((s) => s.endpoint !== json.endpoint);
      lista.push({ endpoint: json.endpoint, keys: json.keys });
      try {
        await escribirArchivo("datos/suscripciones.json", lista, sha, "Nuevo dispositivo para avisos");
        break;
      } catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
    }
    localStorage.setItem("pushGuardado", json.endpoint);
    $("#aviso-push").hidden = true;
    tostada("✅ Avisos activados en este dispositivo");
  } catch (e) { mostrarError(e); }
}

// ------------------------------------------------------------ eventos
$("#form-config").addEventListener("submit", (ev) => {
  ev.preventDefault();
  localStorage.setItem("repo", $("#cfg-repo").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, ""));
  localStorage.setItem("token", $("#cfg-token").value.trim());
  $("#btn-cancelar-config").hidden = true;
  mostrarVista();
});
$("#btn-ajustes").addEventListener("click", () => {
  $("#cfg-repo").value = ajustes.repo; $("#cfg-token").value = ajustes.token;
  $("#btn-cancelar-config").hidden = !(ajustes.repo && ajustes.token);
  $("#vista-config").hidden = false; $("#vista-principal").hidden = true;
});
$("#btn-cancelar-config").addEventListener("click", mostrarVista);

$("#btn-nuevo").addEventListener("click", () => {
  const f = $("#form-nuevo");
  f.hidden = !f.hidden;
  if (!f.hidden && !$("#n-fecha").value) $("#n-fecha").value = hoyISO();
  $("#n-fecha").min = hoyISO();
});
$("#btn-cancelar-nuevo").addEventListener("click", () => ($("#form-nuevo").hidden = true));
$("#btn-invertir").addEventListener("click", () => {
  const o = $("#n-origen").value; $("#n-origen").value = $("#n-destino").value; $("#n-destino").value = o;
});

$("#form-nuevo").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const origen = $("#n-origen").value, destino = $("#n-destino").value, fecha = $("#n-fecha").value;
  if (origen === destino) return tostada("Origen y destino son iguales");
  const fechas = [fecha];
  if ($("#n-semanas").checked) {
    for (let i = 1; i < Number($("#n-num-semanas").value); i++) {
      const d = new Date(fecha + "T12:00:00"); d.setDate(d.getDate() + 7 * i);
      fechas.push(d.toISOString().slice(0, 10));
    }
  }
  const boton = ev.submitter || ev.target.querySelector("[type=submit]"); boton.disabled = true;
  try {
    await guardarConfig((c) => {
      for (const f of fechas) {
        if (c.vigilar.some((v) => v.origen === origen && v.destino === destino && v.fecha === f)) continue;
        c.vigilar.push({ id: idNuevo(), origen, destino, fecha: f, horas: [], solo_directos: $("#n-directos").checked });
      }
    }, `Vigilar ${origen} → ${destino} ${fechas.join(", ")}`);
    localStorage.setItem("ultOrigen", origen); localStorage.setItem("ultDestino", destino);
    $("#form-nuevo").hidden = true;
    tostada("Guardado. Comprobando Renfe…");
    seguirComprobacion();
  } catch (e) { mostrarError(e); }
  boton.disabled = false;
});

$("#lista").addEventListener("click", async (ev) => {
  const est = ev.target.closest(".estrella");
  const bor = ev.target.closest("[data-borrar]");
  try {
    if (est) {
      const { viaje, hora } = est.dataset;
      await guardarConfig((c) => {
        const v = c.vigilar.find((x) => x.id === viaje);
        if (!v) return;
        const h = new Set(v.horas || []);
        h.has(hora) ? h.delete(hora) : h.add(hora);
        v.horas = [...h].sort();
      }, `Cambiar trenes vigilados (${hora})`);
    } else if (bor) {
      if (!confirm("¿Dejar de vigilar este viaje?")) return;
      await guardarConfig((c) => { c.vigilar = c.vigilar.filter((v) => v.id !== bor.dataset.borrar); }, "Quitar viaje");
    }
  } catch (e) { mostrarError(e); }
});

$("#btn-comprobar").addEventListener("click", async (ev) => {
  ev.target.disabled = true;
  try {
    await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }) });
    tostada("Comprobando… suele tardar menos de 1 minuto");
    seguirComprobacion();
  } catch (e) { mostrarError(e); }
  setTimeout(() => (ev.target.disabled = false), 5000);
});

$("#btn-probar").addEventListener("click", async () => {
  try {
    await gh(`/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST", body: JSON.stringify({ ref: "main", inputs: { probar_aviso: "true" } }),
    });
    tostada("Aviso de prueba en camino (1-2 min)", 3500);
  } catch (e) { mostrarError(e); }
});
$("#btn-push").addEventListener("click", activarAvisos);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && ajustes.token) cargar();
});

// ------------------------------------------------------------ arranque
// Modo pruebas: solo se permite apuntar a un servidor local, nunca a otro dominio.
const apiParam = new URLSearchParams(location.search).get("api");
if (apiParam && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(apiParam)) localStorage.setItem("api", apiParam);
if (!/^(https:\/\/api\.github\.com|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(ajustes.api)) localStorage.removeItem("api");
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
rellenarEstaciones();
mostrarVista();
