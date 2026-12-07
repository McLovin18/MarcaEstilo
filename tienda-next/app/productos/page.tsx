"use client";

import React, {
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import ProductoCard from "../components/ProductoCard";
import type { Producto } from "../lib/productos-db";
import { obtenerProductos, obtenerProductosPorBodega } from "../lib/productos-db";
import {
  mapCategorySnapshot,
  sortCategoriasByOrder,
  sameCategoryId,
  productMatchesCategoria,
  productMatchesSubcategoria,
  productMatchesSubsubcategoria,
} from "../lib/categorias-db";
import { collection, query, getDocs } from "firebase/firestore";
import { db } from "../lib/firebase";
import { obtenerBodegas, type Bodega } from "../lib/bodegas-db";

/* ───────────────────────── Constantes y helpers ───────────────────────── */

// Nombres antiguos de parámetros que también se leen (compatibilidad con links viejos)
const ALIASES: Record<string, string[]> = {
  cat: ["category"],
  sub: ["subcat", "subcategory"],
  subsub: ["subsubcat", "subsubcategory"],
  q: ["buscar"],
};

const GRID_CLS = "grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-5";

const K_CATS = "prod:categorias:v2";
const K_BODEGAS = "prod:bodegas:v2";
const TTL_META = 10 * 60_000; // dentro de este tiempo no se vuelve a pedir
const TTL_PRODS = 2 * 60_000;
const FETCH_TIMEOUT = 8_000; // 8 s por intento (en móvil 15 s ya se siente "roto")
const FETCH_TRIES = 2; // 1 intento + 1 reintento automático
const RETRY_DELAY = 600;

// Caché de productos en memoria (por colección). Evita serializar Timestamps de Firestore.
const memProducts = new Map<string, { t: number; data: Producto[] }>();

/**
 * Lee del caché del navegador. Devuelve el dato aunque esté vencido (`fresh: false`)
 * para poder mostrarlo al instante y refrescarlo en segundo plano (stale-while-revalidate).
 * Se usa localStorage (sobrevive entre aperturas del navegador de Instagram cuando el
 * WebView lo permite) y se cae a sessionStorage si no está disponible.
 */
function readCache<T>(key: string, ttl: number): { data: T; fresh: boolean } | null {
  const stores: Array<() => Storage> = [() => localStorage, () => sessionStorage];
  for (const getStore of stores) {
    try {
      const raw = getStore().getItem(key);
      if (!raw) continue;
      const { t, d } = JSON.parse(raw);
      if (typeof t !== "number" || d == null) continue;
      return { data: d as T, fresh: Date.now() - t <= ttl };
    } catch {
      /* storage bloqueado o JSON corrupto: se prueba el siguiente */
    }
  }
  return null;
}

function writeCache(key: string, data: unknown) {
  const payload = JSON.stringify({ t: Date.now(), d: data });
  try {
    localStorage.setItem(key, payload);
    return;
  } catch {
    /* cuota llena o modo privado */
  }
  try {
    sessionStorage.setItem(key, payload);
  } catch {
    /* se ignora */
  }
}

/** Si Firestore se cuelga (típico en WebViews de iOS), la promesa se rechaza en vez de esperar para siempre */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = window.setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => {
        window.clearTimeout(id);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(id);
        reject(e);
      }
    );
  });
}

/** Timeout + reintento automático. `fn` se vuelve a ejecutar en cada intento (consulta nueva). */
async function fetchWithRetry<T>(
  fn: () => Promise<T>,
  shouldStop: () => boolean = () => false,
  tries = FETCH_TRIES,
  ms = FETCH_TIMEOUT
): Promise<T> {
  let lastErr: unknown = new Error("fetch failed");
  for (let i = 0; i < tries; i++) {
    if (shouldStop()) throw lastErr;
    try {
      return await withTimeout(fn(), ms);
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((r) => window.setTimeout(r, RETRY_DELAY));
    }
  }
  throw lastErr;
}

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

// createdAt puede ser number, Date, string o Timestamp de Firestore
const toMillis = (v: any): number => {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};

