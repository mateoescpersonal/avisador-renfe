"""
Avisador de plazas libres en Renfe.

Lee los viajes a vigilar de datos/config.json, consulta Renfe con un navegador
sin ventana (como haría una persona), guarda el resultado en datos/estado.json
y, si un tren vigilado pasa de "lleno" a "con plazas", manda una notificación
push a la app del móvil (y, opcionalmente, a ntfy).

Uso:
    python checker/renfe_checker.py                    # una comprobación
    python checker/renfe_checker.py --listar 2026-12-14 villasequilla albacete
    python checker/renfe_checker.py --probar-aviso
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

RAIZ = Path(__file__).resolve().parent.parent
DATOS = Path(os.environ.get("AVISADOR_DATOS", RAIZ / "datos"))
CONFIG = DATOS / "config.json"
ESTADO = DATOS / "estado.json"
SUSCRIPCIONES = DATOS / "suscripciones.json"
MADRID = ZoneInfo("Europe/Madrid")

# Códigos internos de Renfe (sacados de su buscador). La app usa estas mismas claves.
ESTACIONES = {
    "villasequilla": ("VILLASEQUILLA", "0071,60203,60203"),
    "albacete": ("ALBACETE-LOS LLANOS", "0071,60600,60600"),
    "madrid": ("MADRID (TODAS)", "0071,MADRI,null"),
    "aranjuez": ("ARANJUEZ", "0071,60200,60200"),
    "alcazar": ("ALCAZAR DE SAN JUAN", "0071,60400,60400"),
}
DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]
URL_BUSQUEDA = "https://venta.renfe.com/vol/buscarTren.do?Idioma=es&Pais=ES"

# Convierte la respuesta interna de Renfe (formato DWR) en una lista simple.
JS_PARSEAR = r"""
(txt) => {
  let data = null, err = null;
  const r = {
    handleCallback: (a, b, d) => { data = d; },
    handleException: (a, b, e) => { err = (e && e.message) || String(e); },
    handleError: (a, b, e) => { err = (e && e.message) || String(e); },
  };
  const body = txt.replace(/^throw 'allowScriptTagRemoting is false.';/, '');
  new Function('window', 'dwr', body)({ dwr: { _: [r] } }, { _: [r], engine: {} });
  if (err) return { error: err };
  const lista = (data && data.listadoTrenes && data.listadoTrenes[0]) || {};
  const viajes = lista.listviajeViewEnlaceBean || [];
  return {
    error: null,
    trenes: viajes.map(v => ({
      salida: v.horaSalida,
      llegada: v.horaLlegada,
      duracion: v.duracionViaje,
      directo: !!v.directo || (v.trayectos || []).length <= 1,
      tipos: (v.trayectos || []).map(t => t.tipoTren),
      completo: !!v.completo,
      solo_plaza_h: !!v.soloPlazaH,
      precio: v.tarifaMinima,
      num_tarifas: (v.tarifasDisponibles || []).length,
    })),
  };
}
"""


def log(msg: str) -> None:
    print(f"[{dt.datetime.now(MADRID):%H:%M:%S}] {msg}", flush=True)


def leer(ruta: Path, defecto):
    try:
        return json.loads(ruta.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return defecto


def escribir(ruta: Path, datos) -> None:
    ruta.write_text(json.dumps(datos, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def estacion(clave: str) -> tuple[str, str]:
    try:
        return ESTACIONES[clave.strip().lower()]
    except KeyError:
        raise ValueError(f"estación desconocida: {clave}") from None


def formulario(origen: str, destino: str, fecha: dt.date) -> str:
    """Página que envía la misma búsqueda que el buscador de renfe.com."""
    (des_o, cod_o), (des_d, cod_d) = estacion(origen), estacion(destino)
    f = fecha.strftime("%d/%m/%Y")
    campos = {
        "tipoBusqueda": "autocomplete", "currenLocation": "menuBusqueda", "vengoderenfecom": "SI",
        "desOrigen": des_o, "desDestino": des_d, "cdgoOrigen": cod_o, "cdgoDestino": cod_d,
        "idiomaBusqueda": "ES", "FechaIdaSel": f, "FechaVueltaSel": "",
        "_fechaIdaVisual": f, "_fechaVueltaVisual": "",
        "minPriceDeparture": "false", "minPriceReturn": "false",
        "adultos_": "1", "ninos_": "0", "ninosMenores": "0", "codPromocional": "",
        "plazaH": "false", "sinEnlace": "false", "conMascota": "false",
        "conBicicleta": "false", "asistencia": "false",
        "Idioma": "es", "Pais": "ES", "franjaHoraI": "", "franjaHoraV": "",
    }
    inputs = "".join(f'<input type="hidden" name="{k}" value="{v}">' for k, v in campos.items())
    return (
        f'<form id="f" method="post" action="{URL_BUSQUEDA}">{inputs}</form>'
        '<script>document.getElementById("f").submit()</script>'
    )


def buscar(navegador, origen: str, destino: str, fecha: dt.date) -> list[dict]:
    contexto = navegador.new_context(locale="es-ES", timezone_id="Europe/Madrid")
    try:
        page = contexto.new_page()
        with page.expect_response(lambda r: "getTrainsList.dwr" in r.url, timeout=60_000) as resp:
            page.set_content(formulario(origen, destino, fecha))
        texto = resp.value.text()
        res = contexto.new_page().evaluate(JS_PARSEAR, texto)  # página en blanco
    finally:
        contexto.close()
    if res.get("error"):
        raise RuntimeError(f"Renfe devolvió un error: {res['error']}")
    trenes = []
    for t in res["trenes"]:
        disponible = not t["completo"] and not t["solo_plaza_h"] and t["num_tarifas"] > 0
        trenes.append({
            "salida": t["salida"], "llegada": t["llegada"], "duracion": t["duracion"],
            "directo": t["directo"], "tipos": t["tipos"], "precio": t["precio"],
            "disponible": disponible,
            "estado": "plazas" if disponible else ("plaza_h" if t["solo_plaza_h"] else "completo"),
        })
    return trenes


def describir(t: dict) -> str:
    txt = {"plazas": "PLAZAS", "plaza_h": "solo plaza H", "completo": "COMPLETO"}[t["estado"]]
    via = "directo" if t["directo"] else "con transbordo"
    precio = f"{t['precio']} €" if t["precio"] else "-"
    return f"{t['salida']} → {t['llegada']}  {'+'.join(t['tipos']):<18} {via:<15} {precio:>8}  {txt}"


# ---------------------------------------------------------------- avisos

def url_renfe(origen: str, destino: str, fecha: dt.date) -> str:
    """Buscador de renfe.com ya relleno con el viaje, para comprar rápido."""
    o, d = estacion(origen)[1].split(",")[1], estacion(destino)[1].split(",")[1]
    return f"https://www.renfe.com/es/es/buscador-billetes?origin={o}&destination={d}&departure-date={fecha}"



def avisar(cfg: dict, titulo: str, texto: str, etiqueta: str = "renfe", url: str = "") -> None:
    enviados = avisar_push(titulo, texto, etiqueta, url) + avisar_ntfy(cfg, titulo, texto)
    if not enviados:
        log("   (no hay ningún móvil suscrito a los avisos)")


def avisar_push(titulo: str, texto: str, etiqueta: str, url: str) -> int:
    clave = os.environ.get("VAPID_PRIVATE_KEY", "").strip()
    subs = leer(SUSCRIPCIONES, [])
    if not clave or not subs:
        return 0
    from pywebpush import WebPushException, webpush

    datos = json.dumps({"title": titulo, "body": texto, "tag": etiqueta, "url": url or "https://www.renfe.com/es/es"},
                       ensure_ascii=False)
    vivas, enviados = [], 0
    for s in subs:
        try:
            webpush(
                subscription_info=s, data=datos, vapid_private_key=clave,
                vapid_claims={"sub": "mailto:avisador-renfe@users.noreply.github.com"},
                ttl=6 * 3600, headers={"Urgency": "high"},
            )
            vivas.append(s)
            enviados += 1
        except WebPushException as e:
            codigo = getattr(e.response, "status_code", None)
            if codigo in (404, 410):
                log("   suscripción caducada eliminada")
            else:
                log(f"   fallo enviando push ({codigo}): {e}")
                vivas.append(s)
    if vivas != subs:
        escribir(SUSCRIPCIONES, vivas)
    return enviados


def avisar_ntfy(cfg: dict, titulo: str, texto: str) -> int:
    tema = cfg.get("ntfy_tema")
    if not tema:
        return 0
    req = urllib.request.Request(
        f"https://ntfy.sh/{tema}", data=texto.encode("utf-8"),
        headers={"Title": titulo.encode("utf-8"), "Priority": "high", "Tags": "train"},
    )
    urllib.request.urlopen(req, timeout=20).read()
    return 1


# ---------------------------------------------------------------- comprobación

def comprobar(navegador, cfg: dict) -> None:
    estado_prev = leer(ESTADO, {})
    estado: dict = {}
    hoy = dt.datetime.now(MADRID).date()
    for v in cfg.get("vigilar", []):
        vid, fecha = v["id"], dt.date.fromisoformat(v["fecha"])
        if fecha < hoy:
            continue
        nombre = f"{v['origen']}→{v['destino']} {fecha:%d/%m}"
        prev = estado_prev.get(vid, {})
        ahora = dt.datetime.now(MADRID).isoformat(timespec="seconds")
        try:
            trenes = buscar(navegador, v["origen"], v["destino"], fecha)
        except Exception as e:  # red caída, cambio en la web de Renfe, etc.
            log(f"{nombre}: no se pudo consultar ({e})")
            estado[vid] = {**prev, "error": str(e)[:200], "intento": ahora}
            continue

        horas = set(v.get("horas") or [])
        disp_prev = {t["salida"]: t["disponible"] for t in prev.get("trenes", [])}
        for t in trenes:
            vigilado = (not horas or t["salida"] in horas) and (t["directo"] or not v.get("solo_directos"))
            t["vigilado"] = vigilado
            log(f"{nombre}  {describir(t)}{'  ★' if vigilado else ''}")
            # Avisar solo en la transición lleno → libre (o si el tren aparece ya libre
            # tras haber estado lleno o desaparecido). La primera comprobación de un
            # viaje recién añadido no avisa de trenes que ya estaban libres.
            primera = "trenes" not in prev
            if vigilado and t["disponible"] and disp_prev.get(t["salida"]) is not True and not primera:
                o, d = estacion(v["origen"])[0].title(), estacion(v["destino"])[0].title()
                avisar(
                    cfg,
                    f"🚆 ¡Plaza libre! {t['salida']} {DIAS[fecha.weekday()]} {fecha:%d/%m}",
                    f"{o} → {d}. Sale {t['salida']}, llega {t['llegada']}, desde {t['precio']} €. ¡Corre!",
                    etiqueta=f"{vid}-{t['salida']}",
                    url=url_renfe(v["origen"], v["destino"], fecha),
                )
                log("   ↳ aviso enviado")
        if not prev.get("error") and prev.get("trenes") == trenes:
            estado[vid] = prev  # nada ha cambiado: no tocar el archivo (evita un commit inútil)
        else:
            estado[vid] = {"comprobado": ahora, "error": None, "trenes": trenes}
    if estado != estado_prev:
        escribir(ESTADO, estado)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="Avisador de plazas libres en Renfe")
    ap.add_argument("--listar", nargs=3, metavar=("FECHA", "ORIGEN", "DESTINO"))
    ap.add_argument("--probar-aviso", action="store_true")
    args = ap.parse_args()
    cfg = leer(CONFIG, {})

    if args.probar_aviso:
        avisar(cfg, "🚆 Prueba del avisador", "Si ves esto, los avisos funcionan.", "prueba")
        return
    if not args.listar and not any(
        dt.date.fromisoformat(v["fecha"]) >= dt.datetime.now(MADRID).date() for v in cfg.get("vigilar", [])
    ):
        log("No hay viajes futuros que vigilar.")
        escribir(ESTADO, {})
        return

    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        # En GitHub se usa el Chrome que ya trae la máquina (NAVEGADOR=chrome): así no
        # hay que descargar e instalar un navegador en cada comprobación.
        navegador = p.chromium.launch(headless=True, channel=os.environ.get("NAVEGADOR") or None)
        try:
            if args.listar:
                fecha, o, d = args.listar
                for t in buscar(navegador, o, d, dt.date.fromisoformat(fecha)):
                    print(describir(t))
            else:
                comprobar(navegador, cfg)
        finally:
            navegador.close()


if __name__ == "__main__":
    main()