function getPageList(total: number, current: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set([1, total, current, current - 1, current + 1]);
  const list = Array.from(set)
    .filter((n) => n >= 1 && n <= total)
    .sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  list.forEach((n, i) => {
    if (i > 0 && n - list[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

const noop = () => {};

/** Bloquea el scroll de fondo y cierra con Esc mientras `active` sea true */
function useModalBehavior(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [active, onClose]);
}

const inputCls =
  "px-3 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 text-base sm:text-sm text-slate-800 dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[#e8c862] transition-all";

/* ───────────────────────── Modal: Seleccione una colección ───────────────────────── */

const ColeccionSelector = React.memo(function ColeccionSelector({
  bodegas,
  loading,
  selectedId,
  compact,
  onSelect,
  onClose,
}: {
  bodegas: Bodega[];
  loading: boolean;
  selectedId: string;
  compact: boolean; // táctil / WebView: sin blur ni animaciones pesadas
  onSelect: (b: Bodega) => void;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useModalBehavior(true, onClose);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 ${
        compact
          ? "bg-black/85"
          : "bg-black/60 backdrop-blur-md animate-in fade-in duration-500 motion-reduce:animate-none"
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-colecciones"
      onClick={onClose}
    >
      <div
        className={`relative w-full max-w-lg ${
          compact
            ? ""
            : "animate-in zoom-in-95 slide-in-from-bottom-6 duration-700 motion-reduce:animate-none"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Resplandor dorado detrás de la tarjeta (solo desktop: blur es caro en WebView) */}
        {!compact && (
          <>
            <div className="pointer-events-none absolute -inset-px rounded-[28px] bg-gradient-to-b from-[#e8c862]/50 via-white/10 to-transparent opacity-80" />
            <div className="pointer-events-none absolute -top-20 left-1/2 h-40 w-3/4 -translate-x-1/2 rounded-full bg-[#e8c862]/25 blur-3xl" />
          </>
        )}

        {/* Cerrar */}
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="absolute -left-3 -top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-neutral-900 text-white shadow-lg transition-colors hover:bg-neutral-800"
          aria-label="Cerrar y ver todo el catálogo"
        >
          <span className="material-icons-round text-xl">close</span>
        </button>

        <div
          className={`relative rounded-[28px] border bg-neutral-950 px-5 py-7 sm:px-8 sm:py-9 ${
            compact
              ? "border-[#e8c862]/30"
              : "border-white/10 bg-neutral-950/90 shadow-2xl shadow-black/60"
          }`}
        >
          {/* Encabezado */}
          <div className="mb-6 text-center sm:mb-7">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#e8c862] to-[#b8962e] shadow-lg shadow-[#e8c862]/30">
              <span className="material-icons-round text-3xl text-black">inventory_2</span>
            </div>
            <h2
              id="titulo-colecciones"
              className="text-2xl font-bold tracking-tight text-white sm:text-3xl"
            >
              Seleccione una colección
            </h2>
            <p className="mt-2 text-sm text-white/50">
              Elige una para ver sus productos exclusivos
            </p>
          </div>

          {/* Lista */}
          {loading ? (
            <div className="space-y-3" aria-busy="true">
              {Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="h-[72px] animate-pulse rounded-2xl border border-white/5 bg-white/5"
                />
              ))}
            </div>
          ) : bodegas.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span className="material-icons-round text-4xl text-white/20">warehouse</span>
              <p className="text-sm text-white/50">
                No hay colecciones disponibles en este momento
              </p>
            </div>
          ) : (
            <div className="max-h-[50dvh] space-y-3 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]">
              {bodegas.map((bodega, i) => {
                const active = bodega.id === selectedId;
                return (
                  <button
                    key={bodega.id}
                    type="button"
                    onClick={() => onSelect(bodega)}
                    style={
                      compact ? undefined : { animationDelay: `${150 + Math.min(i, 8) * 70}ms` }
                    }
                    className={`group relative flex w-full items-center gap-4 overflow-hidden rounded-2xl border p-4 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-[#e8c862]/60 hover:bg-white/[0.08] hover:shadow-lg hover:shadow-[#e8c862]/10 active:scale-[0.98] ${
                      compact
                        ? ""
                        : "animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-500 motion-reduce:animate-none"
                    } ${
                      active ? "border-[#e8c862]/60 bg-white/[0.08]" : "border-white/10 bg-white/[0.04]"
                    }`}
                  >
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#e8c862]/10 via-transparent to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100" />

                    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e8c862]/10 text-sm font-bold text-[#e8c862] transition-colors group-hover:bg-[#e8c862] group-hover:text-black">
                      {active ? (
                        <span className="material-icons-round text-[20px]">check</span>
                      ) : (
                        i + 1
                      )}
                    </div>

                    <div className="relative min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-base font-semibold text-white transition-colors group-hover:text-[#e8c862]">
                          {bodega.nombre}
                        </h3>
                        {bodega.esNuevaColeccion && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#e8c862] to-[#f5dc8a] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black">
                            Nueva
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-white/45">
                        <span className="material-icons-round text-[14px]">schedule</span>
                        Entrega en {bodega.tiempoEntrega}h
                      </p>
                    </div>

                    <span className="material-icons-round relative text-white/30 transition-all duration-300 group-hover:translate-x-1 group-hover:text-[#e8c862]">
                      arrow_forward
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Salida: ver todo sin escoger */}
          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-2 text-sm text-white/50 underline underline-offset-4 transition-opacity hover:opacity-70"
            >
              Ver todo el catálogo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

/* ───────────────────────── Página ───────────────────────── */

function ProductosContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const gridTopRef = useRef<HTMLDivElement>(null);

  /* ---- Filtros leídos desde la URL (fuente de la verdad) ---- */
  const getParam = (...keys: string[]) => {
    for (const k of keys) {
      const v = searchParams?.get(k);
      if (v && v.trim()) return v.trim();
    }
    return "";
  };

  const categoria = getParam("cat", "category");
  const subcategoria = getParam("sub", "subcat", "subcategory");
  const subsubcategoria = getParam("subsub", "subsubcat", "subsubcategory");
  const bodega = getParam("coleccion");
  const q = getParam("q", "buscar");
  const pageFromUrl = parseInt(getParam("page"), 10) || 1;

  /* ---- Estado ---- */
  const [productos, setProductos] = useState<Producto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [metaReloadKey, setMetaReloadKey] = useState(0); // reintento manual de colecciones/categorías
  const [categorias, setCategorias] = useState<any[]>([]);
  const [categoriasLoading, setCategoriasLoading] = useState(true);
  const [bodegas, setBodegas] = useState<Bodega[]>([]);
  const [bodegasLoading, setBodegasLoading] = useState(true);
  const [bodegasError, setBodegasError] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [manualOpen, setManualOpen] = useState(false); // abierto con el botón "Cambiar colección"
  const [dismissed, setDismissed] = useState(false); // modal oculto (cerrado o colección elegida)
  const [viewAll, setViewAll] = useState(false); // la persona pidió "Ver todo el catálogo"
  const [productsPerPage, setProductsPerPage] = useState(20);

  // Modo táctil/compacto: pantallas chicas o dispositivos sin hover (iPad incluido)
  const [compact, setCompact] = useState(false);
  const [openCatId, setOpenCatId] = useState<string | null>(null);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number } | null>(
    null
  );
  const catButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const mobileDropdownRef = useRef<HTMLDivElement | null>(null);

  /* ---- Actualizar la URL (callback estable) ---- */
  const spRef = useRef(searchParams);
  spRef.current = searchParams;

  const updateParams = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const params = new URLSearchParams(spRef.current?.toString() || "");
      Object.entries(patch).forEach(([key, value]) => {
        [key, ...(ALIASES[key] || [])].forEach((k) => params.delete(k));
        if (value) params.set(key, value);
      });
      if (!("page" in patch)) params.delete("page"); // al cambiar filtros vuelve a la página 1
      const qs = params.toString();
      startTransition(() => {
        router.replace(qs ? `/productos?${qs}` : "/productos", { scroll: false });
      });
    },
    [router]
  );

  /* ---- Detección de modo táctil (con fallback para Safari antiguo) ---- */
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px), (hover: none)");
    const apply = () => setCompact(mq.matches);
    apply();
    if (mq.addEventListener) mq.addEventListener("change", apply);
    else mq.addListener(apply);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", apply);
      else mq.removeListener(apply);
    };
  }, []);

  /* ---- Productos por página según pantalla ---- */
  useEffect(() => {
    let raf = 0;
    const apply = () => {
      const w = window.innerWidth;
      setProductsPerPage(w < 640 ? 20 : w < 768 ? 12 : w < 1024 ? 15 : 25);
    };
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  /* ---- Carga de categorías y colecciones ----
     En paralelo e independientes. Caché stale-while-revalidate: si hay datos guardados
     (aunque vencidos) se muestran al instante y se refrescan en segundo plano.
     Cada petición tiene timeout de 8 s y 1 reintento automático. */
  useEffect(() => {
    let cancelled = false;
    const stop = () => cancelled;

    // Categorías
    const cachedCats = readCache<any[]>(K_CATS, TTL_META);
    if (cachedCats) {
      setCategorias(cachedCats.data);
      setCategoriasLoading(false);
    }
    if (!cachedCats?.fresh) {
      fetchWithRetry(() => getDocs(query(collection(db, "categorias"))), stop)
        .then((snapshot) => {
          if (cancelled) return;
          const list = sortCategoriasByOrder(mapCategorySnapshot(snapshot.docs));
          setCategorias(list);
          writeCache(K_CATS, list);
        })
        .catch((err) => console.error("Error cargando categorías:", err))
        .finally(() => {
          if (!cancelled) setCategoriasLoading(false);
        });
    }

    // Colecciones (bodegas)
    const cachedBodegas = readCache<Bodega[]>(K_BODEGAS, TTL_META);
    if (cachedBodegas) {
      setBodegas(cachedBodegas.data);
      setBodegasLoading(false);
      setBodegasError(false);
    }
    if (!cachedBodegas?.fresh) {
      fetchWithRetry(() => obtenerBodegas(), stop)
        .then((list) => {
          if (cancelled) return;
          const arr = Array.isArray(list) ? list : [];
          setBodegas(arr);
          setBodegasError(false);
          writeCache(K_BODEGAS, arr);
        })
        .catch((err) => {
          console.error("Error cargando bodegas:", err);
          if (!cancelled && !cachedBodegas) setBodegasError(true);
        })
        .finally(() => {
          if (!cancelled) setBodegasLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [metaReloadKey]);

  const retryMeta = useCallback(() => {
    setBodegasError(false);
    setBodegasLoading(true);
    setCategoriasLoading(true);
    setMetaReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    try {
      setIsAuthenticated(Boolean(localStorage.getItem("token")));
    } catch {
      setIsAuthenticated(false);
    }
  }, []);

  /* ---- Selector de colecciones ----
     El modal se DERIVA de la URL: se muestra siempre que no haya una colección válida
     (entrada directa, link a /productos, volver desde otra página...) salvo que la persona
     lo haya cerrado con "Ver todo el catálogo". Al haber una colección elegida, esas marcas
     se limpian, así que al volver a /productos sin colección vuelve a salir. */
  const selectedBodega = useMemo(
    () => bodegas.find((b) => b.id === bodega) || null,
    [bodegas, bodega]
  );

  const bodegasReady = !bodegasLoading && bodegas.length > 0;
  const bodegaInvalida = !!bodega && bodegasReady && !selectedBodega;
  const sinColeccion = !bodega || bodegaInvalida;
  const selectorOpen = manualOpen || (bodegasReady && sinColeccion && !dismissed);

  // Si las colecciones no cargaron (error o vacío) no hay nada que elegir: se muestra el catálogo completo
  const bodegasUnavailable = !bodegasLoading && bodegas.length === 0;

  // Los productos solo se piden cuando se sabe QUÉ pedir (evita bajar todo el catálogo detrás del modal)
  const canLoadProducts = (!!bodega && !bodegaInvalida) || viewAll || bodegasUnavailable;

  // Con una colección válida elegida se limpian las marcas: la próxima vez sin colección, abre
  useEffect(() => {
    if (bodega && !bodegaInvalida) {
      setDismissed(false);
      setViewAll(false);
    }
  }, [bodega, bodegaInvalida]);

  // Una colección inexistente en la URL se limpia (y el modal queda abierto por sinColeccion)
  useEffect(() => {
    if (bodegaInvalida) updateParams({ coleccion: null });
  }, [bodegaInvalida, updateParams]);

  const closeSelector = useCallback(() => {
    setManualOpen(false);
    if (!bodega) {
      setDismissed(true);
      setViewAll(true);
    }
  }, [bodega]);

  const chooseBodega = useCallback(
    (b: Bodega) => {
      setManualOpen(false);
      if (!bodega) setDismissed(true); // evita que el modal siga visible hasta que la URL se actualice
      // Las categorías dependen de la colección: se limpian al cambiar
      updateParams({ coleccion: b.id, cat: null, sub: null, subsub: null });
    },
    [bodega, updateParams]
  );

  /* ---- Carga de productos: depende de la colección (el filtrado es local) ---- */
  useEffect(() => {
    if (!canLoadProducts) return; // se mantiene el skeleton debajo del modal sin descargar nada

    let cancelled = false;
    const key = bodega || "all";
    const hit = memProducts.get(key);
    const fresh = !!hit && Date.now() - hit.t < TTL_PRODS;

    if (hit) {
      setProductos(hit.data);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setLoadError(false);

    if (fresh) {
      return () => {
        cancelled = true;
      };
    }

    fetchWithRetry(
      () => (bodega ? obtenerProductosPorBodega(bodega) : obtenerProductos()),
      () => cancelled
    )
      .then((list) => {
        if (cancelled) return;
        const arr = Array.isArray(list) ? list : [];
        memProducts.set(key, { t: Date.now(), data: arr });
        setProductos(arr);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Error cargando productos:", err);
        if (!hit) {
          setProductos([]);
          setLoadError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bodega, reloadKey, canLoadProducts]);

  /* ---- Búsqueda con debounce (sincronizada con ?q=) ---- */
  const [searchInput, setSearchInput] = useState(q);
  const pushedQ = useRef(q);

  useEffect(() => {
    if (q !== pushedQ.current) {
      pushedQ.current = q;
      setSearchInput(q);
    }
  }, [q]);

  useEffect(() => {
    const v = searchInput.trim();
    if (v === pushedQ.current) return;
    const t = window.setTimeout(() => {
      pushedQ.current = v;
      updateParams({ q: v || null });
    }, 350);
    return () => window.clearTimeout(t);
  }, [searchInput, updateParams]);

  const clearSearch = useCallback(() => {
    setSearchInput("");
    pushedQ.current = "";
    updateParams({ q: null });
  }, [updateParams]);

  /* ---- Acciones de filtro ---- */
  const selectCategoria = useCallback(
    (id: string) => {
      setOpenCatId(null);
      setDropdownPos(null);
      updateParams({ cat: id || null, sub: null, subsub: null });
    },
    [updateParams]
  );

  const selectSubcategoria = useCallback(
    (catId: string, subId: string) => {
      setOpenCatId(null);
      setDropdownPos(null);
      updateParams({ cat: catId, sub: subId, subsub: null });
    },
    [updateParams]
  );

  const clearFilters = useCallback(() => {
    setSearchInput("");
    pushedQ.current = "";
    updateParams({ q: null, cat: null, sub: null, subsub: null });
  }, [updateParams]);

  const goToPage = useCallback(
    (n: number) => {
      updateParams({ page: n > 1 ? String(n) : null });
      gridTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [updateParams]
  );

  /* ---- Dropdown táctil (portal con coordenadas reales del botón) ---- */
  const closeMobileSubcats = useCallback(() => {
    setOpenCatId(null);
    setDropdownPos(null);
  }, []);

  const openMobileSubcats = useCallback(
    (catId: string) => {
      if (openCatId === catId) {
        closeMobileSubcats();
        return;
      }
      const btn = catButtonRefs.current[catId];
      if (btn) {
        const rect = btn.getBoundingClientRect();
        const dropdownWidth = Math.min(240, window.innerWidth - 32);
        const left = Math.min(Math.max(rect.left, 16), window.innerWidth - dropdownWidth - 16);
        setDropdownPos({ top: rect.bottom + 6, left, width: dropdownWidth });
      }
      setOpenCatId(catId);
    },
    [openCatId, closeMobileSubcats]
  );

  // Cierra el dropdown táctil al hacer scroll fuera de él o al cambiar el ANCHO
  // (en iOS el resize por la barra de Safari solo cambia la altura: se ignora)
  useEffect(() => {
    if (!compact || !openCatId) return;
    let lastW = window.innerWidth;
    const onScroll = (e: Event) => {
      if (
        mobileDropdownRef.current &&
        e.target instanceof Node &&
        mobileDropdownRef.current.contains(e.target)
      )
        return;
      closeMobileSubcats();
    };
    const onResize = () => {
      if (window.innerWidth !== lastW) closeMobileSubcats();
      lastW = window.innerWidth;
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [compact, openCatId, closeMobileSubcats]);

  // Si el modo cambia (rotar iPad, etc.) se cierra cualquier dropdown abierto
  useEffect(() => {
    setOpenCatId(null);
    setDropdownPos(null);
  }, [compact]);

  /* ---- Categorías visibles según la colección ---- */
  const categoriasFiltradas = useMemo(() => {
    const bid = selectedBodega?.id;
    if (!bid) return categorias;

    const hasCol = (x: any) => Array.isArray(x?.colecciones) && x.colecciones.includes(bid);

    return categorias
      .filter((cat: any) => {
        if (!Array.isArray(cat.colecciones) || cat.colecciones.length === 0) return false;
        if (hasCol(cat)) return true;
        return Array.isArray(cat.subcategorias) && cat.subcategorias.some(hasCol);
      })
      .map((cat: any) => ({
        ...cat,
        subcategorias: cat.subcategorias ? cat.subcategorias.filter(hasCol) : undefined,
      }));
  }, [categorias, selectedBodega]);

  /* ---- Índice de productos (se calcula una vez por carga de datos) ---- */
  const indexed = useMemo(
    () =>
      productos.map((p: any) => ({
        p,
        nombre: norm(p.nombre),
        desc: norm(p.descripcion),
        created: toMillis(p.createdAt),
      })),
    [productos]
  );

  /* ---- Filtrado y orden ---- */
  const productosFiltrados = useMemo(() => {
    const tokens = norm(q).split(/\s+/).filter(Boolean);
    const hasCategorias = categorias.length > 0;

    const result = indexed.filter(({ p, nombre, desc }) => {
      if (categoria) {
        if (hasCategorias) {
          if (!productMatchesCategoria(p, categoria, categorias)) return false;
        } else if (!sameCategoryId(p.categoria, categoria)) {
          return false;
        }
      }

      if (subcategoria) {
        if (hasCategorias) {
          if (!productMatchesSubcategoria(p, categoria, subcategoria, categorias)) return false;
        } else if (!sameCategoryId(p.subcategoria, subcategoria)) {
          return false;
        }
      }

      if (subsubcategoria) {
        if (hasCategorias) {
          if (
            !productMatchesSubsubcategoria(p, categoria, subcategoria, subsubcategoria, categorias)
          )
            return false;
        } else if (!sameCategoryId(p.subsubcategoria, subsubcategoria)) {
          return false;
        }
      }

      if (tokens.length && !tokens.every((t) => nombre.includes(t) || desc.includes(t)))
        return false;

      return true;
    });

    result.sort((a, b) => b.created - a.created);
    return result.map((x) => x.p as Producto);
  }, [indexed, categorias, categoria, subcategoria, subsubcategoria, q]);

  const totalPages = Math.max(1, Math.ceil(productosFiltrados.length / productsPerPage));
  const currentPage = Math.min(Math.max(1, pageFromUrl), totalPages);
  const paginatedProducts = useMemo(
    () =>
      productosFiltrados.slice((currentPage - 1) * productsPerPage, currentPage * productsPerPage),
    [productosFiltrados, currentPage, productsPerPage]
  );

  const selectedCat = useMemo(
    () => categorias.find((c) => sameCategoryId(c.id, categoria)),
    [categorias, categoria]
  );
  const openCat = useMemo(
    () => categoriasFiltradas.find((c: any) => c.id === openCatId),
    [categoriasFiltradas, openCatId]
  );
  const hasFilters = !!(q || categoria || subcategoria || subsubcategoria);

  // Los productos YA NO esperan a las categorías. Solo se mantiene el skeleton si hay un
  // filtro de categoría en la URL, las categorías aún no llegan y todavía no hay nada que mostrar
  // (evita el parpadeo de "Sin resultados" mientras se resuelve la jerarquía de categorías).
  const waitingCategorias =
    !!(categoria || subcategoria || subsubcategoria) &&
    categoriasLoading &&
    productosFiltrados.length === 0;
  const showSkeleton = loading || waitingCategorias;

  /* ---- Lista de subcategorías (compartida por el dropdown desktop y el táctil) ---- */
  const renderSubItems = (cat: any, withAll: boolean) => (
    <>
      {withAll && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            selectCategoria(cat.id);
          }}
          className={`block w-full px-4 py-2.5 text-left text-sm font-semibold transition-colors ${
            sameCategoryId(categoria, cat.id) && !subcategoria
              ? "bg-black text-white"
              : "text-slate-900 hover:bg-slate-100"
          }`}
        >
          Ver todo en {cat.nombre}
        </button>
      )}
      {(cat.subcategorias || []).map((sub: any) => (
        <button
          key={sub.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            selectSubcategoria(cat.id, sub.id);
          }}
          className={`block w-full px-4 py-2.5 text-left text-sm transition-colors ${
            sameCategoryId(subcategoria, sub.id)
              ? "bg-black text-white"
              : "text-slate-900 hover:bg-slate-100"
          }`}
        >
          {sub.nombre}
        </button>
      ))}
    </>
  );

  /* ───────────────────────── Render ───────────────────────── */
  return (
    <div className="flex min-h-[100dvh] flex-col bg-black text-slate-900 transition-colors dark:bg-black dark:text-white">
      {/* Modal de colecciones */}
      {selectorOpen && (
        <ColeccionSelector
          bodegas={bodegas}
          loading={bodegasLoading}
          selectedId={bodega}
          compact={compact}
          onSelect={chooseBodega}
          onClose={closeSelector}
        />
      )}

      <main
        aria-hidden={selectorOpen}
        className="mx-auto w-full max-w-7xl flex-1 px-3 py-6 sm:px-5 sm:py-15"
      >
        <div
          className={
            compact
              ? ""
              : "animate-in fade-in slide-in-from-bottom-4 duration-700 motion-reduce:animate-none"
          }
        >
          {/* Header con la colección seleccionada */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="mb-1 truncate text-2xl font-bold text-white sm:text-3xl">
                {selectedBodega?.nombre || "Catálogo"}
              </h1>
              {selectedBodega && (
                <p className="text-sm text-slate-400 dark:text-white/50">
                  Tiempo de entrega: {selectedBodega.tiempoEntrega}h
                </p>
              )}
            </div>
            {!bodegasLoading && bodegas.length > 0 && (
              <button
                type="button"
                onClick={() => setManualOpen(true)}
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-900 transition-all hover:bg-slate-100 dark:border-white/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
              >
                <span className="material-icons-round text-lg">swap_horiz</span>
                {selectedBodega ? "Cambiar colección" : "Seleccionar colección"}
              </button>
            )}
            {bodegasError && (
              <button
                type="button"
                onClick={retryMeta}
                className="flex items-center gap-2 rounded-xl border border-[#e8c862]/50 bg-[#e8c862]/10 px-4 py-2 text-sm font-medium text-[#e8c862] transition-all hover:bg-[#e8c862]/20 active:scale-95"
              >
                <span className="material-icons-round text-lg">refresh</span>
                Reintentar colecciones
              </button>
            )}
          </div>

          {/* Buscador */}
          <div className="mb-5 space-y-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 dark:border-white/10 dark:bg-white/3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-40 max-w-[min(75vw,300px)] flex-1 sm:max-w-sm">
                <span className="material-icons-round pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[17px] text-slate-400 dark:text-white/30">
                  search
                </span>
                <input
                  type="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  placeholder="Buscar productos..."
                  aria-label="Buscar productos"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className={`${inputCls} w-full pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden`}
                />
                {searchInput && (
                  <button
                    type="button"
                    aria-label="Borrar búsqueda"
                    onClick={clearSearch}
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-white/80"
                  >
                    <span className="material-icons-round text-[16px]">close</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Categorías */}
          {categoriasFiltradas.length > 0 && (
            <div className="relative z-50 mb-6">
              <div
                className={`pb-2 ${
                  compact
                    ? "-mx-3 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    : ""
                }`}
              >
                <div className={`flex gap-2 ${compact ? "min-w-max" : "flex-wrap"}`}>
                  <button
                    type="button"
                    onClick={() => selectCategoria("")}
                    className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition-all ${
                      !categoria
                        ? "scale-105 border border-black bg-black text-white shadow-sm"
                        : "border border-slate-300 bg-white text-slate-900 hover:border-black/60 hover:shadow-sm"
                    }`}
                  >
                    Todas
                  </button>

                  {categoriasFiltradas.map((cat: any) => {
                    const hasSubs = Array.isArray(cat.subcategorias) && cat.subcategorias.length > 0;
                    return (
                      <div
                        key={cat.id}
                        className="relative"
                        onMouseEnter={() => !compact && hasSubs && setOpenCatId(cat.id)}
                        onMouseLeave={() => !compact && setOpenCatId(null)}
                      >
                        <button
                          type="button"
                          ref={(el) => {
                            catButtonRefs.current[cat.id] = el;
                          }}
                          aria-haspopup={hasSubs ? "menu" : undefined}
                          aria-expanded={hasSubs ? openCatId === cat.id : undefined}
                          onClick={() => {
                            if (compact && hasSubs) openMobileSubcats(cat.id);
                            else selectCategoria(cat.id);
                          }}
                          className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition-all ${
                            sameCategoryId(categoria, cat.id)
                              ? "scale-105 border border-black bg-black text-white shadow-sm"
                              : "border border-slate-300 bg-white text-slate-900 hover:border-black/60 hover:shadow-sm"
                          }`}
                        >
                          {cat.icono && <span className="mr-1">🏷️</span>}
                          {cat.nombre}
                          {hasSubs && <span className="ml-1 text-xs">▼</span>}
                        </button>

                        {/* Dropdown desktop (hover) */}
                        {!compact && hasSubs && openCatId === cat.id && (
                          <div className="absolute top-full z-[99999] max-h-[300px] min-w-[200px] overflow-y-auto rounded-xl border border-slate-200 bg-white py-2 shadow-xl">
                            {renderSubItems(cat, false)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Dropdown táctil: portal en document.body con las coordenadas reales del botón */}
          {compact &&
            openCat &&
            dropdownPos &&
            (openCat.subcategorias?.length ?? 0) > 0 &&
            createPortal(
              <>
                <div className="fixed inset-0 z-[99998]" onClick={closeMobileSubcats} />
                <div
                  ref={mobileDropdownRef}
                  style={{
                    position: "fixed",
                    top: dropdownPos.top,
                    left: dropdownPos.left,
                    width: dropdownPos.width,
                  }}
                  className="z-[99999] max-h-[min(300px,50dvh)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white py-2 shadow-xl"
                >
                  {renderSubItems(openCat, true)}
                </div>
              </>,
              document.body
            )}

          <div ref={gridTopRef} className="scroll-mt-4" />

          {/* Resultados */}
          {showSkeleton ? (
            <div className={GRID_CLS} aria-busy="true">
              {Array.from({ length: 10 }).map((_, i) => (
                <div
                  key={i}
                  className="animate-pulse overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm dark:border-white/10 dark:bg-white/4"
                >
                  <div className="h-32 w-full bg-slate-200 dark:bg-white/10 sm:h-48" />
                  <div className="flex flex-col gap-2 p-1.5 sm:p-4">
                    <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-white/10" />
                    <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-white/10" />
                    <div className="mt-1 h-6 w-1/3 rounded bg-slate-200 dark:bg-white/10" />
                  </div>
                </div>
              ))}
            </div>
          ) : loadError && productos.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-4 py-24 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 dark:bg-white/5">
                <span className="material-icons-round text-3xl text-slate-300 dark:text-white/20">
                  wifi_off
                </span>
              </div>
              <div>
                <p className="font-semibold text-slate-700 dark:text-white/80">
                  No pudimos cargar el catálogo
                </p>
                <p className="mx-auto mt-1 max-w-60 text-sm text-slate-400 dark:text-white/30">
                  Revisa tu conexión e inténtalo de nuevo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                className="rounded-full bg-[#e8c862] px-5 py-2.5 text-sm font-semibold text-black transition-all hover:shadow-md active:scale-95"
              >
                Reintentar
              </button>
            </div>
          ) : productosFiltrados.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-4 py-24 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 dark:bg-white/5">
                <span className="material-icons-round text-3xl text-slate-300 dark:text-white/20">
                  search_off
                </span>
              </div>
              <div>
                <p className="font-semibold text-slate-700 dark:text-white/80">Sin resultados</p>
                <p className="mx-auto mt-1 max-w-60 text-sm text-slate-400 dark:text-white/30">
                  {categoria
                    ? `No hay productos en "${selectedCat?.nombre || "esta categoría"}".`
                    : "Prueba con otros términos de búsqueda"}
                </p>
              </div>
              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-sm text-purple-500 underline underline-offset-2 dark:text-[#e8c862]"
                >
                  Limpiar filtros
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                className={`${GRID_CLS} ${
                  compact ? "" : "animate-in fade-in duration-500 motion-reduce:animate-none"
                }`}
              >
                {paginatedProducts.map((p: any, index: number) => (
                  <ProductoCard
                    key={p.id}
                    producto={p}
                    index={index}
                    showCart
                    showEye
                    showFav={isAuthenticated}
                    onClick={noop}
                    onAddCart={noop}
                    onEye={noop}
                    isCompact={false}
                  />
                ))}
              </div>

              {totalPages > 1 && (
                <nav
                  aria-label="Paginación"
                  className="mt-8 flex w-full select-none flex-wrap items-center justify-center gap-2"
                >
                  <button
                    type="button"
                    aria-label="Página anterior"
                    className="h-10 min-w-10 rounded border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 transition-all hover:border-black/60 disabled:opacity-40"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage === 1}
                  >
                    &lt;
                  </button>

                  {getPageList(totalPages, currentPage).map((n, i) =>
                    n === "…" ? (
                      <span key={`dots-${i}`} className="px-1 text-slate-400">
                        …
                      </span>
                    ) : (
                      <button
                        key={n}
                        type="button"
                        aria-label={`Página ${n}`}
                        aria-current={currentPage === n ? "page" : undefined}
                        className={`h-10 min-w-10 rounded border px-3 text-xs font-medium transition-all ${
                          currentPage === n
                            ? "border-black bg-black text-white shadow-sm"
                            : "border-slate-300 bg-white text-slate-900 hover:border-black/60"
                        }`}
                        onClick={() => goToPage(n)}
                      >
                        {n}
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    aria-label="Página siguiente"
                    className="h-10 min-w-10 rounded border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 transition-all hover:border-black/60 disabled:opacity-40"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={currentPage === totalPages}
                  >
                    &gt;
                  </button>
                </nav>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

export default function ProductosPage() {
  // useSearchParams necesita Suspense en el App Router para que el build no falle.
  // El fallback ya no es null: evita pantalla completamente vacía mientras hidrata.
  return (
    <Suspense fallback={<div className="min-h-[100dvh] bg-black" aria-busy="true" />}>
      <ProductosContent />
    </Suspense>
  );
}